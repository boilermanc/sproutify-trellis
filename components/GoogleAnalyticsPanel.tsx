import React, { useEffect, useState } from 'react';
import { AlertTriangle, BarChart3, Loader2, RefreshCw } from 'lucide-react';
import { fetchGa4Report, type Ga4Report, type Ga4Window } from '../services/ga4Service';
import { hasGa4Activity } from '../services/frontageAnalytics.mjs';

const eventLabels = [
  ['demo_started', 'Demo starts'],
  ['demo_completed', 'Demo completions'],
  ['map_opened', 'Map opens'],
  ['login', 'Sign-ins'],
  ['scenario_saved', 'Scenario saves'],
] as const;

type Props = { branchId: string; loadReport?: typeof fetchGa4Report };

export default function GoogleAnalyticsPanel({ branchId, loadReport = fetchGa4Report }: Props) {
  const [days, setDays] = useState<Ga4Window>(30);
  const [refresh, setRefresh] = useState(0);
  const [report, setReport] = useState<Ga4Report | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    setFailed(false);
    setReport(null);
    loadReport(branchId, days)
      .then(result => { if (current) setReport(result); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [branchId, days, refresh, loadReport]);

  const data = report?.branch_id === branchId && report.window_days === days ? report : null;
  const loading = !data && !failed;

  return (
    <section aria-label="FrontageIQ Google Analytics" className="space-y-5 border border-slate-200 bg-white p-4 sm:p-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <BarChart3 aria-hidden="true" size={22} className="shrink-0 text-emerald-700" />
          <div>
            <h2 className="font-black tracking-tight text-slate-800">FrontageIQ · Google Analytics</h2>
            <p className="text-xs text-slate-600">Last {days} days, including today · New York time</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Report period" className="flex rounded-xl bg-slate-100 p-1">
            {([7, 30, 90] as const).map(value =>
              <button key={value} onClick={() => setDays(value)} aria-label={`Last ${value} days`} aria-pressed={days === value}
                className={`rounded-lg px-3 py-2 text-xs font-bold ${days === value ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'}`}>
                {value}D
              </button>
            )}
          </div>
          <button onClick={() => setRefresh(value => value + 1)} disabled={loading} aria-label="Refresh Google Analytics"
            className="rounded-xl bg-emerald-700 p-3 text-white hover:bg-emerald-800 disabled:opacity-50">
            <RefreshCw aria-hidden="true" size={16} />
          </button>
        </div>
      </header>
      {loading && <p role="status" className="flex items-center gap-2 text-sm text-slate-600">
        <Loader2 aria-hidden="true" size={16} className="animate-spin" />Loading Google Analytics…
      </p>}
      {failed && <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
        <AlertTriangle aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
        Google Analytics is unavailable. Refresh the report or ask an administrator to check the connection.
      </p>}
      {data && <>
        {hasGa4Activity(data) ? <>
          <dl className="grid gap-3 sm:grid-cols-3">
            {([['Active users', data.active_users], ['Sessions', data.sessions], ['Page views', data.page_views]] as const)
              .map(([label, count]) => <div key={label} className="rounded-2xl bg-slate-50 p-4">
                <dt className="text-xs font-semibold text-slate-600">{label}</dt>
                <dd className="mt-1 text-2xl font-black tabular-nums text-slate-800">{count.toLocaleString()}</dd>
              </div>)}
          </dl>
          <h3 className="text-sm font-bold text-slate-800">Recorded actions</h3>
          <dl className="divide-y divide-slate-100 text-sm text-slate-700">
            {eventLabels.map(([event, label]) => <div key={event} className="flex justify-between py-2">
              <dt>{label}</dt><dd className="font-bold tabular-nums">{data.events[event].toLocaleString()}</dd>
            </div>)}
          </dl>
        </> : <p role="status" className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
          Google Analytics recorded no activity for this period.
        </p>}
        <p className="text-xs leading-relaxed text-slate-600">
          Updated {new Date(data.fetched_at).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET.
          {' '}GA4 measures active users. FrontageIQ counts each participating browser tab separately in PostHog.
        </p>
      </>}
    </section>
  );
}
