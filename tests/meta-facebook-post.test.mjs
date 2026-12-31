import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { handleFacebookPost } from '../supabase/functions/social-oauth/facebook-post.mjs';
import { handleMetaRequest } from '../supabase/functions/social-oauth/meta-flow.mjs';

const actor = { actorId: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'owner' };
const routes = [
  { pageId: '1616428924879090', pageName: 'Frontage IQ', appId: '1914313466690825' },
  { pageId: '1518246971375845', pageName: '24/7 Morning Brief', appId: '3724311734401210' },
  { pageId: '1451431684722407', pageName: 'Sweetwater Technology', appId: '1172297758736016' },
  { pageId: '1508039525731255', pageName: 'Pera', appId: '1489421586671603' },
];
const [page, other] = routes;
const reviewId = crypto.randomUUID();
const expiresAt = new Date(Date.now() + 300_000).toISOString();
const photoBytes = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const digest = createHash('sha256').update(photoBytes).digest('hex');
const image = 'https://horvjqqifgrzxesuxtfm.supabase.co/storage/v1/object/public/avatars/social/frontageiq-1700000000000-' + digest + '.png';
const content = { branchId: crypto.randomUUID(), bindingId: crypto.randomUUID(), platform: 'facebook',
  pageId: page.pageId, caption: 'A & B + 15%\nSecond line 🌱 #fixture', imageUrl: null };
const prepare = { action: 'prepareFacebookPost', ...content };
const post = { action: 'sendFacebookPost', ...content, reviewId, confirmed: true };
const context = { actorId: actor.actorId, sessionId: actor.sessionId, ...content };
const postId = page.pageId + '_876';
const privateMarker = crypto.randomUUID();
const json = (body, status = 200) => Response.json(body, { status });
const checkPage = { success: false, reason: 'check_page' };
const reviewRequired = { success: false, reason: 'review_required' };

async function expectReply(response, status, expected) {
  const text = await response.text();
  assert.ok(!text.includes(privateMarker));
  assert.equal(response.status, status);
  assert.deepEqual(JSON.parse(text), expected);
}

function fixture({ claim = { ...page, pageToken: privateMarker }, record = true, verifiedPhoto = true,
  respond = () => Response.json({ id: postId }), publishPaused = false } = {}) {
  const calls = [], requests = [], photos = [];
  let consumed = false;
  async function dispatch(action, data) {
    calls.push([action, data]);
    if (action === 'claim' && !consumed && claim) {
      consumed = true;
      return claim;
    }
    if (action === 'record' && record !== null) return { success: record, hidden: privateMarker };
    throw new Error(privateMarker);
  }
  async function loadPhoto(url) {
    photos.push(url);
    if (!verifiedPhoto) throw new Error(privateMarker);
    return new Blob([photoBytes], { type: 'image/png' });
  }
  async function send(url, options) {
    const { body } = options;
    const params = [];
    for (const [key, value] of body) {
      params.push([key, value instanceof Blob ? [value.type, new Uint8Array(await value.arrayBuffer())] : value]);
    }
    requests.push({ url, method: options.method, cache: options.cache, redirect: options.redirect,
      signal: options.signal instanceof AbortSignal, headers: Object.keys(options.headers),
      authenticated: options.headers.Authorization === 'Bearer ' + privateMarker,
      encoding: body.constructor.name, params });
    return respond();
  }
  const run = (input = post, user = actor) => handleFacebookPost(input, user, { dispatch, publishPaused, json, send, loadPhoto });
  return { run, calls, requests, photos };
}

test('Edge authenticates before dispatch, honors the pause, and prepares an exact review without grant access', async t => {
  const appOrigin = 'https://trellis.example';
  const calls = [];
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network'); });
  let grantReads = 0;
  const request = (input, { user = actor, origin = appOrigin, publishPaused = false } = {}) =>
    handleMetaRequest(new Request('https://hub.example/functions/v1/social-oauth', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(input),
    }), {
      appOrigin, publishPaused, authenticate: async () => user,
      dispatch: async (action, data) => {
        calls.push([action, data]);
        return { ...routes.find(row => row.pageId === data.pageId), reviewId, expiresAt,
          caption: data.caption, imageUrl: data.imageUrl, hidden: privateMarker,
          get pageToken() { grantReads++; throw new Error(privateMarker); } };
      },
    });
  for (const input of [prepare, post]) {
    for (const override of [{ user: null }, { user: { ...actor, role: 'operator' } },
      { user: { ...actor, sessionId: null } }, { origin: 'https://other.example' }]) {
      assert.equal((await request(input, override)).status, 403);
    }
    await expectReply(await request(input, { publishPaused: true }), 403, { success: false, reason: 'paused' });
  }
  assert.deepEqual(calls, []);
  for (const route of routes) {
    const imageUrl = route === page ? image : null;
    const input = { ...prepare, pageId: route.pageId, imageUrl };
    const response = await request(input, { user: { ...actor, role: 'admin' } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await expectReply(response, 200, { success: true, ...route, reviewId, expiresAt, caption: input.caption, imageUrl });
    assert.deepEqual(calls.shift(), ['prepare', { ...context, pageId: route.pageId, imageUrl }]);
  }
  assert.deepEqual(calls, []);
  assert.equal(grantReads, 0);
  assert.equal(network.mock.callCount(), 0);
});

test('review rejects changed content, app or Page, invalid identifiers, stale approvals and RPC errors', async () => {
  for (const patch of [null, { appId: other.appId }, { pageName: other.pageName }, { pageId: other.pageId },
    { caption: 'changed' }, { imageUrl: image }, { reviewId: 'bad' }, { expiresAt: 'bad' }, { expiresAt: '2000-01-01' }]) {
    const response = await handleFacebookPost(prepare, actor, { json,
      send: async () => assert.fail('Unexpected send'),
      dispatch: async () => {
        if (!patch) throw new Error(privateMarker);
        return { ...page, caption: prepare.caption, imageUrl: null, reviewId, expiresAt, ...patch };
      },
    });
    await expectReply(response, 409, reviewRequired);
  }
});

test('invalid callers, content, targets, external media, overrides and missing confirmation never reach a claim', async () => {
  const f = fixture();
  for (const user of [null, { ...actor, role: 'operator' }, { ...actor, actorId: null }, { ...actor, sessionId: 'bad' }]) {
    await expectReply(await f.run(post, user), 409, reviewRequired);
  }
  for (const patch of [{ platform: 'instagram' }, { branchId: 'bad' }, { bindingId: 'bad' },
    { pageId: '887035347819963' }, { pageId: '123' }, { appId: page.appId }, { actorId: actor.actorId },
    { pageToken: privateMarker }, { caption: '' }, { caption: ' spaced' }, { caption: 'bad\rline' },
    { caption: 'a'.repeat(5001) }, { caption: null }, { imageUrl: undefined }, { imageUrl: image + '?query=1' },
    { imageUrl: image.replace(digest, 'abc123') },
    { imageUrl: image.replace('/social/', '/other/') }, { imageUrl: image.replace('/social/', '/social/../') },
    { imageUrl: image.replace('.co/', '.co.other.example/') }, { imageUrl: image.replace('https:', 'http:') }]) {
    for (const input of [prepare, post]) await expectReply(await f.run({ ...input, ...patch }), 409, reviewRequired);
  }
  for (const patch of [{ confirmed: undefined }, { confirmed: false }, { confirmed: 'true' },
    { reviewId: 'bad' }, { action: 'prepareFacebookPost' }, { action: 'publishFinish' }]) {
    await expectReply(await f.run({ ...post, ...patch }), 409, reviewRequired);
  }
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.photos, []);
});

test('Trellis Rejoice approval cannot activate the separate manual posting endpoint', async () => {
  const route = { pageId: '887035347819963', pageName: 'Rejoice, the app', appId: '981570941560809' };
  const f = fixture({ claim: { ...route, pageToken: privateMarker } });
  for (const input of [prepare, post]) {
    await expectReply(await f.run({ ...input, pageId: route.pageId, imageUrl: image.replace('frontageiq', 'rejoice') }),
      409, reviewRequired);
  }
  assert.deepEqual([f.requests, f.calls, f.photos], [[], [], []]);
});

test('exact text and photo payloads send once and return only the durable Page post receipt', async () => {
  for (const imageUrl of [null, image]) {
    const receipt = imageUrl ? { id: '456', post_id: postId } : { id: postId };
    const f = fixture({ respond: () => Response.json({ ...receipt, hidden: privateMarker }) });
    const input = { ...post, imageUrl };
    await expectReply(await f.run(input), 200, { success: true, pageId: page.pageId, postId });
    const attempt = { ...context, reviewId, imageUrl };
    assert.deepEqual(f.calls, [['claim', attempt], ['record', { ...attempt, postId }]]);
    assert.deepEqual(f.requests, [{
      url: 'https://graph.facebook.com/v24.0/' + page.pageId + (imageUrl ? '/photos' : '/feed'),
      method: 'POST', cache: 'no-store', redirect: 'error', signal: true, headers: ['Authorization'], authenticated: true,
      encoding: imageUrl ? 'FormData' : 'URLSearchParams',
      params: [['message', content.caption], ...(imageUrl ? [['source', ['image/png', photoBytes]]] : [])],
    }]);
    assert.deepEqual(f.photos, imageUrl ? [image] : []);
    await expectReply(await f.run(input), 409, reviewRequired);
    assert.equal(f.requests.length, 1);
  }
});

test('photo verification failure never reaches Graph or reveals why the trusted loader rejected the bytes', async () => {
  const f = fixture({ verifiedPhoto: false });
  await expectReply(await f.run({ ...post, imageUrl: image }), 409, reviewRequired);
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.photos, [image]);
  assert.deepEqual(f.calls, []);
});

test('a rejected claim or invalid credential cannot reach the provider', async () => {
  for (const patch of [null, { appId: other.appId }, { pageId: other.pageId }, { pageName: other.pageName },
    { pageToken: undefined }, { pageToken: '' }, { pageToken: 'invalid value' }]) {
    const f = fixture({ claim: patch && { ...page, pageToken: privateMarker, ...patch } });
    await expectReply(await f.run(), 409, patch ? checkPage : reviewRequired);
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.calls.map(([action]) => action), patch ? ['claim', 'record'] : ['claim']);
    if (patch) assert.equal(f.calls[1][1].postId, null);
  }
});

test('ambiguous responses, provider errors, photo IDs and other Page receipts require reconciliation without retry', async () => {
  for (const imageUrl of [null, image]) {
    const key = imageUrl ? 'post_id' : 'id';
    for (const respond of [
      () => { throw new Error(privateMarker); },
      () => new Response(privateMarker),
      () => Response.json({ [key]: postId }, { status: 500 }),
      () => Response.json({ [key]: postId, error: { message: privateMarker } }),
      () => Response.json({ [key]: postId, errors: [privateMarker] }),
      () => Response.json(imageUrl ? { id: postId } : { post_id: postId }),
      ...[null, 456, '456', 'bad', other.pageId + '_456', page.pageId + '_0'].map(id => () => Response.json({ [key]: id })),
    ]) {
      const f = fixture({ respond });
      const input = { ...post, imageUrl };
      await expectReply(await f.run(input), 409, checkPage);
      assert.deepEqual(f.calls[1], ['record', { ...context, imageUrl, reviewId, postId: null }]);
      await expectReply(await f.run(input), 409, reviewRequired);
      assert.equal(f.requests.length, 1);
    }
  }
});

test('a valid Graph receipt without confirmed durable recording never reports success or retries', async () => {
  for (const record of [false, null]) {
    const f = fixture({ record });
    await expectReply(await f.run(), 409, checkPage);
    assert.deepEqual(f.calls[1], ['record', { ...context, reviewId, postId }]);
    await expectReply(await f.run(), 409, reviewRequired);
    assert.equal(f.requests.length, 1);
  }
});
