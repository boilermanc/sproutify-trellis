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
const destinations = [
  ['1616428924879090', 'Frontage IQ'],
  ['1518246971375845', '24/7 Morning Brief'],
  ['1451431684722407', 'Sweetwater Technology'],
  ['1508039525731255', 'Pera'],
];
function omitted([pageId, pageName] = source, platform = 'facebook', appId = '2339658906483600') {
  const f = fixture(platform, appId, pageId, pageName);
  f.data.second.data = [];
  f.data.userProof.granular_scopes.push({ scope: 'pages_read_engagement', target_ids: ['999', pageId] });
  f.data.pageProof.granular_scopes.push({ scope: 'pages_read_engagement', target_ids: [Number(pageId)] });
  delete f.data.selected.tasks;
  delete f.data.owner.tasks;
  return f;
}

async function noDirectLookup(f, code) {
  await assert.rejects(f.run(), { message: code });
  assert.equal(f.requests.includes(f.input.pageId), false);
}

test('only the source and four audited Facebook destinations support an omitted Page with both read targets', async () => {
  for (const target of [source, ...destinations]) {
    const f = omitted(target);
    if (target !== source) f.input.businessVerified = true;
    const result = await f.run();
    assert.ok(f.isSelected(result.pageToken));
    assert.deepEqual([result.pageId, result.pageName, result.instagramId], [...target, null]);
    assert.deepEqual(result.scopes, ['pages_show_list', 'pages_read_engagement']);
    assert.deepEqual(f.requests, ['oauth/access_token', '', 'me', 'me/accounts', 'me/accounts', target[0], '', 'me']);
  }
});

test('missing Page cannot use a forged approval flag, unpinned target, another app or Instagram', async () => {
  for (const target of destinations) {
    for (const flag of [undefined, false, 'true', 1]) {
      const f = omitted(target);
      f.input.businessVerified = flag;
      await noDirectLookup(f, 'META_PAGE_MISSING');
    }
  }
  for (const f of [
    omitted(['123', source[1]]), omitted([source[0], 'Wrong name']),
    omitted([destinations[0][0], destinations[1][1]]), omitted(source, 'facebook', '101'),
    omitted(source, 'instagram'), omitted(destinations[0], 'instagram'),
  ]) {
    f.input.businessVerified = true;
    await noDirectLookup(f, 'META_PAGE_MISSING');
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

test('an omitted Page still needs a narrow exact Page grant, matching operator and independent Page /me', async () => {
  for (const [field, patch, code] of [
    ['selected', { id: '999' }, 'META_PAGE_MISMATCH'],
    ['selected', { tasks: [] }, 'META_PAGE_ACCESS_REQUIRED'],
    ['pageProof', { granular_scopes: [] }, 'META_SCOPE_MISMATCH'],
    ['pageProof', { granular_scopes: [{ scope: 'pages_read_engagement', target_ids: [source[0], '999'] }] }, 'META_SCOPE_MISMATCH'],
    ['pageProof', { scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'] }, 'META_SCOPE_MISMATCH'],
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
  ]) await assert.rejects(verifyMetaGrant(fixture().input, fetchImpl), { message: 'META_PROVIDER_REJECTED' });
});
