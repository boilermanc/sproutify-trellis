import type { CardConcept, NewScheduledPost } from '../../types';

export type Brand = 'atlurbanfarms' | 'rekkrd' | 'rejoice';
export type Channel = 'facebook' | 'instagram';
export const BRANDS: Brand[] = ['atlurbanfarms', 'rekkrd', 'rejoice'];
export const CHANNELS: Channel[] = ['facebook', 'instagram'];
export const BRAND_NAMES: Record<Brand, string> = {
  atlurbanfarms: 'ATL Urban Farms', rekkrd: 'Rekkrd', rejoice: 'Rejoice',
};
export const MAX_ATTEMPTS = 3;

export interface Account {
  brand: Brand;
  channel: Channel;
  id: string;
  connected: boolean;
  expiresAt: string;
  requiresApproval: boolean;
}

export interface Creative {
  brand: Brand;
  channel: Channel;
  question: string;
  caption: string;
  card: CardConcept;
  source: { title: string; path: string; evidence: string };
  topicId: string;
}

export interface Job {
  id: string;
  day: string;
  slot: number;
  brand: Brand;
  channel: Channel;
  accountId: string;
  stage: 'plan' | 'research' | 'generate' | 'review' | 'ready' | 'held' |
    'scheduled' | 'dispatch' | 'confirmed' | 'failed' | 'needs_review';
  creative?: Creative;
  reasons: string[];
  approved: boolean;
  costCents: number;
  attempts: number;
  receipt?: string;
  post?: NewScheduledPost;
  scheduledOffsetMinutes?: number; // Date.getTimezoneOffset() at the dispatched slot
}

export interface Settings {
  enabled: boolean;
  routes: Record<string, boolean>;
  limit: number;
  budgetCents: number;
}

export interface State extends Settings {
  jobs: Job[];
  history: { at: string; message: string; jobId?: string }[];
}

export type Action =
  | ({ type: 'configure' } & Settings)
  | { type: 'prepare'; day: string }
  | { type: 'dispatch'; day: string; outcome: 'success' | 'failure' | 'ambiguous' }
  | { type: 'approve' | 'hold' | 'retry' | 'reconcile'; id: string };

export interface Snapshot {
  revision: number;
  state: State;
}
