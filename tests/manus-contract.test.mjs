import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { AI_CONFIGURED, aiKeyUpdate } from '../supabase/functions/_shared/ai-contract.mjs';

const manus = await readFile(new URL('../supabase/functions/manus/index.ts', import.meta.url), 'utf8');
const poller = await readFile(new URL('../supabase/functions/manus-poller/index.ts', import.meta.url), 'utf8');

test('verifies a newly created Manus task is readable before recording it', () => {
  assert.match(manus, /taskIsReadable\(taskId, key\)/);
  assert.match(manus, /Reconnect the Manus API key in Settings/);
});

test('fails inaccessible Manus tasks immediately instead of waiting for timeout', () => {
  assert.match(poller, /detail\.status === 404/);
  assert.match(poller, /task not found/i);
  assert.match(poller, /status: "failed"/);
  assert.match(poller, /Reconnect Manus in Settings/);
});

// Exercise the actual browser wrapper and Edge handler without importing a
// real auth client, accessing local credentials or calling an external service.
const compile = source => ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS });
const server = compile(manus);
const client = compile(await readFile(new URL('../services/manusService.ts', import.meta.url), 'utf8'));
const failure = { ok: false, error: 'Unable to verify the Manus connection.' };
const diagnostic = 'private fixture diagnostic';

function fixture(options = {}) {
  const events = [];
  let handler;
  const db = {
    auth: {
      async getUser() {
        if (options.authError) throw new Error(diagnostic);
        return { data: { user: { id: 'actor' } } };
      },
    },
    from(table) {
      events.push(table);
      const filters = {};
      return {
        select() { return this; },
        eq(name, value) { filters[name] = value; return this; },
        async maybeSingle() {
          if (table === 'trellis_users' && filters.auth_user_id === 'actor') {
            if (options.roleError) return { error: { message: diagnostic } };
            return { data: { status: options.status ?? 'active', role: options.role ?? 'owner' } };
          }
          if (table === 'tenant_secrets' && filters.organization_id) {
            return { data: { manus_api_key: options.saved ?? 'fixture-saved' } };
          }
          throw new Error(diagnostic);
        },
      };
    },
  };
  const imports = {
    'https://esm.sh/@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/ai-contract.mjs': { aiKeyUpdate },
    './aiBackend': { AI_CONFIGURED },
    '../lib/supabase': { supabase: { functions: { invoke: options.invoke } } },
  };
  const context = {
    Request, Response, AbortSignal,
    console: { error: () => events.push('log'), warn: () => events.push('log'), log: () => events.push('log') },
    require: name => imports[name],
  };
  vm.runInNewContext(server, {
    ...context, exports: {},
    Deno: { serve: fn => { handler = fn; }, env: { get: () => 'fixture' } },
    async fetch(url, init) {
      events.push('provider');
      if (url !== 'https://api.manus.ai/v2/task.list?limit=1' || init.redirect !== 'error' ||
        init.headers['x-manus-api-key'] !== (options.expected ?? 'fixture-saved')) throw new Error(diagnostic);
      return options.provider ? options.provider() : Response.json({ tasks: [diagnostic] });
    },
  });
  const exports = {};
  vm.runInNewContext(client, { ...context, exports });
  return {
    events,
    test: exports.testManusConnection,
    async post(body = {}) {
      const response = await handler(new Request('https://fixture.invalid/manus', {
        method: 'POST', headers: { Authorization: 'Bearer fixture' }, body: JSON.stringify({ op: 'test', ...body }),
      }));
      return { status: response.status, data: await response.json() };
    },
  };
}

test('only active owners and admins can test, and typed replacements bypass the stored key', async () => {
  const saved = fixture();
  assert.deepEqual(await saved.post(), { status: 200, data: { ok: true } });
  assert.deepEqual(saved.events, ['trellis_users', 'tenant_secrets', 'provider']);
  const typed = fixture({ role: 'admin', expected: 'fixture-new' });
  assert.deepEqual(await typed.post({ apiKey: 'fixture-new' }), { status: 200, data: { ok: true } });
  assert.deepEqual(typed.events, ['trellis_users', 'provider']);
  for (const options of [{ role: 'operator' }, { role: 'viewer' }, { status: 'disabled' }, { roleError: true }, { authError: true }]) {
    for (const body of [{}, { apiKey: 'fixture-new', role: 'owner' }]) {
      const f = fixture(options);
      assert.deepEqual(await f.post(body), {
        status: options.authError ? 401 : 403, data: options.authError ? { error: 'Access denied.' } : { ok: false, error: 'Access denied.' },
      });
      assert.deepEqual(f.events, options.authError ? [] : ['trellis_users']);
    }
  }
});

test('empty, malformed and marker values never reach Manus or trigger an implicit fallback', async () => {
  for (const apiKey of [null, {}, '', '  ', 'bad\nheader', AI_CONFIGURED]) {
    const f = fixture();
    assert.deepEqual((await f.post({ apiKey })).data, failure);
    assert.deepEqual(f.events, ['trellis_users']);
  }
  for (const saved of ['', AI_CONFIGURED]) {
    const f = fixture({ saved });
    assert.deepEqual((await f.post()).data, failure);
    assert.deepEqual(f.events, ['trellis_users', 'tenant_secrets']);
  }
});

test('Manus connection failures return static messages and do not log provider data', async () => {
  for (const provider of [
    () => Response.json({ error: diagnostic }, { status: 401 }),
    () => Response.json({ error: diagnostic }),
    () => new Response(diagnostic),
    () => { throw new Error(diagnostic); },
  ]) {
    const f = fixture({ provider });
    assert.deepEqual((await f.post()).data, failure);
    assert.deepEqual(f.events, ['trellis_users', 'tenant_secrets', 'provider']);
  }
});

test('Settings omits saved-key markers and only forwards a newly typed key to the proxy', async () => {
  const calls = [];
  const f = fixture({ invoke: async (name, { body }) => {
    calls.push({ name, ...body });
    return { data: { ok: true, extra: diagnostic } };
  } });
  for (const typed of [undefined, '', AI_CONFIGURED, '  fixture-new  ']) {
    assert.equal(JSON.stringify(await f.test(typed)), '{"ok":true}');
  }
  const saved = { name: 'manus', op: 'test' };
  assert.deepEqual(calls, [saved, saved, saved, { ...saved, apiKey: 'fixture-new' }]);
  for (const invoke of [
    async () => ({ error: { message: diagnostic } }),
    async () => ({ data: { ok: false, error: diagnostic } }),
    async () => { throw new Error(diagnostic); },
  ]) assert.deepEqual({ ...await fixture({ invoke }).test() }, failure);
});
