import { supabase } from '../lib/supabase';
import type { NightlyItem, NightlyQueue, ReviewAction } from './sweetwaterNightlyTypes';
export type { NightlyItem, NightlyQueue, ReviewAction } from './sweetwaterNightlyTypes';

const failures: Record<string, string> = {
  discovery_unavailable: 'The business directory was unavailable. No new websites could be checked.',
  capture_unavailable: 'None of the selected websites could be read. Earlier reviews are still available.',
  queue_unavailable: 'The search lost access to the review queue. Some reports may be missing.',
  worker_failed: 'The search stopped early. Check the nightly workflow.',
};

export async function fetchNightlyQueue(): Promise<NightlyQueue> {
  const { data, error } = await supabase.rpc('sw_nightly_queue');
  if (error || !Array.isArray(data?.items) || !('run' in data)) {
    throw new Error('Could not load local prospects. Check owner access and refresh.');
  }
  const { run, items } = data as NightlyQueue;
  if (run?.error) run.error = Object.hasOwn(failures, run.error) ? failures[run.error] : failures.worker_failed;
  return { run, items };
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
