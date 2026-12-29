import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('App exposes one refresh path for the registry and global branch context', async () => {
  const app = await read('App.tsx');

  assert.match(app, /const refreshBranches = useCallback\(async \(\) => \{/);
  assert.match(app, /const branchData = await fetchAllBranches\(\)/);
  assert.match(app, /const activeBranches = branchData\.filter\(branch => branch\.is_active\)/);
  assert.match(app, /setBranches\(branchData\)/);
  assert.match(app, /setAllBranches\(previousBranches => \{/);
  assert.match(app, /onBranchesChange=\{refreshBranches\}/);
});

test('the newest registry request settles loading even when a mutation supersedes startup', async () => {
  const app = await read('App.tsx');
  const callback = app.match(/const refreshBranches = useCallback\([\s\S]*?\n  \}, \[\]\);/);
  assert.ok(callback, 'missing shared registry callback');
  const requests = [];
  const state = { loading: true, failed: false, branches: [] };
  const refresh = runInNewContext(callback[0] + '\nrefreshBranches', {
    useCallback: fn => fn,
    registryRequest: { current: 0 }, activeRegistry: { current: [] },
    fetchAllBranches: () => {
      const pending = Promise.withResolvers();
      requests.push(pending);
      return pending.promise;
    },
    setBranchesLoading: value => { state.loading = value; },
    setBranchesFailed: value => { state.failed = value; },
    setBranches: value => { state.branches = value; },
    setSpokeConnections() {}, setAllBranches() {},
  });

  const startup = refresh();
  const mutation = refresh();
  requests[0].reject(new Error('stale'));
  await startup;
  assert.deepEqual(state, { loading: true, failed: false, branches: [] });
  const branches = [{ slug: 'new', is_active: true }];
  requests[1].resolve(branches);
  await mutation;
  assert.deepEqual(state, { loading: false, failed: false, branches });

  const stale = refresh();
  const failed = refresh();
  requests[3].reject(new Error('unavailable'));
  await assert.rejects(failed, /unavailable/);
  requests[2].resolve([]);
  await stale;
  assert.deepEqual(state, { loading: false, failed: true, branches });

  const retry = refresh();
  assert.deepEqual(state, { loading: true, failed: false, branches });
  requests[4].resolve([]);
  await retry;
  assert.deepEqual(state, { loading: false, failed: false, branches: [] });
});

test('fresh localhost sessions recover safe spoke ids from the branch registry', async () => {
  const app = await read('App.tsx');

  assert.match(app, /function connectionsFromBranchRegistry\(branches: Branch\[\]\)/);
  assert.match(app, /const connectionId = branch\.spoke_connection_id/);
  assert.match(app, /tables: RUNTIME_TABLE_GATES/);
  assert.match(app, /status: 'active'/);
  assert.match(app, /setSpokeConnections\(currentConnections =>\s*\n\s*currentConnections\.length > 0\s*\n\s*\? currentConnections\s*\n\s*: connectionsFromBranchRegistry\(activeBranches\)/);
  assert.match(app, /connections\.length > 0 \? connections : connectionsFromBranchRegistry\(activeRegistry\.current\)/);
  assert.match(app, /if \(!spokeConnectionsReady \|\| spokeConnections\.some\(connection => !connection\.supabase_url\?\.trim\(\)\)\) return;\s*cacheSpokeConnections\(spokeConnections\)/);
  assert.doesNotMatch(app, /localStorage\.setItem\('trellis_spoke_connections'/);
});

test('Branch Command Center refreshes shared consumers after branch mutations', async () => {
  const commandCenter = await read('pages/BranchCommandCenter.tsx');

  assert.match(commandCenter, /onBranchesChange\?: \(\) => Promise<void>/);
  assert.match(commandCenter, /async function refreshBranchConsumers\(\)/);
  assert.match(commandCenter, /await onBranchesChange\?\.\(\)/);

  const createHandler = commandCenter.match(/const handleCreateBranch =[\s\S]*?\n  \};/);
  assert.ok(createHandler, 'handleCreateBranch not found');
  assert.match(createHandler[0], /await createBranch\(/);
  assert.match(createHandler[0], /await refreshBranchConsumers\(\)/);
});
