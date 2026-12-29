import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

test('federated reads wait for authenticated Hub connection hydration', () => {
  assert.match(app, /const \[spokeConnectionsReady, setSpokeConnectionsReady\] = useState\(false\)/);
  assert.match(app, /useBranchStats\(spokeConnections, spokeConnectionsReady\)/);
  assert.match(app, /if \(!user\?\.id\) \{[\s\S]*?setSpokeConnectionsReady\(false\);[\s\S]*?return;/);
});

test('empty or failed Hub reads fall back to the active registry, never the local cache', () => {
  const start = app.indexOf('const loadConnections = async');
  const end = app.indexOf('}, [user?.id]);', start);
  assert.ok(start >= 0 && end > start, 'connection hydration should follow the authenticated user');
  const [load, failure] = app.slice(start, end).split('loadConnections().catch');
  assert.match(load, /await fetchSpokeConnections\(SPROUTIFY_ORG_ID\)/);
  assert.match(load, /setSpokeConnections\(connections\.length > 0 \? connections : connectionsFromBranchRegistry\(activeRegistry\.current\)\);\s*setSpokeConnectionsReady\(true\)/);
  assert.match(failure, /setSpokeConnections\(connectionsFromBranchRegistry\(activeRegistry\.current\)\);\s*setSpokeConnectionsReady\(true\)/);
});
