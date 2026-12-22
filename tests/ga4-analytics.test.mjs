import test from 'node:test';
import assert from 'node:assert/strict';
import { createGA4Handler } from '../supabase/functions/ga4-analytics/handler.mjs';
import { hasGa4Activity, readGa4Report } from '../services/frontageAnalytics.mjs';
import { ga4Branches, readMorningBriefReport } from '../services/ga4Reports.mjs';

const branch = { id: '10000000-0000-4000-8000-000000000001', slug: 'frontageiq' };
const actor = { operatorId: 'fixture', role: 'staff' };
const stamp = '2026-12-21T15:00:00.000Z';
const input = { branch_id: branch.id, window_days: 30 };
const request = (body = input, method = 'POST') => new Request('https://hub.invalid/ga4-analytics', {
  method, body: method === 'POST' ? JSON.stringify(body) : undefined,
});
const events = ['demo_started', 'demo_completed', 'map_opened', 'login', 'scenario_saved'];
const header = name => ({ name, type: 'TYPE_INTEGER' });
const metric = value => ({ value });
const eventRow = (value, count) => ({ dimensionValues: [{ value }], metricValues: [metric(count)] });
const emptyBatch = () => ({ reports: [
  { metricHeaders: ['activeUsers', 'sessions', 'screenPageViews'].map(header) },
  { dimensionHeaders: [{ name: 'eventName' }], metricHeaders: [header('eventCount')], rowCount: 0, rows: [] },
] });

function example() {
  const { reports } = emptyBatch();
  reports[0].rowCount = 1;
  reports[0].rows = [{ metricValues: ['9', '11', '20'].map(metric) }];
  reports[1].rowCount = 2;
  reports[1].rows = [eventRow('scenario_saved', '8'), eventRow('login', '2')];
  return { reports };
}

function fixture(overrides = {}) {
  const calls = [];
  const handler = createGA4Handler({
    cors: { 'Access-Control-Allow-Origin': '*' },
    authorize: async () => actor,
    findBranch: async (operator, branchId) => {
      calls.push(['branch', operator, branchId]);
      return branch;
    },
    getAccessToken: async secret => { calls.push(['access', secret]); return 'synthetic'; },
    fetchImpl: async (url, options) => {
      calls.push(['request', url, options]);
      return Response.json(example());
    },
    now: () => new Date(stamp),
    warn: () => {},
    ...overrides,
  });
  return { handler, calls };
}

test('GA4 pins the property, filters only approved actions and reads inclusive calendar days', async () => {
  for (const days of [7, 30, 90]) {
    const { handler, calls } = fixture();
    const response = await handler(request({ ...input, window_days: days }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(calls.slice(0, 2), [['branch', actor, branch.id], ['access', 'FRONTAGEIQ_GA4_SERVICE_ACCOUNT']]);
    assert.equal(calls.length, 3);
    const [, url, options] = calls[2];
    assert.equal(url, 'https://analyticsdata.googleapis.com/v1beta/properties/571236251:batchRunReports');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer synthetic');
    assert.equal(options.headers['Content-Type'], 'application/json');
    const { requests } = JSON.parse(options.body);
    assert.equal(requests.length, 2);
    for (const item of requests) assert.deepEqual(item.dateRanges, [{ startDate: `${days - 1}daysAgo`, endDate: 'today' }]);
    assert.equal(requests[0].dimensions, undefined);
    assert.deepEqual(requests[0].metrics.map(m => m.name), ['activeUsers', 'sessions', 'screenPageViews']);
    assert.deepEqual(requests[1].dimensions, [{ name: 'eventName' }]);
    assert.deepEqual(requests[1].metrics, [{ name: 'eventCount' }]);
    assert.deepEqual(requests[1].dimensionFilter.filter, { fieldName: 'eventName', inListFilter: { values: events, caseSensitive: true } });
    const report = await response.json();
    assert.deepEqual(report, {
      branch_id: branch.id, window_days: days, fetched_at: stamp,
      active_users: 9, sessions: 11, page_views: 20,
      events: { demo_started: 0, demo_completed: 0, map_opened: 0, login: 2, scenario_saved: 8 },
    });
    assert.deepEqual(readGa4Report(report, branch.id, days), report);
  }
});

test('empty reports can omit rows and rowCount but still require correct headers', async () => {
  const { handler } = fixture({ fetchImpl: async () => Response.json(emptyBatch()) });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal(hasGa4Activity(readGa4Report(await response.json(), branch.id, 30)), false);
});

test('preflight, unsupported methods, invalid requests and failed access never call Google', async () => {
  const { handler, calls } = fixture();
  assert.equal((await handler(request(null, 'OPTIONS'))).headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await handler(request(null, 'GET'))).status, 405);
  for (const body of [null, {}, { ...input, property: 'altered' }, { ...input, branch_id: 'invalid' },
    { ...input, window_days: '7' }, { ...input, window_days: 365 }, { ...input, dimensions: ['userId'] }]) {
    assert.equal((await handler(request(body))).status, 400);
  }
  assert.deepEqual(calls, []);
  for (const [overrides, status] of [
    [{ authorize: async () => new Response(null, { status: 403 }) }, 403],
    [{ authorize: async () => null }, 401],
    [{ findBranch: async () => null }, 404],
    [{ findBranch: async () => ({ ...branch, id: 'another' }) }, 404],
    [{ findBranch: async () => ({ ...branch, slug: 'rekkrd' }) }, 404],
    [{ findBranch: async () => ({ ...branch, is_active: false }) }, 404],
    [{ findBranch: async () => { throw new Error('denied'); } }, 503],
  ]) {
    const denied = fixture(overrides);
    assert.equal((await denied.handler(request())).status, status);
    assert.deepEqual(denied.calls, []);
  }
});

async function unavailable(overrides) {
  const { handler } = fixture(overrides);
  const response = await handler(request());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Google Analytics could not be refreshed.' });
}

test('network, credential and provider problems return no diagnostics or false zeros', async () => {
  await unavailable({ getAccessToken: async () => '  ' });
  await unavailable({ getAccessToken: async () => { throw new Error('private credential details'); } });
  await unavailable({ fetchImpl: async () => { throw new Error('private request details'); } });
  await unavailable({ fetchImpl: async () => new Response('not JSON') });
  await unavailable({ fetchImpl: async () => Response.json({ error: 'private details' }, { status: 403 }) });
  await unavailable({ fetchImpl: async () => Response.json({ error: 'private details' }) });
});

test('malformed, truncated or mismatched aggregates are unavailable', async () => {
  for (const mutate of [
    reports => reports.pop(),
    reports => { reports[0].metricHeaders = []; },
    reports => { reports[0].metricHeaders[0].name = 'sessions'; },
    reports => { reports[0].rows[0].metricValues.pop(); },
    reports => { reports[0].metadata = { timeZone: 'UTC' }; },
    reports => { reports[1].dimensionHeaders = []; },
    reports => { reports[1].rows[0] = eventRow('unexpected', '2'); },
    reports => { reports[1].rows[1] = reports[1].rows[0]; },
    reports => { reports[1].rowCount = 3; },
    reports => { reports[1].metadata = { dataLossFromOtherRow: true }; },
    reports => { reports[1].metadata = { subjectToThresholding: true }; },
    ...['', '1.5', '01 ', '-1', '9007199254740992', null, 7].map(value =>
      reports => { reports[1].rows[0].metricValues[0].value = value; }),
  ]) {
    const body = example();
    mutate(body.reports);
    await unavailable({ fetchImpl: async () => Response.json(body) });
  }
});

const brief = { id: '10000000-0000-4000-8000-000000000002', slug: '247-morning-brief', is_active: true };
const confirmations = ['newsletter_signup', 'community_partner_application'];
const editionRow = (name, edition, value) => ({
  dimensionValues: [metric(name), metric(edition)], metricValues: [metric(value)],
});
const breakdown = () => ({
  dimensionHeaders: [{ name: 'eventName' }, { name: 'customEvent:edition' }],
  metricHeaders: [header('eventCount')],
  rows: [
    editionRow('page_view', 'roswell', '10'),
    editionRow('newsletter_signup', 'roswell', '2'),
    editionRow('community_partner_application', 'cumming', '1'),
  ],
});
function briefBatch() {
  const batch = example();
  batch.reports[1].rows = [eventRow('newsletter_signup', '2'), eventRow('community_partner_application', '1')];
  return batch;
}

async function briefReport({ days = 30, batch = briefBatch(), detail = breakdown() } = {}) {
  const requests = [];
  const warnings = [];
  const { handler, calls } = fixture({
    warn: (...args) => warnings.push(args),
    findBranch: async (operator, branchId) => {
      assert.equal(operator, actor);
      assert.equal(branchId, brief.id);
      return brief;
    },
    fetchImpl: async (url, options) => {
      requests.push({ url, ...JSON.parse(options.body) });
      if (requests.length === 1) return Response.json(batch);
      return detail instanceof Response ? detail : Response.json(detail);
    },
  });
  const response = await handler(request({ branch_id: brief.id, window_days: days }));
  return { response, requests, calls, warnings, result: await response.json() };
}

test('Morning Brief uses a separate credential and property, with fixed conversions and editions', async () => {
  const property = 'https://analyticsdata.googleapis.com/v1beta/properties/571284485';
  for (const days of [7, 30, 90]) {
    const { calls, requests, response, result } = await briefReport({ days });
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [['access', 'MORNING_BRIEF_GA4_SERVICE_ACCOUNT']]);
    assert.deepEqual(requests.map(row => row.url), [property + ':batchRunReports', property + ':runReport']);
    const [batch, detail] = requests;
    assert.equal(batch.requests[0].dimensionFilter, undefined);
    const conversions = batch.requests[1].dimensionFilter;
    const cities = ['alpharetta', 'chattanooga', 'cumming', 'roswell', 'soddy-daisy'];
    assert.deepEqual(conversions.andGroup.expressions.map(expr => expr.filter), [
      { fieldName: 'eventName', inListFilter: { values: confirmations, caseSensitive: true } },
      { fieldName: 'pagePath', inListFilter: { values: cities.map(city => `/${city}/signup/complete`), caseSensitive: true } },
    ]);
    assert.doesNotMatch(JSON.stringify(batch), /customEvent:edition/);
    assert.deepEqual(detail.dimensions.map(d => d.name), ['eventName', 'customEvent:edition']);
    assert.deepEqual(detail.metrics, [{ name: 'eventCount' }]);
    const [edition, activity] = detail.dimensionFilter.andGroup.expressions;
    assert.deepEqual(edition.filter, {
      fieldName: 'customEvent:edition', inListFilter: { values: ['hub', ...cities], caseSensitive: true },
    });
    assert.deepEqual(activity.orGroup.expressions, [
      { filter: { fieldName: 'eventName', inListFilter: { values: ['page_view'], caseSensitive: true } } },
      conversions,
    ]);
    for (const item of [...batch.requests, detail]) {
      assert.deepEqual(item.dateRanges, [{ startDate: `${days - 1}daysAgo`, endDate: 'today' }]);
    }
    assert.deepEqual(result, {
      branch_id: brief.id, window_days: days, fetched_at: stamp, active_users: 9, sessions: 11, page_views: 20,
      events: { newsletter_signup: 2, community_partner_application: 1 },
      editions: [
        { edition: 'cumming', page_view: 0, newsletter_signup: 0, community_partner_application: 1 },
        { edition: 'roswell', page_view: 10, newsletter_signup: 2, community_partner_application: 0 },
      ],
    });
    assert.deepEqual(readMorningBriefReport(result, brief.id, days), result);
    assert.throws(() => readGa4Report(result, brief.id, days));
    assert.throws(() => readMorningBriefReport(result, branch.id, days));
    assert.throws(() => readMorningBriefReport({ ...result, events: {} }, brief.id, days));
    assert.throws(() => readMorningBriefReport({ ...result, editions: [result.editions[0], result.editions[0]] }, brief.id, days));
  }
});

test('city receipts alone contribute to action totals even without the edition dimension', async () => {
  const events = [
    ['newsletter_signup', '/cumming/signup/complete'],
    ['community_partner_application', '/soddy-daisy/signup/complete'],
    ['newsletter_signup', '/'],
    ['newsletter_signup', '/hub/signup/complete'],
    ['community_partner_application', '/signup/complete'],
    ['newsletter_signup', '/roswell/signup'],
    ['newsletter_signup', '/other/signup/complete'],
    ['page_view', '/cumming/signup/complete'],
  ].map(([eventName, pagePath]) => ({ eventName, pagePath }));
  const { handler } = fixture({
    findBranch: async () => brief,
    fetchImpl: async (url, options) => {
      if (url.endsWith(':runReport')) return new Response(null, { status: 400 });
      const { requests } = JSON.parse(options.body);
      const filters = requests[1].dimensionFilter.andGroup.expressions;
      const matched = events.filter(event => filters.every(({ filter }) =>
        filter.inListFilter.values.includes(event[filter.fieldName])));
      const batch = briefBatch();
      batch.reports[1].rows = confirmations.map(name =>
        eventRow(name, String(matched.filter(event => event.eventName === name).length)));
      return Response.json(batch);
    },
  });
  const response = await handler(request({ branch_id: brief.id, window_days: 30 }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.events, { newsletter_signup: 1, community_partner_application: 1 });
  assert.equal(result.editions, null);
  assert.equal(result.page_views, 20);
});

test('the hub only reports page views even if events were misattributed', async () => {
  const detail = breakdown();
  detail.rows.push(editionRow('page_view', 'hub', '4'), editionRow('newsletter_signup', 'hub', '7'));
  const { result } = await briefReport({ detail });
  assert.deepEqual(result.editions.find(row => row.edition === 'hub'),
    { edition: 'hub', page_view: 4, newsletter_signup: 0, community_partner_application: 0 });
});

test('thresholded Morning Brief reports retain observed counts and mark only absent cells unknown', async () => {
  const batch = briefBatch();
  const threshold = { subjectToThresholding: true };
  batch.reports[0].metadata = threshold;
  batch.reports[1].metadata = threshold;
  batch.reports[1].rows = [eventRow('community_partner_application', '1')];
  batch.reports[1].rowCount = 1;
  const detail = {
    ...breakdown(), metadata: threshold,
    rows: [editionRow('page_view', 'roswell', '10'), editionRow('newsletter_signup', 'roswell', '0'),
      editionRow('community_partner_application', 'cumming', '1')],
  };
  const { response, result, warnings } = await briefReport({ batch, detail });
  assert.equal(response.status, 200);
  assert.deepEqual(warnings, []);
  assert.deepEqual(result.events, { newsletter_signup: null, community_partner_application: 1 });
  assert.deepEqual(result.editions, [
    { edition: 'hub', page_view: null, newsletter_signup: null, community_partner_application: null },
    { edition: 'alpharetta', page_view: null, newsletter_signup: null, community_partner_application: null },
    { edition: 'chattanooga', page_view: null, newsletter_signup: null, community_partner_application: null },
    { edition: 'cumming', page_view: null, newsletter_signup: null, community_partner_application: 1 },
    { edition: 'roswell', page_view: 10, newsletter_signup: 0, community_partner_application: null },
    { edition: 'soddy-daisy', page_view: null, newsletter_signup: null, community_partner_application: null },
  ]);
  assert.equal(result.page_views, 20);
  assert.deepEqual(readMorningBriefReport(result, brief.id, 30), result);
});

test('empty thresholded actions and editions remain unknown independently of each other', async () => {
  const batch = briefBatch();
  const actions = emptyBatch().reports[1];
  batch.reports[1] = actions;
  const detail = { ...breakdown(), rows: [] };
  for (const thresholdActions of [true, false]) {
    for (const thresholdEditions of [true, false]) {
      actions.metadata = { subjectToThresholding: thresholdActions };
      detail.metadata = { subjectToThresholding: thresholdEditions };
      const { response, result, warnings } = await briefReport({ batch, detail });
      assert.equal(response.status, 200);
      assert.deepEqual(warnings, []);
      assert.deepEqual(result.events, {
        newsletter_signup: thresholdActions ? null : 0,
        community_partner_application: thresholdActions ? null : 0,
      });
      assert.deepEqual(result.editions, thresholdEditions ? null : []);
      assert.deepEqual(readMorningBriefReport(result, brief.id, 30), result);
    }
  }
});

test('sparse handling never replaces missing traffic or invalid GA4 results with zeroes', async () => {
  for (const [change, category] of [
    [reports => { reports[0] = { ...emptyBatch().reports[0], metadata: { subjectToThresholding: true } }; }, 'thresholded'],
    [reports => { reports[1].metadata.timeZone = 'private'; }, 'time-zone'],
    [reports => { reports[1].metadata.dataLossFromOtherRow = true; }, 'data-loss'],
    [reports => { reports[1].metadata.dataTruncationReasons = ['private']; }, 'truncated'],
    [reports => { reports[1].metadata.subjectToThresholding = 'false'; }, 'threshold-flag'],
    [reports => { reports[1].dimensionHeaders[0].name = 'private'; }, 'dimension-headers'],
    [reports => { reports[1].rows[0] = eventRow('private', '1'); }, 'action'],
    [reports => { reports[1].rows[0] = reports[1].rows[1]; }, 'action'],
    [reports => { reports[1].rows[0] = eventRow('newsletter_signup', '-1'); }, 'metric-value'],
  ]) {
    const batch = briefBatch();
    batch.reports[1].metadata = { subjectToThresholding: true };
    change(batch.reports);
    const { response, warnings, result } = await briefReport({ batch });
    assert.equal(response.status, 503);
    assert.deepEqual(warnings, [['Morning Brief GA4', 'summary', category]]);
    assert.deepEqual(result, { error: 'Google Analytics could not be refreshed.' });
  }
});

test('diagnostics only report fixed failure categories on Morning Brief', async () => {
  const warnings = [];
  const overrides = {
    getAccessToken: async () => { throw new Error('private authentication details'); },
    warn: (...args) => warnings.push(args),
  };
  await unavailable(overrides);
  assert.deepEqual(warnings, []);
  const { handler } = fixture({ ...overrides, findBranch: async () => brief });
  assert.equal((await handler(request({ ...input, branch_id: brief.id }))).status, 503);
  assert.deepEqual(warnings, [['Morning Brief GA4', 'authentication', 'request-failed']]);
  const detail = await briefReport({ detail: new Response('private detail', { status: 400 }) });
  assert.deepEqual(detail.warnings, [['Morning Brief GA4', 'editions', 'http-error']]);
});

test('missing or unsafe edition reports preserve valid totals without inventing zeros', async () => {
  for (const detail of [
    Response.json({ error: 'private diagnostic' }, { status: 400 }),
    { ...breakdown(), rows: [editionRow('page_view', 'private', '9')] },
    { ...breakdown(), rows: [editionRow('login', 'roswell', '1')] },
    { ...breakdown(), rows: [...breakdown().rows, breakdown().rows[0]] },
    { ...breakdown(), metadata: { subjectToThresholding: true, dataTruncationReasons: ['private'] } },
    { ...breakdown(), rowCount: 20 },
  ]) {
    const { result, response } = await briefReport({ detail });
    assert.equal(response.status, 200);
    assert.equal(result.page_views, 20);
    assert.equal(result.editions, null);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    assert.deepEqual(readMorningBriefReport(result, brief.id, 30), result);
  }
  const { result } = await briefReport({ batch: emptyBatch(), detail: { ...breakdown(), rows: [] } });
  assert.deepEqual(result.editions, []);
  assert.equal(hasGa4Activity(readMorningBriefReport(result, brief.id, 30)), false);
  const wrong = await briefReport({ batch: example() });
  assert.equal(wrong.response.status, 503);
  assert.equal(wrong.requests.length, 1);
});

test('GA4 branch scope keeps the two active properties separate and hides other branches', () => {
  const frontage = { ...branch, is_active: true };
  const allBranches = [frontage, brief, { slug: 'unconnected', is_active: true }];
  assert.deepEqual(ga4Branches(undefined), []);
  assert.deepEqual(ga4Branches({ allBranches, isAllSelected: true }), [frontage, brief]);
  assert.deepEqual(ga4Branches({ allBranches, activeBranchSlugs: [brief.slug] }), [brief]);
  assert.deepEqual(ga4Branches({ allBranches, activeBranchSlugs: [frontage.slug] }), [frontage]);
  assert.deepEqual(ga4Branches({ allBranches: [{ ...brief, is_active: false }], isAllSelected: true }), []);
});
