import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as pera from '../supabase/functions/_shared/pera-home.mjs';

// Run the actual gateway and branch authorizer against isolated in-memory clients.
function compile(path) {
  const source = readFileSync(new URL('../supabase/functions/' + path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  return new Function('exports', 'require', 'Deno', 'fetch', outputText);
}
const gateway = compile('spoke-query/index.ts');
const reporting = compile('_shared/reporting-branch.ts');

function fixture({ overrides = {}, assigned = true, role = 'staff', linked = true, count = 42, configured = true } = {}) {
  const conn = { id: 'saved', organization_id: 'org', status: 'active', tables: [], supabase_url: pera.peraHomeUrl, ...overrides };
  const branch = { id: 'branch', is_active: true, slug: 'pera-home', spoke_connection_id: linked ? 'saved' : null };
  const calls = [];
  const hub = {
    from(name) {
      const rows = { spoke_connections: conn, branches: branch,
        trellis_user_branches: assigned ? { trellis_user_id: 'member', branch_id: 'branch' } : null };
      const row = rows[name];
      let match = !!row;
      return {
        select() { return this; },
        eq(field, value) { match &&= row[field] === value; return this; },
        single() { return { data: match ? row : null }; },
        maybeSingle() { return this.single(); },
      };
    },
    rpc(name, body) {
      calls.push([name, body.p_connection_id]);
      return { data: 'fixture' };
    },
  };
  const posthog = {
    ORG_ID: 'org', adminClient: () => hub,
    requireTrellisUser: async () => role ? { operatorId: 'member', role } : new Response('{}', { status: 403 }),
  };
  const auth = {};
  reporting(auth, () => posthog);
  function createClient(url) {
    if (url === 'fixture-hub') return hub;
    calls.push(['client', url]);
    return {
      from(table) {
        calls.push(['table', table]);
        return { select() { return this; }, limit() { return { count: 1, data: [{ id: 'example' }] }; } };
      },
    };
  }
  const mockEndpoint = async (url, options) => {
    calls.push(['endpoint', url, options.method, options.redirect]);
    return Response.json({ value: count });
  };
  let handler;
  const imports = {
    '../_shared/pera-home.mjs': {
      peraHomeUrl: pera.peraHomeUrl,
      checkPeraHomeSignups: (db, connection, secret) =>
        pera.checkPeraHomeSignups(db, connection, secret, mockEndpoint),
    },
    '../_shared/posthog.ts': posthog,
    '../_shared/reporting-branch.ts': auth,
    '../_shared/sweetwater-internal-guard.ts': { requireInternalUser: async () => null },
    'https://esm.sh/@supabase/supabase-js@2': { createClient },
  };
  gateway({}, name => imports[name] ?? {}, {
    env: { get(name) {
      if (name === 'SUPABASE_URL') return 'fixture-hub';
      if (configured && name === 'PERA_HOME_TRELLIS_COUNT_SECRET') return 'a'.repeat(64);
      return '';
    } },
    serve: fn => { handler = fn; },
  }, () => { throw new Error('Unexpected network request'); });
  const send = async (body = {}) => {
    const response = await handler(new Request('https://gateway.invalid', {
      method: 'POST', body: JSON.stringify({ op: 'test', connection_id: 'saved', ...body }),
    }));
    return { status: response.status, body: await response.json() };
  };
  return { calls, send };
}

test('assigned staff and administrators can probe or retry Pera without a database credential or count disclosure', async () => {
  for (const options of [
    { count: 0 }, { assigned: false, role: 'admin', overrides: { tables: '[]' } },
    { assigned: false, role: 'owner', overrides: { status: 'error' } },
  ]) {
    const { calls, send } = fixture(options);
    assert.deepEqual(await send(), { status: 200, body: { success: true } });
    assert.deepEqual(calls, [
      ['endpoint', pera.peraHomeUrl + '/functions/v1/trellis-signups', 'POST', 'error'],
    ]);
  }
  const failed = await fixture({ count: null }).send();
  assert.equal(failed.body.success, false);
});

test('invalid scope, missing configuration, disconnected spokes and any mappings fail before a request', async () => {
  for (const options of [
    { linked: false }, { assigned: false }, { role: null }, { overrides: { organization_id: 'other' } },
    { configured: false }, { overrides: { status: 'disconnected' } }, { overrides: { tables: [{ enabled: false }] } },
    { overrides: { tables: 'invalid' } }, { overrides: { supabase_url: pera.peraHomeUrl + '/other' } },
  ]) {
    const { calls, send } = fixture(options);
    const result = await send();
    assert.ok(result.status === 403 || result.body.success === false);
    assert.deepEqual(calls, []);
  }
});

test('caller-selected tables, other operations and direct setup cannot use the Pera origin', async () => {
  const { calls, send } = fixture();
  for (const body of [
    { table_name: 'profiles' }, { branch_id: 'branch' }, { role: 'owner' }, { supabase_url: 'https://other.invalid' },
    { op: 'fetch', table_type: 'customers' }, { op: 'snapshot' }, { op: 'collection_counts' },
    { op: 'newsletter_audience' }, { op: 'event_audience' }, { op: 'bible_passage' },
    { op: 'template_list' }, { op: 'template_save' }, { op: 'template_delete' },
    ...['test', 'discover', 'columns'].map(op => ({ op, connection_id: undefined,
      supabase_url: pera.peraHomeUrl.toUpperCase() + './', supabase_key: 'fixture', table_name: 'profiles' })),
  ]) {
    const result = await send(body);
    assert.ok(result.status >= 400, JSON.stringify(body));
    assert.deepEqual(calls, []);
  }
});

test('an ordinary spoke retains its existing saved table check', async () => {
  const { calls, send } = fixture({ overrides: { supabase_url: 'https://ordinary.invalid' } });
  const result = await send();
  assert.deepEqual(result.body, { success: true, rowCount: 1, columns: ['id'] });
  assert.deepEqual(calls.at(-1), ['table', 'profiles']);
});
