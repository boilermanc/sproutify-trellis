import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Conflict, localStore, requestSchema, runDay } from '../scripts/autopilot/store.ts';
import { accounts } from '../services/autopilot/accounts.ts';
import { contentDraft, summarize } from '../services/autopilot/summary.ts';

const day = '2026-12-25';
const now = day + 'T08:00:00.000Z';
const configure = {
  type: 'configure', enabled: true, limit: 1, budgetCents: 15,
  routes: Object.fromEntries(accounts.map(account => [account.id, true])),
};
const plan = { type: 'prepare', day };
const dispatch = { type: 'dispatch', day, outcome: 'success' };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'trellis-autopilot-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.trellis'));
  const file = join(root, '.trellis', 'autopilot.local');
  return { root, file, store: localStore(file) };
}

test('a paused queue and a rejected batch leave no partial settings, jobs or history', t => {
  const { store, file } = fixture(t);
  const before = store.read();
  assert.throws(() => runDay(store, day), /paused/);
  assert.throws(() => store.transact(0, [configure, plan, { type: 'approve', id: 'unknown' }], now));
  assert.deepEqual(localStore(file).read(), before);
  const saved = store.transact(0, [configure, plan, { ...configure, enabled: false }], now);
  assert.throws(() => runDay(localStore(file), day), /paused/);
  assert.deepEqual(store.read(), saved);
});

test('reopening and replaying a daily run preserves unique receipts and isolates mock costs and metrics by day', t => {
  const { store, file } = fixture(t);
  store.transact(0, [configure], now);
  const first = runDay(store, day);
  const drafts = first.state.jobs.map(contentDraft);
  assert.equal(new Set(drafts.map(row => row.task_id)).size, 3);
  assert.equal(new Set(drafts.map(row => row.post_id)).size, 6);
  assert.ok(drafts.every(row => row.status === 'draft' && !row.published_at && !row.canonical_url && !row.external_post_id));
  assert.deepEqual(localStore(file).read(), first);
  assert.deepEqual(summarize(first.state.jobs), {
    ideas: 3, outputs: 6, ready: 0, held: 0, failed: 0, uncertain: 0,
    confirmed: 6, costCents: 15, liveMetrics: null,
  });
  const replay = runDay(localStore(file), day);
  assert.deepEqual(replay.state.jobs, first.state.jobs);
  store.transact(replay.revision, [{ ...configure, limit: 3 }], now);
  const tomorrow = '2026-12-26';
  const { state } = runDay(localStore(file), tomorrow);
  assert.deepEqual(state.jobs.filter(job => job.day === day), first.state.jobs);
  assert.deepEqual(summarize(state.jobs.filter(job => job.day === tomorrow)), {
    ideas: 9, outputs: 18, ready: 0, held: 0, failed: 0, uncertain: 0,
    confirmed: 18, costCents: 45, liveMetrics: null,
  });
  assert.equal(new Set(state.jobs.map(job => job.receipt)).size, 24);
});

test('Windows retries a pending lock removal but never replaces an existing claim', t => {
  const { file, store } = fixture(t);
  let calls = 0;
  const worker = localStore(file, {
    platform: 'win32',
    open(lock, flags) {
      assert.equal(flags, 'wx');
      if (++calls === 1) throw Object.assign(new Error('Lock pending removal'), { code: 'EPERM' });
      return openSync(lock, flags);
    },
  });
  const saved = worker.transact(0, [configure], now);
  assert.equal(calls, 2);
  writeFileSync(file + '.lock.local', '');
  assert.throws(() => worker.transact(saved.revision, [plan], now), Conflict);
  assert.equal(calls, 3);
  assert.throws(() => store.transact(saved.revision, [plan], now), Conflict);
  assert.deepEqual(store.read(), saved);
});

test('Windows sharing violations retry the atomic replacement under the same claim', t => {
  const { file, store } = fixture(t);
  const prepared = store.transact(0, [configure, plan], now);
  const errors = ['EPERM', 'EACCES', 'EBUSY'];
  let calls = 0;
  const worker = localStore(file, {
    platform: 'win32',
    rename(temp, target) {
      assert.deepEqual(store.read(), prepared);
      assert.throws(() => store.transact(prepared.revision, [dispatch], now), Conflict);
      const code = errors[calls++];
      if (code) throw Object.assign(new Error('Sharing violation'), { code });
      renameSync(temp, target);
    },
  });
  const saved = worker.transact(prepared.revision, [dispatch], now);
  assert.equal(calls, 4);
  assert.equal(saved.revision, prepared.revision + 1);
  assert.deepEqual(store.read(), saved);
  assert.ok(saved.state.jobs.every(job => job.attempts === 1 && job.stage === 'confirmed'));
});

test('permanent replacement errors preserve the old snapshot and release the claim', t => {
  const { file, store } = fixture(t);
  const prepared = store.transact(0, [configure, plan], now);
  for (const [platform, code, expected] of [['win32', 'EPERM', 4], ['win32', 'EIO', 1], ['linux', 'EPERM', 1]]) {
    let calls = 0;
    const failure = Object.assign(new Error('Cannot rename'), { code });
    const worker = localStore(file, { platform, rename() { calls++; throw failure; } });
    assert.throws(() => worker.transact(prepared.revision, [dispatch], now), error => error === failure);
    assert.equal(calls, expected);
    assert.deepEqual(store.read(), prepared);
  }
  assert.equal(store.transact(prepared.revision, [dispatch], now).revision, prepared.revision + 1);
});

test('two concurrent worker processes cannot double-dispatch or let a stale reviewer overwrite receipts', async t => {
  const { store, root } = fixture(t);
  const original = store.transact(0, [configure, plan], now);
  const cli = fileURLToPath(new URL('../scripts/autopilot/day.ts', import.meta.url));
  const run = () => promisify(execFile)(process.execPath, ['--experimental-strip-types', cli, day], { cwd: root });
  const results = await Promise.allSettled([run(), run()]);
  // If one worker starts late it can safely replay the committed day.
  for (const result of results) {
    if (result.status === 'rejected') assert.match(result.reason.stderr, /already claimed|queue changed/i);
    else assert.match(result.value.stdout, /simulation: true/);
  }
  const committed = results.filter(result => result.status === 'fulfilled').length;
  assert.ok(committed >= 1);
  const saved = store.read();
  assert.equal(saved.revision, original.revision + committed, 'every successful worker must have its own committed revision');
  assert.equal(saved.state.jobs.length, 6);
  assert.ok(saved.state.jobs.every(job => job.attempts === 1 && job.stage === 'confirmed'));
  assert.throws(() => store.transact(original.revision, [{ ...configure, enabled: false }], now), Conflict);
  assert.deepEqual(store.read(), saved);
});

test('a worker restarted after a missing receipt preserves both the uncertain attempt and a manual hold', t => {
  const { store, file } = fixture(t);
  const prepared = store.transact(0, [configure, plan], now);
  const hold = { type: 'hold', id: prepared.state.jobs[0].id };
  const { state } = store.transact(prepared.revision, [hold, { ...dispatch, outcome: 'ambiguous' }], now);
  const replay = runDay(localStore(file), day);
  assert.deepEqual(replay.state.jobs, state.jobs);
  assert.deepEqual(summarize(replay.state.jobs), {
    ideas: 3, outputs: 6, ready: 0, held: 1, failed: 0, uncertain: 1,
    confirmed: 4, costCents: 15, liveMetrics: null,
  });
});

test('an unresolved claim or unreadable snapshot blocks work without silently reinitializing the queue', t => {
  const { store, file } = fixture(t);
  const first = store.transact(0, [configure, plan], now);
  writeFileSync(file + '.lock.local', '');
  assert.throws(() => store.transact(first.revision, [dispatch], now), Conflict);
  assert.deepEqual(store.read(), first);
  writeFileSync(file, '{"revision":1,"state":{"enabled":true}}');
  assert.throws(() => store.read(), /unreadable/i);
});

test('operator requests cannot inject jobs, receipts, provider settings or unregistered account routes', t => {
  const { store } = fixture(t);
  const submit = body => {
    const { revision, action } = requestSchema.parse(body);
    return store.transact(revision, [action], now);
  };
  const before = submit({ revision: 0, action: configure });
  const revision = before.revision;
  for (const action of [
    { ...plan, day: '2026-12-32' }, { ...plan, jobs: [] }, { ...plan, caption: 'Unreviewed' },
    { ...dispatch, outcome: 'live' }, { ...dispatch, receipt: 'forged' }, { ...configure, live: true },
    { ...configure, providerUrl: 'https://example.invalid' }, { ...configure, routes: { '@unverified': true } },
    { type: 'publish', day }, { type: 'approve', id: 'unknown', account: accounts[0] },
  ]) assert.throws(() => submit({ revision, action }));
  assert.throws(() => submit({ revision, action: plan, state: { jobs: [] } }));
  assert.deepEqual(store.read(), before);
});
