// Exercise the real Trellis shell without loading .env files or contacting any provider.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const server = await createServer({
  configFile: false, envFile: false, logLevel: 'error', optimizeDeps: {entries: ['index.html']},
  server: {host: '127.0.0.1', port: 4393, strictPort: true, watch: null, hmr: false, cors: false},
  resolve: {alias: {'@': process.cwd()}},
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://fixture.example'),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('fixture-only'),
  },
  plugins: [react(), {
    name: 'nightly-offline',
    transformIndexHtml: {order: 'pre', handler: html => html.replace(/<link[^>]+fonts\.googleapis\.com[^>]+>/, '')
      .replace(/<script type="importmap">[\s\S]*?<\/script>/, '')},
  }],
});
const base = 'http://127.0.0.1:4393';
const user = {id: 'owner', role: 'authenticated', email: 'owner@fixture.example'};
const errors = [];
const actions = [];
const decisions = [];
let owner = true;
let conflict = false;
let failLoad = false;
let inquiries = 0;
let reads = 0;
const today = new Date().toISOString().slice(0, 10);
const earlier = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
const item = {
  id: 'laurel', revision: 1, status: 'pending', night: today, category: 'landscapers', name: 'Laurel Landscaping',
  domain: 'laurel.example', email: 'quotes@laurel.example', website: 'https://laurel.example/',
  contactUrl: 'https://laurel.example/contact', capturedAt: new Date().toISOString(),
  summary: 'A more specific page title would help visitors distinguish your business.',
  findings: [{title: 'Name the service area', why: 'A visitor comparing saved tabs sees only “Home”.',
    fix: 'Include landscaping and Cumming, GA in the title.', evidence: '<title>Home</title>'}],
  subject: 'One idea for your landscaping website', body: 'Hello Laurel team,\n\nHere is an idea for your homepage.',
};
const data = {
  run: {night: today, status: 'completed', checked: 5, failed: 1, added: 1, error: null},
  items: [item, {...item, id: 'pine', night: earlier, category: 'painters', name: 'Pine Painting', domain: 'pine.example', email: 'info@pine.example'}],
  needsReview: [
    {night: today, category: 'painting', domain: 'cypress.example.com', reason: 'inbox'},
    {night: today, category: 'landscaping', domain: 'orchard.example.com', reason: 'unavailable'},
  ],
};
let browser;
try {
  await server.listen();
  browser = await chromium.launch({headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? {executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH} : {})});
  const page = await browser.newPage({viewport: {width: 1440, height: 960}, serviceWorkers: 'block'});
  page.setDefaultTimeout(18000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text().slice(0, 160));
  });
  await page.addInitScript(user => {
    localStorage.setItem('sb-fixture-auth-token', JSON.stringify({
      user, access_token: 'fictional', refresh_token: 'fictional', expires_at: Date.now() / 1000 + 86400,
    }));
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async text => { window.copied = text; }}});
  }, user);
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === base && request.method() === 'GET') return route.continue();
    if (url.origin !== 'https://fixture.example') {
      errors.push('Unexpected origin: ' + url.hostname);
      return route.abort();
    }
    const reply = (json, status = 200) => route.fulfill({json, status, headers: {
      'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*',
      'content-range': '*/0', 'access-control-expose-headers': 'content-range',
    }});
    if (request.method() === 'OPTIONS') return reply({});
    const endpoint = url.pathname.split('/').pop();
    if (endpoint === 'user') return reply(user);
    if (endpoint === 'tenant-secrets') return reply({}); // Empty settings for the shell.
    if (endpoint === 'trellis_users_view') return reply([{auth_user_id: user.id, status: 'active', role: owner ? 'owner' : 'admin'}]);
    if (endpoint === 'is_trellis_admin') return reply(true);
    if (endpoint === 'sweetwater_inquiries') inquiries++;
    if (endpoint === 'sw_nightly_queue') {
      reads++;
      return failLoad ? reply({message: 'Unavailable'}, 403) : reply(data);
    }
    if (endpoint === 'sw_nightly_resolve') {
      const body = request.postDataJSON();
      decisions.push(body);
      const index = data.needsReview.findIndex(row => row.domain === body.p_domain && row.night === body.p_night);
      if (conflict || index < 0) return reply({message: 'Changed'}, 409);
      data.needsReview.splice(index, 1);
      return reply(null);
    }
    if (endpoint === 'sw_nightly_review') {
      const {p_id, p_revision, p_action, p_subject, p_body} = request.postDataJSON();
      const row = data.items.find(row => row.id === p_id);
      actions.push(p_action);
      if (conflict || row?.revision !== p_revision) return reply({message: 'Changed'}, 409);
      if (p_action === 'approve') {
        assert.equal(row.subject, p_subject);
        assert.equal(row.body, p_body);
      }
      row.revision++;
      row.status = {save: 'pending', approve: 'approved', dismiss: 'dismissed', suppress: 'suppressed'}[p_action];
      if (p_action === 'save') Object.assign(row, {subject: p_subject, body: p_body});
      if (p_action === 'suppress') Object.assign(row, {email: '', subject: '', body: ''});
      return reply(null);
    }
    if (!['GET', 'HEAD'].includes(request.method())) errors.push('Unexpected command: ' + endpoint);
    return reply([]);
  });
  const panel = page.getByRole('region', {name: 'Local prospect review'});
  const button = name => panel.getByRole('button', {name});
  const fits = async () => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  };
  const snapshot = async label => {
    if (process.env.NIGHTLY_SCREENSHOTS) await page.screenshot({path: join(process.env.NIGHTLY_SCREENSHOTS, label + '.png'), animations: 'disabled'});
  };
  await page.goto(base + '/?view=sweetwater-leads&panel=local-prospects', {timeout: 180000});
  await panel.getByText('Name the service area', {exact: true}).waitFor({timeout: 90000});
  assert.equal(inquiries, 0);
  assert.equal(await button(/Drafts · 2/).getAttribute('aria-pressed'), 'true');
  await button(/Pine Painting/).waitFor();
  await fits();
  await snapshot('morning');
  await button(/Needs Review · 2/).click();
  const sites = panel.getByRole('region', {name: 'Websites to check'});
  assert.deepEqual(await sites.getByRole('heading').allTextContents(), ['orchard.example.com', 'cypress.example.com']);
  const broken = sites.getByRole('article', {name: 'orchard.example.com'});
  await broken.getByText('Possible broken website').waitFor();
  await broken.getByText(/blocking automated visits/).waitFor();
  const link = broken.getByRole('link');
  assert.equal(await link.getAttribute('href'), 'https://orchard.example.com/');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.match(await link.getAttribute('rel'), /noopener noreferrer/);
  assert.equal(await button(/Copy|Approve draft|Send|Email draft/).count(), 0);
  assert.equal(await panel.getByRole('textbox').count(), 0);
  assert.equal(await panel.locator('a[href^="mailto:"]').count(), 0);
  await fits();
  await snapshot('needs-review-desktop');
  await page.setViewportSize({width: 390, height: 896});
  await page.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().right <= 0);
  await fits();
  await panel.getByRole('group', {name:'Review status'}).evaluate(node => node.scrollIntoView({block:'start'}));
  await snapshot('needs-review-mobile');
  page.once('dialog', dialog => dialog.dismiss());
  await broken.getByRole('button', {name: 'Dismiss'}).click();
  assert.deepEqual(decisions, []);
  conflict = true;
  page.once('dialog', dialog => dialog.accept());
  await broken.getByRole('button', {name: 'Suppress business'}).click();
  await panel.getByRole('alert').filter({hasText: /Could not update this website/}).waitFor();
  assert.equal(await panel.getByRole('article').count(), 0);
  conflict = false;
  await button('Refresh').click();
  page.once('dialog', dialog => dialog.accept());
  await broken.getByRole('button', {name: 'Suppress business'}).click();
  await button(/Needs Review · 1/).waitFor();
  assert.equal(await broken.count(), 0);
  page.once('dialog', dialog => dialog.accept());
  await sites.getByRole('button', {name: 'Dismiss'}).click();
  await panel.getByText('No websites waiting for a manual check.').waitFor();
  const suppress = {p_night: today, p_domain: 'orchard.example.com', p_action: 'suppress'};
  assert.deepEqual(decisions, [suppress, suppress, {p_night:today, p_domain:'cypress.example.com', p_action:'dismiss'}]);
  assert.deepEqual(actions, []);
  await page.setViewportSize({width: 1440, height: 960});
  await button(/Drafts · 2/).click();
  await button('Evidence').click();
  await panel.getByText('<title>Home</title>', {exact: true}).waitFor();
  await button('Email draft').click();
  assert.equal(await button(/Copy|Send/).count(), 0);
  assert.equal(await panel.locator('a[href^="mailto:"]').count(), 0);
  const subject = panel.getByLabel('Subject');
  await subject.fill('One local idea for Laurel');
  assert.equal(await button('Approve draft').count(), 0);
  page.once('dialog', dialog => dialog.dismiss());
  await button(/Needs Review · 0/).click();
  assert.equal(await subject.inputValue(), 'One local idea for Laurel');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', {name:'Inbound inquiries'}).click();
  assert.equal(await subject.inputValue(), 'One local idea for Laurel');
  conflict = true;
  const readsBeforeSave = reads;
  await button('Save draft').click();
  await panel.getByRole('alert').filter({hasText: /Your edits are still here/}).waitFor();
  assert(reads > readsBeforeSave);
  assert.equal(await subject.inputValue(), 'One local idea for Laurel');
  assert.equal(item.revision, 1);
  assert.equal(await button('Approve draft').count(), 0);
  conflict = false;
  await button('Save draft').click();
  await button('Approve draft').waitFor();
  assert.equal(item.status, 'pending');
  assert.equal(item.subject, 'One local idea for Laurel');
  await button('Approve draft').click();
  await button('Copy approved email').click();
  await page.waitForFunction(() => window.copied);
  assert.equal(await page.evaluate(() => window.copied), 'To: ' + item.email + '\nSubject: ' + item.subject + '\n\n' + item.body);
  await page.emulateMedia({media: 'print'});
  assert.equal((await page.locator('body').innerText()).trim(), (await page.locator('.sw-nightly-report').innerText()).trim());
  assert.doesNotMatch(await page.locator('body').innerText(), /quotes@|One local idea|<title>|Pine Painting/);
  await page.emulateMedia({media: 'screen'});
  await page.setViewportSize({width: 390, height: 844});
  await fits();
  await page.getByText('Approved email copied.', {exact: true}).waitFor({state:'hidden'});
  await panel.getByRole('article').evaluate(node => node.scrollIntoView({block:'center'}));
  await snapshot('mobile');
  await panel.getByLabel('Email body').fill('A revised draft.');
  assert.equal(await button('Copy approved email').count(), 0);
  await button('Save draft').click();
  await button('Approve draft').waitFor();
  assert.equal(item.status, 'pending');
  page.once('dialog', dialog => dialog.accept());
  await button('Dismiss').click();
  await panel.getByRole('article', {name: 'Pine Painting'}).waitFor();
  await button(/Archive · 1/).click();
  assert.equal(await button('Email draft').count(), 0);
  page.once('dialog', dialog => dialog.accept());
  await button('Suppress business').click();
  await panel.getByRole('combobox').locator('option').filter({hasText: /suppressed/}).waitFor({state:'attached'});
  assert.equal(await button('Email draft').count(), 0);
  await fits();
  await button(/Drafts · 1/).click();
  await button('Email draft').click();
  conflict = true;
  await button('Approve draft').click();
  await panel.getByRole('alert').waitFor();
  assert.equal(await button('Copy approved email').count(), 0);
  await button('Refresh').click();
  await button('Email draft').click();
  await subject.fill('Edited while another session had this open');
  data.items[1].revision++;
  await button('Save draft').click();
  await panel.getByRole('alert').filter({hasText: /Could not update/}).waitFor();
  assert.equal(await panel.getByRole('article').count(), 0);
  failLoad = true;
  await button('Refresh').click();
  await panel.getByText(/Could not load local prospects/).waitFor();
  assert.equal(await panel.getByRole('article').count(), 0);
  failLoad = false;
  data.items = [];
  delete data.needsReview;
  data.run = {...data.run, night: earlier, status:'running'};
  await page.clock.setFixedTime(new Date(today + 'T16:00:00Z'));
  await button('Refresh').click();
  await panel.getByText(/No drafts waiting/).waitFor();
  await panel.getByText(/Last night’s search did not finish/).waitFor();
  await button(/Needs Review · 0/).waitFor();
  data.needsReview = [{night: today, category: 'landscaping', domain: 'javascript:alert(1)', reason: 'unavailable'}];
  await button('Refresh').click();
  await panel.getByRole('alert').filter({hasText: /Could not verify the websites/}).waitFor();
  assert.equal(await panel.getByRole('link').count(), 0);
  data.needsReview = [
    {night: today, category: 'painting', domain: 'orchard.example.com', reason: 'franchise'},
    {night: today, category: 'home improvement', domain: 'office.local', reason: 'unavailable'},
  ];
  await page.reload({timeout:180000});
  await panel.getByText('Franchise mentioned').waitFor({timeout: 90000});
  assert.equal(await button(/Needs Review · 2/).getAttribute('aria-pressed'), 'true');
  await sites.getByText(/reserved domain/).waitFor();
  assert.equal(await sites.getByRole('article', {name: 'office.local'}).getByRole('link').count(), 0);
  await page.getByRole('button', {name: 'Inbound inquiries'}).click();
  await page.getByText(/No inquiries match/).waitFor();
  assert(inquiries > 0);
  owner = false;
  const count = reads;
  await page.goto(base + '/?view=sweetwater-leads&panel=local-prospects', {timeout: 180000});
  await page.getByText(/Couldn’t verify an active Trellis owner/).waitFor({timeout: 90000});
  assert.equal(reads, count);
  assert.equal(await page.getByRole('button', {name: 'Local prospects'}).count(), 0);
  assert.deepEqual(actions, ['save', 'save', 'approve', 'save', 'dismiss', 'suppress', 'approve', 'save']);
  assert.deepEqual(errors, []);
  console.log('Nightly prospect review passed desktop, mobile, print, owner access, manual checks, stale runs, saved revisions and no sending.');
} catch (error) {
  console.error({actions, reads, inquiries, errors});
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
