import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const workers = [
  'generate-episode-artwork', 'generate-session-track', 'save-episode-asset',
  'scrape-site', 'studio-album-planner', 'studio-albums',
  'studio-track-planner', 'transcriptions', 'manus-poller',
];

// Load the real entrypoints without importing remote SDKs or starting a server.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'jsr:@supabase/functions-js/edge-runtime.d.ts') {
      return { shortCircuit: true, url: 'data:text/javascript,export%20%7B%7D' };
    }
    if (['jsr:@supabase/supabase-js@2', 'https://esm.sh/@supabase/supabase-js@2'].includes(specifier)) {
      return { shortCircuit: true, url: 'data:text/javascript,export const createClient = (...args) => globalThis.workerClient(...args)' };
    }
    return next(specifier, context);
  },
});

const env = {
  SUPABASE_URL: 'https://hub.invalid',
  SUPABASE_SERVICE_ROLE_KEY: 'runtime-fixture',
  TRELLIS_SCHEDULER_SERVICE_ROLE_KEY: 'scheduler-fixture',
};

const handlers = new Map();
try {
  for (const name of workers) {
    globalThis.Deno = {
      env: { get: key => env[key] },
      serve: handler => handlers.set(name, handler),
    };
    await import('../supabase/functions/' + name + '/index.ts');
  }
} finally {
  hooks.deregister();
}

const post = (token, body = {}) => new Request('https://worker.invalid/', {
  method: 'POST',
  headers: token ? { authorization: 'Bearer ' + token } : {},
  body: JSON.stringify(body),
});

for (const name of workers) {
  test(name + ' permits preflight and blocks unverified work before any side effects', async t => {
    const handler = handlers.get(name);
    const unexpected = t.mock.fn(() => { throw new Error('unexpected external call'); });
    globalThis.workerClient = unexpected;
    t.mock.method(globalThis, 'fetch', unexpected);

    const preflight = await handler(new Request('https://worker.invalid/', { method: 'OPTIONS' }));
    assert.ok(preflight.ok);
    assert.ok(preflight.headers.has('access-control-allow-origin'));
    const req = post();
    const response = await handler(req);
    assert.equal(response.status, 403);
    assert.equal(req.bodyUsed, false);
    assert.equal(unexpected.mock.callCount(), 0);
  });
}

test('the guard passes staff through to the existing input validation', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'staff', role: 'authenticated' });
    if (url.includes('/trellis_users?')) return Response.json([{ id: 'staff' }]);
    return Response.json(false);
  });
  const response = await handlers.get('save-episode-asset')(post('staff-session'));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /episode_id/);
});

test('server-authorized track dispatch and session continuation both reach the claim RPC', async t => {
  const calls = [];
  const query = {
    update: () => query, eq: () => query, lt: () => query,
    is: () => query, select: () => query,
  };
  globalThis.workerClient = () => ({
    from: () => query,
    rpc(name, params) {
      calls.push([name, params]);
      return { data: null, error: { message: 'stop after claim' } };
    },
  });
  const network = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected call'); });
  const handler = handlers.get('generate-session-track');
  await handler(post('runtime-fixture', { track_id: 'track', continue_queue: false }));
  await handler(post('runtime-fixture', { session_id: 'session', continue_queue: true }));
  assert.deepEqual(calls, [
    ['claim_trellis_music_track', { p_session_id: null, p_track_id: 'track' }],
    ['claim_trellis_music_track', { p_session_id: 'session', p_track_id: null }],
  ]);
  assert.equal(network.mock.callCount(), 0);
});
