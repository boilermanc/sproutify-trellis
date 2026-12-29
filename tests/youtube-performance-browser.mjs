import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const { chromium } = process.env.PLAYWRIGHT_MODULE
  ? await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
  : await import('playwright');
const base = process.env.STUDIO_TEST_URL || 'http://127.0.0.1:3015';
const channel = 'UC50H6N1dArSViB6whLdfNEA';
const name = 'The Clint Crowe Project';
const fetched = new Date().toISOString();
const watch = id => `https://www.youtube.com/watch?v=${id}`;
const short = 'https://www.youtube.com/shorts/short000001';
const entry = (id, url, title, views) => `
  <entry>
    <id>yt:video:${id}</id><yt:videoId>${id}</yt:videoId><yt:channelId>${channel}</yt:channelId>
    <title>${title}</title><link rel="alternate" href="${url}"/>
    <author><name>${name}</name></author><published>${fetched}</published>
    <media:group><media:community><media:statistics views="${views}"/></media:community></media:group>
  </entry>`;
const feed = views => `<feed xmlns="http://www.w3.org/2005/Atom"
    xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
  <yt:channelId>${channel.slice(2)}</yt:channelId><title>${name}</title>
  ${entry('video000001', watch('video000001'), 'Light &amp; Sound', views)}
  ${entry('short000001', short, 'Behind the scenes', 11)}
  ${entry('shared00001', watch('shared00001'), 'Shared release', 35)}
</feed>`;
const metric = (id, views, parent) => ({
  ...parent, youtube_video_id: id, synced_at: fetched, metric_date: fetched.slice(0, 10),
  views: 3, estimated_minutes_watched: 12, average_view_percentage: 40, likes: 2, comments: 1,
  raw: { public_statistics: { viewCount: String(views), likeCount: '13', commentCount: '8' }, external_url: watch(id) },
});
const tables = {
  trellis_youtube_daily_metrics: [
    metric('episode0001', 94, { episode_id: 'e1' }),
    metric('studio00001', 48, { studio_album_id: 'a1' }),
    metric('shared00001', 35, { episode_id: 'e2' }),
  ],
  trellis_episodes: [{ id: 'e1', title: 'Listening room' }, { id: 'e2', title: 'Shared release' }],
  studio_albums: [{ id: 'a1', title: 'Night music', artist_name: 'The Trio' }],
};

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let projectViews = 128;
  let trellisUnavailable = false;
  let wrongChannel = false;
  let report;
  await page.route('**/*', route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': request.headers()['access-control-request-headers'] || '*',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (pathname === '/functions/v1/youtube-project-feed') {
      if (projectViews === null) return route.fulfill({ status: 503, headers, json: { error: 'Feed unavailable' } });
      const xml = wrongChannel ? feed(projectViews).replace(channel, 'another-channel') : feed(projectViews);
      return route.fulfill({ headers, json: { xml, fetched_at: fetched, report } });
    }
    if (trellisUnavailable && pathname.endsWith('/trellis_youtube_daily_metrics')) return route.fulfill({ status: 503, headers, json: {} });
    if (pathname.startsWith('/rest/v1/')) return route.fulfill({ headers, json: tables[pathname.split('/').pop()] ?? [] });
    return origin === new URL(base).origin ? route.continue() : route.abort();
  });
  await page.goto(`${base}/tests/fixtures/youtube-performance.html`);
  const destinations = await page.evaluate(async projectId => {
    const { activeYouTubeAccounts } = await import('/components/YouTubeAccountSelector.tsx');
    const account = { platform: 'youtube', status: 'active', is_connected: true };
    return activeYouTubeAccounts('test', [{ slug: 'test', id: 'branch' }], { branch: [
      { ...account, id: 'project', external_account_id: projectId },
      { ...account, id: 'reports', metadata: { analytics_only: true } },
      { ...account, id: 'publisher' },
    ] }).map(item => item.id);
  }, channel);
  assert.deepEqual(destinations, ['publisher']);
  const source = page.getByRole('combobox', { name: 'YouTube source' });
  const refresh = page.getByRole('button', { name: /Refresh/i });
  const rows = page.locator('tbody tr');
  const row = title => rows.filter({ hasText: title });
  const total = views => page.getByText(String(views), { exact: true }).waitFor();

  await total(316);
  assert.equal(await rows.count(), 5);
  assert.equal(await row('Shared release').count(), 1);
  await row('Shared release').getByText('40.0%', { exact: true }).waitFor();
  await total(39); // Three known public like counts, no synthetic zeros for feed-only uploads.
  for (const [title, format, url] of [
    ['Light & Sound', 'Video', watch('video000001')],
    ['Behind the scenes', 'Short', short],
  ]) {
    const item = row(title);
    assert.ok((await item.textContent()).includes(name));
    await item.getByText(format, { exact: true }).waitFor();
    assert.equal(await item.getByRole('link', { name: /Watch/i }).getAttribute('href'), url);
    assert.ok(await item.getByRole('cell', { name: '—', exact: true }).count() > 0);
  }
  await source.selectOption('project');
  await total(174);
  await total(163); // Video views, excluding the 11 Short views.
  assert.equal(await rows.count(), 3);
  await source.selectOption('trellis');
  await total(177);
  assert.equal(await rows.count(), 3);
  await row('Listening room').getByText('Episode', { exact: true }).waitFor();
  await row('Shared release').getByText('Episode', { exact: true }).waitFor();
  await row('Night music').getByText('Studio', { exact: true }).waitFor();
  await source.selectOption('all');
  await page.setViewportSize({ width: 390, height: 844 });
  await total(316);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  projectViews = 130;
  await refresh.click();
  await total(318);
  projectViews = null;
  await refresh.click();
  await page.getByRole('alert').waitFor();
  await total(177);
  assert.equal(await rows.count(), 3);
  await row('Listening room').waitFor();
  projectViews = 130;
  wrongChannel = true;
  await refresh.click();
  await page.getByRole('alert').waitFor();
  assert.equal(await rows.count(), 3);
  wrongChannel = false;
  trellisUnavailable = true;
  await refresh.click();
  await total(176);
  await page.getByRole('alert').waitFor();
  assert.equal(await rows.count(), 3);
  assert.equal(await row('Listening room').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  // The connected channel controls visibility and counts. The feed can still identify Shorts.
  trellisUnavailable = false;
  report = {
    start_date: '2026-12-18', end_date: '2026-12-24', analytics_available: true,
    videos: [
      { youtube_video_id: 'older000001', title: 'From the archive', project_format: 'video',
        total_views: 347, seven_day_views: 123, seven_day_watch_minutes: 150, latest_retention_pct: 82.5, likes: 41, comments: 23 },
      { youtube_video_id: 'short000001', title: 'On location', project_format: null,
        total_views: 139, seven_day_views: 28, seven_day_watch_minutes: 30, latest_retention_pct: 44, likes: 15, comments: 7 },
    ],
  };
  await source.selectOption('project');
  await refresh.click();
  await total(486);
  assert.equal(await rows.count(), 2);
  assert.equal(await row('Light & Sound').count(), 0);
  await row('From the archive').getByText('123', { exact: true }).waitFor();
  await row('From the archive').getByText('82.5%', { exact: true }).waitFor();
  await row('On location').getByText('Short', { exact: true }).waitFor();
  assert.equal(await row('On location').getByRole('link').getAttribute('href'), short);
  await total('3 hr');
  await total(56); // Likes
  await total(30); // Comments
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
