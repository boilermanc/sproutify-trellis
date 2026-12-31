// All endpoints, credentials and image bytes are in-memory fixtures.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { handle } from '../supabase/functions/autopilot-delivery/delivery.mjs';

const hub = 'https://horvjqqifgrzxesuxtfm.supabase.co';
const url = hub + '/functions/v1/autopilot-delivery';
const rpc = hub + '/rest/v1/rpc/autopilot_delivery';
const graph = 'https://graph.facebook.com/v24.0/';
const storage = hub + '/storage/v1/object/public/avatars/social/';
const id = '00000000-0000-4000-8000-000000000001';
const nonce = 'a'.repeat(64);
const service = 'offline-service';
const pageToken = 'offline-page';
const creationId = '67489381';
const mediaId = '98122777';
const managed = 'me/accounts?fields=id,tasks,instagram_business_account';
const trellisRejoice = '981570941560809';
const pins = {
  atlurbanfarms: ['613693648665942','4336246873255158','17841409884536455'],
  rekkrd: ['1058684254005354','1042307554921137','17841437293597946'],
  rejoice: ['887035347819963','2339658906483600','17841478187689724'],
  frontageiq: ['1616428924879090','1914313466690825'],
  '247-morning-brief': ['1518246971375845','3724311734401210'],
  'sweetwater-technology': ['1451431684722407','1172297758736016'],
  pera: ['1508039525731255','1489421586671603'],
};
const permissions = ['instagram_basic','instagram_content_publish','pages_read_engagement','pages_show_list']
  .map(permission => ({ permission, status: 'granted' }));

function wake(body = JSON.stringify({ id }), key = nonce, path = url, mime = 'application/json') {
  return new Request(path, { method: 'POST', headers: { 'x-trellis-delivery': key, 'Content-Type': mime }, body });
}

function fixture(brand = 'frontageiq', channel = 'facebook') {
  const ig = channel === 'instagram';
  const [pageId, originalApp, instagram] = pins[brand];
  const dedicatedRejoice = !ig && brand === 'rejoice';
  const appId = dedicatedRejoice ? trellisRejoice : originalApp;
  const accountId = ig ? instagram : pageId;
  const bytes = new Uint8Array(ig ? [255,216,255,224,42,255,217] : [137,80,78,71,13,10,26,10,42]);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const imageUrl = storage + brand + '-1798660000000-' + digest + (ig ? '.jpg' : '.png');
  const photoUrl = url + '/photo/' + id + '/' + digest + '.jpg';
  const target = { brand, appId, pageId, accountId, channel, imageUrl, caption: 'Approved 🌱\nSecond line.', legacy: !!instagram && !dedicatedRejoice };
  const appToken = appId + '|offline-fixture';
  const scopes = ig ? permissions.map(row => row.permission) : ['pages_show_list','pages_read_engagement','pages_manage_posts'];
  const proof = { is_valid: true, app_id: appId, type: 'PAGE', profile_id: pageId, user_id: '123',
    expires_at: 0, data_access_expires_at: Math.floor(Date.now() / 1000) + 600, scopes,
    granular_scopes: scopes.map(scope => ({ scope, target_ids: [scope.startsWith('instagram_') ? accountId : pageId] })) };
  const userGrant = () => {
    proof.type = 'USER';
    delete proof.profile_id;
    responses['me?fields=id&metadata=1'] = { id: proof.user_id, metadata: { type: 'user' } };
  };
  const config = { SUPABASE_URL: hub, SUPABASE_SERVICE_ROLE_KEY: service };
  const tasks = [], calls = [];
  const events = () => calls.map(call => call.name);
  const writes = () => calls.filter(call => call.path !== graph && call.path.startsWith(graph) && call.init.method === 'POST');
  const receipts = () => calls.filter(call => call.name === 'record').map(call => call.data.postId);
  const responses = {
    inspect: target, claim: { ...target, pageToken, ...(target.legacy && { appToken }) },
    permitted: { success: true }, record: { success: true },
    debug: () => [{ code: 200, body: JSON.stringify({ data: proof }) }],
    photo: { imageUrl },
    file: () => new Response(bytes, { headers: { 'Content-Type': ig ? 'image/jpeg' : 'image/png' } }),
    'me?fields=id': { id: pageId },
    [pageId + '/photos']: { id: '111', post_id: pageId + '_4567' },
    'me?fields=id&metadata=1': { id: pageId, metadata: { type: 'page' } },
    'me/permissions': { data: permissions },
    [managed]: { data: [{ id: pageId, tasks: ['MANAGE','CREATE_CONTENT'], instagram_business_account: { id: accountId } }] },
    [pageId + '?fields=id,instagram_business_account']: { id: pageId, instagram_business_account: { id: accountId } },
    [accountId + '?fields=id']: { id: accountId },
    [accountId + '/media']: { id: creationId },
    [creationId + '?fields=id,status_code']: { id: creationId, status_code: 'FINISHED' },
    [accountId + '/media_publish']: { id: mediaId },
  };
  const runtime = {
    env: name => config[name],
    waitUntil: task => tasks.push(task),
    sleep: async () => {},
    async fetchFn(path, init) {
      const db = path === rpc ? JSON.parse(init.body) : null;
      const name = db ? db.p_action : path === imageUrl ? 'file' : path === graph ? 'debug' : path.slice(graph.length);
      calls.push({ name, path, init, data: db?.p_data });
      const supplied = responses[name];
      const result = typeof supplied === 'function' ? await supplied() : supplied;
      return result instanceof Response ? result : Response.json(result ?? null);
    },
  };
  async function run(request = wake()) {
    const response = await handle(request, runtime);
    assert.equal(response.status, 202);
    assert.equal(await response.text(), '');
    await Promise.all(tasks);
    for (const { path, init, data, name } of calls) {
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      assert.ok(init.signal instanceof AbortSignal);
      assert.ok(![nonce, service, pageToken, 'offline-fixture'].some(secret => path.includes(secret)));
      if (path === rpc) {
        assert.equal(init.method, 'POST');
        assert.ok(init.headers.Authorization === 'Bearer ' + service && init.headers.apikey === service);
        assert.ok(data.id === id && data.nonce === nonce);
        assert.deepEqual(Object.keys(data).sort(), name === 'record' ? ['id','nonce','postId'] : ['id','nonce']);
      } else if (path === imageUrl) {
        assert.equal(init.headers, undefined);
      } else if (path === graph) {
        assert.equal(init.method, 'POST');
        assert.equal(init.headers, undefined);
        assert.ok(init.body instanceof URLSearchParams && init.body.get('access_token') === appToken);
        assert.deepEqual([...init.body.keys()].sort(), ['access_token','batch']);
        const batch = JSON.parse(init.body.get('batch'));
        assert.ok(batch.length === 1 && batch[0].method === 'GET' &&
          batch[0].relative_url === 'debug_token?input_token=' + encodeURIComponent(pageToken));
      } else {
        assert.ok(path.startsWith(graph) && init.headers.Authorization === 'Bearer ' + pageToken);
        assert.deepEqual(Object.keys(init.headers), ['Authorization']);
      }
    }
  }
  return { config, calls, run, runtime, tasks, responses, target, events, writes, receipts, bytes, digest,
    photoUrl, proof, userGrant };
}

test('a wake accepts only the scoped POST body and one exact nonce, with no caller-selected target', async () => {
  const { runtime, calls, tasks } = fixture();
  for (const req of [
    new Request(url), wake('{}'), wake('{"id":"invalid"}'), wake(JSON.stringify({ id, brand: 'pera' })),
    wake('{"id":"' + id + '","id":"' + id + '"}'), wake(' '.repeat(500)), wake(undefined, ''),
    wake(undefined, 'b'.repeat(63)), wake(undefined, 'A'.repeat(64)), wake(undefined, nonce, url + '?send=1'),
    wake(undefined, nonce, url + '/other'), wake(undefined, nonce, url, 'text/plain'),
  ]) {
    const response = await handle(req, runtime);
    assert.equal(response.status, 403);
    assert.equal(await response.text(), '');
  }
  assert.equal(tasks.length, 0);
  assert.equal(calls.length, 0);
});

test('wrong Hub, absent service authority or either pause switch prevents even inspection or photo lookup', async () => {
  for (const config of [
    { SUPABASE_URL: hub + '.invalid' }, { SUPABASE_SERVICE_ROLE_KEY: '' },
    { TRELLIS_FACEBOOK_PUBLISHING_PAUSED: '1' }, { TRELLIS_AUTOPILOT_PUBLISHING_PAUSED: 'true' },
  ]) {
    const f = fixture('rekkrd', 'instagram');
    Object.assign(f.config, config);
    await f.run();
    assert.equal((await handle(new Request(f.photoUrl), f.runtime)).status, 403);
    assert.equal(f.calls.length, 0);
  }
});

test('all seven Facebook Pages send reviewed multipart bytes only after exact Page and permission checks', async () => {
  for (const brand of Object.keys(pins)) {
    const f = fixture(brand);
    const page = f.target.pageId;
    await f.run(wake('{"id": "' + id + '"}', nonce, hub + '/autopilot-delivery'));
    assert.deepEqual(f.events(), ['inspect','file','claim', ...(f.target.legacy ? ['debug'] : []),
      'me?fields=id','permitted',page + '/photos','record']);
    const form = f.writes()[0].init.body;
    assert.ok(form instanceof FormData);
    assert.deepEqual([...form.keys()].sort(), ['message','source']);
    assert.equal(form.get('message'), f.target.caption);
    assert.deepEqual(new Uint8Array(await form.get('source').arrayBuffer()), f.bytes);
    assert.deepEqual(f.receipts(), [page + '_4567']);
  }
});

test('Rejoice requires dedicated Facebook access and keeps Instagram on its own legacy credential', async () => {
  for (const channel of ['facebook', 'instagram']) {
    const wrongApp = channel === 'facebook' ? pins.rejoice[1] : trellisRejoice;
    for (const patch of [{ appId: wrongApp }, { legacy: channel === 'facebook' },
      { appId: wrongApp, legacy: channel === 'facebook' }]) {
      const f = fixture('rejoice', channel);
      f.responses.inspect = { ...f.target, ...patch };
      await f.run();
      assert.deepEqual(f.events(), ['inspect']);
    }
    const changed = fixture('rejoice', channel);
    changed.responses.claim.appId = wrongApp;
    await changed.run();
    assert.deepEqual(changed.events(), ['inspect','file','claim','record']);
    assert.deepEqual(changed.receipts(), [null]);
  }
});

test('unknown grants, extra fields, cross-brand swaps and unverified media cannot consume a claim', async () => {
  const { imageUrl } = fixture().target;
  for (const change of [
    { brand: 'pera-home' }, { channel: 'x' }, { appId: pins.pera[1] }, { pageId: pins.pera[0] },
    { accountId: pins.pera[0] }, { legacy: true }, { pageToken }, { caption: 'a'.repeat(5001) },
    { caption: 'not\tallowed' }, { caption: ' ' }, { imageUrl: imageUrl.replace('frontageiq', 'pera') },
    { caption: 'a lone surrogate \ud800' },
    { imageUrl: imageUrl.replace('.png','.jpg') }, { imageUrl: imageUrl + '?override' },
    { imageUrl: 'https://example.invalid/other.png' }, { channel: 'instagram', accountId: pins.rejoice[2] },
  ]) {
    const f = fixture();
    f.responses.inspect = { ...f.target, ...change };
    await f.run();
    assert.deepEqual(f.events(), ['inspect']);
  }
  for (const change of [
    { legacy: false }, { appId: pins.rejoice[1] }, { accountId: pins.rekkrd[2] },
    { caption: '🪴'.repeat(1101) }, { imageUrl },
  ]) {
    const f = fixture('atlurbanfarms','instagram');
    f.responses.inspect = { ...f.target, ...change };
    await f.run();
    assert.deepEqual(f.events(), ['inspect']);
  }
  const f = fixture();
  f.responses.file = () => new Response('changed', { headers: { 'Content-Type': 'image/png' } });
  await f.run();
  assert.deepEqual(f.events(), ['inspect','file']);
});

test('a denied or replayed claim has no provider effect, and every altered claim is held for reconciliation', async () => {
  const once = fixture();
  let consumed = false;
  once.responses.claim = () => {
    if (consumed) return new Response(null, { status: 403 });
    consumed = true;
    return { ...once.target, pageToken };
  };
  await Promise.all([once.run(), once.run()]);
  assert.equal(once.writes().length, 1);
  assert.equal(once.receipts().length, 1);
  for (const change of [
    { pageToken: '' }, { pageToken: 'invalid\nvalue' }, { appId: pins.pera[1] }, { pageId: pins.pera[0] },
    { imageUrl: fixture('pera').target.imageUrl }, { caption: 'changed' }, { accountId: '4567' },
    { legacy: true }, { extra: true }, { channel: 'instagram' },
  ]) {
    const f = fixture();
    Object.assign(f.responses.claim, change);
    await f.run();
    assert.deepEqual(f.events(), ['inspect','file','claim','record']);
    assert.deepEqual(f.receipts(), [null]);
  }
});

test('Facebook rejects user tokens, explicit denials, late pauses and ambiguous or wrong-Page receipts without retries', async () => {
  for (const change of [
    { 'me?fields=id': { id: '111' } }, { 'me?fields=id': { id: pins.rejoice[0], error: {} } },
    { permitted: { success: false } }, { permitted: { success: true, unexpected: true } },
  ]) {
    const f = fixture('rejoice');
    Object.assign(f.responses, change);
    await f.run();
    assert.equal(f.writes().length, 0);
    assert.deepEqual(f.receipts(), [null]);
  }
  const paused = fixture();
  paused.responses.permitted = () => {
    paused.config.TRELLIS_AUTOPILOT_PUBLISHING_PAUSED = 'yes';
    return { success: true };
  };
  await paused.run();
  assert.equal(paused.writes().length, 0);
  assert.deepEqual(paused.receipts(), [null]);
  for (const response of [
    { id: '123' }, { post_id: pins.rekkrd[0] + '_99' }, { post_id: pins.pera[0] + '_123', errors: [] },
    () => new Response(null, { status: 502 }), () => { throw Error('offline timeout'); },
  ]) {
    const f = fixture('pera');
    f.responses[pins.pera[0] + '/photos'] = response;
    await f.run();
    assert.equal(f.writes().length, 1);
    assert.deepEqual(f.receipts(), [null]);
  }
  const lost = fixture();
  lost.responses.record = () => { throw Error('offline timeout'); };
  await lost.run();
  assert.equal(lost.writes().length, 1);
  assert.deepEqual(lost.receipts(), [lost.target.pageId + '_4567']);
});

test('only legacy claims accept app authority, delivered exclusively inside one Graph batch', async () => {
  for (const [brand, appToken] of [['frontageiq', pins.frontageiq[1] + '|offline-fixture'],
    ['rekkrd', undefined], ['rekkrd', pins.rejoice[1] + '|offline-fixture'],
    ['rekkrd', pins.rekkrd[1] + '|'], ['rekkrd', pins.rekkrd[1] + '|bad|extra']]) {
    const f = fixture(brand);
    f.responses.claim.appToken = appToken;
    await f.run();
    assert.deepEqual(f.events(), ['inspect','file','claim','record']);
    assert.deepEqual(f.receipts(), [null]);
  }
  for (const result of [[], [{ code: 400, body: '{}' }], [{ code: 200, body: 'broken' }],
    [{ code: 200, body: '{"error":{}}' }], [{ code: 200, body: '{}' }, {}],
    () => new Response(null, { status: 503 })]) {
    const f = fixture('rekkrd');
    f.responses.debug = result;
    await f.run();
    assert.deepEqual(f.events(), ['inspect','file','claim','debug','record']);
    assert.deepEqual(f.receipts(), [null]);
  }
});

test('legacy proof must be current, tied to this app and profile, and limited to the correct targets', async () => {
  for (const channel of ['facebook', 'instagram']) {
    for (const change of [
      { is_valid: false }, { error: {} }, { app_id: pins.rejoice[1] }, { type: 'SYSTEM_USER' },
      { profile_id: pins.rejoice[0] }, { profile_id: undefined }, { expires_at: -1 }, { expires_at: 1 },
      { data_access_expires_at: 1 }, { expires_at: undefined }, { data_access_expires_at: null },
      { scopes: ['pages_read_engagement','pages_show_list'] }, { granular_scopes: [] },
      { granular_scopes: null },
    ]) {
      const f = fixture('rekkrd', channel);
      Object.assign(f.proof, change);
      await f.run();
      assert.deepEqual(f.events(), ['inspect','file','claim','debug','record']);
      assert.deepEqual(f.receipts(), [null]);
    }
    for (const targets of [[], [pins.rejoice[0]], [pins.rekkrd[0], pins.rejoice[0]], undefined]) {
      const f = fixture('rekkrd', channel);
      f.proof.granular_scopes.find(row => row.scope === 'pages_read_engagement').target_ids = targets;
      await f.run();
      assert.deepEqual(f.events(), ['inspect','file','claim','debug','record']);
    }
    const permanent = fixture('rekkrd', channel);
    permanent.proof.data_access_expires_at = 0;
    await permanent.run();
    assert.ok(permanent.receipts()[0]);
  }
  const wrong = fixture('rekkrd','instagram');
  wrong.proof.granular_scopes.find(row => row.scope === 'instagram_content_publish').target_ids = [pins.rejoice[2]];
  await wrong.run();
  assert.deepEqual(wrong.receipts(), [null]);
  const user = fixture('atlurbanfarms');
  user.userGrant();
  await user.run();
  assert.deepEqual(user.events(), ['inspect','file','claim','debug','record']);
});

test('Instagram user grants require matching actor and explicit Page creation and management tasks', async () => {
  const undated = fixture('rejoice', 'instagram');
  undated.userGrant();
  undated.proof.expires_at = 0;
  undated.proof.data_access_expires_at = 0;
  await undated.run();
  assert.deepEqual(undated.events(), ['inspect','file','claim','debug','record']);
  const [pageId,, ig] = pins.rejoice;
  const row = { id: pageId, instagram_business_account: { id: ig }, tasks: ['MANAGE','CREATE_CONTENT'] };
  const actor = 'me?fields=id&metadata=1';
  for (const patch of [
    { [actor]: { id: '321', metadata: { type: 'user' } } },
    { [managed]: { data: [] } }, { [managed]: { data: [row, row] } },
    { [managed]: { data: [{ ...row, id: pins.rekkrd[0] }] } },
    { [managed]: { data: [{ ...row, instagram_business_account: { id: pins.rekkrd[2] } }] } },
    { [managed]: { data: [{ ...row, tasks: ['MANAGE'] }] } },
    { [managed]: { data: [{ ...row, tasks: ['CREATE_CONTENT'] }] } },
    { [managed]: { data: [row], paging: { next: 'https://example.invalid/untrusted' } } },
  ]) {
    const f = fixture('rejoice','instagram');
    f.userGrant();
    Object.assign(f.responses, patch);
    await f.run();
    assert.equal(f.writes().length, 0);
    assert.deepEqual(f.receipts(), [null]);
  }
});

test('Instagram verifies the exact linked profile, waits for processing and rechecks permission before publishing', async () => {
  for (const brand of ['atlurbanfarms','rekkrd','rejoice']) {
    const f = fixture(brand, 'instagram');
    const { accountId, pageId, caption } = f.target;
    const user = brand === 'rekkrd';
    if (user) f.userGrant();
    const status = creationId + '?fields=id,status_code';
    let ready = false;
    f.responses[status] = () => {
      const status_code = ready ? 'FINISHED' : 'IN_PROGRESS';
      ready = true;
      return { id: creationId, status_code };
    };
    await f.run();
    assert.deepEqual(f.events(), [
      'inspect','file','claim','debug','me?fields=id&metadata=1', ...(user ? ['me/permissions', managed] : []),
      pageId + '?fields=id,instagram_business_account', accountId + '?fields=id',
      'permitted', accountId + '/media', status, status, 'permitted', accountId + '/media_publish','record',
    ]);
    const [create, publish] = f.writes();
    assert.deepEqual(Object.fromEntries(create.init.body), { image_url: f.photoUrl, caption });
    assert.deepEqual(Object.fromEntries(publish.init.body), { creation_id: creationId });
    assert.deepEqual(f.receipts(), [mediaId]);
  }
});

test('Instagram rejects unproved actors, missing permissions and changed Page or IG ownership before container creation', async () => {
  const [pageId,, ig] = pins.rejoice;
  const actor = 'me?fields=id&metadata=1';
  const link = pageId + '?fields=id,instagram_business_account';
  const user = { id: '123', metadata: { type: 'user' } };
  for (const patch of [
    { [actor]: { id: pins.rekkrd[0], metadata: { type: 'page' } } },
    { [actor]: { id: pageId, metadata: { type: 'user' } } },
    { [actor]: { id: '123' } },
    { [actor]: user, 'me/permissions': { data: permissions.slice(1) } },
    { [actor]: user, 'me/permissions': { data: [...permissions, { permission: 'instagram_basic', status: 'declined' }] } },
    { [link]: { id: '123', instagram_business_account: { id: ig } } },
    { [link]: { id: pageId, instagram_business_account: { id: '123' } } },
    { [ig + '?fields=id']: { id: '123' } }, { permitted: { success: false } },
  ]) {
    const f = fixture('rejoice', 'instagram');
    if (patch['me/permissions']) f.userGrant();
    Object.assign(f.responses, patch);
    await f.run();
    assert.equal(f.writes().length, 0);
    assert.deepEqual(f.receipts(), [null]);
  }
});

test('Instagram never republishes or guesses after a lost response, timeout, changed container or late hold', async () => {
  const ig = pins.rejoice[2];
  const status = creationId + '?fields=id,status_code';
  for (const patch of [
    { [ig + '/media']: { id: '123?path' } }, { [status]: { id: creationId, status_code: 'IN_PROGRESS' } },
    { [status]: { id: '123', status_code: 'FINISHED' } }, { [status]: { id: creationId, status_code: 'ERROR' } },
    { [status]: { id: creationId, status_code: 'PUBLISHED' } },
  ]) {
    const f = fixture('rejoice', 'instagram');
    Object.assign(f.responses, patch);
    await f.run();
    assert.equal(f.writes().length, 1);
    assert.ok(f.events().filter(event => event === status).length <= 6);
    assert.deepEqual(f.receipts(), [null]);
  }
  const held = fixture('rejoice', 'instagram');
  let allowed = 1;
  held.responses.permitted = () => ({ success: allowed-- > 0 });
  await held.run();
  assert.equal(held.writes().length, 1);
  assert.deepEqual(held.receipts(), [null]);
  for (const receipt of [{ id: creationId }, { id: null }, { id: mediaId, error: {} }, () => { throw Error('timeout'); }]) {
    const f = fixture('rejoice', 'instagram');
    f.responses[ig + '/media_publish'] = receipt;
    await f.run();
    assert.equal(f.writes().length, 2);
    assert.deepEqual(f.receipts(), [null]);
  }
});

test('the JPEG route requires the active digest before and after verification and never redirects to mutable storage', async () => {
  const f = fixture('rekkrd', 'instagram');
  const response = await handle(new Request(f.photoUrl), f.runtime);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(response.headers.has('location'), false);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), f.bytes);
  assert.deepEqual(f.events(), ['photo','file','photo']);
  for (const call of f.calls.filter(call => call.name === 'photo')) {
    assert.deepEqual(call.data, { id, digest: f.digest });
    assert.equal(call.path, rpc);
  }
  assert.equal(f.calls[1].init.headers, undefined);
  for (const modify of [
    g => { g.responses.photo = { imageUrl: 'https://example.invalid/file.jpg' }; },
    g => { g.responses.photo = { imageUrl: g.target.imageUrl, extra: true }; },
    g => { g.responses.photo = { imageUrl: g.target.imageUrl.replace('rekkrd', 'pera') }; },
    g => { g.responses.photo = { imageUrl: g.target.imageUrl.replace(g.digest, '0'.repeat(64)) }; },
    g => { g.responses.photo = { imageUrl: g.target.imageUrl.replace('.jpg','.png') }; },
    g => { g.responses.file = () => new Response('changed', { headers: { 'Content-Type': 'image/jpeg' } }); },
    g => { g.responses.photo = () => new Response(null, { status: 403 }); },
    g => { g.responses.file = () => {
      g.responses.photo = null;
      return new Response(g.bytes, { headers: { 'Content-Type': 'image/jpeg' } });
    }; },
  ]) {
    const g = fixture('rekkrd', 'instagram');
    modify(g);
    const denied = await handle(new Request(g.photoUrl), g.runtime);
    assert.equal(denied.status, 403);
    assert.equal(await denied.text(), '');
    assert.ok(g.calls.every(call => call.path === rpc || call.path === g.target.imageUrl));
  }
  const invalid = fixture('rekkrd', 'instagram');
  for (const path of [invalid.photoUrl + '?url=other', invalid.photoUrl.replace('.jpg','.png'),
    invalid.photoUrl.replace(id,'other'), invalid.photoUrl.replace(invalid.digest, '0')]) {
    assert.equal((await handle(new Request(path), invalid.runtime)).status, 403);
  }
  assert.equal(invalid.calls.length, 0);
});
