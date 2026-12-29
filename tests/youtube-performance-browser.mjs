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
  const formats = page.getByRole('group', { name: 'Project format' });
  const videos = formats.getByRole('button', { name: /^Videos/ });
  const shorts = formats.getByRole('button', { name: /^Shorts/ });
  const allFormats = formats.getByRole('button', { name: /^All formats/ });
  const insights = page.getByRole('region', { name: 'Channel insights' });
  const comments = page.getByRole('checkbox', { name: /Only list uploads with comments/ });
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
  await shorts.click();
  assert.equal(await rows.count(), 1);
  assert.equal(await row('Behind the scenes').count(), 1);
  assert.equal(await insights.count(), 0);
  assert.equal(await comments.count(), 0);
  await videos.click();
  assert.equal(await rows.count(), 2);
  await total(163);
  await source.selectOption('trellis');
  assert.equal(await formats.count(), 0);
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
  assert.equal(await row('On location').getByRole('link', { name: /Watch/ }).getAttribute('href'), short);
  await total('3 hr');
  await total(56); // Likes
  await total(30); // Comments
  assert.equal(await allFormats.getAttribute('aria-pressed'), 'true');
  assert.match(await insights.innerText(), /18.5% of 151 reported views/);
  assert.equal(await insights.getByText('What’s working').count(), 0);
  await shorts.click();
  assert.equal(await rows.count(), 1);
  await total('30 min');
  assert.equal(await row('On location').getByRole('link', { name: /YouTube Studio/ }).getAttribute('href'),
    'https://studio.youtube.com/video/short000001/comments');
  assert.equal(await row('From the archive').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  const original = report.videos[1];
  report.videos.push(
    { ...original, youtube_video_id: 'short000002', title: 'Greenhouse tour', project_format: 'short', total_views: 381, seven_day_views: 190, seven_day_watch_minutes: 78, latest_retention_pct: 81, comments: 0 },
    { ...original, youtube_video_id: 'short000003', title: 'Seed starts', project_format: 'short', total_views: 152, seven_day_views: 100, seven_day_watch_minutes: 42, latest_retention_pct: 64, comments: null },
    { ...original, youtube_video_id: 'other000001', title: 'Format pending', total_views: 9, seven_day_views: null, seven_day_watch_minutes: null, latest_retention_pct: null, comments: null },
  );
  await refresh.click();
  await total(672);
  assert.equal(await shorts.getAttribute('aria-pressed'), 'true');
  assert.equal(await rows.count(), 3);
  await total(318);
  await total('2.5 hr');
  assert.match(await insights.innerText(), /Greenhouse tour earned 190 views/);
  assert.match(await insights.innerText(), /On location averaged 44.0% viewed/);
  assert.match(await insights.innerText(), /64.0% median across 3 Shorts/);
  assert.equal(await row('Seed starts').getByRole('link', { name: /YouTube Studio/ }).count(), 0);
  const mobileComment = await row('On location').getByRole('link', { name: /YouTube Studio/ }).boundingBox();
  assert.ok(mobileComment && mobileComment.x >= 0 && mobileComment.x + mobileComment.width <= 390);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.YOUTUBE_PREVIEW_DIR) {
    await page.screenshot({ path: process.env.YOUTUBE_PREVIEW_DIR + '/shorts-mobile.png', fullPage: true });
  }
  await comments.check();
  assert.equal(await rows.count(), 1);
  await total(672); // Comment filtering only narrows the table.
  await videos.click();
  assert.equal(await comments.isChecked(), false);
  assert.equal(await rows.count(), 1);
  assert.equal(await row('From the archive').getByRole('link', { name: /YouTube Studio/ }).getAttribute('href'),
    'https://studio.youtube.com/video/older000001/comments');
  await allFormats.click();
  assert.equal(await rows.count(), 5);
  await page.getByText(/1 unclassified/i).waitFor();
  await page.setViewportSize({ width: 1280, height: 900 });
  await source.selectOption('all');
  await page.getByRole('button', { name: 'Compare videos and Shorts' }).click();
  assert.equal(await source.inputValue(), 'project');
  assert.equal(await allFormats.getAttribute('aria-pressed'), 'true');
  if (process.env.YOUTUBE_PREVIEW_DIR) {
    await page.screenshot({ path: process.env.YOUTUBE_PREVIEW_DIR + '/channel-insights.png', fullPage: true });
  }
  report.videos = [report.videos[0]];
  await refresh.click();
  await rows.first().waitFor();
  await page.getByRole('button', { name: /^Shorts 0/ }).click();
  await page.getByText('No Shorts', { exact: true }).waitFor();
  assert.equal(await insights.count(), 0);
  await videos.click();
  assert.equal(await rows.count(), 1);
  report.videos[0].comments = 0;
  await refresh.click();
  await comments.check();
  await page.getByText('No reported comments for this selection.').waitFor();
  assert.equal(await rows.count(), 0);
  await comments.uncheck();
  assert.equal(await rows.count(), 1);
  // A shared release with missing Analytics must not inherit the daily release's metrics in the project view.
  report.videos.push({ ...original, youtube_video_id: 'shared00001', title: 'Shared release', project_format: 'video',
    seven_day_views: null, seven_day_watch_minutes: null, latest_retention_pct: null, comments: null });
  await refresh.click();
  await row('Shared release').waitFor();
  assert.equal(await row('Shared release').getByText('40.0%').count(), 0);
  assert.equal(await row('Shared release').getByRole('link', { name: /YouTube Studio/ }).count(), 0);
  assert.match(await insights.innerText(), /1 of 2 uploads/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
