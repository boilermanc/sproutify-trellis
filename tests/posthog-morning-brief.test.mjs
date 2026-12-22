import assert from 'node:assert/strict';
import test from 'node:test';
import { canReadPosthogConnection, matchesPosthogProject, posthogWebhookBranch } from '../supabase/functions/_shared/posthog-access.mjs';
import { getPosthogBranchDefaults, posthogEmailForBranch } from '../supabase/functions/_shared/posthog-contract.mjs';
import { BRIEF_SLUG, briefActivityQuery, readBriefEditions } from '../supabase/functions/_shared/posthog-morning-brief.mjs';
import { splitPostHogReports } from '../services/frontageAnalytics.mjs';
import { answerPosthogQuestion } from '../services/sagePosthogReporting.mjs';

const branch = { id: 'brief', slug: '247-morning-brief', name: '24/7 Morning Brief', is_active: true };
const connection = {
  id: 'ph-brief', branch_id: branch.id, branch_name: branch.name, branch_slug: branch.slug,
  project_id: '835271', host_url: 'https://us.posthog.com', status: 'active', branches: branch,
};
const columns = ['edition_slug', 'visits', 'views', 'signups', 'applications'];
const rows = readBriefEditions({ columns, results: [['hub', 4, 7, 0, 0], ['roswell', 2, 8, 3, 1]] });
const report = {
  connection_id: connection.id, branch_id: branch.id, fetched_at: new Date().toISOString(),
  data: { window_days: 30, brief_editions: rows },
};

test('Morning Brief requires the exact US project, active branch and authorized operator', async () => {
  assert.equal(BRIEF_SLUG, branch.slug);
  const actor = { role: 'editor' };
  const check = async (who, id) => {
    assert.equal(who, actor);
    assert.equal(id, branch.id);
    return branch;
  };
  assert.equal(await canReadPosthogConnection(connection, actor, check), true);
  assert.equal(await canReadPosthogConnection(connection, actor, async () => null), false);
  assert.equal(await canReadPosthogConnection(connection, 'scheduler', assert.fail), true);
  for (const override of [
    { host_url: 'https://eu.posthog.com' }, { branches: null }, { project_id: '835113' },
    { branches: { ...branch, slug: 'frontageiq' } }, { branches: { ...branch, is_active: false } },
  ]) {
    assert.equal(await canReadPosthogConnection({ ...connection, ...override }, 'scheduler', assert.fail), false);
  }
  assert.equal(matchesPosthogProject('another', connection.host_url, connection.project_id), false);
  assert.equal(matchesPosthogProject('another', connection.host_url, '0' + connection.project_id), false);
  assert.equal(posthogEmailForBranch(BRIEF_SLUG, 'reader@example.org'), null);
});

test('blocks Morning Brief webhook setup and ingestion while preserving other approved connections', () => {
  assert.equal(posthogWebhookBranch(connection), null);
  assert.equal(posthogWebhookBranch({ ...connection, branches: { slug: 'other' } }), null);
  assert.equal(posthogWebhookBranch({ ...connection, branches: null }), null);
  assert.equal(posthogWebhookBranch({ ...connection, project_id: '123', branches: { slug: 'other' } }), 'other');
});

test('queries only the approved events and named editions, with conversions confined to cities', () => {
  const defaults = getPosthogBranchDefaults(BRIEF_SLUG);
  assert.deepEqual(defaults.allowed_events, ['$pageview', 'newsletter_signup', 'community_partner_application']);
  assert.deepEqual(defaults.allowed_properties, ['edition']);
  for (const days of [7, 30, 90]) {
    const query = briefActivityQuery(days);
    assert.ok(query.includes(`INTERVAL ${days} DAY`));
    assert.match(query, /GROUP BY properties\.edition/);
    assert.match(query, /properties\.edition != 'hub' OR event = '\$pageview'/);
    assert.doesNotMatch(query, /email|person\.|current_url|referrer|pathname/);
    for (const action of defaults.allowed_events) assert.ok(query.includes(`'${action}'`));
  }
  assert.throws(() => briefActivityQuery(31));
});

test('validates aggregate rows and only fills missing editions after a successful query', () => {
  assert.deepEqual(rows.map(row => row.edition), ['hub', 'cumming', 'roswell', 'alpharetta', 'chattanooga', 'soddy-daisy']);
  assert.deepEqual(rows[2], { edition: 'roswell', visits: 2, views: 8, signups: 3, applications: 1 });
  assert.equal(rows[1].views, 0);
  assert.equal(readBriefEditions({ columns, results: [] }).every(row => row.visits === 0), true);
  for (const results of [null, undefined, [['hub', 2, 0, 1, 0]], [['arbitrary text', 3, 0, 0, 1]],
    [['roswell', 1, 0, null, 3]], [['roswell', -1, 0, 0, 1]], [['roswell', 1, 0, 0, 1], ['roswell', 2, 1, 0, 0]]]) {
    assert.throws(() => readBriefEditions({ columns, results }));
  }
  assert.throws(() => readBriefEditions({ columns: [], results: [] }));
});

test('keeps Morning Brief out of user totals and FrontageIQ tabs across branch and window changes', () => {
  const frontage = { id: 'ph-frontage', branch_id: 'frontage', branch_slug: 'frontageiq' };
  const people = { id: 'ph-other', branch_id: 'other', branch_slug: 'other' };
  const product = ({ id, branch_id }) => ({ connection_id: id, branch_id, data: { window_days: 30 } });
  const results = [report, product(frontage), product(people)];
  assert.deepEqual(splitPostHogReports(results, [connection, frontage, people], 30), {
    brief: report, visits: results[1], people: [results[2]],
  });
  assert.equal(splitPostHogReports(results, [connection], 7).brief, undefined);
  assert.equal(splitPostHogReports(results, [people], 30).brief, undefined);
  assert.equal(splitPostHogReports(results, [{ ...connection, branch_slug: null }], 30, undefined, branch.id).brief, report);
  assert.deepEqual(splitPostHogReports([product(connection)], [connection], 30).people, []);
});

test('Sage shows aggregate confirmation events by edition without inventing account or retention counts', async () => {
  const readers = {
    listConnections: async () => [connection],
    fetchAnalytics: async (id, days) => {
      assert.equal(id, connection.id);
      assert.equal(days, 30);
      return report;
    },
  };
  const answer = await answerPosthogQuestion('Show Morning Brief PostHog signups broken down by edition', {}, readers);
  assert.match(answer.text, /Roswell · Tab sessions 2, Page views 8, Newsletter signups 3, Community Partner applications 1/);
  assert.match(answer.text, /Edition hub · Tab sessions 4, Page views 7\n/);
  assert.doesNotMatch(answer.text, /Active users|distinct users|repeat activity|FrontageIQ/);
  assert.match((await answerPosthogQuestion('Show Morning Brief PostHog by device', {}, readers)).text, /does not contain/);
});

test('Sage only fetches Morning Brief breakdowns for a single edition dimension', async () => {
  let requests = 0;
  const readers = {
    listConnections: async () => [connection],
    fetchAnalytics: async () => { requests++; return report; },
  };
  for (const phrase of [
    'breakdown by edition and gender', 'break down by age and city',
    'broken down by city, gender', 'by edition and by referral channel',
    'by gender', 'gender and city breakdown', 'by edition, day', 'gender breakdown by edition',
  ]) {
    const answer = await answerPosthogQuestion('Show Morning Brief PostHog views ' + phrase, {}, readers);
    assert.match(answer.text, /does not contain the requested breakdown/, phrase);
  }
  assert.equal(requests, 0);
  for (const question of [
    'Show Morning Brief PostHog views breakdown by edition',
    'Break down Morning Brief PostHog views by city over the last 30 days',
    'Show a city breakdown of Morning Brief PostHog signups',
  ]) {
    const answer = await answerPosthogQuestion(question, {}, readers);
    assert.match(answer.text, /Roswell · Tab sessions 2, Page views 8/, question);
  }
});

test('Sage recognizes the selected project without stripping other breakdown dimensions', async () => {
  const requests = [];
  const readers = {
    listConnections: async () => [connection, {
      id: 'ph-other', branch_id: 'other', branch_slug: 'other', project_id: '12345', status: 'active',
    }],
    fetchAnalytics: async (id) => { requests.push(id); return report; },
  };
  for (const question of [
    'Show PostHog views breakdown by edition for project 835271',
    'Show PostHog project 835271 views breakdown by city',
    'Show PostHog views breakdown by edition for 24/7 Morning Brief',
  ]) {
    const answer = await answerPosthogQuestion(question, {}, readers);
    assert.match(answer.text, /Roswell · Tab sessions 2, Page views 8/, question);
    assert.deepEqual(answer.context.branchIds, [branch.id]);
  }
  const mixed = await answerPosthogQuestion('Show PostHog views breakdown by edition and gender for project 835271', {}, readers);
  assert.match(mixed.text, /does not contain the requested breakdown/);
  const unknown = await answerPosthogQuestion('Show PostHog views breakdown by edition for project 8352710', {}, readers);
  assert.match(unknown.text, /couldn’t match/);
  assert.deepEqual(requests, [connection.id, connection.id, connection.id]);
});
