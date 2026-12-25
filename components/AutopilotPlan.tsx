import { useEffect, useRef, useState } from 'react';
import { BookOpen, CalendarCheck, Check, Facebook, Instagram, Play, SlidersHorizontal } from 'lucide-react';
import { CARD_SIZE, drawCard } from '../utils/cardRenderer';
import { accounts } from '../services/autopilot/accounts';
import { BRANDS, BRAND_NAMES as names, MAX_ATTEMPTS, type Brand, type Job, type State, type Action, type Settings } from '../services/autopilot/types';
import { contentDraft, summarize } from '../services/autopilot/summary';

const primary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600';
const secondary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const field = 'block min-h-11 max-w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800';
type Decide = (action: Action) => Promise<boolean>;

function settings({ enabled, limit, routes, budgetCents }: State): Settings {
  return { enabled, limit, routes, budgetCents };
}

function Controls({ state, decide, onClose }: { key?: string; state: State; decide: Decide; onClose: () => void }) {
  const [draft, set] = useState(() => settings(state));
  const selected = Object.values(draft.routes).filter(Boolean).length;
  return <form className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" onSubmit={async event => {
    event.preventDefault();
    if (await decide({ type: 'configure', ...draft, enabled: true })) onClose();
  }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold text-slate-900">Choose simulation accounts</h3>
      <button type="button" className="min-h-11 text-sm font-bold text-emerald-800 underline" onClick={() =>
        set({ ...draft, routes: Object.fromEntries(accounts.map(a => [a.id, selected !== accounts.length])) })}>
        {selected === accounts.length ? 'Clear selection' : 'Select all six fixtures'}
      </button>
    </div>
    <div className="mt-2 grid gap-3 md:grid-cols-3">
      {BRANDS.map(brand => <fieldset key={brand} className="min-w-0 rounded-xl border border-slate-200 px-3 pb-2">
        <legend className="px-1 text-sm font-bold">{names[brand]}</legend>
        {accounts.filter(a => a.brand === brand).map(a => <label key={a.id} className="flex min-h-11 cursor-pointer items-center gap-3">
          <input type="checkbox" className="h-5 w-5 shrink-0 accent-emerald-700" checked={!!draft.routes[a.id]}
            aria-label={names[brand] + ' ' + a.channel} onChange={e => set({ ...draft, routes: { ...draft.routes, [a.id]: e.target.checked } })} />
          <span className="min-w-0"><span className="block text-sm font-semibold capitalize">{a.channel}</span>
          <span className="block break-all font-mono text-[11px] text-slate-600">{a.id}</span></span>
        </label>)}
      </fieldset>)}
    </div>
    <div className="mt-4 flex flex-wrap items-end gap-4">
      <label className="text-xs font-bold">Daily ideas per brand
        <select className={field + ' mt-1 w-full'} value={draft.limit} onChange={e => set({ ...draft, limit: Number(e.target.value) })}>
          {[1, 2, 3].map(n => <option key={n}>{n}</option>)}
        </select>
      </label>
      <label className="text-xs font-bold">Daily cap per brand (¢)
        <input required type="number" min={0} max={10000} step={1} className={field + ' mt-1 w-40'} value={Number.isNaN(draft.budgetCents) ? '' : draft.budgetCents}
          onChange={e => set({ ...draft, budgetCents: e.target.valueAsNumber })} />
      </label>
      <button className={primary} disabled={!selected}><Play size={15} />{state.enabled ? 'Save settings' : 'Enable simulation'}</button>
      {(state.enabled || state.jobs.length > 0) && <button type="button" className={secondary} onClick={onClose}>Cancel</button>}
    </div>
    <p className="mt-3 text-xs leading-5 text-slate-600">Up to {selected * draft.limit} outputs daily. Facebook costs 2¢ and Instagram costs 3¢ in this simulation. Saving settings starts no schedule.</p>
  </form>;
}

function Artwork({ job }: { job: Job }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const card = job.creative!.card;
  useEffect(() => {
    const context = ref.current?.getContext('2d');
    if (context) drawCard(context, card, CARD_SIZE.width, CARD_SIZE.height);
  }, [card]);
  return <canvas ref={ref} {...CARD_SIZE} role="img" aria-label={[card.logoText, card.eyebrow, card.statement].join(' · ')}
    className="mx-auto block aspect-[4/5] w-full max-w-64 rounded-xl ring-1 ring-black/5" />;
}

function Output({ job, decide, enabled }: { key?: string; job: Job; decide: Decide; enabled: boolean }) {
  const Icon = job.channel === 'facebook' ? Facebook : Instagram;
  const action = job.stage === 'ready' ? 'hold' : job.stage === 'held' ? 'approve' :
    job.stage === 'needs_review' ? 'reconcile' : job.stage === 'failed' && job.attempts < MAX_ATTEMPTS ? 'retry' : null;
  const labels = { hold: 'Hold', approve: job.creative ? 'Approve & recheck' : 'Recheck', retry: 'Queue retry', reconcile: 'Reconcile receipt' };
  return <section className="flex min-w-0 flex-col gap-2" aria-label={names[job.brand] + ' ' + job.channel + ' output ' + (job.slot + 1)}>
    <div className="flex flex-wrap items-center gap-2">
      <Icon size={17} aria-hidden="true" /><h4 className="font-bold capitalize">{job.channel}</h4>
      <span className={'rounded-md px-2 py-1 text-xs font-semibold capitalize ' +
        (['ready', 'confirmed'].includes(job.stage) ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>
        {job.stage === 'confirmed' ? 'Simulated receipt' : job.stage.replace('_', ' ')}
      </span>
    </div>
    <p className="break-all font-mono text-[11px] text-slate-600">{job.accountId} · {job.costCents}¢</p>
    {job.creative && <p className="whitespace-pre-line text-sm leading-6 text-slate-800">{job.creative.caption}</p>}
    {job.reasons.map(reason => <p key={reason} className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{reason}</p>)}
    {job.post && <p className="text-xs text-slate-600">Simulated slot · {new Date(job.post.scheduled_for).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · Attempt {job.attempts}</p>}
    {job.receipt && <p className="break-all font-mono text-[11px] text-emerald-800">{job.receipt}</p>}
    {action && <button type="button" className={secondary + ' mt-auto self-start'} disabled={!enabled && action !== 'hold'}
      onClick={() => decide({ type: action, id: job.id })}>{labels[action]}</button>}
    {job.stage === 'failed' && !action && <p className="text-sm text-amber-900">Retry limit reached. Investigate the failed delivery.</p>}
  </section>;
}

function Idea({ jobs, decide, enabled }: { key?: string; jobs: Job[]; decide: Decide; enabled: boolean }) {
  const first = jobs.find(j => j.creative);
  const creative = first?.creative;
  return <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <p className="text-xs font-bold uppercase tracking-widest text-emerald-800">{names[jobs[0].brand]} · Idea {jobs[0].slot + 1}</p>
    <h3 className="mt-2 text-lg font-bold leading-snug tracking-tight">{creative?.question ?? 'Preparation on hold'}</h3>
    <div className="mt-4 grid gap-5 sm:grid-cols-[minmax(150px,22%)_minmax(0,1fr)]">
      {first && <Artwork job={first} />}
      <div className={'grid min-w-0 gap-6 xl:grid-cols-2 ' + (first ? '' : 'sm:col-span-2')}>
        {jobs.map(job => <Output key={job.id} job={job} enabled={enabled} decide={decide} />)}
      </div>
    </div>
    {creative && <details className="mt-4 border-t border-slate-100 pt-2 text-sm text-slate-700">
      <summary className="min-h-10 cursor-pointer py-2 font-semibold"><BookOpen className="mx-1 inline" size={15} />Source evidence · {creative.source.title}</summary>
      <p className="my-2">{creative.source.evidence}</p>
      <p className="break-all font-mono text-xs">{creative.source.path}</p>
      <p className="mt-2 break-words text-xs">Content Intelligence · {creative.topicId} · Card Studio · 1080 × 1350 · offline source snapshot</p>
      {jobs.map(job => <p key={job.id} className="mt-1 break-all font-mono text-xs">{contentDraft(job)?.post_id}</p>)}
    </details>}
  </article>;
}

export default function AutopilotPlan({ state, day, setDay, decide }: {
  key?: string; state: State; day: string; setDay: (day: string) => void; decide: Decide;
}) {
  const [editing, setEditing] = useState(!state.enabled && !state.jobs.length);
  const [outcome, setOutcome] = useState<'success' | 'failure' | 'ambiguous'>('success');
  const [brand, setBrand] = useState<Brand | 'all'>('all');
  const jobs = state.jobs.filter(j => j.day === day);
  const totals = summarize(jobs);
  const routes = Object.values(state.routes).filter(Boolean).length;
  const groups = new Map<string, Job[]>();
  for (const job of jobs) {
    if (brand !== 'all' && job.brand !== brand) continue;
    const key = job.brand + '/' + job.slot;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(job);
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-2xl font-bold tracking-tight">Daily plan</h2>
        <p className="mt-1 text-sm text-slate-600">{routes} of 6 accounts enabled · {state.limit} {state.limit === 1 ? 'idea' : 'ideas'} and {state.budgetCents}¢ per brand</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <input className={field} aria-label="Plan date" type="date" value={day} onChange={e => setDay(e.target.value)} />
        {!editing && <button className={secondary} onClick={() => setEditing(true)}><SlidersHorizontal size={16} />{state.enabled ? 'Settings' : 'Review settings'}</button>}
      </div>
    </div>
    {editing && <Controls key={JSON.stringify(settings(state))} state={state} decide={decide} onClose={() => setEditing(false)} />}
    <dl aria-label="Daily totals across all brands" className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 sm:grid-cols-4 xl:grid-cols-8">
      {Object.entries({ Ideas: totals.ideas, Outputs: totals.outputs, Ready: totals.ready, Held: totals.held, Failed: totals.failed,
        Uncertain: totals.uncertain, Confirmed: totals.confirmed, 'Mock cost': totals.costCents + '¢' }).map(([label, value]) =>
        <div key={label} className="min-w-0 bg-white px-3 py-3"><dt className="text-xs font-semibold text-slate-600">{label}</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums">{value}</dd></div>)}
    </dl>
    <div className="flex flex-wrap items-center gap-2">
      <button className={primary} disabled={editing || !day || !state.enabled || !routes} onClick={() => decide({ type: 'prepare', day })}>
        <CalendarCheck size={17} />Prepare day</button>
      <select aria-label="Simulated receipt outcome" className={field} value={outcome} onChange={e => setOutcome(e.target.value as typeof outcome)}>
        <option value="success">All receipts confirmed</option><option value="failure">First request fails</option>
        <option value="ambiguous">First receipt missing</option>
      </select>
      <button className={secondary} disabled={editing || !day || !state.enabled || !totals.ready}
        onClick={() => decide({ type: 'dispatch', day, outcome })}><Check size={16} />Simulate all ready ({totals.ready})</button>
    </div>
    <p className="text-xs leading-5 text-slate-600">Totals and actions cover all enabled accounts for the selected day. Provider metrics are unavailable. Mock receipts never count as publications.</p>
    {jobs.length > 0 && <select aria-label="Filter displayed ideas" className={field} value={brand} onChange={e => setBrand(e.target.value as typeof brand)}>
      <option value="all">Show all brands</option>{BRANDS.map(id => <option key={id} value={id}>{names[id]}</option>)}
    </select>}
    {!groups.size && <p className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">
      {jobs.length ? 'No ideas for this brand.' : state.enabled ? 'Prepare the day to see questions, cards and evidence.' : 'Enable a fixture account to start preparing a plan.'}
    </p>}
    {[...groups].map(([key, group]) => <Idea key={key} jobs={group} decide={decide} enabled={state.enabled && !editing} />)}
  </div>;
}
