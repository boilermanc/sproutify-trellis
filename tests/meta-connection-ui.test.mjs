import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  activeIdentity, confirmMetaIdentity, validateMetaAuthorization, validateMetaOptions,
} from '../services/metaConnectionService.ts';

const facebook = { branchId: 'fixture', platform: 'facebook' };
const instagram = { ...facebook, platform: 'instagram' };
const callback = 'https://hub.example.invalid/functions/v1/social-oauth/callback';
const scopes = ['pages_show_list', 'pages_read_engagement'];
const igScopes = [...scopes, 'instagram_basic'];
const binding = {
  id: 'approved-1', appLabel: 'Fixture app', pageName: 'Fixture Page', pageId: '910001',
  instagramId: '920001', connected: true, expiresAt: '2099-12-31T00:00:00.000Z',
};

test('only approved identity scopes and public, unambiguous binding data are displayable', () => {
  const options = { scopes: igScopes, bindings: [binding] };
  assert.deepEqual(validateMetaOptions(options, 'instagram'), options);
  assert.throws(() => validateMetaOptions(options, 'facebook'));
  for (const patch of [
    { bindings: [binding, binding] }, { bindings: [{ ...binding, access_token: 'synthetic' }] },
    { bindings: [{ ...binding, pageId: 'page name' }] }, { bindings: [{ ...binding, instagramId: 12345 }] },
    { scopes }, { scopes: [...igScopes, 'instagram_content_publish'] }, { scopes: [...igScopes, igScopes[0]] },
  ]) assert.throws(() => validateMetaOptions({ ...options, ...patch }, 'instagram'));
  const empty = { scopes, bindings: [] };
  assert.deepEqual(validateMetaOptions(empty, 'facebook'), empty);
});

test('login navigation is limited to the expected Facebook code dialog, callback and platform permissions', () => {
  const base = 'https://www.facebook.com/v24.0/dialog/oauth';
  const params = {
    redirect_uri: callback, response_type: 'code', client_id: '900001',
    state: 'meta.00000000-0000-4000-8000-000000000001', scope: scopes.join(','),
  };
  const url = (patch = {}) => base + '?' + new URLSearchParams({ ...params, ...patch });
  const validate = value => validateMetaAuthorization(value, facebook, callback);
  assert.equal(validate(url()), url());
  const igUrl = url({ scope: igScopes.join(',') });
  assert.equal(validateMetaAuthorization(igUrl, instagram, callback), igUrl);
  for (const value of [
    igUrl, url({ response_type: 'token' }), url({ redirect_uri: callback + '/other' }),
    url({ state: 'another-flow' }), url({ client_id: '' }), url({ access_token: 'synthetic' }),
    url({ scope: 'pages_show_list,pages_manage_posts' }), url() + '&scope=pages_manage_posts',
    url().replace('www.facebook.com', 'www.facebook.com.example.invalid'),
    url().replace('https://', 'https://other@'), url().replace('/dialog/oauth', '/redirect'),
    url().replace('https://', 'http://'), url() + '#redirect',
  ]) assert.throws(() => validate(value));
});

test('verification binds both the callback result and a fresh, unexpired grant to the reviewed identity', () => {
  const approved = { ...binding, connected: false, expiresAt: null };
  const result = { pageId: binding.pageId, instagramId: binding.instagramId };
  const fresh = { scopes: igScopes, bindings: [binding] };
  assert.equal(confirmMetaIdentity(approved, result, fresh), true);
  assert.equal(confirmMetaIdentity(binding, { ...result, instagramId: null }, fresh), false);
  assert.equal(confirmMetaIdentity(binding, { ...result, pageId: '910002' }, fresh), false);
  assert.equal(activeIdentity(approved), false);
  for (const patch of [
    { pageId: '910003' }, { instagramId: '920003' }, { id: 'approved-2' }, { appLabel: 'Another app' },
    { pageName: 'Another Page' }, { connected: false }, { expiresAt: null }, { expiresAt: '2001-01-01T00:00:00Z' },
  ]) {
    assert.equal(confirmMetaIdentity(approved, result, { ...fresh, bindings: [{ ...binding, ...patch }] }), false);
  }
});

async function offlineServer(t, hub = 'throw Error("Unexpected Hub initialization");') {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' },
    plugins: [{
      name: 'offline-social', enforce: 'pre',
      load(id) {
        if (id.endsWith('/services/socialService.ts')) return 'export const checkConnections = () => { throw Error("Unexpected live lookup"); };';
        if (id.endsWith('/lib/supabase.ts')) return hub;
      },
    }],
  });
  t.after(() => server.close());
  return server;
}

test('only a confirmed failed finish permits a new login and shows fixed guidance', async t => {
  const server = await offlineServer(t, 'export const supabase = { functions: {} };');
  const { supabase } = await server.ssrLoadModule('/lib/supabase.ts');
  const { metaConnectionService: api, MetaTerminalError, MetaPendingError } =
    await server.ssrLoadModule('/services/metaConnectionService.ts');
  const attempt = { ...facebook, attemptId: 'synthetic' };
  const failure = { success: false, terminal: true, reason: 'page_missing' };
  const respond = (body, status = 400) => {
    supabase.functions.invoke = () => ({ error: { context: Response.json(body, { status }) } });
  };
  for (const [reason, message] of [
    ['page_missing', /approved Page/], ['management_missing', /full access/],
    ['scope_mismatch', /read-only request/], ['identity_mismatch', /Page ID/],
    ['provider_rejected', /complete the check with Meta/], ['save_failed', /could not save/],
    ['grant_invalid', /validate this grant/], ['unavailable', /new login later/],
    ['exchange_invalid', /validate the login exchange/], ['user_expiry', /expiry for the Facebook user/],
    ['page_expiry', /expiry for the Page credential/], ['read_verified_not_saved', /verified once.*No new connection was saved/],
  ]) {
    respond({ ...failure, reason });
    await assert.rejects(api.finish(attempt), err => err instanceof MetaTerminalError && message.test(err.guidance));
  }
  respond({ success: false, pending: true }, 409);
  await assert.rejects(api.finish(attempt), MetaPendingError);
  const ambiguous = err => !(err instanceof MetaTerminalError) && !err.guidance && !err.message.includes('private-marker');
  for (const patch of [
    { terminal: false }, { terminal: 'true' }, { success: true }, { reason: '__proto__' },
    { reason: 'private-marker' }, { error: 'private-marker' }, { pending: false },
  ]) {
    respond({ ...failure, ...patch });
    await assert.rejects(api.finish(attempt), ambiguous);
  }
  respond(failure);
  await assert.rejects(api.options(facebook), ambiguous);
  await assert.rejects(api.cancel(attempt), ambiguous);
  respond(failure, 200);
  await assert.rejects(api.finish(attempt), ambiguous);
  supabase.functions.invoke = () => ({ data: failure });
  await assert.rejects(api.finish(attempt), ambiguous);
  supabase.functions.invoke = () => ({ error: { context: new Response('private-marker', { status: 502 }) } });
  await assert.rejects(api.finish(attempt), ambiguous);
});

test('Platform Setup only offers the four intended identities and never initializes a live client in the fixture', async t => {
  const server = await offlineServer(t);
  await t.test('Page approval starts unchecked and requires full access to this exact Page', async () => {
    const { MetaAdminConfirmation } = await server.ssrLoadModule('/components/MetaAdminControls.tsx');
    const status = { state: 'ready', pageName: 'Fixture Page', pageId: '910001' };
    const form = renderToStaticMarkup(createElement(MetaAdminConfirmation, { status, disabled: false }));
    assert.match(form, /both Rejoice connections.*Meta Business Suite.*full access.*exact name and ID.*Fixture Page \(910001\)/);
    assert.match(form, /<input type="checkbox"/);
    assert.doesNotMatch(form, /<input[^>]*checked/);
    assert.match(form, /<button[^>]*disabled[^>]*>Approve Page/);
  });
  const { default: Wizard, RejoiceIdentityCheck } = await server.ssrLoadModule('/pages/PlatformSetupWizard.tsx');
  const source = { id: 'source', slug: 'rejoice', is_active: true };
  const row = { credential_id: 'row', platform: 'facebook', is_connected: true, platform_user_id: '887035347819963' };
  const diagnostic = overrides => renderToStaticMarkup(createElement(RejoiceIdentityCheck, {
    allowed: true, branch: source, platform: 'facebook', rows: [row], onReconnect: () => assert.fail('Unexpected reconnect'), ...overrides,
  }));
  assert.match(diagnostic({}), /Check Rejoice Facebook Page identity/);
  assert.match(diagnostic({}), /Reconnect Facebook/);
  assert.doesNotMatch(diagnostic({ rows: [{ ...row, platform_user_id: '9001' }] }), /Reconnect Facebook/);
  const ig = diagnostic({ platform: 'instagram', rows: [{ ...row, platform: 'instagram' }] });
  assert.match(ig, /Check Rejoice Instagram account identity/);
  assert.doesNotMatch(ig, /Reconnect Facebook/);
  for (const denied of [
    { allowed: false }, { branch: { ...source, slug: 'pera' } }, { branch: { ...source, is_active: false } },
    { rows: [] }, { rows: [row, row] }, { platform: 'instagram' },
    ...[{ is_connected: false }, { credential_id: null }, { branch_social_account_id: 'other' }, { platform_user_id: 'missing' }]
      .map(patch => ({ rows: [{ ...row, ...patch }] })),
  ]) assert.equal(diagnostic(denied), '');
  const slugs = ['frontageiq', '247-morning-brief', 'sweetwater-technology', 'pera', 'pera-home', 'sweetwater-urban-farms', 'rekkrd', 'rejoice'];
  const branches = slugs.map(slug => ({ id: slug, name: slug, slug, is_active: true }));
  const render = list => renderToStaticMarkup(createElement(Wizard, { branches: list }));
  const shell = render(branches);
  for (const branch of branches) {
    const count = shell.split('aria-label="' + branch.name + ' · ').length - 1;
    assert.equal(count, slugs.indexOf(branch.slug) < 4 ? 2 : 0, branch.slug);
  }
  assert.match(render(branches.filter(b => b.slug !== 'pera')), /Pera Home is a separate product/);
  const { default: Setup, validateRejoiceOptions } = await server.ssrLoadModule('/components/MetaConnectionSetup.tsx');
  const setup = renderToStaticMarkup(createElement(Setup, { branch: branches[0], platform: 'instagram', client: {} }));
  assert.match(setup, /Local rehearsal/);
  assert.match(setup, /frontageiq · Instagram/);
  assert.doesNotMatch(setup, /password|App Secret|Create a New Meta App/);

  await t.test('Rejoice uses a separate Facebook login and never enters generic app administration', () => {
    const renderSetup = overrides => renderToStaticMarkup(createElement(Setup, {
      branch: { ...source, name: 'Rejoice' }, platform: 'facebook', reconnectRejoice: true, client: {}, ...overrides,
    }));
    assert.match(renderSetup({}), /Trellis keeps its saved publishing and Instagram credentials/);
    for (const denied of [{ reconnectRejoice: false }, { platform: 'instagram' }, { branch: branches[0] }]) {
      assert.match(renderSetup(denied), /Account unavailable/);
    }
  });

  await t.test('Rejoice requires one exact Facebook identity with unchanged read scopes before and after consent', () => {
    const exact = { ...binding, pageId: row.platform_user_id, appLabel: 'Rejoice', pageName: 'Rejoice, the app', instagramId: null };
    const valid = { scopes, bindings: [exact] };
    assert.deepEqual(validateRejoiceOptions(valid), valid);
    for (const patch of [
      { bindings: [] }, { bindings: [exact, { ...exact, id: 'other' }] }, { scopes: [...scopes, 'pages_manage_posts'] },
      ...[{ pageId: '9001' }, { pageName: 'Other Page' }, { appLabel: 'Other app' }, { instagramId: '9001' }]
        .map(change => ({ bindings: [{ ...exact, ...change }] })),
    ]) assert.throws(() => validateRejoiceOptions({ ...valid, ...patch }));
  });
});
