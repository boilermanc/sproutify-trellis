import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = process.env.PLAYWRIGHT_MODULE
  ? await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
  : await import('playwright');
const base = new URL(process.env.STUDIO_TEST_URL || 'http://127.0.0.1:3015').origin;
const screenshots = process.env.EMAIL_SCREENSHOT_DIR;
const url = 'https://rekkrd.example.test/collection';
const contentLink = id => id.startsWith('a') ? 'https://atl.example.test/greenhouse' : url;
const sharedSubject = 'What’s new this week';
const campaigns = [
  { id: 'plus', name: 'Rekkrd Plus launch', subject: 'Early access', branches: ['rekkrd-plus'] },
  ...[
    ['03', sharedSubject], ['02', 'Discogs pricing while you dig'],
    ['01 reminder', 'We filmed a few things'], ['01', 'We filmed a few things'],
    ['launch', 'Why I built Rekkrd'],
  ].map(([issue, subject], i) => ({
    id: 'r' + i, name: 'Rekkrd Newsletter ' + issue, subject, branches: [i === 4 ? 'Rekkrd' : 'rekkrd'],
  })),
  ...Array.from({ length: 12 }, (_, i) => ({
    id: 'a' + i, name: 'ATL newsletter ' + i, subject: i ? 'Greenhouse specials' : sharedSubject,
    branches: ['atlurbanfarms'],
  })),
].map((row, i) => ({ ...row, launched_at: new Date(Date.UTC(2026, 11, 21 - i)).toISOString() }));

// Sent, delivered, tracked opens, clicks and bounces. The fixtures reproduce
// report totals using synthetic names, addresses, timestamps and purchase history.
const counts = {
  a0: [5253, 5231, 1684, 54, 26], a1: [3184, 3165, 1713, 70, 22],
  a2: [3195, 3175, 1810, 113, 24], a3: [5340, 5329, 2099, 81, 20],
  a4: [5357, 5335, 2202, 84, 29], a5: [2895, 2893, 1737, 87, 4],
  a6: [4214, 4209, 794, 43, 5], a7: [5412, 5394, 1761, 135, 22],
  a8: [5441, 5426, 1927, 166, 14], a9: [5468, 5454, 1877, 138, 15],
  a10: [5525, 5505, 1944, 147, 28], a11: [5597, 5547, 1986, 212, 60],
  r0: [31, 31, 16, 0, 0], r1: [30, 29, 14, 0, 1], r2: [19, 19, 3, 0, 0],
  r3: [30, 30, 12, 2, 0], r4: [8, 8, 0, 0, 0], plus: [100, 100, 70, 0, 0],
};
const stats = campaigns.map(({ id, launched_at }) => {
  const [sent, delivered, opened, clicked, bounced] = counts[id];
  return { campaign_id: id, sent, delivered, opened, clicked, bounced, last_event_at: launched_at };
});
// Most sends start at recipient zero. Move selected ranges to reproduce the
// overlap across sends without using actual addresses. Endpoints are exclusive.
const range = (start, end) => Array.from({ length: end - start }, (_, i) => start + i);
const deliveredIds = {
  a1: [...range(0, 3133), ...range(5231, 5263)],
  a2: [...range(0, 3164), ...range(5263, 5274)],
  a3: [...range(0, 5263), ...range(5292, 5358)],
};
const openedIds = {
  a1: [...range(0, 1407), ...range(1684, 1990)],
  a2: [...range(0, 1766), ...range(1990, 2034)],
  a4: [...range(0, 1837), ...range(2099, 2464)],
  r1: [...range(0, 13), 20], r2: range(16, 19),
};
const firstClicker = { a1: 54, a2: 124, a4: 184 };
const grower = id => 'grower' + id + '@example.test';
const recipients = stats.flatMap(stat => {
  const id = stat.campaign_id;
  const delivered = deliveredIds[id] ?? range(0, stat.delivered);
  const opened = new Set(openedIds[id] ?? range(0, stat.opened));
  const start = firstClicker[id] ?? 0;
  return delivered.map(i => ({
    email: id.startsWith('r') ? 'listener' + i + '@example.test' : grower(i),
    campaign_id: id, delivered: true, opened: opened.has(i), clicked: i >= start && i < start + stat.clicked,
    last_event_at: stat.last_event_at,
  }));
});
const linkedSuppressions = range(0, 87).map(i => ({
  email: grower(i < 2 ? 268 + i : 5600 + i), reason: i < 68 ? 'bounce' : 'complaint',
  scope: 'global', resend_email_id: 'atl-send-' + i,
}));
const tables = {
  campaigns,
  campaign_stats_by_id: stats,
  campaign_recipient_status_by_id: recipients,
  campaign_link_clicks_by_id: stats.filter(row => row.clicked).map(({ campaign_id, clicked }) => ({
    campaign_id, link_url: contentLink(campaign_id), clicks: clicked, unique_clickers: clicked,
  })),
  email_events: [
    ...recipients.flatMap(row => ['delivered', 'opened', 'clicked'].filter(type => row[type]).map(event_type => ({
      campaign_id: row.campaign_id, email: row.email, event_type, occurred_at: row.last_event_at,
      link_url: event_type === 'clicked' ? contentLink(row.campaign_id) : null,
    }))),
    ...range(268, 318).map(i => ({
      campaign_id: 'a0', email: grower(i), event_type: 'clicked',
      occurred_at: '2026-12-15T02:00:00Z', link_url: 'https://atl.example.test/unsubscribe',
    })),
    // Neither the current nor the legacy unsubscribe link should add a third clicker.
    { campaign_id: 'r0', email: 'listener2@example.test', event_type: 'clicked',
      occurred_at: '2026-12-20T02:00:00Z', link_url: 'https://example.test/unsubscribe' },
    { campaign_id: 'r1', email: 'listener2@example.test', event_type: 'clicked',
      occurred_at: '2026-12-19T02:00:00Z', link_url: null, metadata: { click: { link: 'https://example.test/Unsubscribe' } } },
  ],
  campaign_sends: linkedSuppressions.map(({ resend_email_id }, i) => ({ resend_email_id, campaign_id: 'a' + (i % 12) })),
  email_suppressions: [
    { email: 'listener0@example.test', reason: 'unsubscribe', scope: 'rekkrd' },
    ...range(268, 416).map(i => ({ email: grower(i), reason: 'unsubscribe', scope: 'atlurbanfarms' })),
    ...linkedSuppressions,
    { email: 'unknown@example.test', reason: 'complaint', scope: 'global' },
  ].map(row => ({ ...row, campaign_subject: sharedSubject, created_at: '2026-12-23T12:00:00Z' })),
};

async function mockReports(route) {
  const request = route.request();
  const { origin, pathname, searchParams } = new URL(request.url());
  if (!pathname.startsWith('/rest/v1/')) return origin === base ? route.continue() : route.fulfill({ body: '' });
  const headers = {
    'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type, accept-profile, range, range-unit, prefer',
  };
  if (request.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
  let rows = tables[pathname.split('/').at(-1)];
  if (!rows || request.method() !== 'GET') return route.fulfill({ headers, status: 400, json: {} });
  for (const [key, filter] of searchParams) {
    const field = key === 'detail->>email_id' ? 'resend_email_id' : key;
    if (filter === 'not.is.null') rows = rows.filter(row => row[field] != null);
    if (filter.startsWith('eq.')) rows = rows.filter(row => row[field] === filter.slice(3));
    if (filter.startsWith('in.(')) {
      const values = filter.slice(4, -1).replaceAll('"', '').split(',');
      rows = rows.filter(row => values.includes(row[field]));
    }
  }
  const offset = Number(searchParams.get('offset') || 0);
  rows = rows.slice(offset, offset + Number(searchParams.get('limit') || 1000));
  const select = searchParams.get('select');
  if (select === 'resend_email_id:detail->>email_id') {
    rows = rows.map(({ resend_email_id }) => ({ resend_email_id }));
  } else if (select?.includes('click_link:metadata->click->>link')) {
    rows = rows.map(({ metadata, ...row }) => ({ ...row, click_link: metadata?.click?.link ?? null }));
  }
  await route.fulfill({ headers, json: rows });
}

const browser = await chromium.launch({ headless: true });
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.route('**/*', mockReports);
    await page.goto(base + '/tests/fixtures/email-performance.html', { timeout: 90000 });
    const branch = page.getByLabel('Email performance branch');
    const rows = page.locator('tbody tr');
    const button = name => page.getByRole('button', { name });
    const close = () => page.locator('button:has(svg.lucide-x)').click();
    const summary = page.getByLabel('Engagement summary');
    const checkRates = async (open, click, bounce) => {
      for (const [label, value] of [['Tracked Open Rate', open], ['Click Rate', click], ['Bounce Rate', bounce]]) {
        await page.getByText(label, { exact: true }).locator('..').getByText(value, { exact: true }).waitFor();
      }
    };

    await page.getByText(/^12 campaigns$/i).waitFor();
    await button(/^235\s*suppression records$/i).waitFor();
    await page.getByText('235 records cover 233 distinct addresses.').waitFor();
    await button(/^148\s*unsubscribed$/i).waitFor();
    await button(/^68\s*hard bounces$/i).waitFor();
    await button(/^19\s*complaints$/i).waitFor();
    await checkRates('38%', '2.35%', '0.47%');
    const atlSummary = await summary.innerText();
    for (const rate of ['44.54%', '45%', '1.86%', '2.05%', '0.39%', '0.62%']) {
      assert.ok(atlSummary.includes(rate), 'Missing ATL comparison ' + rate);
    }
    // A single 1,000-event page cannot establish this synthetic overlap.
    await button(/1,407\s*opened both.*3,133 eligible/i).waitFor({ timeout: 90000 });
    await button(/1,766\s*opened 2 of 3.*3,164 eligible/i).waitFor();
    await button(/1,837\s*opened 3 of 5.*5,263 eligible/i).waitFor();
    await button(/\b6\s*opened both.*ordered.*0\.43% of 1,407 eligible/i).waitFor();
    const clickedRecently = button(/\b268\s*clicked recently.*5,358 eligible/i);
    await clickedRecently.waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (screenshots) await page.screenshot({ path: join(screenshots, 'atl-' + width + '.png'), fullPage: true });
    await clickedRecently.click();
    const clickers = page.getByRole('dialog', { name: 'Clicked recently recipients' });
    await clickers.getByText(grower(267)).waitFor();
    assert.equal(await clickers.getByText(grower(268)).count(), 0);
    await button('Close cohort').click();
    await button('Next campaign page').click();
    await page.getByText(/Page 2 of 2/i).waitFor();
    await branch.selectOption('rekkrd');
    await page.getByText(/^5 campaigns$/i).waitFor();
    await page.getByText(/Page 1 of 1/i).waitFor();
    assert.equal(await rows.count(), 5);
    assert.equal(await rows.filter({ hasText: 'Rekkrd Newsletter' }).count(), 5);
    await button(/13\s*opened both/i).waitFor();
    await page.getByText('No order history available for Rekkrd.').waitFor();
    await button(/13\s*opened 2 of 3/i).waitFor();
    await button(/12\s*opened 3 of 5/i).waitFor();
    await button(/\b2\s*clicked recently/i).waitFor();
    await button(/^1\s*suppression records$/i).waitFor();
    await button(/^1\s*unsubscribed$/i).waitFor();
    await button(/^0\s*hard bounces$/i).waitFor();
    await checkRates('38.46%', '1.71%', '0.85%');
    const rekkrdSummary = await summary.innerText();
    assert.doesNotMatch(rekkrdSummary, /ATL|44\.54%|0\.62%/);
    assert.notEqual(rekkrdSummary, atlSummary);
    await page.getByText('45 of 117 delivered').waitFor();
    await page.getByText('2 of 117 delivered').waitFor();
    await page.getByText('1 of 118 sent, including temporary bounces').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (screenshots) await page.screenshot({ path: join(screenshots, 'rekkrd-' + width + '.png'), fullPage: true });

    const search = page.getByLabel('Search email campaigns by subject');
    await search.fill('greenhouse');
    await page.getByText('No matching campaigns').waitFor();
    assert.equal(await summary.innerText(), rekkrdSummary);
    await search.fill(sharedSubject);
    assert.equal(await rows.count(), 1);
    assert.equal(await summary.innerText(), rekkrdSummary);
    await rows.getByRole('button', { name: 'Recipients' }).click();
    await page.getByText('listener0@example.test').waitFor();
    assert.equal(await page.getByText(/grower/).count(), 0);
    await close();
    await search.fill('we filmed');
    assert.equal(await rows.count(), 2);
    await rows.getByRole('button', { name: '2', exact: true }).click();
    await page.getByText(url, { exact: true }).click();
    await page.getByText('listener1@example.test').waitFor();
    await close();
    await search.clear();

    await button(/^1\s*suppression records$/i).click();
    await page.getByText('listener0@example.test').waitFor();
    assert.equal(await page.getByText(/grower\d+@|unknown@/).count(), 0);
    await button('Close suppressions').click();
    await button(/^Refresh$/i).click();
    await page.getByText(/^5 campaigns$/i).waitFor();
    await button(/^1\s*suppression records$/i).waitFor();
    assert.equal(await branch.inputValue(), 'rekkrd');
    await branch.selectOption('empty');
    await page.getByText('No tracked campaigns for No sends yet').waitFor();
    assert.equal(await rows.count(), 0);
    assert.equal(await summary.count(), 0);
    await button(/^0\s*suppression records$/i).waitFor();
    await branch.selectOption({ label: 'All branches' });
    await page.getByText(/^18 campaigns$/i).waitFor();
    await button(/^237\s*suppression records$/i).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('PASS: Email branch scope, rates, suppressions, pagination, search and drill-downs on desktop and mobile.');
} finally {
  await browser.close();
}
