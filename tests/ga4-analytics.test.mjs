import test from 'node:test';
import assert from 'node:assert/strict';
import { createGA4Handler } from '../supabase/functions/ga4-analytics/handler.mjs';
import { hasGa4Activity, readGa4Report } from '../services/frontageAnalytics.mjs';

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
    getAccessToken: async () => { calls.push(['access']); return 'synthetic'; },
    fetchImpl: async (url, options) => {
      calls.push(['request', url, options]);
      return Response.json(example());
    },
    now: () => new Date(stamp),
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
    assert.deepEqual(calls.slice(0, 2), [['branch', actor, branch.id], ['access']]);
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
