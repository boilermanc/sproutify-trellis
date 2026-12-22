import { z } from 'zod';
import { editionLabels, morningBrief } from '../supabase/functions/ga4-analytics/morningBrief.mjs';

/** @param {import('../types').BranchContext | undefined} context */
export function ga4Branches(context) {
  return context?.allBranches.filter(branch => branch.is_active &&
    (branch.slug === 'frontageiq' || branch.slug === morningBrief) &&
    (context.isAllSelected || context.activeBranchSlugs.includes(branch.slug))) ?? [];
}

const count = z.number().int().nonnegative();
const reportedCount = count.nullable();
const confirmations = {
  newsletter_signup: reportedCount,
  community_partner_application: reportedCount,
};
const report = z.object({
  branch_id: z.string().min(1),
  window_days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  fetched_at: z.iso.datetime(),
  active_users: count,
  sessions: count,
  page_views: count,
  events: z.strictObject(confirmations),
  editions: z.array(z.strictObject({
    edition: z.enum(Object.keys(editionLabels)),
    page_view: reportedCount,
    ...confirmations,
  })).refine(rows => new Set(rows.map(row => row.edition)).size === rows.length).nullable(),
});

export function readMorningBriefReport(value, branchId, days) {
  const result = report.safeParse(value);
  if (!result.success || result.data.branch_id !== branchId || result.data.window_days !== days ||
      value.error != null) throw new Error('Google Analytics report unavailable');
  return result.data;
}
