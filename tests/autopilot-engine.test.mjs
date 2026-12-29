import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { accounts } from '../services/autopilot/accounts.ts';
import { apply, initialState } from '../services/autopilot/engine.ts';
import { BRANDS, MAX_ATTEMPTS } from '../services/autopilot/types.ts';

const day = '2026-12-25';
const now = day + 'T08:00:00.000Z';
const routes = Object.fromEntries(accounts.map(account => [account.id, true]));
const settings = { type: 'configure', enabled: true, routes, limit: 1, budgetCents: 15 };
const plan = { type: 'prepare', day };
const send = { type: 'dispatch', day, outcome: 'success' };
const enabled = overrides => apply(initialState(), { ...settings, ...overrides }, now);
const single = accounts[0];
const isolated = () => enabled({ routes: { [single.id]: true } });
const held = job => {
  assert.equal(job.stage, 'held');
  assert.ok(job.reasons.length);
  assert.equal(job.receipt, undefined);
};

test('the kill switch and the six exact account routes are independently opt-in', () => {
  const state = initialState();
  assert.equal(state.enabled, false);
  assert.equal(Object.keys(state.routes).length, 6);
  assert.equal(Object.values(state.routes).some(Boolean), false);
  assert.throws(() => apply(state, plan, now), /paused/);
  assert.equal(apply(enabled({ routes: {} }), plan, now).jobs.length, 0);
  for (const invalid of [{ limit: 4 }, { limit: 0 }, { budgetCents: 0.5 }, { budgetCents: -1 },
    { routes: { 'shared-x': true } }, { routes: { [single.id]: 'false' } }]) {
    assert.throws(() => enabled(invalid));
  }
  assert.throws(() => apply(enabled(), { ...plan, day: '2026-02-30' }, now));
  assert.throws(() => apply(enabled(), { ...send, outcome: 'publish' }, now));
  assert.throws(() => apply({ ...enabled(), limit: 100 }, plan, now));
});

test('one daily question per brand adapts to two outputs, then increases to three without repeating jobs', () => {
  const state = enabled();
  const prepared = apply(state, plan, now);
  assert.equal(state.jobs.length, 0);
  assert.equal(prepared.jobs.length, 6);
  for (const brand of BRANDS) {
    const jobs = prepared.jobs.filter(row => row.brand === brand);
    assert.deepEqual(jobs.map(row => row.channel), ['facebook', 'instagram']);
    assert.equal(jobs[0].creative.question, jobs[1].creative.question);
    assert.notEqual(jobs[0].creative.caption, jobs[1].creative.caption);
    for (const job of jobs) {
      assert.equal(job.stage, 'ready', job.reasons.join(' '));
      assert.ok(job.creative.card && job.creative.source.evidence);
      assert.equal(job.creative.brand, brand);
      assert.equal(job.creative.channel, job.channel);
      assert.equal(prepared.history.filter(event => event.jobId === job.id).length, 5);
    }
  }
  assert.deepEqual(apply(prepared, plan, now).jobs, prepared.jobs);
  const increased = apply(prepared, { ...settings, limit: 3 }, now);
  const expanded = apply(increased, plan, now);
  assert.equal(new Set(expanded.jobs.map(job => job.id)).size, 18);
  assert.equal(expanded.jobs.filter(job => job.stage === 'ready').length, 18);
  for (const brand of BRANDS) {
    const jobs = expanded.jobs.filter(job => job.brand === brand);
    assert.equal(new Set(jobs.map(job => job.creative.question)).size, 3);
    assert.equal(jobs.reduce((sum, job) => sum + job.costCents, 0), 15);
  }
  const reduced = apply(expanded, settings, now);
  const result = apply(reduced, send, now);
  assert.equal(result.jobs.filter(job => job.stage === 'confirmed').length, 6);
  for (const job of result.jobs.filter(job => job.slot > 0)) held(job);
});

test('missing, mismatched, disconnected or expired credentials hold before generation or at dispatch', () => {
  const prepared = apply(isolated(), plan, now);
  assert.equal(prepared.jobs.length, 1);
  for (const available of [[], [{ ...single, brand: 'unknown' }], [{ ...single, connected: false }],
    [{ ...single, expiresAt: now }], [{ ...single, id: 'different-account' }]]) {
    const blocked = apply(isolated(), plan, now, available);
    held(blocked.jobs[0]);
    assert.equal(blocked.jobs[0].costCents, 0);
    assert.equal(blocked.jobs[0].creative, undefined);
    const changed = apply(prepared, send, now, available);
    held(changed.jobs[0]);
    assert.equal(changed.jobs[0].attempts, 0);
    const approval = apply(changed, { type: 'approve', id: changed.jobs[0].id }, now, available);
    held(approval.jobs[0]);
  }
  const expiring = [{ ...single, expiresAt: '2026-12-26T00:00:00Z' }];
  held(apply(isolated(), { ...plan, day: '2026-12-28' }, now, expiring).jobs[0]);
});

test('changing account, brand or prepared copy cannot bypass dispatch review', () => {
  const prepared = apply(enabled(), plan, now);
  const tomorrow = apply(enabled(), { ...plan, day: '2026-12-26' }, now);
  for (const mutate of [
    job => { job.accountId = prepared.jobs[1].accountId; },
    job => { job.creative = prepared.jobs[2].creative; },
    job => { job.creative = tomorrow.jobs[0].creative; },
    job => { job.creative.caption = 'Breaking news: the FDA guarantees a cure.'; },
  ]) {
    const edited = structuredClone(prepared);
    mutate(edited.jobs[0]);
    const result = apply(edited, send, now);
    held(result.jobs[0]);
    const approved = apply(result, { type: 'approve', id: result.jobs[0].id }, now);
    held(approved.jobs[0]);
    assert.equal(result.jobs.filter(job => job.stage === 'confirmed').length, 5);
  }
});

test('seven full days yield 126 scoped outputs and exhausted evidence holds the next day at zero cost', () => {
  let state = enabled({ limit: 3 });
  for (let date = 25; date <= 31; date++) {
    const current = `2026-12-${date}`;
    const timestamp = current + 'T08:00:00Z';
    state = apply(state, { ...plan, day: current }, timestamp);
    state = apply(state, { ...send, day: current }, timestamp);
    assert.equal(state.jobs.filter(job => job.day === current && job.stage === 'confirmed').length, 18);
  }
  assert.equal(new Set(state.jobs.map(job => job.receipt)).size, 126);
  assert.equal(new Set(state.jobs.map(job => job.creative.caption)).size, 126);
  const nextDay = { ...plan, day: '2027-01-01' };
  const exhausted = apply(state, nextDay, '2027-01-01T08:00:00Z');
  const newJobs = exhausted.jobs.filter(job => job.day === nextDay.day);
  assert.equal(newJobs.length, 18);
  for (const job of newJobs) {
    held(job);
    assert.equal(job.costCents, 0);
    assert.match(job.reasons.join(' '), /verified sources/);
  }
});

test('backdating cannot recycle an idea from a held future job', () => {
  const future = apply(isolated(), { ...plan, day: '2027-01-15' }, now);
  const manual = apply(future, { type: 'hold', id: future.jobs[0].id }, now);
  const repeated = apply(manual, plan, now);
  held(repeated.jobs[1]);
  held(apply(repeated, { type: 'approve', id: repeated.jobs[1].id }, now).jobs[1]);
  assert.equal(apply(repeated, { type: 'approve', id: repeated.jobs[0].id }, now).jobs[0].stage, 'ready');
});

test('budget reservations are per brand and day, and re-review never bills twice', () => {
  const budget = enabled({ budgetCents: 2 });
  const prepared = apply(budget, plan, now);
  for (const brand of BRANDS) {
    const [fb, ig] = prepared.jobs.filter(job => job.brand === brand);
    assert.equal(fb.stage, 'ready');
    held(ig);
    assert.equal(ig.costCents, 0);
    held(apply(prepared, { type: 'approve', id: ig.id }, now).jobs.find(job => job.id === ig.id));
  }
  const tomorrow = apply(prepared, { ...plan, day: '2026-12-26' }, now);
  assert.equal(tomorrow.jobs.filter(job => job.stage === 'ready').length, 6);
  const restored = apply(prepared, settings, now);
  const unblocked = apply(restored, { type: 'approve', id: prepared.jobs[1].id }, now);
  assert.equal(unblocked.jobs[1].stage, 'ready');
  assert.equal(unblocked.jobs[1].costCents, 3);
  const lowered = apply(unblocked, { ...settings, budgetCents: 0 }, now);
  assert.equal(apply(lowered, send, now).jobs.some(job => job.attempts), false);
});

test('explicit approval, reviewer holds, route disablement and global pause survive repeated batches', () => {
  const restricted = [{ ...single, requiresApproval: true }];
  const prepared = apply(isolated(), plan, now, restricted);
  const { id } = prepared.jobs[0];
  held(prepared.jobs[0]);
  assert.ok(prepared.jobs[0].creative);
  const ready = apply(prepared, { type: 'approve', id }, now, restricted);
  assert.equal(ready.jobs[0].stage, 'ready');
  assert.equal(apply(ready, send, now, restricted).jobs[0].stage, 'confirmed');
  const paused = apply(ready, { ...settings, enabled: false }, now);
  assert.throws(() => apply(paused, send, now), /paused/);
  const manual = apply(paused, { type: 'hold', id }, now);
  assert.throws(() => apply(manual, { type: 'approve', id }, now), /paused/);
  const resumed = apply(manual, settings, now);
  held(apply(apply(resumed, plan, now), send, now).jobs[0]);
  const disabled = apply(ready, { ...settings, routes: {} }, now);
  held(apply(disabled, { type: 'approve', id }, now).jobs[0]);
});

test('Post Scheduler previews carry only fixture media and receipts and never double-dispatch', () => {
  const prepared = apply(enabled({ limit: 3 }), plan, now);
  const confirmed = apply(prepared, send, now);
  assert.equal(confirmed.jobs.length, 18);
  for (const job of confirmed.jobs) {
    assert.equal(job.stage, 'confirmed');
    assert.equal(job.attempts, 1);
    assert.equal(job.post.branch_slug, job.brand);
    assert.equal(job.post.platform, job.channel);
    assert.equal(job.post.caption, job.creative.caption);
    assert.equal(job.post.media_type, 'image');
    assert.match(job.post.media_urls[0], /^fixture:/);
    assert.equal(job.post.source, 'autopilot-simulation');
    assert.ok(job.receipt.startsWith('fixture:') && job.receipt.includes(job.accountId));
    assert.equal(new Date(job.post.scheduled_for).getHours(), 9 + 4 * job.slot);
  }
  assert.deepEqual(apply(confirmed, send, now).jobs, confirmed.jobs);
  assert.deepEqual(apply(confirmed, plan, now).jobs, confirmed.jobs);
});

test('conflicting persisted copies of one job are held instead of dispatching either', () => {
  const prepared = apply(isolated(), plan, now);
  prepared.jobs.push(structuredClone(prepared.jobs[0]));
  const result = apply(prepared, send, now);
  for (const job of result.jobs) held(job);
});

test('ambiguous dispatch requires reconciliation against the same account, without a second attempt', () => {
  const prepared = apply(enabled(), plan, now);
  const result = apply(prepared, { ...send, outcome: 'ambiguous' }, now);
  const { id } = result.jobs[0];
  assert.equal(result.jobs[0].stage, 'needs_review');
  assert.equal(result.jobs.filter(job => job.stage === 'confirmed').length, 5);
  assert.deepEqual(apply(result, send, now).jobs, result.jobs);
  for (const type of ['approve', 'retry', 'hold']) assert.throws(() => apply(result, { type, id }, now));
  assert.throws(() => apply(result, { type: 'reconcile', id }, now, []));
  const mismatch = structuredClone(result);
  mismatch.jobs[0].post = mismatch.jobs[2].post;
  assert.throws(() => apply(mismatch, { type: 'reconcile', id }, now), /matching/);
  const reconciled = apply(result, { type: 'reconcile', id }, now);
  assert.equal(reconciled.jobs[0].stage, 'confirmed');
  assert.equal(reconciled.jobs[0].attempts, 1);
  assert.throws(() => apply(reconciled, { type: 'retry', id }, now));
});

test('a different worker timezone cannot move the original dispatch or its credential check', () => {
  // Isolate TZ in a subprocess so other tests keep their own local clock.
  execFileSync(process.execPath, ['--experimental-strip-types', '--input-type=module'], {
    cwd: new URL('../', import.meta.url),
    input: `
      import assert from 'node:assert/strict';
      import { apply } from './services/autopilot/engine.ts';
      const ready = ${JSON.stringify(apply(isolated(), plan, now))};
      const timestamp = '${now}';
      const send = ${JSON.stringify({ ...send, outcome: 'ambiguous' })};
      const reconcile = { type: 'reconcile', id: ready.jobs[0].id };
      const expiresAtNoon = [{ ...${JSON.stringify(single)}, expiresAt: '${day}T12:00:00Z' }];

      process.env.TZ = 'UTC';
      const early = JSON.parse(JSON.stringify(apply(ready, send, timestamp)));
      assert.equal(early.jobs[0].post.scheduled_for, '${day}T09:00:00.000Z');
      process.env.TZ = 'America/Los_Angeles';
      const late = apply(ready, send, timestamp);
      assert.equal(late.jobs[0].post.scheduled_for, '${day}T17:00:00.000Z');
      const recovered = apply(early, reconcile, timestamp, expiresAtNoon).jobs[0];
      assert.equal(recovered.stage, 'confirmed');
      assert.equal(recovered.attempts, 1);
      assert.deepEqual(recovered.post, early.jobs[0].post);

      process.env.TZ = 'UTC';
      assert.throws(() => apply(late, reconcile, timestamp, expiresAtNoon), /expired/);
      assert.equal(apply(late, reconcile, timestamp).jobs[0].stage, 'confirmed');
    `,
  });
});

test('reconciliation rejects invalid or shifted timestamps and changed media on the original job', () => {
  const state = apply(apply(isolated(), plan, now), { ...send, outcome: 'ambiguous' }, now);
  const { id, post } = state.jobs[0];
  const reconcile = { type: 'reconcile', id };
  const shifted = new Date(Date.parse(post.scheduled_for) + 3600000).toISOString();
  for (const patch of [{ scheduled_for: undefined }, { scheduled_for: 'invalid' },
    { scheduled_for: shifted }, { media_urls: ['fixture:wrong'] }]) {
    const edited = structuredClone(state);
    Object.assign(edited.jobs[0].post, patch);
    assert.throws(() => apply(edited, reconcile, now), /matching/);
  }
  delete state.jobs[0].scheduledOffsetMinutes;
  assert.equal(apply(state, reconcile, now).jobs[0].stage, 'confirmed');
  state.jobs[0].post.scheduled_for = '2030-01-01T09:00:00.000Z';
  assert.throws(() => apply(state, reconcile, now), /matching/);
});

test('only an explicit failure can be retried and the original job and spend are retained', () => {
  const prepared = apply(isolated(), plan, now);
  const { id, costCents } = prepared.jobs[0];
  let state = prepared;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    state = apply(state, { ...send, outcome: 'failure' }, now);
    assert.equal(state.jobs[0].stage, 'failed');
    assert.equal(state.jobs[0].attempts, attempt);
    assert.equal(state.jobs[0].costCents, costCents);
    assert.deepEqual(apply(state, send, now).jobs, state.jobs);
    if (attempt === MAX_ATTEMPTS) break;
    state = apply(state, { type: 'retry', id }, now);
    assert.equal(state.jobs[0].stage, 'ready');
    assert.throws(() => apply(state, { type: 'retry', id }, now));
  }
  assert.throws(() => apply(state, { type: 'retry', id }, now));
});
