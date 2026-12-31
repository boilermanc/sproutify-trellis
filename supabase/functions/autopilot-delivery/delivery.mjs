import { verifiedFacebookPhoto } from '../social-oauth/facebook-post.mjs';
import { facebookRoute } from '../social-oauth/meta-provider.mjs';

const hub = 'https://horvjqqifgrzxesuxtfm.supabase.co';
const worker = hub + '/functions/v1/autopilot-delivery';
const storage = hub + '/storage/v1/object/public/avatars/social/';
const graph = 'https://graph.facebook.com/v24.0/';
const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}';
const wakeBody = new RegExp('^\\{ *"id" *: *"(' + uuid + ')" *\\}$');
const photoPath = new RegExp('^/photo/(' + uuid + ')/([a-f0-9]{64})\\.jpg$');
const targetFields = ['brand', 'channel', 'appId', 'pageId', 'accountId', 'imageUrl', 'caption', 'legacy'];
const igPermissions = ['instagram_basic', 'instagram_content_publish', 'pages_read_engagement', 'pages_show_list'];
const fbPermissions = ['pages_manage_posts', 'pages_read_engagement', 'pages_show_list'];

// Legacy and single-Page grants have disjoint sources. A legacy grant cannot
// fill in for a missing dedicated Page grant or another brand's Instagram.
const pages = new Map([
  ['atlurbanfarms', { pageId: '613693648665942', instagram: '17841409884536455', appId: '4336246873255158', legacyFacebook: true }],
  ['rekkrd', { pageId: '1058684254005354', instagram: '17841437293597946', appId: '1042307554921137', legacyFacebook: true }],
  // Only Instagram uses the older Rejoice app. Facebook must match the
  // separate, approved Trellis Rejoice route even if a legacy grant exists.
  ['rejoice', { pageId: '887035347819963', instagram: '17841478187689724', appId: '2339658906483600' }],
  ['frontageiq', { pageId: '1616428924879090' }],
  ['247-morning-brief', { pageId: '1518246971375845' }],
  ['sweetwater-technology', { pageId: '1451431684722407' }],
  ['pera', { pageId: '1508039525731255' }],
]);
const numeric = value => typeof value === 'string' && /^[1-9]\d{0,29}$/.test(value);
const exact = (row, fields) => row !== null && typeof row === 'object' && !Array.isArray(row)
  && Object.keys(row).length === fields.length && fields.every(key => Object.hasOwn(row, key));
const active = env => env('SUPABASE_URL') === hub &&
  !env('TRELLIS_FACEBOOK_PUBLISHING_PAUSED') && !env('TRELLIS_AUTOPILOT_PUBLISHING_PAUSED');

function check(ok) {
  if (!ok) throw Error('Delivery unavailable');
}

function photoInfo(url) {
  check(typeof url === 'string' && url.startsWith(storage));
  const parts = /^([a-z0-9-]+)-[0-9]{13}-([a-f0-9]{64})\.(png|jpg)$/.exec(url.slice(storage.length));
  check(parts && pages.has(parts[1]));
  return { brand: parts[1], digest: parts[2], extension: parts[3] };
}

function validateTarget(row) {
  check(exact(row, targetFields));
  const route = pages.get(row.brand);
  const instagram = row.channel === 'instagram';
  check(route && (instagram || row.channel === 'facebook') && route.pageId === row.pageId);
  check(row.legacy === (instagram || route.legacyFacebook === true) && (!instagram || route.instagram) &&
    row.accountId === (instagram ? route.instagram : route.pageId));
  const dedicated = facebookRoute(row.pageId);
  check(row.legacy ? route.appId === row.appId : dedicated?.requiresApproval && dedicated.appId === row.appId);
  check(typeof row.caption === 'string' && row.caption && row.caption.trim() === row.caption &&
    row.caption.length <= (instagram ? 2200 : 5000) &&
    !/[\p{Cc}\p{Cs}]/u.test(row.caption.replaceAll('\n', '')));
  const info = photoInfo(row.imageUrl);
  check(info.brand === row.brand && info.extension === (instagram ? 'jpg' : 'png'));
  return info.digest;
}

// All privileged requests go to fixed origins. Never place a provider
// credential, nonce, or service key in a URL, redirect, response or log.
function database({ env, fetchFn }) {
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  check(typeof service === 'string' && service.trim() && active(env));
  return async (p_action, p_data) => {
    const response = await fetchFn(hub + '/rest/v1/rpc/autopilot_delivery', {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
      headers: { apikey: service, Authorization: 'Bearer ' + service, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_action, p_data }),
    });
    check(response.ok);
    return await response.json();
  };
}

function provider(token, { fetchFn, env }) {
  check(typeof token === 'string' && /^[\x21-\x7e]+$/.test(token));
  return async (path, body) => {
    check(active(env));
    const response = await fetchFn(graph + path, {
      method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token },
      body, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(body ? 25000 : 8000),
    });
    check(response.ok);
    const data = await response.json();
    check(data && typeof data === 'object' && !Array.isArray(data) && !('error' in data) && !('errors' in data));
    return data;
  };
}

// Legacy rows predate the dedicated, audited grant flow. Re-prove the
// exact grant before use. The Graph batch keeps both credentials out of
// the request URL, including debug_token's GET input.
async function legacyProof(row, { fetchFn, env }) {
  check(active(env) && typeof row.appToken === 'string' && row.appToken.startsWith(row.appId + '|')
    && /^[\x21-\x7b\x7d-\x7e]+$/.test(row.appToken.slice(row.appId.length + 1)));
  const response = await fetchFn(graph, {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      access_token: row.appToken,
      batch: JSON.stringify([{ method: 'GET', relative_url: 'debug_token?input_token=' + encodeURIComponent(row.pageToken) }]),
    }),
  });
  check(response.ok);
  const batch = await response.json();
  check(Array.isArray(batch) && batch.length === 1 && batch[0]?.code === 200 &&
    typeof batch[0].body === 'string' && !('error' in batch[0]) && !('errors' in batch[0]));
  const result = JSON.parse(batch[0].body);
  const grant = result.data;
  const ig = row.channel === 'instagram';
  check(!('error' in result) && !('errors' in result) && grant?.is_valid === true &&
    !('error' in grant) && !('errors' in grant) && grant.app_id === row.appId);
  if (grant.type === 'PAGE') check(grant.profile_id === row.pageId);
  else check(ig && grant.type === 'USER' && numeric(grant.user_id) && grant.user_id !== row.pageId);
  const deadlines = [grant.expires_at, grant.data_access_expires_at];
  check(deadlines.every(t => Number.isSafeInteger(t) && t >= 0 && t <= 8640000000000));
  const expires = Math.min(...deadlines.map(t => t === 0 ? Infinity : t * 1000));
  // A non-expiring Page token is accepted only with this one-use job and
  // fresh Page proof. A user grant always needs a finite access deadline.
  check(expires > Date.now() && (grant.type === 'PAGE' || Number.isFinite(expires)));
  const required = ig ? igPermissions : fbPermissions;
  check(Array.isArray(grant.scopes) && required.every(scope => grant.scopes.includes(scope))
    && grant.scopes.every(scope => typeof scope === 'string' && scope.trim() === scope && scope)
    && Array.isArray(grant.granular_scopes));
  const targets = new Set();
  for (const entry of grant.granular_scopes) {
    const scope = entry?.scope;
    check(grant.scopes.includes(scope));
    if (entry.target_ids === undefined) continue;
    const expected = scope.startsWith('instagram_') ? row.accountId : row.pageId;
    check((ig || !scope.startsWith('instagram_')) && Array.isArray(entry.target_ids)
      && entry.target_ids.length === 1 && entry.target_ids[0] === expected && !targets.has(scope));
    targets.add(scope);
  }
  check(targets.has('pages_read_engagement') && targets.has(ig ? 'instagram_content_publish' : 'pages_manage_posts'));
  return { expires, userId: grant.type === 'USER' ? grant.user_id : null };
}

async function facebook(row, photo, api, permitted) {
  // A user token may be able to read a Page by ID. Only the Page itself
  // can act here, including when using a legacy Page credential.
  check((await api('me?fields=id')).id === row.pageId);
  const form = new FormData();
  form.set('source', photo, 'photo.png');
  form.set('message', row.caption);
  await permitted();
  const { post_id } = await api(row.pageId + '/photos', form);
  check(typeof post_id === 'string' && /^[1-9]\d{0,29}_[1-9]\d{0,29}$/.test(post_id)
    && post_id.startsWith(row.pageId + '_'));
  return post_id;
}

async function instagram(row, photoUrl, api, permitted, sleep, proof) {
  const actor = await api('me?fields=id&metadata=1');
  if (!proof.userId) {
    check(actor.id === row.pageId && (actor.metadata?.type === undefined || actor.metadata.type === 'page'));
  } else {
    check(actor.id === proof.userId && (actor.metadata?.type === undefined || actor.metadata.type === 'user'));
    const { data } = await api('me/permissions');
    check(Array.isArray(data));
    for (const permission of igPermissions) {
      const entries = data.filter(entry => entry?.permission === permission);
      check(entries.length === 1 && entries[0].status === 'granted');
    }
    // Never follow a provider-supplied paging link, or accept an unlisted
    // business Page based only on public profile visibility.
    const accounts = await api('me/accounts?fields=id,tasks,instagram_business_account');
    check(Array.isArray(accounts.data) && !accounts.paging?.next);
    const matched = accounts.data.filter(page => page?.id === row.pageId);
    check(matched.length === 1 && matched[0].instagram_business_account?.id === row.accountId);
    const tasks = matched[0].tasks;
    check(Array.isArray(tasks) && tasks.every(t => typeof t === 'string' && t.trim()) &&
      tasks.some(t => ['MANAGE', 'PROFILE_PLUS_MANAGE', 'PROFILE_PLUS_FULL_CONTROL'].includes(t)) &&
      tasks.some(t => ['CREATE_CONTENT', 'PROFILE_PLUS_CREATE_CONTENT', 'PROFILE_PLUS_FULL_CONTROL'].includes(t)));
  }
  const page = await api(row.pageId + '?fields=id,instagram_business_account');
  check(page.id === row.pageId && page.instagram_business_account?.id === row.accountId);
  check((await api(row.accountId + '?fields=id')).id === row.accountId);
  await permitted();
  const container = await api(row.accountId + '/media', new URLSearchParams({ image_url: photoUrl, caption: row.caption }));
  check(numeric(container.id));
  // Only poll a known container. A failed or uncertain write is never retried.
  const deadline = Date.now() + 20000;
  for (let attempt = 0; attempt < 6 && Date.now() < deadline; attempt++) {
    const status = await api(container.id + '?fields=id,status_code');
    check(status.id === container.id && Date.now() < deadline);
    if (status.status_code === 'FINISHED') {
      await permitted();
      const result = await api(row.accountId + '/media_publish', new URLSearchParams({ creation_id: container.id }));
      check(numeric(result.id) && result.id !== container.id);
      return result.id;
    }
    check(status.status_code === 'IN_PROGRESS');
    if (attempt < 5) await sleep(2000);
  }
  throw Error('Container unavailable');
}

async function deliver(data, runtime) {
  const rpc = database(runtime);
  const target = await rpc('inspect', data);
  const digest = validateTarget(target);
  const photo = await verifiedFacebookPhoto(target.imageUrl, runtime.fetchFn);
  check(active(runtime.env));
  const claim = await rpc('claim', data);
  let postId = null;
  try {
    const fields = [...targetFields, 'pageToken'];
    if (target.legacy) fields.push('appToken');
    check(exact(claim, fields) && targetFields.every(key => target[key] === claim[key]));
    const api = provider(claim.pageToken, runtime);
    const proof = target.legacy ? await legacyProof(claim, runtime) : null;
    const permitted = async () => {
      check(active(runtime.env));
      const permission = await rpc('permitted', data);
      check(exact(permission, ['success']) && permission.success === true && (!proof || proof.expires > Date.now()));
    };
    postId = target.channel === 'facebook'
      ? await facebook(target, photo, api, permitted)
      : await instagram(target, worker + '/photo/' + data.id + '/' + digest + '.jpg', api, permitted,
        runtime.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))), proof);
  } catch { /* A consumed claim with no matching receipt needs reconciliation. */ }
  const result = await rpc('record', { ...data, postId });
  check(exact(result, ['success']) && result.success === true);
}

// Instagram fetches this URL itself. Only an active, approved Instagram
// delivery can resolve it. Never redirect Meta to mutable public Storage.
async function servePhoto(id, digest, runtime) {
  const rpc = database(runtime);
  const lookup = async () => {
    const row = await rpc('photo', { id, digest });
    check(exact(row, ['imageUrl']));
    return row.imageUrl;
  };
  const url = await lookup();
  const info = photoInfo(url);
  check(info.digest === digest && info.extension === 'jpg' && pages.get(info.brand).instagram);
  const photo = await verifiedFacebookPhoto(url, runtime.fetchFn);
  check(await lookup() === url && active(runtime.env));
  return new Response(photo, { headers: {
    'Content-Type': 'image/jpeg', 'Content-Length': String(photo.size),
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}

// pg_net serializes a single JSON object. Bound the body even when the
// gateway strips Content-Length, and reject duplicate keys before parsing.
async function readId(request) {
  const reader = request.body?.getReader();
  check(reader);
  const bytes = new Uint8Array(96);
  let size = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    if (size + chunk.value.length > bytes.length) {
      await reader.cancel();
      throw Error('Invalid request');
    }
    bytes.set(chunk.value, size);
    size += chunk.value.length;
  }
  return wakeBody.exec(new TextDecoder().decode(bytes.subarray(0, size)))?.[1];
}

export async function handle(request, runtime) {
  try {
    const url = new URL(request.url);
    check(!url.search && !url.hash);
    const path = url.pathname.replace(/^\/(?:functions\/v1\/)?autopilot-delivery(?=\/|$)/, '');
    check(path !== url.pathname);
    const nonce = request.headers.get('x-trellis-delivery');
    if (request.method === 'GET') {
      const match = photoPath.exec(path);
      check(match && !nonce);
      return await servePhoto(match[1], match[2], runtime);
    }
    check(request.method === 'POST' && path === '' && nonce && /^[a-f0-9]{64}$/.test(nonce)
      && request.headers.get('content-type')?.split(';')[0] === 'application/json');
    const id = await readId(request);
    check(id);
    runtime.waitUntil(deliver({ id, nonce }, runtime).catch(() => {}));
    return new Response(null, { status: 202 });
  } catch {
    return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
}
