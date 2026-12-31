import { FRONTAGE_SCENARIOS, scenarioAt } from '../../supabase/functions/autopilot-discovery/frontage-model.ts';
import { BRAND_SITES } from './discoverySources.ts';
import { frontageIssue } from './frontageIssues.ts';
import type { ReviewItem } from './review.ts';

// Use the review's Eastern calendar date. A shift in UTC offset between
// Mondays must not move a draft into a different edition.
const first = Date.parse('2027-01-11');
const week = 7 * 86400000;
const eastern = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' });
const guide = { title: 'Calculator notes', path: 'landman@2bc9021/guide.html:46-80' };
export const walkthroughArt = {
  'walk-costs': 'FrontageIQ costs with $100,000 in site work and a 15% contingency.',
  'walk-lots': 'FrontageIQ lot sales with four hypothetical lots totaling $1,100,000.',
  'walk-purchase': 'FrontageIQ shows 65% financed at 9% annual interest for 12 months with a 20% target margin.',
};

type Subject = Pick<ReviewItem, 'topicId' | 'card'> & Partial<ReviewItem>;
export function mentionsWalkthrough(item: Subject) {
  return item.topicId.startsWith('topic_frontageiq_fresh_walk_') ||
    !!item.card.creativeDirectionId?.startsWith('agency:walk-');
}

// The exemption from AI judging belongs to this exact dated calculation,
// never to arbitrary copy, a filename or a topic prefix alone.
export function walkthroughFor(item: Subject, day: string) {
  const n = (Date.parse(day) - first) / week;
  if (!mentionsWalkthrough(item) || !Number.isInteger(n) || n < 0 || n >= FRONTAGE_SCENARIOS.length) return null;
  const issue = frontageIssue(n);
  const { card, source } = item;
  if (item.brand !== 'frontageiq' || item.channel !== 'facebook' || item.topicId !== issue.topicId ||
    item.caption !== issue.caption || item.question !== issue.question || card.caption !== issue.caption ||
    card.statement !== issue.headline || card.subline !== undefined || card.logoText !== 'Frontage IQ' ||
    card.id !== issue.topicId + '_facebook' || card.creativeDirectionId !== 'agency:' + issue.art ||
    card.eyebrow !== guide.title || source?.title !== guide.title || source.path !== guide.path ||
    source.evidence !== issue.evidence || source.url !== BRAND_SITES.frontageiq || !source.observedAt) return null;
  const observed = Date.parse(source.observedAt);
  if (!Number.isFinite(observed) || eastern.format(observed) !== day) return null;
  return { issue, scenario: scenarioAt(n) };
}

// This local illustration never enters the review snapshot or batch selection.
export function walkthroughPreview(today: string): { day: string; item: ReviewItem } | null {
  const n = Math.max(0, Math.ceil((Date.parse(today) - first) / week));
  if (!Number.isInteger(n) || n >= FRONTAGE_SCENARIOS.length) return null;
  const day = new Date(first + n * week).toISOString().slice(0, 10);
  const { topicId, question, headline, caption, evidence, art } = frontageIssue(n);
  return { day, item: {
    id: '00000000-0000-4000-8000-000000000000', status: 'pending', revision: 0,
    brand: 'frontageiq', channel: 'facebook', topicId, question, caption,
    source: { ...guide, url: BRAND_SITES.frontageiq, observedAt: day + 'T12:00:00Z', evidence },
    card: {
      id: topicId + '_facebook', eyebrow: guide.title, logoText: 'Frontage IQ', template: 'statement',
      statement: headline, caption, creativeDirectionId: 'agency:' + art,
      palette: { bg1: '#0e2d33', bg2: '#1a4744', text: '#f4efdb', muted: '#deecdf', accent: '#f6c86e' },
      fonts: { display: 'Georgia', label: 'Consolas' },
    },
  } };
}
