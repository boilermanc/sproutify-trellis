import { BRANDS, CHANNELS, type Account, type Brand, type Channel } from './types.ts';

// These IDs are the entire simulation allowlist. Public names below never select
// a route, even when two products use the same owner or provider connection.
export const accounts: Account[] = BRANDS.flatMap(brand => CHANNELS.map(channel => Object.freeze({
  brand, channel, id: `fixture:${brand}:${channel}`,
  connected: true, expiresAt: '2099-01-01T00:00:00Z', requiresApproval: false,
})));
Object.freeze(accounts);

function timestamp(value: string) {
  // The worker and Post Scheduler both emit ISO timestamps in UTC. Reject
  // missing zones and dates Date.parse would silently roll into another month.
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value.slice(0, 19)) ? ms : NaN;
}

export function accountIssues(
  brand: Brand, channel: Channel, id: string, available: Account[], now: string, approved: boolean,
): string[] {
  const pinned = accounts.some(row => row.brand === brand && row.channel === channel && row.id === id);
  const matches = available.filter(row => row.id === id);
  if (!pinned || matches.length > 1) return ['Account identity is unknown, ambiguous or mismatched.'];
  const account = matches[0];
  if (!account || account.connected !== true) return ['Account is not connected.'];
  if (account.brand !== brand || account.channel !== channel) return ['Account brand or channel mismatch.'];
  if (!(timestamp(account.expiresAt) > timestamp(now))) return ['Account credentials expired or expiry unverified.'];
  if (typeof account.requiresApproval !== 'boolean') return ['Account approval policy unavailable.'];
  if (account.requiresApproval && approved !== true) return ['Account requires approval before dispatch.'];
  return [];
}

// Public profile evidence + the supplied Dec 25 Hub snapshot. Neither proves
// current permissions. Keep this display-only inventory separate from accounts.
const meta = 'Facebook · Instagram';
const connected = 'Active in snapshot · verify account IDs and publish permissions';
const pending = 'Needs connection · verify ownership';
export const inventory = [
  {
    name: 'ATL Urban Farms', channels: meta, status: connected,
    identity: 'Facebook /atlurbanfarms · Instagram @atlurbanfarms',
    evidence: 'ATL order confirmation template · 2026-03-28',
  },
  {
    name: 'Rekkrd', channels: meta, status: connected,
    identity: 'Facebook profile 61590210250901 · Instagram @rekkrdapp',
    evidence: 'docs/email-templates/rekkrd-founder-letter.html',
  },
  {
    name: 'Rejoice', channels: meta, status: connected,
    identity: 'Both profiles unverified',
    evidence: 'Dec 25 Hub snapshot · account names unavailable',
  },
  {
    name: 'FrontageIQ', channels: meta, status: pending,
    identity: 'Managed Page “Frontage IQ” · Facebook /FrontageIQ · Instagram linkage unknown',
    evidence: 'Managed Pages list and landman/search.mjs · confirm numeric ID',
  },
  {
    name: '24/7 Morning Brief', channels: meta, status: pending,
    identity: 'Managed Page “24/7 Morning Brief” · Instagram linkage unknown · check edition, source and date',
    evidence: 'morning_brief/docs/facebook-pilot.md · editorial review only',
  },
  {
    name: 'Sweetwater Technology', channels: meta, status: pending,
    identity: 'Managed Page “Sweetwater Technology” · Instagram linkage unknown · exclude Sweetwater Urban Farms',
    evidence: 'Managed Pages list · no branch credentials',
  },
  {
    name: 'Pera / HelloPera', channels: meta, status: 'Needs separate branch and account verification',
    identity: 'Managed Page “Pera” · hardware and storytelling · Instagram linkage unknown',
    evidence: 'hellopera.com · lantern/scripts/pera-launch/README.md · separate from Pera Home',
  },
  {
    name: 'Pera Home', channels: meta, status: pending,
    identity: 'Household planner · both profiles unverified',
    evidence: 'docs/brand-profiles/pera-home.md',
  },
  {
    name: 'The Clint Crowe Project', channels: 'YouTube', status: 'Verify owner and channel ID · separate approval required',
    identity: '@TheClintCroweProject · founder updates, demos, farm tech and AI lessons only',
    evidence: 'Observed channel URL · no product media routing',
  },
  {
    name: 'Rekkrd', channels: 'YouTube', status: 'Outside pilot · pin each channel ID separately',
    identity: '@RekkrdListeningRoom · @RekkrdAfterDark',
    evidence: '20260812172928_add_branch_social_accounts.sql',
  },
  {
    name: 'Sproutify Home & Farm', channels: 'TikTok', status: 'Review-assisted only · Direct Post disabled',
    identity: 'Home @sproutifytheapp · Farm shares the grant, keep attribution separate',
    evidence: 'docs/TIKTOK_METRICS.md',
  },
  {
    name: 'Shared tracking', channels: 'X', status: 'Read only · publishing disabled',
    identity: '@boilermanc', evidence: 'Dec 25 Hub snapshot',
  },
];
