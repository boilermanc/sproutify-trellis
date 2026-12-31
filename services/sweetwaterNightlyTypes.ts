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
}
