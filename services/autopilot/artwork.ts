import { catalogue } from '../../supabase/functions/autopilot-discovery/catalogue.ts';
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
  // A reviewed art direction is immutable, including an intentional type
  // card. Older drafts keep their date-specific keyword selection.
  const pin = card.creativeDirectionId?.startsWith('agency:')
    ? card.creativeDirectionId.slice('agency:'.length) : undefined;
  const text = question + ' ' + card.statement;
  const visual = catalogue[brand].find(([id, , subject, from]) =>
    (!from || day >= from) && (pin === undefined ? subject.test(text) : pin === id));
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
