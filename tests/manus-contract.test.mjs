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
const leadId = '00000000-0000-4000-8000-000000000010';
const branchId = '00000000-0000-4000-8000-000000000020';
const otherBranch = '00000000-0000-4000-8000-000000000030';
const research = { op: 'research', leadId };

function fixture(options = {}) {
  const events = [];
  const links = [];
  let handler;
  const db = {
    auth: {
      async getUser() {
        if (options.authError) throw new Error(diagnostic);
        return { data: { user: { id: 'actor', role: options.authRole ?? 'authenticated', is_anonymous: !!options.anonymous } } };
      },
    },
    from(table) {
      if (table !== 'leads') events.push(table);
      const filters = {};
      return {
        select(fields) {
          if (table === 'leads') events.push(fields === 'id,branch_id' ? 'target' : 'profile');
          return this;
        },
        insert(row) {
          if (table !== 'lead_research' || row.branch_id !== branchId || row.lead_id !== leadId ||
            row.manus_task_id !== 'fixture-task') throw new Error(diagnostic);
          links.push(row.manus_task_url);
          return this;
        },
        async single() {
          return options.insertError ? { error: { message: diagnostic } } : { data: { id: 'fixture-research' } };
        },
        eq(name, value) { filters[name] = value; return this; },
        async maybeSingle() {
          if (table === 'trellis_users' && filters.auth_user_id === 'actor') {
            if (options.roleError) return { error: { message: diagnostic } };
            if (options.noMember) return { data: null };
            return { data: { id: 'staff-id', status: options.status ?? 'active', role: options.role ?? 'owner' } };
          }
          if (table === 'leads' && filters.id === leadId) {
            if (events.at(-1) === 'target') {
              return { data: options.noLead ? null : { id: leadId, branch_id: options.branchless ? null : branchId } };
            }
            if (filters.branch_id !== branchId) throw new Error(diagnostic);
            return { data: options.moved ? null : { id: leadId, branch_id: branchId, profile_id: 'fixture-profile' } };
          }
          if (table === 'branches' && filters.id === branchId && filters.is_active === true) {
            if (options.branchError) return { error: { message: diagnostic } };
            return { data: options.inactive ? null : { id: branchId, is_active: true, slug: options.slug ?? 'farm' } };
          }
          if (table === 'trellis_user_branches' && filters.trellis_user_id === 'staff-id') {
            if (options.assignmentError) return { error: { message: diagnostic } };
            const assigned = filters.branch_id === (options.assignment ?? branchId);
            return { data: assigned ? { branch_role: options.branchRole ?? 'member' } : null };
          }
          if (table === 'tenant_secrets' && filters.organization_id) {
            return { data: { manus_api_key: options.saved ?? 'fixture-saved' } };
          }
          throw new Error(diagnostic);
        },
      };
    },
  };
  const caller = {
    auth: db.auth,
    async rpc(name) {
      events.push('portal');
      if (name !== 'sw_signalscout_can_access') throw new Error(diagnostic);
      return { data: options.portal ?? false, error: options.portalError ? { message: diagnostic } : null };
    },
  };
  async function post(body = {}) {
    const response = await handler(new Request('https://fixture.invalid/manus', {
      method: 'POST', headers: { Authorization: options.authorization ?? 'Bearer fixture' },
      body: JSON.stringify({ op: 'test', ...body }),
    }));
    return { status: response.status, data: await response.json() };
  }
  const imports = {
    'https://esm.sh/@supabase/supabase-js@2': {
      createClient: (_url, key, config) => {
        if (key === 'SUPABASE_SERVICE_ROLE_KEY' && !config) return db;
        if (key === 'SUPABASE_ANON_KEY' && config?.global?.headers?.Authorization === 'Bearer fixture') return caller;
        throw new Error(diagnostic);
      },
    },
    '../_shared/ai-contract.mjs': { aiKeyUpdate },
    './aiBackend': { AI_CONFIGURED },
    '../lib/supabase': { supabase: { functions: { invoke: options.invoke ?? (async (name, { body }) => {
      if (name !== 'manus') throw new Error(diagnostic);
      const { status, data } = await post(body);
      return status === 200 ? { data } : { error: { context: { status }, message: diagnostic } };
    }) } } },
  };
  const context = {
    Request, Response, AbortSignal,
    console: { error: () => events.push('log'), warn: () => events.push('log'), log: () => events.push('log') },
    require: name => imports[name],
  };
  vm.runInNewContext(server, {
    ...context, exports: {},
    Deno: { serve: fn => { handler = fn; }, env: { get: name => name } },
    setTimeout: callback => callback(),
    async fetch(url, init) {
      events.push('provider');
      if (init.headers['x-manus-api-key'] !== (options.expected ?? 'fixture-saved')) throw new Error(diagnostic);
      if (url === 'https://api.manus.ai/v2/task.create' && init.method === 'POST') {
        return options.provider ? options.provider() : Response.json({ task_id: 'fixture-task' });
      }
      if (url === 'https://api.manus.ai/v2/task.detail?task_id=fixture-task') {
        return Response.json({}, { status: options.detailStatus ?? 200 });
      }
      if (url !== 'https://api.manus.ai/v2/task.list?limit=1' || init.redirect !== 'error') throw new Error(diagnostic);
      return options.provider ? options.provider() : Response.json({ tasks: [diagnostic] });
    },
  });
  const exports = {};
  vm.runInNewContext(client, { ...context, exports });
  return {
    events,
    links,
    test: exports.testManusConnection,
    start: exports.startDeepDive,
    post,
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

test('research rejects missing identity or staff approval before a lead, credential or provider read', async () => {
  for (const options of [
    { authorization: '' }, { authorization: 'Bearer SUPABASE_SERVICE_ROLE_KEY' }, { anonymous: true },
    { authRole: 'service_role' }, { authError: true },
  ]) {
    const f = fixture(options);
    assert.equal((await f.post(research)).status, 401);
    assert.deepEqual(f.events, []);
  }
  for (const options of [
    { role: 'analyst' }, { role: 'viewer' }, { status: 'suspended' }, { status: 'disabled' },
    { status: 'invited' }, { roleError: true },
  ]) {
    const f = fixture({ ...options, portal: true });
    const result = await f.post({ ...research, role: 'owner', branchId });
    assert.equal(result.status, 403);
    assert.deepEqual(f.events, ['trellis_users']);
  }
  for (const options of [{}, { portal: 'true' }, { portal: true, portalError: true }]) {
    const f = fixture({ noMember: true, ...options });
    assert.equal((await f.post({ ...research, portal: true })).status, 403);
    assert.deepEqual(f.events, ['trellis_users', 'portal']);
  }
});

test('research trusts only the stored lead branch and checks write-capable assignment before profile access', async () => {
  for (const options of [
    { noLead: true }, { branchless: true }, { inactive: true }, { branchError: true },
    { role: 'operator', assignment: otherBranch }, { role: 'operator', branchRole: 'viewer' },
    { role: 'operator', assignmentError: true },
  ]) {
    const f = fixture(options);
    const result = await f.post({ ...research, branchId: otherBranch, branch_id: otherBranch, role: 'owner' });
    assert.equal(result.status, 403);
    assert.ok(f.events.includes('target'));
    assert.ok(f.events.every(event => ['trellis_users', 'target', 'branches', 'trellis_user_branches'].includes(event)));
  }
  const invalid = fixture();
  assert.equal((await invalid.post({ op: 'research', leadId: {} })).status, 400);
  assert.deepEqual(invalid.events, ['trellis_users']);
  const moved = fixture({ moved: true });
  assert.equal((await moved.post(research)).status, 403);
  assert.deepEqual(moved.events, ['trellis_users', 'target', 'branches', 'profile']);
});

test('only caller-approved Sweetwater members can use the portal path, scoped to Sweetwater Technology research', async () => {
  const approved = { noMember: true, portal: true, slug: 'sweetwater-technology' };
  for (const slug of ['sweetwater-urban-farms', 'farm']) {
    const f = fixture({ ...approved, slug });
    assert.equal((await f.post({ ...research, slug: approved.slug })).status, 403);
    assert.deepEqual(f.events, ['trellis_users', 'portal', 'target', 'branches']);
  }
  for (const op of ['test', 'status']) {
    const f = fixture(approved);
    assert.equal((await f.post({ op, apiKey: 'fixture-input' })).status, 403);
    assert.deepEqual(f.events, ['trellis_users']);
  }
  const f = fixture(approved);
  assert.equal((await f.start(leadId)).ok, true);
  assert.deepEqual(f.events, ['trellis_users', 'portal', 'target', 'branches', 'profile',
    'tenant_secrets', 'provider', 'provider', 'lead_research']);
});

test('the browser can start research for active administrators and assigned lead or member operators', async () => {
  for (const options of [
    { role: 'owner' }, { role: 'admin' }, { role: 'operator', branchRole: 'lead' },
    { role: 'operator', branchRole: 'member' },
  ]) {
    const f = fixture(options);
    const result = await f.start(leadId);
    assert.equal(result.ok, true);
    assert.equal(result.research_id, 'fixture-research');
    assert.deepEqual(f.events, ['trellis_users', 'target', 'branches',
      ...(options.role === 'operator' ? ['trellis_user_branches'] : []),
      'profile', 'tenant_secrets', 'provider', 'provider', 'lead_research']);
  }
});

test('missing Manus configuration directs authorized researchers to Settings without creating a task', async () => {
  const guidance = { ok: false, error: 'A Trellis owner or admin must configure Manus in Settings.' };
  for (const saved of ['', AI_CONFIGURED]) {
    const f = fixture({ saved, role: 'operator' });
    assert.deepEqual({ ...await f.start(leadId) }, guidance);
    assert.deepEqual(f.events, ['trellis_users', 'target', 'branches', 'trellis_user_branches', 'profile', 'tenant_secrets']);
  }
  const reply = code => fixture({ invoke: async () => ({ data: { ok: false, code, error: diagnostic } }) }).start(leadId);
  assert.deepEqual({ ...await reply('MANUS_NOT_CONFIGURED') }, guidance);
  assert.deepEqual({ ...await reply('UNKNOWN') }, {
    ok: false, error: 'Could not confirm the deep dive. Check its status before retrying.',
  });
});

test('research keeps denial, provider and recording diagnostics out of browser messages and logs', async () => {
  for (const options of [
    { authError: true }, { noMember: true }, { insertError: true },
    { provider: () => Response.json({ error: { message: diagnostic } }, { status: 400 }) },
    { provider: () => { throw new Error(diagnostic); } },
    { invoke: async () => ({ data: { ok: false, error: diagnostic } }) },
    { invoke: async () => { throw new Error(diagnostic); } },
  ]) {
    const f = fixture(options);
    const result = await f.start(leadId);
    assert.equal(result.ok, false);
    assert.ok(result.error && !result.error.includes(diagnostic));
    assert.ok(!f.events.includes('log'));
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
    () => Response.json([]),
    () => Response.json({}),
    () => Response.json({ tasks: 'not a list' }),
    () => Response.json({ ok: true, data: {} }),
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

test('connection test accepts the v2 task array without forwarding its contents', async () => {
  const f = fixture({ provider: () => Response.json({ ok: true, data: [{ id: diagnostic }] }) });
  assert.deepEqual(await f.post(), { status: 200, data: { ok: true } });
});

test('research does not record denied or malformed tasks, or pass through provider-controlled links', async () => {
  for (const options of [
    { detailStatus: 401 }, { detailStatus: 403 }, { detailStatus: 404 },
    { provider: () => Response.json({ task_id: { id: 'fixture-task' } }) },
    { provider: () => Response.json({ task_id: 'fixture-task', ok: false }) },
  ]) {
    const f = fixture(options);
    assert.equal((await f.post(research)).data.ok, false);
    assert.ok(!f.events.includes('lead_research'));
  }
  const safe = 'https://manus.im/app/fixture-task';
  for (const url of [safe, 'https://manus.im/app/other', 'https://fixture.invalid/app/fixture-task']) {
    const f = fixture({ provider: () => Response.json({ task_id: 'fixture-task', task_url: url }) });
    assert.deepEqual((await f.post(research)).data, { ok: true, research_id: 'fixture-research' });
    assert.deepEqual(f.links, [url === safe ? safe : '']);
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
