import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { verifyMetaGrant } from '../supabase/functions/social-oauth/meta-provider.mjs';

// No real credentials, network, DB or SDK. Keep opaque values out of diagnostics.
function fixture(platform = 'facebook', appId = '101', pageId = '201', pageName = 'Fixture Business') {
  const user = randomUUID();
  const page = randomUUID();
  const scopes = ['pages_read_engagement', 'pages_show_list'];
  if (platform === 'instagram') scopes.push('instagram_basic');
  const input = {
    appId, appSecret: randomUUID(), code: randomUUID(), redirectUri: 'https://example.invalid/callback',
    platform, pageId, pageName, instagramId: platform === 'facebook' ? null : '301',
    scopes, version: 'v24.0',
  };
  const end = Math.floor(Date.now() / 1000) + 600;
  const target = { id: pageId, name: ' ' + pageName + ' ', tasks: ['MANAGE'] };
  const proof = {
    user_id: '401', app_id: appId, is_valid: true, expires_at: end + 300, data_access_expires_at: end + 900,
    scopes: [...scopes, 'public_profile'], granular_scopes: [{ scope: 'pages_show_list', target_ids: [Number(pageId)] }],
  };
  const data = {
    exchange: { access_token: user, expires_in: 3600 },
    userProof: { ...proof, type: 'USER', scopes: [...proof.scopes, 'pages_manage_posts'],
      granular_scopes: [{ scope: 'pages_show_list', target_ids: ['999', pageId] }] },
    pageProof: { ...proof, type: 'PAGE', profile_id: pageId, data_access_expires_at: end },
    me: { id: '401' },
    list: { data: [{ id: '999', name: 'Fixture Business', tasks: ['MANAGE'] }],
      paging: { next: 'https://invalid.example/never-follow', cursors: { after: 'second' } } },
    second: { data: [target] },
    selected: { ...target, access_token: page, instagram_business_account: { id: '301' } },
    owner: { ...target },
    instagram: { id: '301', username: 'fixture.name' },
  };
  const requests = [];
  async function mockFetch(url, options) {
    const { pathname, origin, searchParams } = new URL(url);
    const verb = options.method ?? 'GET';
    const isPage = options.headers?.Authorization === 'Bearer ' + page;
    const credentials = [input.appSecret, input.code, user, page];
    if (origin !== 'https://graph.facebook.com' || !pathname.startsWith('/v24.0/') ||
      options.redirect !== 'error' || credentials.some(value => url.includes(value))) throw new Error();
    const path = pathname.slice('/v24.0/'.length);
    requests.push(path);
    if (verb === 'POST') {
      if (path === 'oauth/access_token' && options.body.get('client_secret') === input.appSecret &&
        options.body.get('client_id') === input.appId && options.body.get('code') === input.code &&
        options.body.get('redirect_uri') === input.redirectUri) return Response.json(data.exchange);
      if (path !== '' || options.body.get('access_token') !== input.appId + '|' + input.appSecret) throw new Error();
      const [op] = JSON.parse(options.body.get('batch'));
      const query = new URL(op.relative_url, 'https://example.invalid');
      const token = query.searchParams.get('input_token');
      if (op.method !== 'GET' || query.pathname !== '/debug_token' || ![user, page].includes(token)) throw new Error();
      const info = token === page ? data.pageProof : data.userProof;
      return Response.json([{ code: 200, body: JSON.stringify({ data: info }) }]);
    }
    if (!isPage && options.headers?.Authorization !== 'Bearer ' + user) throw new Error();
    if (path === 'me') return Response.json(isPage ? data.owner : data.me);
    if (isPage) throw new Error();
    if (path === 'me/accounts' && searchParams.get('fields') === 'id,name,tasks') {
      return Response.json(searchParams.get('after') === 'second' ? data.second : data.list);
    }
    if (path === pageId && searchParams.get('fields') ===
      (platform === 'instagram' ? 'id,name,access_token,instagram_business_account' : 'id,name,access_token')) {
      return Response.json(data.selected);
    }
    if (path === '301') return Response.json(data.instagram);
    throw new Error();
  }
  return { input, data, requests, end, isSelected: value => value === page, run: () => verifyMetaGrant(input, mockFetch) };
}

// Public routing pins, synthetic provider responses and independent opaque grants.
const source = ['887035347819963', 'Rejoice, the app'];
const rejoiceApp = '2339658906483600';
const trellisApp = '1914313466690825';
const dedicated = [
  { page: ['1518246971375845', '24/7 Morning Brief'], appId: '3724311734401210' },
  { page: ['1451431684722407', 'Sweetwater Technology'], appId: '1172297758736016' },
  { page: ['1508039525731255', 'Pera'], appId: '1489421586671603' },
  { page: source, appId: '981570941560809' },
];
const destinations = [['1616428924879090', 'Frontage IQ'], ...dedicated.map(row => row.page)];
const routes = [{ page: destinations[0], appId: trellisApp }, ...dedicated];
function omitted([pageId, pageName] = source, platform = 'facebook', appId) {
  const route = routes.find(row => row.page[0] === pageId);
  const f = fixture(platform, appId ?? route?.appId ?? trellisApp, pageId, pageName);
  f.input.businessVerified = true;
  f.data.second.data = [];
  f.data.userProof.granular_scopes.push({ scope: 'pages_read_engagement', target_ids: ['999', pageId] });
  if (dedicated.includes(route)) {
    f.data.userProof.scopes = [...f.input.scopes, 'public_profile'];
    f.data.userProof.granular_scopes = f.input.scopes.map(scope => ({ scope, target_ids: [pageId] }));
    f.data.list.data = [];
  }
  f.data.pageProof.granular_scopes.push({ scope: 'pages_read_engagement', target_ids: [Number(pageId)] });
  delete f.data.selected.tasks;
  delete f.data.owner.tasks;
  return f;
}

async function noDirectLookup(f, code) {
  await assert.rejects(f.run(), { message: code });
  assert.equal(f.requests.includes(f.input.pageId), false);
}

test('only five audited Facebook destinations support an omitted Page with both read targets', async () => {
  for (const target of destinations) {
    const f = omitted(target);
    const result = await f.run();
    assert.ok(f.isSelected(result.pageToken));
    assert.deepEqual([result.pageId, result.pageName, result.instagramId], [...target, null]);
    assert.deepEqual(result.scopes, ['pages_show_list', 'pages_read_engagement']);
    assert.deepEqual(f.requests, ['oauth/access_token', '', 'me', 'me/accounts', 'me/accounts', target[0], '', 'me']);
  }
});

test('reserved Pages and apps reject forged approvals, crossed apps or Instagram before any exchange', async () => {
  for (const target of destinations) {
    for (const flag of [undefined, false, 'true', 1]) {
      const f = omitted(target);
      f.input.businessVerified = flag;
      await assert.rejects(f.run(), { message: 'META_INVALID_TARGET' });
      assert.deepEqual(f.requests, []);
    }
  }
  for (const f of [
    omitted(['123', source[1]]), omitted([source[0], 'Wrong name']),
    omitted(source, 'facebook', rejoiceApp), omitted(['123', 'Another Page'], 'facebook', rejoiceApp),
    omitted([destinations[0][0], destinations[1][1]]), omitted(source, 'facebook', '101'),
    ...routes.map(({ page }) => omitted(page, 'instagram')),
    ...routes.flatMap(({ page, appId }) => [
      omitted(['123', page[1]], 'facebook', appId),
      ...routes.filter(row => row.appId !== appId).map(row => omitted(row.page, 'facebook', appId)),
    ]),
  ]) {
    for (const listed of [false, true]) {
      if (listed) includeManagedPage(f);
      await assert.rejects(f.run(), { message: 'META_INVALID_TARGET' });
      assert.deepEqual(f.requests, []);
    }
  }
});

for (const { page } of dedicated) {
  test(page[1] + ' rejects a broad temporary login before any account or Page lookup', () => checkLogin(page));
  test(page[1] + ' rejects stale labels, multi-Page grants and denied management', () => checkPage(page));
}

async function checkLogin(page) {
  for (const listed of [false, true]) {
    for (const broaden of [
      proof => proof.scopes.push('pages_manage_posts'),
      proof => proof.scopes.push('email'),
      proof => proof.granular_scopes.push({ scope: 'pages_manage_posts', target_ids: [page[0]] }),
      proof => proof.granular_scopes.push({ scope: 'business_management' }),
      proof => proof.granular_scopes.find(p => p.scope === 'pages_show_list').target_ids.push(destinations[0][0]),
      proof => proof.granular_scopes.find(p => p.scope === 'pages_read_engagement').target_ids.push(Number(destinations[0][0])),
    ]) {
      const f = omitted(page);
      f.input.singlePage = false; // A caller cannot opt out of the server policy.
      if (listed) includeManagedPage(f);
      broaden(f.data.userProof);
      await assert.rejects(f.run(), { message: 'META_SCOPE_MISMATCH' });
      assert.deepEqual(f.requests, ['oauth/access_token', '']);
    }
    const f = omitted(page);
    if (listed) includeManagedPage(f);
    f.data.userProof.granular_scopes.push({ scope: 'public_profile', target_ids: [f.data.userProof.user_id] });
    assert.ok(f.isSelected((await f.run()).pageToken));
  }
}

async function checkPage(page) {
  const mislabeled = omitted(page);
  mislabeled.input.appLabel = 'Trellis';
  await assert.rejects(mislabeled.run(), { message: 'META_INVALID_TARGET' });
  assert.deepEqual(mislabeled.requests, []);
  for (const listed of [false, true]) {
    const f = omitted(page);
    if (listed) includeManagedPage(f);
    f.data.pageProof.granular_scopes[1].target_ids.push(destinations[0][0]);
    await assert.rejects(f.run(), { message: 'META_READ_VERIFIED_NOT_SAVED', reason: 'read_other_targets' });
  }
  const denied = omitted(page);
  includeManagedPage(denied);
  denied.data.second.data[0].tasks = ['ANALYZE'];
  await noDirectLookup(denied, 'META_PAGE_ACCESS_REQUIRED');
}

test('each Page requires its own app in both proofs for both listed and omitted Pages', async () => {
  for (const route of routes) {
    for (const other of routes) {
      if (other === route) continue;
      for (const listed of [false, true]) {
        for (const proof of ['userProof', 'pageProof']) {
          const f = omitted(route.page);
          if (listed) includeManagedPage(f);
          f.data[proof].app_id = other.appId;
          await assert.rejects(f.run(), { message: 'META_TOKEN_MISMATCH' });
        }
      }
    }
  }
});

test('a direct lookup requires current user proof and a positive granular read target', async () => {
  for (const [patch, code] of [
    [{ granular_scopes: [] }, 'META_PAGE_MISSING'],
    [{ granular_scopes: [{ scope: 'pages_read_engagement' }] }, 'META_PAGE_MISSING'],
    [{ granular_scopes: [{ scope: 'pages_show_list', target_ids: [source[0]] }] }, 'META_PAGE_MISSING'],
    [{ granular_scopes: [{ scope: 'pages_read_engagement', target_ids: ['999'] }] }, 'META_SCOPE_MISMATCH'],
    [{ scopes: ['pages_read_engagement'] }, 'META_SCOPE_MISMATCH'],
    [{ expires_at: 1 }, 'META_EXPIRED'], [{ user_id: '402' }, 'META_TOKEN_MISMATCH'],
    [{ type: 'PAGE' }, 'META_TOKEN_MISMATCH'], [{ app_id: '101' }, 'META_TOKEN_MISMATCH'],
  ]) {
    const f = omitted();
    Object.assign(f.data.userProof, patch);
    await noDirectLookup(f, code);
  }
});

test('direct proof never overrides a denied, mismatched, malformed or incomplete managed Page list', async () => {
  const [id, name] = source;
  for (const [second, code] of [
    [{ data: [{ id, name, tasks: ['CREATE_CONTENT'] }] }, 'META_PAGE_ACCESS_REQUIRED'],
    [{ data: [{ id, name }] }, 'META_PAGE_ACCESS_REQUIRED'],
    [{ data: [{ id, name: 'Wrong', tasks: ['MANAGE'] }] }, 'META_PAGE_MISMATCH'],
    [{ data: [{ id, name, tasks: ['MANAGE'] }, { id, name, tasks: ['MANAGE'] }] }, 'META_PAGE_MISMATCH'],
    [{ data: [null] }, 'META_INVALID_PAGES'],
    [{ data: [{ id: '999' }] }, 'META_INVALID_PAGES'],
    [{ data: [], paging: 'broken' }, 'META_INVALID_PAGES'],
    [{ data: [], paging: { cursors: { after: false } } }, 'META_INVALID_PAGES'],
    [{ data: [], paging: { next: 'more' } }, 'META_INVALID_PAGES'],
    [{ data: [], paging: { next: 'more', cursors: { after: 'second' } } }, 'META_INVALID_PAGES'],
    [{ data: [], errors: [{}] }, 'META_PROVIDER_REJECTED'],
  ]) {
    const f = omitted();
    f.data.second = second;
    await noDirectLookup(f, code);
  }
});

test('an omitted Page still needs exact Page proof, matching operator and independent Page /me', async () => {
  for (const [field, patch, code] of [
    ['selected', { id: '999' }, 'META_PAGE_MISMATCH'],
    ['selected', { tasks: [] }, 'META_PAGE_ACCESS_REQUIRED'],
    ['pageProof', { granular_scopes: [] }, 'META_SCOPE_MISMATCH'],
    ['pageProof', { granular_scopes: [{ scope: 'pages_read_engagement', target_ids: ['999'] }] }, 'META_SCOPE_MISMATCH'],
    ['pageProof', { scopes: ['pages_show_list', 'pages_manage_posts'] }, 'META_SCOPE_MISMATCH'],
    ['pageProof', { user_id: '402' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { app_id: '101' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { type: 'USER' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { profile_id: '999' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { data_access_expires_at: 1 }, 'META_EXPIRED'],
    ['owner', { id: '999' }, 'META_PAGE_MISMATCH'],
    ['owner', { name: 'Other' }, 'META_PAGE_MISMATCH'],
  ]) {
    const f = omitted();
    Object.assign(f.data[field], patch);
    await assert.rejects(f.run(), { message: code });
  }
  const f = omitted();
  f.data.selected.access_token = f.data.exchange.access_token;
  await assert.rejects(f.run(), { message: 'META_PAGE_MISMATCH' });
});

function includeManagedPage(f) {
  f.data.second.data.push({ id: f.input.pageId, name: f.input.pageName, tasks: ['MANAGE'] });
}

const publishScopes = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];
function publishFixture(page = destinations[0], listed = false) {
  const f = omitted(page);
  Object.assign(f.input, { publishing: true, scopes: [...publishScopes] });
  f.data.list.data = [];
  if (listed) f.data.second.data.push({ id: page[0], name: page[1], tasks: ['MANAGE', 'CREATE_CONTENT'] });
  for (const proof of [f.data.userProof, f.data.pageProof]) {
    proof.scopes = [...publishScopes, 'public_profile'];
    proof.granular_scopes = publishScopes.map(scope => ({ scope, target_ids: [page[0]] }));
  }
  f.data.userProof.granular_scopes.push({ scope: 'public_profile', target_ids: [f.data.userProof.user_id] });
  return f;
}

test('five audited publishing logins verify exact listed and omitted business Pages without posting', async () => {
  for (const page of destinations) {
    for (const listed of [false, true]) {
      const f = publishFixture(page, listed);
      if (listed) {
        f.data.selected.tasks = ['PROFILE_PLUS_MANAGE', 'PROFILE_PLUS_CREATE_CONTENT'];
        f.data.owner.tasks = ['PROFILE_PLUS_FULL_CONTROL'];
      }
      const result = await f.run();
      assert.ok(f.isSelected(result.pageToken));
      assert.equal(result.pageId, page[0]);
      assert.deepEqual(result.scopes, publishScopes);
      assert.deepEqual(f.requests, ['oauth/access_token', '', 'me', 'me/accounts', 'me/accounts', page[0], '', 'me']);
    }
  }
});

test('Rejoice rejects an old app proof or shared read access even with exact posting rights', async () => {
  for (const proof of ['userProof', 'pageProof']) {
    const old = publishFixture(source);
    old.data[proof].app_id = rejoiceApp;
    await assert.rejects(old.run(), { message: 'META_TOKEN_MISMATCH' });
    const shared = publishFixture(source);
    for (const entry of shared.data[proof].granular_scopes) {
      if (entry.scope === 'pages_read_engagement' || entry.scope === 'pages_show_list') {
        entry.target_ids.push(destinations[0][0], destinations[1][0]);
      }
    }
    await assert.rejects(shared.run(), { message: 'META_SCOPE_MISMATCH' });
  }
});

test('publishing rejects unapproved, crossed, legacy or unknown apps, IG and substitute scope sets before exchange', async () => {
  for (const patch of [
    { businessVerified: false }, { appId: dedicated[0].appId }, { appLabel: 'Trellis Pera' },
    { appId: rejoiceApp, pageId: source[0], pageName: source[1] }, { appId: '101', pageId: '201' },
    { platform: 'instagram', instagramId: '301', scopes: [...publishScopes, 'instagram_basic'] },
    { scopes: publishScopes.slice(0, 2) }, { scopes: [...publishScopes, 'business_management'] },
    { publishing: 'true' }, { publishing: false },
  ]) {
    const f = publishFixture();
    Object.assign(f.input, patch);
    await assert.rejects(f.run(), /^Error: META_(INVALID_TARGET|SCOPE_MISMATCH)$/);
    assert.deepEqual(f.requests, []);
  }
});

test('publishing always requires narrow USER and PAGE grants with explicit single-target read and write proof', async () => {
  for (const listed of [false, true]) {
    for (const field of ['userProof', 'pageProof']) {
      for (const change of [
        p => p.scopes.splice(2, 1),
        p => p.scopes.shift(),
        p => p.scopes.push('pages_manage_metadata'),
        p => p.granular_scopes.push({ scope: 'business_management' }),
        p => p.granular_scopes[0].target_ids.push('999'),
        ...[1, 2].flatMap(i => [
          p => p.granular_scopes.splice(i, 1),
          p => { delete p.granular_scopes[i].target_ids; },
          p => { p.granular_scopes[i].target_ids = ['999']; },
          p => p.granular_scopes[i].target_ids.push('999'),
        ]),
      ]) {
        const f = publishFixture(destinations[0], listed);
        change(f.data[field]);
        await assert.rejects(f.run(), { message: 'META_SCOPE_MISMATCH' });
        if (field === 'userProof') assert.deepEqual(f.requests, ['oauth/access_token', '']);
      }
    }
  }
});

test('direct publishing proof cannot bypass refused tasks, incomplete scans, operator or Page mismatches', async () => {
  for (const tasks of [[], null, ['MANAGE'], ['CREATE_CONTENT'], ['PROFILE_PLUS_MANAGE'], ['ANALYZE']]) {
    const listed = publishFixture(destinations[0], true);
    listed.data.second.data[0].tasks = tasks;
    await noDirectLookup(listed, 'META_PAGE_ACCESS_REQUIRED');
    for (const field of ['selected', 'owner']) {
      const f = publishFixture();
      f.data[field].tasks = tasks;
      await assert.rejects(f.run(), { message: 'META_PAGE_ACCESS_REQUIRED' });
    }
  }
  const incomplete = publishFixture();
  incomplete.data.second.paging = { next: 'more' };
  await noDirectLookup(incomplete, 'META_INVALID_PAGES');
  for (const [field, patch, code] of [
    ['me', { id: '999' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { user_id: '999' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { profile_id: '999' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { app_id: dedicated[0].appId }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { expires_at: 1 }, 'META_EXPIRED'],
    ['owner', { id: '999' }, 'META_PAGE_MISMATCH'],
  ]) {
    const f = publishFixture();
    Object.assign(f.data[field], patch);
    await assert.rejects(f.run(), { message: code });
  }
});

test('a listed, otherwise narrow pinned Page also requires explicit read targets on both proofs', async () => {
  for (const key of ['userProof', 'pageProof']) {
    const f = omitted(destinations[0]);
    includeManagedPage(f);
    delete f.data[key].granular_scopes[1].target_ids;
    await assert.rejects(f.run(), { message: 'META_SCOPE_MISMATCH' });
  }
});

test('only a one-time result can leave a fully verified pinned read with a non-isolated Page grant', async () => {
  for (const target of destinations) {
    for (const listed of [true, false]) {
      for (const [reason, broaden] of [
        ['read_other_targets', proof => proof.granular_scopes[1].target_ids.push('999')],
        ['read_other_targets', proof => proof.granular_scopes[0].target_ids.push('999')],
        ['read_extra_permissions', proof => proof.scopes.push('pages_manage_posts')],
        ['read_extra_permissions', proof => proof.granular_scopes.push({ scope: 'pages_manage_posts', target_ids: [target[0]] })],
        ['read_missing_list', proof => { proof.scopes = ['pages_read_engagement']; }],
      ]) {
        const f = omitted(target);
        if (listed) includeManagedPage(f);
        broaden(f.data.pageProof);
        await assert.rejects(f.run(), error => error.message === 'META_READ_VERIFIED_NOT_SAVED' && error.reason === reason &&
          Object.keys(error).length === 0 && !error.cause);
        assert.deepEqual(f.requests.slice(-3), [target[0], '', 'me']);
      }
    }
  }
});

test('combined discard reasons describe only the Page proof after exact final identity checks', async () => {
  for (const [missing, extra, other, reason] of [
    [true, true, false, 'read_missing_list_extra_permissions'],
    [true, false, true, 'read_missing_list_other_targets'],
    [false, true, true, 'read_extra_permissions_other_targets'],
    [true, true, true, 'read_missing_list_extra_permissions_other_targets'],
  ]) {
    const f = omitted(destinations[0]);
    const proof = f.data.pageProof;
    if (missing) proof.scopes = ['pages_read_engagement'];
    if (extra) proof.scopes.push('pages_manage_posts');
    if (other) proof.granular_scopes[1].target_ids.push('999');
    await assert.rejects(f.run(), error => error.reason === reason && JSON.stringify(error) === '{}');
    f.data.owner.id = '999';
    await assert.rejects(f.run(), error => error.message === 'META_PAGE_MISMATCH' && error.reason === undefined);
  }
});

test('no one-time result for unaudited or unpinned listed Pages, other apps or Instagram', async () => {
  const unapproved = omitted(destinations[0]);
  unapproved.input.businessVerified = false;
  for (const f of [
    unapproved, omitted(['123', source[1]]), omitted([source[0], 'Wrong name']),
    omitted(source, 'facebook', '101'), omitted(source, 'instagram'),
  ]) {
    includeManagedPage(f);
    f.data.pageProof.granular_scopes[1].target_ids.push('999');
    await assert.rejects(f.run(), { message: 'META_INVALID_TARGET' });
    assert.deepEqual(f.requests, []);
  }
});

test('broad Page grants never produce a one-time result for incomplete, denied or mismatched proof', async () => {
  for (const [field, patch, code] of [
    ['userProof', { granular_scopes: [] }, 'META_SCOPE_MISMATCH'],
    ['userProof', { scopes: ['pages_show_list'] }, 'META_SCOPE_MISMATCH'],
    ['userProof', { user_id: '402' }, 'META_TOKEN_MISMATCH'],
    ['selected', { tasks: ['ANALYZE'] }, 'META_PAGE_ACCESS_REQUIRED'],
    ['selected', { id: '999' }, 'META_PAGE_MISMATCH'],
    ['pageProof', { granular_scopes: [] }, 'META_SCOPE_MISMATCH'],
    ['pageProof', { granular_scopes: [{ scope: 'pages_read_engagement', target_ids: ['999'] }] }, 'META_SCOPE_MISMATCH'],
    ['pageProof', { granular_scopes: [{ scope: 'pages_read_engagement', target_ids: [source[0], null] }] }, 'META_SCOPE_MISMATCH'],
    ['pageProof', { app_id: '101' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { user_id: '402' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { profile_id: '999' }, 'META_TOKEN_MISMATCH'],
    ['pageProof', { expires_at: 1 }, 'META_EXPIRED'],
    ['owner', { name: 'Other' }, 'META_PAGE_MISMATCH'],
    ['owner', { tasks: [] }, 'META_PAGE_ACCESS_REQUIRED'],
  ]) {
    const f = omitted();
    includeManagedPage(f);
    f.data.pageProof.scopes.push('pages_manage_posts');
    Object.assign(f.data[field], patch);
    await assert.rejects(f.run(), { message: code });
  }
});

test('absent exchange lifetime respects the earliest verified deadline', async () => {
  for (const [key, field] of [['userProof', 'expires_at'], ['userProof', 'data_access_expires_at'],
    ['pageProof', 'expires_at'], ['pageProof', 'data_access_expires_at']]) {
    const f = omitted();
    delete f.data.exchange.expires_in;
    f.data[key][field] = String(f.end - 120);
    assert.equal((await f.run()).expiresAt, new Date((f.end - 120) * 1000).toISOString());
  }
});

test('a numeric zero USER expiry is bounded by both data windows and never permits a broader Page grant', async () => {
  for (const target of destinations) {
    const f = omitted(target);
    delete f.data.exchange.expires_in;
    f.data.userProof.expires_at = 0;
    f.data.pageProof.expires_at = 0;
    for (const remaining of [-90, 120]) {
      f.data.userProof.data_access_expires_at = f.end + remaining;
      const result = await f.run();
      assert.equal(result.expiresAt, new Date(Math.min(f.end, f.end + remaining) * 1000).toISOString());
      assert.equal(result.pageId, target[0]);
      assert.ok(f.isSelected(result.pageToken));
    }
    f.data.pageProof.granular_scopes[1].target_ids.push('999');
    await assert.rejects(f.run(), { message: 'META_READ_VERIFIED_NOT_SAVED' });
    f.data.owner.id = '999';
    await assert.rejects(f.run(), { message: 'META_PAGE_MISMATCH' });
  }
});

test('an omitted exchange lifetime cannot bypass a missing, elapsed or unbounded user deadline', async () => {
  for (const [token, dataAccess] of [[0, 0], [0, undefined], [0, null], [0, 1], [0, -1], [0, '0'],
    [undefined, 4102444800], [null, 4102444800], ['0', 4102444800], [false, 4102444800]]) {
    const f = omitted(destinations[0]);
    delete f.data.exchange.expires_in;
    f.data.userProof.expires_at = token;
    f.data.userProof.data_access_expires_at = dataAccess;
    await assert.rejects(f.run(), { message: dataAccess === 1 ? 'META_EXPIRED' : 'META_USER_EXPIRY' });
    assert.deepEqual(f.requests, ['oauth/access_token', '']);
  }
});

test('only canonical positive exchange seconds are accepted when supplied', async () => {
  const valid = omitted();
  valid.data.exchange.expires_in = '120';
  const before = Math.floor(Date.now() / 1000);
  const expires = Date.parse((await valid.run()).expiresAt) / 1000;
  assert.ok(expires >= before + 120 && expires <= Math.floor(Date.now() / 1000) + 120);
  for (const lifetime of [null, 0, -1, 0.5, true, [], {}, '', '0', '01', '+1', '1.5', '1e3', ' 1',
    '9007199254740992', Number.MAX_SAFE_INTEGER]) {
    const f = omitted();
    f.data.exchange.expires_in = lifetime;
    await assert.rejects(f.run(), { message: 'META_INVALID_EXCHANGE' });
    assert.deepEqual(f.requests, ['oauth/access_token']);
  }
});

test('absent and string lifetimes stay disabled for unrelated apps and Instagram', async () => {
  for (const lifetime of [undefined, '120']) {
    for (const f of [fixture(), fixture('instagram')]) {
      f.data.exchange.expires_in = lifetime;
      await assert.rejects(f.run(), { message: 'META_INVALID_EXCHANGE' });
    }
  }
  const f = fixture();
  f.data.pageProof.expires_at = String(f.end);
  await assert.rejects(f.run(), { message: 'META_PAGE_EXPIRY' });
});

test('invalid USER and PAGE deadlines have separate errors from elapsed grants', async () => {
  for (const [key, code] of [['userProof', 'META_USER_EXPIRY'], ['pageProof', 'META_PAGE_EXPIRY']]) {
    for (const patch of [{ expires_at: undefined }, { expires_at: null }, { data_access_expires_at: '01' },
      { expires_at: Number.MAX_SAFE_INTEGER }, { expires_at: 0, data_access_expires_at: 0 }]) {
      const f = omitted();
      Object.assign(f.data[key], patch);
      await assert.rejects(f.run(), { message: code });
    }
    const f = fixture();
    f.data[key].expires_at = 1;
    await assert.rejects(f.run(), { message: 'META_EXPIRED' });
  }
});

test('pins an exact Page across cursor pages, checks both proofs and returns only its scoped credential', async () => {
  for (const platform of ['facebook', 'instagram']) {
    const f = fixture(platform);
    const result = await f.run();
    const { pageToken, ...metadata } = result;
    assert.ok(f.isSelected(pageToken));
    assert.deepEqual(metadata, {
      pageId: '201', pageName: 'Fixture Business', instagramId: f.input.instagramId,
      username: platform === 'instagram' ? 'fixture.name' : '', expiresAt: new Date(f.end * 1000).toISOString(),
      scopes: ['pages_show_list', 'pages_read_engagement', ...(platform === 'instagram' ? ['instagram_basic'] : [])],
    });
    assert.equal(f.requests.filter(x => x === 'me/accounts').length, 2);
    assert.equal(f.requests.includes('999'), false);
  }
});

test('rejects malformed targets or permission expansion before network access', async () => {
  for (const patch of [{ appId: 'app' }, { pageId: 201 }, { pageId: '1/feed' }, { instagramId: '301' },
    { version: 'v24.0/other' }, { platform: 'x' }, { pageName: '' }, { scopes: [] },
    { scopes: ['pages_show_list', 'pages_manage_posts'] }]) {
    const f = fixture();
    Object.assign(f.input, patch);
    await assert.rejects(f.run(), /^Error: META_/);
    assert.equal(f.requests.length, 0);
  }
});

test('new Page Experience requires management authority, not a posting-only task', async () => {
  for (const task of ['PROFILE_PLUS_MANAGE', 'PROFILE_PLUS_FULL_CONTROL']) {
    const f = fixture();
    f.data.second.data[0].tasks = [task];
    assert.equal((await f.run()).pageId, '201');
  }
  const f = fixture();
  f.data.second.data[0].tasks = ['PROFILE_PLUS_CREATE_CONTENT', 'PROFILE_PLUS_MANAGE_LEADS'];
  await assert.rejects(f.run(), /META_PAGE_ACCESS_REQUIRED/);
});

test('rejects substituted logins, broad or missing grants, mismatched app and stale proofs', async () => {
  for (const [field, patch] of [
    ['exchange', { expires_in: 0 }], ['userProof', { user_id: '402' }], ['userProof', { app_id: '102' }],
    ['userProof', { scopes: [] }], ['userProof', { expires_at: 1 }], ['userProof', { is_valid: false }],
    ['userProof', { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['999'] }] }],
    ['pageProof', { type: 'USER' }], ['pageProof', { app_id: '102' }], ['pageProof', { user_id: '402' }],
    ['pageProof', { profile_id: '999' }], ['pageProof', { is_valid: false }], ['pageProof', { data_access_expires_at: 1 }],
    ['pageProof', { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['201', '999'] }] }],
    ['pageProof', { scopes: ['pages_read_engagement', 'pages_show_list', 'pages_manage_posts'] }],
    ['pageProof', { expires_at: 0, data_access_expires_at: 0 }], ['pageProof', { expires_at: null }],
  ]) {
    const f = fixture();
    Object.assign(f.data[field], patch);
    await assert.rejects(f.run(), /^Error: META_/);
  }
});

test('fails closed on missing, ambiguous, unmanageable or relinked Pages and Instagram identities', async () => {
  for (const patch of [
    { second: { data: [] } }, { second: { data: [{ id: '201', name: 'Fixture Business', tasks: ['ANALYZE'] }] } },
    { list: { data: [], paging: { next: 'unexpected' } } },
    { second: { data: [], paging: { next: 'repeat', cursors: { after: 'second' } } } },
    { owner: { id: '999', name: 'Fixture Business' } }, { instagram: { id: '900' } },
    { instagram: { id: '301', username: '' } },
  ]) {
    const f = fixture('instagram');
    Object.assign(f.data, patch);
    await assert.rejects(f.run(), /^Error: META_/);
  }
  for (const patch of [{ id: '999' }, { name: 'other' }, { access_token: '' },
    { instagram_business_account: null }, { instagram_business_account: { id: '999' } }]) {
    const f = fixture('instagram');
    Object.assign(f.data.selected, patch);
    await assert.rejects(f.run(), /^Error: META_/);
  }
  const duplicate = fixture();
  duplicate.data.second.data.push(duplicate.data.second.data[0]);
  await assert.rejects(duplicate.run(), /META_PAGE_MISMATCH/);
});

test('HTTP failures, provider diagnostics and invalid response bodies never escape', async () => {
  for (const fetchImpl of [
    async () => { throw new Error('provider diagnostic'); },
    async () => Response.json({ error: { message: 'provider diagnostic' } }),
    async () => new Response('provider diagnostic', { status: 403 }),
    async () => new Response('provider diagnostic'),
  ]) await assert.rejects(verifyMetaGrant(fixture().input, fetchImpl), { message: 'META_INVALID_EXCHANGE' });
});
