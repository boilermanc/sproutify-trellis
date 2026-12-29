import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPeraHomeSignups, countPeraHomeSignups, isPeraHost, peraHomeUrl } from '../supabase/functions/_shared/pera-home.mjs';

const branch = { id: 'branch', slug: 'pera-home', spoke_connection_id: 'saved', is_active: true };
const connection = { id: 'saved', organization_id: 'org', status: 'active', tables: [], supabase_url: peraHomeUrl };
const secret = 'e'.repeat(64);
const start = '2026-12-23T05:00:00.000Z';
const end = '2026-12-29T15:32:00.000Z';

function fixture({ saved = connection, linked = branch, value = 0 } = {}) {
  const calls = [];
  const db = {
    from(name) {
      const row = { branches: linked, spoke_connections: saved }[name];
      let match = !!row;
      return {
        select() { return this; },
        eq(field, expected) { match &&= row[field] === expected; return this; },
        async maybeSingle() { return { data: match ? row : null }; },
      };
    },
  };
  const send = async (url, options) => {
    calls.push({ url, ...options, body: JSON.parse(options.body) });
    return Response.json({ value, discarded: 'arbitrary server data' });
  };
  return {
    calls,
    count: (scope = branch, token = secret, request = send) =>
      countPeraHomeSignups(db, 'org', scope, start, end, token, request),
    probe: () => checkPeraHomeSignups(db, saved, secret, send),
  };
}

test('only the fixed signup endpoint receives the window and count credential', async () => {
  for (const value of [0, 42]) {
    const { calls, count, probe } = fixture({ value });
    assert.equal(await count(), value);
    assert.deepEqual(calls[0].body, { p_start_at: start, p_end_at: end });
    const health = await probe();
    assert.equal(health.status, 'ok');
    assert.deepEqual(Object.keys(health).sort(), ['detail', 'status']);
    assert.ok(!JSON.stringify(health).includes(secret));
    assert.equal(Date.parse(calls[1].body.p_end_at) - Date.parse(calls[1].body.p_start_at), 60_000);
    for (const call of calls) {
      assert.equal(call.url, peraHomeUrl + '/functions/v1/trellis-signups');
      assert.equal(call.method, 'POST');
      assert.equal(call.redirect, 'error');
      assert.equal(call.headers.Authorization, 'Bearer ' + secret);
    }
  }
});

test('mismatched branches, organizations, mappings and invalid secrets never send a count request', async () => {
  for (const patch of [{ organization_id: 'other' }, { id: 'other' }, { status: 'inactive' },
    { tables: [{ enabled: false }] }, { tables: null }, { supabase_url: peraHomeUrl + '.invalid' }]) {
    const f = fixture({ saved: { ...connection, ...patch } });
    assert.equal(await f.count(), null);
    assert.deepEqual(f.calls, []);
  }
  const f = fixture({ linked: null });
  assert.equal(await f.count({ ...branch, slug: 'other' }), null);
  assert.equal(await f.count({ ...branch, spoke_connection_id: null }), null);
  assert.equal(await f.count(branch, 'invalid'), null);
  assert.equal((await f.probe()).status, 'error');
  assert.deepEqual(f.calls, []);
});

test('noncanonical Pera URLs are blocked from generic probes and cannot receive the secret', async () => {
  for (const url of [peraHomeUrl.toUpperCase(), peraHomeUrl + './', peraHomeUrl + '/rest/v1', peraHomeUrl + '?x']) {
    assert.ok(isPeraHost(url));
    const f = fixture({ saved: { ...connection, supabase_url: url } });
    assert.equal((await f.probe()).status, 'error');
    assert.deepEqual(f.calls, []);
  }
  for (const other of [null, 'invalid', peraHomeUrl + '.invalid']) assert.equal(isPeraHost(other), false);
});

test('a failed connection can be tested again without contributing data to Overview', async () => {
  const f = fixture({ saved: { ...connection, status: 'error', tables: '[]' } });
  assert.equal(await f.count(), null);
  assert.equal((await f.probe()).status, 'ok');
  assert.equal(f.calls.length, 1);
});

test('invalid response data and service errors never become successful zeros', async () => {
  for (const value of [null, '0', -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const f = fixture({ value });
    assert.equal(await f.count(), null);
    assert.equal((await f.probe()).status, 'error');
  }
  assert.equal(await fixture().count(branch, secret, () => new Response('private', { status: 503 })), null);
});
