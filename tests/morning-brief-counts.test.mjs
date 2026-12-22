import test from 'node:test';
import assert from 'node:assert/strict';
import { createMorningBriefCountsHandler } from '../supabase/functions/morning-brief-counts/handler.mjs';
import { readConfirmationReport } from '../services/morningBriefCounts.mjs';

const actor = { operatorId: 'fixture', role: 'staff' };
const branch = { id: '10000000-0000-4000-8000-000000000002', slug: '247-morning-brief' };
const input = { branch_id: branch.id, window_days: 30 };
const fixtureSecret = 'ab'.repeat(32);
const source = (window_days = 30) => ({
  window_days,
  editions: ['roswell', 'alpharetta', 'chattanooga', 'cumming', 'soddy-daisy'].map((edition, i) =>
    ({ edition, newsletter_signups: i * 2, community_partner_applications: i })),
});
const request = (body = input, method = 'POST') => new Request('https://hub.invalid/morning-brief-counts', {
  method, headers: { Authorization: 'Bearer operator-fixture' },
  body: method === 'POST' ? JSON.stringify(body) : undefined,
});

function fixture(overrides = {}) {
  const calls = [];
  const handler = createMorningBriefCountsHandler({
    cors: { 'Access-Control-Allow-Origin': '*' },
    authorize: async () => actor,
    findBranch: async (operator, id) => {
      calls.push(['branch', operator, id]);
      return branch;
    },
    getSecret: () => { calls.push(['secret']); return fixtureSecret; },
    fetchImpl: async (url, options) => {
      calls.push(['request', url, options]);
      return Response.json(source(JSON.parse(options.body).window_days));
    },
    ...overrides,
  });
  return { handler, calls };
}

test('requests only the selected period from the fixed Morning Brief aggregate endpoint', async () => {
  for (const window_days of [7, 30, 90]) {
    const { handler, calls } = fixture();
    const response = await handler(request({ ...input, window_days }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), { branch_id: branch.id, ...source(window_days) });
    assert.deepEqual(calls.slice(0, 2), [['branch', actor, branch.id], ['secret']]);
    assert.equal(calls.length, 3);
    const [, url, options] = calls[2];
    assert.equal(url, 'https://hapwthwssqzbxsbndkqr.supabase.co/functions/v1/trellis-confirmations');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(options.headers, { Authorization: 'Bearer ' + fixtureSecret, 'Content-Type': 'application/json' });
    assert.deepEqual(JSON.parse(options.body), { window_days });
  }
});

test('rejects invalid input, unauthorized operators and unrelated branches before reading the secret', async () => {
  const { handler, calls } = fixture();
  assert.equal((await handler(request(null, 'OPTIONS'))).headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await handler(request(null, 'GET'))).status, 405);
  for (const body of [null, {}, { ...input, window_days: '7' }, { ...input, window_days: 91 },
    { ...input, branch_id: 'invalid' }, { ...input, endpoint: 'https://other.invalid' }, { ...input, role: 'admin' }]) {
    assert.equal((await handler(request(body))).status, 400);
  }
  assert.deepEqual(calls, []);
  for (const [overrides, status] of [
    [{ authorize: async () => null }, 401],
    [{ authorize: async () => new Response(null, { status: 403 }) }, 403],
    [{ findBranch: async () => null }, 404],
    [{ findBranch: async () => ({ ...branch, slug: 'frontageiq' }) }, 404],
    [{ findBranch: async () => ({ ...branch, id: 'another' }) }, 404],
    [{ findBranch: async () => ({ ...branch, is_active: false }) }, 404],
    [{ findBranch: async () => { throw new Error('private'); } }, 503],
  ]) {
    const denied = fixture(overrides);
    const response = await denied.handler(request());
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(denied.calls, []);
  }
});

async function unavailable(fetchImpl) {
  const { handler } = fixture({ fetchImpl });
  const response = await handler(request());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Morning Brief counts are unavailable.' });
}

test('the confirmations panel sums complete edition counts and preserves genuine zeroes', () => {
  const data = { branch_id: branch.id, ...source() };
  const report = readConfirmationReport(data, branch.id, 30);
  assert.equal(report.subscriptions, 20);
  assert.equal(report.applications, 10);
  assert.deepEqual(report.editions.map(row => row.edition), ['alpharetta', 'chattanooga', 'cumming', 'roswell', 'soddy-daisy']);
  data.editions.forEach(row => { row.newsletter_signups = 0; row.community_partner_applications = 0; });
  const empty = readConfirmationReport(data, branch.id, 30);
  assert.equal(empty.subscriptions, 0);
  assert.equal(empty.applications, 0);
});

test('the panel rejects stale scope, unexpected data and unsafe totals', () => {
  const data = { branch_id: branch.id, ...source() };
  assert.throws(() => readConfirmationReport(data, 'wrong-branch', 30));
  assert.throws(() => readConfirmationReport(data, branch.id, 7));
  assert.throws(() => readConfirmationReport({ ...data, error: 'failure' }, branch.id, 30));
  data.editions[0].newsletter_signups = Number.MAX_SAFE_INTEGER;
  assert.throws(() => readConfirmationReport(data, branch.id, 30));
});

test('missing credentials or failed requests never expose errors or create zero counts', async () => {
  for (const secret of [undefined, '', 'x'.repeat(64), '0'.repeat(63), '1'.repeat(65)]) {
    const { calls, handler } = fixture({ getSecret: () => secret });
    assert.equal((await handler(request())).status, 503);
    assert.deepEqual(calls, [['branch', actor, branch.id]]);
  }
  await unavailable(async () => { throw new Error('private network details'); });
  await unavailable(async () => Response.json({ error: 'private' }, { status: 403 }));
  await unavailable(async () => new Response('not JSON'));
});

test('only complete five-edition responses with the requested window and exact safe counts may pass', async () => {
  for (const mutate of [
    data => { data.window_days = 7; },
    data => { data.email = 'private'; },
    data => { data.editions = null; },
    data => data.editions.pop(),
    data => data.editions.push(data.editions[0]),
    data => { data.editions[0] = null; },
    data => { data.editions[0].edition = 'hub'; },
    data => { data.editions[0].edition = data.editions[1].edition; },
    data => { data.editions[0].contact = 'private'; },
    data => { delete data.editions[0].newsletter_signups; },
    ...['newsletter_signups', 'community_partner_applications'].flatMap(field =>
      [null, '0', -1, 1.5, Number.MAX_SAFE_INTEGER + 1].map(value => data => { data.editions[0][field] = value; })),
  ]) {
    const result = source();
    mutate(result);
    await unavailable(async () => Response.json(result));
    assert.throws(() => readConfirmationReport({ branch_id: branch.id, ...result }, branch.id, 30));
  }
});
