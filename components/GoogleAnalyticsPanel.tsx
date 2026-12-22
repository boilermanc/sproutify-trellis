import React, { useCallback } from 'react';
import { AlertTriangle, BarChart3, Loader2 } from 'lucide-react';
import { fetchGa4Report, type Ga4Report, type Ga4Window } from '../services/ga4Service';
import ReportPeriodControls, { usePeriodReport } from './ReportPeriodControls';
import { hasGa4Activity } from '../services/frontageAnalytics.mjs';
import { confirmationLabels, editionLabels, morningBrief } from '../supabase/functions/ga4-analytics/morningBrief.mjs';

const frontageEvents = [
  ['demo_started', 'Demo starts'],
  ['demo_completed', 'Demo completions'],
  ['map_opened', 'Map opens'],
  ['login', 'Sign-ins'],
  ['scenario_saved', 'Scenario saves'],
] as const;

type Props = { branchId: string; branchSlug?: string; loadReport?: typeof fetchGa4Report };

export default function GoogleAnalyticsPanel({ branchId, branchSlug = 'frontageiq', loadReport = fetchGa4Report }: Props) {
  const brief = branchSlug === morningBrief;
  const title = brief ? '24/7 Morning Brief' : 'FrontageIQ';
  const eventLabels = brief ? Object.entries(confirmationLabels) : frontageEvents;
  const load = useCallback((id: string, days: Ga4Window) => loadReport(id, days, branchSlug), [loadReport, branchSlug]);
  const { data, failed, loading, controls } = usePeriodReport<Ga4Report>(branchId, load);

  return (
    <section aria-label={`${title} Google Analytics`} className="space-y-5 border border-slate-200 bg-white p-4 sm:p-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <BarChart3 aria-hidden="true" size={22} className="shrink-0 text-emerald-700" />
          <div>
            <h2 className="font-black tracking-tight text-slate-800">{title} · Google Analytics</h2>
            <p className="text-xs text-slate-600">Last {controls.days} days, including today · New York time</p>
          </div>
        </div>
        <ReportPeriodControls name="Google Analytics" {...controls} />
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
            {eventLabels.map(([event, label]) => <div key={event} className="flex justify-between gap-3 py-2">
              <dt>{label}</dt><dd className="font-bold tabular-nums">{data.events[event].toLocaleString()}</dd>
            </div>)}
          </dl>
          {brief && 'editions' in data && <div>
            <h3 className="text-sm font-bold text-slate-800">Activity by edition</h3>
            {data.editions === null ? (
              <p className="mt-2 text-xs text-amber-800">Edition counts are unavailable. The totals above cover the entire site.</p>
            ) : data.editions.length === 0 ? (
              <p className="mt-2 text-xs text-slate-600">Google Analytics attributed no activity to an edition for this period.</p>
            ) : (
              <table aria-label="Activity by edition" className="mt-2 w-full text-right text-xs tabular-nums text-slate-700 sm:text-sm">
                <thead className="text-slate-600">
                  <tr>
                    <th scope="col" className="py-2 text-left">Edition</th>
                    <th scope="col">Views</th>
                    <th scope="col">Signups</th>
                    <th scope="col">Partner<br />applications</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.editions.map(row => <tr key={row.edition}>
                    <th scope="row" className="py-2 text-left font-medium">{editionLabels[row.edition]}</th>
                    <td>{row.page_view.toLocaleString()}</td>
                    <td>{row.edition === 'hub' ? '—' : row.newsletter_signup.toLocaleString()}</td>
                    <td>{row.edition === 'hub' ? '—' : row.community_partner_application.toLocaleString()}</td>
                  </tr>)}
                </tbody>
              </table>
            )}
          </div>}
        </> : <p role="status" className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
          Google Analytics recorded no activity for this period.
        </p>}
        <p className="text-xs leading-relaxed text-slate-600">
          Updated {new Date(data.fetched_at).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET.
          {' '}GA4 measures active users. {brief
            ? 'Only confirmed signups and applications from readers who allow analytics are counted. Some views may lack an edition.'
            : 'FrontageIQ counts each participating browser tab separately in PostHog.'}
        </p>
      </>}
    </section>
  );
}
