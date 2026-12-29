import { z } from 'zod';
import { PROJECT_CHANNEL_ID } from '../supabase/functions/_shared/youtube-project.mjs';

export const PROJECT_NAME = 'The Clint Crowe Project';
const atom = 'http://www.w3.org/2005/Atom';
const yt = 'http://www.youtube.com/xml/schemas/2015';
const media = 'http://search.yahoo.com/mrss/';

const element = (parent: Element, ns: string, name: string) =>
  Array.from(parent.children).find(child => child.namespaceURI === ns && child.localName === name);

// YouTube's Atom feed distinguishes Shorts by the canonical link, not duration or hashtags.
export function parseProjectFeed(xml: string) {
  if (typeof xml !== 'string' || /<!DOCTYPE/i.test(xml)) throw new Error('Invalid YouTube feed');
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
  const channel = element(root, yt, 'channelId')?.textContent?.trim();
  // The feed header can omit the UC prefix. Each entry carries the full ID.
  if (root.namespaceURI !== atom || root.localName !== 'feed' ||
    (channel !== PROJECT_CHANNEL_ID && channel !== PROJECT_CHANNEL_ID.slice(2))) {
    throw new Error('Unexpected YouTube channel');
  }
  return Array.from(root.getElementsByTagNameNS(atom, 'entry')).map(entry => {
    const id = element(entry, yt, 'videoId')?.textContent?.trim();
    const title = element(entry, atom, 'title')?.textContent?.trim();
    if (!id || !/^[\w-]{11}$/.test(id) || !title ||
        element(entry, yt, 'channelId')?.textContent?.trim() !== PROJECT_CHANNEL_ID) {
      throw new Error('Invalid YouTube upload');
    }
    const href = Array.from(entry.getElementsByTagNameNS(atom, 'link'))
      .find(link => link.getAttribute('rel') === 'alternate')?.getAttribute('href');
    const short = href === `https://www.youtube.com/shorts/${id}`;
    if (!short && href !== `https://www.youtube.com/watch?v=${id}`) {
      throw new Error('Unexpected YouTube link');
    }
    const views = entry.getElementsByTagNameNS(media, 'statistics')[0]?.getAttribute('views');
    return {
      youtube_video_id: id,
      title,
      external_url: href,
      project_format: short ? 'short' as const : 'video' as const,
      total_views: views && /^\d+$/.test(views) && Number.isSafeInteger(Number(views)) ? Number(views) : null,
    };
  });
}

const count = z.number().int().nonnegative().nullable();
const measurement = z.number().nonnegative().nullable();
const channelReport = z.object({
  start_date: z.iso.date(),
  end_date: z.iso.date(),
  analytics_available: z.boolean(),
  videos: z.array(z.object({
    youtube_video_id: z.string().regex(/^[\w-]{11}$/),
    title: z.string().min(1),
    project_format: z.enum(['short', 'video']).nullable(),
    total_views: count,
    seven_day_views: count,
    seven_day_watch_minutes: measurement,
    latest_retention_pct: measurement,
    likes: count,
    comments: count,
  })),
});

export function readProjectUploads(data: unknown) {
  const response = z.object({
    fetched_at: z.iso.datetime(),
    xml: z.string().nullish(),
    report: channelReport.optional(),
    analytics_unavailable: z.boolean().optional(),
  }).parse(data);
  const { report, fetched_at: fetchedAt } = response;
  let feed: ReturnType<typeof parseProjectFeed> = [];
  try {
    if (response.xml) feed = parseProjectFeed(response.xml);
    else if (!report) throw new Error('Missing channel report');
  } catch (error) {
    if (!report) throw error;
  }
  if (!report) {
    return {
      fetchedAt, window: null, unavailable: response.analytics_unavailable,
      uploads: feed.map(upload => ({
        ...upload, likes: null, comments: null, seven_day_views: null,
        seven_day_watch_minutes: null, latest_retention_pct: null,
      })),
    };
  }

  // Keep the authenticated inventory authoritative. For videos with no recent
  // Analytics rows the feed's canonical link can still identify a Short.
  const formats = new Map(feed.map(item => [item.youtube_video_id, item.project_format]));
  const uploads = report.videos.map(video => {
    const id = video.youtube_video_id;
    const format = video.project_format ?? formats.get(id) ?? 'upload' as const;
    return {
      ...video, project_format: format,
      external_url: format === 'short' ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
    };
  });
  return {
    fetchedAt, uploads, unavailable: !report.analytics_available,
    window: { start: report.start_date, end: report.end_date },
  };
}
