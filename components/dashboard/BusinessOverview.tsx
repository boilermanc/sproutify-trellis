import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, ContactRound, Loader2, ShoppingBag, Users, WalletCards, X } from 'lucide-react';
import { Branch, EnrichedProfile } from '../../types';
import type { FetchAllSpokesOrdersResult } from '../../spokeConnector';
import { buildBusinessOverview, readBusinessCounts, BusinessCounts, BusinessMetric, BusinessOverviewResult } from '../../services/businessOverviewService';
import { TimeWindow } from './types';

interface Props {
  branches: Branch[];
  orderResult: FetchAllSpokesOrdersResult | null;
  profiles: EnrichedProfile[] | null;
  dashboardLoading: boolean;
  refreshing: boolean;
  window: TimeWindow;
  refreshKey: number;
  weeklyActions?: React.ReactNode;
  onResult?: (result: BusinessOverviewResult | null) => void;
}

const stateLabel: Record<BusinessMetric['state'], string> = {
  available: 'Verified', partial: 'Provisional', unconnected: 'Not tracked', not_applicable: 'Not applicable', error: 'Source error', loading: 'Loading',
};

const stateStyle: Record<BusinessMetric['state'], string> = {
  available: 'bg-emerald-50 text-emerald-700', partial: 'bg-amber-50 text-amber-700',
  unconnected: 'bg-slate-100 text-slate-600', not_applicable: 'bg-slate-100 text-slate-500', error: 'bg-rose-50 text-rose-700',
  loading: 'bg-emerald-50 text-emerald-700',
};

const metricIcon = { registrations: Users, enrollments: ContactRound, buyers: ShoppingBag, paying: WalletCards, expired: AlertTriangle, ending: Clock3 };

function coverageText(metric: BusinessMetric) {
  if (metric.state === 'not_applicable') return 'No eligible branches';
  if (metric.state === 'error') return 'Could not refresh source';
  if (metric.state === 'loading') return metric.key === 'buyers' ? 'Loading orders…' : 'Loading profiles…';
  if (metric.key === 'buyers') return metric.sourceBranchName;
  if (metric.key === 'enrollments') return metric.sourceBranchName;
  const failures = metric.details.filter(detail => detail.state === 'error').length;
  if (metric.key !== 'registrations') {
    const sources = metric.details.filter(detail => detail.state === 'available').map(detail => detail.branchName);
    if (!sources.length) return 'No billing data';
    const period = metric.key === 'ending' ? 'Next 7 days · ' : '';
    return `${period}${sources.join(' + ')}${failures ? ' · ' + failures + ' failed' : ''}`;
  }
  const coverage = `${metric.covered}/${metric.eligible} branches verified`;
  return failures ? `${coverage} · ${failures} failed` : coverage;
}

const BusinessOverview: React.FC<Props> = ({ branches, orderResult, profiles, dashboardLoading, refreshing, window, refreshKey, weeklyActions, onResult }) => {
  const request = useMemo(() => ({ branches, window, refreshKey }), [branches, window, refreshKey]);
  const [response, setResponse] = useState<{ request: typeof request; counts: BusinessCounts } | null>(null);
  const [selectedKey, setSelectedKey] = useState<BusinessMetric['key'] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSelectedKey(null);
    readBusinessCounts(request.branches, request.window).then(counts => {
      if (!cancelled) setResponse({ request, counts });
    });
    return () => { cancelled = true; };
  }, [request]);

  const result = useMemo(() => response?.request === request && branches.length > 0
    ? buildBusinessOverview({ branches, counts: response.counts, window, profiles, orderResult })
    : null, [request, response, branches, window, profiles, orderResult]);
  useEffect(() => { onResult?.(result); }, [onResult, result]);

  const selected = result?.metrics.find(metric => metric.key === selectedKey);
  const loading = !result && branches.length > 0;
  const busy = loading || dashboardLoading || refreshing;
  const status = !result ? 'No branches available in this view'
    : result.metrics.some(metric => metric.value !== null) ? `Updated ${new Date(result.refreshedAt).toLocaleString()}`
      : result.metrics.some(metric => metric.state === 'error') ? 'Could not refresh business data' : 'No business counts available';
  const cardCount = 4 + Number(branches.some(branch => branch.slug === 'sweetwater-technology'))
    + Number(branches.length > 1 && branches.some(branch => branch.slug === 'atlurbanfarms'));
  const columns = cardCount === 6 ? 'md:grid-cols-3 2xl:grid-cols-6'
    : cardCount === 5 ? 'md:grid-cols-3 xl:grid-cols-5' : 'xl:grid-cols-4';

  return (
    <section className="mb-[18px] border border-[#DCE3E8] bg-white p-4 sm:p-6" aria-labelledby="business-overview-title">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#0B6B4B]">Business overview</p>
          <h1 id="business-overview-title" className="mt-1 text-2xl font-black tracking-[-0.03em] text-[#0F172A]">Your business</h1>
          <p className="mt-1 text-xs text-[#64748B]">{result?.rangeLabel || (window === '30d' ? 'Last 30 days' : 'Last 7 days')} · America/New_York</p>
        </div>
        <div role="status" className="text-left text-[11px] font-semibold text-[#64748B] sm:text-right">
          {busy ? (
            <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0B6B4B]">
              <Loader2 size={22} aria-hidden="true" className="motion-safe:animate-spin" />
              {refreshing ? 'Refreshing dashboard…' : loading ? 'Loading dashboard…' : 'Loading activity…'}
            </span>
          ) : status}
          {result?.errors.map(error => <p key={error} className="mt-1 text-amber-700">{error}</p>)}
        </div>
      </div>

      <div aria-busy={loading} className={`grid grid-cols-2 gap-3 ${columns}`}>
        {(result?.metrics || []).map(metric => {
          const Icon = metricIcon[metric.key];
          const label = metric.state === 'partial' && metric.key !== 'buyers' ? 'Partial coverage' : stateLabel[metric.state];
          return <button key={metric.key} type="button" onClick={() => setSelectedKey(metric.key)} className="flex min-h-[150px] min-w-0 flex-col border border-[#E5E7EB] p-3 text-left transition hover:border-[#94A3B8] hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B6B4B] sm:p-4">
            <div className="flex w-full items-start justify-between gap-1"><Icon size={18} className="shrink-0 text-[#0B6B4B]" /><span className={`rounded-full px-2 py-1 text-center text-[8px] font-black uppercase tracking-wider ${stateStyle[metric.state]}`}>{label}</span></div>
            <p className="mt-4 min-h-[33px] text-[11px] font-black uppercase tracking-[0.09em] text-[#64748B]">{metric.label}</p>
            <p className="mt-1 text-3xl font-black tracking-[-0.04em] text-[#0F172A]">{metric.state === 'loading' ? '…' : metric.value == null ? '—' : metric.value.toLocaleString()}</p>
            <p className="mt-2 text-[11px] font-semibold text-[#64748B]">{coverageText(metric)}</p>
            <span className="mt-auto pt-1 text-[11px] font-bold text-[#0B6B4B]">View details</span>
          </button>;
        })}
        {loading && Array.from({ length: cardCount }).map((_, index) => <div key={index} aria-hidden="true" className="h-[198px] motion-safe:animate-pulse bg-slate-100" />)}
      </div>

      <div className="mt-6 border-t border-[#E5E7EB] pt-5">{weeklyActions}</div>

      {selected && (
        <dialog
          ref={dialog => { if (dialog && !dialog.open) dialog.showModal(); }}
          className="m-0 ml-auto h-full max-h-full w-full max-w-xl bg-white p-0 shadow-2xl backdrop:bg-slate-950/35"
          aria-label={`${selected.label} details`}
          onClose={() => setSelectedKey(null)}
          onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
        >
          <div className="min-h-full p-5 sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-[#0B6B4B]">Metric details</p>
                <h2 className="mt-1 text-2xl font-black text-[#0F172A]">{selected.label}</h2>
                <p className="mt-2 text-sm leading-relaxed text-[#64748B]">{selected.explanation}</p>
              </div>
              <form method="dialog">
                <button type="submit" className="p-2 text-[#64748B]" aria-label="Close details"><X size={20} /></button>
              </form>
            </div>
            <div className="mt-6 space-y-3">
              {selected.details.map(detail => (
                <div key={detail.branchId} className="border border-[#E5E7EB] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-black text-[#0F172A]">{detail.branchName}</p>
                      <p className="mt-1 text-[11px] font-semibold text-[#64748B]">{detail.source}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xl font-black text-[#0F172A]">{detail.value == null ? '—' : detail.value.toLocaleString()}</p>
                      <span className={`inline-block rounded-full px-2 py-1 text-[9px] font-black uppercase ${stateStyle[detail.state]}`}>{stateLabel[detail.state]}</span>
                    </div>
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-[#475569]">{detail.reason}</p>
                  {detail.refreshedAt && <p className="mt-2 text-[10px] text-[#64748B]">Source refreshed {new Date(detail.refreshedAt).toLocaleString()}</p>}
                </div>
              ))}
            </div>
            <div className="mt-6 flex items-start gap-2 bg-[#F8FAFC] p-4 text-xs leading-relaxed text-[#475569]">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[#0B6B4B]" />
              A zero means the source reported no matching records. A dash means no count is available.
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
};

export default BusinessOverview;
