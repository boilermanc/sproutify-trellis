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
  let claimed, finished;
  return {
    items, get result() { return finished; },
    async claim(day) {
      if (claimed === day) return false;
      claimed = day;
      return true;
    },
    async candidates(day, domains) { return domains; },
    async add(day, item) { items.push(item); return true; },
    async finish(day, result) { finished = result; },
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

test('one claim per night, prefilter before capture, five complete reports with drafts at most', async () => {
  const queue = mockQueue();
  const seen = [];
  queue.candidates = async (day, domains) => {
    assert.equal(day, night);
    assert.equal(domains.length, 70);
    return domains.slice(50);
  };
  const discover = async () => [...directory, directory[0], { website: 'file:///private', category: 'painting' }];
  const result = await runNight(night, queue, discover, url => {
    seen.push(url);
    return capture(url);
  });
  assert.deepEqual(result, { checked: 5, added: 5, failed: 0, error: null });
  assert.deepEqual(queue.result, result);
  assert.equal(new Set(queue.items.map(item => item.category)).size, 3);
  for (const item of queue.items) {
    assert.match(item.website, /^https:\/\/garden[56]\d\.example\/$/);
    assert.ok(item.findings[0].fix && item.body.includes(item.findings[0].fix));
    assert.equal(item.email, 'office@' + item.domain);
    assert.equal('html' in item, false);
  }
  assert.equal(await runNight(night, queue, assert.fail, assert.fail), null);
  assert.equal(seen.length, 5);
});

test('stale suppression decisions skip the write, not the cap, and a blocked site does not stop the search', async () => {
  const queue = mockQueue();
  let calls = 0, writes = 0;
  queue.add = async () => ++writes > 1;
  const result = await runNight(night, queue, async () => directory, url => {
    if (++calls === 1) throw new Error('blocked');
    return capture(url);
  });
  assert.deepEqual(result, { checked: 7, added: 5, failed: 1, error: null });
});

test('prioritize local directory hints but verify independently and keep space for unlisted inboxes', async () => {
  const data = directory.map((row, i) => ({ ...row, rank: i < 15 ? 3 : i < 30 ? 2 : i < 50 ? 1 : 0 }));
  const totals = [0, 0, 0, 0];
  const reasons = [];
  const result = await runNight(night, mockQueue(), async () => data, async url => {
    const number = Number(url.match(/garden(\d+)/)[1]);
    if (reasons.length < 40) totals[data[number].rank]++;
    const site = await capture(url);
    site.home.html = site.home.html.replace('office@', 'personal@');
    return site;
  }, reason => reasons.push(reason));
  assert.deepEqual(totals, [12, 16, 8, 4]);
  assert.equal(result.added, 0);
  assert.deepEqual(reasons, Array(70).fill('inbox'));
});

test('check a second batch only after an empty search and never visit a domain twice', async () => {
  for (const firstMatch of [22, 42, 90]) {
    const websites = new Set();
    const data = Array.from({ length: 100 }, (_, i) => ({ website: 'https://garden' + i + '.example/', category: 'painting' }));
    const result = await runNight(night, mockQueue(), async () => data, async url => {
      websites.add(url);
      const site = await capture(url);
      if (websites.size !== firstMatch) site.home.html = site.home.html.replace('office@', 'personal@');
      return site;
    });
    assert.equal(result.checked, firstMatch <= 40 ? 40 : 80);
    assert.equal(websites.size, result.checked);
    assert.equal(result.added, firstMatch <= 80 ? 1 : 0);
  }
});

test('stop after 40 unavailable sites, rotate, and distinguish empty nights from failures', async () => {
  const days = [];
  for (const date of [night, '2026-12-31']) {
    const websites = [];
    const queue = mockQueue();
    const result = await runNight(date, queue, async () => directory, async url => {
      websites.push(url);
      throw new Error('unavailable');
    });
    assert.deepEqual(result, { checked: 40, added: 0, failed: 40, error: 'capture_unavailable' });
    days.push(new Set(websites));
  }
  assert.notDeepEqual(days[0], days[1]);
  const empty = await runNight(night, mockQueue(), async () => [], assert.fail);
  assert.deepEqual(empty, { checked: 0, added: 0, failed: 0, error: null });
  const source = await runNight(night, mockQueue(), async () => { throw new Error('sensitive'); }, assert.fail);
  assert.equal(source.error, 'discovery_unavailable');
  const queue = mockQueue();
  queue.add = async () => { throw new Error('sensitive'); };
  await runNight(night, queue, async () => directory, capture);
  assert.deepEqual(queue.result, { checked: 1, added: 0, failed: 0, error: 'queue_unavailable' });
});
