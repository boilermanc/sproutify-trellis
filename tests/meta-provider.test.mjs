import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { verifyMetaGrant } from '../supabase/functions/social-oauth/meta-provider.mjs';

// No real credentials, network, DB or SDK. Keep opaque values out of diagnostics.
function fixture(platform = 'facebook') {
  const user = randomUUID();
  const page = randomUUID();
  const scopes = ['pages_read_engagement', 'pages_show_list'];
  if (platform === 'instagram') scopes.push('instagram_basic');
  const input = {
    appId: '101', appSecret: randomUUID(), code: randomUUID(), redirectUri: 'https://example.invalid/callback',
    platform, pageId: '201', pageName: 'Fixture Business', instagramId: platform === 'facebook' ? null : '301',
    scopes, version: 'v24.0',
  };
  const end = Math.floor(Date.now() / 1000) + 600;
  const target = { id: '201', name: ' Fixture Business ', tasks: ['MANAGE'] };
  const proof = {
    user_id: '401', app_id: '101', is_valid: true, expires_at: end + 300, data_access_expires_at: end + 900,
    scopes: [...scopes, 'public_profile'], granular_scopes: [{ scope: 'pages_show_list', target_ids: [201] }],
  };
  const data = {
    exchange: { access_token: user, expires_in: 3600 },
    userProof: { ...proof, type: 'USER', scopes: [...proof.scopes, 'pages_manage_posts'],
      granular_scopes: [{ scope: 'pages_show_list', target_ids: ['999', '201'] }] },
    pageProof: { ...proof, type: 'PAGE', profile_id: '201', data_access_expires_at: end },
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
    if (path === '201' && searchParams.get('fields').includes('instagram_business_account') === (platform === 'instagram')) {
      return Response.json(data.selected);
    }
    if (path === '301') return Response.json(data.instagram);
    throw new Error();
  }
  return { input, data, requests, end, isSelected: value => value === page, run: () => verifyMetaGrant(input, mockFetch) };
}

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
