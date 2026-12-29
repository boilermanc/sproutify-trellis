import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { preview } from 'vite';

// Exercise the built app, including first paint and auth hydration, with all
// network traffic outside the local preview replaced by synthetic responses.
const { chromium } = process.env.PLAYWRIGHT_MODULE
  ? await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
  : await import('playwright');
const browser = await chromium.launch({ headless: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
const base = new URL(server.resolvedUrls.local[0]).origin;
const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.setDefaultTimeout(10000);

const branches = [
  ['atlurbanfarms', 'ATL Urban Farms', 'atl'], ['rejoice', 'Rejoice'],
  ['pera-home', 'Pera Home'], ['sweetwater-technology', 'Sweetwater Technology'],
  ['sproutify-home', 'Sproutify Home', 'home'],
  ['rekkrd', 'Rekkrd', 'rekkrd'],
].map(([slug, name, spoke_connection_id]) => ({ id: slug, slug, name, spoke_connection_id, is_active: true }));
const connection = (id, table_type) => ({
  id, name: id, status: 'active', last_tested_at: new Date().toISOString(),
  tables: [{ enabled: true, table_type, table_name: table_type }],
});
const user = { id: 'fixture', email: 'preview@example.invalid' };
const script = Promise.withResolvers();
const counts = Promise.withResolvers();
let orders = Promise.withResolvers();
const profiles = Promise.withResolvers();
const longerWindow = Promise.withResolvers();
let countRequests = 0;
let metaRequests = 0;
let failSignup = false;
let failCounts = false;
let failOrders = false;
let peraLinked = false;

await page.addInitScript(user => {
  localStorage.setItem('sb-dashboard-auth-token', JSON.stringify({
    access_token: 'fixture', refresh_token: 'fixture', expires_at: Date.now() / 1000 + 3600, user,
  }));
}, user);

await page.route('**/*', async route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin === base) {
    if (request.resourceType() === 'script') await script.promise;
    return route.continue();
  }
  if (url.origin !== 'https://dashboard.invalid') return route.fulfill({ status: 200, body: '' });
  const respond = json => route.fulfill({ json, headers: { 'access-control-allow-origin': '*' } });
  const name = url.pathname.split('/').at(-1);
  if (name === 'user') return respond(user);
  if (name === 'branches') return respond(branches);
  if (name === 'spoke_connections') return respond([
    connection('atl', 'orders'), connection('home', 'customers'),
    ...(peraLinked ? [{ ...connection('pera', 'customers'), tables: [] }] : []),
  ]);
  if (name === 'tenant-secrets') return respond({ secrets: {} });
  if (name === 'business-overview-counts') {
    countRequests++;
    const { window, branch_ids, include_billing } = request.postDataJSON();
    assert.equal(include_billing, true);
    const expected = ['atlurbanfarms', 'rejoice', 'rekkrd', 'sproutify-home', 'sweetwater-technology'];
    if (peraLinked) expected.push('pera-home', 'frontageiq', 'once-upon-a-drawing');
    assert.deepEqual(branch_ids.sort(), expected.sort());
    await counts.promise;
    if (window === '30d') await longerWindow.promise;
    if (failCounts) return respond({ refreshed_at: new Date().toISOString(), counts: {}, billing: {} });
    return respond({
      refreshed_at: new Date().toISOString(),
      counts: { atlurbanfarms: window === '30d' ? 40 : 2, rejoice: failSignup ? null : 0, rekkrd: 0,
        'sweetwater-technology': 0, ...(peraLinked ? { 'pera-home': 0, frontageiq: 0, 'once-upon-a-drawing': 0 } : {}) },
      billing: {
        'sproutify-home': { paying: failSignup ? null : 4, expired: 0, ending: 2 },
        rekkrd: { paying: 0, expired: window === '30d' ? 8 : 1, ending: 3 },
      },
    });
  }
  if (name === 'spoke-query') {
    const { connection_id, table_type } = request.postDataJSON();
    assert.notEqual(connection_id, 'pera', 'the signup-only connection cannot query customer tables');
    if (table_type === 'orders') await orders.promise;
    if (table_type === 'customers') await profiles.promise;
    const failed = failOrders && table_type === 'orders';
    return respond({
      connection_id, errors: failed ? ['source unavailable'] : [],
      tables: failed ? [] : [{ table_name: table_type, field_mapping: { id: 'id' }, rows: [] }],
    });
  }
  if (name === 'meta-insights') {
    metaRequests++;
    return respond({ connected: true, instagram: { followers: 123 } });
  }
  if (name === 'system-health') return respond({
    version: 1, webhooks: [], spokes: [],
    systems: [{ key: 'publisher', status: 'down', code: 'MISSING', name: 'Test publisher', detail: 'Route unavailable' }],
  });
  return respond([]);
});

const card = name => page.getByRole('button', { name });
const updated = () => page.getByRole('status').filter({ hasText: 'Updated' }).waitFor();
const screenshot = async name => {
  if (process.env.DASHBOARD_PREVIEW) await page.screenshot({ path: `${process.env.DASHBOARD_PREVIEW}/${name}.png` });
};
try {
  await page.goto(base, { waitUntil: 'commit' });
  await page.getByText('Loading Trellis…').waitFor();
  script.resolve();
  await page.getByRole('heading', { name: 'Your business' }).waitFor();
  await page.getByRole('status').filter({ hasText: 'Loading dashboard' }).waitFor();
  await screenshot('loading');
  counts.resolve();
  await card(/new registrations/i).getByText('2', { exact: true }).waitFor();
  await card(/client portal enrollments/i).getByText('0', { exact: true }).waitFor();
  await card(/loading orders/i).waitFor();
  orders.resolve();
  await card(/provisional.*first-time buyers/i).getByText('0', { exact: true }).waitFor();
  profiles.resolve();
  await updated();
  assert.equal(countRequests, 1);
  assert.equal(metaRequests, 0);
  await card(/3\/5 branches verified/i).waitFor();
  await card(/new paying customers/i).getByText('4', { exact: true }).waitFor();
  await card(/trials expired/i).getByText('1', { exact: true }).waitFor();
  await card(/trials ending soon/i).getByText('5', { exact: true }).waitFor();
  await screenshot('dashboard');
  await card(/trials ending soon/i).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText(/extra day after/).waitFor();
  await dialog.getByText(/signup trial ends/).waitFor();
  await dialog.getByText('Not applicable').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  // A late response from the previous period cannot overwrite the new one.
  const slow = page.waitForRequest(request => request.url().endsWith('business-overview-counts') && request.postDataJSON().window === '30d');
  await card(/^30d$/).click();
  await slow;
  await card(/^7d$/).click();
  await updated();
  longerWindow.resolve();
  await page.waitForLoadState('networkidle');
  assert.equal(await card(/new registrations/i).getByText('2', { exact: true }).count(), 1);
  assert.equal(countRequests, 3);
  failSignup = true;
  await card(/refresh dashboard/i).click();
  await card(/new registrations.*1 failed/i).waitFor();
  await card(/new paying customers.*Rekkrd.*1 failed/i).getByText('0', { exact: true }).waitFor();
  await card(/trials ending soon/i).getByText('5', { exact: true }).waitFor();
  await updated();
  assert.equal(countRequests, 4);
  await card(/^30d$/).click();
  await card(/trials expired/i).getByText('8', { exact: true }).waitFor();
  await card(/trials ending soon/i).getByText('5', { exact: true }).waitFor();
  await card(/new paying customers/i).click();
  await dialog.getByText(/could not confirm current payment tracking/).waitFor();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await screenshot('mobile');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const mobileSage = page.locator('main > header').getByRole('button', { name: 'Open Sage' });
  await mobileSage.click();
  await card(/^close sage$/i).click();
  assert.ok(await mobileSage.isVisible());
  await card(/trials ending soon/i).click();
  await dialog.getByText(/extra day after/).waitFor();
  await card(/close details/i).click();
  await card(/new registrations/i).click();
  await dialog.getByText('Source error').waitFor();
  await card(/close details/i).click();
  await page.getByRole('tab', { name: /branches/i }).click();
  await page.getByText('123', { exact: true }).first().waitFor();
  assert.equal(metaRequests, branches.length);
  await card(/^1 issue$/i).click();
  await page.locator('#system-health:focus').waitFor();
  await screenshot('mobile-health');
  await card(/branch scope/i).click();
  await card(/^none$/i).click();
  await page.getByText('No branches available in this view').waitFor();
  await card(/^Pera Home pera-home/i).click();
  await card(/apply scope/i).click();
  await card(/new registrations/i).click();
  await dialog.getByText(/awaiting its Supabase connection/).waitFor();
  await page.keyboard.press('Escape');
  failOrders = true;
  failSignup = false;
  peraLinked = true;
  branches.find(branch => branch.slug === 'pera-home').spoke_connection_id = 'pera';
  // Exercise the full eight-branch count request after linking Pera Home.
  const longBranchName = 'Once Upon A Drawing Illustration and Publishing Studio';
  branches.push(
    { id: 'frontageiq', slug: 'frontageiq', name: 'FrontageIQ', is_active: true },
    { id: 'once-upon-a-drawing', slug: 'once-upon-a-drawing', name: longBranchName, is_active: true },
  );
  await page.reload();
  await card(/source error.*first-time buyers/i).getByText('—').waitFor();
  for (const period of ['7d', '30d']) {
    await card(new RegExp('^' + period + '$')).click();
    await card(/6\/7 branches verified/i).click();
    const row = dialog.getByText('Pera Home', { exact: true }).locator('../..');
    await row.getByText('Verified', { exact: true }).waitFor();
    await row.getByText('0', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
  }
  failOrders = false;
  await card(/refresh dashboard/i).click();
  await card(/provisional.*first-time buyers/i).getByText('0', { exact: true }).waitFor();
  await updated();
  failOrders = true;
  orders = Promise.withResolvers();
  await card(/refresh dashboard/i).click();
  await card(/6\/7 branches verified/i).waitFor();
  await card(/loading orders/i).getByText('…', { exact: true }).waitFor();
  orders.resolve();
  await card(/source error.*first-time buyers/i).getByText('—').waitFor();
  await updated();
  failCounts = true;
  await card(/refresh dashboard/i).click();
  await page.getByRole('status').filter({ hasText: 'Could not refresh business data' }).waitFor();
  await card(/source error.*new paying customers/i).getByText('—').waitFor();

  // Single-branch views show the selected name instead of a branch count.
  await page.setViewportSize({ width: 320, height: 720 });
  await card(/^open navigation$/i).click();
  await card(/^content studio$/i).click();
  await card(/^motion posts$/i).click();
  const picker = page.locator('#studio-branch-picker');
  await picker.click();
  await page.locator('main > header').getByText(longBranchName, { exact: true }).click();
  const label = picker.locator('span:visible');
  assert.equal(await label.innerText(), longBranchName);
  assert.ok(await label.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'));
  const sageBounds = await mobileSage.boundingBox();
  assert.ok(sageBounds && sageBounds.width >= 44 && sageBounds.x >= 0 && sageBounds.x + sageBounds.width <= 320);
  await mobileSage.click();
  await card(/^close sage$/i).click();
  assert.deepEqual(errors, []);
  console.log('Dashboard startup, independent reads, scope, refresh, failures, accessibility and mobile layout passed.');
} finally {
  await browser.close();
  server.httpServer.close();
}
