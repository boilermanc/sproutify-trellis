import { useEffect, useState } from 'react';
import { History, ListChecks, Pause, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { inventory } from '../services/autopilot/accounts';
import type { Action, Snapshot, State } from '../services/autopilot/types';
import { summarize } from '../services/autopilot/summary';
import AutopilotPlan from '../components/AutopilotPlan';
import MetaRehearsal from '../components/MetaRehearsal';

const sections = [
  { label: 'Plan', icon: ListChecks }, { label: 'Accounts', icon: Users },
  { label: 'Meta setup', icon: ShieldCheck }, { label: 'Run history', icon: History },
];

function Runs({ state, inspect }: { state: State; inspect: (day: string) => void }) {
  const [detail, setDetail] = useState(false);
  const days = [...new Set(state.jobs.map(j => j.day))].sort().reverse();
  const events = state.history.filter(entry => detail || !entry.jobId).reverse();
  return <div className="space-y-4">
    <h2 className="text-xl font-bold">Run history</h2>
    {days.map(day => {
      const result = summarize(state.jobs.filter(j => j.day === day));
      return <button key={day} onClick={() => inspect(day)}
        className="flex w-full flex-wrap justify-between gap-2 rounded-xl border border-slate-200 bg-white p-4 text-left text-sm hover:border-emerald-700">
        <span className="font-bold text-emerald-800 underline">{day}</span>
        <span>{result.ideas} ideas · {result.outputs} outputs · {result.ready} ready · {result.held} held · {result.confirmed} mock receipts · {result.failed} failed · {result.uncertain} uncertain · {result.costCents}¢</span>
      </button>;
    })}
    <label className="flex min-h-11 items-center gap-2 text-sm font-bold"><input type="checkbox" checked={detail} onChange={event => setDetail(event.target.checked)} />Show every job transition</label>
    {!events.length && <p className="text-slate-600">No simulation activity yet.</p>}
    <ol className="divide-y divide-slate-200 bg-white">{events.map((event, i) => <li key={i} className="flex flex-wrap gap-x-5 gap-y-1 p-3 text-sm">
      <time className="font-mono text-xs text-slate-600" dateTime={event.at}>{new Date(event.at).toLocaleString()}</time>
      <span className="break-words">{event.message}</span>
    </li>)}</ol>
  </div>;
}

function Directory() {
  return <section>
    <h2 className="text-xl font-bold">Account readiness</h2>
    <p className="my-3 max-w-3xl text-sm text-slate-600">Dec 25 inventory and local source links. Names alone cannot authorize a destination. Only ATL has content radar enabled in the snapshot. The plan uses offline evidence for all three pilot brands.</p>
    <ul className="grid gap-3 xl:grid-cols-2">{inventory.map(row =>
      <li key={row.name + row.channels} className="min-w-0 space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
        <h3 className="font-bold">{row.name} <span className="ml-1 text-xs font-medium text-slate-600">{row.channels}</span></h3>
        <p>{row.identity}</p>
        <p className="font-semibold text-amber-900">{row.status}</p>
        <p className="break-words text-xs text-slate-600">{row.evidence}</p>
      </li>)}</ul>
  </section>;
}

export default function Autopilot() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState('Plan');
  const [day, setDay] = useState(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
  const [reload, setReload] = useState(0);
  const state = snapshot?.state;

  async function request(action?: Action, signal?: AbortSignal) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/__autopilot', action ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: snapshot?.revision, action }),
      } : { signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (signal?.aborted) return false;
      setSnapshot(data);
      if (action) setNotice(data.state.history.at(-1)?.message);
      return true;
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'Queue unavailable. Try refreshing.');
      return false;
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void request(undefined, controller.signal);
    return () => controller.abort();
  }, [reload]);

  return <div className="mx-auto max-w-7xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-slate-900 p-5 text-white">
      <div>
        <p className="mb-1 text-xs font-bold uppercase tracking-widest text-emerald-300">Trellis Autopilot · {state ? state.enabled ? 'Enabled' : 'Paused' : 'Local'}</p>
        <h1 className="text-xl font-bold tracking-tight">Content simulation</h1>
        <p className="mt-1 text-sm text-slate-300">Synthetic accounts and receipts. No live publishing or spend.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} className="min-h-11 rounded-xl border border-white/40 px-3 text-sm font-semibold" onClick={() => setReload(r => r + 1)}><RefreshCw size={15} className="mr-2 inline" />Refresh</button>
        {state?.enabled && <button disabled={busy} className="min-h-11 rounded-xl bg-white px-4 text-sm font-bold text-slate-900"
          onClick={() => request({ type: 'configure', enabled: false, limit: state.limit, routes: state.routes, budgetCents: state.budgetCents })}>
          <Pause size={15} className="mr-1 inline" />Pause all</button>}
      </div>
    </header>
    <nav aria-label="Autopilot sections" className="flex flex-wrap gap-x-3 border-b border-slate-300">
      {sections.map(({ label, icon: Icon }) => <button key={label} aria-current={tab === label ? 'page' : undefined}
        className={'inline-flex min-h-11 items-center gap-2 border-b-2 px-2 text-sm font-bold ' +
          (tab === label ? 'border-emerald-700 text-emerald-800' : 'border-transparent text-slate-600')}
        onClick={() => { setTab(label); setNotice(''); }}><Icon size={16} />{label}</button>)}
    </nav>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
    <div role="status" aria-live="polite" className="text-sm font-semibold text-emerald-800">{busy ? 'Loading local queue…' : notice}</div>
    {state && <fieldset disabled={busy} className="min-w-0">
      {tab === 'Plan' && <AutopilotPlan key={String(state.enabled)} state={state} day={day} setDay={setDay} decide={request} />}
      {tab === 'Accounts' && <Directory />}
      {tab === 'Meta setup' && <MetaRehearsal key={reload} />}
      {tab === 'Run history' && <Runs state={state} inspect={value => { setDay(value); setTab('Plan'); }} />}
    </fieldset>}
  </div>;
}
