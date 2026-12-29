import { Branch, EnrichedProfile } from '../types';
import { supabase } from '../lib/supabase';
import type { FetchAllSpokesOrdersResult } from '../spokeConnector';
import { buyerIdentity, computeFirstTimeBuyers, computeProfileRegistrations, formatBusinessRange, isPaidOrder, verifiedRegistrationTotals } from './businessOverviewContract.mjs';
import { TimeWindow } from '../components/dashboard/types';

export type BusinessMetricState = 'available' | 'partial' | 'unconnected' | 'not_applicable' | 'error' | 'loading';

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
  key: 'registrations' | 'enrollments' | 'buyers' | 'paying' | 'expired' | 'ending';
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

const aggregateSources = {
  frontageiq: {
    source: 'FrontageIQ · Supabase Auth',
    reason: 'Counts permanent accounts by their first email confirmation during the selected New York calendar dates. Admins are excluded.',
  },
  'pera-home': {
    source: 'Pera Home · Supabase Auth',
    reason: 'Counts app accounts by first email confirmation during the selected New York calendar dates.',
  },
  'once-upon-a-drawing': {
    source: 'Once Upon A Drawing · Supabase Auth',
    reason: 'Counts permanent accounts confirmed during the selected New York calendar dates.',
  },
  rejoice: {
    source: 'Rejoice · Supabase Auth',
    reason: 'Counts confirmed accounts and guest upgrades by the date they became permanent accounts.',
  },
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

type BillingKey = 'paying' | 'expired' | 'ending';
type BillingCounts = Record<BillingKey, number | null>;
const billingSlugs = new Set(['sproutify-home', 'rekkrd']);

export interface BusinessCounts {
  details: BusinessMetricBranchDetail[];
  billing?: Record<string, BillingCounts | null>;
  asOf?: string;
}

export async function readBusinessCounts(scoped: Branch[], window: TimeWindow): Promise<BusinessCounts> {
  const branches = scoped.filter(branch => (Object.hasOwn(aggregateSources, branch.slug)
    && (branch.slug !== 'pera-home' || branch.spoke_connection_id))
    || (billingSlugs.has(branch.slug) && branch.spoke_connection_id));
  if (branches.length === 0) return { details: [] };

  const { data, error } = await supabase.functions.invoke('business-overview-counts', {
    body: { branch_ids: branches.map(branch => branch.id), window, include_billing: true },
    timeout: 20000,
  }).catch(() => ({ data: null, error: true }));
  const asOf = !error && typeof data?.refreshed_at === 'string' && Number.isFinite(Date.parse(data.refreshed_at))
    ? data.refreshed_at : undefined;
  const details = branches.filter(branch => Object.hasOwn(aggregateSources, branch.slug)).map((branch): BusinessMetricBranchDetail => {
    const source = aggregateSources[branch.slug as keyof typeof aggregateSources];
    const detail = { branchId: branch.id, branchName: branch.name, branchSlug: branch.slug, source: source.source };
    const value = data?.counts?.[branch.id];
    if (!asOf || !Number.isSafeInteger(value) || value < 0) {
      return { ...detail, value: null, state: 'error', reason: 'This source could not be refreshed. Try again from Overview.', refreshedAt: null };
    }
    return { ...detail, value, state: 'available', reason: source.reason, refreshedAt: asOf };
  });
  return { details, asOf, billing: asOf ? data.billing : undefined };
}

const billingLabels = { paying: 'New paying customers', expired: 'Trials expired', ending: 'Trials ending soon' };
const billingExplanations = {
  paying: 'Each app counts an account once, on its first recorded payment. Only accounts tracked from signup qualify. Renewals are excluded and refunds are not deducted.',
  expired: 'Unconverted trials whose access expired during the selected dates. The count uses each app’s grace period and current account status.',
  ending: 'Active, unpaid trials scheduled to lose access later today or in the next six days, New York time. This window stays the same when you select 30 days.',
};

function billingMetric(key: BillingKey, branches: Branch[], counts: BusinessCounts): BusinessMetric {
  const details = branches.map((branch): BusinessMetricBranchDetail => {
    const base = { branchId: branch.id, branchName: branch.name, branchSlug: branch.slug, value: null, refreshedAt: null };
    const home = branch.slug === 'sproutify-home';
    if (!billingSlugs.has(branch.slug)) {
      const excluded = ['atlurbanfarms', 'frontageiq', 'once-upon-a-drawing', 'still-janes-daughter', 'sweetwater-urban-farms'].includes(branch.slug);
      return { ...base, state: excluded ? 'not_applicable' : 'unconnected',
        source: excluded ? 'Excluded from coverage' : 'No billing source',
        reason: excluded ? 'This metric does not apply to this branch.' : 'Trellis has no verified billing data for this branch.' };
    }
    const source = key === 'paying'
      ? home ? 'Verified payment receipts' : 'First payment recorded since signup'
      : home ? 'Home trial status and grace period' : 'Rekkrd signup trials';
    if (!branch.spoke_connection_id) return { ...base, source, state: 'unconnected', reason: 'This branch needs an active billing connection.' };
    const row = counts.billing?.[branch.id];
    const value = row?.[key];
    if (!counts.asOf || typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      return { ...base, source, state: 'error', reason: row && home && key === 'paying'
        ? 'Home could not confirm current payment tracking for this period.'
        : 'The app did not return a valid billing count. Check its reporting connection and refresh.' };
    }
    const reason = key === 'paying'
      ? home ? 'First paid Stripe or RevenueCat receipt for accounts created since Home tracking began on October 20, 2026.'
        : 'First positive production payment for customer accounts tracked from signup. Older accounts without payment history are excluded.'
      : home ? 'Access includes the extra day after the latest trial end date. Expirations count only after Home confirms expired status.'
        : 'The signup trial ends at its scheduled cutoff, even if the customer has not signed in again. Active gifts and paid access are excluded.';
    return { ...base, source, state: 'available', value, reason, refreshedAt: counts.asOf };
  });
  const eligible = details.filter(detail => detail.state !== 'not_applicable').length;
  const totals = verifiedRegistrationTotals(details);
  const state = !eligible ? 'not_applicable' : totals.covered === eligible ? 'available' : totals.covered ? 'partial'
    : details.some(detail => detail.state === 'error') ? 'error' : 'unconnected';
  return { key, label: billingLabels[key], value: totals.value, state, covered: totals.covered, eligible,
    sourceLabel: 'App billing', sourceBranchName: totals.branchName, explanation: billingExplanations[key],
    details: details.sort((a, b) => Number(billingSlugs.has(b.branchSlug)) - Number(billingSlugs.has(a.branchSlug))) };
}

// Local orders and profiles arrive independently. Neither changes the signup query.
export function buildBusinessOverview(input: {
  branches: Branch[];
  counts: BusinessCounts;
  orderResult: FetchAllSpokesOrdersResult | null;
  profiles: EnrichedProfile[] | null;
  window: TimeWindow;
}): BusinessOverviewResult {
  const { branches: scoped, counts: { details: counts, asOf }, orderResult } = input;
  const reportTime = asOf ? new Date(asOf) : new Date();
  const enrollments = counts.find(detail => detail.branchSlug === 'sweetwater-technology');
  const signupCounts = new Map(counts.filter(detail => detail !== enrollments).map(detail => [detail.branchId, detail]));
  const registrationDetails: BusinessMetricBranchDetail[] = scoped.map(branch => {
    const connectionId = branch.spoke_connection_id;
    const signupCount = signupCounts.get(branch.id);
    if (signupCount) return signupCount;
    if (branch.slug === 'pera-home') return {
      branchId: branch.id, branchName: branch.name, branchSlug: branch.slug,
      value: null, state: 'unconnected', source: aggregateSources[branch.slug].source,
      reason: `The ${branch.name} signup source is awaiting its Supabase connection.`,
      refreshedAt: null,
    };
    if (branch.slug === 'sweetwater-technology') return {
      branchId: branch.id, branchName: branch.name, branchSlug: branch.slug,
      value: null, state: 'not_applicable', source: 'Client portal enrollments',
      reason: 'Staff-provisioned client accounts appear on the Client portal enrollments card.',
      refreshedAt: null,
    };
    if (branch.slug === 'sproutify-home' && connectionId) {
      const sourceProfiles = input.profiles?.filter(profile => profile._spoke_id === connectionId);
      if (!sourceProfiles?.length) return {
        branchId: branch.id, branchName: branch.name, branchSlug: branch.slug,
        value: null, state: sourceProfiles ? 'partial' : 'loading', source: 'Sproutify Home · Customer records',
        reason: sourceProfiles ? 'No customer records were returned. Account registrations remain unverified.' : 'Loading customer records…',
        refreshedAt: null,
      };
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
  const registrationState = !registrationEligible ? 'not_applicable' : registrations.covered > 0
    ? registrations.covered === registrationEligible ? 'available' : 'partial'
    : registrationDetails.some(detail => detail.state === 'error') ? 'error'
      : registrationDetails.some(detail => detail.state === 'partial') ? 'partial'
        : registrationDetails.some(detail => detail.state === 'loading') ? 'loading' : 'unconnected';

  // Keep the ATL estimate separate from first payments backed by a ledger.
  const buyerDetails = scoped.filter(branch => branch.slug === 'atlurbanfarms').map((branch): BusinessMetricBranchDetail => {
    const connectionId = branch.spoke_connection_id;
    const detail = { branchId: branch.id, branchName: branch.name, branchSlug: branch.slug, source: 'ATL orders + legacy_orders' };
    if (!connectionId) return { ...detail, value: null, state: 'unconnected', reason: 'Order history is not connected.', refreshedAt: null };
    if (!orderResult) return { ...detail, value: null, state: 'loading', reason: 'Loading orders…', refreshedAt: null };
    if (!orderResult.completeConnectionIds.includes(connectionId)) return {
      ...detail, value: null, state: 'error', reason: 'Could not load the full order history. Refresh to retry.', refreshedAt: null,
    };
    // A successful table read can still lack the fields needed to identify a first purchase.
    const unusable = orderResult.orders.some(order => {
      if (order._spoke_id !== connectionId) return false;
      if (!isPaidOrder(order)) return !String(order.status ?? '').trim();
      return !buyerIdentity(order) || !Number.isFinite(Date.parse(order.paid_at || order.created_at || ''));
    });
    if (unusable) return {
      ...detail, value: null, state: 'error', reason: 'Some ATL orders lack a payment status, buyer identity or valid purchase date. Check the order mappings.', refreshedAt: null,
    };
    return {
      ...detail, value: computeFirstTimeBuyers(orderResult.orders, connectionId, input.window, reportTime.getTime()), state: 'partial',
      reason: 'First-time buyers are estimated from paid orders. Refunds and duplicate legacy orders may affect this count.',
      refreshedAt: reportTime.toISOString(),
    };
  });
  const buyer = buyerDetails[0];


  return {
    rangeLabel: formatBusinessRange(input.window, reportTime),
    refreshedAt: reportTime.toISOString(),
    errors: [],
    metrics: [
      metric({
        key: 'registrations', label: scoped.length === 1 && signupCounts.has(scoped[0].id) ? 'Completed signups' : 'New registrations',
        value: registrations.value, state: registrationState,
        covered: registrations.covered, eligible: registrationEligible,
        sourceLabel: 'Verified account registrations', sourceBranchName: registrations.branchName,
        explanation: 'Only verified account registrations count toward the total. A branch can be connected without tracking completed signups.',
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
      ...(scoped.length === 1 && buyer ? [] : [billingMetric('paying', scoped, input.counts)]),
      ...(buyer ? [metric({
        key: 'buyers', label: 'First-time buyers', value: buyer.value,
        state: buyer.state, covered: 0, eligible: 1, sourceBranchName: buyer.branchName,
        sourceLabel: 'Provisional paid-order evidence',
        explanation: 'This ATL Urban Farms estimate is separate from app payments.', details: buyerDetails,
      })] : []),
      billingMetric('expired', scoped, input.counts),
      billingMetric('ending', scoped, input.counts),
    ],
  };
}
