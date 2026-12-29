import React from 'react';
import { Lightbulb, TrendingUp } from 'lucide-react';
import type { VideoPerformanceRow } from '../services/videoPerformanceService';
import { projectInsights } from '../services/youtubePerformanceInsights';
import { PROJECT_NAME } from '../services/youtubeProjectFeed';

interface Props {
  rows: VideoPerformanceRow[];
  showProject?: () => void;
}

const peers = (row: VideoPerformanceRow, count: number) =>
  `${count} ${row.project_format === 'short' ? 'Shorts' : 'videos'}`;

export function YouTubeProjectInsights({ rows, showProject }: Props) {
  const { reported, views, shortsShare, leader, opportunity } = projectInsights(rows);
  return (
    <section aria-label="Channel insights" className="mb-5 border border-slate-200 bg-slate-50/60 p-4 text-xs leading-relaxed text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="font-bold text-sm text-slate-900">{showProject && `${PROJECT_NAME} · `}7-day insights</h3>
        {showProject && <button type="button" onClick={showProject} className="py-2 font-bold text-emerald-800 underline underline-offset-2">Compare videos and Shorts</button>}
      </div>
      <p className="mt-1 text-slate-600">
        {shortsShare != null && `Shorts accounted for ${(shortsShare * 100).toFixed(1)}% of ${views?.toLocaleString()} reported views. `}
        YouTube reported 7-day views for {reported} of {rows.length} {rows.length === 1 ? 'upload' : 'uploads'}.
      </p>
      {(leader || opportunity) ? (
        <div className={`mt-3 grid gap-4 ${leader && opportunity ? 'sm:grid-cols-2' : ''}`}>
          {leader && <div className="min-w-0 border-l-2 border-emerald-500 pl-3">
            <h4 className="flex items-center gap-1.5 font-bold text-emerald-800"><TrendingUp size={15} /> What’s working</h4>
            <p className="mt-1 [overflow-wrap:anywhere]"><strong>{leader.row.title}</strong> earned {leader.row.seven_day_views?.toLocaleString()} views.
              The median across {peers(leader.row, leader.count)} was {leader.median.toLocaleString()}.</p>
          </div>}
          {opportunity && <div className="min-w-0 border-l-2 border-amber-500 pl-3">
            <h4 className="flex items-center gap-1.5 font-bold text-amber-900"><Lightbulb size={15} /> Worth a look</h4>
            <p className="mt-1 [overflow-wrap:anywhere]"><strong>{opportunity.row.title}</strong> averaged {opportunity.row.latest_retention_pct?.toFixed(1)}% viewed,
              below the {opportunity.median.toFixed(1)}% median across {peers(opportunity.row, opportunity.count)}.
              Check the retention graph for where viewers leave.</p>
          </div>}
        </div>
      ) : (
        <p className="mt-1">Comparisons need at least three uploads of the same format with data. Ties at the median are omitted.</p>
      )}
    </section>
  );
}
