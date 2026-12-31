import { BRAND_SITES } from './discoverySources.ts';
import { frontageIssue, LAND_CALENDAR, landCase } from './frontageIssues.ts';
import type { ReviewItem } from './review.ts';

// Use the review's Eastern calendar date. A shift in UTC offset between
// Mondays must not move a draft into a different edition.
const first = Date.parse('2027-01-11');
const week = 7 * 86400000;
const eastern = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' });
const guide = { title: 'Parcel review', path: 'landman@2bc9021/landing.html:112-113' };
const files = new Set(LAND_CALENDAR.map(key => 'frontageiq/land-' + key + '.webp'));
export function isLandArtwork(file: string) { return files.has(file); }

type Subject = Pick<ReviewItem, 'topicId' | 'card'> & Partial<ReviewItem>;
export function mentionsWalkthrough(item: Subject) {
  // The superseded single-property calendar never ran. Reject its pins
  // instead of letting them fall back to ordinary model-selected graphics.
  return /^topic_frontageiq_fresh_(?:land|walk)_/.test(item.topicId) ||
    /^agency:(?:land|walk)-/.test(item.card.creativeDirectionId ?? '');
}

// The exemption from AI judging belongs to this exact dated calculation,
// never to arbitrary copy, a filename or a topic prefix alone.
export function walkthroughFor(item: Subject, day: string) {
  const n = (Date.parse(day) - first) / week;
  if (!mentionsWalkthrough(item) || !Number.isInteger(n) || n < 0 || n >= LAND_CALENDAR.length) return null;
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
  const { parcel, scenario } = landCase(n);
  return { issue, parcel, scenario };
}

// This local illustration never enters the review snapshot or batch selection.
export function walkthroughPreview(today: string): { day: string; item: ReviewItem } | null {
  const n = Math.max(0, Math.ceil((Date.parse(today) - first) / week));
  if (!Number.isInteger(n) || n >= LAND_CALENDAR.length) return null;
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
