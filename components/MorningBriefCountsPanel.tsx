import React from 'react';
import { AlertTriangle, Loader2, MailCheck } from 'lucide-react';
import { fetchConfirmationReport } from '../services/morningBriefCountsService';
import { editionLabels } from '../supabase/functions/ga4-analytics/morningBrief.mjs';
import ReportPeriodControls, { usePeriodReport } from './ReportPeriodControls';

type Props = { branchId: string; loadReport?: typeof fetchConfirmationReport };

export default function MorningBriefCountsPanel({ branchId, loadReport = fetchConfirmationReport }: Props) {
  const { data, failed, loading, controls } = usePeriodReport(branchId, loadReport);
  return (
    <section aria-label="24/7 Morning Brief confirmations" className="space-y-5 border border-slate-200 bg-white p-4 sm:p-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <MailCheck aria-hidden="true" size={22} className="shrink-0 text-emerald-700" />
          <div>
            <h2 className="font-black tracking-tight text-slate-800">24/7 Morning Brief · Confirmations</h2>
            <p className="text-xs text-slate-600">Last {controls.days} days, including today · New York time</p>
          </div>
        </div>
        <ReportPeriodControls name="confirmations" {...controls} />
      </header>
      {loading && <p role="status" className="flex items-center gap-2 text-sm text-slate-600">
        <Loader2 aria-hidden="true" size={16} className="animate-spin" />Loading confirmations…
      </p>}
      {failed && <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
        <AlertTriangle aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
        Confirmation counts are unavailable. Refresh the report or ask an administrator to check the connection.
      </p>}
      {data && <>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl bg-slate-50 p-4">
            <dt className="text-xs font-semibold text-slate-600">Active newsletter subscriptions</dt>
            <dd className="mt-1 text-2xl font-black tabular-nums text-slate-800">{data.subscriptions.toLocaleString()}</dd>
            <dd className="mt-1 text-xs leading-relaxed text-slate-600">
              Counts include only readers who still consent to the newsletter. The total falls when readers unsubscribe.
            </dd>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <dt className="text-xs font-semibold text-slate-600">Community Partner applications</dt>
            <dd className="mt-1 text-2xl font-black tabular-nums text-slate-800">{data.applications.toLocaleString()}</dd>
            <dd className="mt-1 text-xs leading-relaxed text-slate-600">
              All confirmed applications count, including those awaiting review, approved or declined.
            </dd>
          </div>
        </dl>
        <table className="w-full text-right text-xs tabular-nums text-slate-700 sm:text-sm">
          <caption className="pb-3 text-left text-sm font-bold text-slate-800">Confirmations by edition</caption>
          <thead className="text-slate-600">
            <tr>
              <th scope="col" className="py-2 text-left">Edition</th>
              <th scope="col">Active<br />subscriptions</th>
              <th scope="col">Partner<br />applications</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.editions.map(row => <tr key={row.edition}>
              <th scope="row" className="py-2 text-left font-medium">{editionLabels[row.edition]}</th>
              <td>{row.newsletter_signups.toLocaleString()}</td>
              <td>{row.community_partner_applications.toLocaleString()}</td>
            </tr>)}
          </tbody>
        </table>
        <p className="text-xs leading-relaxed text-slate-600">
          Morning Brief counts email confirmations directly. Google Analytics and PostHog count events only when readers allow analytics.
        </p>
      </>}
    </section>
  );
}
