import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Run the actual endpoint wrappers and staff/branch checks offline. Only the
// provider and Supabase SDK are replaced. No real credentials or SDK imports.
const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const compiled = new Map();
function load(file, imports, globals = {}) {
  if (!compiled.has(file)) compiled.set(file, ts.transpile(source(file), {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }));
  const exports = {};
  vm.runInNewContext(compiled.get(file), {
    exports, Request, Response, AbortSignal,
    require(name) {
      assert.ok(Object.hasOwn(imports, name), 'Unexpected import ' + name);
      return imports[name];
    },
    ...globals,
  }, { filename: file });
  return exports;
}

const branch = '00000000-0000-4000-8000-000000000001';
const account = '00000000-0000-4000-8000-000000000002';
const facebook = {
  success: true, branch_id: branch, status: 'active', platform: 'facebook', access_token: 'fixture-provider',
  platform_user_id: '9001', platform_metadata: { page_id: '9001' },
};
const instagram = {
  ...facebook, platform: 'instagram', platform_user_id: '9002',
  platform_metadata: { page_id: '9001', instagram_business_account_id: '9002' },
};

function fixture(endpoint, options = {}) {
  const rpc = [], reads = [];
  let serve;
  const db = {
    from(table) {
      const filters = {};
      return {
        select() { return this; },
        eq(key, value) { filters[key] = value; return this; },
        async maybeSingle() {
          if (table === 'trellis_users' && filters.auth_user_id === 'member') {
            return { data: { role: options.role ?? 'admin', id: 'operator', status: options.status ?? 'active' } };
          }
          if (table === 'branches' && filters.is_active && filters.id === branch && options.active !== false) {
            return { data: { id: branch } };
          }
          if (table === 'trellis_user_branches' && filters.trellis_user_id === 'operator'
            && filters.branch_id === branch && options.assigned) return { data: { id: 'assignment' } };
          return { data: null };
        },
      };
    },
    async rpc(name, params) {
      rpc.push({ name, params });
      if (options.lookupError) return { error: { message: 'fixture-provider' } };
      const fallback = endpoint === 'meta-insights' ? { facebook, instagram } : facebook;
      return { data: options.credentials ?? fallback };
    },
  };
  const sdk = {
    createClient(_url, key, config) {
      if (key === 'fixture-worker') return db;
      const user = config.global.headers.Authorization === 'Bearer fixture-user' ? { id: 'member' } : null;
      return { auth: { async getUser() { return { data: { user } }; } } };
    },
  };
  const globals = {
    Deno: {
      serve(handler) { serve = handler; },
      env: { get: name => name === 'SUPABASE_SERVICE_ROLE_KEY' ? 'fixture-worker' : 'fixture' },
    },
    async fetch(url, init) {
      reads.push({ url, init });
      if (options.fetchError) throw Error('fixture-provider');
      return Response.json(options.graph?.(url) ?? {
        id: '9001', name: 'Farm page', followers_count: 4, instagram_business_account: { id: '9002' },
      });
    },
  };
  const shared = 'supabase/functions/_shared/';
  const auth = load(shared + 'posthog.ts', { 'https://esm.sh/@supabase/supabase-js@2.90.1': sdk }, globals);
  const reporting = load(shared + 'reporting-branch.ts', { './posthog.ts': auth }, globals);
  const helpers = load(shared + 'social-read.ts', { './posthog.ts': auth, './reporting-branch.ts': reporting }, globals);
  load('supabase/functions/' + endpoint + '/index.ts', { '../_shared/social-read.ts': helpers }, globals);
  return {
    rpc, reads,
    async call({ bearer = 'fixture-user', method = 'POST', body = {} } = {}) {
      const headers = { apikey: 'fixture-worker' };
      if (bearer) headers.Authorization = 'Bearer ' + bearer;
      const request = new Request('https://fixture.invalid/', {
        method, headers,
        body: method === 'POST' ? JSON.stringify({ branch_id: branch, platform: 'facebook', ...body }) : undefined,
      });
      const response = await serve(request);
      const text = await response.text();
      assert.doesNotMatch(text, /fixture-provider|fixture-worker|access_token|app_secret/);
      return { status: response.status, ...JSON.parse(text) };
    },
  };
}

test('legacy credential reads require a verified actor and an active, authorized branch before the vault', async () => {
  for (const endpoint of ['test-social-connection', 'meta-insights']) {
    for (const [options, request, status] of [
      [{}, { method: 'GET' }, 405], [{}, { bearer: null }, 401], [{}, { bearer: 'forged' }, 401],
      [{ status: 'disabled' }, {}, 403], [{ role: 'operator' }, {}, 403],
      [{ role: 'viewer', assigned: true }, {}, 403],
      [{ active: false }, {}, 403], [{}, { body: { branch_id: account } }, 403],
      [{}, { body: { branch_id: 'not-a-uuid' } }, 400],
    ]) {
      const f = fixture(endpoint, options);
      assert.equal((await f.call(request)).status, status);
      assert.equal(f.rpc.length + f.reads.length, 0);
    }
  }
  const tester = fixture('test-social-connection', { role: 'operator', assigned: true });
  assert.equal((await tester.call()).status, 403);
  assert.equal((await tester.call({ bearer: 'fixture-worker' })).status, 401);
  assert.equal(tester.rpc.length, 0);
});

test('admin identity checks work independently of the Facebook reporting fields', async () => {
  for (const role of ['admin', 'owner']) {
    const f = fixture('test-social-connection', { role });
    assert.equal((await f.call()).ok, true);
    assert.equal(f.reads.length, 1);
    assert.match(f.reads[0].url, /\/me\?fields=id,name$/);
    assert.equal(f.rpc[0].params.p_branch_id, branch);
    assert.equal(f.rpc[0].params.p_platform, 'facebook');
  }
});

test('the legacy Meta check control requires an explicit administrator result', async () => {
  for (const [response, expected] of [
    [{ data: true }, true], [{ data: false }, false], [{ data: 'true' }, false],
    [{ data: true, error: { message: 'denied' } }, false], [null, false],
  ]) {
    const calls = [];
    const api = load('services/socialService.ts', {
      '../lib/supabase': { supabase: { rpc: async name => {
        calls.push(name);
        if (!response) throw Error('Offline');
        return response;
      } } },
      '../constants': { WEBHOOK_SPECS: {} },
    });
    assert.equal(await api.canCheckMetaIdentity(), expected);
    assert.deepEqual(calls, ['is_trellis_admin']);
  }
});

test('assigned reporting staff and the S4 service bearer retain verified read-only insights', async () => {
  for (const bearer of ['fixture-user', 'fixture-worker']) {
    const f = fixture('meta-insights', {
      role: 'operator', assigned: bearer === 'fixture-user',
      graph: url => url.includes('/9002?') ? { id: '9002', username: 'Garden', followers_count: 10 }
        : url.includes('/insights') ? { data: [{ values: [{ value: 8 }] }] } : undefined,
    });
    const result = await f.call({ bearer });
    assert.equal(result.facebook.name, 'Farm page');
    assert.equal(result.instagram.followers, 10);
    assert.equal(result.instagram.reach_28d, 8);
    assert.equal(f.rpc[0].name, 'get_meta_insight_credentials');
    assert.equal(f.rpc[0].params.p_branch_id, branch);
    for (const { url, init } of f.reads) {
      assert.doesNotMatch(url, /token|fixture-provider/);
      assert.equal(init.headers.Authorization, 'Bearer fixture-provider');
      assert.equal(init.redirect, 'error');
    }
  }
  const inactive = fixture('meta-insights', { active: false });
  assert.equal((await inactive.call({ bearer: 'fixture-worker' })).status, 403);
  assert.equal(inactive.rpc.length, 0);
});

test('stale credentials, identity mismatches and wrong Page links cannot validate an account', async () => {
  for (const patch of [
    { status: 'pending' }, { branch_id: account }, { platform: 'x' }, { branch_social_account_id: account },
    { token_expires_at: '2020-01-01T00:00:00Z' }, { platform_user_id: '9003' }, { platform_metadata: {} },
  ]) {
    const f = fixture('test-social-connection', { credentials: { ...facebook, ...patch } });
    assert.equal((await f.call()).ok, false);
    assert.equal(f.reads.length, 0);
  }
  const wrong = fixture('test-social-connection', { graph: () => ({ id: '9003', name: 'Other page' }) });
  assert.equal((await wrong.call()).ok, false);
  const linked = fixture('test-social-connection', {
    credentials: instagram, graph: () => ({ id: '9001', instagram_business_account: { id: '9003' } }),
  });
  assert.equal((await linked.call({ body: { platform: 'instagram' } })).ok, false);
  assert.equal(linked.reads.length, 1);
  assert.equal((await fixture('test-social-connection').call()).ok, true);
});

test('legacy probes and insights discard raw RPC, provider, thrown and echoed token details', async () => {
  for (const endpoint of ['test-social-connection', 'meta-insights']) {
    for (const options of [{ fetchError: true }, { lookupError: true },
      { graph: () => ({ error: { message: 'fixture-provider' } }) },
      { graph: () => ({ id: '9001', name: 'fixture-provider', followers_count: 'fixture-provider' }) }]) {
      const result = await fixture(endpoint, options).call();
      assert.ok(!result.ok && !result.facebook?.name);
    }
  }
});

test('YouTube still requires the exact scoped channel and matching provider identity', async () => {
  const credentials = { ...facebook, platform: 'youtube', branch_social_account_id: account,
    platform_user_id: 'channel', expected_external_account_id: 'channel' };
  for (const id of ['channel', 'other']) {
    const f = fixture('test-social-connection', { credentials, graph: () => ({ items: [{ id }] }) });
    const result = await f.call({ body: { platform: 'youtube', branch_social_account_id: account } });
    assert.equal(f.rpc[0].name, 'get_social_account_credential');
    assert.equal(result.ok, id === 'channel');
  }
});

test('legacy X, LinkedIn and TikTok probes validate the exact account and never return raw metadata', async () => {
  for (const [platform, key, response] of [
    ['x', 'x_user_id', { data: { id: '9101', username: 'owner' } }],
    ['linkedin', 'li_sub', { sub: '9101', name: 'owner', email: 'fixture-provider' }],
    ['tiktok', 'open_id', { error: { code: 'ok' }, data: { user: { open_id: '9101', display_name: 'owner' } } }],
  ]) {
    for (const expected of ['9101', 'wrong']) {
      const credentials = { ...facebook, platform, platform_user_id: null, platform_metadata: { [key]: expected } };
      const f = fixture('test-social-connection', { credentials, graph: () => response });
      const result = await f.call({ body: { platform } });
      assert.equal(result.ok, expected === '9101');
      if (result.ok) assert.equal(result.username, 'owner');
    }
  }
});

test('the browser cannot bypass Meta setup or store tokens through old RPCs', async () => {
  const calls = [];
  const supabase = { async rpc(name, params) { calls.push({ name, params }); return { data: { success: true, status: 'pending' } }; } };
  const service = load('services/socialService.ts', { '../lib/supabase': { supabase }, '../constants': {} });
  assert.equal(service.saveCredential, undefined);
  for (const platform of ['facebook', 'instagram']) {
    assert.equal((await service.saveAppCredentials(branch, platform, 'app', 'fixture')).success, false);
    assert.equal((await service.disconnectPlatform(branch, platform)).success, false);
    service.openSocialOAuthPopup(branch, platform, 'https://fixture.invalid/', () => {});
  }
  assert.equal(calls.length, 0);
  await service.saveAppCredentials(branch, 'x', 'app', 'fixture');
  await service.saveAppCredentials(branch, 'youtube', 'app', 'fixture', account);
  assert.deepEqual(calls.map(row => row.name), ['save_social_app_credentials', 'save_social_account_app_credentials']);
  assert.ok(calls.every(row => !('p_access_token' in row.params)));
});

test('legacy settings can neither disclose saved values to the UI nor be sent back by an old form', async () => {
  const writes = [];
  const legacy = { active_llm: 'openai', meta_app_secret: 'fixture-provider', meta_app_id: 'fixture',
    xai_api_key: 'fixture-provider', resend_token: 'fixture-provider', manus_api_key: 'fixture-provider',
    n8n_webhooks: { chat: 'fixture-provider', workflow: 'fixture-provider', extra: 'fixture-provider' } };
  const revision = '2026-12-26T01:00:00.055Z';
  const supabase = { functions: { async invoke(_name, { body }) {
    if (body.op === 'get') return { data: { secrets: legacy } };
    writes.push(body);
    return { data: { success: true, revision } };
  } } };
  const client = load('services/secretsService.ts', { '../lib/supabase': { supabase }, './aiBackend': { AI_CONFIGURED: 'configured' } });
  const read = await client.fetchSecrets();
  assert.equal(read.active_llm, 'openai');
  assert.equal(read.revision, undefined);
  assert.equal(read.n8n_webhooks.chat, 'configured');
  assert.doesNotMatch(JSON.stringify(read), /fixture-provider|meta_app|extra/);
  assert.equal(await client.saveSecrets('org', legacy), false);
  assert.equal(writes.length, 0);
  await client.saveSecrets('org', { expectedRevision: revision, changes: legacy,
    replacements: { meta_app_secret: 'fixture-provider', meta_app_id: 'fixture' } });
  assert.deepEqual(JSON.parse(JSON.stringify(writes)), [
    { op: 'save', expectedRevision: revision, changes: { active_llm: 'openai' }, replacements: {} },
  ]);
  for (const file of ['pages/Settings.tsx', 'supabase/functions/tenant-secrets/index.ts']) {
    assert.doesNotMatch(source(file), /meta_app_(?:id|secret)|metaWizardStep/);
  }
});
