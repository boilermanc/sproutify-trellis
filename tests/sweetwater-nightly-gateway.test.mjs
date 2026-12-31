import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../supabase/functions/sweetwater-nightly/handler.ts';
import { scheduledQueue } from '../workers/sweetwater-nightly/run.ts';

const claims = {
  iss: 'https://token.actions.githubusercontent.com',
  aud: 'trellis-sweetwater-nightly',
  sub: 'repo:boilermanc/sproutify-trellis:ref:refs/heads/main',
  repository: 'boilermanc/sproutify-trellis', repository_id: '1133858696', repository_owner_id: '656498',
  event_name: 'schedule', ref: 'refs/heads/main',
  workflow_ref: 'boilermanc/sproutify-trellis/.github/workflows/sweetwater-nightly.yml@refs/heads/main',
};
const night = '2026-12-30';
const claim = { action: 'claim', night };
const candidates = { action: 'candidates', night, domains: ['one.example', 'two.example'] };
const item = {
  name: 'Sample Painting', email: 'info@one.example', category: 'painting', domain: 'one.example',
  website: 'https://one.example/', contactUrl: 'https://one.example/contact',
  capturedAt: '2026-12-31T02:00:00Z', subject: 'A homepage observation', body: 'Draft for review.',
  summary: 'The homepage lacks a description.',
  findings: [{ title: 'Description', evidence: 'No meta description', why: 'Search snippets', fix: 'Add a summary' }],
};
const finish = { action: 'finish', night, checked: 4, failed: 1, error: null };

function fixture({ identity = {}, result = true, override } = {}) {
  const calls = [];
  const handler = createHandler({
    hubUrl: 'https://hub.example', serviceKey: 'fixture',
    async verify(value) {
      if (value !== 'mock') throw Error('unverified');
      return { ...claims, ...identity };
    },
    async transport(url, init) {
      calls.push([url.replace('https://hub.example/rest/v1/rpc/', ''), JSON.parse(init.body)]);
      assert.equal(init.redirect, 'error');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, 'Bearer fixture');
      return override ? override() : Response.json(result);
    },
  });
  return {
    calls,
    handler,
    send(value, headers = {}) {
      return handler(new Request('https://hub.example/functions/v1/sweetwater-nightly', {
        method: 'POST',
        headers: { Authorization: 'Bearer mock', 'Content-Type': 'application/json', ...headers },
        body: typeof value === 'string' ? value : JSON.stringify(value),
      }));
    },
  };
}

test('runner and gateway agree on the full draft-only protocol, renewing identity each step', async () => {
  const { handler, calls } = fixture({ override: () =>
    Response.json(calls.at(-1)[0] === 'sw_nightly_candidates' ? ['one.example'] : true) });
  let renewals = 0;
  const queue = scheduledQueue({
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://mock.actions.githubusercontent.com/id',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fixture-request',
  }, async (url, init) => {
    const address = new URL(url);
    if (address.hostname === 'mock.actions.githubusercontent.com') {
      assert.equal(address.searchParams.get('audience'), claims.aud);
      assert.equal(init.headers.Authorization, 'Bearer fixture-request');
      renewals++;
      return Response.json({ value: 'mock' });
    }
    assert.equal(address.pathname, '/functions/v1/sweetwater-nightly');
    return handler(new Request(url, init));
  });
  assert.equal(await queue.claim(night), true);
  assert.deepEqual(await queue.candidates(night, candidates.domains), ['one.example']);
  assert.equal(await queue.add(night, item), true);
  const outcomes = [{ domain: item.domain, category: item.category, reason: 'queued' }];
  await queue.finish(night, { checked: 1, failed: 0, added: 1, error: null }, outcomes);
  assert.equal(renewals, 4);
  assert.deepEqual(calls.map(([rpc]) => rpc),
    ['sw_nightly_claim', 'sw_nightly_candidates', 'sw_nightly_add', 'sw_nightly_finish_v2']);
  assert.deepEqual(calls.at(-1)[1].p_outcomes, outcomes);
});

test('only the scheduled main workflow can claim a night, with either GitHub subject format', async () => {
  for (const sub of [claims.sub, 'repo:boilermanc@656498/sproutify-trellis@1133858696:ref:refs/heads/main']) {
    const { calls, send } = fixture({ identity: { sub }, result: false });
    assert.deepEqual(await (await send(claim)).json(), { ok: true, result: false });
    assert.deepEqual(calls, [['sw_nightly_claim', { p_night: night }]]);
  }
  for (const identity of [
    { iss: 'https://other.example' }, { aud: 'wrong' }, { repository: 'other/fork' },
    { repository_id: '42' }, { repository_owner_id: '42' }, { event_name: 'workflow_dispatch' },
    { event_name: 'pull_request_target' }, { ref: 'refs/heads/dev' }, { sub: 'repo:other/fork:ref:refs/heads/main' },
    { workflow_ref: claims.workflow_ref.replace('sweetwater-nightly', 'other') },
    { job_workflow_ref: 'another reusable workflow' },
  ]) {
    const { calls, send } = fixture({ identity });
    assert.equal((await send(claim)).status, 403);
    assert.equal(calls.length, 0);
  }
});

test('reject browsers, missing or invalid signatures and malformed bodies before touching storage', async () => {
  const { send, calls } = fixture();
  assert.equal((await send(claim, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await send(claim, { Authorization: '' })).status, 401);
  assert.equal((await send(claim, { Authorization: 'Bearer invalid' })).status, 401);
  assert.equal((await send(claim, { 'Content-Type': 'text/plain' })).status, 415);
  for (const body of [
    '{', ' '.repeat(260001), { action: 'send', night }, { action: 'review', night },
    { ...claim, night: '2026-02-30' }, { ...claim, rpc: 'sw_nightly_review' },
    { ...candidates, domains: Array(6).fill('one.example') },
    { ...finish, checked: 6 }, { ...finish, outcomes: [item] },
    { ...finish, outcomes: [{ domain: item.domain, category: item.category, reason: 'approved' }] },
    ...['www.one.example', 'localhost', 'a.example:443', '127.0.0.1', 'https://one.example'].map(
      domain => ({ ...candidates, domains: [domain] })),
    { action: 'add', night, item: { ...item, status: 'approved' } },
    { action: 'add', night, item: { ...item, findings: [{ ...item.findings[0], html: '<body>' }] } },
    { ...finish, failed: 5 }, { ...finish, checked: 81 }, { ...finish, failed: 0.2 },
    { ...finish, error: 'do not persist arbitrary text' },
  ]) assert.equal((await send(body)).status, 400);
  assert.equal(calls.length, 0);
});

test('the only worker commands after claim filter domains, add draft evidence and finish', async () => {
  for (const [body, rpc, args, result] of [
    [candidates, 'sw_nightly_candidates', { p_domains: candidates.domains }, ['two.example']],
    [{ action: 'add', night, item }, 'sw_nightly_add', { p_item: item }, true],
    [finish, 'sw_nightly_finish', { p_checked: 4, p_failed: 1, p_error: null }, null],
    [{ ...finish, error: 'worker_failed' }, 'sw_nightly_finish',
      { p_checked: 4, p_failed: 1, p_error: 'worker_failed' }, null],
  ]) {
    const { send, calls } = fixture({ result });
    const res = await send(body);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { ok: true, result });
    assert.deepEqual(calls, [[rpc, { p_night: night, ...args }]]);
  }
});

test('transport and RPC failures never return internal data or unexpected domains', async () => {
  for (const [body, override] of [
    [claim, () => { throw Error('internal'); }],
    [claim, () => new Response('internal', { status: 400 })],
    [claim, () => Response.json({ unexpected: true })],
    [candidates, () => Response.json(['other.example'])],
  ]) {
    const res = await fixture({ override }).send(body);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { ok: false });
  }
});
