import type { VideoPerformanceRow } from './videoPerformanceService';

type Metric = 'total_views' | 'seven_day_views' | 'seven_day_watch_minutes' | 'likes' | 'comments';
export type ProjectFormat = 'all' | 'video' | 'short';

export function total(rows: VideoPerformanceRow[], metric: Metric) {
  const values = rows.map(row => row[metric]).filter(value => value != null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

export function projectBreakdown(uploads: VideoPerformanceRow[], format: ProjectFormat) {
  const video = uploads.filter(row => row.project_format === 'video');
  const short = uploads.filter(row => row.project_format === 'short');
  const groups = { all: uploads, video, short };
  return { groups, rows: groups[format], unclassified: uploads.length - video.length - short.length };
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[sorted.length - middle - 1]) / 2;
}

type Comparison = { row: VideoPerformanceRow; median: number; count: number };

// Compare uploads within their own format and reporting window. Give priority
// to the uploads reaching the most viewers when multiple comparisons qualify.
export function projectInsights(uploads: VideoPerformanceRow[]) {
  const reported = uploads.filter(row => row.seven_day_views != null);
  const views = total(reported, 'seven_day_views');
  const { groups } = projectBreakdown(reported, 'all');
  const shortViews = total(groups.short, 'seven_day_views');
  const shortsShare = views && shortViews != null && groups.video.length ? shortViews / views : null;
  let leader: Comparison | null = null;
  let opportunity: Comparison | null = null;
  for (const group of [groups.video, groups.short]) {
    if (group.length < 3) continue;
    const typicalViews = median(group.map(row => row.seven_day_views!));
    const ranked = [...group].sort((a, b) => b.seven_day_views! - a.seven_day_views!);
    const top = ranked[0];
    if (top.seven_day_views! > typicalViews && (!leader || top.seven_day_views! > leader.row.seven_day_views!)) {
      leader = { row: top, median: typicalViews, count: group.length };
    }

    const watched = ranked.filter(row => row.seven_day_views! > 0 && row.latest_retention_pct != null);
    if (watched.length < 3) continue;
    const typicalRetention = median(watched.map(row => row.latest_retention_pct!));
    const candidate = watched.find(row => row.latest_retention_pct! < typicalRetention);
    if (candidate && (!opportunity || candidate.seven_day_views! > opportunity.row.seven_day_views!)) {
      opportunity = { row: candidate, median: typicalRetention, count: watched.length };
    }
  }
  return { views, reported: reported.length, shortsShare, leader, opportunity };
}
