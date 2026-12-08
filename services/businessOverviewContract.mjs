import { businessWindowBounds } from '../supabase/functions/_shared/business-overview-period.mjs';
export { businessWindowBounds, BUSINESS_TIME_ZONE, formatBusinessRange } from '../supabase/functions/_shared/business-overview-period.mjs';

const paidStatuses = new Set(['paid', 'processing', 'completed', 'fulfilled', 'shipped', 'delivered', 'succeeded']);
const rejectedStatuses = new Set(['cancelled', 'canceled', 'refunded', 'failed', 'void', 'voided', 'pending']);

function timestamp(value) {
  if (!value) return null;
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
}

export function isPaidOrder(order) {
  const status = String(order?.status || '').trim().toLowerCase();
  if (rejectedStatuses.has(status)) return false;
  return timestamp(order?.paid_at) !== null || paidStatuses.has(status);
}

export function buyerIdentity(order) {
  const email = String(order?.billing_email || order?.guest_email || '').trim().toLowerCase();
  if (email) return `email:${email}`;
  const customerId = String(order?.customer_id || '').trim();
  return customerId ? `customer:${customerId}` : null;
}

export function computeFirstTimeBuyers(orders, connectionId, window, now = Date.now()) {
  const { start, end } = businessWindowBounds(window, now);
  const firstPurchase = new Map();
  const seenOrders = new Set();

  for (const order of orders || []) {
    if (order?._spoke_id !== connectionId || !isPaidOrder(order)) continue;
    const identity = buyerIdentity(order);
    const occurredAt = timestamp(order.paid_at || order.created_at);
    if (!identity || occurredAt === null) continue;

    const orderKey = `${order._source_table || 'orders'}:${order.id || order.order_number || `${identity}:${occurredAt}`}`;
    if (seenOrders.has(orderKey)) continue;
    seenOrders.add(orderKey);

    const previous = firstPurchase.get(identity);
    if (previous === undefined || occurredAt < previous) firstPurchase.set(identity, occurredAt);
  }

  return [...firstPurchase.values()].filter(occurredAt => occurredAt >= start && occurredAt < end).length;
}

export function computeProfileRegistrations(profiles, connectionId, window, now = Date.now()) {
  const { start, end } = businessWindowBounds(window, now);
  const seen = new Set();
  let registrations = 0;
  let newsletterOptIns = 0;

  for (const profile of profiles || []) {
    if (profile?._spoke_id !== connectionId) continue;
    const occurredAt = timestamp(profile.created_at);
    if (occurredAt === null || occurredAt < start || occurredAt >= end) continue;
    const email = String(profile.email || '').trim().toLowerCase();
    const identity = email ? `email:${email}` : profile.id ? `id:${profile.id}` : null;
    if (!identity || seen.has(identity)) continue;
    seen.add(identity);
    registrations++;
    if (profile.subscribed === true) newsletterOptIns++;
  }

  return { registrations, newsletterOptIns };
}

export function verifiedRegistrationTotals(details) {
  const counted = details.filter(detail => detail.state === 'available' && detail.value !== null);
  return {
    value: counted.length ? counted.reduce((sum, detail) => sum + detail.value, 0) : null,
    covered: counted.length,
    branchName: counted.length === 1 ? counted[0].branchName : undefined,
  };
}
