import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CalendarDays, History, Lock, Pause, Play, RefreshCw } from 'lucide-react';
import AutopilotReviewCard, { groupReviewItems, REVIEW_STATUS } from '../components/AutopilotReviewCard';
import AutopilotBatch from '../components/AutopilotBatch';
import { AgencyComparison, AgencySummary, WhyThisPost } from '../components/AutopilotAgency';
import { agencySnapshot, checkedAgency, type AgencyClient, type AgencySnapshot } from '../services/autopilot/agency.ts';
import { walkthroughFor, walkthroughPreview } from '../services/autopilot/frontage.ts';
import { SERIES_TITLE } from '../services/autopilot/frontageIssues.ts';
import {
  REVIEW_BRANDS, reviewAutopilot, reviewOrigin, type ReviewClient, type ReviewItem, type ReviewSnapshot,
} from '../services/autopilot/review.ts';

type StatusFilter = 'all' | ReviewItem['status'];
type OriginFilter = 'all' | ReturnType<typeof reviewOrigin>;
const filters: StatusFilter[] = ['all', 'pending', 'held', 'reviewed'];
const origins: OriginFilter[] = ['all', 'fresh', 'library'];
const originLabels = { all: 'All sources', fresh: 'Discovery', library: 'Library' };
const runTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
});

// Origin counts cover the selected brand. Status counts narrow to the chosen
// origin. Count individual channel drafts, even when they share artwork.
export function reviewSelection(items: ReviewItem[], brand: string, origin: OriginFilter, status: StatusFilter) {
  const originCounts = { all: 0, fresh: 0, library: 0 };
  const statusCounts = { all: 0, pending: 0, reviewed: 0, held: 0 };
  const visible = items.filter(item => {
    if (brand && item.brand !== brand) return false;
    const source = reviewOrigin(item);
    originCounts.all++;
    originCounts[source]++;
    if (origin !== 'all' && origin !== source) return false;
    statusCounts.all++;
    statusCounts[item.status]++;
    return status === 'all' || status === item.status;
  });
  return { originCounts, statusCounts, groups: groupReviewItems(visible) };
}

function NextWalkthrough({ snapshot }: { snapshot: ReviewSnapshot }) {
  const [open, setOpen] = useState(false);
  // Use the full day's plan so filtering out a held issue cannot bring its preview back.
  const preview = useMemo(() => snapshot.items.some(item => walkthroughFor(item, snapshot.day))
    ? null : walkthroughPreview(snapshot.day), [snapshot]);
  if (!preview) return null;
  return (
    <details className="rounded-2xl border border-sky-200 bg-sky-50"
      onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer rounded-2xl p-4 text-sm font-semibold text-trellis-brand">
        {SERIES_TITLE} · Preview Monday’s walkthrough · <time dateTime={preview.day}>{dateFormat.format(new Date(preview.day))}</time>
        <span className="mt-1 block font-normal text-trellis-muted">Read only · Outside the daily plan</span>
      </summary>
      {open && <AutopilotReviewCard preview day={preview.day} items={[preview.item]} />}
    </details>
  );
}

export default function AutopilotReview({
  client = reviewAutopilot,
  agencyClient = client === reviewAutopilot ? agencySnapshot : undefined,
}: { client?: ReviewClient; agencyClient?: AgencyClient; key?: string } = {}) {
  const [snapshot, setSnapshot] = useState<ReviewSnapshot | null>(null);
  const [report, setReport] = useState<{ review: ReviewSnapshot; data: AgencySnapshot | null; failed: boolean } | null>(null);
  const [comparing, setComparing] = useState(false);
  const [brand, setBrand] = useState('');
  const [origin, setOrigin] = useState<OriginFilter>('all');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const request = useRef<symbol | null>(null);
  const retryDay = useRef<string | undefined>(undefined);

  const run = useCallback(async (action: Parameters<ReviewClient>[0], data: Parameters<ReviewClient>[1] = {}) => {
    if (request.current) return;
    const token = Symbol();
    request.current = token;
    setBusy(true);
    setError('');
    setFeedback('');
    if (action === 'snapshot') retryDay.current = data.day;
    try {
      const result = await client(action, data);
      if (request.current !== token) return;
      setSnapshot(result);
      retryDay.current = result.day === result.today ? undefined : result.day;
      if (action === 'prepare') setFeedback('Library check complete. Existing drafts and decisions were preserved.');
      if (action === 'resume') setFeedback('Daily preparation resumed. Prepare today can fill gaps from the library.');
      if (action === 'decide' && data.status) setFeedback('Draft saved as ' + REVIEW_STATUS[data.status].toLowerCase() + '.');
    } catch (err) {
      if (request.current !== token) return;
      // A stale revision or an interrupted write requires a fresh snapshot before any further decisions.
      setSnapshot(null);
      setError(err instanceof Error && [
        'This draft has changed. Refresh before reviewing it again.',
        'Sign in with an active Trellis owner or administrator account.',
        'The daily plan could not be verified. Refresh to check its contents.',
      ].includes(err.message) ? err.message : 'Trellis could not confirm the review state. Refresh before trying again.');
    } finally {
      if (request.current === token) {
        request.current = null;
        setBusy(false);
      }
    }
  }, [client]);

  useEffect(() => {
    setSnapshot(null);
    setComparing(false);
    void run('snapshot');
    return () => { request.current = null; };
  }, [run]);

  // An optional editorial read must never replace the authoritative daily
  // snapshot, including when its response arrives after a date change.
  useEffect(() => {
    if (!snapshot || !agencyClient) return;
    let active = true;
    async function read(review: ReviewSnapshot, load: AgencyClient) {
      try {
        const data = checkedAgency(review, await load(review.day));
        if (active) setReport({ review, data, failed: false });
      } catch {
        if (active) setReport({ review, data: null, failed: true });
      }
    }
    void read(snapshot, agencyClient);
    return () => { active = false; };
  }, [snapshot, agencyClient]);

  function clearFilters() {
    setBrand('');
    setOrigin('all');
    setFilter('all');
  }

  function chooseDay(day?: string) {
    if (busy || !snapshot || (day && (day > snapshot.today || !/^\d{4}-\d{2}-\d{2}$/.test(day)))) return;
    setHistory(false);
    if (history) clearFilters();
    void run('snapshot', day ? { day } : {});
  }

  function decide({ id, revision }: ReviewItem, status: ReviewItem['status']) {
    void run('decide', { id, revision, status });
  }

  const today = snapshot?.day === snapshot?.today;
  const currentReport = report?.review === snapshot ? report : null;
  const agency = currentReport?.data;
  const dailyAgency = agency?.mode === 'daily';
  const brandFilter = (
    <select aria-label="Brand" className="tr-input w-auto min-w-0 max-w-full rounded-lg" value={brand}
      onChange={event => setBrand(event.target.value)}>
      <option value="">All brands</option>
      {Object.entries(REVIEW_BRANDS).map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
    </select>
  );
  const { groups, originCounts, statusCounts } = reviewSelection(snapshot?.items ?? [], brand, origin, filter);

  return (
    <div className="tr-page mx-auto max-w-[1440px] space-y-5 pb-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-3">
            <span className="tr-label text-trellis-brand">Trellis Autopilot</span>
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-200 px-2 py-1 text-xs font-semibold text-slate-700">
              <Lock size={12} /> {comparing ? 'Read only' : snapshot ? 'Batch approval required' : 'Publishing off without approval'}
            </span>
          </div>
          <h1 className="tr-page-title">{comparing ? 'Compare drafts' : history ? 'Run history' : 'Daily review'}</h1>
          <p className="mt-1 text-sm text-trellis-muted">
            {comparing ? 'The original morning drafts and review decisions stay unchanged. Comparison drafts cannot be published.'
              : history ? 'Draft counts and current review decisions across all brands.' :
              'Check each caption against the artwork and source. Review decisions never schedule or publish posts.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {comparing ? <button type="button" className="tr-btn-ghost rounded-lg bg-white px-3 py-2"
            onClick={() => setComparing(false)}><CalendarDays size={16} /> Back to daily review</button>
            : snapshot && <button type="button" className="tr-btn-ghost rounded-lg bg-white px-3 py-2" disabled={busy}
            onClick={() => { setHistory(!history); setFeedback(''); }}>
            {history ? <><CalendarDays size={16} /> Daily review</> : <><History size={16} /> Run history</>}
          </button>}
          <button type="button" className="tr-btn-ghost rounded-lg bg-white px-3 py-2" disabled={busy}
            onClick={() => void run('snapshot', comparing && snapshot ? { day: snapshot.day }
              : retryDay.current ? { day: retryDay.current } : {})}>
            <RefreshCw size={16} className={busy ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </header>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">{error}</p>}
      {!snapshot && busy && <p role="status" className="tr-empty rounded-xl">Loading drafts…</p>}
      {snapshot && history && (
        <section aria-label="Runs" className="tr-card divide-y divide-slate-200 rounded-2xl">
          {snapshot.history.length === 0 && <p className="tr-empty rounded-2xl">No preparation runs yet.</p>}
          {snapshot.history.map(row => (
            <button type="button" key={row.day} disabled={busy} onClick={() => chooseDay(row.day)}
              className="grid w-full grid-cols-2 gap-2 p-4 text-left text-sm hover:bg-slate-50 sm:grid-cols-5 sm:items-center">
              <time className="col-span-2 font-semibold text-trellis-brand underline underline-offset-4 sm:col-span-1" dateTime={row.day}>
                {dateFormat.format(new Date(row.day))}
              </time>
              <span>{row.total} total</span>
              <span>{row.total - row.reviewed - row.held} pending</span>
              <span className="text-amber-800">{row.held} on hold</span>
              <span className="text-emerald-800">{row.reviewed} reviewed</span>
            </button>
          ))}
        </section>
      )}

      {snapshot && !history && currentReport?.failed && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
        Editorial details unavailable. Refresh to check again.
      </p>}
      {snapshot && !history && agency && <AgencySummary agency={agency}
        compare={comparing || busy ? undefined : () => setComparing(true)} />}
      {snapshot && comparing && <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <time className="font-semibold" dateTime={snapshot.day}>{dateFormat.format(new Date(snapshot.day))}</time>
          {brandFilter}
        </div>
        {agency ? <AgencyComparison snapshot={snapshot} brand={brand} agency={agency} />
          : !currentReport?.failed && <p role="status" className="tr-empty rounded-lg">
            {currentReport ? 'No comparison for this date.' : 'Loading comparison…'}
          </p>}
      </>}
      {snapshot && !history && !comparing && <>
        {client === reviewAutopilot && <AutopilotBatch snapshot={snapshot} busy={busy || !!error} />}
        <section aria-label="Daily plan" className="tr-card rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <input className="tr-input w-auto min-w-0 max-w-full rounded-lg" aria-label="Review date" type="date"
                value={snapshot.day} max={snapshot.today} disabled={busy}
                onChange={event => { if (event.target.value) chooseDay(event.target.value); }} />
              {!today && <button type="button" className="tr-btn-ghost rounded-lg px-3 py-2" disabled={busy}
                onClick={() => chooseDay()}>Today</button>}
              {brandFilter}
            </div>
            {today && <div className="flex flex-wrap items-center gap-2">
              {!snapshot.paused && !dailyAgency && <button type="button" className="tr-btn-ghost rounded-lg px-3 py-2"
                disabled={busy || (!!agencyClient && !currentReport)}
                title="Fill missing drafts for all brands from the library only" onClick={() => void run('prepare')}>
                Prepare today
              </button>}
              <button type="button" className="tr-btn-ghost rounded-lg px-3 py-2" disabled={busy}
                onClick={() => void run(snapshot.paused ? 'resume' : 'pause')}>
                {snapshot.paused ? <><Play size={15} /> Resume preparation</> : <><Pause size={15} /> Pause preparation</>}
              </button>
            </div>}
          </div>
          <p className={'px-4 pb-3 text-sm ' + (snapshot.paused ? 'font-semibold text-amber-800' : 'text-trellis-muted')}>
            {!today ? 'Viewing a past date. Select Today to manage preparation.'
              : snapshot.paused ? 'Preparation paused for all brands. You can still review existing drafts.'
              : dailyAgency ? 'The library does not fill gaps from an editorial run. Check any holds above.'
              : 'When enabled, discovery starts at ' + runTime.format(new Date(snapshot.today + 'T10:30:00Z')) +
                '. The library fills gaps at ' + runTime.format(new Date(snapshot.today + 'T11:00:00Z')) +
                '. Prepare today uses only the library across all brands.'}
          </p>
          <div className="flex flex-col gap-2 border-t border-trellis-line px-2 pt-2 xl:flex-row xl:items-end xl:justify-between">
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 sm:flex xl:mb-2" role="group" aria-label="Draft source">
              {origins.map(value => (
                <button key={value} type="button" aria-pressed={origin === value} onClick={() => setOrigin(value)}
                  className={'min-h-11 rounded-md px-1 text-xs font-semibold sm:px-3 sm:text-sm ' +
                    (origin === value ? 'bg-trellis-brand text-white' : 'text-slate-700 hover:bg-white')}>
                  {originLabels[value]} <span className="tabular-nums">{originCounts[value]}</span>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 sm:flex" role="group" aria-label="Review status">
              {filters.map(status => (
                <button key={status} type="button" aria-pressed={filter === status} onClick={() => setFilter(status)}
                  className={'tr-tab justify-center px-2 sm:px-3 ' + (filter === status ? 'tr-tab-active' : '')}>
                  {status === 'all' ? 'All statuses' : REVIEW_STATUS[status]}
                  <span className={'rounded-md px-2 py-0.5 text-xs ' + (status === filter ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100')}>
                    {statusCounts[status]}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>
        {snapshot.notices.length > 0 && <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <AlertCircle size={18} className="shrink-0" />
          <ul className="space-y-1">{snapshot.notices.map(note => <li key={note}>{note}</li>)}</ul>
        </div>}
        <div role="status" className={feedback ? 'text-sm font-semibold text-emerald-800' : 'sr-only'}>
          {busy ? 'Updating daily review…' : feedback}
        </div>
        {today && brand === 'frontageiq' && <NextWalkthrough snapshot={snapshot} />}
        {groups.length === 0 && <div className="tr-empty rounded-2xl">
          {snapshot.items.length === 0 ? 'No drafts were prepared for this date.' :
            <button type="button" className="tr-btn-ghost rounded-lg" onClick={clearFilters}>
              No matching drafts · Clear filters
            </button>}
        </div>}
        {groups.map(items => {
          const trace = dailyAgency && reviewOrigin(items[0]) === 'fresh' ? agency.traces[items[0].brand] : null;
          return <AutopilotReviewCard key={items[0].id} day={snapshot.day}
            items={items} busy={busy} onDecide={decide}>
            {trace && !('hold' in trace) && <WhyThisPost trace={trace} />}
          </AutopilotReviewCard>;
        })}
      </>}
    </div>
  );
}
