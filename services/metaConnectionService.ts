import { z } from 'zod';

export type MetaTarget = { branchId: string; platform: 'facebook' | 'instagram' };
type Attempt = MetaTarget & { attemptId: string };
type Identity = { pageId: string; instagramId: string | null };
type Login = MetaTarget & Identity & { bindingId: string };
type Purpose = 'identity' | 'publishing';
export interface MetaClient {
  options(target: MetaTarget): Promise<MetaOptions>;
  begin(target: Login): Promise<{ attemptId: string }>;
  finish(target: Attempt): Promise<Identity>;
  cancel(target: Attempt): Promise<void>;
}

// Public identity pins only. The server independently verifies the branch,
// administrator approval, and provider grant for this exact Page.
export const trellisPages = [
  {
    slug: 'frontageiq', pageName: 'Frontage IQ', pageId: '1616428924879090',
    appId: '1914313466690825', appLabel: 'Trellis', singlePage: false, manualPost: true,
  },
  {
    slug: '247-morning-brief', pageName: '24/7 Morning Brief', pageId: '1518246971375845',
    appId: '3724311734401210', appLabel: 'Trellis Morning Brief', singlePage: true, manualPost: true,
  },
  {
    slug: 'sweetwater-technology', pageName: 'Sweetwater Technology', pageId: '1451431684722407',
    appId: '1172297758736016', appLabel: 'Trellis Sweetwater Technology', singlePage: true, manualPost: true,
  },
  {
    slug: 'pera', pageName: 'Pera', pageId: '1508039525731255',
    appId: '1489421586671603', appLabel: 'Trellis Pera', singlePage: true, manualPost: true,
  },
  {
    slug: 'rejoice', pageName: 'Rejoice, the app', pageId: '887035347819963',
    appId: '981570941560809', appLabel: 'Trellis Rejoice', singlePage: true, manualPost: false,
  },
] as const;

export const rejoiceInstagramId = '17841478187689724';

// Rejoice already has a separate Instagram connection. Its Facebook setup
// must never offer an Instagram login or replace that account.
export function trellisSetupPage(slug: string, platform: MetaTarget['platform']) {
  if (slug === 'rejoice' && platform !== 'facebook') return undefined;
  return trellisPages.find(page => page.slug === slug);
}

const numericId = z.string().regex(/^[1-9]\d{0,29}$/);
const label = z.string().min(1).max(120).refine(value => value === value.trim());
const identity = z.strictObject({ pageId: numericId, instagramId: numericId.nullable() });
const options = z.strictObject({
  scopes: z.array(z.string()),
  bindings: z.array(identity.extend({
    id: z.string().min(1).max(128), appLabel: label, pageName: label,
    connected: z.boolean(), expiresAt: z.iso.datetime({ offset: true }).nullable(),
  })),
});
export type MetaOptions = z.infer<typeof options>;
export type MetaBinding = MetaOptions['bindings'][number];

function checkScopes(scopes: string[], platform: MetaTarget['platform'], purpose: Purpose) {
  const allowed = ['pages_show_list', 'pages_read_engagement'];
  if (purpose === 'publishing') {
    if (platform !== 'facebook') throw new Error('Only Facebook Pages support publishing access.');
    allowed.push('pages_manage_posts');
  }
  if (platform === 'instagram') allowed.push('instagram_basic');
  if (scopes.length !== allowed.length || !allowed.every(scope => scopes.includes(scope))) {
    throw new Error('Unexpected Meta permissions.');
  }
}

export function validateMetaOptions(input: unknown, platform: MetaTarget['platform']): MetaOptions {
  return parseOptions(input, platform, 'identity');
}

function parseOptions(input: unknown, platform: MetaTarget['platform'], purpose: Purpose): MetaOptions {
  const result = options.parse(input);
  checkScopes(result.scopes, platform, purpose);
  if (new Set(result.bindings.map(row => row.id)).size !== result.bindings.length
    || (platform === 'facebook' && result.bindings.some(row => row.instagramId !== null))) {
    throw new Error('Ambiguous Meta binding.');
  }
  return result;
}

export function validateTrellisOptions(input: unknown, platform: MetaTarget['platform'], slug: string): MetaOptions {
  return parseTrellisOptions(input, platform, slug, 'identity');
}

function parseTrellisOptions(input: unknown, platform: MetaTarget['platform'], slug: string, purpose: Purpose): MetaOptions {
  const result = parseOptions(input, platform, purpose);
  const page = trellisSetupPage(slug, platform);
  const [binding] = result.bindings;
  if (!page || result.bindings.length > 1) throw new Error('Unexpected Trellis identity.');
  if (!binding) return result;
  // Instagram can show linkage guidance only. It has no approved login yet.
  if (platform !== 'facebook' || !matchesPage(page, binding) ||
    (purpose === 'publishing' && !z.uuid().safeParse(binding.id).success)) {
    throw new Error('Unexpected Trellis identity.');
  }
  return result;
}

function matchesPage(page: typeof trellisPages[number], binding: MetaBinding) {
  return binding.appLabel === page.appLabel && binding.pageId === page.pageId &&
    binding.pageName === page.pageName && binding.instagramId === null;
}

export function activeIdentity(binding: MetaBinding) {
  return binding.connected && !!binding.expiresAt && Date.parse(binding.expiresAt) > Date.now();
}

// Verify against the exact previously approved row, including after a reconnect.
// An older active grant by itself never proves the new attempt succeeded.
export function confirmMetaIdentity(approved: MetaBinding, result: Identity, fresh: MetaOptions) {
  const current = fresh.bindings.find(row => row.id === approved.id);
  return !!current && activeIdentity(current)
    && result.pageId === approved.pageId && result.instagramId === approved.instagramId
    && current.pageId === approved.pageId && current.instagramId === approved.instagramId
    && current.appLabel === approved.appLabel && current.pageName === approved.pageName;
}

export function validateMetaAuthorization(url: string, target: MetaTarget & Identity, callbackUrl: string, purpose: Purpose = 'identity'): string {
  const authorization = new URL(url);
  const params = authorization.searchParams;
  const appId = trellisPages.find(row => row.pageId === target.pageId)?.appId;
  const expected = ['client_id', 'redirect_uri', 'scope', 'state', 'response_type'];
  const state = params.get('state');
  if (authorization.origin !== 'https://www.facebook.com' || authorization.username || authorization.password
    || authorization.pathname !== '/v24.0/dialog/oauth' || authorization.hash
    || params.size !== expected.length || expected.some(key => !params.get(key))
    || target.platform !== 'facebook' || target.instagramId !== null || !appId || params.get('client_id') !== appId
    || !state?.startsWith('meta.') || !z.uuid().safeParse(state.slice(5)).success
    || params.get('response_type') !== 'code' || params.get('redirect_uri') !== callbackUrl) {
    throw new Error('Invalid Meta authorization destination.');
  }
  checkScopes(params.get('scope')!.split(/[, ]/), target.platform, purpose);
  return authorization.href;
}

export class MetaPendingError extends Error {}

// The server owns the five-minute, single-use attempt. Only an explicit
// pending response permits another automatic check of this same attempt.
export function watchMetaVerification(
  deadline: number,
  check: (automatic: boolean) => Promise<boolean>,
  onTimeout: () => void,
) {
  let stopped = false;
  let checking = false;
  let timer: number;
  const stop = () => {
    stopped = true;
    window.clearTimeout(timer);
    window.removeEventListener('focus', onFocus);
  };
  const schedule = () => {
    timer = window.setTimeout(verify, Math.min(5000, Math.max(0, deadline - Date.now())));
  };
  async function verify(automatic = true) {
    if (stopped || checking) return;
    window.clearTimeout(timer);
    if (Date.now() >= deadline) {
      stop();
      onTimeout();
      return;
    }
    checking = true;
    const pending = await check(automatic).catch(() => false);
    checking = false;
    if (!stopped && pending) schedule();
    else stop();
  }
  const onFocus = () => { void verify(); };
  window.addEventListener('focus', onFocus);
  schedule();
  return { stop, verifyNow: () => verify(false) };
}

// Only a confirmed, consumed login can be discarded locally. Never display
// provider text or infer a final outcome from a transport error alone.
const terminalFailure = z.strictObject({
  success: z.literal(false), terminal: z.literal(true), reason: z.string(),
});
const waiting = z.strictObject({ success: z.literal(false), pending: z.literal(true) });
const pageIssues = new Map([
  ['read_missing_list', 'The Page credential lacks the Page list permission.'],
  ['read_extra_permissions', 'The Page credential includes additional permissions.'],
  ['read_other_targets', 'The Page credential lists other accounts.'],
  ['read_missing_list_extra_permissions', 'The Page credential lacks the Page list permission and includes additional permissions.'],
  ['read_missing_list_other_targets', 'The Page credential lacks the Page list permission and lists other accounts.'],
  ['read_extra_permissions_other_targets', 'The Page credential includes additional permissions and lists other accounts.'],
  ['read_missing_list_extra_permissions_other_targets', 'The Page credential lacks the Page list permission, includes additional permissions and lists other accounts.'],
]);
const retryGuidance = new Map([
  ['page_missing', 'Meta did not return the approved Page. Check your Facebook account and select that Page when you sign in again.'],
  ['management_missing', 'Meta could not confirm management rights. Verify full access to this Page in Meta Business Suite before signing in again.'],
  ['scope_mismatch', 'The permissions did not match the read-only request. Review the requested permissions before signing in again. Stop if Meta asks for additional access.'],
  ['identity_mismatch', 'The account did not match the approved identity. Check the app and Page ID before signing in again.'],
  ['provider_rejected', 'Trellis could not complete the check with Meta. Check the selected account before signing in again.'],
  ['save_failed', 'Trellis could not save this connection. Check its status before starting another login.'],
  ['grant_invalid', 'Trellis could not validate this grant. Start a new login with the approved account.'],
  ['exchange_invalid', 'Trellis could not complete or validate the login exchange. No new access was saved.'],
  ['user_expiry', 'Trellis could not confirm a valid expiry for the Facebook user login. No new access was saved.'],
  ['page_expiry', 'Trellis could not confirm a valid expiry for the Page credential. No new access was saved.'],
  ['read_verified_not_saved', 'Page identity verified once. Trellis discarded the grant because it could not confirm read-only access limited to this Page. No new connection was saved. Keep existing permissions unchanged.'],
  ['unavailable', 'Verification was unavailable. Start a new login later.'],
]);

export class MetaTerminalError extends Error {
  readonly guidance: string;

  private constructor(guidance: string) {
    super('Meta login ended.');
    this.guidance = guidance;
  }

  static fromFailure(input: unknown, purpose: Purpose = 'identity') {
    const parsed = terminalFailure.safeParse(input);
    if (purpose === 'publishing' && parsed.success) {
      const reason = parsed.data.reason;
      if (reason.startsWith('read_')) return null;
      if (reason === 'management_missing') return new MetaTerminalError(
        'Meta could not confirm permission to create posts. Check your access to this Page in Meta Business Suite.');
      if (reason === 'scope_mismatch') return new MetaTerminalError(
        'Meta did not confirm the exact publishing permissions for this Page. Stop if another Page or extra permissions are selected.');
    }
    const issue = parsed.success && pageIssues.get(parsed.data.reason);
    if (issue) return new MetaTerminalError(
      'Page identity verified once. ' + issue + ' No new connection was saved. Keep existing permissions unchanged.');
    const guidance = parsed.success && retryGuidance.get(parsed.data.reason);
    return guidance ? new MetaTerminalError(guidance) : null;
  }
}

// Only the live adapter imports the Hub or opens a provider window. The local
// preview injects an in-memory client and never initializes the Supabase SDK.
type MetaAction = keyof MetaClient | 'publishOptions' | 'publishBegin' | 'publishFinish' | 'publishCancel' | 'publishDisable';
async function request(action: MetaAction, selection: MetaTarget) {
  const { supabase } = await import('../lib/supabase');
  const { data, error } = await supabase.functions.invoke('social-oauth', {
    body: { ...selection, action },
  });
  if (error || data?.success !== true) {
    const response = error?.context;
    const failure = response instanceof Response ? await response.json().catch(() => null) : data;
    if (action === 'finish' || action === 'publishFinish') {
      if (response instanceof Response && response.status === 409 && waiting.safeParse(failure).success) {
        throw new MetaPendingError();
      }
      if (response instanceof Response && !response.ok) {
        const terminal = MetaTerminalError.fromFailure(failure, action === 'publishFinish' ? 'publishing' : 'identity');
        if (terminal) throw terminal;
      }
    }
    throw new Error('Meta request did not complete.');
  }
  const { success, ...result } = data;
  return result;
}

async function startLogin(target: Login, purpose: Purpose) {
  const publishing = purpose === 'publishing';
  // Open synchronously from the user gesture. Detach the opener before any
  // navigation, and never infer success from this window closing.
  const popup = window.open('about:blank', '_blank', 'popup,width=620,height=740');
  if (!popup) throw new Error('Could not open the Meta login window.');
  popup.opener = null;
  let attemptId: string | undefined;
  try {
    const selection = publishing ? { ...target, confirmed: true } : target;
    const result = z.strictObject({ attemptId: z.uuid(), authorizationUrl: z.string() })
      .parse(await request(publishing ? 'publishBegin' : 'begin', selection));
    attemptId = result.attemptId;
    const callback = new URL('/functions/v1/social-oauth/callback', import.meta.env.VITE_SUPABASE_URL);
    const url = validateMetaAuthorization(result.authorizationUrl, target, callback.href, purpose);
    if (popup.closed) throw new Error('The login window was closed.');
    popup.location.replace(url);
    return { attemptId };
  } catch (error) {
    popup.close();
    if (attemptId) {
      const { branchId, platform } = target;
      const attempt = { branchId, platform, attemptId };
      await request(publishing ? 'publishCancel' : 'cancel', attempt).catch(() => {});
    }
    throw error;
  }
}

export const metaConnectionService: MetaClient = {
  async options(target) {
    return validateMetaOptions(await request('options', target), target.platform);
  },
  begin: target => startLogin(target, 'identity'),
  async finish(target) {
    const { pageId, instagramId } = identity.parse(await request('finish', target));
    return { pageId, instagramId };
  },
  async cancel(target) {
    await request('cancel', target);
  },
};

// Publishing is a separate permission on an existing Facebook identity.
// No credential, post text or publishing operation goes through this client.
export async function fetchFacebookPublishingOptions(branchId: string, slug: string): Promise<MetaOptions> {
  if (!trellisPages.some(page => page.slug === slug)) throw new Error('Unavailable Facebook Page.');
  const target = { branchId: z.uuid().parse(branchId), platform: 'facebook' as const };
  return parseTrellisOptions(await request('publishOptions', target), 'facebook', slug, 'publishing');
}

export function facebookPublishingAccess(branchId: string, slug: string, approved: MetaBinding) {
  const target = { branchId, platform: 'facebook' as const };
  const { id: bindingId, pageId } = approved;
  function requirePage() {
    const page = trellisPages.find(row => row.slug === slug);
    if (!page || !matchesPage(page, approved) || !z.uuid().safeParse(branchId).success || !z.uuid().safeParse(bindingId).success) {
      throw new Error('Unexpected publishing identity.');
    }
  }
  return {
    async options() {
      requirePage();
      const current = await fetchFacebookPublishingOptions(branchId, slug);
      if (current.bindings[0]?.id !== bindingId) throw new Error('Publishing identity changed.');
      return current;
    },
    async begin(confirmed: true) {
      requirePage();
      if (confirmed !== true || !activeIdentity(approved)) throw new Error('Review the active Facebook identity first.');
      return startLogin({ ...target, bindingId, pageId, instagramId: null }, 'publishing');
    },
    async finish(attemptId: string) {
      requirePage();
      const attempt = { ...target, attemptId: z.uuid().parse(attemptId) };
      const result = identity.parse(await request('publishFinish', attempt));
      if (result.pageId !== pageId || result.instagramId !== null) throw new Error('Unexpected publishing identity.');
      return { pageId: result.pageId, instagramId: result.instagramId };
    },
    async cancel(attemptId: string) {
      requirePage();
      const attempt = { ...target, attemptId: z.uuid().parse(attemptId) };
      await request('publishCancel', attempt);
    },
    async disable(confirmed: true) {
      requirePage();
      if (confirmed !== true) throw new Error('Confirm the Page before disabling access.');
      const selection = { ...target, bindingId, pageId, confirmed };
      z.strictObject({}).parse(await request('publishDisable', selection));
    },
  };
}
