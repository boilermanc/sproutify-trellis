import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../spokeConnector.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});

// Run the real connector against a synthetic gateway with no live dependencies.
function connector(read) {
  const api = {};
  const invoke = async (_, { body }) => ({
    data: { connection_id: body.connection_id, errors: [], ...read(body.connection_id) },
  });
  new Function('exports', 'require', outputText)(api, name =>
    name === './lib/supabase' ? { supabase: { functions: { invoke } } } : {});
  return api;
}

const connection = (id, names = ['orders']) => ({
  id, name: id, status: 'active',
  tables: names.map(table_name => ({ table_name, table_type: 'orders', enabled: true })),
});
const table = (table_name, rows = []) => ({ table_name, rows, field_mapping: { id: 'id' } });

test('complete order reads include empty tables and exclude missing sources and failed tables', async () => {
  const api = connector(id => {
    if (id === 'empty') return { tables: [table('orders')] };
    if (id === 'partial') return { tables: [table('orders', [{ id: '1' }])], errors: ['legacy unavailable'] };
    if (id === 'missing') return { tables: [table('orders')] };
    if (id === 'malformed') return { tables: [table('orders', [null, { id: '2' }])] };
    if (id === 'none') return { tables: [] };
    throw new Error('gateway unavailable');
  });
  const result = await api.fetchAllSpokesOrders([
    connection('empty'), connection('partial', ['orders', 'legacy_orders']),
    connection('missing', ['orders', 'legacy_orders']), connection('malformed'), connection('none', ['']), connection('offline'),
    { ...connection('disabled'), status: 'disconnected' },
  ]);
  assert.deepEqual(result.completeConnectionIds, ['empty']);
  assert.deepEqual(result.orders.map(row => row.id), ['1', '2']);
  assert.equal(result.errors.length, 4);
  assert.deepEqual((await api.fetchSpokeOrders(connection('partial'))).map(row => row.id), ['1']);
  assert.deepEqual(await api.fetchSpokeOrders(connection('offline')), []);
});

test('malformed responses never establish a zero and retries bypass failed cache entries', async () => {
  const invalid = [
    { tables: null }, { tables: [null] }, { tables: [table('orders', null)] },
    { tables: [table('orders', [{}])] }, { tables: [{ table_name: 'orders', rows: [] }] },
    { tables: [table('orders')], connection_id: 'other' },
    { tables: [table('orders')], errors: ['read failed'] },
  ];
  let reads = 0;
  const api = connector(() => invalid[reads++] ?? { tables: [table('orders')] });
  const fetch = () => api.fetchAllSpokesOrders([connection('fallback', [''])]);
  for (const _ of invalid) assert.deepEqual((await fetch()).completeConnectionIds, []);
  assert.deepEqual((await fetch()).completeConnectionIds, ['fallback']);
  assert.deepEqual((await fetch()).completeConnectionIds, ['fallback']);
  assert.equal(reads, invalid.length + 1);
});
