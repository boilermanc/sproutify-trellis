import { z } from 'zod';
import { isDiscoveryUrl } from './discoverySources.ts';
import { BRAND_NAMES } from './types.ts';
import { mentionsWalkthrough, walkthroughFor } from './frontage.ts';

export const REVIEW_BRANDS: Record<string, string> = {
  ...BRAND_NAMES, frontageiq: 'Frontage IQ', '247-morning-brief': '24/7 Morning Brief',
  'sweetwater-technology': 'Sweetwater Technology', pera: 'Pera',
};

const evidenceRepos: Record<string, string> = {
  atlurbanfarms:'atlurbanfarms', rekkrd:'crowe_collection', rejoice:'lets_rejoice_website',
  frontageiq:'landman', '247-morning-brief':'morning_brief',
  'sweetwater-technology':'sweetwater-technology', pera:'lantern',
};

export function isBrandEvidence(brand: string, path: string) {
  const parts = /^([\w-]+)@[a-f0-9]{7,40}\/[\w./-]+:\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.exec(path);
  return !!parts && !path.includes('..') && parts[1] === evidenceRepos[brand];
}

const status = z.enum(['pending', 'reviewed', 'held']);
const day = z.iso.date();
const text = z.string().trim().min(1).max(5000);
const color = z.string().regex(/^#[a-f0-9]{6}$/i);
const count = z.number().int().nonnegative();
const card = z.strictObject({
  id: text, template: z.literal('statement'), eyebrow: text, logoText: text, caption: text,
  statement: text, creativeDirectionId: text.optional(), subline: text.optional(),
  palette: z.strictObject({ bg1: color, bg2: color, text: color, muted: color, accent: color }),
  fonts: z.strictObject({ display: z.literal('Georgia'), label: z.enum(['Consolas','Segoe UI']) }),
});
export const editorialCardSchema = card.omit({ id: true, caption: true });

export function reviewOrigin({ brand, topicId }: { brand: string; topicId: string }): 'fresh' | 'library' {
  return topicId.startsWith('topic_' + brand + '_fresh_') ? 'fresh' : 'library';
}

const source = z.strictObject({
  title: text, path: text, evidence: text,
  url: z.string().max(5000).optional(), observedAt: z.iso.datetime().optional(),
});

// A library record cannot acquire a live link. A discovered record must
// retain both its pinned brand reference and its verified public source.
function sourceMatches(row: { brand: string; topicId: string; source: z.infer<typeof source> }) {
  if (!isBrandEvidence(row.brand, row.source.path)) return false;
  const { url, observedAt } = row.source;
  if (reviewOrigin(row) === 'library') return url === undefined && observedAt === undefined;
  return !!observedAt && !!url && url.startsWith('https://') && isDiscoveryUrl(row.brand, url);
}

const item = z.strictObject({
  id: z.uuid(), revision: count, status, brand: text, channel: z.enum(['facebook','instagram']),
  topicId: text, question: text, caption: text, card, source,
}).refine(row => Object.hasOwn(REVIEW_BRANDS, row.brand)
  && sourceMatches(row)
  && (row.channel === 'facebook' || Object.hasOwn(BRAND_NAMES, row.brand))
  && (row.channel !== 'instagram' || row.caption.length <= 2200)
  && row.topicId.startsWith('topic_' + row.brand + '_')
  && row.card.id === row.topicId + '_' + row.channel
  && row.card.logoText === REVIEW_BRANDS[row.brand] && row.card.caption === row.caption
  && row.card.eyebrow === row.source.title);
export const snapshotSchema = z.strictObject({
  day, today: day, paused: z.boolean(), notices: z.array(text),
  history: z.array(z.strictObject({ day, total: count, reviewed: count, held: count })),
  items: z.array(item).max(20),
}).refine(s => new Set(s.items.map(i => i.brand + '/' + i.channel + '/' + reviewOrigin(i))).size === s.items.length
  && new Set(s.items.map(i => i.id)).size === s.items.length
  && s.items.every(i => !mentionsWalkthrough(i) || walkthroughFor(i, s.day)));

export type ReviewItem = z.infer<typeof item>;
export type ReviewSnapshot = z.infer<typeof snapshotSchema>;
export type ReviewClient = (action: 'snapshot' | 'pause' | 'resume' | 'prepare' | 'decide',
  data?: {day?: string; id?: string; revision?: number; status?: ReviewItem['status']}
) => Promise<ReviewSnapshot>;

// Only the session-bound review RPC is reachable. It has no destination,
// send, scheduling, credential, upload, or arbitrary content parameter.
export const reviewAutopilot: ReviewClient = async (action, data = {}) => {
  const { supabase } = await import('../../lib/supabase');
  const { data: result, error } = await supabase.rpc('autopilot_review', { p_action: action, p_data: data });
  if (error) {
    if (error.code === '42501') throw new Error('Sign in with an active Trellis owner or administrator account.');
    if (error.code === '40001') throw new Error('This draft has changed. Refresh before reviewing it again.');
    throw new Error('Trellis could not confirm the review state. Refresh before trying again.');
  }
  const parsed = snapshotSchema.safeParse(result);
  if (!parsed.success) throw new Error('The daily plan could not be verified. Refresh to check its contents.');
  return parsed.data;
};
