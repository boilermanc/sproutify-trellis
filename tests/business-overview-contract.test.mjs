import test from 'node:test';
import { createBusinessOverviewCountsHandler } from '../supabase/functions/business-overview-counts/handler.mjs';
import { normalizeRekkrdSignupCount, rekkrdSignupQuery } from '../supabase/functions/business-overview-counts/rekkrd-signups.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as contract from '../services/businessOverviewContract.mjs';
const { businessWindowBounds, buyerIdentity, computeFirstTimeBuyers, computeProfileRegistrations, isPaidOrder, verifiedRegistrationTotals } = contract;

test('requires paid evidence and rejects terminal unpaid states', () => {
  assert.equal(isPaidOrder({ paid_at: '2026-09-19T12:00:00Z', status: 'pending' }), false);
  assert.equal(isPaidOrder({ status: 'completed' }), true);
  assert.equal(isPaidOrder({ status: 'refunded', paid_at: '2026-09-19T12:00:00Z' }), false);
});

test('normalizes buyer identity with email before customer id', () => {
  assert.equal(buyerIdentity({ billing_email: ' Buyer@Example.com ', customer_id: '123' }), 'email:buyer@example.com');
  assert.equal(buyerIdentity({ customer_id: '123' }), 'customer:123');
  assert.equal(buyerIdentity({}), null);
});

test('counts a buyer only when their first paid order lands in the window', () => {
  const now = new Date('2026-09-20T16:00:00Z').getTime();
  const orders = [
    { id: 'old', _spoke_id: 'atl', _source_table: 'legacy_orders', billing_email: 'old@example.com', status: 'completed', created_at: '2026-08-01T12:00:00Z' },
    { id: 'new-repeat', _spoke_id: 'atl', _source_table: 'orders', billing_email: 'old@example.com', status: 'paid', paid_at: '2026-09-19T12:00:00Z' },
    { id: 'new', _spoke_id: 'atl', _source_table: 'orders', guest_email: 'new@example.com', status: 'paid', paid_at: '2026-09-18T12:00:00Z' },
    { id: 'refund', _spoke_id: 'atl', _source_table: 'orders', guest_email: 'refund@example.com', status: 'refunded', paid_at: '2026-09-18T12:00:00Z' },
    { id: 'other', _spoke_id: 'other', guest_email: 'other@example.com', status: 'paid', paid_at: '2026-09-18T12:00:00Z' },
  ];
  assert.equal(computeFirstTimeBuyers(orders, 'atl', '7d', now), 1);
});

test('ATL buyer estimates require usable order history and preserve measured zeros', () => {
  // Exercise the local summary without initializing a live Supabase client.
  const source = readFileSync(new URL('../services/businessOverviewService.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const service = {};
  new Function('exports', 'require', outputText)(service, name =>
    name === './businessOverviewContract.mjs' ? contract : {});
  const buyers = orders => service.buildBusinessOverview({
    branches: [{ id: 'a', name: 'ATL', slug: 'atlurbanfarms', spoke_connection_id: 'atl' }],
    counts: { details: [], asOf: '2026-09-20T16:00:00Z' },
    orderResult: { orders, completeConnectionIds: ['atl'], errors: [] },
    profiles: [], window: '7d',
  }).metrics.find(metric => metric.key === 'buyers');
  const atl = { id: 'order', _spoke_id: 'atl' };
  const paid = { ...atl, customer_id: 'customer', paid_at: '2026-09-18T12:00:00Z' };
  for (const rows of [
    [atl], [{ ...atl, paid_at: paid.paid_at }], [{ ...paid, paid_at: 'invalid', status: 'paid' }],
    [{ ...atl, customer_id: 'customer', created_at: paid.paid_at }],
    [paid, { ...atl, id: 'legacy', _source_table: 'legacy_orders' }],
  ]) {
    const metric = buyers(rows);
    assert.equal(metric.value, null);
    assert.equal(metric.state, 'error');
    assert.equal(metric.details[0].refreshedAt, null);
  }
  assert.equal(buyers([]).value, 0);
  assert.equal(buyers([{ ...atl, status: 'pending' }]).value, 0);
  assert.equal(buyers([{ ...paid, paid_at: '2026-08-01T12:00:00Z' }]).value, 0);
  assert.equal(buyers([paid, { ...atl, _spoke_id: 'other' }]).value, 1);
});

test('uses a half-open New York calendar interval', () => {
  const now = new Date('2026-09-20T16:00:00Z').getTime();
  const bounds = businessWindowBounds('7d', now);
  assert.equal(bounds.end, now);
  assert.equal(new Date(bounds.start).toISOString(), '2026-09-14T04:00:00.000Z');
});

test('respects the fall DST boundary for New York calendar days', () => {
  const now = new Date('2026-11-03T17:00:00Z').getTime();
  const bounds = businessWindowBounds('7d', now);
  assert.equal(new Date(bounds.start).toISOString(), '2026-10-28T04:00:00.000Z');
});

test('counts and deduplicates Sproutify Home profile registrations and newsletter opt-ins', () => {
  const now = new Date('2026-09-14T03:59:59Z').getTime();
  const profiles = [
    { id: '1', email: 'one@example.com', created_at: '2026-09-08T14:00:00Z', subscribed: true, _spoke_id: 'home' },
    { id: '2', email: 'two@example.com', created_at: '2026-09-09T14:00:00Z', subscribed: false, _spoke_id: 'home' },
    { id: 'duplicate', email: ' TWO@example.com ', created_at: '2026-09-09T15:00:00Z', subscribed: false, _spoke_id: 'home' },
    { id: '3', email: 'three@example.com', created_at: '2026-09-09T16:00:00Z', subscribed: false, _spoke_id: 'home' },
    { id: 'other', email: 'other@example.com', created_at: '2026-09-09T16:00:00Z', subscribed: true, _spoke_id: 'other' },
  ];
  assert.deepEqual(computeProfileRegistrations(profiles, 'home', '7d', now), { registrations: 3, newsletterOptIns: 1 });
});

test('headline totals preserve a real zero and exclude provisional or mismatched windows', () => {
  const atl = { branchName: 'ATL Urban Farms', state: 'available', value: 0 };
  const others = [
    { branchName: 'Rolling analytics', state: 'partial', value: 12 },
    { branchName: 'Sproutify Home', state: 'partial', value: 19 },
    { branchName: 'Rejoice', state: 'error', value: null },
  ];
  assert.deepEqual(verifiedRegistrationTotals([atl, ...others]), {
    value: 0, covered: 1, branchName: 'ATL Urban Farms',
  });
  assert.equal(verifiedRegistrationTotals(others).value, null);
});

const branchId = 'eec5d49d-66a4-4ce4-aaec-36b70dbb6093';
const cutoff = '2026-12-08T19:14:30.352Z';
const signupRequest = (window = '7d') => new Request('https://fixture.invalid/counts', {
  method: 'POST', body: JSON.stringify({ branch_id: branchId, window }),
});

function countHandler({
  countSignups = async () => 2,
  countEnrollments = async () => 0,
  countRekkrd = async () => 0,
  countRejoice = async () => 0,
  countOnceUponADrawing = async () => 0,
  countPeraHome = async () => 0,
  countFrontageIQ = async () => 0,
  ...overrides
} = {}) {
  return createBusinessOverviewCountsHandler({
    cors: {},
    authorize: async () => ({ userId: 'user' }),
    findBranch: async () => ({ slug: 'atlurbanfarms' }),
    countBySlug: {
      atlurbanfarms: countSignups,
      'sweetwater-technology': (_, start, end) => countEnrollments(start, end),
      rekkrd: countRekkrd,
      rejoice: countRejoice,
      'once-upon-a-drawing': countOnceUponADrawing,
      'pera-home': countPeraHome,
      frontageiq: countFrontageIQ,
    },
    now: () => Date.parse(cutoff),
    ...overrides,
  });
}

test('the ATL reader receives the authorized branch and selected New York calendar bounds', async () => {
  const calls = [];
  const branch = { slug: 'atlurbanfarms' };
  const handler = countHandler({
    findBranch: async (actor, id) => { assert.equal(actor.userId, 'user'); assert.equal(id, branchId); return branch; },
    countSignups: async (...args) => { calls.push(args); return 1; },
  });
  const response = await handler(signupRequest());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { value: 1, refreshed_at: cutoff });
  assert.deepEqual(calls, [[branch, '2026-12-02T05:00:00.000Z', cutoff]]);
});

test('an empty Sweetwater source returns zero for the 30-day window', async () => {
  const handler = countHandler({
    findBranch: async () => ({ slug: 'sweetwater-technology' }),
    countEnrollments: async (start, end) => {
      assert.equal(start, '2026-11-09T05:00:00.000Z');
      assert.equal(end, cutoff);
      return 0;
    },
  });
  assert.deepEqual(await (await handler(signupRequest('30d'))).json(), { value: 0, refreshed_at: cutoff });
});

test('unauthorized requests, out-of-scope branches, and invalid windows never reach a count reader', async () => {
  const forbidCount = async () => { assert.fail('Unexpected source query'); };
  const denied = countHandler({
    authorize: async () => new Response(null, { status: 401 }),
    findBranch: forbidCount,
    countSignups: forbidCount,
  });
  const outOfScope = countHandler({ findBranch: async () => null, countSignups: forbidCount });
  assert.equal((await denied(signupRequest())).status, 401);
  assert.equal((await outOfScope(signupRequest())).status, 404);
  assert.equal((await outOfScope(signupRequest('90d'))).status, 400);
});

test('a missing or failing provider does not become a zero', async () => {
  const missing = countHandler({ countSignups: async () => null });
  const failed = countHandler({ countSignups: async () => { throw new Error('provider diagnostic'); } });
  for (const handler of [missing, failed]) {
    const response = await handler(signupRequest());
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'The business count could not be refreshed.' });
  }
});

const rekkrdId = 'eec5d49d-66a4-4ce4-aaec-36b70dbb6094';
const sweetwaterId = 'eec5d49d-66a4-4ce4-aaec-36b70dbb6095';
const unassignedId = 'eec5d49d-66a4-4ce4-aaec-36b70dbb6096';
const rejoiceId = 'eec5d49d-66a4-4ce4-aaec-36b70dbb6097';
const onceUponADrawingId = 'eec5d49d-66a4-4ce4-aaec-36b70dbb6098';
const peraHomeId = 'eec5d49d-66a4-4ce4-aaec-36b70dbb6099';
const frontageIQId = 'eec5d49d-66a4-4ce4-aaec-36b70dbb6100';
const homeId = 'eec5d49d-66a4-4ce4-aaec-36b70dbb6101';
const billingRequest = (ids, window = '7d') => new Request('https://fixture.invalid/counts', {
  method: 'POST', body: JSON.stringify({ branch_ids: ids, window, include_billing: true }),
});

test('all eight overview sources fit in one request with independent signup and billing counts', async () => {
  const sources = {
    [branchId]: 'atlurbanfarms', [rekkrdId]: 'rekkrd', [sweetwaterId]: 'sweetwater-technology',
    [rejoiceId]: 'rejoice', [onceUponADrawingId]: 'once-upon-a-drawing', [peraHomeId]: 'pera-home',
    [frontageIQId]: 'frontageiq', [homeId]: 'sproutify-home',
  };
  const homeBilling = { paying: 0, expired: 2, ending: 3 };
  const rekkrdBilling = { paying: 1, expired: 0, ending: 1 };
  const handler = countHandler({
    findBranch: async (_, id) => ({ slug: sources[id] }),
    billingBySlug: { 'sproutify-home': async () => homeBilling, rekkrd: async () => rekkrdBilling },
  });
  const response = await handler(billingRequest(Object.keys(sources)));
  assert.equal(response.status, 200);
  const { counts, billing } = await response.json();
  assert.deepEqual(counts, {
    [branchId]: 2, [rekkrdId]: 0, [sweetwaterId]: 0, [rejoiceId]: 0,
    [onceUponADrawingId]: 0, [peraHomeId]: 0, [frontageIQId]: 0, [homeId]: null,
  });
  assert.deepEqual(billing[homeId], homeBilling);
  assert.deepEqual(billing[rekkrdId], rekkrdBilling);
});

test('billing returns authorized counts only, shares a cutoff, and keeps a seven-date horizon over DST', async () => {
  const asOf = '2026-10-30T17:08:00.000Z';
  const calls = [];
  const handler = countHandler({
    now: () => Date.parse(asOf),
    findBranch: async (_, id) => id === homeId ? { slug: 'sproutify-home' } : id === rekkrdId ? { slug: 'rekkrd' } : null,
    countRekkrd: async () => { throw Error('signup outage'); },
    billingBySlug: {
      'sproutify-home': async (branch, ...bounds) => {
        calls.push([branch.slug, ...bounds]);
        return { paying: null, expired: 0, ending: 3, extra: 'never returned' };
      },
      rekkrd: async (branch, ...bounds) => {
        calls.push([branch.slug, ...bounds]);
        return { paying: 2, expired: -1, ending: '5' };
      },
    },
  });
  for (const [window, start] of [['7d', '2026-10-24T04:00:00.000Z'], ['30d', '2026-10-01T04:00:00.000Z']]) {
    calls.length = 0;
    const result = await (await handler(billingRequest([homeId, rekkrdId, homeId, unassignedId], window))).json();
    assert.deepEqual(result.billing, {
      [homeId]: { paying: null, expired: 0, ending: 3 },
      [rekkrdId]: { paying: 2, expired: null, ending: null },
      [unassignedId]: null,
    });
    assert.equal(result.counts[rekkrdId], null);
    assert.deepEqual(calls, ['sproutify-home', 'rekkrd'].map(slug => [slug, start, asOf, '2026-11-06T05:00:00.000Z']));
  }
});

test('a billing failure leaves the signup count intact and never leaks diagnostics', async () => {
  const handler = countHandler({
    findBranch: async () => ({ slug: 'rekkrd' }),
    billingBySlug: { rekkrd: async () => { throw Error('provider detail'); } },
  });
  assert.deepEqual(await (await handler(billingRequest([rekkrdId]))).json(), {
    counts: { [rekkrdId]: 0 }, billing: { [rekkrdId]: null }, refreshed_at: cutoff,
  });
});
const batchedRequest = (ids, window) => new Request('https://fixture.invalid/counts', {
  method: 'POST', body: JSON.stringify({ branch_ids: ids, window }),
});

test('Signup sources share the New York start and cutoff for both periods across DST', async () => {
  const asOf = '2026-03-10T04:00:30.352Z';
  for (const [window, start] of [
    ['7d', '2026-03-04T05:00:00.000Z'],
    ['30d', '2026-02-09T05:00:00.000Z'],
  ]) {
    const calls = [];
    let timeReads = 0;
    const handler = countHandler({
      findBranch: async (_, id) => ({
        slug: {
          [branchId]: 'atlurbanfarms',
          [rekkrdId]: 'rekkrd',
          [rejoiceId]: 'rejoice',
          [onceUponADrawingId]: 'once-upon-a-drawing',
          [peraHomeId]: 'pera-home',
          [frontageIQId]: 'frontageiq',
        }[id],
      }),
      now: () => Date.parse(asOf) + timeReads++,
      countSignups: async (_, ...bounds) => { calls.push(['ATL', ...bounds]); return 1; },
      countRekkrd: async (_, ...bounds) => { calls.push(['Rekkrd', ...bounds]); return 2; },
      countRejoice: async (_, ...bounds) => { calls.push(['Rejoice', ...bounds]); return 0; },
      countOnceUponADrawing: async (_, ...bounds) => { calls.push(['Once Upon A Drawing', ...bounds]); return 0; },
      countPeraHome: async (_, ...bounds) => { calls.push(['Pera Home', ...bounds]); return 0; },
      countFrontageIQ: async (_, ...bounds) => { calls.push(['FrontageIQ', ...bounds]); return 3; },
    });

    const response = await handler(batchedRequest([branchId, rekkrdId, rekkrdId, rejoiceId, onceUponADrawingId, peraHomeId, frontageIQId], window));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      counts: { [branchId]: 1, [rekkrdId]: 2, [rejoiceId]: 0, [onceUponADrawingId]: 0, [peraHomeId]: 0, [frontageIQId]: 3 },
      refreshed_at: asOf,
    });
    assert.equal(timeReads, 1);
    assert.deepEqual(calls, [
      ['ATL', start, asOf],
      ['Rekkrd', start, asOf],
      ['Rejoice', start, asOf],
      ['Once Upon A Drawing', start, asOf],
      ['Pera Home', start, asOf],
      ['FrontageIQ', start, asOf],
    ]);
  }
});

test('a FrontageIQ outage preserves other signup counts and never reports a false zero', async () => {
  for (const result of [0, null]) {
    const handler = countHandler({
      findBranch: async (_, id) => ({ slug: id === frontageIQId ? 'frontageiq' : 'pera-home' }),
      countPeraHome: async () => 4,
      countFrontageIQ: async () => {
        if (result === null) throw new Error('Spoke unavailable');
        return result;
      },
    });
    const response = await handler(batchedRequest([frontageIQId, peraHomeId], '7d'));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      counts: { [frontageIQId]: result, [peraHomeId]: 4 },
      refreshed_at: cutoff,
    });
  }
});

test('a batch preserves ATL and Sweetwater results if Rekkrd fails or another branch is inaccessible', async () => {
  const lookups = [];
  const sources = {
    [branchId]: 'atlurbanfarms',
    [rekkrdId]: 'rekkrd',
    [sweetwaterId]: 'sweetwater-technology',
  };
  const handler = countHandler({
    findBranch: async (_, id) => {
      lookups.push(id);
      return sources[id] ? { slug: sources[id] } : null;
    },
    countRekkrd: async () => { throw new Error('PostHog unavailable'); },
  });
  const ids = [branchId, rekkrdId, sweetwaterId, unassignedId];
  const response = await handler(batchedRequest(ids, '7d'));
  assert.deepEqual(lookups, ids);
  assert.deepEqual(await response.json(), {
    counts: { [branchId]: 2, [rekkrdId]: null, [sweetwaterId]: 0, [unassignedId]: null },
    refreshed_at: cutoff,
  });
});

test('Rekkrd uses only completed signups, exactly one per non-empty ID, in a half-open UTC range', () => {
  const start = '2026-12-02T05:00:00.000Z';
  const query = rekkrdSignupQuery(start, cutoff);
  assert.match(query, /SELECT uniqExact\(distinct_id\) AS signed_up/);
  assert.deepEqual([...query.matchAll(/event\s*=\s*'([^']+)'/g)].map(match => match[1]), ['signup_completed']);
  assert.match(query, /AND distinct_id != ''/);
  assert.ok(query.includes("timestamp >= toDateTime64('2026-12-02 05:00:00.000', 6, 'UTC')"));
  assert.ok(query.includes("timestamp < toDateTime64('2026-12-08 19:14:30.352', 6, 'UTC')"));
  assert.throws(() => rekkrdSignupQuery(cutoff, start), RangeError);
  assert.throws(() => rekkrdSignupQuery('invalid', cutoff), RangeError);
});

test('the headline sums verified ATL and Rekkrd counts while preserving Rekkrd zero as coverage', () => {
  const atl = { branchName: 'ATL Urban Farms', state: 'available', value: 1 };
  const rekkrd = { branchName: 'Rekkrd', state: 'available', value: 0 };
  const provisional = { branchName: 'Sproutify Home', state: 'partial', value: 19 };
  assert.deepEqual(verifiedRegistrationTotals([atl, rekkrd, provisional]), { value: 1, covered: 2, branchName: undefined });
  assert.equal(verifiedRegistrationTotals([atl, { ...rekkrd, value: 2 }, provisional]).value, 3);
});

test('Rekkrd accepts integer results from PostHog without treating missing or unsafe values as zero', () => {
  assert.equal(normalizeRekkrdSignupCount(3), 3);
  assert.equal(normalizeRekkrdSignupCount('24'), 24);
  assert.equal(normalizeRekkrdSignupCount('0'), 0);
  assert.equal(normalizeRekkrdSignupCount(0), 0);
  for (const invalid of [null, undefined, '', '  ', '0.5', '1e3', '-1', true, -1, '9007199254740992']) {
    assert.equal(normalizeRekkrdSignupCount(invalid), null);
  }
});
