import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireScheduledWorkerUser } from '../supabase/functions/_shared/scheduled-worker-guard.ts';

function fixture(t, respond = () => Response.json({}, { status: 401 })) {
  const env = {
    SUPABASE_URL: 'https://hub.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'runtime-fixture',
    TRELLIS_SCHEDULER_SERVICE_ROLE_KEY: 'scheduler-fixture',
  };
  globalThis.Deno = { env: { get: name => env[name] } };
  t.after(() => { delete globalThis.Deno; });
  const fetch = t.mock.method(globalThis, 'fetch', respond);
  return { env, fetch };
}

function request(token, method = 'POST') {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return new Request('https://hub.invalid/worker', { method, headers });
}

test('distinct scheduler and runtime identities can continue without a user lookup', async t => {
  const { env, fetch } = fixture(t);
  for (const token of [env.TRELLIS_SCHEDULER_SERVICE_ROLE_KEY, env.SUPABASE_SERVICE_ROLE_KEY]) {
    assert.equal(await requireScheduledWorkerUser(request(token)), null);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('preflight and unsupported methods stop even a valid caller before worker execution', async t => {
  const { env, fetch } = fixture(t);
  const preflight = await requireScheduledWorkerUser(request(undefined, 'OPTIONS'));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
  assert.equal(await preflight.text(), '');
  for (const method of ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE']) {
    const result = await requireScheduledWorkerUser(request(env.TRELLIS_SCHEDULER_SERVICE_ROLE_KEY, method));
    assert.equal(result.status, 405);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('a missing or changed scheduler binding cannot authorize the old identity', async t => {
  const { env } = fixture(t);
  const old = env.TRELLIS_SCHEDULER_SERVICE_ROLE_KEY;
  for (const current of [undefined, '', 'replacement-fixture']) {
    env.TRELLIS_SCHEDULER_SERVICE_ROLE_KEY = current;
    assert.equal((await requireScheduledWorkerUser(request(old))).status, 403);
  }
  assert.equal(await requireScheduledWorkerUser(request('replacement-fixture')), null);
});

test('missing, public, near-match and unverified role claims cannot authorize worker execution', async t => {
  const { env } = fixture(t);
  const claims = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url');
  for (const token of [undefined, 'public-fixture', env.TRELLIS_SCHEDULER_SERVICE_ROLE_KEY + '-extra', `fixture.${claims}.`]) {
    assert.equal((await requireScheduledWorkerUser(request(token))).status, 403);
  }
});

test('interactive fallback admits verified staff and rejects portal clients', async t => {
  const { fetch } = fixture(t, async (url, { headers }) => {
    if (url.endsWith('/auth/v1/user')) {
      const role = headers.Authorization === 'Bearer staff-fixture' ? 'authenticated' : 'sw_portal_client';
      return Response.json({ id: 'member', role });
    }
    return Response.json(url.includes('/trellis_users?') ? [{ id: 'active' }] : false);
  });
  assert.equal((await requireScheduledWorkerUser(request('client-fixture'))).status, 403);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(await requireScheduledWorkerUser(request('staff-fixture')), null);
});
