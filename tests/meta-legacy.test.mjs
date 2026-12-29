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
    exports, Request, Response, AbortSignal, URLSearchParams,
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
        select(fields) { if (table === 'social_credentials') assert.equal(fields, 'id'); return this; },
        is(key, value) { filters[key] = value; return this; },
        eq(key, value) { filters[key] = value; return this; },
        async maybeSingle() {
          if (table === 'trellis_users' && filters.auth_user_id === 'member') {
            return { data: { role: options.role ?? 'admin', id: 'operator', status: options.status ?? 'active' } };
          }
          if (table === 'branches' && filters.is_active && filters.id === branch && options.active !== false) {
            if (filters.slug && filters.slug !== options.slug) return { data: null };
            return { data: { id: branch } };
          }
          if (table === 'social_credentials' && options.row &&
            Object.entries(filters).every(([key, value]) => options.row[key] === value)) {
            return { data: { id: options.row.id } };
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
      if (name === 'get_rejoice_identity') return options.renewal ?? { data: { state: 'absent' } };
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
      return Response.json(options.graph?.(url, init) ?? {
        id: '9001', name: 'Farm page', followers_count: 4, instagram_business_account: { id: '9002' },
      });
    },
  };
  const shared = 'supabase/functions/_shared/';
  const auth = load(shared + 'posthog.ts', { 'https://esm.sh/@supabase/supabase-js@2.90.1': sdk }, globals);
  const reporting = load(shared + 'reporting-branch.ts', { './posthog.ts': auth }, globals);
  const helpers = load(shared + 'social-read.ts', { './posthog.ts': auth, './reporting-branch.ts': reporting }, globals);
  const imports = { '../_shared/social-read.ts': helpers };
  if (endpoint === 'test-social-connection') {
    imports['./rejoice.ts'] = load('supabase/functions/test-social-connection/rejoice.ts', imports, globals);
  }
  load('supabase/functions/' + endpoint + '/index.ts', imports, globals);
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

// Public target identifiers with synthetic actors, Page lists and grant proofs.
function legacyUser({ row = {}, grant = {}, page = {}, list, direct = {}, owner = {}, slug = 'rejoice',
  denied, failNetwork, credentials = {}, role } = {}) {
  const id = '887035347819963', app_id = '2339658906483600', name = 'Rejoice, the app';
  const primary = 'fixture-provider', resolved = 'fixture-resolved-page';
  const proof = { is_valid: true, app_id, user_id: '301', expires_at: 0, data_access_expires_at: 4102444800,
    scopes: ['pages_show_list', 'pages_read_engagement'], granular_scopes: [{ scope: 'pages_read_engagement', target_ids: [id] }] };
  const user = { ...proof, type: 'USER', ...grant };
  const target = { ...proof, type: 'PAGE', profile_id: id, ...page };
  const f = fixture('test-social-connection', {
    role, slug, credentials: { ...facebook, credential_id: account, platform_user_id: id, platform_metadata: { page_id: id }, ...credentials },
    row: { id: account, branch_id: branch, app_id, platform: 'facebook', platform_user_id: id, is_valid: true,
      status: 'active', shared_credential_id: null, branch_social_account_id: null, legacy_page_token_encrypted: null, ...row },
    graph(url, init) {
      const auth = init.headers.Authorization;
      if (url.includes('v21.0')) return { id: user.user_id, name: 'Personal identity' };
      if (failNetwork) throw Error(resolved);
      if (denied === true || (denied === 'page' && auth === 'Bearer ' + resolved)) {
        return { error: { code: 190, message: resolved } };
      }
      if (init.method === 'POST') {
        const batch = JSON.parse(init.body.get('batch'));
        const subject = batch[0]?.relative_url;
        const data = subject === 'debug_token?input_token=' + primary ? user :
          subject === 'debug_token?input_token=' + resolved ? target : null;
        return [{ code: 200, body: JSON.stringify({ data }) }];
      }
      if (url.endsWith('/me?fields=id')) return { id: '301' };
      if (url.includes('/me/accounts?')) {
        if (!url.includes('&after=')) return { data: [{ id: '222', tasks: ['ANALYZE'] }], paging: { next: 'https://untrusted.invalid/', cursors: { after: 'second' } } };
        return list ?? { data: [{ id, tasks: ['PROFILE_PLUS_FULL_CONTROL'] }] };
      }
      if (url.endsWith('/' + id + '?fields=id,name,access_token')) return { id, name, access_token: resolved, ...direct };
      if (url.endsWith('/me?fields=id,name') && auth === 'Bearer ' + resolved) return { id, name, ...owner };
      return { error: { message: resolved } };
    },
  });
  return f;
}

test('Rejoice accepts an existing developer USER grant only after Page and management proof', async () => {
  const f = legacyUser();
  assert.deepEqual(await f.call(), { status: 200, ok: true, username: 'Rejoice, the app' });
  assert.deepEqual(f.rpc.map(r => r.name), ['get_social_credential', 'get_rejoice_identity']);
  assert.equal(f.reads.length, 8);
  assert.equal(f.reads.filter(r => r.init.method === 'POST').length, 2);
  for (const [index, { url, init }] of f.reads.entries()) {
    assert.equal(new URL(url).origin, 'https://graph.facebook.com');
    assert.doesNotMatch(url, /fixture-|untrusted|input_token|access_token=/);
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, index === 7 ? 'Bearer fixture-resolved-page' : 'Bearer fixture-provider');
    if (init.method === 'POST') {
      const batch = JSON.parse(init.body.get('batch'));
      assert.equal(batch.length, 1);
      assert.equal(batch[0].method, 'GET');
      assert.match(batch[0].relative_url, /^debug_token\?input_token=fixture-/);
    }
  }
});

test('an omitted business Page requires independent direct proof and never saves the transient grant', async () => {
  const id = '887035347819963';
  const scopes = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic'];
  for (const grants of [
    {},
    // Broader existing permissions may be inspected by this read-only probe.
    // The separate OAuth suite rejects broad Page grants for storage.
    { grant: { scopes, granular_scopes: [{ scope: 'pages_read_engagement', target_ids: ['222', id] }] },
      page: { scopes, granular_scopes: [{ scope: 'pages_read_engagement', target_ids: [Number(id)] }] } },
  ]) {
    const f = legacyUser({ ...grants, list: { data: [{ id: '333', tasks: ['MANAGE'] }] } });
    assert.deepEqual(await f.call(), { status: 200, ok: true, username: 'Rejoice, the app', proof: 'direct_page' });
    assert.deepEqual(f.rpc.map(r => r.name), ['get_social_credential', 'get_rejoice_identity']);
    assert.deepEqual(f.reads.filter(r => r.url.includes('/me/accounts?')).map(r => new URL(r.url).searchParams.get('after')),
      [null, 'second']);
    const lookups = f.reads.filter(r => r.url.includes('access_token'));
    assert.deepEqual(lookups.map(r => r.url), ['https://graph.facebook.com/v24.0/' + id + '?fields=id,name,access_token']);
    assert.ok(f.reads.indexOf(lookups[0]) > f.reads.findLastIndex(r => r.url.includes('/me/accounts?')));
    assert.equal(lookups[0].init.headers.Authorization, 'Bearer fixture-provider');
    assert.equal(f.reads.at(-1).url, 'https://graph.facebook.com/v24.0/me?fields=id,name');
    assert.equal(f.reads.at(-1).init.headers.Authorization, 'Bearer fixture-resolved-page');
    for (const { url, init } of f.reads) {
      assert.equal(new URL(url).origin, 'https://graph.facebook.com');
      assert.doesNotMatch(url, /fixture-|untrusted|input_token|access_token=/);
      if (init.method === 'POST') {
        const batch = JSON.parse(init.body.get('batch'));
        assert.equal(batch.length, 1);
        assert.equal(batch[0].method, 'GET');
        assert.match(batch[0].relative_url, /^debug_token\?input_token=fixture-/);
      } else assert.equal(init.method ?? 'GET', 'GET');
    }
  }
});

test('multiple Facebook read targets prove only the pinned Rejoice Page and never become a saved grant', async () => {
  const id = '887035347819963', another = '1616428924879090';
  const multi = { granular_scopes: [
    { scope: 'pages_show_list', target_ids: [another, id] },
    { scope: 'pages_read_engagement', target_ids: [Number(another), Number(id)] },
    { scope: 'pages_manage_posts', target_ids: [id] },
  ] };
  for (const proof of [{ page: multi }, { grant: multi }, { grant: multi, page: multi }]) {
    for (const listed of [true, false]) {
      const f = legacyUser({ ...proof, list: listed ? undefined : { data: [{ id: another, tasks: ['MANAGE'] }] } });
      assert.deepEqual(await f.call(), { status: 200, ok: true, username: 'Rejoice, the app',
        ...(!listed && { proof: 'direct_page' }) });
      assert.deepEqual(f.rpc.map(r => r.name), ['get_social_credential', 'get_rejoice_identity']);
      assert.deepEqual(f.reads.filter(r => r.url.includes('access_token')).map(r => r.url),
        ['https://graph.facebook.com/v24.0/' + id + '?fields=id,name,access_token']);
      assert.ok(f.reads.every(r => !r.url.includes(another) && !String(r.init.body).includes(another)));
      assert.equal(f.reads.at(-1).url, 'https://graph.facebook.com/v24.0/me?fields=id,name');
    }
  }
});

test('a multi-Page read needs granular engagement evidence on both grants, even with listed full control', async () => {
  const id = '887035347819963', ids = [id, '222'];
  const reads = { granular_scopes: [{ scope: 'pages_read_engagement', target_ids: ids }] };
  const listOnly = { granular_scopes: [{ scope: 'pages_show_list', target_ids: ids }] };
  const noTargets = { granular_scopes: [{ scope: 'pages_read_engagement' }] };
  for (const options of [
    { grant: listOnly }, { page: listOnly }, { grant: reads, page: noTargets },
    { grant: noTargets, page: reads }, { grant: reads, page: { granular_scopes: [] } },
    { grant: listOnly, list: { data: [] } },
  ]) {
    const f = legacyUser(options);
    assert.deepEqual(await f.call(), { status: 200, ok: false, reason: 'page_target_missing' });
    assert.ok(!f.reads.some(r => r.init.headers.Authorization === 'Bearer fixture-resolved-page'));
    if (options.grant === listOnly) assert.ok(!f.reads.some(r => r.url.includes('access_token')));
  }
  for (const subject of ['grant', 'page']) {
    for (const entry of [
      { scope: 'pages_manage_posts', target_ids: ids }, { scope: 'pages_manage_metadata', target_ids: ['222'] },
      { scope: 'pages_manage_engagement' }, { scope: 'pages_read_user_content', target_ids: ids },
      { scope: 'pages_show_list', target_ids: [id, 'bad'] }, { scope: 'pages_show_list', target_ids: ['222'] },
      { scope: 'pages_read_engagement', target_ids: [id, Number.MAX_SAFE_INTEGER + 1] },
      { scope: 'pages_read_engagement', target_ids: [] }, { scope: 'pages_read_engagement', target_ids: null },
    ]) {
      const f = legacyUser({ [subject]: { granular_scopes: [...reads.granular_scopes, entry] } });
      assert.deepEqual(await f.call(), { status: 200, ok: false, reason: 'page_scope' });
      assert.ok(!f.reads.some(r => r.init.headers.Authorization === 'Bearer fixture-resolved-page'));
    }
  }
});

test('multi-Page read targeting never replaces identity, management or expiry checks', async () => {
  const grant = { granular_scopes: [{ scope: 'pages_read_engagement', target_ids: ['887035347819963', '222'] }] };
  for (const [options, reason] of [
    [{ list: { data: [{ id: '887035347819963', tasks: ['ANALYZE'] }] } }, 'management_missing'],
    [{ page: { app_id: '1' } }, 'app_mismatch'],
    [{ page: { user_id: '222' } }, 'user_mismatch'],
    [{ page: { profile_id: '222' } }, 'identity_mismatch'],
    [{ page: { expires_at: 1 } }, 'grant_expired'],
    [{ owner: { id: '222' } }, 'identity_mismatch'],
    [{ owner: { name: 'Another Page' } }, 'identity_mismatch'],
  ]) assert.deepEqual(await legacyUser({ grant, ...options }).call(), { status: 200, ok: false, reason });
});

test('no direct lookup follows missing USER targeting, refused management, bad paging or conflicting identity', async () => {
  const id = '887035347819963';
  const managed = { id, tasks: ['MANAGE'] };
  for (const [patch, reason] of [
    ...[undefined, [], [{ scope: 'pages_read_engagement' }], [{ scope: 'pages_show_list', target_ids: [id] }]]
      .map(granular_scopes => [{ grant: { granular_scopes } }, 'page_missing']),
    [{ grant: { granular_scopes: [{ scope: 'pages_read_engagement', target_ids: ['222'] }] } }, 'page_scope'],
    [{ list: { data: [managed, managed] } }, 'identity_mismatch'],
    [{ list: { data: [{ id: '222' }] } }, 'check_unavailable'],
    [{ grant: { errors: [{ message: 'fixture' }] } }, 'grant_invalid'],
    [{ list: { data: [{ id: 'bad' }] } }, 'identity_mismatch'],
    ...[undefined, [], ['CREATE_CONTENT']].map(tasks => [{ list: { data: [{ id, tasks }] } }, 'management_missing']),
    [{ list: { data: null } }, 'check_unavailable'],
    ...[null, [], { next: false }, { next: '' }, { cursors: { after: false } }, { cursors: { before: '' } }]
      .map(paging => [{ list: { data: [], paging } }, 'check_unavailable']),
    [{ list: { data: [], paging: { next: 'invalid' } } }, 'check_unavailable'],
    [{ list: { data: [], paging: { next: 'loop', cursors: { after: 'second' } } } }, 'check_unavailable'],
    [{ slug: 'pera' }, 'identity_mismatch'],
    [{ row: { branch_id: account } }, 'source_unavailable'],
  ]) {
    const f = legacyUser({ list: { data: [] }, ...patch });
    assert.deepEqual(await f.call(), { status: 200, ok: false, reason });
    assert.equal(f.reads.some(r => r.url.includes('access_token')), false);
  }
});

test('the directly resolved Page must match its target, app, user, expiry, granular read scope and own profile', async () => {
  const id = '887035347819963';
  for (const [patch, reason] of [
    ...[{ id: '222' }, { name: 'Other Page' }, { access_token: null }, { access_token: 'fixture-provider' }]
      .map(direct => [{ direct }, 'identity_mismatch']),
    ...[undefined, [], [{ scope: 'pages_read_engagement' }], [{ scope: 'pages_show_list', target_ids: [id] }]]
      .map(granular_scopes => [{ page: { granular_scopes } }, 'page_target_missing']),
    [{ page: { granular_scopes: [{ scope: 'pages_read_engagement', target_ids: ['222'] }] } }, 'page_scope'],
    [{ page: { type: 'USER' } }, 'grant_type'],
    [{ page: { app_id: '1' } }, 'app_mismatch'],
    [{ page: { user_id: '302' } }, 'user_mismatch'],
    [{ page: { profile_id: '222' } }, 'identity_mismatch'],
    [{ page: { data_access_expires_at: 1 } }, 'grant_expired'],
    [{ page: { is_valid: false } }, 'grant_invalid'],
    [{ owner: { id: '222' } }, 'identity_mismatch'],
    [{ owner: { name: 'Other Page' } }, 'identity_mismatch'],
  ]) {
    const f = legacyUser({ list: { data: [] }, ...patch });
    assert.deepEqual(await f.call(), { status: 200, ok: false, reason });
    assert.equal(f.reads.filter(r => r.url.includes('access_token')).length, 1);
    assert.equal(f.reads.some(r => r.init.headers.Authorization === 'Bearer fixture-resolved-page'), !!patch.owner);
  }
});

test('direct Rejoice proof never overrides explicit denial from either Page lookup', async () => {
  for (const patch of [{ direct: { tasks: ['ANALYZE'] } }, { owner: { tasks: ['CREATE_CONTENT'] } },
    { direct: { tasks: ['MANAGE', null] } }, { owner: { tasks: [] } }]) {
    const f = legacyUser({ list: { data: [] }, ...patch });
    assert.deepEqual(await f.call(), { status: 200, ok: false, reason: 'management_missing' });
  }
});

test('a verified private Rejoice grant is live-tested without falling back to the legacy token', async () => {
  const id = '887035347819963', name = 'Rejoice, the app';
  const credentials = { ...facebook, credential_id: account, platform_user_id: id, platform_metadata: { page_id: id } };
  const data = { state: 'active', page_id: id, access_token: 'synthetic-private-page' };
  const check = (renewal, page = { id, name }, role = 'owner') =>
    fixture('test-social-connection', { credentials, renewal, graph: () => page, role });
  const ok = check({ data });
  assert.deepEqual(await ok.call(), { status: 200, ok: true, username: name });
  assert.equal(ok.rpc[1].params.p_branch_id, branch);
  assert.equal(ok.reads.length, 1);
  assert.match(ok.reads[0].url, /\/me\?fields=id,name$/);
  assert.equal(ok.reads[0].init.headers.Authorization, 'Bearer synthetic-private-page');
  const staff = check({ data }, undefined, 'operator');
  assert.equal((await staff.call()).status, 403);
  assert.equal(staff.rpc.length + staff.reads.length, 0);
  for (const renewal of [
    { error: { message: 'synthetic-private-page' } }, { data: {} },
    ...[{ state: 'expired' }, { state: 'revoked' }, { page_id: '9002' }, { access_token: null }]
      .map(patch => ({ data: { ...data, ...patch } })),
  ]) {
    const f = check(renewal);
    const result = await f.call();
    assert.equal(result.ok, false);
    assert.doesNotMatch(JSON.stringify(result), /synthetic-private-page/);
    assert.equal(f.reads.length, 0);
  }
  for (const page of [{ id: '9002', name }, { id, name: 'Other' }, { error: { message: 'synthetic-private-page' } }]) {
    const f = check({ data }, page);
    const result = await f.call();
    assert.equal(result.ok, false);
    assert.doesNotMatch(JSON.stringify(result), /synthetic-private-page/);
    assert.equal(f.reads.length, 1);
  }
});

test('wrong app, shared, wrong branch, scoped, or dedicated Page records never use the developer path', async () => {
  for (const options of [
    { slug: 'pera' }, { credentials: { credential_id: branch } }, { credentials: { expected_external_account_id: '222' } },
    ...[{ app_id: '1' }, { is_valid: false }, { branch_id: account }, { legacy_page_token_encrypted: 'dedicated' },
      { platform: 'instagram' }, { shared_credential_id: branch }, { branch_social_account_id: account }]
      .map(row => ({ row })),
  ]) {
    const f = legacyUser(options);
    assert.equal((await f.call()).ok, false);
    assert.ok(f.reads.length <= 1);
  }
  const denied = legacyUser({ role: 'operator' });
  assert.equal((await denied.call()).status, 403);
  assert.equal(denied.reads.length + denied.rpc.length, 0);
});

test('legacy Facebook verification stops on any uncertain proof without leaking provider data', async () => {
  const managed = { id: '887035347819963', tasks: ['MANAGE'] };
  for (const options of [
    { grant: { type: 'PAGE' } }, { grant: { user_id: '302' } }, { grant: { app_id: '1' } },
    { grant: { is_valid: false } }, { grant: { expires_at: 100 } }, { grant: { scopes: ['pages_show_list'] } },
    { grant: { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['222'] }] } },
    { list: { data: [managed, managed] } }, { list: { data: [] }, grant: { granular_scopes: [] } },
    { list: { data: [{ ...managed, tasks: ['CREATE_CONTENT'] }] } },
    { list: { data: [managed], paging: { next: 'loop', cursors: { after: 'second' } } } },
    { page: { profile_id: '222' } }, { page: { user_id: '302' } }, { page: { type: 'USER' } },
    { page: { app_id: '1' } }, { page: { data_access_expires_at: 1 } }, { page: { scopes: [] } },
    { grant: { data_access_expires_at: 0 } }, { page: { data_access_expires_at: 0 } },
    { page: { granular_scopes: [{ scope: 'pages_manage_posts', target_ids: [managed.id, '222'] }] } },
    { grant: { granular_scopes: [{ scope: 'pages_show_list', target_ids: [managed.id, 'bad'] }] } },
    { owner: { id: '222' } }, { owner: { name: 'Other Page' } }, { denied: true }, { denied: 'page' }, { failNetwork: true },
  ]) {
    const result = await legacyUser(options).call();
    assert.equal(result.ok, false);
    if (options.denied === true) assert.equal(result.reason, 'login_required');
    else if (options.failNetwork || options.denied === 'page') assert.equal(result.reason, 'check_unavailable');
    else assert.match(result.reason, /^(identity_mismatch|check_unavailable|grant_invalid|app_mismatch|grant_type|user_mismatch|expiry_unknown|grant_expired|read_scope|page_scope|page_target_missing|page_missing|management_missing)$/);
    assert.deepEqual(Object.keys(result).sort(), ['ok','reason','status']);
  }
});

test('failed checks distinguish a missing Page from an invalid proof or missing management rights', async () => {
  for (const [options, reason] of [
    [{ row: { is_valid: false } }, 'source_unavailable'],
    [{ grant: { is_valid: false } }, 'grant_invalid'],
    [{ grant: { app_id: '1' } }, 'app_mismatch'],
    [{ grant: { type: 'PAGE' } }, 'grant_type'],
    [{ grant: { expires_at: 10 } }, 'grant_expired'],
    [{ grant: { data_access_expires_at: 0 } }, 'expiry_unknown'],
    [{ grant: { data_access_expires_at: null } }, 'expiry_unknown'],
    [{ grant: { user_id: '302' } }, 'user_mismatch'],
    [{ grant: { scopes: [] } }, 'read_scope'],
    [{ grant: { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['1'] }] } }, 'page_scope'],
    [{ page: { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['887035347819963', '222'] }] } }, 'page_target_missing'],
    [{ list: { data: [] }, grant: { granular_scopes: [] } }, 'page_missing'],
    [{ list: { data: [{ id: '887035347819963', tasks: ['CREATE_CONTENT'] }] } }, 'management_missing'],
    [{ page: { profile_id: '222' } }, 'identity_mismatch'],
  ]) {
    const f = legacyUser(options);
    const result = await f.call();
    assert.deepEqual(result, { status: 200, ok: false, reason });
    assert.ok(!f.reads.some(r => r.init.headers.Authorization === 'Bearer fixture-resolved-page'));
    const api = load('services/socialService.ts', {
      '../lib/supabase': { supabase: { functions: { invoke: async () => ({ data: result }) } } },
      '../constants': { WEBHOOK_SPECS: {} },
    });
    const display = await api.testConnection(branch, 'facebook');
    assert.equal(display.ok, false);
    assert.ok(display.guidance);
    assert.doesNotMatch(display.guidance, /fixture-|887035347819963|access_token/);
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

test('only fixed Facebook guidance reaches the identity card', async () => {
  for (const [platform, reason, expected] of [
    ['facebook', 'login_required', /rejected the saved Facebook login/],
    ['facebook', 'identity_mismatch', /did not match/],
    ['facebook', 'check_unavailable', /unavailable/],
    ['facebook', 'access_unconfirmed', /confirm access/],
    ['instagram', 'login_required'], ['facebook', 'arbitrary-provider-error'], ['facebook', '__proto__'],
  ]) {
    const api = load('services/socialService.ts', {
      '../lib/supabase': { supabase: { functions: { invoke: async () => ({
        data: { ok: false, reason, error: 'arbitrary-provider-error', username: 'private-name' },
      }) } } },
      '../constants': { WEBHOOK_SPECS: {} },
    });
    const result = await api.testConnection(branch, platform);
    assert.equal(result.ok, false);
    if (expected) assert.match(result.guidance, expected);
    else assert.equal(result.guidance, undefined);
    assert.doesNotMatch(JSON.stringify(result), /arbitrary-provider-error|private-name/);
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

test('TikTok connection checks use only basic fields and keep the branch and open ID checks', async () => {
  const credentials = { ...facebook, platform: 'tiktok', platform_user_id: '9101', platform_metadata: { open_id: '9101' } };
  const body = { platform: 'tiktok' };
  const graph = url => new URL(url).searchParams.get('fields') === 'open_id,display_name'
    ? { error: { code: 'ok' }, data: { user: { open_id: '9101', display_name: 'Garden' } } }
    : { error: { code: 'scope_not_authorized' } };
  const check = fixture('test-social-connection', { credentials, graph });
  assert.deepEqual(await check.call({ body }), { status: 200, ok: true, username: 'Garden' });
  assert.equal(check.reads.length, 1);
  assert.equal(check.reads[0].url, 'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name');
  const wrongBranch = fixture('test-social-connection', { credentials: { ...credentials, branch_id: account }, graph });
  assert.equal((await wrongBranch.call({ body })).ok, false);
  assert.equal(wrongBranch.reads.length, 0);
  for (const reply of [
    { error: { code: 'scope_not_authorized' }, data: { user: { open_id: '9101', display_name: 'Garden' } } },
    { data: { user: { open_id: 'other', display_name: 'Garden' } } },
    { data: { user: { display_name: 'Garden' } } },
  ]) {
    const denied = fixture('test-social-connection', { credentials, graph: () => reply });
    assert.equal((await denied.call({ body })).ok, false);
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
