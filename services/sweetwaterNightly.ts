import { supabase } from '../lib/supabase';
import { manualReasons, type ManualProspect, type NightlyItem, type NightlyQueue, type ResolveAction, type ReviewAction } from './sweetwaterNightlyTypes';
export type { ManualProspect, NightlyItem, NightlyQueue, ResolveAction, ReviewAction } from './sweetwaterNightlyTypes';

const failures: Record<string, string> = {
  discovery_unavailable: 'The business directory was unavailable. No new websites could be checked.',
  capture_unavailable: 'Trellis couldn’t read any of these websites. Check Needs Review for possible website issues.',
  queue_unavailable: 'The search lost access to the review queue. Some reports may be missing.',
  worker_failed: 'The search stopped early. Check the nightly workflow.',
};

function validManualProspect(row: ManualProspect) {
  return row && typeof row.domain === 'string' && row.domain.length <= 253 && !row.domain.startsWith('www.') &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(row.domain) &&
    manualReasons.includes(row.reason) && ['landscaping', 'painting', 'home improvement'].includes(row.category) &&
    typeof row.night === 'string' && /^\d{4}-\d\d-\d\d$/.test(row.night) && Number.isFinite(Date.parse(row.night));
}

// The directory can return a reserved host that the capture worker refuses to open.
// Keep the review available without inviting the owner to visit that host.
export function manualWebsite(item: ManualProspect): string | null {
  if (!validManualProspect(item) || /\.(?:localhost|internal|local|invalid|test|example|lan|arpa|onion|alt)$/.test(item.domain)) return null;
  return `https://${item.domain}/`;
}

export async function fetchNightlyQueue(): Promise<NightlyQueue> {
  const { data, error } = await supabase.rpc('sw_nightly_queue');
  if (error || !Array.isArray(data?.items) || !('run' in data)) {
    throw new Error('Could not load local prospects. Check owner access and refresh.');
  }
  const { run, items, needsReview = [] } = data as NightlyQueue;
  if (run?.error) run.error = Object.hasOwn(failures, run.error) ? failures[run.error] : failures.worker_failed;
  if (!Array.isArray(needsReview) || !needsReview.every(validManualProspect)) {
    throw new Error('Could not verify the websites in Needs Review. Refresh to try again.');
  }
  needsReview.sort((a, b) => Number(b.reason === 'unavailable') - Number(a.reason === 'unavailable') ||
    b.night.localeCompare(a.night));
  return { run, items, needsReview };
}

export async function resolveManualProspect(item: ManualProspect, action: ResolveAction): Promise<void> {
  const { error } = await supabase.rpc('sw_nightly_resolve', {
    p_night: item.night, p_domain: item.domain, p_action: action,
  });
  if (error) throw new Error('Could not update this website. Refresh to see its current status.');
}

export async function reviewNightlyItem(
  item: NightlyItem, action: ReviewAction, subject: string, body: string,
): Promise<void> {
  if (action === 'approve' && (item.status !== 'pending' || subject !== item.subject || body !== item.body)) {
    throw new Error('Save changes and review the saved draft before approving.');
  }
  const { error } = await supabase.rpc('sw_nightly_review', {
    p_id: item.id, p_revision: item.revision, p_action: action, p_subject: subject, p_body: body,
  });
  if (error) throw new Error('Could not update the review. Refresh to check for a newer version or a suppressed business.');
}
