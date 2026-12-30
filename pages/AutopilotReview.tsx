import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CalendarDays, History, Lock, Pause, Play, RefreshCw } from 'lucide-react';
import AutopilotReviewCard, { groupReviewItems, REVIEW_STATUS } from '../components/AutopilotReviewCard';
import {
  REVIEW_BRANDS, reviewAutopilot, type ReviewClient, type ReviewItem, type ReviewSnapshot,
} from '../services/autopilot/review.ts';

type StatusFilter = 'all' | ReviewItem['status'];
const filters: StatusFilter[] = ['all', 'pending', 'held', 'reviewed'];
const runTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
});

export default function AutopilotReview({ client = reviewAutopilot }: { client?: ReviewClient; key?: string } = {}) {
  const [snapshot, setSnapshot] = useState<ReviewSnapshot | null>(null);
  const [brand, setBrand] = useState('');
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
      if (action === 'prepare') setFeedback('Preparation complete. Existing drafts and decisions were preserved.');
      if (action === 'resume') setFeedback('Daily preparation resumed. Use Prepare today to fill any gaps now.');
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
    void run('snapshot');
    return () => { request.current = null; };
  }, [run]);

  function chooseDay(day?: string) {
    if (busy || !snapshot || (day && (day > snapshot.today || !/^\d{4}-\d{2}-\d{2}$/.test(day)))) return;
    setHistory(false);
    if (history) {
      setFilter('all');
      setBrand('');
    }
    void run('snapshot', day ? { day } : {});
  }

  function decide({ id, revision }: ReviewItem, status: ReviewItem['status']) {
    void run('decide', { id, revision, status });
  }

  const today = snapshot?.day === snapshot?.today;
  const drafts = snapshot?.items.filter(item => !brand || item.brand === brand) ?? [];
  const byStatus = (status: StatusFilter) => status === 'all' ? drafts : drafts.filter(item => item.status === status);
  const groups = groupReviewItems(byStatus(filter));

  return (
    <div className="tr-page mx-auto max-w-[1440px] space-y-5 pb-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-3">
            <span className="tr-label text-trellis-brand">Trellis Autopilot</span>
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-200 px-2 py-1 text-xs font-semibold text-slate-700">
              <Lock size={12} /> Publishing off
            </span>
          </div>
          <h1 className="tr-page-title">{history ? 'Run history' : 'Daily review'}</h1>
          <p className="mt-1 text-sm text-trellis-muted">
            {history ? 'Draft counts and current review decisions across all brands.' :
              'Check each caption against the artwork and source. Review decisions never schedule or publish posts.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {snapshot && <button type="button" className="tr-btn-ghost rounded-lg bg-white px-3 py-2" disabled={busy}
            onClick={() => { setHistory(!history); setFeedback(''); }}>
            {history ? <><CalendarDays size={16} /> Daily review</> : <><History size={16} /> Run history</>}
          </button>}
          <button type="button" className="tr-btn-ghost rounded-lg bg-white px-3 py-2" disabled={busy}
            onClick={() => void run('snapshot', retryDay.current ? { day: retryDay.current } : {})}>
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

      {snapshot && !history && <>
        <section aria-label="Daily plan" className="tr-card rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <input className="tr-input w-auto min-w-0 max-w-full rounded-lg" aria-label="Review date" type="date"
                value={snapshot.day} max={snapshot.today} disabled={busy}
                onChange={event => { if (event.target.value) chooseDay(event.target.value); }} />
              {!today && <button type="button" className="tr-btn-ghost rounded-lg px-3 py-2" disabled={busy}
                onClick={() => chooseDay()}>Today</button>}
              <select aria-label="Brand" className="tr-input w-auto min-w-0 max-w-full rounded-lg" value={brand}
                onChange={event => setBrand(event.target.value)}>
                <option value="">All brands</option>
                {Object.entries(REVIEW_BRANDS).map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
              </select>
            </div>
            {today && <div className="flex flex-wrap items-center gap-2">
              {!snapshot.paused && <button type="button" className="tr-btn-ghost rounded-lg px-3 py-2" disabled={busy}
                title="Fill missing drafts for all brands without replacing existing drafts" onClick={() => void run('prepare')}>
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
              : 'Daily preparation runs at ' + runTime.format(new Date(snapshot.today + 'T11:00:00Z')) +
                '. Prepare today fills missing drafts across all brands.'}
          </p>
          <div className="grid grid-cols-2 border-t border-trellis-line px-2 sm:flex" role="group" aria-label="Review status">
            {filters.map(status => (
              <button key={status} type="button" aria-pressed={filter === status} onClick={() => setFilter(status)}
                className={'tr-tab justify-center px-2 sm:px-4 ' + (filter === status ? 'tr-tab-active' : '')}>
                {status === 'all' ? 'All drafts' : REVIEW_STATUS[status]}
                <span className={'rounded-md px-2 py-0.5 text-xs ' + (status === filter ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100')}>
                  {byStatus(status).length}
                </span>
              </button>
            ))}
          </div>
        </section>
        {snapshot.notices.length > 0 && <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <AlertCircle size={18} className="shrink-0" />
          <ul className="space-y-1">{snapshot.notices.map(note => <li key={note}>{note}</li>)}</ul>
        </div>}
        <div role="status" className={feedback ? 'text-sm font-semibold text-emerald-800' : 'sr-only'}>
          {busy ? 'Updating daily review…' : feedback}
        </div>
        {groups.length === 0 && <div className="tr-empty rounded-2xl">
          {snapshot.items.length === 0 ? 'No drafts were prepared for this date.' :
            <button type="button" className="tr-btn-ghost rounded-lg" onClick={() => { setBrand(''); setFilter('all'); }}>
              No matching drafts · Clear filters
            </button>}
        </div>}
        {groups.map(items => <AutopilotReviewCard key={items[0].id} items={items} busy={busy} onDecide={decide} />)}
      </>}
    </div>
  );
}
