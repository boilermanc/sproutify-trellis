import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// Exercise the deployed entrypoint offline. Only the SDK and Deno runtime are replaced.
const sdk = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'https://esm.sh/@supabase/supabase-js@2.90.1') {
      return { shortCircuit: true, url: 'data:text/javascript,export const createClient = (...args) => globalThis.mockClient(...args)' };
    }
    return next(specifier, context);
  },
});
const hub = 'https://hub.invalid';
const project = 'ca541f89-9ae5-4f3d-815e-315292655c11';
let handler;
globalThis.Deno = {
  env: { get: name => name === 'SUPABASE_URL' ? hub : 'fixture-only' },
  serve: callback => { handler = callback; },
};
try {
  await import('../supabase/functions/sweetwater-client-access/index.ts');
} finally {
  sdk.deregister();
  delete globalThis.Deno;
}

const request = (method = 'POST') => new Request(hub, {
  method,
  headers: { authorization: 'Bearer session-fixture' },
  body: method === 'POST' ? JSON.stringify({ email: ' Client@EXAMPLE.TEST ', project_id: project }) : undefined,
});

function setup(t, { allowed = true, role = 'sw_portal_client', known = true, saved = true } = {}) {
  const writes = [];
  const network = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'new-client' }));
  const permission = t.mock.fn(async () => ({ data: allowed }));
  const table = t.mock.fn(name => {
    const query = {
      select: () => query,
      eq(column, value) {
        assert.deepEqual([name, column, value], name === 'sw_client_projects'
          ? ['sw_client_projects', 'id', project]
          : ['sw_client_accounts', 'email', 'client@example.test']);
        return query;
      },
      maybeSingle: async () => ({ data: name === 'sw_client_projects'
        ? (saved ? { id: project } : null) : (known ? { user_id: 'client' } : null) }),
      insert(value) {
        writes.push([name, value]);
        return { select: () => ({ single: async () => ({ data: value }) }) };
      },
      async upsert(value) { writes.push([name, value]); return {}; },
    };
    return query;
  });
  globalThis.mockClient = (_url, _key, options) => {
    if (options.global) {
      assert.equal(options.global.headers.Authorization, 'Bearer session-fixture');
      return { rpc: permission };
    }
    return {
      auth: {
        getUser: async token => ({ data: { user: token === 'session-fixture' ? { role: 'authenticated' } : null } }),
        admin: { getUserById: async id => ({ data: { user: { id, role } } }) },
      },
      from: table,
    };
  };
  t.after(() => { delete globalThis.mockClient; });
  return { writes, network, permission, table };
}

test('preflight and unsupported methods stop before the caller lookup', async () => {
  assert.equal((await handler(request('OPTIONS'))).status, 204);
  assert.equal((await handler(request('GET'))).status, 405);
});

test('the authenticated caller must have staff permission before any project lookup', async t => {
  const { table, permission, network } = setup(t, { allowed: false });
  assert.equal((await handler(request())).status, 403);
  assert.deepEqual(permission.mock.calls[0].arguments, ['sw_signalscout_can_access']);
  assert.equal(table.mock.callCount(), 0);
  assert.equal(network.mock.callCount(), 0);
});

test('an unsaved project cannot cause an account to be created', async t => {
  const { network, writes } = setup(t, { saved: false, known: false });
  assert.equal((await handler(request())).status, 400);
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual(writes, []);
});

test('an internal account cannot be converted or assigned to a client project', async t => {
  const { network, writes } = setup(t, { role: 'authenticated' });
  assert.equal((await handler(request())).status, 409);
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual(writes, []);
});

test('existing clients get only the requested assignment', async t => {
  const { network, writes } = setup(t);
  assert.equal((await handler(request())).status, 200);
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual(writes, [['sw_client_project_access', { project_id: project, user_id: 'client' }]]);
});

test('new accounts are provisioned with the portal role and require email verification', async t => {
  const { network, writes } = setup(t, { known: false });
  assert.equal((await handler(request())).status, 200);
  assert.equal(network.mock.callCount(), 1);
  const [url, options] = network.mock.calls[0].arguments;
  assert.equal(url, hub + '/auth/v1/admin/users');
  const body = JSON.parse(options.body);
  assert.equal(body.role, 'sw_portal_client');
  assert.equal(body.email_confirm, false);
  assert.equal(body.email, 'client@example.test');
  assert.deepEqual(writes, [
    ['sw_client_accounts', { user_id: 'new-client', email: 'client@example.test' }],
    ['sw_client_project_access', { project_id: project, user_id: 'new-client' }],
  ]);
});
