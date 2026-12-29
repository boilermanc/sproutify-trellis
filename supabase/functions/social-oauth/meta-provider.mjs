// Identity verification only. The caller supplies the approved target from
// server-side state, never an arbitrary Page selected by the callback.
const numeric = value => typeof value === 'string' && /^[1-9]\d{0,29}$/.test(value);
const opaque = value => typeof value === 'string' && /^[\x21-\x7e]+$/.test(value);
// Meta publishes both classic and new Page Experience task names.
const management = new Set(['MANAGE', 'PROFILE_PLUS_MANAGE', 'PROFILE_PLUS_FULL_CONTROL']);
function requireGrant(condition, code) {
  if (!condition) throw new Error(code);
}

function checkProof(data, { appId, pageId, instagramId, scopes }, type, now) {
  const page = type === 'PAGE';
  requireGrant(data?.is_valid === true && !data.error && data.app_id === appId &&
    data.type === type && numeric(data.user_id) && (!page || data.profile_id === pageId), 'META_TOKEN_MISMATCH');
  const expiry = [data.expires_at, data.data_access_expires_at];
  requireGrant(expiry.every(t => Number.isSafeInteger(t) && (t === 0 || t > now)) &&
    expiry.some(t => t > 0), 'META_EXPIRED');

  // The transient user token may already cover other Pages. Only an
  // identity-only Page token can leave this function for encrypted storage.
  const allowed = scope => scopes.includes(scope) || scope === 'public_profile';
  requireGrant(Array.isArray(data.scopes) && scopes.every(s => data.scopes.includes(s)) &&
    (!page || data.scopes.every(allowed)), 'META_SCOPE_MISMATCH');
  const granular = data.granular_scopes ?? [];
  requireGrant(Array.isArray(granular), 'META_SCOPE_MISMATCH');
  for (const permission of granular) {
    requireGrant(typeof permission?.scope === 'string' && (!page || allowed(permission.scope)), 'META_SCOPE_MISMATCH');
    if (!scopes.includes(permission.scope) || permission.target_ids === undefined) continue;
    const target = permission.scope === 'instagram_basic' ? instagramId : pageId;
    requireGrant(Array.isArray(permission.target_ids), 'META_SCOPE_MISMATCH');
    const ids = permission.target_ids.map(id => Number.isSafeInteger(id) ? String(id) : id);
    requireGrant(ids.every(numeric) && ids.includes(target) && (!page || ids.every(id => id === target)),
      'META_SCOPE_MISMATCH');
  }
  return Math.min(...expiry.filter(t => t > 0));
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
      if (!result || result.error) throw new Error();
      return result;
    } catch {
      // Never log or propagate provider diagnostics, URLs or request bodies.
      throw new Error('META_PROVIDER_REJECTED');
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
    requireGrant(proof && !proof.error, 'META_PROVIDER_REJECTED');
    const expiry = checkProof(proof.data, input, type, Date.now() / 1000);
    return { userId: proof.data.user_id, expiry };
  }

  const start = Math.floor(Date.now() / 1000);
  const exchange = await request('oauth/access_token', {
    client_id: appId, client_secret: appSecret, code, redirect_uri: redirectUri, grant_type: 'authorization_code',
  });
  const user = exchange.access_token;
  requireGrant(opaque(user) && Number.isSafeInteger(exchange.expires_in) && exchange.expires_in > 0,
    'META_INVALID_EXCHANGE');
  const login = await inspect(user, 'USER');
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
      if (row.id !== pageId) continue;
      requireGrant(!match && isTarget(row), 'META_PAGE_MISMATCH');
      requireGrant(Array.isArray(row.tasks) && row.tasks.some(task => management.has(task)), 'META_PAGE_ACCESS_REQUIRED');
      match = row;
    }
    if (!list.paging?.next) break;
    after = list.paging.cursors?.after;
    requireGrant(opaque(after) && !cursors.has(after) && cursors.size < 19, 'META_INVALID_PAGES');
    cursors.add(after);
  } while (true);
  requireGrant(match, 'META_PAGE_MISMATCH');

  const page = await request(pageId, {
    fields: 'id,name,access_token' + (instagram ? ',instagram_business_account' : ''),
  }, user);
  requireGrant(isTarget(page) && opaque(page.access_token) &&
    page.access_token !== user, 'META_PAGE_MISMATCH');
  const pageToken = page.access_token;
  const grant = await inspect(pageToken, 'PAGE');
  requireGrant(grant.userId === login.userId, 'META_TOKEN_MISMATCH');
  const owner = await request('me', { fields: 'id,name' }, pageToken);
  requireGrant(isTarget(owner), 'META_PAGE_MISMATCH');

  let username = '';
  if (instagram) {
    requireGrant(page.instagram_business_account?.id === instagramId, 'META_IG_LINK_REQUIRED');
    const ig = await request(instagramId, { fields: 'id,username' }, user);
    requireGrant(ig.id === instagramId && typeof ig.username === 'string' &&
      /^[A-Za-z0-9._]{1,30}$/.test(ig.username), 'META_IG_MISMATCH');
    username = ig.username;
  }
  const end = Math.min(start + exchange.expires_in, login.expiry, grant.expiry);
  requireGrant(end > Date.now() / 1000 && end <= 8640000000000, 'META_EXPIRED');
  return {
    pageToken, pageId, pageName: pageName.trim(), instagramId: instagram ? instagramId : null,
    username, expiresAt: new Date(end * 1000).toISOString(), scopes: required,
  };
}
