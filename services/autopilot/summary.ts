import type { Job } from './types.ts';
import type { ContentPost } from '../contentIntelligenceRegistry.ts';

// Preserve the Content Intelligence topic → task → draft relationship.
// Even a confirmed fixture has no canonical URL, publication or provider ID.
export function contentDraft(job: Job): ContentPost | null {
  if (!job.creative) return null;
  const { brand, channel, topicId, question, source, card } = job.creative;
  const task = `autopilot_${brand}_${job.day}_${job.slot + 1}`;
  return {
    project_id: brand, post_id: `${task}_${channel}`, task_id: task, topic_id: topicId,
    platform: channel, title: card.statement ?? question, primary_query: question,
    notes: source.path, status: 'draft', canonical_url: '', published_at: '', source_branch: '',
  };
}

// A mock receipt never enters Post Performance or the published Content
// Intelligence registry. Missing provider metrics must stay unknown.
export function summarize(jobs: Job[]) {
  const count = (stage: Job['stage']) => jobs.filter(job => job.stage === stage).length;
  return {
    ideas: new Set(jobs.filter(job => job.creative).map(job => job.brand + '/' + job.creative!.topicId)).size,
    outputs: jobs.filter(job => job.creative).length,
    ready: count('ready'),
    held: count('held'),
    failed: count('failed'),
    uncertain: count('needs_review'),
    confirmed: count('confirmed'),
    costCents: jobs.reduce((total, job) => total + job.costCents, 0),
    liveMetrics: null,
  };
}
