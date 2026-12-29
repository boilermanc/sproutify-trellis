// Identity verification only. The caller supplies the approved target from
// server-side state, never an arbitrary Page selected by the callback.
const numeric = value => typeof value === 'string' && /^[1-9]\d{0,29}$/.test(value);
const opaque = value => typeof value === 'string' && /^[\x21-\x7e]+$/.test(value);
// Meta publishes both classic and new Page Experience task names.
const management = new Set(['MANAGE', 'PROFILE_PLUS_MANAGE', 'PROFILE_PLUS_FULL_CONTROL']);
const validTasks = tasks => Array.isArray(tasks) && tasks.every(task => typeof task === 'string' && task.trim());
const canManage = tasks => validTasks(tasks) && tasks.some(task => management.has(task));

// Public identity pins from docs/META_CONNECTIONS.md. Only the server's
// audited business approval can extend the source Page's direct check.
const rejoicePage = '887035347819963';
const directPages = new Map([
  [rejoicePage, 'Rejoice, the app'],
  ['1616428924879090', 'Frontage IQ'],
  ['1518246971375845', '24/7 Morning Brief'],
  ['1451431684722407', 'Sweetwater Technology'],
  ['1508039525731255', 'Pera'],
]);

function requireGrant(condition, code) {
  if (!condition) throw new Error(code);
}

// Only canonical positive decimal strings or numeric integers. Numeric
// zero is a debug-token sentinel and cannot establish a deadline by itself.
const seconds = (value, pinned) => pinned && typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
const timestamp = value => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000;

function checkProof(data, { appId, pageId, instagramId, scopes }, type, now, pinned) {
  const page = type === 'PAGE';
  requireGrant(data?.is_valid === true && !data.error && !data.errors && data.app_id === appId &&
    data.type === type && numeric(data.user_id) && (!page || data.profile_id === pageId), 'META_TOKEN_MISMATCH');
  const expiry = [seconds(data.expires_at, pinned), seconds(data.data_access_expires_at, pinned)];
  requireGrant(expiry.every(timestamp) && expiry.some(t => t > 0), page ? 'META_PAGE_EXPIRY' : 'META_USER_EXPIRY');
  requireGrant(expiry.every(t => t === 0 || t > now), 'META_EXPIRED');

  // The transient user token may already cover other Pages. Only an
  // identity-only Page token can leave this function for encrypted storage.
  const allowed = scope => scopes.includes(scope) || scope === 'public_profile';
  const validScope = scope => typeof scope === 'string' && scope && scope === scope.trim();
  requireGrant(Array.isArray(data.scopes) && data.scopes.every(validScope), 'META_SCOPE_MISMATCH');
  const complete = scopes.every(s => data.scopes.includes(s));
  let storable = page && complete && data.scopes.every(allowed);
  requireGrant(page ? storable || (pinned && data.scopes.includes('pages_read_engagement')) : complete,
    'META_SCOPE_MISMATCH');
  const granular = data.granular_scopes === undefined ? [] : data.granular_scopes;
  requireGrant(Array.isArray(granular), 'META_SCOPE_MISMATCH');
  let targetedRead = false;
  for (const permission of granular) {
    requireGrant(validScope(permission?.scope), 'META_SCOPE_MISMATCH');
    if (page && !allowed(permission.scope)) storable = false;
    if (permission.target_ids === undefined || (!page && !scopes.includes(permission.scope))) continue;
    const target = permission.scope === 'instagram_basic' ? instagramId : pageId;
    requireGrant(Array.isArray(permission.target_ids), 'META_SCOPE_MISMATCH');
    const ids = permission.target_ids.map(id => Number.isSafeInteger(id) ? String(id) : id);
    requireGrant(ids.length && ids.every(numeric), 'META_SCOPE_MISMATCH');
    if (scopes.includes(permission.scope)) requireGrant(ids.includes(target), 'META_SCOPE_MISMATCH');
    if (page && ids.some(id => id !== target)) storable = false;
    if (permission.scope === 'pages_read_engagement') targetedRead = true;
  }
  if (page) requireGrant(pinned ? targetedRead : storable, 'META_SCOPE_MISMATCH');
  return { userId: data.user_id, expiry: Math.min(...expiry.filter(t => t > 0)), tokenExpiry: expiry[0],
    targetedRead, storable };
}

export async function verifyMetaGrant(input, fetchImpl = fetch) {
  const { appId, appSecret, code, redirectUri, platform, pageId, pageName, instagramId, scopes, version } = input;
  const instagram = platform === 'instagram';
  const required = ['pages_show_list', 'pages_read_engagement', ...(instagram ? ['instagram_basic'] : [])];
  requireGrant((instagram || platform === 'facebook') && version === 'v24.0' && numeric(appId) &&
    opaque(appSecret) && opaque(code) && typeof redirectUri === 'string' && redirectUri.startsWith('https://') &&
    numeric(pageId) && typeof pageName === 'string' && pageName.trim() &&
    (instagram ? numeric(instagramId) : instagramId == null), 'META_INVALID_TARGET');
  requireGrant(Array.isArray(scopes) && scopes.length === required.length &&
    required.every(scope => scopes.includes(scope)), 'META_SCOPE_MISMATCH');
  const isTarget = row => row.id === pageId && typeof row.name === 'string' && row.name.trim() === pageName.trim();
  const pinned = !instagram && appId === '2339658906483600' && directPages.get(pageId) === pageName &&
    (pageId === rejoicePage || input.businessVerified === true);

  const graph = 'https://graph.facebook.com/' + version + '/';
  const signal = AbortSignal.timeout(20000);
  async function request(path, params, bearer) {
    try {
      const url = new URL(graph + path);
      const options = bearer
        ? { headers: { Authorization: 'Bearer ' + bearer } }
        : { method: 'POST', body: new URLSearchParams(params) };
      if (bearer) url.search = new URLSearchParams(params).toString();
      const response = await fetchImpl(url.href, { ...options, redirect: 'error', cache: 'no-store', signal });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!result || result.error || result.errors) throw new Error();
      return result;
    } catch {
      // Never log or propagate provider diagnostics, URLs or request bodies.
      throw new Error(path === 'oauth/access_token' ? 'META_INVALID_EXCHANGE' : 'META_PROVIDER_REJECTED');
    }
  }

  async function inspect(token, type) {
    // Graph batch keeps debug_token's required GET input inside the POST
    // body, out of HTTP request URLs and access logs.
    const result = await request('', {
      access_token: appId + '|' + appSecret,
      batch: JSON.stringify([{ method: 'GET', relative_url: 'debug_token?input_token=' + encodeURIComponent(token) }]),
    });
    const row = result[0];
    requireGrant(Array.isArray(result) && result.length === 1 && row?.code === 200 &&
      typeof row.body === 'string', 'META_PROVIDER_REJECTED');
    let proof;
    try { proof = JSON.parse(row.body); } catch { throw new Error('META_PROVIDER_REJECTED'); }
    requireGrant(proof && !proof.error && !proof.errors, 'META_PROVIDER_REJECTED');
    return checkProof(proof.data, input, type, Date.now() / 1000, pinned);
  }

  const start = Math.floor(Date.now() / 1000);
  const exchange = await request('oauth/access_token', {
    client_id: appId, client_secret: appSecret, code, redirect_uri: redirectUri, grant_type: 'authorization_code',
  });
  const user = exchange.access_token;
  const lifetime = seconds(exchange.expires_in, pinned);
  requireGrant(opaque(user) && ((pinned && lifetime === undefined) ||
    (Number.isSafeInteger(lifetime) && lifetime > 0 && timestamp(start + lifetime))), 'META_INVALID_EXCHANGE');
  const login = await inspect(user, 'USER');
  // Data access alone cannot establish the lifetime of a token when the
  // exchange omits expires_in. Require the inspected USER token's own expiry.
  requireGrant(lifetime !== undefined || login.tokenExpiry > 0, 'META_USER_EXPIRY');
  const loginEnd = lifetime === undefined ? login.expiry : Math.min(start + lifetime, login.expiry);
  requireGrant(loginEnd > Date.now() / 1000, 'META_EXPIRED');
  const me = await request('me', { fields: 'id' }, user);
  requireGrant(me.id === login.userId, 'META_TOKEN_MISMATCH');

  // Only follow cursors on our fixed endpoint. Meta's paging.next can
  // contain credentials. Do not fetch it, save it or send it to the client.
  const cursors = new Set();
  let match;
  let after;
  do {
    const list = await request('me/accounts', { fields: 'id,name,tasks', limit: '100', ...(after && { after }) }, user);
    requireGrant(Array.isArray(list.data), 'META_INVALID_PAGES');
    for (const row of list.data) {
      requireGrant(numeric(row?.id), 'META_INVALID_PAGES');
      if (row.id !== pageId) {
        requireGrant(typeof row.name === 'string' && row.name.trim() && validTasks(row.tasks), 'META_INVALID_PAGES');
        continue;
      }
      requireGrant(!match && isTarget(row), 'META_PAGE_MISMATCH');
      requireGrant(canManage(row.tasks), 'META_PAGE_ACCESS_REQUIRED');
      match = row;
    }
    if (list.paging === undefined) break;
    const paging = list.paging;
    requireGrant(paging && typeof paging === 'object' && !Array.isArray(paging), 'META_INVALID_PAGES');
    if (paging.cursors !== undefined) {
      const cursor = paging.cursors;
      requireGrant(cursor && typeof cursor === 'object' && !Array.isArray(cursor) &&
        (cursor.after === undefined || opaque(cursor.after)) &&
        (cursor.before === undefined || opaque(cursor.before)), 'META_INVALID_PAGES');
    }
    if (paging.next === undefined) break;
    after = paging.cursors?.after;
    requireGrant(opaque(paging.next) && opaque(after) && !cursors.has(after) && cursors.size < 19, 'META_INVALID_PAGES');
    cursors.add(after);
  } while (true);

  // A business-owned Page can be absent from an otherwise complete list.
  // Never treat a listed mismatch, task denial or failed scan as absence.
  if (!match) requireGrant(pinned && login.targetedRead, 'META_PAGE_MISSING');
  if (pinned) requireGrant(login.targetedRead, 'META_SCOPE_MISMATCH');
  requireGrant(loginEnd > Date.now() / 1000, 'META_EXPIRED');

  const page = await request(pageId, {
    fields: 'id,name,access_token' + (instagram ? ',instagram_business_account' : ''),
  }, user);
  requireGrant(isTarget(page) && opaque(page.access_token) &&
    page.access_token !== user, 'META_PAGE_MISMATCH');
  if (pinned && page.tasks !== undefined) requireGrant(canManage(page.tasks), 'META_PAGE_ACCESS_REQUIRED');
  const pageToken = page.access_token;
  const grant = await inspect(pageToken, 'PAGE');
  requireGrant(grant.userId === login.userId, 'META_TOKEN_MISMATCH');
  const owner = await request('me', { fields: 'id,name' }, pageToken);
  requireGrant(isTarget(owner), 'META_PAGE_MISMATCH');
  if (pinned && owner.tasks !== undefined) requireGrant(canManage(owner.tasks), 'META_PAGE_ACCESS_REQUIRED');

  let username = '';
  if (instagram) {
    requireGrant(page.instagram_business_account?.id === instagramId, 'META_IG_LINK_REQUIRED');
    const ig = await request(instagramId, { fields: 'id,username' }, user);
    requireGrant(ig.id === instagramId && typeof ig.username === 'string' &&
      /^[A-Za-z0-9._]{1,30}$/.test(ig.username), 'META_IG_MISMATCH');
    username = ig.username;
  }
  const end = Math.min(loginEnd, grant.expiry);
  requireGrant(end > Date.now() / 1000, 'META_EXPIRED');
  // The only outcome for an independently verified but broad Page grant
  // is a fixed reason. The caller never receives any part of the credential.
  requireGrant(grant.storable, 'META_READ_VERIFIED_NOT_SAVED');
  return {
    pageToken, pageId, pageName: pageName.trim(), instagramId: instagram ? instagramId : null,
    username, expiresAt: new Date(end * 1000).toISOString(), scopes: required,
  };
}
