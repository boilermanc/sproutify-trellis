import assert from 'node:assert/strict';
import test from 'node:test';
import {
  frontageBranch, hasGa4Activity, readGa4Report, splitPostHogReports,
} from '../services/frontageAnalytics.mjs';

const branch = { id: 'frontage', slug: 'frontageiq', is_active: true };
const other = { id: 'other', slug: 'rekkrd', is_active: true };
const allBranches = [branch, other];
const empty = {
  branch_id: branch.id, window_days: 30, fetched_at: '2026-12-21T10:00:00.000Z',
  active_users: 0, sessions: 0, page_views: 0,
  events: { demo_started: 0, demo_completed: 0, map_opened: 0, login: 0, scenario_saved: 0 },
};

test('Google Analytics requires an active FrontageIQ branch in the selected scope', () => {
  assert.equal(frontageBranch(undefined), undefined);
  assert.equal(frontageBranch({ allBranches, activeBranchSlugs: [other.slug] }), undefined);
  assert.equal(frontageBranch({ allBranches, activeBranchSlugs: [branch.slug] }), branch);
  assert.equal(frontageBranch({ allBranches, isAllSelected: true }), branch);
  assert.equal(frontageBranch({ allBranches: [other], isAllSelected: true }), undefined);
  assert.equal(frontageBranch({ allBranches: [{ ...branch, is_active: false }], isAllSelected: true }), undefined);
});

test('a complete GA4 zero is empty, while event-only activity still appears', () => {
  assert.equal(hasGa4Activity(readGa4Report(empty, branch.id, 30)), false);
  for (const window_days of [7, 30, 90]) {
    const activity = { ...empty, window_days, events: { ...empty.events, scenario_saved: 2 } };
    const parsed = readGa4Report({ ...activity, extra: 'ignored', events: { ...activity.events, note: 'ignored' } }, branch.id, window_days);
    assert.deepEqual(parsed, activity);
    assert.equal(hasGa4Activity(parsed), true);
  }
  assert.equal(hasGa4Activity(readGa4Report({ ...empty, sessions: 1 }, branch.id, 30)), true);
});

test('failed, incomplete, mismatched and malformed GA4 responses cannot masquerade as zero', () => {
  for (const invalid of [
    null, {}, { ...empty, error: 'internal details' }, { ...empty, fetched_at: 'invalid' },
    { ...empty, branch_id: other.id }, { ...empty, window_days: 7 },
    { ...empty, events: { map_opened: 0 } }, { ...empty, active_users: '0' },
    { ...empty, sessions: -1 }, { ...empty, page_views: 0.1 },
    { ...empty, events: { ...empty.events, login: null } },
  ]) {
    assert.throws(() => readGa4Report(invalid, branch.id, 30), { message: 'Google Analytics report unavailable' });
  }
});

test('PostHog keeps all FrontageIQ tab milestones separate and discards previous scope and period', () => {
  const connections = allBranches.map(b => ({ id: b.slug, branch_id: b.id, branch_slug: b.slug }));
  const [frontage, rekkrd] = connections.map(connection => ({
    connection_id: connection.id, branch_id: connection.branch_id, data: { window_days: 30 },
  }));
  frontage.data.feature_adoption = Array.from({ length: 9 }, (_, i) => ({ event: 'milestone_' + i, users: 1, events: 1 }));
  const all = [frontage, rekkrd, { ...frontage, branch_id: other.id }];
  assert.deepEqual(splitPostHogReports(all, connections, 30), { visits: frontage, people: [rekkrd] });
  assert.deepEqual(splitPostHogReports(all, [connections[1]], 30), { visits: undefined, people: [rekkrd] });
  assert.deepEqual(splitPostHogReports(all, [{ ...connections[0], branch_slug: null }], 30, branch.id), { visits: frontage, people: [] });
  assert.deepEqual(splitPostHogReports(all, connections, 7), { visits: undefined, people: [] });
});
