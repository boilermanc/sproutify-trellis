import React, { useEffect, useState } from 'react';
import { Clapperboard, ExternalLink, Loader2, MessageCircle, PlayCircle, RefreshCw, Smartphone, ThumbsUp, Youtube } from 'lucide-react';
import { getYouTubePerformance, type VideoPerformanceRow } from '../services/videoPerformanceService';
import { PROJECT_NAME } from '../services/youtubeProjectFeed';

const fmtNumber = (value: number | null) => value == null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
const fmtWatchHours = (minutes: number | null) => minutes == null ? '—' :
  `${new Intl.NumberFormat(undefined, { maximumFractionDigits: minutes / 60 >= 10 ? 0 : 1 }).format(minutes / 60)} hr`;
const fmtDate = (iso: string | null) => {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
  catch { return '—'; }
};

const formats = {
  episode: { label: 'Episode', color: 'bg-cyan-50 text-cyan-700', Icon: Clapperboard },
  studio: { label: 'Studio', color: 'bg-purple-50 text-purple-700', Icon: Clapperboard },
  video: { label: 'Video', color: 'bg-red-50 text-red-700', Icon: PlayCircle },
  short: { label: 'Short', color: 'bg-rose-50 text-rose-700', Icon: Smartphone },
  upload: { label: 'Upload', color: 'bg-slate-100 text-slate-700', Icon: PlayCircle },
};

function FormatBadge({ row }: { row: VideoPerformanceRow }) {
  const format = row.project_format ?? row.pipeline;
  if (!format) return null;
  const { label, color, Icon } = formats[format];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-black uppercase tracking-widest ${color}`}>
      <Icon size={10} /> {label}
    </span>
  );
}

function total(rows: VideoPerformanceRow[], field: 'total_views' | 'seven_day_watch_minutes' | 'likes' | 'comments') {
  const values = rows.map(row => row[field]).filter(value => value != null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

type Report = Awaited<ReturnType<typeof getYouTubePerformance>>;
export const YouTubePerformancePanel: React.FC = () => {
  const [report, setReport] = useState<Report | null>(null);
  const [source, setSource] = useState<keyof Report['rows']>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const report = await getYouTubePerformance();
      setReport(report);
      setError(report.warnings.join(' ') || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load YouTube performance.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const rows = report?.rows[source] ?? [];
  const videos = rows.filter(row => row.project_format === 'video');
  const shorts = rows.filter(row => row.project_format === 'short');
  const projectSelected = source === 'project' || !rows.some(row => row.pipeline);
  const projectOnly = projectSelected && !report?.projectWindow;
  const hasData = rows.length > 0;

  return (
    <div className="bg-white border border-slate-200 p-4 sm:p-8 min-w-0" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between mb-6 gap-4">
        <div className="flex items-center space-x-4">
          <div className="w-11 h-11 bg-red-600 flex items-center justify-center border border-red-700">
            <Youtube size={22} className="text-white" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">YouTube performance</h2>
            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest" aria-live="polite">
              {hasData && `${rows.length} ${rows.length === 1 ? 'upload' : 'uploads'}`}
              {hasData && projectSelected && ` · ${videos.length} ${videos.length === 1 ? 'video' : 'videos'} · ${shorts.length} ${shorts.length === 1 ? 'Short' : 'Shorts'}`}
              {projectSelected && rows.length > videos.length + shorts.length && ` · ${rows.length - videos.length - shorts.length} unclassified`}
              {!projectOnly && source === 'trellis' && ' · Synced daily'}
            </p>
          </div>
        </div>
        <div className="flex w-full sm:w-auto gap-2">
          <select aria-label="YouTube source" value={source} onChange={event => setSource(event.target.value as keyof Report['rows'])}
            className="min-h-11 min-w-0 flex-1 border border-slate-200 bg-white px-2 text-xs font-bold text-slate-700">
            <option value="all">All sources</option>
            <option value="project">{PROJECT_NAME}</option>
            <option value="trellis">Episodes &amp; Studio Albums</option>
          </select>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="flex min-h-11 items-center gap-2 px-3 py-2 border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-bold disabled:opacity-50"
          >
            {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-bold text-amber-700">{error} Try Refresh.</div>
      )}

      {loading && !hasData ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 size={24} className="animate-spin text-red-500" />
        </div>
      ) : !hasData ? !error && (
        <div className="text-center py-12 px-6">
          <PlayCircle size={32} className="text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-black text-slate-500 uppercase tracking-widest mb-2">No YouTube data yet</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            No uploads were found for this selection.
          </p>
        </div>
      ) : (
        <>
          <div className={`grid grid-cols-2 gap-3 mb-4 ${projectOnly ? 'sm:grid-cols-3' : 'lg:grid-cols-4'}`}>
            <div className={`border border-red-100 bg-red-50/50 p-4 text-center ${projectOnly ? 'col-span-2 sm:col-span-1' : ''}`}>
              <p className="text-[10px] font-black uppercase tracking-widest text-red-700 flex items-center justify-center gap-1"><PlayCircle size={12} /> Total Views</p>
              <p className="text-2xl font-black text-red-600 mt-1">{fmtNumber(total(rows, 'total_views'))}</p>
            </div>
            <div className="border border-indigo-100 bg-indigo-50/50 p-4 text-center">
              <p className="text-[10px] font-black uppercase tracking-widest text-indigo-700">{projectOnly ? 'Video views' : '7-Day Watch'}</p>
              <p className="text-2xl font-black text-indigo-600 mt-1">
                {projectOnly ? fmtNumber(total(videos, 'total_views')) : fmtWatchHours(total(rows, 'seven_day_watch_minutes'))}
              </p>
            </div>
            <div className="border border-emerald-100 bg-emerald-50/50 p-4 text-center">
              <p className="text-[10px] font-black uppercase tracking-widest text-emerald-700 flex items-center justify-center gap-1">
                {projectOnly ? <><Smartphone size={12} /> Shorts views</> : <><ThumbsUp size={12} /> Likes</>}
              </p>
              <p className="text-2xl font-black text-emerald-600 mt-1">
                {fmtNumber(projectOnly ? total(shorts, 'total_views') : total(rows, 'likes'))}
              </p>
            </div>
            {!projectOnly && (
              <div className="border border-blue-100 bg-blue-50/50 p-4 text-center">
                <p className="text-[10px] font-black uppercase tracking-widest text-blue-700 flex items-center justify-center gap-1"><MessageCircle size={12} /> Comments</p>
                <p className="text-2xl font-black text-blue-600 mt-1">{fmtNumber(total(rows, 'comments'))}</p>
              </div>
            )}
          </div>

          {rows.some(row => row.project_format) && (
            <p className="mb-4 text-xs leading-relaxed text-slate-600">
              {report?.projectWindow
                ? `${PROJECT_NAME} · YouTube Analytics · ${report.projectWindow.start} to ${report.projectWindow.end} (Pacific time). Delayed or unavailable metrics appear as —.`
                : `${PROJECT_NAME}’s public feed shows recent uploads and total views only.`}
              {!report?.projectWindow && !projectOnly && ' Watch time, likes and comments cover Trellis releases with available data.'}
            </p>
          )}
          <div className="relative overflow-x-auto" role="region" aria-label="YouTube uploads" tabIndex={0}>
            <table className={`w-full text-left ${projectOnly ? '' : 'min-w-[780px]'}`}>
              <thead>
                <tr className="text-[10px] font-black uppercase tracking-widest text-slate-500 border-b border-slate-100">
                  <th className="py-2 pr-3">Title</th>
                  <th className="py-2 px-2">Format</th>
                  <th className="py-2 px-2 text-right">{projectOnly ? 'Views' : 'Total Views'}</th>
                  {!projectOnly && <>
                    <th className="py-2 px-2 text-right">7-Day Views</th>
                    <th className="py-2 px-2 text-right">Retention</th>
                    <th className="py-2 px-2 text-right">Likes</th>
                  </>}
                  <th className={`py-2 pl-2 text-right ${projectOnly ? 'hidden sm:table-cell' : ''}`}>Last checked</th>
                  <th className="py-2 pl-2 text-right"><span className="sr-only">Link</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.youtube_video_id} className="border-b border-slate-50 hover:bg-slate-50/50">
                    <td className="py-3 pr-3 text-xs font-bold text-slate-700 max-w-[240px]">
                      <div className="[overflow-wrap:anywhere]">{row.title}</div>
                      {row.project_format && !projectSelected && <div className="mt-1 text-[11px] font-medium text-slate-500">{PROJECT_NAME}</div>}
                    </td>
                    <td className="py-3 px-2 text-[10px]">
                      <FormatBadge row={row} />
                    </td>
                    <td className="py-3 px-2 text-right text-xs font-bold text-slate-700">{fmtNumber(row.total_views)}</td>
                    {!projectOnly && <>
                      <td className="py-3 px-2 text-right text-xs text-slate-500">{fmtNumber(row.seven_day_views)}</td>
                      <td className="py-3 px-2 text-right text-xs font-bold text-emerald-600">{row.latest_retention_pct == null ? '—' : `${row.latest_retention_pct.toFixed(1)}%`}</td>
                      <td className="py-3 px-2 text-right text-xs font-bold text-slate-600">{fmtNumber(row.likes)}</td>
                    </>}
                    <td className={`py-3 pl-2 text-right text-[11px] text-slate-500 ${projectOnly ? 'hidden sm:table-cell' : ''}`}>{fmtDate(row.synced_at)}</td>
                    <td className="py-3 pl-2 text-right">
                      <a
                        href={row.external_url}
                        aria-label={`Watch ${row.title} on YouTube`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-700 text-[9px] font-black uppercase tracking-widest whitespace-nowrap"
                      >
                        <ExternalLink size={12} /> <span className="hidden sm:inline">Watch</span>
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

export default YouTubePerformancePanel;
