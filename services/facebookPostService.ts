import { z } from 'zod';
import { activeIdentity, fetchFacebookPublishingOptions, trellisPages } from './metaConnectionService.ts';

export type FacebookPage = typeof trellisPages[number];
export type PostDestination = { branchId: string; bindingId: string; page: FacebookPage };
export type FacebookDraft = { caption: string; imageUrl: string | null };
const reviewSchema = z.strictObject({
  success: z.literal(true), reviewId: z.uuid(), pageId: z.string(), pageName: z.string(),
  appId: z.string(), caption: z.string(), imageUrl: z.string().nullable(), expiresAt: z.iso.datetime({ offset: true }),
});
export type FacebookReview = z.infer<typeof reviewSchema>;

// Trellis Rejoice is approved for Autopilot batches only. The server
// independently rejects manual review and send requests for this Page.
export function allowsManualFacebook(page: FacebookPage) {
  return trellisPages.some(row => row.manualPost && row.slug === page.slug &&
    row.pageId === page.pageId && row.appId === page.appId);
}

export async function uploadFacebookPhoto(page: { slug: string }, file: File) {
  if (!/^[a-z0-9-]{1,64}$/.test(page.slug)) throw new Error('Invalid brand');
  const { supabase } = await import('../lib/supabase');
  const extensions = new Map([['image/jpeg','jpg'],['image/png','png'],['image/webp','webp']]);
  const extension = extensions.get(file.type);
  if (!extension || !file.size || file.size > 8 * 1024 * 1024) throw new Error('Invalid photo');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const hash = Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
  const path = 'social/' + page.slug + '-' + Date.now() + '-' + hash + '.' + extension;
  const storage = supabase.storage.from('avatars');
  const { error } = await storage.upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error('Upload failed');
  return storage.getPublicUrl(path).data.publicUrl;
}

export async function facebookDestination(branchId: string, page: FacebookPage): Promise<PostDestination | null> {
  if (!allowsManualFacebook(page)) return null;
  const { bindings } = await fetchFacebookPublishingOptions(branchId, page.slug);
  const [b] = bindings;
  if (bindings.length !== 1 || !activeIdentity(b) || b.pageId !== page.pageId ||
      b.pageName !== page.pageName || b.appLabel !== page.appLabel || b.instagramId !== null) return null;
  return { branchId, bindingId: z.uuid().parse(b.id), page };
}

export function checkFacebookReview(result: unknown, target: PostDestination, draft: FacebookDraft): FacebookReview {
  const review = reviewSchema.parse(result);
  const { page } = target;
  if (review.pageId !== page.pageId || review.pageName !== page.pageName || review.appId !== page.appId ||
    review.caption !== draft.caption || review.imageUrl !== draft.imageUrl ||
    !(Date.parse(review.expiresAt) > Date.now())) throw new Error('Review mismatch');
  return review;
}

export function checkFacebookReceipt(result: unknown, pageId: string): string {
  const receipt = z.strictObject({ success: z.literal(true), postId: z.string().regex(/^[1-9]\d{0,29}_[1-9]\d{0,29}$/), pageId: z.literal(pageId) }).parse(result);
  if (!receipt.postId.startsWith(pageId + '_')) throw new Error('Receipt mismatch');
  return receipt.postId;
}

async function invoke(target: PostDestination, draft: FacebookDraft, review?: FacebookReview) {
  if (!allowsManualFacebook(target.page)) throw new Error('Manual publishing is unavailable for this Page.');
  const { supabase } = await import('../lib/supabase');
  const { data, error } = await supabase.functions.invoke('social-oauth', { body: {
    action: review ? 'sendFacebookPost' : 'prepareFacebookPost',
    platform: 'facebook', branchId: target.branchId, bindingId: target.bindingId,
    pageId: target.page.pageId, caption: draft.caption, imageUrl: draft.imageUrl,
    ...(review && { reviewId: review.reviewId, confirmed: true }),
  } });
  if (error) throw new Error('Facebook operation unavailable');
  return data;
}

export async function prepareFacebookPost(target: PostDestination, draft: FacebookDraft) {
  return checkFacebookReview(await invoke(target, draft), target, draft);
}

export async function sendFacebookPost(target: PostDestination, review: FacebookReview) {
  const draft = { caption: review.caption, imageUrl: review.imageUrl ?? null };
  checkFacebookReview(review, target, draft);
  return checkFacebookReceipt(await invoke(target, draft, review), target.page.pageId);
}
