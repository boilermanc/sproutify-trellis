import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { evening, runNight } from '../workers/sweetwater-nightly/nightly.ts';

const night = '2026-12-30';
const directory = Array.from({ length: 70 }, (_, i) => ({
  website: 'http://garden' + i + '.example/?tracking=test',
  category: ['landscaping', 'painting', 'home improvement'][i % 3],
}));

async function capture(url) {
  const domain = new URL(url).hostname;
  return { home: {
    url, capturedAt: '2026-12-31T02:13:00Z',
    html: '<title>' + domain.split('.')[0] + ' | Local contractors</title><body>' +
      '<p>Our family-owned company offers landscaping, painting and home improvement in Cumming, GA. ' +
      'For an estimate please contact office@' + domain + '</p></body>',
  } };
}

function mockQueue() {
  const items = [];
  let claimed, finished, outcomes;
  return {
    items, get result() { return finished; }, get outcomes() { return outcomes; },
    async claim(day) {
      if (claimed === day) return false;
      claimed = day;
      return true;
    },
    async candidates(day, domains) { return domains; },
    async add(day, item) { items.push(item); return true; },
    async finish(day, result, details) { finished = result; outcomes = details; },
  };
}

test('every evening and overnight backup use the same New York calendar night, including DST and weekends', async () => {
  const workflow = await readFile('.github/workflows/sweetwater-nightly.yml', 'utf8');
  const config = parse(workflow);
  assert.deepEqual(config.on.schedule, [
    { cron: '0 21 * * *', timezone: 'America/New_York' },
    { cron: '17 3 * * *', timezone: 'America/New_York' },
  ]);
  const steps = config.jobs.search.steps;
  assert.ok(steps.every(step => step.uses || typeof step.run === 'string'));
  assert.equal(steps.at(-1).run, 'npm run sweetwater:nightly');
  assert.doesNotMatch(workflow, /secrets\.|workflow_dispatch|pull_request_target/);
  for (const [utc, day] of [
    ['2027-01-01T01:59Z', null], ['2027-01-01T02:00Z', '2026-12-31'],
    ['2027-01-01T08:17Z', '2026-12-31'], ['2027-01-01T11:00Z', null],
    ['2027-03-14T07:17Z', '2027-03-13'], ['2027-11-07T08:17Z', '2027-11-06'],
    ['2027-06-07T01:00Z', '2027-06-06'], ['2027-06-07T10:00Z', null],
  ]) assert.equal(evening(new Date(utc)), day);
});

test('five businesses total across trades, one shared claim and no extra backup batch', async () => {
  const queue = mockQueue();
  const seen = [];
  const requests = [];
  let discoveryCalls = 0;
  const discover = async (day, limit) => {
    discoveryCalls++;
    requests.push([day, limit]);
    return directory; // Simulate a source returning too many businesses.
  };
  const result = await runNight(night, queue, discover, url => {
    seen.push(url);
    return capture(url);
  });
  assert.deepEqual(result, { checked: 5, added: 5, failed: 0, error: null });
  assert.deepEqual(queue.result, result);
  assert.equal(new Set(queue.items.map(item => item.category)).size, 3);
  for (const item of queue.items) {
    assert.match(item.website, /^https:\/\/garden[0-4]\.example\/$/);
    assert.ok(item.findings[0].fix && item.body.includes(item.findings[0].fix));
    assert.equal(item.email, 'office@' + item.domain);
    assert.equal('html' in item, false);
  }
  assert.equal(await runNight(night, queue, discover, assert.fail), null);
  assert.equal(discoveryCalls, 1);
  assert.deepEqual(requests, [[night, 5]]);
  assert.equal(seen.length, 5);
});

test('pre-screen only five domains and never replace a prior contact, blocked site or late suppression', async () => {
  const queue = mockQueue();
  const screened = [], seen = [];
  queue.candidates = async (day, domains) => {
    screened.push([day, domains]);
    return [...domains.slice(1), 'garden5.example'];
  };
  queue.add = async (day, item) => item.domain !== 'garden2.example';
  const result = await runNight(night, queue, async () => directory, url => {
    seen.push(url);
    if (seen.length === 1) throw new Error('blocked');
    return capture(url);
  });
  const firstFive = [0, 1, 2, 3, 4].map(i => 'garden' + i + '.example');
  assert.deepEqual(screened, [[night, firstFive]]);
  assert.deepEqual(seen, firstFive.slice(1).map(domain => 'https://' + domain + '/'));
  assert.deepEqual(result, { checked: 4, added: 2, failed: 1, error: null });
  assert.deepEqual(queue.outcomes, [
    { domain: 'garden0.example', category: 'landscaping', reason: 'excluded' },
    { domain: 'garden1.example', category: 'painting', reason: 'unavailable' },
    { domain: 'garden2.example', category: 'home improvement', reason: 'duplicate' },
    { domain: 'garden3.example', category: 'landscaping', reason: 'queued' },
    { domain: 'garden4.example', category: 'painting', reason: 'queued' },
  ]);
});

test('empty results never trigger another search or a sixth visit', async () => {
  const queue = mockQueue();
  const reasons = [];
  let searches = 0, visits = 0;
  const result = await runNight(night, queue, async () => {
    searches++;
    return directory;
  }, async url => {
    const site = await capture(url);
    if (++visits <= 5) site.home.html = site.home.html.replace('office@', 'personal@');
    return site;
  }, reason => reasons.push(reason));
  assert.deepEqual(result, { checked: 5, added: 0, failed: 0, error: null });
  assert.equal(searches, 1);
  assert.equal(visits, 5);
  assert.deepEqual(reasons, Array(5).fill('inbox'));
  assert.deepEqual(queue.outcomes.map(site => site.reason), reasons);
  queue.candidates = async () => [];
  const excluded = await runNight('2026-12-31', queue, async () => directory, assert.fail);
  assert.deepEqual(excluded, { checked: 0, added: 0, failed: 0, error: null });
  assert.deepEqual(queue.outcomes.map(site => site.reason), Array(5).fill('excluded'));
});

test('invalid and duplicate listings do not make room for more candidates', async () => {
  const data = [directory[0], directory[0], { website: 'file:///private', category: 'painting' }, ...directory.slice(1)];
  const queue = mockQueue();
  const result = await runNight(night, queue, async () => data, capture);
  assert.deepEqual(result, { checked: 3, added: 3, failed: 0, error: null });
  assert.deepEqual(queue.items.map(item => item.domain), ['garden0.example', 'garden1.example', 'garden2.example']);
  assert.deepEqual(queue.outcomes.map(site => site.domain), queue.items.map(item => item.domain));
});

test('a mismatched captured domain cannot become a queued prospect or replace the selected domain', async () => {
  const queue = mockQueue();
  await runNight(night, queue, async () => [directory[0]], () => capture('https://other.example/'));
  assert.deepEqual(queue.outcomes, [{ domain: 'garden0.example', category: 'landscaping', reason: 'invalid' }]);
  assert.equal(queue.items.length, 0);
});

test('a partial run preserves earlier results and distinguishes unprocessed sites from known exclusions', async () => {
  const queue = mockQueue();
  queue.candidates = async (day, domains) => domains.slice(0, 4);
  queue.add = async (day, item) => {
    if (item.domain === 'garden1.example') throw new Error('unavailable');
    return true;
  };
  await runNight(night, queue, async () => directory, capture);
  assert.deepEqual(queue.result, { checked: 2, added: 1, failed: 0, error: 'queue_unavailable' });
  assert.deepEqual(queue.outcomes.map(site => site.reason), ['queued', 'incomplete', 'incomplete', 'incomplete', 'excluded']);
});

test('stop after five unavailable sites and distinguish empty nights from failures', async () => {
  let visits = 0;
  const result = await runNight(night, mockQueue(), async () => directory, async () => {
    visits++;
    throw new Error('unavailable');
  });
  assert.deepEqual(result, { checked: 5, added: 0, failed: 5, error: 'capture_unavailable' });
  assert.equal(visits, 5);
  const empty = await runNight(night, mockQueue(), async () => [], assert.fail);
  assert.deepEqual(empty, { checked: 0, added: 0, failed: 0, error: null });
  const source = await runNight(night, mockQueue(), async () => { throw new Error('sensitive'); }, assert.fail);
  assert.equal(source.error, 'discovery_unavailable');
  const queue = mockQueue();
  queue.add = async () => { throw new Error('sensitive'); };
  await runNight(night, queue, async () => directory, capture);
  assert.deepEqual(queue.result, { checked: 1, added: 0, failed: 0, error: 'queue_unavailable' });
  assert.deepEqual(queue.outcomes.map(site => site.reason), Array(5).fill('incomplete'));
});
