import { z } from 'zod';

export type MetaTarget = { branchId: string; platform: 'facebook' | 'instagram' };
type Attempt = MetaTarget & { attemptId: string };
type Identity = { pageId: string; instagramId: string | null };
export interface MetaClient {
  options(target: MetaTarget): Promise<MetaOptions>;
  begin(target: MetaTarget & Identity & { bindingId: string }): Promise<{ attemptId: string }>;
  finish(target: Attempt): Promise<Identity>;
  cancel(target: Attempt): Promise<void>;
}

// Public identity pins only. The server independently verifies the branch,
// administrator approval, and provider grant for this exact Page.
export const trellisPages = [
  {
    slug: 'frontageiq', pageName: 'Frontage IQ', pageId: '1616428924879090',
    appId: '1914313466690825', appLabel: 'Trellis', singlePage: false,
  },
  {
    slug: '247-morning-brief', pageName: '24/7 Morning Brief', pageId: '1518246971375845',
    appId: '3724311734401210', appLabel: 'Trellis Morning Brief', singlePage: true,
  },
  {
    slug: 'sweetwater-technology', pageName: 'Sweetwater Technology', pageId: '1451431684722407',
    appId: '1172297758736016', appLabel: 'Trellis Sweetwater Technology', singlePage: true,
  },
  {
    slug: 'pera', pageName: 'Pera', pageId: '1508039525731255',
    appId: '1489421586671603', appLabel: 'Trellis Pera', singlePage: true,
  },
] as const;
export const rejoicePageId = '887035347819963';
const rejoiceAppId = '2339658906483600';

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

function checkScopes(scopes: string[], platform: MetaTarget['platform']) {
  const allowed = ['pages_show_list', 'pages_read_engagement'];
  if (platform === 'instagram') allowed.push('instagram_basic');
  if (scopes.length !== allowed.length || !allowed.every(scope => scopes.includes(scope))) {
    throw new Error('Unexpected Meta permissions.');
  }
}

export function validateMetaOptions(input: unknown, platform: MetaTarget['platform']): MetaOptions {
  const result = options.parse(input);
  checkScopes(result.scopes, platform);
  if (new Set(result.bindings.map(row => row.id)).size !== result.bindings.length
    || (platform === 'facebook' && result.bindings.some(row => row.instagramId !== null))) {
    throw new Error('Ambiguous Meta binding.');
  }
  return result;
}

export function validateTrellisOptions(input: unknown, platform: MetaTarget['platform'], slug: string): MetaOptions {
  const result = validateMetaOptions(input, platform);
  const page = trellisPages.find(row => row.slug === slug);
  const [binding] = result.bindings;
  // Instagram can show linkage guidance only. It has no approved login yet.
  if (!page || result.bindings.length > 1 || (binding && (platform !== 'facebook' ||
    binding.appLabel !== page.appLabel || binding.pageId !== page.pageId || binding.pageName !== page.pageName))) {
    throw new Error('Unexpected Trellis identity.');
  }
  return result;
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

export function validateMetaAuthorization(url: string, target: MetaTarget & Identity, callbackUrl: string): string {
  const authorization = new URL(url);
  const params = authorization.searchParams;
  const appId = target.pageId === rejoicePageId ? rejoiceAppId
    : trellisPages.find(row => row.pageId === target.pageId)?.appId;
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
  checkScopes(params.get('scope')!.split(/[, ]/), target.platform);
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

  static fromFailure(input: unknown) {
    const parsed = terminalFailure.safeParse(input);
    const issue = parsed.success && pageIssues.get(parsed.data.reason);
    if (issue) return new MetaTerminalError(
      'Page identity verified once. ' + issue + ' No new connection was saved. Keep existing permissions unchanged.');
    const guidance = parsed.success && retryGuidance.get(parsed.data.reason);
    return guidance ? new MetaTerminalError(guidance) : null;
  }
}

// Only the live adapter imports the Hub or opens a provider window. The local
// preview injects an in-memory client and never initializes the Supabase SDK.
async function request(action: keyof MetaClient, selection: MetaTarget) {
  const { supabase } = await import('../lib/supabase');
  const { data, error } = await supabase.functions.invoke('social-oauth', {
    body: { ...selection, action },
  });
  if (error || data?.success !== true) {
    const response = error?.context;
    const failure = response instanceof Response ? await response.json().catch(() => null) : data;
    if (action === 'finish') {
      if (response instanceof Response && response.status === 409 && waiting.safeParse(failure).success) {
        throw new MetaPendingError();
      }
      if (response instanceof Response && !response.ok) {
        const terminal = MetaTerminalError.fromFailure(failure);
        if (terminal) throw terminal;
      }
    }
    throw new Error('Meta request did not complete.');
  }
  const { success, ...result } = data;
  return result;
}

export const metaConnectionService: MetaClient = {
  async options(target) {
    return validateMetaOptions(await request('options', target), target.platform);
  },
  async begin(target) {
    // Open synchronously from the user gesture. Detach the opener before any
    // navigation, and never infer success from this window closing.
    const popup = window.open('about:blank', '_blank', 'popup,width=620,height=740');
    if (!popup) throw new Error('Could not open the Meta login window.');
    popup.opener = null;
    let attemptId: string | undefined;
    try {
      const result = z.strictObject({ attemptId: z.uuid(), authorizationUrl: z.string() })
        .parse(await request('begin', target));
      attemptId = result.attemptId;
      const callback = new URL('/functions/v1/social-oauth/callback', import.meta.env.VITE_SUPABASE_URL);
      const url = validateMetaAuthorization(result.authorizationUrl, target, callback.href);
      if (popup.closed) throw new Error('The login window was closed.');
      popup.location.replace(url);
      return { attemptId };
    } catch (error) {
      popup.close();
      if (attemptId) {
        const { branchId, platform } = target;
        await metaConnectionService.cancel({ branchId, platform, attemptId }).catch(() => {});
      }
      throw error;
    }
  },
  async finish(target) {
    const { pageId, instagramId } = identity.parse(await request('finish', target));
    return { pageId, instagramId };
  },
  async cancel(target) {
    await request('cancel', target);
  },
};
