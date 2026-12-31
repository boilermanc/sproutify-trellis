import type { ProspectDraft } from '../../services/sweetwaterNightlyTypes.ts';
import type { SiteCapture } from './capture.ts';
import { createReport, type SkipReason } from './report.ts';

const trades = ['landscaping', 'painting', 'home improvement'];
export type Candidate = { website: string; category: string; rank: number };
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
  finish(night: string, result: Result): Promise<void>;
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
  if (!Array.isArray(rows) || rows.length > 1000) throw new Error('Invalid directory response');
  const sites = new Map<string, Candidate>();
  for (const row of rows) {
    if (!row || typeof row.website !== 'string' || !trades.includes(row.category)) continue;
    const url = URL.parse(row.website);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.port || url.username || url.password) continue;
    const domain = url.hostname.replace(/^www\./, '');
    if (domain.length > 253 || domain.startsWith('www.') ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) continue;
    const rank = [1, 2, 3].includes(row.rank) ? row.rank : 0;
    if (!sites.has(domain)) sites.set(domain, { website: 'https://' + url.hostname + '/', category: row.category, rank });
  }
  if (rows.length && !sites.size) throw new Error('No usable directory entries');
  return sites;
}

// Rotate within each directory evidence tier. Reserve room to find a published
// inbox even when a directory listing has no address or contact metadata.
function choose(night: string, sites: Map<string, Candidate>, allowed: Set<string>) {
  const day = Date.parse(night) / 86_400_000;
  const chosen: [string, Candidate][] = [];
  const fallback: [string, Candidate][] = [];
  const extra: [string, Candidate][] = [];
  const eligible = [...sites].filter(([domain]) => allowed.has(domain));
  for (const [rank, quota] of [[3, 4], [2, 8], [1, 16], [0, 12]]) {
    const group = eligible.filter(([, site]) => site.rank === rank);
    if (!group.length) continue;
    const start = (day * quota) % group.length;
    const rotated = [...group.slice(start), ...group.slice(0, start)];
    chosen.push(...rotated.slice(0, quota));
    fallback.push(...rotated.slice(quota, quota * 2));
    extra.push(...rotated.slice(quota * 2));
  }
  return chosen.concat(fallback, extra).slice(0, 80);
}

export async function runNight(night: string, queue: Queue, discover: () => Promise<unknown>,
  capture: (website: string) => Promise<SiteCapture>, onSkip?: (reason: SkipReason) => void): Promise<Result | null> {
  if (!await queue.claim(night)) return null;
  const result: Result = { checked: 0, failed: 0, added: 0, error: null };
  let stage: Failure = 'discovery_unavailable';
  try {
    const sites = shortlist(await discover());
    stage = 'queue_unavailable';
    const allowed = new Set(await queue.candidates(night, [...sites.keys()]));
    for (const [domain, site] of choose(night, sites, allowed)) {
      // Only extend an empty search. A complete network failure should stop early.
      if (result.checked === 40 && (result.added > 0 || result.failed === 40)) break;
      result.checked++;
      let snapshot: SiteCapture;
      try {
        snapshot = await capture(site.website);
      } catch {
        result.failed++;
        continue;
      }
      stage = 'worker_failed';
      const draft = createReport(snapshot, site.category, onSkip);
      if (!draft || draft.domain !== domain) continue;
      // A second suppression check and the cap are enforced atomically in the Hub.
      stage = 'queue_unavailable';
      if (await queue.add(night, draft)) result.added++;
      if (result.added === 5) break;
    }
    if (result.checked && result.failed === result.checked) result.error = 'capture_unavailable';
  } catch {
    result.error = stage;
  }
  await queue.finish(night, result);
  return result;
}
