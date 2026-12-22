import { z } from 'zod';

/** @param {import('../types').BranchContext | undefined} context */
export function frontageBranch(context) {
  return context?.allBranches.find(branch => branch.slug === 'frontageiq' && branch.is_active &&
    (context.isAllSelected || context.activeBranchSlugs.includes(branch.slug)));
}

const count = z.number().int().nonnegative();
const report = z.object({
  branch_id: z.string().min(1),
  window_days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  fetched_at: z.iso.datetime(),
  active_users: count,
  sessions: count,
  page_views: count,
  events: z.object({
    demo_started: count,
    demo_completed: count,
    map_opened: count,
    login: count,
    scenario_saved: count,
  }),
});

// A missing measurement, stale response or provider error is never a measured zero.
export function readGa4Report(value, branchId, days) {
  const result = report.safeParse(value);
  if (!result.success || result.data.branch_id !== branchId || result.data.window_days !== days ||
      value.error != null) throw new Error('Google Analytics report unavailable');
  return result.data;
}

export function hasGa4Activity(data) {
  return [data.active_users, data.sessions, data.page_views, ...Object.values(data.events)].some(value => value > 0);
}

// An anonymous FrontageIQ distinct_id lasts for one browser tab. Keep those
// visits out of person-based totals, including when all branches are selected.
/**
 * @param {import('../types').PostHogAnalyticsResult[]} results
 * @param {import('../types').PostHogConnection[]} connections
 * @param {number} days
 * @param {string | undefined} [frontageBranchId]
 */
export function splitPostHogReports(results, connections, days, frontageBranchId) {
  const byId = new Map(connections.map(connection => [connection.id, connection]));
  const current = results.filter(result => result.data.window_days === days &&
    byId.get(result.connection_id)?.branch_id === result.branch_id);
  const frontage = connections.find(connection => connection.branch_slug === 'frontageiq' ||
    connection.branch_id === frontageBranchId);
  const visits = current.find(result => result.connection_id === frontage?.id);
  const people = current.filter(result => result.connection_id !== frontage?.id);
  return { visits, people };
}
