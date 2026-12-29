import { verifyMetaGrant } from './meta-provider.mjs';

const uuid = value => typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);
const numeric = value => typeof value === 'string' && /^[1-9]\d{0,29}$/.test(value);
const validState = value => typeof value === 'string' && value.startsWith('meta.') && uuid(value.slice(5));
const label = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 120;
const version = 'v24.0';
const adminActions = new Set(['adminStatus', 'adminRotate', 'adminApprove']);
const revision = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const failureReasons = new Map([
  ['META_PAGE_MISSING', 'page_missing'], ['META_PAGE_ACCESS_REQUIRED', 'management_missing'],
  ['META_SCOPE_MISMATCH', 'scope_mismatch'], ['META_PAGE_MISMATCH', 'identity_mismatch'],
  ['META_TOKEN_MISMATCH', 'identity_mismatch'], ['META_EXPIRED', 'grant_invalid'],
  ['META_INVALID_EXCHANGE', 'exchange_invalid'], ['META_PROVIDER_REJECTED', 'provider_rejected'],
  ['META_USER_EXPIRY', 'user_expiry'], ['META_PAGE_EXPIRY', 'page_expiry'],
  ['META_READ_VERIFIED_NOT_SAVED', 'read_verified_not_saved'],
]);

function identity(binding, instagram) {
  return numeric(binding.pageId) && (instagram ? numeric(binding.instagramId) : binding.instagramId === null);
}

// Supabase Auth verifies the bearer with getUser before this is called.
// Only use its session ID, never a caller-supplied role or operator ID.
export function sessionIdFor(request, userId) {
  try {
    const payload = request.headers.get('authorization').split('.')[1];
    const jwt = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    if (jwt.sub === userId && uuid(jwt.session_id)) return jwt.session_id;
  } catch { /* no usable verified session */ }
  return null;
}

// Only this route handles Meta. Other providers use the existing GET route.
// No provider diagnostics, stored tokens or raw RPC results leave this boundary.
export async function handleMetaRequest(req, { appOrigin, redirectUri, authenticate, step, adminStep, verify = verifyMetaGrant }) {
  const url = new URL(req.url);
  const origin = req.headers.get('origin');
  const headers = {
    'Access-Control-Allow-Origin': appOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version',
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  };
  const json = (body, status = 200) => Response.json(body, { status, headers });
  const reject = (status = 400) => json({ success: false, error: 'Meta verification failed. Review the approved target and restart login.' }, status);

  if (req.method === 'OPTIONS') return new Response(null, { headers, status: origin === appOrigin ? 204 : 403 });
  if (req.method === 'GET') {
    const states = url.searchParams.getAll('state');
    if (!url.pathname.endsWith('/social-oauth/callback') || !states.some(s => s.startsWith('meta.'))) return null;
    const [state] = states;
    const codes = url.searchParams.getAll('code');
    const denied = ['error', 'error_code', 'error_description', 'error_message'].some(key => url.searchParams.has(key));
    try {
      if (states.length !== 1 || !validState(state) || (!denied && (codes.length !== 1 || !/^[\x21-\x7e]{1,4096}$/.test(codes[0])))) return reject();
      const response = await step('callback', { state, code: denied ? null : codes[0] });
      if (response?.success !== true) return reject();
      return new Response(denied ? 'Login cancelled. Return to Trellis to start again.'
        : 'Return to Trellis and select Verify connection. You can close this window.', { headers });
    } catch { return reject(); }
  }
  if (req.method !== 'POST' || !url.pathname.endsWith('/social-oauth') || url.search || origin !== appOrigin ||
    !req.headers.get('content-type')?.startsWith('application/json')) return reject(403);

  try {
    const actor = await authenticate(req);
    if (!uuid(actor?.actorId) || !uuid(actor?.sessionId) || !['owner','admin'].includes(actor.role)) return reject(403);
    const input = await req.json();
    const { action, branchId, platform, bindingId, pageId, instagramId, attemptId } = input;
    const base = { actorId: actor.actorId, sessionId: actor.sessionId, branchId, platform };
    if (adminActions.has(action)) {
      // The database owns the mapping, app reference and one-use Vault slot.
      // An operator can confirm a displayed target, never supply a source or grant.
      const read = action === 'adminStatus';
      const keys = ['action','branchId','platform', ...(read ? [] : ['pageId','appId','revision'])];
      if (!uuid(branchId) || platform !== 'facebook' || Object.keys(input).some(key => !keys.includes(key))) return reject();
      if (!read) {
        if (action === 'adminRotate' && actor.role !== 'owner') return reject(403);
        if (!numeric(pageId) || !numeric(input.appId) || !revision(input.revision)) return reject();
        const result = await adminStep(action, { ...base, pageId, appId: input.appId, revision: input.revision });
        return result?.success === true ? json({ success: true }) : reject();
      }
      const data = await adminStep(action, base);
      if (!numeric(data?.pageId) || !label(data.pageName) || !numeric(data.appId) || !label(data.appLabel)
        || !revision(data.revision) || typeof data.canRotate !== 'boolean'
        || !['blocked','needs_rotation','staged','ready','approved'].includes(data.state)) return reject();
      return json({ success: true, pageId: data.pageId, pageName: data.pageName,
        appId: data.appId, appLabel: data.appLabel, revision: data.revision, state: data.state,
        canRotate: actor.role === 'owner' && data.canRotate });
    }
    const instagram = platform === 'instagram';
    if (!uuid(branchId) || (!instagram && platform !== 'facebook') ||
      !['options','begin','finish','cancel'].includes(action)) return reject();
    const keys = ['action','branchId','platform', ...(action === 'begin' ? ['bindingId','pageId','instagramId']
      : action === 'options' ? [] : ['attemptId'])];
    if (Object.keys(input).some(key => !keys.includes(key))) return reject();
    const scopes = ['pages_show_list', 'pages_read_engagement', ...(instagram ? ['instagram_basic'] : [])];
    if (action === 'options') {
      const { bindings } = await step('options', base);
      if (!Array.isArray(bindings) || bindings.some(b => !uuid(b.id) || !label(b.appLabel) ||
        !label(b.pageName) || !identity(b, instagram && !(b.instagramId === null && b.connected === false && b.expiresAt === null)) ||
        typeof b.connected !== 'boolean' ||
        (b.expiresAt !== null && !Number.isFinite(Date.parse(b.expiresAt))))) return reject();
      return json({ success: true, scopes, bindings: bindings.map(b => ({
        id: b.id, appLabel: b.appLabel, pageId: b.pageId, pageName: b.pageName,
        instagramId: b.instagramId, connected: b.connected, expiresAt: b.expiresAt,
      })) });
    }
    if (action === 'begin') {
      if (!uuid(bindingId) || !identity(input, instagram)) return reject();
      const target = await step('begin', { ...base, bindingId, pageId, instagramId });
      if (!validState(target.state) || !numeric(target.appId) || !uuid(target.attemptId)) return reject();
      const auth = new URL('https://www.facebook.com/' + version + '/dialog/oauth');
      auth.search = new URLSearchParams({ client_id: target.appId, redirect_uri: redirectUri,
        state: target.state, scope: scopes.join(','), response_type: 'code' }).toString();
      return json({ success: true, attemptId: target.attemptId, authorizationUrl: auth.href });
    }
    if (!uuid(attemptId)) return reject();
    const attempt = { ...base, attemptId };
    if (action === 'cancel') {
      const result = await step('cancel', attempt);
      return result?.success === true ? json({ success: true }) : reject();
    }
    // Atomic single claim. Rechecking the same pending login is safe, but a
    // second verifier cannot exchange the same code or overwrite a newer grant.
    const target = await step('claim', attempt);
    if (target?.pending === true) return json({ success: false, pending: true }, 409);
    let saving = false;
    try {
      // Only the server can attest a destination. The admin RPC matches the
      // binding to its approval audit and the current app rotation revisions.
      // Rejoice itself is locked to the rotated source by the claim RPC.
      let businessVerified = false;
      if (!instagram && target.appId === '2339658906483600' && target.pageId !== '887035347819963') {
        const approval = await adminStep('adminStatus', base);
        businessVerified = approval?.state === 'approved' && approval.appLabel === 'Rejoice'
          && approval.appId === target.appId && approval.pageId === target.pageId
          && approval.pageName === target.pageName && revision(approval.revision);
        if (!businessVerified) throw new Error('META_PAGE_MISMATCH');
      }
      const grant = await verify({ ...target, redirectUri, platform, scopes, version, businessVerified });
      if (!identity(grant, instagram) || grant.pageId !== target.pageId || grant.pageName !== target.pageName ||
        grant.instagramId !== target.instagramId || !grant.pageToken || !(Date.parse(grant.expiresAt) > Date.now()) ||
        !Array.isArray(grant.scopes) || grant.scopes.length !== scopes.length ||
        !scopes.every(s => grant.scopes.includes(s))) throw new Error();
      saving = true;
      const saved = await step('commit', { ...attempt, pageId: target.pageId, pageName: target.pageName,
        instagramId: target.instagramId, pageToken: grant.pageToken, expiresAt: grant.expiresAt, scopes });
      if (saved?.success !== true) throw new Error();
      return json({ success: true, pageId: target.pageId, instagramId: target.instagramId });
    } catch (error) {
      // Do not invite another login if the commit may have succeeded. Only a
      // confirmed failure consumes this attempt in the browser.
      const failed = await step('fail', attempt).catch(() => null);
      if (failed?.success !== true) return reject();
      const reason = saving ? 'save_failed' : failureReasons.get(error instanceof Error ? error.message : '') ?? 'unavailable';
      return json({ success: false, terminal: true, reason }, 400);
    }
  } catch { return reject(); }
}
