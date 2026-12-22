import { z } from 'zod';
import { editionLabels } from '../supabase/functions/ga4-analytics/morningBrief.mjs';

// The homepage can have views but cannot accept subscriptions or applications.
const cities = Object.keys(editionLabels).filter(slug => slug !== 'hub');
const count = z.number().int().nonnegative();
const report = z.strictObject({
  branch_id: z.string().min(1),
  window_days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  editions: z.array(z.strictObject({
    edition: z.enum(cities),
    newsletter_signups: count,
    community_partner_applications: count,
  })).length(cities.length),
});

export function readConfirmationReport(value, branchId, days) {
  const result = report.safeParse(value);
  if (!result.success || result.data.branch_id !== branchId || result.data.window_days !== days) {
    throw new Error('Confirmation report unavailable');
  }
  const { editions } = result.data;
  const subscriptions = editions.reduce((sum, row) => sum + row.newsletter_signups, 0);
  const applications = editions.reduce((sum, row) => sum + row.community_partner_applications, 0);
  if (new Set(editions.map(row => row.edition)).size !== cities.length ||
      !Number.isSafeInteger(subscriptions) || !Number.isSafeInteger(applications)) {
    throw new Error('Confirmation report unavailable');
  }
  editions.sort((a, b) => cities.indexOf(a.edition) - cities.indexOf(b.edition));
  return { ...result.data, subscriptions, applications };
}
