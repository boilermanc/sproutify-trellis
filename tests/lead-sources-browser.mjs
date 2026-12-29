import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const { chromium } = process.env.PLAYWRIGHT_MODULE ? await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href) : await import('playwright');
const base = process.env.STUDIO_TEST_URL || 'http://127.0.0.1:3167';
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}),
});

const date = '2026-12-01T17:00:00Z';
const inquiry = {
  id: 'request', name: 'Morgan Fields', intent: 'legacy-card', contact_method: 'callback', phone: '555-0101',
  email: null, is_test: false, context: {summary:'Please call about automating our appointment reminders.'},
  source: 'card-callback', entry_page: '/card', request_id: 'sample-callback',
  messages: [], consent: {}, created_at: date, updated_at: date,
  status: 'new', notes: '', notification_status: 'sent', notification_attempts: 1,
};
const ticket = {
  name: 'Sam Builder', status: 'in_progress', message: 'Parcel review request\nParcel ID: 123\nCounty: Forsyth\nIntended use: Townhomes',
  id: 'a3866897-734f-416b-b38d-690d56678092', created_at: date, email: 'builder@example.test',
};
const errors = [];
const hits = [];
let extraPipeline = true;
let incomplete = false;
let pipelinesFail = false;
let allowed = true;
let frontageError = 0;
let older = false;
try {
  const page = await browser.newPage({ viewport: {width: 1280, height: 900} });
  page.setDefaultTimeout(20000);
  page.setDefaultNavigationTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', e => {
    if (e.type() === 'error' && !e.text().startsWith('Failed to load resource')) errors.push(e.text());
  });
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === base) return route.continue();
    const endpoint = url.pathname.split('/').pop();
    const params = url.searchParams;
    const reply = (json, status = 200, headers = {}) => route.fulfill({ json, status, headers: {
      'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', ...headers,
    }});
    const rows = (items, count = items.length) => reply(items, 200, { 'content-range': '0-' + Math.max(items.length - 1, 0) + '/' + count });
    if (req.method() === 'OPTIONS') return reply({}, 200, {'access-control-allow-headers':'*','access-control-allow-methods':'*'});
    hits.push(endpoint);
    switch (endpoint) {
      case 'lead_pipelines': {
        if (pipelinesFail) return reply({message: 'Unavailable'}, 403);
        const farm = {id: 'tower', name: 'Tower Farm Inquiries', stages: ['new','contacted'], branch_id: 'branch-4'};
        if (!params.get('branch_id')?.includes(farm.branch_id)) return rows([]);
        return rows(extraPipeline ? [farm, {...farm, id: 'trade', name: 'Trade inquiries'}] : [farm]);
      }
      case 'leads': {
        assert.equal(params.get('branch_id'), 'eq.branch-4');
        const pipeline = params.get('pipeline_id')?.slice(3);
        const offset = Number(params.get('offset'));
        if (offset && incomplete) return rows([], 2);
        const name = pipeline === 'trade' ? 'Trade' : offset ? 'Second' : 'First';
        const lead = {id:name, branch_id:'branch-4', pipeline_id:pipeline, status:'open', stage:'new', created_at:date,
          source:'manual', profile:{first_name:name,last_name:'Farmer',email:name.toLowerCase()+'@example.test'}};
        // Simulate an API cap lower than the requested page size.
        return rows([lead], pipeline === 'trade' ? 1 : 2);
      }
      case 'is_trellis_admin': return reply(allowed);
      case 'sweetwater_inquiries':
        if (req.method() === 'PATCH') {
          assert.equal(params.get('updated_at'), 'eq.' + date);
          return reply({...inquiry,...req.postDataJSON()});
        }
        return rows([
          inquiry,
          {...inquiry,id:'website',name:'Casey Green',contact_method:'email',intent:'website-contact',source:'website:/services'},
          {...inquiry,id:'event',name:'Alex Lee',contact_method:'email',intent:'greenhouse-interest',status:'closed'},
          ...(!params.has('is_test') ? [{...inquiry,id:'test',name:'Test entry',is_test:true}] : []),
        ]);
      case 'spectiq_prospecting_access_status': return reply({authorized:allowed,role_ok:allowed});
      case 'spectiq-inbound-leads':
        return reply({leads:[
          {id:'signup',name:'Taylor',form:'landing_early_access',consented_at:date,phone:'555-0102',status:'unsubscribed'},
          {id:'demo',name:'Jamie',form:'demo-request-v1',consented_at:date,email:'demo@example.test'},
        ],hasMore:false});
      case 'spectiq_inbound_lead_followups': return rows([{signup_id:'demo',stage:'demo_booked'}]);
      case 'frontageiq-inbound-leads':
        if (frontageError) return reply({error:'Unavailable'}, frontageError);
        older = req.postDataJSON().offset === 25;
        return reply({leads:[older ? {...ticket, name:'Earlier request'} : ticket],hasMore:!older});
      default: return rows([]);
    }
  });
  const show = text => page.getByText(text, {exact:true}).first().waitFor();
  const select = name => page.getByRole('group',{name:'Lead sources'}).getByRole('button',{name}).click();
  const scope = slug => page.getByLabel('Branch scope').selectOption(slug);
  const snap = async name => {
    if (process.env.LEAD_SCREENSHOTS) await page.screenshot({path:join(process.env.LEAD_SCREENSHOTS,name+'.png'),fullPage:true});
  };
  await page.goto(base + '/tests/fixtures/lead-sources.html', { waitUntil: 'domcontentloaded' });
  await show('Second Farmer');
  assert.equal(hits.filter(item => item === 'leads').length, 2);
  assert(!hits.includes('sweetwater_inquiries') && !hits.includes('spectiq-inbound-leads') && !hits.includes('frontageiq-inbound-leads'));
  await select(/Trade inquiries/);
  await show('Trade Farmer');
  assert.equal(await page.getByText('First Farmer').count(),0);
  incomplete = true;
  await select(/Tower Farm Inquiries/);
  await page.getByText(/Could not load the complete lead list/).waitFor();
  assert.equal(await page.getByText('First Farmer').count(), 0);
  incomplete = false;
  extraPipeline = false;
  await page.reload();
  await show('Second Farmer');
  await select(/Sweetwater Technology/);
  await show('Morgan Fields');
  await show('Card callback');
  assert.equal(await page.getByText(/Test entry/).count(), 0);
  await page.getByLabel('Include test inquiries').check();
  await show('TEST · Test entry');
  await page.getByLabel('Include test inquiries').uncheck();
  await page.getByText(/3 inquiries/).waitFor();
  await page.getByRole('button',{name:/Morgan Fields/}).click();
  await show('Phone callback');
  await snap('lead-sources');
  await page.getByLabel('Internal notes').fill('Follow up Friday');
  await show('Unsaved notes');
  await page.getByRole('button',{name:/Morgan Fields/}).click();
  await show('Unsaved notes');
  page.once('dialog', dialog => dialog.dismiss());
  await select(/SpectIQ/);
  assert.equal(await page.getByLabel('Internal notes').inputValue(), 'Follow up Friday');
  await page.getByRole('button',{name:'Save follow-up'}).click();
  await show('Follow-up saved.');
  await select(/SpectIQ/);
  await page.getByText(/555-0102/).waitFor();
  await show('Unsubscribed from updates');
  assert.equal(await page.getByLabel('Follow-up status for Jamie').inputValue(), 'demo_booked');
  await select(/FrontageIQ/);
  await show('Sam Builder');
  await show('In progress');
  await page.getByText('Review request',{exact:true}).click();
  await page.getByText(/Intended use: Townhomes/).waitFor();
  await page.getByRole('button',{name:'Older reviews'}).click();
  await show('Earlier request');
  assert(older);
  await scope('sweetwater-urban-farms');
  await show('No lead source connected for Sweetwater Urban Farms');
  assert.equal(await page.getByText('Morgan Fields').count(), 0);

  await page.setViewportSize({width:390,height:844});
  for (const [slug, contact] of [['sweetwater-technology','Morgan Fields'],['spectiq','Taylor'],['frontageiq','Sam Builder']]) {
    await scope(slug);
    await show(contact);
    assert.equal(await page.getByText(/Add Lead|No pipeline configured/).count(),0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), slug + ' overflows');
    await snap(slug);
  }
  for (const code of [403,503]) {
    frontageError = code;
    await page.getByRole('button',{name:'Refresh',exact:true}).click();
    await page.getByText(code === 403 ? /linked to a verified FrontageIQ support admin/ : /feed is unavailable/).waitFor();
    assert.equal(await page.getByText(/No parcel review requests|Sam Builder/).count(),0);
  }
  allowed = false;
  const previous = hits.length;
  await scope('spectiq');
  await page.getByText(/founder access is required/).waitFor();
  await scope('sweetwater-technology');
  await page.getByText(/requires an active Trellis/).waitFor();
  assert(!hits.slice(previous).some(endpoint => ['sweetwater_inquiries','spectiq-inbound-leads'].includes(endpoint)));
  pipelinesFail = true;
  allowed = true;
  await scope('all');
  await page.getByText(/Could not check sales pipelines/).waitFor();
  await select(/SpectIQ/);
  await show('Taylor');
  pipelinesFail = false;
  await page.getByRole('button',{name:'Try again'}).click();
  await page.getByRole('button',{name:/Tower Farm Inquiries/}).waitFor();
  await show('Taylor');
  assert.deepEqual(errors, []);
  console.log('Lead sources passed on desktop and mobile, including isolation, pagination, permissions, notes and recovery.');
} catch (err) {
  console.error(errors, hits.slice(-12));
  throw err;
} finally {
  await browser.close();
}
