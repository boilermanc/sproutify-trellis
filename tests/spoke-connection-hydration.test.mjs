import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

test('a runtime connection may record a scoped health result but cannot overwrite configuration', async () => {
  const source = readFileSync(new URL('../services/spokeConnectionsService.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const api = {};
  const filters = {};
  let patch;
  let cached;
  let returnedId = 'source';
  const db = {
    from(name) { assert.equal(name, 'spoke_connections'); return this; },
    update(values) { patch = values; return this; },
    eq(key, value) { filters[key] = value; return this; },
    select(fields) { assert.equal(fields, 'id'); return this; },
    maybeSingle() { return { data: returnedId ? { id: returnedId } : null, error: null }; },
  };
  new Function('exports', 'require', 'localStorage', outputText)(api, () => ({ supabase: db }), {
    setItem(_key, value) { cached = JSON.parse(value); },
  });
  const placeholder = {
    id: 'source', status: 'active', last_tested_at: '2026-12-29T12:00:00.000Z',
    tables: [{ table_name: '' }], supabase_url: '', supabase_key: '',
  };
  api.cacheSpokeConnections([placeholder]);
  assert.equal(cached, undefined);
  assert.equal(await api.upsertSpokeConnection('org', placeholder), false);
  assert.equal(await api.saveSpokeTestResult('org', placeholder), true);
  assert.deepEqual(filters, { organization_id: 'org', id: 'source' });
  assert.deepEqual(Object.keys(patch).sort(), ['last_error', 'last_tested_at', 'status', 'updated_at']);
  assert.equal(patch.last_error, null);
  returnedId = null;
  assert.equal(await api.saveSpokeTestResult('org', placeholder), false);
  api.cacheSpokeConnections([{ ...placeholder, supabase_url: 'https://example.invalid', supabase_key: 'fixture' }]);
  assert.equal(cached[0].supabase_key, '');
});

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
