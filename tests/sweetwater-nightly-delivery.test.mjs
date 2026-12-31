import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { audience, createHandler, issuer } from '../supabase/functions/sweetwater-nightly/handler.ts';

const repository = 'boilermanc/sproutify-trellis';
const ref = 'refs/heads/main';
const identity = {
  iss: issuer, aud: audience, repository, repository_id: '1133858696', repository_owner_id: '656498',
  ref, sub: `repo:${repository}:ref:${ref}`, event_name: 'schedule',
  workflow_ref: `${repository}/.github/workflows/sweetwater-morning.yml@${ref}`,
};
const mail = { from: 'reports@example.com', to: 'owner@example.com', key: 'mock' };
const summary = { action: 'morning' };
const check = { action: 'check' };
const manual = { event_name: 'workflow_dispatch' };
const record = {
  night: '2026-12-31', status: 'completed', checked: 1, added: 0, failed: 0,
  outcomes: [{ domain: 'yard.example', category: 'landscaping', reason: 'trade' }],
};

function fixture({ claims = {}, clock = '2027-01-01T12:15Z', sender = mail, data = record,
  storageError = false, providerResponse = () => Response.json({ id: 'accepted' }) } = {}) {
  const calls = [];
  const handler = createHandler({
    hubUrl: 'https://hub.example', serviceKey: 'fixture', mail: sender,
    now: () => new Date(clock),
    verify: async () => ({ ...identity, ...claims }),
    transport: async (url, init) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body), redirect: init.redirect });
      if (url === 'https://hub.example/rest/v1/rpc/sw_morning_digest') {
        return storageError ? new Response('forbidden', { status: 403 }) : Response.json(data);
      }
      if (url === 'https://api.resend.com/emails') return providerResponse();
      throw new Error('Unexpected endpoint');
    },
  });
  const request = body => handler(new Request('https://hub.example/functions/v1/sweetwater-nightly', {
    method: 'POST', headers: { Authorization: 'Bearer mock', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
  return { request, calls };
}

test('morning workflow runs daily in Eastern time and manually checks without delivery', async () => {
  const workflow = parse(await readFile('.github/workflows/sweetwater-morning.yml', 'utf8'));
  assert.deepEqual(workflow.on.schedule, [{ cron: '15 7 * * *', timezone: 'America/New_York' }]);
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(workflow.permissions, { 'id-token': 'write' });
  const { request, calls } = fixture({ claims: manual });
  assert.equal((await request(check)).status, 200);
  assert.equal((await request(summary)).status, 400);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://hub.example/rest/v1/rpc/sw_morning_digest');
});

test('schedule uses only the configured owner, a stable key and the prior Eastern night, even with zero drafts', async () => {
  const { request, calls } = fixture();
  for (let i = 0; i < 2; i++) {
    const response = await request(summary);
    assert.deepEqual(await response.json(), { ok: true, result: null });
    const [read, send] = calls.slice(-2);
    assert.deepEqual(read.body, { p_night: record.night, p_recipient: mail.to });
    assert.equal(read.headers.Authorization, 'Bearer fixture');
    assert.equal(send.headers.Authorization, 'Bearer mock');
    assert.equal(send.redirect, 'error');
    assert.equal(send.headers['Idempotency-Key'], 'sweetwater-morning/2026-12-31');
    assert.deepEqual(Object.keys(send.body).sort(), ['from', 'html', 'subject', 'text', 'to']);
    assert.deepEqual(send.body.to, [mail.to]);
    assert.equal(send.body.from, mail.from);
    assert.match(send.body.text, /yard\.example/);
    assert.match(send.body.html, /No new drafts/);
  }
  assert.deepEqual(calls[1], calls[3]);
});

test('missing run is reported, including across the spring daylight saving change', async () => {
  const { request, calls } = fixture({ clock: '2027-03-14T11:15Z', data: null });
  assert.equal((await request(summary)).status, 200);
  assert.equal(calls[0].body.p_night, '2027-03-13');
  assert.match(calls[1].body.text, /No search recorded/);
});

test('neither search, manual runs nor caller-supplied recipients or content can trigger delivery', async () => {
  for (const options of [
    { claims: { workflow_ref: identity.workflow_ref.replace('morning', 'nightly') } },
    { claims: { event_name: 'pull_request' } }, { claims: { repository_id: '1' } },
    { claims: manual }, { clock: '2027-01-01T11:59Z' }, { clock: '2027-01-01T17:00Z' },
    { sender: null }, { sender: { ...mail, to: 'first@example.com,second@example.com' } },
  ]) {
    const { request, calls } = fixture(options);
    assert.ok((await request(summary)).status >= 400);
    assert.equal(calls.length, 0);
  }
  const { request, calls } = fixture();
  for (const extra of [{ to: 'prospect@example.com' }, { cc: mail.to }, { night: record.night },
    { body: 'arbitrary' }, { action: 'claim', night: record.night }, check]) {
    assert.equal((await request({ ...summary, ...extra })).status, 400);
  }
  assert.equal(calls.length, 0);
});

test('suppression, wrong dates and malformed results fail closed, provider failures stay private', async () => {
  for (const options of [{ storageError: true }, { data: { ...record, night: '2026-12-30' } },
    { data: { ...record, outcomes: [{ ...record.outcomes[0], email: 'do-not-share@example.com' }] } }]) {
    const { request, calls } = fixture(options);
    assert.equal((await request(summary)).status, 503);
    assert.equal(calls.length, 1);
  }
  for (const providerResponse of [() => new Response('private', { status: 500 }),
    () => Response.json({}), () => { throw Error('private'); }]) {
    const { request } = fixture({ providerResponse });
    const response = await request(summary);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { ok: false });
  }
});
