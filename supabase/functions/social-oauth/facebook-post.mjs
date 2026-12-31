import { facebookRoute } from './meta-provider.mjs';

const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const image = /^https:\/\/horvjqqifgrzxesuxtfm\.supabase\.co\/storage\/v1\/object\/public\/avatars\/social\/[a-z0-9-]+-[0-9]{13}-([a-f0-9]{64})\.(png|jpe?g|webp)$/;

// A public Storage URL can change after preview. The browser previews the
// selected file, the review pins its digest, and we send those exact bytes.
export async function verifiedFacebookPhoto(url, get = fetch) {
  const parts = image.exec(url);
  if (!parts) throw new Error('Invalid photo URL');
  const response = await get(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000) });
  const max = 8 * 1024 * 1024;
  const mime = 'image/' + (parts[2] === 'jpg' ? 'jpeg' : parts[2]);
  if (!response.ok || !response.body || response.headers.get('content-type') !== mime ||
      Number(response.headers.get('content-length')) > max) throw new Error('Invalid photo');
  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); throw new Error('Photo too large'); }
    chunks.push(value);
  }
  const photo = new Blob(chunks, { type: mime });
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await photo.arrayBuffer()));
  if (!size || Array.from(digest, n => n.toString(16).padStart(2, '0')).join('') !== parts[1]) {
    throw new Error('Photo changed');
  }
  return photo;
}

// Called ONLY inside the authenticated owner/admin POST route. No webhook,
// scheduled job or OAuth callback can reach a provider write through this path.
export async function handleFacebookPost(input, actor, { dispatch, publishPaused, json, send = fetch, loadPhoto = verifiedFacebookPhoto }) {
  const unavailable = () => json({ success: false, reason: 'review_required' }, 409);
  const unknown = () => json({ success: false, reason: 'check_page' }, 409);
  if (publishPaused) return json({ success: false, reason: 'paused' }, 403);
  const { action, branchId, platform, bindingId, pageId, caption, imageUrl, reviewId } = input;
  const route = facebookRoute(pageId);
  const preparing = action === 'prepareFacebookPost';
  const keys = ['action','branchId','platform','bindingId','pageId','caption','imageUrl',
    ...(preparing ? [] : ['reviewId','confirmed'])];
  // A dedicated login alone does not enable the manual Post Scheduler.
  if (platform !== 'facebook' || route?.requiresApproval !== true || route.manualPost !== true ||
      !['owner','admin'].includes(actor?.role) || !uuid(actor.actorId) || !uuid(actor.sessionId) ||
      !uuid(branchId) || !uuid(bindingId) || Object.keys(input).some(k => !keys.includes(k)) ||
      typeof caption !== 'string' || !caption || caption.length > 5000 || caption.trim() !== caption ||
      // deno-lint-ignore no-control-regex -- Reject ASCII controls except line feeds.
      /[\u0000-\u0009\u000b-\u001f\u007f]/.test(caption) ||
      (imageUrl !== null && (typeof imageUrl !== 'string' || !image.test(imageUrl))) ||
      (!preparing && (action !== 'sendFacebookPost' || input.confirmed !== true || !uuid(reviewId)))) {
    return unavailable();
  }
  const target = { actorId: actor.actorId, sessionId: actor.sessionId, branchId, bindingId,
    platform, pageId, caption, imageUrl };
  const matches = row => row?.appId === route.appId && row.pageId === pageId && row.pageName === route.pageName;
  if (preparing) {
    try {
      const row = await dispatch('prepare', target);
      if (!matches(row) || !uuid(row.reviewId) || row.caption !== caption || row.imageUrl !== imageUrl ||
          typeof row.expiresAt !== 'string' || !(Date.parse(row.expiresAt) > Date.now())) return unavailable();
      return json({ success: true, pageId, pageName: route.pageName, appId: route.appId,
        reviewId: row.reviewId, expiresAt: row.expiresAt, caption, imageUrl });
    } catch { return unavailable(); }
  }

  // One committed claim per exact payload, including when the sender loses the
  // response. Never repeat the provider request to recover a missing receipt.
  const attempt = { ...target, reviewId };
  // Load the pinned public file before consuming the one-time claim. A
  // storage error has no delivery ambiguity. Revalidate access after I/O.
  let photo;
  if (imageUrl) {
    try { photo = await loadPhoto(imageUrl); }
    catch { return unavailable(); }
  }
  let claim;
  try { claim = await dispatch('claim', attempt); }
  catch { return unavailable(); }
  let postId = null;
  try {
    if (matches(claim) && typeof claim.pageToken === 'string' && /^[\x21-\x7e]+$/.test(claim.pageToken)) {
      const body = imageUrl ? new FormData() : new URLSearchParams();
      body.set('message', caption);
      if (imageUrl) body.set('source', photo, 'photo.' + imageUrl.split('.').pop());
      const response = await send('https://graph.facebook.com/v24.0/' + pageId + (imageUrl ? '/photos' : '/feed'), {
        method: 'POST', headers: { Authorization: 'Bearer ' + claim.pageToken },
        body, signal: AbortSignal.timeout(25000), redirect: 'error', cache: 'no-store',
      });
      if (response.ok) {
        const receipt = await response.json();
        const id = imageUrl ? receipt?.post_id : receipt?.id;
        if (!receipt?.error && !receipt?.errors && typeof id === 'string' &&
            /^[1-9]\d{0,29}_[1-9]\d{0,29}$/.test(id) && id.startsWith(pageId + '_')) postId = id;
      }
    }
  } catch { /* Unknown delivery. The private claim stays consumed. */ }
  try {
    const result = await dispatch('record', { ...attempt, postId });
    if (postId && result?.success === true) return json({ success: true, postId, pageId });
  } catch { /* Never report delivery without a durable matching receipt. */ }
  return unknown();
}
