import { supabase } from '../lib/supabase';
import { SocialPlatform, SocialConnectionStatus, SocialActivity, SignalStatus } from '../types';
import { WEBHOOK_SPECS } from '../constants';

// ─── Result Types ───────────────────────────────────────────────────
interface ServiceResult {
  success: boolean;
  error?: string;
}

// Meta grants are managed only by the server-backed Platform Setup flow.
// These legacy helpers never accept or write access or refresh tokens.
const legacyPlatforms: SocialPlatform[] = ['x', 'linkedin', 'tiktok', 'youtube'];
export const isMetaPlatform = (platform: SocialPlatform) => platform === 'facebook' || platform === 'instagram';
const usePlatformSetup = { success: false, error: 'Use Platform Setup to manage this connection.' };

export async function saveAppCredentials(
  branchId: string,
  platform: SocialPlatform,
  appId: string,
  appSecret: string,
  branchSocialAccountId?: string,
): Promise<ServiceResult> {
  if (!legacyPlatforms.includes(platform)) return usePlatformSetup;
  if (!branchId || !appId?.trim() || !appSecret?.trim()) {
    return { success: false, error: 'Branch, App ID and App Secret are required.' };
  }
  if ((platform === 'youtube') !== Boolean(branchSocialAccountId)) {
    return { success: false, error: 'Choose an exact channel only for YouTube.' };
  }
  const scoped = platform === 'youtube';
  const { data, error } = await supabase.rpc(
    scoped ? 'save_social_account_app_credentials' : 'save_social_app_credentials',
    {
      p_branch_id: branchId, p_platform: platform,
      p_app_id: appId.trim(), p_app_secret: appSecret.trim(),
      ...(scoped && { p_branch_social_account_id: branchSocialAccountId }),
    },
  );
  if (error || data?.success !== true || data.status !== 'pending') {
    return { success: false, error: 'Could not save app credentials. Check access and the account selection.' };
  }
  return { success: true };
}

// Existing non-Meta popup flows only. Closing a popup triggers a fresh status check.
export function openSocialOAuthPopup(
  branchId: string,
  platform: SocialPlatform,
  supabaseUrl: string,
  onDone: () => void,
  branchSocialAccountId?: string,
): void {
  if (!branchId || !legacyPlatforms.includes(platform) || !supabaseUrl) return;
  if (platform === 'youtube' && !branchSocialAccountId) return;
  const oauthState = crypto.randomUUID();
  sessionStorage.setItem('oauth_state', oauthState);
  const functionName = platform === 'youtube' ? 'youtube-oauth' : 'social-oauth';
  const oauthUrl =
    `${supabaseUrl}/functions/v1/${functionName}` +
    `?branch_id=${encodeURIComponent(branchId)}` +
    `&platform=${encodeURIComponent(platform)}` +
    (branchSocialAccountId ? `&account_id=${encodeURIComponent(branchSocialAccountId)}` : '') +
    `&state=${encodeURIComponent(oauthState)}`;
  const popup = window.open(oauthUrl, `connect_${platform}`, 'width=600,height=700');

  const interval = setInterval(() => {
    if (popup?.closed) {
      clearInterval(interval);
      sessionStorage.removeItem('oauth_state');
      onDone();
    }
  }, 1000);
}

// ─── 2. checkConnections ────────────────────────────────────────────
// Calls the deployed SECURITY DEFINER RPC `list_social_connections`, which
// returns a jsonb array of credential rows for the branch. A platform counts
// as connected only when its row's status is 'active'. A branch with no rows
// (e.g. a brand-new branch) returns an empty array → nothing shows connected.
export async function checkConnections(branchId: string): Promise<{
  success: boolean;
  connections: SocialConnectionStatus[];
  error?: string;
}> {
  if (!branchId) {
    return { success: false, connections: [], error: 'Branch ID is required' };
  }

  const { data, error } = await supabase.rpc('list_social_connections', {
    p_branch_id: branchId,
  });

  if (error) {
    return { success: false, connections: [], error: 'Could not load connection statuses.' };
  }

  // RPC returns a jsonb array (or [] when the branch has no credentials).
  const rows: any[] = Array.isArray(data) ? data : [];
  const connections: SocialConnectionStatus[] = rows.map((row: any) => ({
    credential_id: row.id || undefined,
    branch_social_account_id: row.branch_social_account_id || undefined,
    platform: row.platform as SocialPlatform,
    is_connected: row.status === 'active' && (row.token_expires_at == null || Date.parse(row.token_expires_at) > Date.now()),
    platform_user_id: row.platform_user_id || undefined,
    platform_username: row.platform_username || undefined,
    connected_at: row.created_at || undefined,
    has_app_secret: row.has_app_secret === true,
  }));

  return { success: true, connections };
}

// Visibility only. test-social-connection checks staff and branch access again.
export async function canCheckMetaIdentity(): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('is_trellis_admin');
    return !error && data === true;
  } catch {
    return false;
  }
}

// ─── 2b. testConnection ─────────────────────────────────────────────
// Show only fixed guidance. Never render provider diagnostics or credentials.
const facebookCheckHelp = new Map([
  ['login_required', 'Meta rejected the saved Facebook login. Reconnect Rejoice before continuing.'],
  ['access_unconfirmed', 'Meta could not confirm access to manage the Rejoice Page.'],
  ['source_unavailable', 'Trellis could not confirm that the saved Rejoice login is eligible for this check.'],
  ['grant_invalid', 'Meta could not validate the Facebook grant for Rejoice.'],
  ['app_mismatch', 'Meta did not confirm the Rejoice app ID for this login.'],
  ['grant_type', 'Meta did not confirm the expected user or Page grant type.'],
  ['expiry_unknown', 'Meta did not confirm a time limit for this Facebook grant.'],
  ['grant_expired', 'Meta reported expired Facebook access for Rejoice.'],
  ['read_scope', 'The Facebook grant lacks a required Page read permission.'],
  ['page_scope', 'The Facebook permissions do not confirm the exact Rejoice Page.'],
  ['user_mismatch', 'Meta did not match the grant to the same Facebook user.'],
  ['page_missing', 'Meta omitted Rejoice from the Pages available to this login.'],
  ['management_missing', 'Meta listed Rejoice without confirming management rights for this login.'],
  ['identity_mismatch', 'The Facebook identity check did not match the expected Rejoice account.'],
  ['check_unavailable', 'The Rejoice Facebook check is unavailable. Try again later.'],
]);
export async function testConnection(
  branchId: string,
  platform: SocialPlatform,
  branchSocialAccountId?: string,
): Promise<{ ok: boolean; username?: string; error?: string; guidance?: string }> {
  if (!branchId || !platform) {
    return { ok: false, error: 'Branch and platform are required' };
  }
  const { data, error } = await supabase.functions.invoke('test-social-connection', {
    body: { branch_id: branchId, platform, branch_social_account_id: branchSocialAccountId },
  });
  if (error || data?.ok !== true) {
    const guidance = !error && platform === 'facebook' && data?.ok === false
      ? facebookCheckHelp.get(data.reason) : undefined;
    if (guidance) return { ok: false, guidance };
    return { ok: false, error: 'Could not verify this account. Check access in Platform Setup.' };
  }
  return {
    ok: true,
    username: typeof data.username === 'string' ? data.username : undefined,
  };
}

// ─── 3. disconnectPlatform ──────────────────────────────────────────
// Calls SECURITY DEFINER RPC — deletes credential row.
export async function disconnectPlatform(
  branchId: string,
  platform: SocialPlatform,
  branchSocialAccountId?: string,
): Promise<ServiceResult> {
  if (!branchId || !platform) {
    return { success: false, error: 'Branch ID and platform are required' };
  }

  if (!legacyPlatforms.includes(platform)) return usePlatformSetup;
  if ((platform === 'youtube') !== Boolean(branchSocialAccountId)) {
    return { success: false, error: 'Check the exact account in Platform Setup before disconnecting.' };
  }

  const { data, error } = platform === 'youtube'
    ? await supabase.rpc('revoke_social_account_credential', {
        p_branch_id: branchId,
        p_branch_social_account_id: branchSocialAccountId,
      })
    : await supabase.rpc('revoke_social_credential', {
        p_branch_id: branchId,
        p_platform: platform,
      });

  if (error || data?.success !== true) {
    return { success: false, error: 'Failed to revoke credential.' };
  }
  return { success: true };
}

// ─── 4. publishToSocial ────────────────────────────────────────────
// Publishes an Instagram image, Reel, or carousel (media + caption) for a branch via the
// n8n webhook. n8n looks up the branch's credential, creates a media container,
// then publishes — so this call is SLOW and synchronous; we await the result.
//
// Payload contract (matches the deployed trellis-social-publish webhook):
//   { branch_id, caption, image_url, media_type, media_urls, scheduled_for }
// - branch_id MUST be the branch UUID, never a domain slug.
// - image_url remains the primary-media compatibility field; media_type/media_urls
//   support the Reel and carousel paths in the publisher workflow.
// - scheduled_for is null for immediate publish.
export interface PublishOutcome {
  ok: boolean;
  postId?: string;
  error?: string;
}

export interface SocialMediaPayload {
  media_type: 'image' | 'video' | 'carousel';
  media_urls: string[];
}

export async function publishToSocial(
  branchId: string,
  caption: string,
  imageUrl: string,
  scheduledFor: string | null = null,
  webhookUrl?: string,
  media?: SocialMediaPayload
): Promise<PublishOutcome> {
  if (!branchId) return { ok: false, error: 'Branch ID is required' };
  if (!caption) return { ok: false, error: 'Caption is required' };
  if (!imageUrl) return { ok: false, error: 'Media is required to publish to Instagram' };

  const url = webhookUrl || WEBHOOK_SPECS.social_publish;
  if (!url) {
    return { ok: false, error: 'Social publish webhook URL not configured' };
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branch_id: branchId,
        caption,
        image_url: imageUrl,
        // The live webhook continues to receive image_url for a standard post.
        // Updated publisher workflows can use these fields for Reels and carousels.
        media_type: media?.media_type || 'image',
        media_urls: media?.media_urls || [imageUrl],
        scheduled_for: scheduledFor,
      }),
    });

    if (!response.ok) {
      return { ok: false, error: `Webhook returned ${response.status}` };
    }

    const data = await response.json();

    if (data?.success === true) {
      return { ok: true, postId: data.post_id };
    }
    return { ok: false, error: data?.error || 'Publish failed' };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Failed to publish' };
  }
}

// ─── 4b. publishToFacebook ─────────────────────────────────────────
// Publishes a Facebook post (caption + optional image) for a branch via the
// Facebook n8n webhook. Same slow/synchronous response handling as Instagram,
// but the image is OPTIONAL — Facebook allows text-only posts.
//
// Payload contract (matches the deployed trellis-facebook-publish webhook):
//   { branch_id, caption, image_url, scheduled_for }
// - branch_id MUST be the branch UUID.
// - image_url is null when the draft has no image (text-only post).
export async function publishToFacebook(
  branchId: string,
  caption: string,
  imageUrl: string | null = null,
  scheduledFor: string | null = null,
  webhookUrl?: string
): Promise<PublishOutcome> {
  if (!branchId) return { ok: false, error: 'Branch ID is required' };
  if (!caption) return { ok: false, error: 'Caption is required' };

  const url = webhookUrl || WEBHOOK_SPECS.facebook_publish;
  if (!url) {
    return { ok: false, error: 'Facebook publish webhook URL not configured' };
  }

  return postToPublishWebhook(url, {
    branch_id: branchId,
    caption,
    image_url: imageUrl,      // optional — null = text-only Facebook post
    scheduled_for: scheduledFor,
  });
}

// ─── 4c. publishToTikTok ────────────────────────────────────────────
// Publishes a TikTok video, single photo, or photo carousel (caption + media)
// for a branch via the TikTok n8n webhook. Unlike Instagram/Facebook, TikTok
// has NO text-only post — media is always required. Publishing on TikTok's
// side is asynchronous (the workflow polls a publish_id until terminal), so
// this call can take up to ~2 minutes; the caller must show an in-progress
// state rather than assuming a fast round trip.
//
// Until the app clears TikTok's audit, every post is forced to SELF_ONLY
// (private) visibility on TikTok's side — that is an external constraint
// this function cannot change; callers must surface it in the UI.
//
// Payload contract (matches the deployed trellis-tiktok-publish webhook):
//   { branch_id, caption, media_type, media_urls, scheduled_for }
// - branch_id MUST be the branch UUID.
// - media_urls is never empty — TikTok requires at least one media item.
export async function publishToTikTok(
  branchId: string,
  caption: string,
  mediaUrls: string[],
  mediaType: 'video' | 'image' | 'carousel',
  scheduledFor: string | null = null,
  webhookUrl?: string
): Promise<PublishOutcome> {
  if (!branchId) return { ok: false, error: 'Branch ID is required' };
  if (!caption) return { ok: false, error: 'Caption is required' };
  if (!mediaUrls || mediaUrls.length === 0) {
    return { ok: false, error: 'Media is required to publish to TikTok — there is no text-only TikTok post' };
  }
  if (mediaType === 'video' && mediaUrls.length !== 1) {
    return { ok: false, error: 'A TikTok video post needs exactly one video URL' };
  }
  if (mediaType === 'carousel' && (mediaUrls.length < 2 || mediaUrls.length > 35)) {
    return { ok: false, error: 'A TikTok photo carousel needs between 2 and 35 images' };
  }

  const url = webhookUrl || WEBHOOK_SPECS.tiktok_publish;
  if (!url) {
    return { ok: false, error: 'TikTok publish webhook URL not configured' };
  }

  return postToPublishWebhook(url, {
    branch_id: branchId,
    caption,
    media_type: mediaType,
    media_urls: mediaUrls,
    scheduled_for: scheduledFor,
  });
}

// Shared POST + response parsing for the publish webhooks. Awaits the slow,
// synchronous webhook and maps the result to a PublishOutcome.
async function postToPublishWebhook(
  url: string,
  body: Record<string, unknown>
): Promise<PublishOutcome> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!response.ok) return { ok: false, error: `Webhook returned ${response.status}` };

    const data = await response.json();
    if (data?.success === true) return { ok: true, postId: data.post_id };
    return { ok: false, error: data?.error || 'Publish failed' };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Failed to publish' };
  }
}

// ─── social_signals table gate ──────────────────────────────────────
// Checked once per page load via a HEAD probe in fetchSocialSignals().
// If the table doesn't exist, all social_signals functions no-op.
let _tableCheckDone = false;
let _tableExists = false;

// ─── 5. ingestSocialSignal ──────────────────────────────────────────
// Called by n8n webhook (or directly for testing). Writes to social_signals.
export async function ingestSocialSignal(
  signal: Omit<SocialActivity, 'id' | 'profile_matched' | 'status'>
): Promise<string | null> {
  if (_tableCheckDone && !_tableExists) return null;
  const { data, error } = await supabase
    .from('social_signals')
    .insert({
      platform: signal.platform,
      username: signal.username,
      content: signal.content,
      intent_type: signal.intent_type,
      confidence: signal.confidence,
      branch_id: signal.branch_id,
      profile_id: signal.matched_profile_id,
      source_post_id: signal.source_post_id,
      source_post_url: signal.source_post_url,
      status: 'new',
    })
    .select('id')
    .single();

  if (error) { return null; }
  return data.id;
}

// ─── 6. fetchSocialSignals ──────────────────────────────────────────
// Fetches signals for the Queue tab.
// NOTE: social_signals table must be created in Supabase before enabling.
// See SQL_SCHEMA in constants.ts for the CREATE TABLE statement.
interface SignalFilters {
  status?: SignalStatus | SignalStatus[];
  platform?: SocialPlatform;
  branch_id?: string;
  limit?: number;
}

export async function fetchSocialSignals(filters?: SignalFilters): Promise<SocialActivity[]> {
  if (!_tableCheckDone) {
    _tableCheckDone = true;
    const { error } = await supabase
      .from('social_signals')
      .select('id', { count: 'exact', head: true })
      .limit(0);
    _tableExists = !error;
  }
  if (!_tableExists) return [];

  let query = supabase
    .from('social_signals')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(filters?.limit || 50);

  if (filters?.status) {
    const statuses = Array.isArray(filters.status) ? filters.status : [filters.status];
    query = query.in('status', statuses);
  }
  if (filters?.platform) query = query.eq('platform', filters.platform);
  if (filters?.branch_id) query = query.eq('branch_id', filters.branch_id);

  const { data, error } = await query;
  if (error) { return []; }

  return (data || []).map((row: any) => ({
    id: row.id,
    platform: row.platform,
    username: row.username,
    content: row.content,
    intent_type: row.intent_type,
    confidence: row.confidence,
    branch_id: row.branch_id,
    matched_profile_id: row.profile_id,
    profile_matched: !!row.profile_id,
    source_post_id: row.source_post_id,
    source_post_url: row.source_post_url,
    status: row.status,
    created_at: row.created_at,
    actioned_at: row.actioned_at,
  }));
}

// ─── 7. updateSignalStatus ──────────────────────────────────────────
// Used by Queue actions (dismiss, mark reviewed, etc.).
export async function updateSignalStatus(
  signalId: string,
  status: SignalStatus
): Promise<boolean> {
  if (_tableCheckDone && !_tableExists) return false;
  const { error } = await supabase
    .from('social_signals')
    .update({
      status,
      actioned_at: status === 'actioned' || status === 'dismissed' ? new Date().toISOString() : null,
    })
    .eq('id', signalId);

  return !error;
}

// ─── 8. linkProfileToSocial ────────────────────────────────────────
// Links a social handle to an Identity Hub profile via metadata update.
export async function linkProfileToSocial(
  profileId: string,
  platform: SocialPlatform,
  username: string
): Promise<boolean> {
  const { data: profile, error: fetchError } = await supabase
    .from('profiles')
    .select('metadata')
    .eq('id', profileId)
    .single();

  if (fetchError || !profile) return false;

  const currentMetadata = (profile as any).metadata || {};
  const socialHandles = currentMetadata.social_handles || {};
  socialHandles[platform] = username;

  const { error } = await supabase
    .from('profiles')
    .update({ metadata: { ...currentMetadata, social_handles: socialHandles } })
    .eq('id', profileId);

  return !error;
}
