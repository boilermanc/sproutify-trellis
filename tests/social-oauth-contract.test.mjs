import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as metaFlow from '../supabase/functions/social-oauth/meta-flow.mjs';

const oauth = await readFile(new URL('../supabase/functions/social-oauth/index.ts', import.meta.url), 'utf8');
const wizard = await readFile(new URL('../pages/PlatformSetupWizard.tsx', import.meta.url), 'utf8');

test('Meta uses the authenticated identity handler and cannot reach the legacy credential upsert', () => {
  assert.match(oauth, /await handleMetaRequest\(req,/);
  assert.match(oauth, /await requireTrellisUser\(request, \["owner", "admin"\]\)/);
  assert.doesNotMatch(oauth, /^\s*(facebook|instagram):\s*\{/m);
  assert.equal(oauth.match(/!Object\.hasOwn\(PLATFORM_CONFIGS, platform\)/g)?.length, 2);
  const guard = oauth.indexOf('if (meta) return meta');
  const upsert = oauth.indexOf('"upsert_social_credential"');
  assert.ok(guard >= 0, 'Meta handler must return its response');
  assert.ok(upsert >= 0, 'Legacy OAuth must retain the credential upsert');
  assert.ok(guard < upsert, 'Meta must return before the legacy credential upsert');
});

test('the setup wizard live-tests an active credential before reporting success', () => {
  assert.match(wizard, /const live = await testConnection\(/);
  assert.match(wizard, /if \(live\.ok\) \{\s*setIsConnected\(true\)/);
  assert.match(wizard, /setConnectError\(live\.error/);
});

const handlerScript = new vm.Script(ts.transpile(oauth, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }));
const branch = '6036db1e-ef9b-4789-bac0-532435454095';
const readScope = 'user.info.basic,video.list';

test('deployed handler routes approvals to the dedicated Trellis RPC and never rotates the Rejoice app', async () => {
  let handler;
  const calls = [];
  const who = { role: 'owner', operatorId: crypto.randomUUID(), userId: crypto.randomUUID() };
  const sessionId = crypto.randomUUID();
  const base = { platform: 'facebook', branchId: branch };
  const confirm = { pageId: '1616428924879090', appId: '1914313466690825', revision: 'b'.repeat(64) };
  const status = { ...confirm, appLabel: 'Trellis', canRotate: false, state: 'ready', pageName: 'Frontage IQ' };
  const db = { async rpc(name, args) {
    calls.push([name, args.p_action, args.p_data]);
    return { data: args.p_action === 'status' ? { ...status, hidden: 'omit' } : { success: true } };
  } };
  handlerScript.runInNewContext({
    exports: {}, URL, URLSearchParams, Response, Request, btoa, atob, crypto, AbortSignal,
    Deno: { env: { get: () => 'https://hub.test' }, serve(fn) { handler = fn; } },
    require(name) {
      if (name === './meta-flow.mjs') return metaFlow;
      if (name === '../_shared/posthog.ts') return { adminClient: () => db, requireTrellisUser: async () => who };
      throw new Error('Unexpected import ' + name);
    },
  });
  const claims = Buffer.from(JSON.stringify({ sub: who.userId, session_id: sessionId })).toString('base64url');
  const request = (action, fields = {}) => handler(new Request('https://hub.test/functions/v1/social-oauth', {
    method: 'POST', body: JSON.stringify({ ...base, action, ...fields }),
    headers: { origin: 'https://hub.test', 'content-type': 'application/json', authorization: 'Bearer fixture.' + claims + '.fixture' },
  }));
  assert.deepEqual(await (await request('adminStatus')).json(), { success: true, ...status });
  assert.deepEqual(await (await request('adminApprove', confirm)).json(), { success: true });
  assert.equal((await request('adminRotate', confirm)).status, 400);
  assert.equal((await request('adminApprove', { ...confirm, appId: '2339658906483600' })).status, 400);
  const actor = { ...base, actorId: who.operatorId, sessionId };
  assert.deepEqual(calls, [
    ['trellis_meta_page_step', 'status', actor],
    ['trellis_meta_page_step', 'approve', { ...actor, ...confirm }],
  ]);
});

async function tikTokFlow(token = {}, profile = { open_id: 'account' }) {
  let handler;
  const writes = [];
  const calls = [];
  const db = { async rpc(name, args) {
    if (name === 'get_social_credential') return { data: { success: true, app_id: 'app', app_secret: 'fixture' } };
    writes.push({ name, args });
    return { data: { success: true } };
  } };
  handlerScript.runInNewContext({
    exports: {}, URL, URLSearchParams, Response, Request, btoa, atob, crypto, AbortSignal,
    Deno: { env: { get: () => 'https://hub.test' }, serve(fn) { handler = fn; } },
    require(name) {
      if (name === './meta-flow.mjs') return { handleMetaRequest: async () => null };
      if (name === '../_shared/posthog.ts') return { adminClient: () => db };
      throw new Error('Unexpected import ' + name);
    },
    async fetch(url) {
      const { origin, pathname } = new URL(url);
      calls.push(pathname);
      assert.equal(origin, 'https://open.tiktokapis.com');
      if (pathname === '/v2/oauth/token/') return Response.json({
        access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600,
        scope: readScope, open_id: 'account', ...token,
      });
      if (pathname === '/v2/user/info/') return Response.json({
        error: { code: 'ok' }, data: { user: { ...profile, display_name: 'Example' } },
      });
      throw new Error('Unexpected TikTok endpoint ' + pathname);
    },
  });
  const response = await handler(new Request('https://hub.test/functions/v1/social-oauth?platform=tiktok&branch_id=' + branch));
  assert.equal(response.status, 302);
  const redirect = new URL(response.headers.get('location'));
  const callback = new URL(redirect.searchParams.get('redirect_uri'));
  callback.searchParams.set('code', 'fixture-code');
  callback.searchParams.set('state', redirect.searchParams.get('state'));
  return { redirect, writes, calls, finish: () => handler(new Request(callback)) };
}

test('TikTok asks for just basic identity and video metrics', async () => {
  const { redirect, writes } = await tikTokFlow();
  assert.equal(redirect.origin + redirect.pathname, 'https://www.tiktok.com/v2/auth/authorize/');
  assert.deepEqual(redirect.searchParams.getAll('scope'), [readScope]);
  assert.equal(writes.length, 0);
});

test('TikTok saves an exact read-only grant in either order for the verified account and branch', async () => {
  for (const scope of [readScope, 'video.list,user.info.basic']) {
    const { finish, writes, calls } = await tikTokFlow({ scope });
    assert.equal((await finish()).status, 200);
    assert.deepEqual(calls, ['/v2/oauth/token/', '/v2/user/info/']);
    assert.deepEqual(writes.map(w => w.name), ['upsert_social_credential']);
    const { args } = writes[0];
    assert.equal(args.p_branch_id, branch);
    assert.equal(args.p_platform, 'tiktok');
    assert.equal(args.p_status, 'active');
    assert.equal(args.p_refresh_token, 'fixture-refresh');
    assert.equal(args.p_platform_metadata.open_id, 'account');
    assert.deepEqual([...args.p_granted_scopes].sort(), readScope.split(','));
  }
});

test('TikTok never stores a missing, partial, malformed or expanded grant', async () => {
  for (const scope of [undefined, '', 'user.info.basic', 'video.list', ['user.info.basic', 'video.list'],
    'user.info.basic video.list', 'user.info.basic,,video.list', readScope + ',video.list',
    'user.info.basic,user.info.basic', readScope + ',video.publish',
    readScope + ',video.upload', readScope + ',unknown.scope']) {
    const { finish, writes, calls } = await tikTokFlow({ scope });
    const response = await finish();
    assert.equal(writes.length, 0, String(scope));
    assert.equal(response.status, 400, String(scope));
    assert.deepEqual(calls, ['/v2/oauth/token/']);
  }
});

test('TikTok refuses missing or conflicting token and profile identities', async () => {
  for (const [token, profile] of [[{ open_id: undefined }], [{}, {}], [{}, { open_id: 'other' }]]) {
    const { finish, writes } = await tikTokFlow(token, profile);
    const response = await finish();
    assert.equal(writes.length, 0);
    assert.equal(response.status, 400);
  }
});

test('a read-only connection cannot reuse a previous refresh token', async () => {
  for (const refresh_token of [undefined, '', '  ']) {
    const { finish, writes } = await tikTokFlow({ refresh_token });
    assert.equal((await finish()).status, 400);
    assert.equal(writes.length, 0);
  }
});
