import React, { useEffect, useState } from 'react';
import { Clapperboard, ExternalLink, Loader2, MessageCircle, PlayCircle, RefreshCw, Smartphone, ThumbsUp, Youtube } from 'lucide-react';
import { getYouTubePerformance, type VideoPerformanceRow } from '../services/videoPerformanceService';
import { PROJECT_NAME } from '../services/youtubeProjectFeed';
import { projectBreakdown, total, type ProjectFormat } from '../services/youtubePerformanceInsights';
import { YouTubeProjectInsights } from './YouTubeProjectInsights';

const fmtNumber = (value: number | null) => value == null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
const fmtWatchTime = (minutes: number | null) => {
  if (minutes == null) return '—';
  if (minutes > 0 && minutes < 1) return '<1 min';
  if (minutes > 0 && minutes < 60) return `${fmtNumber(minutes)} min`;
  const hours = minutes / 60;
  return `${hours.toLocaleString(undefined, { maximumFractionDigits: hours >= 10 ? 0 : 1 })} hr`;
};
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

function StudioComments({ row }: { row: VideoPerformanceRow }) {
  if (row.comments == null) return <>—</>;
  const label = row.comments === 1 ? 'comment' : 'comments';
  return (
    <a href={`https://studio.youtube.com/video/${row.youtube_video_id}/comments`}
      aria-label={`${row.comments} ${label} for ${row.title} in YouTube Studio`} target="_blank" rel="noreferrer"
      className="inline-flex min-h-11 min-w-11 items-center gap-1 font-bold text-blue-700 hover:underline lg:justify-end">
      {fmtNumber(row.comments)} <span className="lg:hidden">{label}</span><ExternalLink size={12} />
    </a>
  );
}

const formatFilters = [
  { key: 'all', label: 'All formats' },
  { key: 'video', label: 'Videos' },
  { key: 'short', label: 'Shorts' },
] as const;

type Report = Awaited<ReturnType<typeof getYouTubePerformance>>;
export const YouTubePerformancePanel: React.FC = () => {
  const [report, setReport] = useState<Report | null>(null);
  const [source, setSource] = useState<keyof Report['rows']>('all');
  const [format, setFormat] = useState<ProjectFormat>('all');
  const [withComments, setWithComments] = useState(false);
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

  const changeSource = (next: keyof Report['rows']) => {
    setSource(next);
    setFormat('all');
    setWithComments(false);
  };
  const projectSelected = source === 'project';
  const project = projectBreakdown(report?.rows.project ?? [], format);
  const rows = projectSelected ? project.rows : report?.rows[source] ?? [];
  const projectOnly = !report?.projectWindow && (projectSelected || !rows.some(row => row.pipeline));
  const showBreakdown = projectOnly && format === 'all';
  const showAnalytics = projectSelected && !!report?.projectWindow;
  const metricGrid = showAnalytics ? 'sm:grid-cols-3 xl:grid-cols-5' : showBreakdown ? 'sm:grid-cols-3' : 'lg:grid-cols-4';
  const viewsSpan = showBreakdown || showAnalytics ? 'col-span-2 sm:col-span-1' : projectOnly ? 'col-span-full' : '';
  const showComments = showAnalytics && rows.some(row => row.comments != null);
  const commented = rows.filter(row => (row.comments ?? 0) > 0);
  const listed = showComments && withComments ? commented : rows;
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
              {hasData && projectSelected && format === 'all' && project.unclassified > 0 && ` · ${project.unclassified} unclassified`}
              {!projectOnly && source === 'trellis' && ' · Synced daily'}
            </p>
          </div>
        </div>
        <div className="flex w-full sm:w-auto gap-2">
          <select aria-label="YouTube source" value={source} onChange={event => changeSource(event.target.value as keyof Report['rows'])}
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

      {projectSelected && (
        <div role="group" aria-label="Project format" className="mb-5 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 sm:w-fit">
          {formatFilters.map(({ key, label }) => (
            <button key={key} type="button" aria-pressed={format === key}
              onClick={() => { setFormat(key); setWithComments(false); }}
              className={`min-h-11 flex-1 rounded-md px-2 text-xs font-bold sm:flex-none sm:px-4 ${format === key ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-700 hover:bg-white'}`}>
              {label} <span className={`ml-1 tabular-nums ${format === key ? 'text-slate-200' : 'text-slate-500'}`}>{project.groups[key].length}</span>
            </button>
          ))}
        </div>
      )}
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
          <p className="text-sm font-black text-slate-500 uppercase tracking-widest mb-2">{format === 'all' ? 'No YouTube data yet' : format === 'short' ? 'No Shorts' : 'No videos'}</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            No uploads were found for this selection.
          </p>
        </div>
      ) : (
        <>
          <div className={`grid grid-cols-2 gap-3 mb-4 ${metricGrid}`}>
            <div className={`border border-red-100 bg-red-50/50 p-4 text-center ${viewsSpan}`}>
              <p className="text-[10px] font-black uppercase tracking-widest text-red-700 flex items-center justify-center gap-1"><PlayCircle size={12} /> Total Views</p>
              <p className="text-2xl font-black text-red-600 mt-1">{fmtNumber(total(rows, 'total_views'))}</p>
            </div>
            {showAnalytics && <div className="border border-cyan-100 bg-cyan-50/50 p-4 text-center">
              <p className="text-[10px] font-black uppercase tracking-widest text-cyan-800">7-Day Views</p>
              <p className="text-2xl font-black text-cyan-800 mt-1">{fmtNumber(total(rows, 'seven_day_views'))}</p>
            </div>}
            {(!projectOnly || showBreakdown) && <>
            <div className="border border-indigo-100 bg-indigo-50/50 p-4 text-center">
              <p className="text-[10px] font-black uppercase tracking-widest text-indigo-700">{projectOnly ? 'Video views' : '7-Day Watch'}</p>
              <p className="text-2xl font-black text-indigo-600 mt-1">
                {projectOnly ? fmtNumber(total(project.groups.video, 'total_views')) : fmtWatchTime(total(rows, 'seven_day_watch_minutes'))}
              </p>
            </div>
            <div className="border border-emerald-100 bg-emerald-50/50 p-4 text-center">
              <p className="text-[10px] font-black uppercase tracking-widest text-emerald-700 flex items-center justify-center gap-1">
                {projectOnly ? <><Smartphone size={12} /> Shorts views</> : <><ThumbsUp size={12} /> Likes</>}
              </p>
              <p className="text-2xl font-black text-emerald-600 mt-1">
                {fmtNumber(projectOnly ? total(project.groups.short, 'total_views') : total(rows, 'likes'))}
              </p>
            </div>
            </>}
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
          {source !== 'trellis' && report?.projectWindow && project.rows.length > 0 && (
            <YouTubeProjectInsights rows={project.rows} showProject={projectSelected ? undefined : () => changeSource('project')} />
          )}
          {showComments && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 text-xs text-slate-600">
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-bold text-slate-800">
                <input type="checkbox" checked={withComments} onChange={event => setWithComments(event.target.checked)} className="size-4 accent-emerald-700" />
                Only list uploads with comments ({commented.length})
              </label>
              <span>Open a comment count to reply in YouTube Studio.</span>
            </div>
          )}
          {listed.length === 0 ? <p role="status" className="py-6 text-center text-sm text-slate-500">No reported comments for this selection.</p> :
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
                    {showComments && <th className="hidden py-2 px-2 text-right lg:table-cell">Comments</th>}
                  </>}
                  <th className={`py-2 pl-2 text-right ${projectOnly ? 'hidden sm:table-cell' : ''}`}>Last checked</th>
                  <th className="py-2 pl-2 text-right"><span className="sr-only">Link</span></th>
                </tr>
              </thead>
              <tbody>
                {listed.map(row => (
                  <tr key={row.youtube_video_id} className="border-b border-slate-50 hover:bg-slate-50/50">
                    <td className="py-3 pr-3 text-xs font-bold text-slate-700 max-w-[240px]">
                      <div className="[overflow-wrap:anywhere]">{row.title}</div>
                      {showComments && <div className="lg:hidden"><StudioComments row={row} /></div>}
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
                      {showComments && <td className="hidden px-2 text-right text-xs text-slate-600 lg:table-cell"><StudioComments row={row} /></td>}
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
          </div>}
        </>
      )}
    </div>
  );
};

export default YouTubePerformancePanel;
