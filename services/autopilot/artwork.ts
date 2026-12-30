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

type Visual = readonly [file: string, description: string, match: RegExp, from?: string];
const secondEdition = '2026-12-31';

// Artwork is an immutable projection of the saved topic, shared by both
// channels. New, more specific subjects precede broader matches but only
// apply from their effective review date. Undated rules are the first edition.
// Rules only see the brand's own question and headline, never an AI URL.
const catalogue: Record<string, Visual[]> = {
  atlurbanfarms: [
    [
      'transplant',
      'A young tomato seedling with visible roots beside a planting hole and hand trowel.',
      /\b(transplant(?:s|ed|ing)?|trowels?|planting hole|re[- ]?pot(?:ting|ted)?|potting up|plant(?:ing)? out|root ball)\b/i,
      secondEdition,
    ],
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
      'headphones',
      'Two pairs of headphones beside a stereo receiver with glowing meters.',
      /\b(headphones?|headsets?|hi[- ]?fi|stereo|receivers?|amplifiers?|amps?|audio gear|gear (swap|inventory)|signal (path|chain))\b/i,
      secondEdition,
    ],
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
      'table',
      'Three mugs on a small table in the morning sunlight.',
      /\b(table|breakfast|coffee|mugs?|cups?|meals?|gather(?:ing|ed|s)?|fellowship|small group|prayer group)\b/i,
      secondEdition,
    ],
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
      'boundary',
      'A survey instrument on a tripod beside a row of flags in an imagined field.',
      /\b(boundar(?:y|ies)|survey(?:s|ed|ing|ors?)?|property lines?|lot lines?|parcel lines?|corner (pins?|markers?)|fence ?lines?)\b/i,
      secondEdition,
    ],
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
      'weather',
      'A red umbrella and yellow boots by a rain-streaked door.',
      /\b(weather|forecasts?|rain(?:fall|y|ing)?|showers?|umbrellas?|raincoats?|downpours?|rain boots)\b/i,
      secondEdition,
    ],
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
      'phone',
      'A white desk phone beneath a curved callback arrow.',
      /\b(voice ?mails?|call[ -]?backs?|call(?:ing|ed)? (?:them |someone )?back|(?:missed|unanswered|phone|incoming|return) (?:a )?calls?|calls? (?:go\w* |went )?unanswered|callers?|ringing phone)\b/i,
      secondEdition,
    ],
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
      'kitchen',
      'A wooden spoon and flour in a worn mixing bowl on a sunny kitchen table.',
      /\b(kitchen|recipes?|cook(?:ing|ed)?|bak(?:e|ed|ing)|flour|dough|mixing bowl|wooden spoon|supper|first taste)\b/i,
      secondEdition,
    ],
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
    !Object.hasOwn(catalogue, brand) || REVIEW_BRANDS[brand] !== card.logoText ||
    !topicId.startsWith('topic_' + brand + '_') || !/^[a-z0-9_-]+$/.test(topicId) ||
    !reviewDate.safeParse(day).success || day < '2026-12-30' ||
    (day === '2026-12-30' && reviewOrigin(item) !== 'fresh')
  ) return null;
  const text = question + ' ' + card.statement;
  const visual = catalogue[brand].find(([, , subject, from]) => (!from || day >= from) && subject.test(text));
  if (!visual) return null; // Do not substitute a photo from an unrelated topic.
  const [id, description] = visual;
  const file = brand + '/' + id + '.webp';
  const digest = imageDigests[file] ?? '';
  const isGalleryPhoto = brand === 'atlurbanfarms' && (id === 'greenhouse' || id === 'seedlings');
  return {
    brand,
    file,
    digest,
    description,
    kind: isGalleryPhoto ? 'Brand photo' : 'AI illustration',
    credit: isGalleryPhoto
      ? 'ATL Urban Farms gallery'
      : brand === 'rejoice' && id === 'dawn'
      ? 'Rejoice opening artwork'
      : 'Trellis original illustration',
  };
}

export async function loadArtwork(visual: Artwork, signal: AbortSignal): Promise<HTMLImageElement> {
  const { file, digest, brand } = visual;
  if (
    !Object.hasOwn(catalogue, brand) ||
    !catalogue[brand].some(([id]) => file === brand + '/' + id + '.webp') ||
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
