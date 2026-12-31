import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  activeIdentity, confirmMetaIdentity, validateMetaAuthorization, validateMetaOptions, validateTrellisOptions, watchMetaVerification,
} from '../services/metaConnectionService.ts';

const facebook = { branchId: 'fixture', platform: 'facebook' };
const instagram = { ...facebook, platform: 'instagram' };
const callback = 'https://hub.example.invalid/functions/v1/social-oauth/callback';
const scopes = ['pages_show_list', 'pages_read_engagement'];
const igScopes = [...scopes, 'instagram_basic'];
const publishScopes = [...scopes, 'pages_manage_posts'];
const trellisAppId = '1914313466690825';
const legacyRejoiceAppId = '2339658906483600';
const pages = [
  ['frontageiq', 'Frontage IQ', '1616428924879090', 'Trellis', trellisAppId],
  ['247-morning-brief', '24/7 Morning Brief', '1518246971375845', 'Trellis Morning Brief', '3724311734401210'],
  ['sweetwater-technology', 'Sweetwater Technology', '1451431684722407', 'Trellis Sweetwater Technology', '1172297758736016'],
  ['pera', 'Pera', '1508039525731255', 'Trellis Pera', '1489421586671603'],
  ['rejoice', 'Rejoice, the app', '887035347819963', 'Trellis Rejoice', '981570941560809'],
];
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

test('live Page options are limited to the exact brand identity and Trellis app, with Instagram on hold', () => {
  for (const [slug, pageName, pageId, appLabel] of pages) {
    const row = { ...binding, appLabel, pageName, pageId, instagramId: null };
    const valid = { scopes, bindings: [row] };
    assert.deepEqual(validateTrellisOptions(valid, 'facebook', slug), valid);
    assert.deepEqual(validateTrellisOptions({ scopes, bindings: [] }, 'facebook', slug).bindings, []);
    if (slug === 'rejoice') assert.throws(() => validateTrellisOptions({ scopes: igScopes, bindings: [] }, 'instagram', slug));
    else assert.deepEqual(validateTrellisOptions({ scopes: igScopes, bindings: [] }, 'instagram', slug).bindings, []);
    assert.throws(() => validateTrellisOptions({ scopes: igScopes, bindings: [row] }, 'instagram', slug));
    assert.throws(() => validateTrellisOptions({ scopes: [...scopes, 'pages_manage_posts'], bindings: [row] }, 'facebook', slug));
    for (const [other,,, otherLabel] of pages) {
      if (other === slug) continue;
      assert.throws(() => validateTrellisOptions(valid, 'facebook', other));
      const swapped = { scopes, bindings: [{ ...row, appLabel: otherLabel }] };
      assert.throws(() => validateTrellisOptions(swapped, 'facebook', slug));
      assert.equal(confirmMetaIdentity(row, row, swapped), false);
    }
    assert.throws(() => validateTrellisOptions(valid, 'facebook', 'pera-home'));
    assert.throws(() => validateTrellisOptions(valid, 'facebook', 'sweetwater-urban-farms'));
    for (const bindings of [
      [row, { ...row, id: 'another' }], [{ ...row, pageId: '9001' }], [{ ...row, appLabel: 'Rejoice' }],
      [{ ...row, appLabel: ' Trellis' }], [{ ...row, pageName: pageName + ' Home' }], [{ ...row, instagramId: '123' }],
    ]) assert.throws(() => validateTrellisOptions({ scopes, bindings }, 'facebook', slug));
  }
  for (const slug of ['pera-home', 'sweetwater-urban-farms', 'unknown']) {
    assert.throws(() => validateTrellisOptions({ scopes, bindings: [] }, 'facebook', slug));
  }
});

test('login navigation requires the exact client for the selected Facebook Page, callback and permissions', () => {
  const base = 'https://www.facebook.com/v24.0/dialog/oauth';
  const params = {
    redirect_uri: callback, response_type: 'code', client_id: trellisAppId,
    state: 'meta.00000000-0000-4000-8000-000000000001', scope: scopes.join(','),
  };
  const url = (patch = {}) => base + '?' + new URLSearchParams({ ...params, ...patch });
  const target = { ...facebook, pageId: pages[0][2], instagramId: null };
  const validate = (value, selection = target) => validateMetaAuthorization(value, selection, callback);
  const rejoiceUrl = url({ client_id: legacyRejoiceAppId });
  for (const [,, pageId,, appId] of pages) {
    const expected = url({ client_id: appId });
    assert.equal(validate(expected, { ...target, pageId }), expected);
    for (const [,, otherPageId] of pages) {
      if (otherPageId !== pageId) assert.throws(() => validate(expected, { ...target, pageId: otherPageId }));
    }
    assert.throws(() => validate(expected + '&client_id=' + trellisAppId, { ...target, pageId }));
    for (const scope of ['pages_show_list', scopes.join(',') + ',pages_manage_posts', igScopes.join(',')]) {
      assert.throws(() => validate(url({ client_id: appId, scope }), { ...target, pageId }));
    }
    assert.throws(() => validate(rejoiceUrl, { ...target, pageId }));
  }
  assert.throws(() => validate(url(), { ...target, pageId: '9999' }));
  assert.throws(() => validate(url(), { ...target, instagramId: '9999' }));
  const igUrl = url({ scope: igScopes.join(',') });
  assert.throws(() => validate(igUrl, { ...target, ...instagram }));
  for (const value of [
    igUrl, url({ response_type: 'token' }), url({ redirect_uri: callback + '/other' }),
    url({ state: 'another-flow' }), url({ client_id: '' }), url({ client_id: '900001' }), url({ access_token: 'synthetic' }),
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

test('publishing is limited to five exact Page apps and cannot reuse an identity login', () => {
  const login = (id, requested) => 'https://www.facebook.com/v24.0/dialog/oauth?' + new URLSearchParams({
    redirect_uri: callback, response_type: 'code', client_id: id, state: 'meta.' + crypto.randomUUID(), scope: requested.join(','),
  });
  for (const [,, pageId,, appId] of pages) {
    const target = { ...facebook, pageId, instagramId: null };
    const url = login(appId, publishScopes);
    const validate = (value, selection = target) => validateMetaAuthorization(value, selection, callback, 'publishing');
    assert.equal(validate(url), url);
    assert.throws(() => validateMetaAuthorization(url, target, callback));
    for (const wrong of [scopes, igScopes, [...publishScopes, 'business_management'], [...publishScopes, 'pages_manage_posts']]) {
      assert.throws(() => validate(login(appId, wrong)));
    }
    for (const [,, otherId] of pages) if (otherId !== pageId) assert.throws(() => validate(url, { ...target, pageId: otherId }));
    assert.throws(() => validate(url, { ...target, ...instagram }));
    assert.throws(() => validate(url, { ...target, instagramId: '12345' }));
    assert.throws(() => validate(login(legacyRejoiceAppId, publishScopes)));
  }
});

async function offlineServer(t, hub = 'throw Error("Unexpected Hub initialization");') {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(new URL(callback).origin) },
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

test('dedicated Page logins cancel before navigating to the old app or broader permissions', async t => {
  const server = await offlineServer(t, 'export const supabase = { functions: {} };');
  const { supabase } = await server.ssrLoadModule('/lib/supabase.ts');
  const { metaConnectionService: api } = await server.ssrLoadModule('/services/metaConnectionService.ts');
  const oldWindow = globalThis.window;
  t.after(() => {
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
  });
  const cases = pages.filter(row => row[4] !== trellisAppId).flatMap(([,, pageId,, appId]) => [
    [pageId, trellisAppId, scopes.join(','), false], [pageId, appId, igScopes.join(','), false],
    [pageId, legacyRejoiceAppId, scopes.join(','), false],
    [pageId, appId, scopes.join(','), true],
  ]);
  for (const [pageId, clientId, scope, allowed] of cases) {
    const input = { ...facebook, bindingId: crypto.randomUUID(), pageId, instagramId: null };
    const attemptId = crypto.randomUUID();
    const authorizationUrl = 'https://www.facebook.com/v24.0/dialog/oauth?' + new URLSearchParams({
      redirect_uri: callback, response_type: 'code', client_id: clientId, state: 'meta.' + crypto.randomUUID(), scope,
    });
    const calls = [];
    const popup = { close: () => calls.push('closed'), location: { replace: url => calls.push(url) } };
    globalThis.window = { open: url => { assert.equal(url, 'about:blank'); return popup; } };
    supabase.functions.invoke = (_, { body }) => {
      calls.push(body);
      return { data: body.action === 'begin' ? { success: true, attemptId, authorizationUrl } : { success: true } };
    };
    const request = { ...input, action: 'begin' };
    if (allowed) {
      assert.deepEqual(await api.begin(input), { attemptId });
      assert.deepEqual(calls, [request, authorizationUrl]);
    } else {
      await assert.rejects(api.begin(input));
      assert.deepEqual(calls, [request, 'closed', { ...facebook, action: 'cancel', attemptId }]);
    }
    assert.equal(popup.opener, null);
  }
});

test('publishing options reject unapproved branches, wrong bindings and mixed read and write results', async t => {
  const server = await offlineServer(t, 'export const supabase = { functions: {} };');
  const { supabase } = await server.ssrLoadModule('/lib/supabase.ts');
  const { fetchFacebookPublishingOptions, facebookPublishingAccess } = await server.ssrLoadModule('/services/metaConnectionService.ts');
  const branchId = crypto.randomUUID();
  let response;
  const calls = [];
  supabase.functions.invoke = (name, { body }) => {
    assert.equal(name, 'social-oauth');
    calls.push(body);
    return { data: { success: true, ...response } };
  };
  for (const slug of ['pera-home', 'sweetwater-urban-farms', 'unknown']) {
    await assert.rejects(fetchFacebookPublishingOptions(branchId, slug));
  }
  assert.equal(calls.length, 0);
  for (const [slug, pageName, pageId, appLabel] of pages) {
    const read = { ...binding, id: crypto.randomUUID(), appLabel, pageName, pageId, instagramId: null };
    const api = facebookPublishingAccess(branchId, slug, read);
    const off = { ...read, connected: false, expiresAt: null };
    const valid = { scopes: publishScopes, bindings: [off] };
    response = valid;
    assert.deepEqual(await fetchFacebookPublishingOptions(branchId, slug), valid);
    assert.equal(activeIdentity((await api.options()).bindings[0]), false);
    response = { ...valid, bindings: [] };
    assert.deepEqual((await fetchFacebookPublishingOptions(branchId, slug)).bindings, []);
    await assert.rejects(api.options());
    response = { ...valid, bindings: [{ ...off, id: crypto.randomUUID() }] };
    await assert.rejects(api.options());
    for (const patch of [
      { scopes }, { scopes: igScopes }, { scopes: [...publishScopes, 'pages_manage_metadata'] },
      { bindings: [off, { ...off, id: crypto.randomUUID() }] },
      ...[{ appLabel: 'Other app' }, { appLabel: 'Rejoice' }, { pageId: '9001' }, { pageName: 'Pera Home' },
        { instagramId: '12345' }, { token: 'synthetic' }, { id: 'unknown' }].map(fields => ({ bindings: [{ ...off, ...fields }] })),
    ]) {
      response = { ...valid, ...patch };
      await assert.rejects(fetchFacebookPublishingOptions(branchId, slug));
    }
    await assert.rejects(api.begin(false));
    await assert.rejects(api.disable(false));
    await assert.rejects(facebookPublishingAccess(branchId, slug, off).begin(true));
    await assert.rejects(facebookPublishingAccess(branchId, slug, { ...read, expiresAt: '2001-01-01T00:00:00Z' }).begin(true));
    await assert.rejects(facebookPublishingAccess(branchId, 'pera-home', read).disable(true));
  }
  for (const body of calls) assert.deepEqual(body, { action: 'publishOptions', branchId, platform: 'facebook' });
});

test('confirmed Facebook publishing login and disable only call the matching permission operations', async t => {
  const server = await offlineServer(t, 'export const supabase = { functions: {} };');
  const { supabase } = await server.ssrLoadModule('/lib/supabase.ts');
  const { facebookPublishingAccess, MetaPendingError, MetaTerminalError } = await server.ssrLoadModule('/services/metaConnectionService.ts');
  const oldWindow = globalThis.window;
  t.after(() => {
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
  });
  for (const [slug, pageName, pageId, appLabel, appId] of pages) {
    const base = { branchId: crypto.randomUUID(), platform: 'facebook' };
    const read = { ...binding, id: crypto.randomUUID(), appLabel, pageName, pageId, instagramId: null };
    const api = facebookPublishingAccess(base.branchId, slug, read);
    const selection = { ...base, pageId, bindingId: read.id, confirmed: true };
    const attemptId = crypto.randomUUID();
    const calls = [];
    const navigations = [];
    let closeCount = 0, requested = scopes, finish;
    globalThis.window = { open: () => ({ close: () => closeCount++, location: { replace: url => navigations.push(url) } }) };
    supabase.functions.invoke = (name, { body }) => {
      assert.equal(name, 'social-oauth');
      calls.push(body);
      if (body.action === 'publishBegin') {
        const authorizationUrl = 'https://www.facebook.com/v24.0/dialog/oauth?' + new URLSearchParams({
          redirect_uri: callback, response_type: 'code', client_id: appId, state: 'meta.' + crypto.randomUUID(), scope: requested.join(','),
        });
        return { data: { success: true, attemptId, authorizationUrl } };
      }
      if (body.action === 'publishFinish') return finish;
      return { data: { success: true } };
    };
    const begin = { ...selection, action: 'publishBegin', instagramId: null };
    const cancel = { ...base, attemptId, action: 'publishCancel' };
    await assert.rejects(api.begin(true));
    assert.equal(closeCount, 1);
    assert.deepEqual(navigations, []);
    assert.deepEqual(calls.splice(0), [begin, cancel]);
    requested = publishScopes;
    assert.deepEqual(await api.begin(true), { attemptId });
    assert.equal(navigations.length, 1);
    assert.equal(new URL(navigations[0]).searchParams.get('client_id'), appId);
    assert.deepEqual(calls.splice(0), [begin]);
    finish = { error: { context: Response.json({ success: false, pending: true }, { status: 409 }) } };
    await assert.rejects(api.finish(attemptId), MetaPendingError);
    finish = { error: { context: Response.json({ success: false, terminal: true, reason: 'scope_mismatch' }, { status: 400 }) } };
    await assert.rejects(api.finish(attemptId), err => err instanceof MetaTerminalError && /publishing permissions/.test(err.guidance));
    finish = { data: { success: true, pageId: '99999', instagramId: null } };
    await assert.rejects(api.finish(attemptId));
    finish = { data: { success: true, pageId, instagramId: null } };
    assert.deepEqual(await api.finish(attemptId), { pageId, instagramId: null });
    assert.deepEqual(calls.splice(0), Array(4).fill({ ...base, attemptId, action: 'publishFinish' }));
    await api.cancel(attemptId);
    await api.disable(true);
    assert.deepEqual(calls, [cancel, { ...selection, action: 'publishDisable' }]);
  }
});

test('automatic verification never overlaps, stops on uncertainty, expiry or cleanup, and resumes only for pending', async t => {
  const timers = new Map();
  const events = new EventTarget();
  let timer = 0;
  const oldWindow = globalThis.window;
  globalThis.window = Object.assign(events, {
    setTimeout(fn, ms) {
      assert.ok(ms >= 0 && ms <= 5000);
      timers.set(++timer, fn);
      return timer;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  t.after(() => {
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
  });
  const fire = () => {
    assert.equal(timers.size, 1);
    return [...timers.values()][0]();
  };
  const focus = () => events.dispatchEvent(new Event('focus'));
  let calls = 0, expired = 0, resolve;
  const onExpiry = () => expired++;
  const wait = new Promise(done => { resolve = done; });
  const { stop } = watchMetaVerification(Date.now() + 300000, async () => ++calls === 1 ? wait : false, onExpiry);
  const first = fire();
  focus();
  assert.equal(calls, 1);
  assert.equal(timers.size, 0);
  resolve(true);
  await first;
  assert.equal(timers.size, 1);
  focus();
  await new Promise(r => setImmediate(r));
  focus();
  assert.equal(calls, 2);
  assert.equal(timers.size, 0);
  stop();
  watchMetaVerification(Date.now() + 300000, async () => { calls++; throw Error('network'); }, onExpiry);
  await fire();
  focus();
  assert.equal(calls, 3);
  assert.equal(timers.size, 0);
  watchMetaVerification(Date.now() - 1, async () => { calls++; return true; }, onExpiry);
  await fire();
  focus();
  assert.equal(expired, 1);
  assert.equal(calls, 3);
  const { stop: cancel } = watchMetaVerification(Date.now() + 300000, async () => { calls++; return true; }, onExpiry);
  const inFlight = fire();
  cancel();
  await inFlight;
  focus();
  assert.equal(calls, 4);
  assert.equal(timers.size, 0);

  // A response to a manual claim can arrive after the deadline. Its result
  // takes precedence over a second focus event or a queued deadline timer.
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const pending of [false, true]) {
    let settle;
    const response = new Promise(done => { settle = done; });
    const watcher = watchMetaVerification(now + 1, async automatic => {
      assert.equal(automatic, false);
      calls++;
      return response;
    }, onExpiry);
    const queued = [...timers.values()][0];
    const manual = watcher.verifyNow();
    now += 2;
    focus();
    await queued();
    assert.equal(expired, 1);
    settle(pending);
    await manual;
    if (pending) await fire();
    assert.equal(expired, pending ? 2 : 1);
    assert.equal(timers.size, 0);
  }
  assert.equal(calls, 6);
});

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
    ['read_missing_list', /lacks the Page list permission/],
    ['read_extra_permissions', /additional permissions/],
    ['read_other_targets', /lists other accounts/],
    ['read_missing_list_extra_permissions', /lacks the Page list permission.*additional permissions/],
    ['read_missing_list_other_targets', /lacks the Page list permission.*other accounts/],
    ['read_extra_permissions_other_targets', /additional permissions.*other accounts/],
    ['read_missing_list_extra_permissions_other_targets', /lacks the Page list permission.*additional permissions.*other accounts/],
  ]) {
    respond({ ...failure, reason });
    await assert.rejects(api.finish(attempt), err => err instanceof MetaTerminalError && message.test(err.guidance));
  }
  respond({ success: false, pending: true }, 409);
  await assert.rejects(api.finish(attempt), MetaPendingError);
  for (const [body, status] of [
    [{ success: false, pending: true }, 400], [{ success: false, pending: true }, 502],
    [{ success: true, pending: true }, 409], [{ success: false, pending: true, terminal: true }, 409],
    [{ success: false, pending: true, message: 'private-marker' }, 409],
  ]) {
    respond(body, status);
    await assert.rejects(api.finish(attempt), err => !(err instanceof MetaPendingError) && !err.message.includes('private-marker'));
  }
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

test('Platform Setup only offers the five intended identities and never initializes a live client in the fixture', async t => {
  const server = await offlineServer(t);
  await t.test('the separate publishing review starts unchecked, names just one Page and never sends a post', async () => {
    const { default: Access } = await server.ssrLoadModule('/components/FacebookPublishingAccess.tsx');
    for (const [slug, pageName, pageId, appLabel, appId] of pages) {
      const page = { slug, pageName, pageId, appLabel, appId };
      const render = (connected, verified = false) => renderToStaticMarkup(createElement(Access, {
        page, consent: false, verified, busy: false, disabled: false,
        options: { scopes: publishScopes, bindings: [{ ...binding, connected, pageName, pageId, appLabel, instagramId: null }] },
      }));
      const off = render(false);
      for (const text of [pageName, pageId, appLabel, appId, ...publishScopes]) assert.ok(off.includes(text));
      assert.match(off, /creating, editing and deleting/);
      assert.match(off, /separate review and explicit approval/);
      assert.match(off, /Current Pages only/);
      assert.match(off, /<input type="checkbox"/);
      assert.doesNotMatch(off, /<input[^>]*checked|Disable publishing access|Renew publishing access/);
      assert.match(off, /<button[^>]*disabled[^>]*>.*Continue to Meta for publishing/);
      assert.match(render(true), /Publishing access active until.*Renew publishing access.*Disable publishing access/);
      const done = render(true, true);
      assert.match(done, /No post was approved, scheduled or sent/);
      assert.doesNotMatch(done, /Continue to Meta|Renew publishing access|Publish now|Send post|Schedule post/);
    }
  });
  await t.test('Page approval starts unchecked and requires full access to this exact Page', async () => {
    const { MetaAdminConfirmation } = await server.ssrLoadModule('/components/MetaAdminControls.tsx');
    const status = { state: 'ready', pageName: 'Pera', pageId: '1508039525731255' };
    const form = renderToStaticMarkup(createElement(MetaAdminConfirmation, { status, disabled: false }));
    assert.match(form, /Meta Business Suite.*full access.*exact name and ID.*Pera \(1508039525731255\)/);
    assert.match(form, /Type Pera to confirm/);
    assert.match(form, /give consent in Meta/);
    assert.doesNotMatch(form, /Rejoice|secret|replacement/i);
    assert.match(form, /<input type="checkbox"/);
    assert.doesNotMatch(form, /<input[^>]*checked/);
    assert.match(form, /<button[^>]*disabled[^>]*>Approve Page/);
    for (const state of ['missing_secret', 'blocked', 'approved', 'needs_rotation', 'staged']) {
      assert.equal(renderToStaticMarkup(createElement(MetaAdminConfirmation, { status: { ...status, state } })), '');
    }
  });
  const { default: Wizard, RejoiceIdentityCheck } = await server.ssrLoadModule('/pages/PlatformSetupWizard.tsx');
  const source = { id: 'source', slug: 'rejoice', is_active: true };
  const row = { credential_id: 'row', platform: 'facebook', is_connected: true, platform_user_id: '887035347819963' };
  const diagnostic = overrides => renderToStaticMarkup(createElement(RejoiceIdentityCheck, {
    allowed: true, branch: source, platform: 'facebook', rows: [row], ...overrides,
  }));
  assert.match(diagnostic({}), /Check Rejoice Facebook Page identity/);
  assert.match(diagnostic({}), /Review setup to check the dedicated Facebook login/);
  assert.doesNotMatch(diagnostic({}), /Reconnect Facebook/);
  const ig = diagnostic({ platform: 'instagram', rows: [{ ...row, platform: 'instagram', platform_user_id: '17841478187689724' }] });
  assert.match(ig, /Check Rejoice Instagram account identity/);
  assert.doesNotMatch(ig, /Reconnect Facebook/);
  for (const denied of [
    { allowed: false }, { branch: { ...source, slug: 'pera' } }, { branch: { ...source, is_active: false } },
    { rows: [] }, { rows: [row, row] }, { platform: 'instagram' }, { rows: [{ ...row, platform_user_id: '9001' }] },
    { platform: 'instagram', rows: [{ ...row, platform: 'instagram' }] },
    ...[{ is_connected: false }, { credential_id: null }, { branch_social_account_id: 'other' }, { platform_user_id: 'missing' }]
      .map(patch => ({ rows: [{ ...row, ...patch }] })),
  ]) assert.equal(diagnostic(denied), '');
  const slugs = ['frontageiq', '247-morning-brief', 'sweetwater-technology', 'pera', 'pera-home', 'sweetwater-urban-farms', 'rekkrd', 'rejoice'];
  const branches = slugs.map(slug => ({ id: slug, name: slug, slug, is_active: true }));
  const render = list => renderToStaticMarkup(createElement(Wizard, { branches: list }));
  const shell = render(branches);
  for (const branch of branches) {
    const count = shell.split('aria-label="' + branch.name + ' · ').length - 1;
    assert.equal(count, branch.slug === 'rejoice' ? 1 : slugs.indexOf(branch.slug) < 4 ? 2 : 0, branch.slug);
  }
  assert.match(render(branches.filter(b => b.slug !== 'pera')), /Pera Home is a separate product/);
  const { default: Setup } = await server.ssrLoadModule('/components/MetaConnectionSetup.tsx');
  for (const branch of branches) {
    const live = renderToStaticMarkup(createElement(Setup, { branch, platform: 'facebook' }));
    const expected = pages.find(([slug]) => slug === branch.slug);
    if (expected) assert.ok(live.includes('The ' + expected[3] + ' app requests read-only access'));
    else assert.match(live, /Account unavailable/);
  }
  const setup = renderToStaticMarkup(createElement(Setup, { branch: branches[0], platform: 'instagram', client: {} }));
  assert.match(setup, /Local rehearsal/);
  assert.match(setup, /frontageiq · Instagram/);
  assert.doesNotMatch(setup, /password|App Secret|Create a New Meta App/);

  await t.test('Rejoice offers a dedicated Facebook login without replacing the existing Instagram connection', () => {
    const branch = { ...source, name: 'Rejoice' };
    const landing = render([branch]);
    assert.match(landing, /Dedicated sign-in · Trellis Rejoice/);
    assert.match(landing, /Rejoice · Facebook Pages identity setup/);
    assert.doesNotMatch(landing, /Rejoice · Instagram .* identity setup|Reconnect Facebook/);
    const renderSetup = platform => renderToStaticMarkup(createElement(Setup, { branch, platform }));
    assert.match(renderSetup('facebook'), /Trellis Rejoice app requests read-only access.*Instagram connection stays unchanged/);
    assert.match(renderSetup('instagram'), /Account unavailable/);
  });

  await t.test('Rejoice requires the approved Facebook identity and refuses the legacy app for the same Page', () => {
    const exact = { ...binding, pageId: row.platform_user_id, appLabel: 'Trellis Rejoice', pageName: 'Rejoice, the app', instagramId: null };
    const valid = { scopes, bindings: [exact] };
    const validate = input => validateTrellisOptions(input, 'facebook', 'rejoice');
    assert.deepEqual(validate(valid), valid);
    assert.deepEqual(validate({ scopes, bindings: [] }).bindings, []);
    for (const patch of [
      { bindings: [exact, { ...exact, id: 'other' }] }, { scopes: [...scopes, 'pages_manage_posts'] },
      ...[{ pageId: '9001' }, { pageName: 'Other Page' }, { appLabel: 'Rejoice' }, { instagramId: '9001' }]
        .map(change => ({ bindings: [{ ...exact, ...change }] })),
    ]) assert.throws(() => validate({ ...valid, ...patch }));
  });
});

test('Post Scheduler sends Rejoice reviewers to Autopilot and keeps the four existing manual composers', async t => {
  const server = await offlineServer(t, 'export const supabase = {};');
  const { default: Scheduler } = await server.ssrLoadModule('/pages/PostScheduler.tsx');
  const branchContext = { allBranches: pages.map(([slug, name]) => ({ id: crypto.randomUUID(), name, slug })) };
  for (const [selectedBranchSlug] of pages) {
    const screen = renderToStaticMarkup(createElement(Scheduler, { branchContext, selectedBranchSlug }));
    if (selectedBranchSlug === 'rejoice') {
      assert.match(screen, /Review Facebook posts for this Page in Autopilot/);
      assert.doesNotMatch(screen, /Facebook Page publishing|Facebook posts for this Page require individual review above/);
    } else {
      assert.match(screen, /Facebook Page publishing/);
    }
  }
});
