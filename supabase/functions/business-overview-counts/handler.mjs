import { businessWindowBounds } from '../_shared/business-overview-period.mjs';

const branchIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxBranches = 8;

const safeCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

export function createBusinessOverviewCountsHandler({ cors, authorize, findBranch, countBySlug, billingBySlug = {}, now = Date.now }) {
  const respond = (body, status = 200) => Response.json(body, {
    status, headers: { ...cors, 'Cache-Control': 'no-store' },
  });

  async function countBranch(branch, startAt, endAt) {
    try {
      if (!branch || !Object.hasOwn(countBySlug, branch.slug)) {
        return { value: null, status: 404 };
      }
      const value = await countBySlug[branch.slug](branch, startAt, endAt);
      if (safeCount(value) === null) return { value: null, status: 503 };
      return { value, status: 200 };
    } catch {
      return { value: null, status: 503 };
    }
  }

  async function readBilling(branch, startAt, endAt, endingBefore) {
    if (!branch || !Object.hasOwn(billingBySlug, branch.slug)) return null;
    try {
      const data = await billingBySlug[branch.slug](branch, startAt, endAt, endingBefore);
      if (!data) return null;
      // Never forward an arbitrary spoke response to the browser.
      return { paying: safeCount(data.paying), expired: safeCount(data.expired), ending: safeCount(data.ending) };
    } catch {
      return null;
    }
  }

  return async (request) => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return respond({ error: 'POST required' }, 405);

    try {
      const actor = await authorize(request);
      if (actor instanceof Response) return actor;
      const input = await request.json().catch(() => null);
      const batch = input?.branch_ids !== undefined;
      const ids = batch ? input.branch_ids : [input?.branch_id];
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > maxBranches
        || ids.some(id => typeof id !== 'string' || !branchIdPattern.test(id))
        || (batch && input.branch_id !== undefined)
        || !['7d', '30d'].includes(input?.window)) {
        return respond({ error: 'Valid branches and a reporting window are required.' }, 400);
      }

      const { start, end, endingBefore } = businessWindowBounds(input.window, now());
      const startAt = new Date(start).toISOString();
      const endAt = new Date(end).toISOString();

      if (batch) {
        const includeBilling = input.include_billing === true;
        const results = await Promise.all([...new Set(ids)].map(async (id) => {
          try {
            const branch = await findBranch(actor, id);
            const [{ value }, billing] = await Promise.all([
              countBranch(branch, startAt, endAt),
              includeBilling ? readBilling(branch, startAt, endAt, new Date(endingBefore).toISOString()) : null,
            ]);
            return { id, value, billing };
          } catch {
            return { id, value: null, billing: null };
          }
        }));
        return respond({
          counts: Object.fromEntries(results.map(row => [row.id, row.value])),
          ...(includeBilling && { billing: Object.fromEntries(results.map(row => [row.id, row.billing])) }),
          refreshed_at: endAt,
        });
      }

      const { value, status } = await countBranch(await findBranch(actor, ids[0]), startAt, endAt);
      if (status === 404) return respond({ error: 'Business counts are unavailable for this branch.' }, status);
      if (status === 503) return respond({ error: 'The business count could not be refreshed.' }, status);
      return respond({ value, refreshed_at: endAt });
    } catch {
      return respond({ error: 'The business count could not be refreshed.' }, 503);
    }
  };
}
