import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { chromium } = process.env.PLAYWRIGHT_MODULE ? await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href) : await import('playwright');
const base = new URL(process.env.STUDIO_TEST_URL || 'http://localhost:3016').origin;
const suppressions = [
  { email: 'collector13@example.test', scope: 'rekkrd', reason: 'unsubscribe' },
  { email: 'collector13@example.test', scope: 'global', reason: 'bounce' },
  { email: 'collector12@example.test', scope: 'global', reason: 'unsubscribe' },
  { email: 'collector9@example.test', scope: 'spectiq', reason: 'unsubscribe' },
  { email: 'collector10@example.test', scope: 'global', reason: 'bounce' },
];
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, accept-profile, range, range-unit, prefer',
  'Access-Control-Expose-Headers': 'Content-Range',
};
let releaseFirstCheck;
const firstCheck = new Promise(resolve => { releaseFirstCheck = resolve; });
let simulateFailure = false;
async function mockProfiles(route) {
  const request = route.request();
  const { origin, pathname, searchParams } = new URL(request.url());
  if (!pathname.startsWith('/rest/v1/')) return origin === base ? route.continue() : route.fulfill({ body: '' });
  if (request.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
  if (pathname !== '/rest/v1/email_suppressions') return route.fulfill({ headers, json: [] });
  const scopes = searchParams.get('scope')?.slice(4, -1).replaceAll('"', '').split(',') ?? [];
  if (searchParams.has('email')) {
    const details = suppressions.filter(row => searchParams.get('email') === `eq.${row.email}`
      && (!searchParams.has('scope') || scopes.includes(row.scope)));
    return route.fulfill({ headers, json: details.map(row => ({ ...row, created_at: '2026-12-20T12:00:00Z' })) });
  }
  await firstCheck;
  if (simulateFailure) return route.fulfill({ status: 403, headers, json: { message: 'Test read denied' } });
  const matching = suppressions
    .filter(row => scopes.includes(row.scope) && searchParams.get('reason') === `eq.${row.reason}`)
    .sort((a, b) => a.email.localeCompare(b.email))
    .map(({ email }) => ({ email }));
  // A server cap below the requested page size must not hide later unsubscribes.
  const offset = Number(searchParams.get('offset') || 0);
  const data = matching.slice(offset, offset + 1);
  const range = `${data.length ? `${offset}-${offset}` : '*'}/${matching.length}`;
  return route.fulfill({ headers: { ...headers, 'Content-Range': range }, json: data });
}

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', mockProfiles);
  await page.goto(`${base}/tests/fixtures/profiles.html`, { timeout: 90000 });
  const business = page.getByLabel('Select business');
  const rows = page.locator('tbody tr');
  const row = i => rows.filter({ hasText: `collector${i}@example.test` });
  const consent = page.getByLabel('Email consent filter');
  const totals = page.getByRole('group', { name: 'Email consent totals' });
  const statuses = [[13, 'Unsubscribed'], [12, 'Unsubscribed'], [11, 'Unverified'], [10, 'Subscribed'], [9, 'Not opted in']];
  const counts = { Subscribed: 6, 'Not opted in': 5, Unsubscribed: 2, Unverified: 1 };
  assert.equal(await business.locator('option', { hasText: 'ATL Urban Farms' }).count(), 0);
  await business.selectOption({ label: 'Rekkrd' });
  try {
    await row(12).getByText('Checking…', { exact: true }).waitFor();
  } finally {
    releaseFirstCheck();
  }
  for (const [i, status] of statuses) await row(i).getByText(status, { exact: true }).waitFor();
  for (const [label, count] of Object.entries(counts)) {
    assert.match(await totals.innerText(), new RegExp(`\\b${count}\\s*${label}\\b`, 'i'));
  }
  await page.getByRole('button', { name: /Filters/ }).click();
  assert.equal(await page.getByRole('columnheader', { name: 'Email consent', exact: true }).count(), 1);
  assert.equal(await page.getByRole('columnheader', { name: 'Source', exact: true }).count(), 0);
  assert.equal(await page.getByRole('columnheader', { name: 'Contact', exact: true }).count(), 0);
  assert.equal(await page.getByRole('columnheader', { name: 'Membership', exact: true }).count(), 1);
  assert.equal(await page.getByRole('columnheader', { name: 'Last login', exact: true }).count(), 1);
  assert.equal(await page.getByRole('columnheader', { name: 'Orders', exact: true }).count(), 0);
  await row(13).getByText('(404) 555-0113', { exact: true }).waitFor();
  await row(13).getByText('Nov 18, 2026', { exact: true }).waitFor();
  const closeProfile = page.getByRole('button', { name: 'Close profile' });
  await row(13).click();
  await page.getByText(/Unsubscribed for this business on/).waitFor();
  await closeProfile.click();
  await row(12).click();
  await page.getByText(/Unsubscribed across all businesses on/).waitFor();
  await closeProfile.click();
  await row(9).click();
  await page.getByText(/No email activity yet/).waitFor();
  assert.equal(await page.getByText(/Unsubscribed for this business/).count(), 0);
  await closeProfile.click();
  for (const [label, count] of Object.entries(counts)) {
    await consent.selectOption({ label });
    assert.equal(await rows.count(), count, label);
    assert.equal(await rows.getByText(label, { exact: true }).count(), count, label);
  }
  await page.getByRole('button', { name: 'Clear filters' }).click();
  assert.equal(await rows.count(), 10);

  // A business switch resets the filter and must not carry over a branch unsubscribe.
  await consent.selectOption({ label: 'Unsubscribed' });
  await business.selectOption({ label: 'Spectiq' });
  await row(13).getByText('Subscribed', { exact: true }).waitFor();
  assert.equal(await rows.count(), 3);
  await row(12).getByText('Unsubscribed', { exact: true }).waitFor();
  await row(9).getByText('Unsubscribed', { exact: true }).waitFor();

  simulateFailure = true;
  await business.selectOption({ label: 'Rekkrd' });
  const alert = page.getByRole('alert').filter({ hasText: 'Could not check unsubscribe records' });
  await alert.waitFor();
  assert.equal(await rows.getByText('Unverified', { exact: true }).count(), 10);
  simulateFailure = false;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await alert.waitFor({ state: 'hidden' });
  await row(12).getByText('Unsubscribed', { exact: true }).waitFor();
  if (!await consent.isVisible()) await page.getByRole('button', { name: /Filters/ }).click();
  assert.equal(await rows.count(), 10);
  await page.getByRole('button', { name: '2', exact: true }).click();
  assert.equal(await rows.count(), 4);
  await page.getByLabel('Collection filter').selectOption('empty');
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().innerText(), /Records added: 0/);
  assert.ok(!(await rows.first().innerText()).includes('Records added: Unknown'));
  await page.getByLabel('Plan filter').selectOption('Studio');
  assert.equal(await rows.count(), 1);
  await page.getByLabel('Subscription activity').selectOption('active');
  assert.equal(await rows.count(), 0);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Collection filter').selectOption('unknown');
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().innerText(), /Records added: Unknown/);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Collection filter').selectOption('has_records');
  assert.equal(await rows.count(), 10);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Plan filter').selectOption('Studio');
  assert.equal(await rows.count(), 6);
  await page.getByLabel('Subscription activity').selectOption('active');
  assert.equal(await rows.count(), 4);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Plan filter').selectOption('__unknown');
  assert.equal(await rows.count(), 2);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Sort profiles').selectOption('signup-oldest');
  assert.match(await rows.first().innerText(), /collector0@example\.test/);
  assert.ok(!(await rows.first().innerText()).includes('null null'));
  await rows.first().click();
  await page.getByRole('region', { name: 'Signup and subscriptions' }).waitFor();
  await page.getByRole('heading', { name: 'collector0@example.test', exact: true }).waitFor();
  await page.reload();
  await page.getByLabel('Select business').selectOption({ label: 'Rekkrd' });
  await page.getByRole('button', { name: /Filters/ }).click();
  await page.getByLabel('Sort profiles').selectOption('ending');
  assert.match(await rows.first().innerText(), /Period ended/);
  await page.getByLabel('Sort profiles').selectOption('records');
  assert.match(await rows.first().innerText(), /Records added: 120/);
  await row(12).getByText('Unsubscribed', { exact: true }).waitFor();
  await page.screenshot({ path: 'tests/fixtures/profiles-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Sort profiles').selectOption('signup-newest');
  for (const [i, status] of statuses) {
    const card = page.getByRole('button').filter({ hasText: `collector${i}@example.test` });
    await card.getByText(status, { exact: true }).waitFor();
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.screenshot({ path: 'tests/fixtures/profiles-mobile.png', fullPage: true });
  await page.getByLabel('Collection filter').selectOption('empty');
  assert.ok(await page.getByText('Signed up:', { exact: false }).first().isVisible());
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
  console.log('Profiles desktop/mobile consent, branch switching, retry, filters, sorting, pagination, drawer, and layout passed.');
} finally {
  await browser.close();
}
