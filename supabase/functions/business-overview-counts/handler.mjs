import { businessWindowBounds } from '../_shared/business-overview-period.mjs';

const branchIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function createBusinessOverviewCountsHandler({ cors, authorize, findBranch, countSignups, countEnrollments, now = Date.now }) {
  const respond = (body, status = 200) => Response.json(body, {
    status, headers: { ...cors, 'Cache-Control': 'no-store' },
  });

  return async (request) => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return respond({ error: 'POST required' }, 405);

    try {
      const actor = await authorize(request);
      if (actor instanceof Response) return actor;
      const input = await request.json().catch(() => null);
      if (typeof input?.branch_id !== 'string' || !branchIdPattern.test(input.branch_id)
        || !['7d', '30d'].includes(input.window)) {
        return respond({ error: 'A valid branch and reporting window are required.' }, 400);
      }

      const branch = await findBranch(actor, input.branch_id);
      if (!branch || !['atlurbanfarms', 'sweetwater-technology'].includes(branch.slug)) {
        return respond({ error: 'Business counts are unavailable for this branch.' }, 404);
      }

      const { start, end } = businessWindowBounds(input.window, now());
      const startAt = new Date(start).toISOString();
      const endAt = new Date(end).toISOString();
      const value = branch.slug === 'atlurbanfarms'
        ? await countSignups(branch, startAt, endAt)
        : await countEnrollments(startAt, endAt);
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error('Invalid aggregate count');
      }
      return respond({ value, refreshed_at: endAt });
    } catch {
      return respond({ error: 'The business count could not be refreshed.' }, 503);
    }
  };
}
