import { Branch, BranchContext, EnrichedProfile, PostHogAnalyticsResult, PostHogConnection, SpokeConnection } from '../types';
import { supabase } from '../lib/supabase';
import { NormalizedOrder } from '../spokeConnector';
import { fetchPosthogAnalytics, fetchPosthogConnections } from './posthogService';
import { computeFirstTimeBuyers, computeProfileRegistrations, formatBusinessRange, verifiedRegistrationTotals } from './businessOverviewContract.mjs';
import { TimeWindow } from '../components/dashboard/types';

export type BusinessMetricState = 'available' | 'partial' | 'unconnected' | 'not_applicable' | 'error';

export interface BusinessMetricBranchDetail {
  branchId: string;
  branchName: string;
  branchSlug: string;
  value: number | null;
  state: BusinessMetricState;
  source: string;
  reason: string;
  refreshedAt: string | null;
}

export interface BusinessMetric {
  key: 'registrations' | 'enrollments' | 'paying' | 'expired' | 'ending';
  label: string;
  value: number | null;
  state: BusinessMetricState;
  covered: number;
  eligible: number;
  sourceLabel: string;
  sourceBranchName?: string;
  explanation: string;
  details: BusinessMetricBranchDetail[];
}

export interface BusinessOverviewResult {
  rangeLabel: string;
  refreshedAt: string;
  metrics: BusinessMetric[];
  errors: string[];
}

const metric = (input: Omit<BusinessMetric, 'key'> & { key: BusinessMetric['key'] }): BusinessMetric => input;

const productAnalyticsCache = new Map<string, { expiresAt: number; promise: Promise<{ connections: PostHogConnection[]; results: PostHogAnalyticsResult[]; failures: number }> }>();

function loadProductAnalytics(scoped: Branch[], window: TimeWindow) {
  const key = `${window}:${scoped.map(branch => branch.id).sort().join('|')}`;
  const cached = productAnalyticsCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;
  const promise = fetchPosthogConnections().then(async connections => {
    const active = connections.filter(connection => connection.status === 'active' && scoped.some(branch => branch.id === connection.branch_id));
    const settled = await Promise.allSettled(active.map(connection => fetchPosthogAnalytics(connection.id, window === '30d' ? 30 : 7)));
    return {
      connections: active,
      results: settled.filter((item): item is PromiseFulfilledResult<PostHogAnalyticsResult> => item.status === 'fulfilled').map(item => item.value),
      failures: settled.filter(item => item.status === 'rejected').length,
    };
  });
  productAnalyticsCache.set(key, { expiresAt: Date.now() + 5 * 60_000, promise });
  promise.catch(() => productAnalyticsCache.delete(key));
  return promise;
}

function scopedBranches(branches: Branch[], context?: BranchContext): Branch[] {
  if (!context || context.isAllSelected) return branches;
  const selected = new Set(context.activeBranchSlugs);
  return branches.filter(branch => selected.has(branch.slug));
}

const aggregateSources = {
  rekkrd: {
    source: 'Rekkrd · PostHog signup_completed',
    reason: 'Counts one completed signup per account ID during the selected New York calendar dates.',
  },
  atlurbanfarms: {
    source: 'ATL Urban Farms · Supabase Auth',
    reason: 'Counts accounts created in the selected period that confirmed their email by the reporting cutoff.',
  },
  'sweetwater-technology': {
    source: 'Sweetwater Technology · Client portal',
    reason: 'Counts newly provisioned client accounts. A client can be enrolled before their first sign-in.',
  },
};

async function readAggregateCounts(
  branches: Branch[], window: TimeWindow,
): Promise<{ details: BusinessMetricBranchDetail[]; asOf?: string }> {
  if (branches.length === 0) return { details: [] };

  const { data, error } = await supabase.functions.invoke('business-overview-counts', {
    body: { branch_ids: branches.map(branch => branch.id), window },
  }).catch(() => ({ data: null, error: true }));
  const asOf = !error && typeof data?.refreshed_at === 'string' && Number.isFinite(Date.parse(data.refreshed_at))
    ? data.refreshed_at : undefined;
  const details = branches.map((branch): BusinessMetricBranchDetail => {
    const source = aggregateSources[branch.slug as keyof typeof aggregateSources];
    const detail = { branchId: branch.id, branchName: branch.name, branchSlug: branch.slug, source: source.source };
    const value = data?.counts?.[branch.id];
    if (!asOf || !Number.isSafeInteger(value) || value < 0) {
      return { ...detail, value: null, state: 'error', reason: 'This source could not be refreshed. Try again from Overview.', refreshedAt: null };
    }
    return { ...detail, value, state: 'available', reason: source.reason, refreshedAt: asOf };
  });
  return { details, asOf };
}

export async function fetchBusinessOverview(input: {
  branches: Branch[];
  branchContext?: BranchContext;
  spokeConnections: SpokeConnection[];
  orders: NormalizedOrder[];
  profiles: EnrichedProfile[];
  window: TimeWindow;
}): Promise<BusinessOverviewResult> {
  const scoped = scopedBranches(input.branches, input.branchContext);
  const errors: string[] = [];
  const connectionByBranch = new Map(scoped.filter(b => b.spoke_connection_id).map(b => [b.id, b.spoke_connection_id as string]));
  const aggregateCounts = readAggregateCounts(scoped.filter(branch => Object.hasOwn(aggregateSources, branch.slug)), input.window);
  const productBranches = scoped.filter(branch => branch.slug === 'rejoice');
  let posthogResults: PostHogAnalyticsResult[] = [];

  try {
    const analytics = productBranches.length ? await loadProductAnalytics(productBranches, input.window) : null;
    posthogResults = analytics?.results ?? [];
    const failures = analytics?.failures ?? 0;
    if (failures) errors.push(`${failures} product analytics source${failures === 1 ? '' : 's'} could not be refreshed.`);
  } catch {
    errors.push('Product analytics connections could not be loaded.');
  }

  const { details: counts, asOf } = await aggregateCounts;
  const reportTime = asOf ? new Date(asOf) : new Date();
  const enrollments = counts.find(detail => detail.branchSlug === 'sweetwater-technology');
  const signupCounts = new Map(counts.filter(detail => detail !== enrollments).map(detail => [detail.branchId, detail]));
  const posthogByBranch = new Map(posthogResults.map(result => [result.branch_id, result]));
  const registrationDetails: BusinessMetricBranchDetail[] = scoped.map(branch => {
    const result = posthogByBranch.get(branch.id);
    const connectionId = connectionByBranch.get(branch.id);
    const signupCount = signupCounts.get(branch.id);
    if (signupCount) return signupCount;
    if (branch.slug === 'sweetwater-technology') return {
      branchId: branch.id, branchName: branch.name, branchSlug: branch.slug,
      value: null, state: 'not_applicable', source: 'Client portal enrollments',
      reason: 'Staff-provisioned client accounts appear on the Client portal enrollments card.',
      refreshedAt: null,
    };
    if (branch.slug === 'rejoice' && result) return {
      branchId: branch.id, branchName: branch.name, branchSlug: branch.slug,
      value: null, state: 'partial', source: 'PostHog',
      reason: 'The current Rejoice signal combines signup and app-install events, so it is not promoted as registrations.', refreshedAt: result.fetched_at,
    };
    if (branch.slug === 'sproutify-home' && connectionId) {
      const sourceProfiles = input.profiles.filter(profile => profile._spoke_id === connectionId);
      const windowed = computeProfileRegistrations(sourceProfiles, connectionId, input.window, reportTime.getTime());
      const activeSubscribers = sourceProfiles.filter(profile => profile.subscribed === true).length;
      return {
        branchId: branch.id, branchName: branch.name, branchSlug: branch.slug,
        value: windowed.registrations, state: 'partial', source: 'Sproutify Home · trellis_home_customers.created_at',
        reason: `${windowed.newsletterOptIns} of ${windowed.registrations} new signup${windowed.registrations === 1 ? '' : 's'} opted into the newsletter. Current audience: ${sourceProfiles.length} profiles and ${activeSubscribers} active subscribers. Customer creation is used as the registration signal until the auth contract is signed off.`,
        refreshedAt: reportTime.toISOString(),
      };
    }
    return {
      branchId: branch.id, branchName: branch.name, branchSlug: branch.slug,
      value: null, state: 'unconnected', source: 'Registration source not verified',
      reason: 'A profile or customer creation timestamp is not automatically an account registration.', refreshedAt: null,
    };
  });
  const registrations = verifiedRegistrationTotals(registrationDetails);
  const registrationEligible = registrationDetails.filter(detail => detail.state !== 'not_applicable').length;
  const registrationState = registrations.covered > 0
    ? registrations.covered === registrationEligible ? 'available' : 'partial'
    : registrationDetails.some(detail => detail.state === 'error') ? 'error'
      : registrationDetails.some(detail => detail.state === 'partial') ? 'partial'
        : 'unconnected';

  const buyerDetails: BusinessMetricBranchDetail[] = scoped.map(branch => {
    const connectionId = connectionByBranch.get(branch.id);
    if (branch.slug === 'atlurbanfarms' && connectionId) return {
      branchId: branch.id, branchName: branch.name, branchSlug: branch.slug,
      value: computeFirstTimeBuyers(input.orders, connectionId, input.window, reportTime.getTime()), state: 'partial', source: 'ATL orders + legacy_orders',
      reason: 'Provisional first-time buyers from paid timestamps or paid/completed fulfillment states. Legacy deduplication and refunds still require source-owner sign-off.',
      refreshedAt: reportTime.toISOString(),
    };
    return {
      branchId: branch.id, branchName: branch.name, branchSlug: branch.slug,
      value: null, state: ['once-upon-a-drawing', 'still-janes-daughter', 'sweetwater-urban-farms'].includes(branch.slug) ? 'not_applicable' : 'unconnected',
      source: 'Payment source not verified', reason: 'No confirmed first-payment contract is available for this branch.', refreshedAt: null,
    };
  });
  const buyerValues = buyerDetails.filter(detail => detail.value !== null);

  const trialDetails = scoped.map((branch): BusinessMetricBranchDetail => ({
    branchId: branch.id,
    branchName: branch.name,
    branchSlug: branch.slug,
    value: null,
    state: ['atlurbanfarms', 'once-upon-a-drawing', 'still-janes-daughter', 'sweetwater-urban-farms'].includes(branch.slug) ? 'not_applicable' : 'unconnected',
    source: 'Trial lifecycle not connected',
    reason: 'Trellis does not yet receive authoritative trial state, grace, extension, cancellation, and conversion fields.',
    refreshedAt: null,
  }));

  const latestRefresh = [...registrationDetails, ...buyerDetails, enrollments]
    .map(detail => detail?.refreshedAt).filter((value): value is string => !!value).sort().at(-1) || new Date().toISOString();

  return {
    rangeLabel: formatBusinessRange(input.window, reportTime),
    refreshedAt: latestRefresh,
    errors,
    metrics: [
      metric({
        key: 'registrations', label: scoped.length === 1 && signupCounts.has(scoped[0].id) ? 'Completed signups' : 'New registrations',
        value: registrations.value, state: registrationState,
        covered: registrations.covered, eligible: registrationEligible,
        sourceLabel: 'Verified account registrations', sourceBranchName: registrations.branchName,
        explanation: 'The total counts verified account registrations within the selected New York calendar dates.',
        details: registrationDetails,
      }),
      ...(enrollments ? [metric({
        key: 'enrollments', label: 'Client portal enrollments',
        value: enrollments.value, state: enrollments.state,
        covered: Number(enrollments.state === 'available'), eligible: 1,
        sourceLabel: enrollments.source, sourceBranchName: enrollments.branchName,
        explanation: 'New Sweetwater Technology client accounts provisioned during the selected dates.',
        details: [enrollments],
      })] : []),
      metric({
        key: 'paying', label: scoped.length === 1 && scoped[0]?.slug === 'atlurbanfarms' ? 'First-time buyers' : 'New paying / first-time buyers',
        value: buyerValues.length ? buyerValues.reduce((sum, detail) => sum + (detail.value || 0), 0) : null,
        state: buyerValues.length ? 'partial' : 'unconnected', covered: buyerValues.length, eligible: scoped.length,
        sourceLabel: 'Provisional paid-order evidence',
        explanation: 'Available ATL values remain provisional until legacy-order, refund, and payment-state rules are signed off.', details: buyerDetails,
      }),
      metric({
        key: 'expired', label: 'Trials expired', value: null, state: 'unconnected', covered: 0, eligible: scoped.length,
        sourceLabel: 'Authoritative billing lifecycle required',
        explanation: 'Trellis will not infer expiry from a period-end timestamp alone.', details: trialDetails,
      }),
      metric({
        key: 'ending', label: 'Trials ending soon', value: null, state: 'unconnected', covered: 0, eligible: scoped.length,
        sourceLabel: 'Next 7 calendar days',
        explanation: 'Requires current trial eligibility plus scheduled end, grace, extension, and paid-conversion state.', details: trialDetails,
      }),
    ],
  };
}
