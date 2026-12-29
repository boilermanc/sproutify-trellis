import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireInternalUser } from '../supabase/functions/_shared/sweetwater-internal-guard.ts';

const hub = 'https://hub.invalid';
const identity = { id: 'verified-id', role: 'authenticated' };

function fixture(t, respond = () => Response.json({}, { status: 401 })) {
  const env = { SUPABASE_URL: hub, SUPABASE_SERVICE_ROLE_KEY: 'runtime-fixture' };
  globalThis.Deno = { env: { get: name => env[name] } };
  t.after(() => { delete globalThis.Deno; });
  const fetch = t.mock.method(globalThis, 'fetch', respond);
  return { env, fetch };
}

function request(token) {
  return new Request(hub + '/internal', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify({ role: 'owner', auth_user_id: 'untrusted-id' }),
  });
}

test('internal service calls and preflight continue without network access', async t => {
  const { env, fetch } = fixture(t);
  assert.equal(await requireInternalUser(request(env.SUPABASE_SERVICE_ROLE_KEY)), null);
  assert.equal(await requireInternalUser(new Request(hub, { method: 'OPTIONS' })), null);
  assert.equal(fetch.mock.callCount(), 0);
});

test('missing authorization or incomplete server settings deny interactive requests locally', async t => {
  const { env, fetch } = fixture(t);
  assert.equal((await requireInternalUser(request())).status, 403);
  for (const name of Object.keys(env)) {
    const value = env[name];
    env[name] = '';
    assert.equal((await requireInternalUser(request('session-fixture'))).status, 403);
    env[name] = value;
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('an invalid identity or portal client is rejected before either internal lookup', async t => {
  const { fetch } = fixture(t);
  for (const result of [
    Response.json(identity, { status: 401 }),
    Response.json({ role: 'authenticated' }),
    Response.json({ ...identity, role: 'sw_portal_client' }),
    Response.json({ ...identity, role: 'service_role' }),
  ]) {
    fetch.mock.mockImplementationOnce(async () => result);
    assert.equal((await requireInternalUser(request('session-fixture'))).status, 403);
  }
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), Array(4).fill(hub + '/auth/v1/user'));
});

test('staff lookup uses the verified identity and active status, while the access RPC runs as the caller', async t => {
  const { fetch } = fixture(t, async url => {
    if (url.endsWith('/auth/v1/user')) return Response.json(identity);
    if (url.includes('/trellis_users?')) return Response.json([{ id: 'member' }]);
    return Response.json(false);
  });
  assert.equal(await requireInternalUser(request('session-fixture')), null);
  const calls = new Map(fetch.mock.calls.map(({ arguments: [url, init] }) => [url, init]));
  assert.equal(calls.size, 3);
  const auth = calls.get(hub + '/auth/v1/user');
  const staff = calls.get(hub + '/rest/v1/trellis_users?select=id&auth_user_id=eq.verified-id&status=eq.active');
  const permission = calls.get(hub + '/rest/v1/rpc/sw_signalscout_can_access');
  assert.equal(auth.headers.Authorization, 'Bearer session-fixture');
  assert.equal(staff.headers.Authorization, 'Bearer runtime-fixture');
  assert.equal(permission.headers.Authorization, 'Bearer session-fixture');
  assert.equal(permission.method, 'POST');
  assert.deepEqual(JSON.parse(permission.body), {});
});

test('without active staff membership, only a successful, explicit access decision allows continuation', async t => {
  const { fetch } = fixture(t);
  for (const [decision, allowed] of [
    [Response.json(true), true],
    [Response.json(false), false],
    [Response.json('true'), false],
    [Response.json(true, { status: 403 }), false],
  ]) {
    fetch.mock.mockImplementation(async url => {
      if (url.endsWith('/auth/v1/user')) return Response.json(identity);
      if (url.includes('/trellis_users?')) return Response.json([]);
      return decision;
    });
    const result = await requireInternalUser(request('session-fixture'));
    if (allowed) assert.equal(result, null);
    else assert.equal(result.status, 403);
  }
});

test('network errors and malformed identity responses fail closed without exposing diagnostics', async t => {
  const { fetch } = fixture(t);
  for (const respond of [
    async () => new Response('invalid JSON'),
    async url => {
      if (url.endsWith('/auth/v1/user')) return Response.json(identity);
      throw new Error('private fixture diagnostic');
    },
  ]) {
    fetch.mock.mockImplementation(respond);
    const denied = await requireInternalUser(request('session-fixture'));
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { error: 'Internal staff access required' });
  }
});
