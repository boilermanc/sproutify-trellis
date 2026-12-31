import { z } from 'zod';
import { artworkFor } from './artwork.ts';
import { mentionsWalkthrough, walkthroughFor } from './frontage.ts';
import { REVIEW_BRANDS, reviewOrigin, snapshotSchema, type ReviewSnapshot } from './review.ts';
import { BRAND_NAMES } from './types.ts';

const score = z.number().int().min(0).max(100);
const note = z.string().trim().min(1).max(300);
const rank = z.strictObject({
  label: note.max(200), scores: z.array(score).length(3), reason: note, eligible: z.boolean(),
});
const trace = z.strictObject({
  ideas: z.array(rank).length(5), drafts: z.array(rank).length(3),
  idea: z.number().int().min(0).max(4), draft: z.number().int().min(0).max(2),
  art: z.string().regex(/^[a-z][a-z0-9-]{0,50}$/), editor: note, score,
}).refine(t => {
  const draft = t.drafts[t.draft];
  return t.ideas[t.idea]?.eligible && draft?.eligible &&
    t.score === Math.round(draft.scores.reduce((sum, n) => sum + n, 0) / 3);
});
const slug = z.string().refine(key => Object.hasOwn(REVIEW_BRANDS, key));
const agency = z.strictObject({
  day: z.iso.date(), mode: z.enum(['comparison', 'daily']),
  status: z.enum(['requested', 'claimed', 'finished', 'failed']),
  usage: z.strictObject({
    model: z.literal('gemini-3.1-flash-lite'), calls: z.number().int().min(0).max(42),
    estimatedMicros: z.number().int().min(0).max(250000),
  }).nullable(),
  traces: z.record(slug, z.union([trace, z.strictObject({ hold: note })])),
  items: snapshotSchema.shape.items,
});

export type AgencyTrace = z.infer<typeof trace>;
export type AgencySnapshot = z.infer<typeof agency>;
export type AgencyClient = (day: string) => Promise<unknown>;

function requireMatch(value: unknown): asserts value {
  if (!value) throw new Error('Editorial details could not be verified.');
}

// Comparisons are a separate read-only projection. Never merge their records
// into the daily snapshot consumed by the review and publishing clients.
export function checkedAgency(review: ReviewSnapshot, input: unknown): AgencySnapshot | null {
  if (input === null) return null;
  const result = agency.parse(input);
  const comparison = result.mode === 'comparison';
  requireMatch(result.day === review.day && (comparison || !result.items.length));
  const brands = Object.keys(result.traces);
  if (comparison && result.usage) requireMatch(result.usage.calls <= 35);
  if (result.status !== 'finished') {
    requireMatch(!brands.length && !result.items.length);
    return result;
  }
  const daily = review.items.filter(item => {
    if (!mentionsWalkthrough(item)) return reviewOrigin(item) === 'fresh';
    requireMatch(!comparison && !brands.includes('frontageiq') && walkthroughFor(item, review.day));
    return false;
  });
  const items = comparison ? snapshotSchema.parse({ ...review, items: result.items }).items : daily;
  requireMatch(brands.length && items.every(item => Object.hasOwn(result.traces, item.brand)));
  if (comparison) {
    requireMatch(daily.every(item => Object.hasOwn(result.traces, item.brand)) &&
      brands.every(brand => daily.some(item => item.brand === brand)));
    requireMatch(items.every(item => !mentionsWalkthrough(item) && item.status === 'pending' && item.revision === 0 &&
      !review.items.some(original => original.topicId === item.topicId || original.id === item.id)));
  }
  for (const brand of brands) {
    const decision = result.traces[brand];
    const rows = items.filter(item => item.brand === brand);
    if ('hold' in decision) {
      requireMatch(!rows.length);
      continue;
    }
    requireMatch(rows.length === (Object.hasOwn(BRAND_NAMES, brand) ? 2 : 1));
    for (const item of rows) {
      requireMatch(reviewOrigin(item) === 'fresh' && item.topicId === rows[0].topicId &&
        item.question === rows[0].question && item.card.statement === rows[0].card.statement &&
        item.source.path === rows[0].source.path && item.source.evidence === rows[0].source.evidence &&
        item.card.creativeDirectionId === 'agency:' + decision.art);
      const visual = artworkFor(item, result.day);
      requireMatch(decision.art === 'type' ? !visual : visual?.file === brand + '/' + decision.art + '.webp');
    }
  }
  return result;
}

export const agencySnapshot: AgencyClient = async day => {
  const { supabase } = await import('../../lib/supabase');
  const { data, error } = await supabase.rpc('autopilot_agency_snapshot', { p_day: day });
  if (error) throw new Error('Editorial details unavailable.');
  return data;
};
