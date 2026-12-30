import { z } from 'zod';
import { REVIEW_BRANDS, type ReviewItem, reviewOrigin } from './review.ts';
import { imageDigests } from './imageDigests.ts';

export type Artwork = Readonly<{
  brand: string;
  file: string;
  digest: string;
  kind: 'Brand photo' | 'AI illustration';
  credit: string;
  description: string;
}>;

type Visual = readonly [file: string, description: string, match: RegExp];
// Artwork is an immutable projection of the saved topic, shared by both
// channels. Keep earlier editions intact when rolling out a new art pack.
// Rules only see the brand's own question and headline, never an AI URL.
const editionOne: Record<string, Visual[]> = {
  atlurbanfarms: [
    [
      'greenhouse',
      'The greenhouse at ATL Urban Farms seen from the garden.',
      /\b(gates?|outdoor|visit|greenhouse|farm|paths?|outside|tour|layout)\b/i,
    ],
    [
      'seedlings',
      'Seedling flats catching the light inside the ATL greenhouse.',
      /\b(light|sun|seedlings?|leaves|leaf|soil|bed|tomato|grower|pot|plant|roots?)\b/i,
    ],
  ],
  rekkrd: [
    [
      'needle',
      'A stylus on the grooves of a vinyl record.',
      /\b(tracks?|bass|songs?|sides?|sound|needle|piano|drum|turntable|shuffle|spins?|melody|vocal|hear)\b/i,
    ],
    [
      'shelf',
      'Colorful record sleeves and a vinyl LP in a crate.',
      /\b(shelves|shelf|records?|album|liner|sleeve|covers?|pressing|collection|crate)\b/i,
    ],
  ],
  rejoice: [
    [
      'dawn',
      'Light over a mountain lake in Rejoice’s opening artwork.',
      /\b(dawn|morning|daylight|stillness|silence|twilight|sunset|joy|hope|peace|rest)\b/i,
    ],
    [
      'prayer',
      'A prayer journal, a small cross and a glowing bedside lamp.',
      /\b(pray\w*|bedtime|words?|devotion\w*|child|read|passage|write|amen|journal)\b/i,
    ],
  ],
  frontageiq: [
    [
      'estimate',
      'A conceptual worksheet and pencil beside a terrain model.',
      /\b(costs?|bids?|estimates?|budget|quotes?|price|cash|expenses?|fees?|rate|payments?|grading)\b/i,
    ],
    [
      'terrain',
      'A fictional wooded parcel model with a winding road and contour lines.',
      /\b(land|parcels?|road|access|utility|utilities|acres?|site|lots?|map|frontage|split)\b/i,
    ],
  ],
  '247-morning-brief': [
    [
      'meeting',
      'An imagined public meeting room with a microphone at the lectern.',
      /\b(meetings?|council|speak\w*|hearing|agenda|commission|vote|public comment)\b/i,
    ],
    [
      'commute',
      'A car on an imagined tree-lined Georgia road at dusk.',
      /\b(routes?|commut\w*|drive|roads?|traffic|driving|lanes?|detour|road trip)\b/i,
    ],
  ],
  'sweetwater-technology': [
    [
      'measure',
      'A phone camera and tape measure beside a board.',
      /\b(measur\w*|photos?|attachments?|pictures?|uploads?|legible|tape|estimator)\b/i,
    ],
    [
      'intake',
      'An envelope follows a dotted route into an inbox.',
      /\b(leads?|inbox|intake|inquir\w*|emails?|contacts?|forms?|messages?|quote|handoff)\b/i,
    ],
    [
      'notes',
      'A pencil and a checklist with a box left open.',
      /\b(tasks?|meeting|deadline|details?|review|notes?|checklist|approval|missing|jobs?|check)\b/i,
    ],
  ],
  pera: [
    [
      'dance',
      'A pair of vintage dancing shoes on a sunlit kitchen floor.',
      /\b(danc\w*|rhythm|feet|music|shoes?|beat)\b/i,
    ],
    [
      'marbles',
      'Glass marbles in a chalk ring on a terracotta step.',
      /\b(games?|marbles?|play\w*|childhood|friends?|recess|rules?)\b/i,
    ],
    [
      'photo',
      'A box camera and keepsake photographs on a tabletop.',
      /\b(photo\w*|camera|memory|memories|album|stor(?:y|ies)|pictures?|family|relative|remember)\b/i,
    ],
  ],
};

type Subject = Pick<ReviewItem, 'brand' | 'topicId' | 'question' | 'card'>;
const reviewDate = z.iso.date();

export function artworkFor(item: Subject, day: string): Artwork | null {
  const { brand, topicId, question, card } = item;
  if (
    !Object.hasOwn(editionOne, brand) || REVIEW_BRANDS[brand] !== card.logoText ||
    !topicId.startsWith('topic_' + brand + '_') || !/^[a-z0-9_-]+$/.test(topicId) ||
    !reviewDate.safeParse(day).success || day < '2026-12-30' ||
    (day === '2026-12-30' && reviewOrigin(item) !== 'fresh')
  ) return null;
  const visual = editionOne[brand].find(([, , subject]) => subject.test(question + ' ' + card.statement));
  if (!visual) return null; // Do not substitute a photo from an unrelated topic.
  const [id, description] = visual;
  const file = brand + '/' + id + '.webp';
  const digest = imageDigests[file] ?? '';
  return {
    brand,
    file,
    digest,
    description,
    kind: brand === 'atlurbanfarms' ? 'Brand photo' : 'AI illustration',
    credit: brand === 'atlurbanfarms'
      ? 'ATL Urban Farms gallery'
      : brand === 'rejoice' && id === 'dawn'
      ? 'Rejoice opening artwork'
      : 'Trellis original illustration',
  };
}

export async function loadArtwork(visual: Artwork, signal: AbortSignal): Promise<HTMLImageElement> {
  const { file, digest, brand } = visual;
  if (
    !Object.hasOwn(editionOne, brand) ||
    !editionOne[brand].some(([id]) => file === brand + '/' + id + '.webp') ||
    !/^[0-9a-f]{64}$/.test(digest) || !Object.hasOwn(imageDigests, file) || digest !== imageDigests[file]
  ) throw Error('Unrecognized artwork');
  const response = await fetch('/autopilot/' + file, {
    signal,
    credentials: 'omit',
    mode: 'same-origin',
    redirect: 'error',
  });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/webp') {
    throw Error('Artwork unavailable');
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > 2_000_000) throw Error('Invalid artwork size');
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const actual = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  if (actual !== digest) throw Error('Artwork changed');
  signal.throwIfAborted();
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
