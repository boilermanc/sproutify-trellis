import type { ProspectDraft } from '../../services/sweetwaterNightlyTypes.ts';
import type { SiteCapture } from './capture.ts';
import { createReport, type SkipReason } from './report.ts';

const trades = ['landscaping', 'painting', 'home improvement'] as const;
const nightlyLimit = 5;
export type Outcome = {
  domain: string;
  category: typeof trades[number];
  reason: SkipReason | 'excluded' | 'unavailable' | 'duplicate' | 'queued' | 'incomplete';
};
type Candidate = Outcome & { website: string };
type Failure = 'discovery_unavailable' | 'capture_unavailable' | 'queue_unavailable' | 'worker_failed';
export interface Result {
  checked: number;
  added: number;
  failed: number;
  error: Failure | null;
}

export interface Queue {
  claim(night: string): Promise<boolean>;
  candidates(night: string, domains: string[]): Promise<string[]>;
  add(night: string, item: ProspectDraft): Promise<boolean>;
  finish(night: string, result: Result, outcomes: Outcome[]): Promise<void>;
}

// A late run belongs to the previous evening even across DST or a year boundary.
export function evening(now: Date): string | null {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit',
    year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(now);
  const { year, month, day, hour } = Object.fromEntries(parts.map(p => [p.type, Number(p.value)]));
  if (hour >= 6 && hour < 21) return null;
  return new Date(Date.UTC(year, month - 1, hour < 6 ? day - 1 : day)).toISOString().slice(0, 10);
}

// The directory supplies leads only. Never use its text, inboxes or paths as evidence.
function shortlist(rows: unknown) {
  if (!Array.isArray(rows)) throw new Error('Invalid directory response');
  const sites = new Map<string, Candidate>();
  // Enforce the budget before validation or exclusions, even if discovery over-returns.
  for (const row of rows.slice(0, nightlyLimit)) {
    if (!row || typeof row.website !== 'string' || !trades.includes(row.category)) continue;
    const url = URL.parse(row.website);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.port || url.username || url.password) continue;
    const domain = url.hostname.replace(/^www\./, '');
    if (domain.length > 253 || domain.startsWith('www.') ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) continue;
    if (!sites.has(domain)) sites.set(domain, {
      domain, website: 'https://' + url.hostname + '/', category: row.category, reason: 'incomplete',
    });
  }
  if (rows.length && !sites.size) throw new Error('No usable directory entries');
  return [...sites.values()];
}

export async function runNight(night: string, queue: Queue, discover: (night: string, limit: number) => Promise<unknown>,
  capture: (website: string) => Promise<SiteCapture>, onSkip?: (reason: SkipReason) => void): Promise<Result | null> {
  if (!await queue.claim(night)) return null;
  const result: Result = { checked: 0, failed: 0, added: 0, error: null };
  let sites: Candidate[] = [];
  let stage: Failure = 'discovery_unavailable';
  try {
    sites = shortlist(await discover(night, nightlyLimit));
    stage = 'queue_unavailable';
    const allowed = new Set(await queue.candidates(night, sites.map(site => site.domain)));
    // Preserve known exclusions even if processing an earlier site fails.
    for (const site of sites) if (!allowed.has(site.domain)) site.reason = 'excluded';
    for (const site of sites) {
      if (site.reason === 'excluded') continue;
      result.checked++;
      let snapshot: SiteCapture;
      try {
        snapshot = await capture(site.website);
      } catch {
        site.reason = 'unavailable';
        result.failed++;
        continue;
      }
      stage = 'worker_failed';
      const draft = createReport(snapshot, site.category, reason => {
        site.reason = reason;
        onSkip?.(reason);
      });
      if (!draft) continue;
      if (draft.domain !== site.domain) {
        site.reason = 'invalid';
        continue;
      }
      // A second suppression check and the cap are enforced atomically in the Hub.
      stage = 'queue_unavailable';
      const added = await queue.add(night, draft);
      site.reason = added ? 'queued' : 'duplicate';
      if (added) result.added++;
    }
    if (result.checked && result.failed === result.checked) result.error = 'capture_unavailable';
  } catch {
    result.error = stage;
  }
  await queue.finish(night, result, sites.map(({ domain, category, reason }) => ({ domain, category, reason })));
  return result;
}
