import { z } from 'zod';
import { rejoiceInstagramId, trellisPages } from '../metaConnectionService.ts';
import { reviewOrigin, snapshotSchema, type ReviewItem, type ReviewSnapshot } from './review.ts';

const accountId = z.string().regex(/^[1-9]\d{0,29}$/);
// Public identity pins only. A matching ID never grants permission to post.
const legacy: Record<string, Partial<Record<ReviewItem['channel'], string>>> = {
  atlurbanfarms: { facebook: '613693648665942', instagram: '17841409884536455' },
  rekkrd: { facebook: '1058684254005354', instagram: '17841437293597946' },
  rejoice: { instagram: rejoiceInstagramId },
};
const label = z.string().trim().min(1).max(500).regex(/^[^\u0000-\u001f<>]+$/);
const row = z.strictObject({
  id: z.uuid(),
  state: z.enum(['ready', 'blocked', 'queued', 'sending', 'uncertain', 'sent', 'cancelled', 'expired']),
  reason: label.nullable(), account: label.nullable(), accountId: accountId.nullable(),
  pin: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  scheduledFor: z.iso.datetime({ offset: true }).nullable(),
  postId: z.string().regex(/^[1-9]\d{0,29}(?:_[1-9]\d{0,29})?$/).nullable(),
});
const batch = z.strictObject({ day: z.iso.date(), enabled: z.boolean(), active: z.boolean(), rows: z.array(row).max(10) });
export type BatchRow = z.infer<typeof row>;
export type BatchState = z.infer<typeof batch>;
export type BatchEntry = { item: ReviewItem; row: BatchRow; expectedAccountId: string };
export type BatchSelection = { id: string; canvas: HTMLCanvasElement };
type Approval = {
  day: string; confirmed: true;
  items: { id: string; revision: number; pin: string; imageUrl: string }[];
};
export interface BatchClient {
  snapshot(day: string): Promise<unknown>;
  stop(day: string): Promise<unknown>;
  upload(slug: string, file: File): Promise<string>;
  approve(data: Approval): Promise<unknown>;
}

async function rpc(action: 'snapshot' | 'stop' | 'approve', payload: { day: string } | Approval) {
  const { supabase } = await import('../../lib/supabase');
  const { data, error } = await supabase.rpc('autopilot_batch', { p_action: action, p_data: payload });
  if (error) throw new Error('Publishing status unavailable.');
  return data;
}

export const autopilotBatch: BatchClient = {
  snapshot: day => rpc('snapshot', { day }),
  stop: day => rpc('stop', { day }),
  upload: async (slug, file) => (await import('../facebookPostService.ts')).uploadFacebookPhoto({ slug }, file),
  approve: data => rpc('approve', data),
};

function requireMatch(valid: unknown): asserts valid {
  if (!valid) throw new Error('The batch could not be verified. Refresh the daily review.');
}

// One candidate per destination. A job that already used a library draft
// retains that identity even when discovery adds a later alternative.
export function checkedBatch(snapshot: ReviewSnapshot, value: unknown) {
  const review = snapshotSchema.parse(snapshot);
  const state = batch.parse(value);
  requireMatch(state.day === review.day && state.day === review.today);
  const candidates = new Map<string, ReviewItem>();
  for (const item of review.items) {
    const key = item.brand + '/' + item.channel;
    if (!candidates.has(key) || reviewOrigin(item) === 'fresh') candidates.set(key, item);
  }
  const entries: BatchEntry[] = [];
  for (const status of state.rows) {
    const item = review.items.find(draft => draft.id === status.id);
    requireMatch(item);
    const key = item.brand + '/' + item.channel;
    const preferred = candidates.get(key);
    requireMatch(preferred);
    candidates.delete(key);
    const { account, accountId, postId } = status;
    const fb = item.channel === 'facebook';
    const expected = legacy[item.brand]?.[item.channel] ??
      (fb ? trellisPages.find(page => page.slug === item.brand)?.pageId : undefined);
    requireMatch(expected && (!accountId || accountId === expected));
    if (status.state !== 'blocked') requireMatch(account && accountId);
    if (status.state === 'ready') {
      requireMatch(state.enabled);
      requireMatch(preferred.id === item.id && item.status !== 'held' && status.pin &&
        !status.scheduledFor && !status.reason);
    }
    if (status.state === 'sent') {
      requireMatch(postId && (fb ? postId.startsWith(accountId + '_') : !postId.includes('_')));
    } else requireMatch(!postId);
    entries.push({ item, row: status, expectedAccountId: expected });
  }
  requireMatch(candidates.size === 0);
  return { state, entries };
}
export type VerifiedBatch = ReturnType<typeof checkedBatch>;

function encode(canvas: HTMLCanvasElement, type: string) {
  requireMatch(canvas.width === 1080 && canvas.height === 1350);
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob || blob.type !== type || blob.size < 1 || blob.size > 8 * 1024 * 1024) {
        reject(new Error('Unable to export the selected graphic.'));
      } else resolve(new File([blob], type === 'image/png' ? 'card.png' : 'card.jpg', { type }));
    }, type, .94);
  });
}

// Called only by the final confirmation button. Recheck the original
// identities before creating public files. The RPC checks the pins again in
// its own transaction, including any Stop that happened during the uploads.
export async function approveSelection(
  client: BatchClient, snapshot: ReviewSnapshot, original: BatchState,
  selection: BatchSelection[], confirmed: boolean, signal: AbortSignal,
) {
  requireMatch(confirmed === true && !snapshot.paused && selection.length > 0 && selection.length <= 10);
  requireMatch(new Set(selection.map(entry => entry.id)).size === selection.length);
  const initial = checkedBatch(snapshot, original);
  const selected = selection.map(({ id, canvas }) => {
    const entry = initial.entries.find(candidate => candidate.item.id === id);
    requireMatch(entry && entry.row.state === 'ready' && entry.row.pin);
    return { ...entry, canvas };
  });
  signal.throwIfAborted();
  const { state: current } = checkedBatch(snapshot, await client.snapshot(initial.state.day));
  for (const { row } of selected) {
    const next = current.rows.find(status => status.id === row.id);
    requireMatch(next?.state === 'ready' && next.pin === row.pin &&
      next.accountId === row.accountId && next.account === row.account);
  }
  const items: Approval['items'] = [];
  for (const { item, row, canvas } of selected) {
    signal.throwIfAborted();
    const facebook = item.channel === 'facebook';
    const file = await encode(canvas, facebook ? 'image/png' : 'image/jpeg');
    signal.throwIfAborted();
    const imageUrl = await client.upload(item.brand, file);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    const prefix = 'https://horvjqqifgrzxesuxtfm.supabase.co/storage/v1/object/public/avatars/social/' + item.brand + '-';
    requireMatch(imageUrl.startsWith(prefix) && /^\d{13}$/.test(imageUrl.slice(prefix.length, prefix.length + 13)) &&
      imageUrl.slice(prefix.length + 13) === '-' + digest + (facebook ? '.png' : '.jpg'));
    items.push({ id: item.id, revision: item.revision, pin: row.pin!, imageUrl });
  }
  signal.throwIfAborted();
  const response = await client.approve({ day: current.day, confirmed: true, items });
  const { state: result } = checkedBatch(snapshot, response);
  requireMatch(selected.every(({ row }) => result.rows.some(saved =>
    saved.id === row.id && saved.accountId === row.accountId && saved.state === 'queued')));
  return response;
}
