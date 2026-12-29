import { supabase } from '../lib/supabase';
import type { YouTubeDailyMetric } from '../types';
import { readProjectUploads, PROJECT_NAME } from './youtubeProjectFeed';

export interface VideoPerformanceRow {
  youtube_video_id: string;
  title: string;
  pipeline: 'episode' | 'studio' | null;
  project_format: 'video' | 'short' | 'upload' | null;
  external_url: string;
  total_views: number | null;
  seven_day_views: number | null;
  seven_day_watch_minutes: number | null;
  latest_retention_pct: number | null;
  likes: number | null;
  comments: number | null;
  synced_at: string | null;
}

// E9 owns the daily metrics for Episodes and Studio Albums.
async function getTrellisReleases(): Promise<VideoPerformanceRow[]> {
  const { data, error } = await supabase
    .from('trellis_youtube_daily_metrics')
    .select('*')
    .order('metric_date', { ascending: false });
  if (error) throw new Error(`Failed to load YouTube performance: ${error.message}`);

  const byVideo = new Map<string, YouTubeDailyMetric[]>();
  ((data as YouTubeDailyMetric[]) ?? []).forEach(row => {
    const list = byVideo.get(row.youtube_video_id);
    if (list) list.push(row);
    else byVideo.set(row.youtube_video_id, [row]);
  });

  const episodeIds = new Set<string>();
  const studioAlbumIds = new Set<string>();
  byVideo.forEach(rows => {
    const latest = rows[0];
    if (latest.studio_album_id) studioAlbumIds.add(latest.studio_album_id);
    else if (latest.episode_id) episodeIds.add(latest.episode_id);
  });

  const [episodesRes, albumsRes] = await Promise.all([
    episodeIds.size
      ? supabase.from('trellis_episodes').select('id,title').in('id', Array.from(episodeIds))
      : Promise.resolve({ data: [] as { id: string; title: string }[] }),
    studioAlbumIds.size
      ? supabase.from('studio_albums').select('id,title,artist_name').in('id', Array.from(studioAlbumIds))
      : Promise.resolve({ data: [] as { id: string; title: string; artist_name: string }[] }),
  ]);
  const episodeTitles = new Map((episodesRes.data ?? []).map(e => [e.id, e.title]));
  const albumTitles = new Map((albumsRes.data ?? []).map(a => [a.id, `${a.artist_name} — ${a.title}`]));

  return Array.from(byVideo.entries()).map(([youtube_video_id, metrics]) => {
    const latest = metrics[0];
    const sevenDay = metrics.slice(0, 7);
    const sevenDayViews = sevenDay.reduce((sum, r) => sum + Number(r.views || 0), 0);
    const sevenDayWatchMinutes = sevenDay.reduce((sum, r) => sum + Number(r.estimated_minutes_watched || 0), 0);
    const publicStats = latest.raw?.public_statistics as Record<string, string | number> | undefined;
    const totalViews = publicStats?.viewCount != null ? Number(publicStats.viewCount) : null;
    const pipeline: 'episode' | 'studio' = latest.studio_album_id ? 'studio' : 'episode';
    const title = pipeline === 'studio'
      ? (albumTitles.get(latest.studio_album_id!) || 'Studio Album release')
      : (episodeTitles.get(latest.episode_id!) || 'Trellis Episode');
    const externalUrl = (latest.raw as { external_url?: string } | null)?.external_url || `https://youtu.be/${youtube_video_id}`;
    return {
      youtube_video_id,
      title,
      pipeline,
      project_format: null,
      external_url: externalUrl,
      total_views: totalViews,
      seven_day_views: sevenDayViews,
      seven_day_watch_minutes: sevenDayWatchMinutes,
      latest_retention_pct: latest.average_view_percentage == null ? null : Number(latest.average_view_percentage),
      likes: publicStats?.likeCount == null ? null : Number(publicStats.likeCount),
      comments: publicStats?.commentCount == null ? null : Number(publicStats.commentCount),
      synced_at: latest.synced_at,
    };
  });
}

async function getProjectUploads() {
  const { data, error } = await supabase.functions.invoke('youtube-project-feed');
  if (error) throw new Error('YouTube channel report unavailable');
  return readProjectUploads(data);
}

export async function getYouTubePerformance() {
  const [trellis, project] = await Promise.allSettled([getTrellisReleases(), getProjectUploads()]);
  const warnings: string[] = [];
  const byId = new Map<string, VideoPerformanceRow>();
  const projectRows = new Map<string, VideoPerformanceRow>();
  if (trellis.status === 'fulfilled') {
    for (const row of trellis.value) byId.set(row.youtube_video_id, row);
  } else {
    warnings.push('Episode and Studio Album metrics could not be loaded.');
  }

  if (project.status === 'fulfilled') {
    if (project.value.unavailable) {
      warnings.push(`${PROJECT_NAME} analytics are unavailable. Showing available public statistics.`);
    }
    for (const upload of project.value.uploads) {
      // A release can also be in the public feed. Keep its sync history and count it once.
      const release = byId.get(upload.youtube_video_id);
      // Only the combined view can fill gaps from a separate daily release window.
      projectRows.set(upload.youtube_video_id, {
        ...upload,
        pipeline: null,
        total_views: upload.total_views ?? null,
        seven_day_views: upload.seven_day_views ?? null,
        seven_day_watch_minutes: upload.seven_day_watch_minutes ?? null,
        latest_retention_pct: upload.latest_retention_pct ?? null,
        likes: upload.likes ?? null,
        comments: upload.comments ?? null,
        synced_at: project.value.fetchedAt,
      });
      byId.set(upload.youtube_video_id, {
        ...upload,
        total_views: upload.total_views ?? release?.total_views ?? null,
        pipeline: release?.pipeline ?? null,
        seven_day_views: upload.seven_day_views ?? release?.seven_day_views ?? null,
        seven_day_watch_minutes: upload.seven_day_watch_minutes ?? release?.seven_day_watch_minutes ?? null,
        latest_retention_pct: upload.latest_retention_pct ?? release?.latest_retention_pct ?? null,
        likes: upload.likes ?? release?.likes ?? null,
        comments: upload.comments ?? release?.comments ?? null,
        synced_at: project.value.fetchedAt,
      });
    }
  } else {
    warnings.push(`${PROJECT_NAME} uploads could not be loaded.`);
  }

  const byViews = (a: VideoPerformanceRow, b: VideoPerformanceRow) => (b.total_views ?? -1) - (a.total_views ?? -1);
  const all = Array.from(byId.values()).sort(byViews);
  return {
    projectWindow: project.status === 'fulfilled' ? project.value.window : null,
    rows: {
      all,
      project: Array.from(projectRows.values()).sort(byViews),
      trellis: trellis.status === 'fulfilled' ? trellis.value.sort(byViews) : [],
    },
    warnings,
  };
}
