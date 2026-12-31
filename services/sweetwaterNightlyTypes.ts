// Only first-party observations and a proposed message cross the worker boundary.
// Raw HTML, provider data and page visitors' personal details stay out of the queue.
export interface ProspectDraft {
  name: string;
  domain: string;
  category: string;
  email: string;
  website: string;
  contactUrl: string;
  capturedAt: string;
  summary: string;
  findings: { title: string; evidence: string; why: string; fix: string }[];
  subject: string;
  body: string;
}

export interface NightlyItem extends ProspectDraft {
  id: string;
  night: string;
  revision: number;
  status: 'pending' | 'approved' | 'dismissed' | 'suppressed';
}

export type ReviewAction = 'save' | 'approve' | 'dismiss' | 'suppress';
export type ResolveAction = 'dismiss' | 'suppress';

// A manual check has no recipient, draft, or approval state.
export const manualReasons = ['unavailable', 'invalid', 'franchise', 'area', 'inbox', 'ownership', 'name'] as const;
export interface ManualProspect {
  night: string;
  domain: string;
  category: 'landscaping' | 'painting' | 'home improvement';
  reason: typeof manualReasons[number];
}

export interface NightlyQueue {
  run: {
    night: string;
    status: 'running' | 'completed' | 'failed';
    checked: number;
    failed: number;
    added: number;
    error: string | null;
  } | null;
  items: NightlyItem[];
  needsReview: ManualProspect[];
}
