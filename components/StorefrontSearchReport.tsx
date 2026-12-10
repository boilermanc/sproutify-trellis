import React from 'react';
import { Search } from 'lucide-react';
import type { PostHogSearchTerm, PostHogStorefrontSearch } from '../types';

interface Props {
  branchName: string;
  windowDays: number;
  loading: boolean;
  connected: boolean;
  connectionLookupFailed: boolean;
  stale: boolean;
  report?: PostHogStorefrontSearch;
}

const weekLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const timestampLabel = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });

function SearchRankings({ title, rows, zeroOnly = false }: {
  title: string;
  rows: PostHogSearchTerm[];
  zeroOnly?: boolean;
}) {
  return (
    <div className="min-w-0">
      <h4 className="text-sm font-semibold text-slate-800">{title}</h4>
      {rows.length > 0 ? (
        <table aria-label={title} className="mt-2 w-full text-sm">
          <thead className="text-xs text-slate-500">
            <tr><th scope="col" className="py-1 text-left font-medium">Search term</th>
              <th scope="col" className="py-1 text-right font-medium">{zeroOnly ? 'Zero-result searches' : 'Searches'}</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-800">
            {rows.map(row => (
              <tr key={row.term}>
                <th scope="row" className="py-2 pr-3 text-left font-medium [overflow-wrap:anywhere]">{row.term}</th>
                <td className="text-right tabular-nums">{(zeroOnly ? row.zero_results : row.searches).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="mt-2 text-sm text-slate-500">No searches returned zero results in this period.</p>}
    </div>
  );
}

export default function StorefrontSearchReport({
  branchName, windowDays, loading, connected, connectionLookupFailed, stale, report,
}: Props) {
  const data = report?.status === 'ready' || report?.status === 'stale' ? report : null;
  const maxWeek = Math.max(1, ...(data?.weeks.map(week => week.searches) ?? []));
  const emptyMessage = loading ? 'Loading storefront searches…'
    : connectionLookupFailed ? 'Could not check the PostHog connection.'
    : !connected ? 'Connect this branch’s PostHog project under Settings → Integrations to see storefront searches.'
    : !data ? 'Storefront searches are temporarily unavailable. Try refreshing the report.'
    : null;

  return (
    <section aria-label={branchName + ' storefront search'} className="space-y-5 rounded-2xl border border-slate-200 p-4 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Search size={18} aria-hidden="true" className="mt-1 shrink-0 text-violet-700" />
          <div><h3 className="font-bold text-slate-800">Storefront search</h3>
            <p className="text-xs text-slate-500">{branchName} · Last {windowDays} days · Analytics opt-in</p></div>
        </div>
        {data && <p className="text-xs text-slate-500">
          {stale || data.status === 'stale' ? 'Cached data from ' : 'Updated '}
          {timestampLabel.format(new Date(data.fetched_at))}
        </p>}
      </header>
      {emptyMessage ? <p role="status" className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">{emptyMessage}</p> : data && (
        <>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[
              ['Searches', data.searches.toLocaleString()],
              ['Zero-result searches', data.zero_results.toLocaleString()],
              ['Zero-result rate', data.searches ? (data.zero_results / data.searches).toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 1 }) : '—'],
            ].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 p-3">
              <dt className="text-xs text-slate-600">{label}</dt>
              <dd className="mt-1 text-xl font-bold tabular-nums text-slate-800">{value}</dd>
            </div>)}
          </dl>
          {data.searches === 0 ? <p role="status" className="text-sm text-slate-600">No shopper searches recorded in this period.</p> : (
            <>
              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-slate-800">Weeks with searches</h4>
                <p className="text-xs text-slate-500"><span className="text-violet-700">With results</span> · <span className="text-amber-700">Zero results</span></p>
                <ol aria-label="Weekly search volume" className="space-y-2">
                  {data.weeks.map(week => (
                    <li key={week.week} className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-xs text-slate-600 sm:grid-cols-[4rem_1fr_auto]">
                      <time dateTime={week.week}>{weekLabel.format(new Date(week.week + 'T00:00:00Z'))}</time>
                      <span aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-slate-100">
                        <span className="bg-violet-500" style={{ width: `${(week.searches - week.zero_results) / maxWeek * 100}%` }} />
                        <span className="bg-amber-500" style={{ width: `${week.zero_results / maxWeek * 100}%` }} />
                      </span>
                      <span className="col-span-2 tabular-nums sm:col-span-1">{week.searches.toLocaleString()} searches · {week.zero_results.toLocaleString()} zero results</span>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="grid min-w-0 gap-4 border-t border-slate-100 pt-4 md:grid-cols-2">
                <SearchRankings title="Top searches" rows={data.top_searches} />
                <SearchRankings title="Searches with zero results" rows={data.top_zero_results} zeroOnly />
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
