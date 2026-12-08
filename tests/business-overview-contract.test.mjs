import test from 'node:test';
import { createBusinessOverviewCountsHandler } from '../supabase/functions/business-overview-counts/handler.mjs';
import assert from 'node:assert/strict';
import { businessWindowBounds, buyerIdentity, computeFirstTimeBuyers, computeProfileRegistrations, isPaidOrder, verifiedRegistrationTotals } from '../services/businessOverviewContract.mjs';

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
    { branchName: 'Rekkrd', state: 'partial', value: 12 },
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

function countHandler(overrides = {}) {
  return createBusinessOverviewCountsHandler({
    cors: {},
    authorize: async () => ({ userId: 'user' }),
    findBranch: async () => ({ slug: 'atlurbanfarms' }),
    countSignups: async () => 2,
    countEnrollments: async () => 0,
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
