import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = process.env.PLAYWRIGHT_MODULE
  ? await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
  : await import('playwright');
const base = new URL(process.env.STUDIO_TEST_URL || 'http://127.0.0.1:3015').origin;
const screenshots = process.env.EMAIL_SCREENSHOT_DIR;
const url = 'https://rekkrd.example.test/collection';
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

// Five Rekkrd sends total 118 accepted, 117 delivered, 45 tracked opens and two clicks.
const stats = campaigns.map(({ id, launched_at }) => {
  const [sent, opened] = { r0: [31, 16], r1: [30, 14], r2: [19, 3], r3: [30, 12], r4: [8, 0] }[id] || [100, 70];
  const bounced = Number(id === 'r1');
  return { campaign_id: id, sent, delivered: sent - bounced, opened, clicked: id === 'r3' ? 2 : 0, bounced, last_event_at: launched_at };
});
const recipients = stats.flatMap(stat => Array.from({ length: stat.delivered }, (_, i) => ({
  email: (stat.campaign_id.startsWith('r') ? 'listener' : 'grower') + i + '@example.test',
  campaign_id: stat.campaign_id, delivered: true, clicked: i < stat.clicked,
  // One distinct opener in the second send, then three new openers on the reminder.
  opened: stat.campaign_id === 'r1' ? i < 13 || i === 20
    : stat.campaign_id === 'r2' ? i >= 16 : i < stat.opened,
  last_event_at: stat.last_event_at,
})));
const tables = {
  campaigns,
  campaign_stats_by_id: stats,
  campaign_recipient_status_by_id: recipients,
  campaign_link_clicks_by_id: [{ campaign_id: 'r3', link_url: url, clicks: 2, unique_clickers: 2 }],
  email_events: recipients.flatMap(row => ['delivered', 'opened', 'clicked'].filter(type => row[type]).map(event_type => ({
    campaign_id: row.campaign_id, email: row.email, event_type, occurred_at: row.last_event_at, link_url: url,
  }))),
  campaign_sends: [{ resend_email_id: 'atl-send', campaign_id: 'a0' }],
  email_suppressions: [
    { email: 'listener0@example.test', reason: 'unsubscribe', scope: 'rekkrd' },
    { email: 'grower0@example.test', reason: 'bounce', scope: 'global', resend_email_id: 'atl-send' },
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
  if (searchParams.get('select') === 'resend_email_id:detail->>email_id') {
    rows = rows.map(({ resend_email_id }) => ({ resend_email_id }));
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

    await page.getByText(/^12 campaigns$/i).waitFor();
    await button(/^1\s*hard bounces$/i).waitFor();
    await button(/^0\s*complaints$/i).waitFor();
    await button('Next campaign page').click();
    await page.getByText(/Page 2 of 2/i).waitFor();
    await branch.selectOption('rekkrd');
    await page.getByText(/^5 campaigns$/i).waitFor();
    await page.getByText(/Page 1 of 1/i).waitFor();
    assert.equal(await rows.count(), 5);
    assert.equal(await rows.filter({ hasText: 'Rekkrd Newsletter' }).count(), 5);
    await button(/13\s*opened both/i).waitFor();
    await button(/13\s*opened 2 of 3/i).waitFor();
    await button(/12\s*opened 3 of 5/i).waitFor();
    await button(/2\s*clicked recently/i).waitFor();
    await button(/^1\s*suppressed$/i).waitFor();
    await button(/^1\s*unsubscribed$/i).waitFor();
    await button(/^0\s*hard bounces$/i).waitFor();
    for (const [label, value] of [['Tracked Open Rate', '38%'], ['Click Rate', '2%'], ['Bounce Rate', '1%']]) {
      await page.getByText(label, { exact: true }).locator('..').getByText(value, { exact: true }).waitFor();
    }
    await page.getByText('45 of 117 delivered').waitFor();
    await page.getByText('2 of 117 delivered').waitFor();
    await page.getByText('1 of 118 sent, including temporary bounces').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (screenshots) await page.screenshot({ path: join(screenshots, 'rekkrd-' + width + '.png'), fullPage: true });

    const search = page.getByLabel('Search email campaigns by subject');
    await search.fill('greenhouse');
    await page.getByText('No matching campaigns').waitFor();
    await search.fill(sharedSubject);
    assert.equal(await rows.count(), 1);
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

    await button(/^1\s*suppressed$/i).click();
    await page.getByText('listener0@example.test').waitFor();
    assert.equal(await page.getByText(/grower0|unknown@/).count(), 0);
    await button('Close suppressions').click();
    await button(/^Refresh$/i).click();
    await page.getByText(/^5 campaigns$/i).waitFor();
    await button(/^1\s*suppressed$/i).waitFor();
    assert.equal(await branch.inputValue(), 'rekkrd');
    await branch.selectOption('empty');
    await page.getByText('No tracked campaigns for No sends yet').waitFor();
    assert.equal(await rows.count(), 0);
    await button(/^0\s*suppressed$/i).waitFor();
    await branch.selectOption({ label: 'All branches' });
    await page.getByText(/^18 campaigns$/i).waitFor();
    await button(/^3\s*suppressed$/i).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('PASS: Email branch scope, rates, suppressions, pagination, search and drill-downs on desktop and mobile.');
} finally {
  await browser.close();
}
