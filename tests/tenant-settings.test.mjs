import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { format } from 'node:util';
import vm from 'node:vm';
import ts from 'typescript';
import * as contract from '../supabase/functions/_shared/ai-contract.mjs';

const { AI_CONFIGURED: saved, ORG_ID } = contract;
const file = 'supabase/functions/tenant-secrets/index.ts';
const compiled = ts.transpile(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
});
const revision = '2026-12-25T08:00:00.123456+00:00';
const ordinary = { active_llm: 'openai', manus_model: 'manus-1.6-max', resend_from_address: 'Team <team@example.invalid>' };
const protectedFields = [
  'gemini_api_key', 'openai_api_key', 'anthropic_api_key', 'xai_api_key', 'manus_api_key',
  'n8n_webhook_chat', 'n8n_webhook_workflow', 'slack_webhook', 'resend_token',
  'twilio_sid', 'twilio_token', 'woo_consumer_key', 'woo_consumer_secret',
];
const marker = 'synthetic-private-';
const initial = {
  organization_id: ORG_ID, updated_at: revision, ...ordinary,
  ...Object.fromEntries(protectedFields.map(key => [key, marker + key])),
  meta_app_id: marker + 'legacy-id', meta_app_secret: marker + 'legacy-secret',
};
const save = (patch = {}) => ({ op: 'save', expectedRevision: revision, changes: {}, replacements: {}, ...patch });

// Launch the real handler with an isolated SDK. The in-memory row models
// conditional UPDATE / INSERT uniqueness at query completion, including races.
function fixture({ row = { ...initial }, role = 'admin', status = 'active', env = {}, failure } = {}) {
  let handler;
  const queries = [], logs = [];
  const error = { message: marker + 'diagnostic' };
  const db = {
    from(table) {
      const q = { table, method: 'read', filters: {} };
      queries.push(q);
      return {
        eq(key, value) { q.filters[key] = value; return this; },
        select(fields) { q.fields = fields.split(',').map(key => key.trim()); return this; },
        update(payload) { q.method = 'update'; q.payload = { ...payload }; return this; },
        insert(payload) { q.method = 'insert'; q.payload = { ...payload }; return this; },
        async maybeSingle() {
          if (table === 'trellis_users') {
            if (failure === 'membership') return { error };
            const active = q.filters.auth_user_id === 'member' && q.filters.status === status;
            return { data: active ? { role, status } : null };
          }
          assert.equal(table, 'tenant_secrets');
          if (failure === 'throw') throw new Error(error.message);
          if (failure === q.method) return { error };
          if (q.method === 'insert') {
            if (row) return { error: { ...error, code: '23505' } };
            row = q.payload;
          } else {
            if (!row || !Object.entries(q.filters).every(([key, value]) => row[key] === value)) return { data: null };
            if (q.method === 'update') row = { ...row, ...q.payload };
          }
          // PostgREST can return a different textual representation than
          // the value submitted for a timestamptz column.
          if (q.method !== 'read') row = { ...row, updated_at: row.updated_at.replace(/Z$/, '+00:00') };
          return { data: Object.fromEntries(q.fields.map(key => [key, row[key]])) };
        },
      };
    },
  };
  const sdk = {
    createClient(_url, key, config) {
      if (key === marker + 'service') return db;
      const authorized = config.global.headers.Authorization === 'Bearer fixture';
      return { auth: { async getUser() {
        return authorized ? { data: { user: { id: 'member' } } } : { data: {}, error };
      } } };
    },
  };
  const log = (...args) => logs.push(format(...args));
  // A new revision must be distinct even on the same millisecond tick.
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [Clock.now()])); }
    static now() { return Date.parse(revision); }
  }
  vm.runInNewContext(compiled, {
    exports: {}, Request, Response, URL, Date: Clock,
    console: { log, info: log, error: log, warn: log, debug: log },
    Deno: {
      serve(fn) { handler = fn; },
      env: { get: key => key === 'SUPABASE_SERVICE_ROLE_KEY' ? marker + 'service' : env[key] },
    },
    require(name) {
      if (name === '../_shared/ai-contract.mjs') return contract;
      if (name === 'https://esm.sh/@supabase/supabase-js@2') return sdk;
      throw new Error('Unexpected dependency ' + name);
    },
  }, { filename: file });
  async function call(body = { op: 'get' }, { auth = 'Bearer fixture', method = 'POST' } = {}) {
    const response = await handler(new Request('https://example.invalid/tenant-secrets', {
      method, headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: method === 'POST' ? typeof body === 'string' ? body : JSON.stringify(body) : undefined,
    }));
    const text = await response.text();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok(!text.includes(marker), 'Private field or diagnostic returned to the caller');
    assert.ok(!JSON.stringify(logs).includes(marker), 'Private field or diagnostic logged');
    return { status: response.status, body: JSON.parse(text) };
  }
  return {
    call, stored: () => row, tenant: () => queries.filter(q => q.table === 'tenant_secrets'),
    writes: () => queries.filter(q => q.method !== 'read'),
  };
}

test('tenant access requires a verified member before any settings lookup', async () => {
  for (const [options, request, expected] of [
    [{}, { method: 'GET' }, 405], [{}, { auth: '' }, 401], [{}, { auth: 'Bearer wrong' }, 401],
    [{ status: 'suspended' }, {}, 403], [{ failure: 'membership' }, {}, 403],
  ]) {
    const f = fixture(options);
    assert.equal((await f.call(undefined, request)).status, expected);
    assert.equal(f.tenant().length, 0);
  }
});

test('owners and admins receive an exact revision, ordinary fields and presence markers only', async () => {
  for (const role of ['admin', 'owner']) {
    const f = fixture({ role });
    const result = await f.call();
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { secrets: {
      ...ordinary, revision, n8n_webhooks: { chat: saved, workflow: saved },
      ...Object.fromEntries(protectedFields.filter(key => !key.startsWith('n8n_')).map(key => [key, saved])),
    } });
    const [query] = f.tenant();
    assert.deepEqual(query.filters, { organization_id: ORG_ID });
    assert.ok(query.fields.every(key => !key.startsWith('meta_') && key !== '*'));
  }
  const empty = fixture({ row: null, env: { XAI_API_KEY: marker + 'xai', MANUS_API_KEY: marker + 'manus' } });
  const { secrets } = (await empty.call()).body;
  assert.equal(secrets.revision, null);
  assert.equal(secrets.xai_api_key, saved);
  assert.equal(secrets.manus_api_key, '');
  assert.deepEqual(secrets.n8n_webhooks, { chat: '', workflow: '' });
  assert.deepEqual(await empty.call(save({ expectedRevision: null, replacements: { resend_token: saved } })),
    { status: 200, body: { success: true, revision: null } });
  assert.equal(empty.writes().length, 0);
});

test('invalid stored settings never turn a credential into a display value', async () => {
  const row = { ...initial, active_llm: marker, manus_model: marker, resend_from_address: marker };
  const { secrets } = (await fixture({ row }).call()).body;
  assert.equal(secrets.active_llm, 'gemini');
  assert.equal(secrets.manus_model, 'manus-1.6');
  assert.equal(secrets.resend_from_address, '');
  const viewer = await fixture({ row, role: 'viewer' }).call();
  assert.equal(viewer.body.secrets.active_llm, 'gemini');
});

test('other active staff only see AI readiness and cannot write', async () => {
  for (const role of ['operator', 'analyst', 'viewer']) {
    const f = fixture({ role, row: { ...initial, gemini_api_key: null, anthropic_api_key: '' },
      env: { GEMINI_API_KEY: marker + 'gemini' } });
    const { body } = await f.call();
    assert.deepEqual(body, { secrets: {
      active_llm: 'openai', gemini_api_key: saved, openai_api_key: saved, anthropic_api_key: '',
    } });
    assert.deepEqual(f.tenant()[0].fields.sort(), ['active_llm', ...contract.AI_FIELDS].sort());
    assert.equal((await f.call(save({ changes: { active_llm: 'gemini' } }))).status, 403);
    assert.equal(f.writes().length, 0);
  }
});

test('only explicit edits persist, with exact microsecond matching and no blank or marker replacements', async () => {
  const f = fixture();
  for (const value of ['', '   ', saved]) {
    const replacements = Object.fromEntries(protectedFields.map(key => [key, value]));
    assert.deepEqual(await f.call(save({ replacements })), { status: 200, body: { success: true, revision } });
  }
  assert.equal(f.writes().length, 0);
  const changes = { manus_model: 'manus-1.6-lite', resend_from_address: 'Next <next@example.invalid>' };
  const edits = { openai_api_key: marker + 'new', n8n_webhook_chat: 'https://hooks.invalid/' + marker + 'chat' };
  const result = await f.call(save({ changes, replacements: { ...edits, twilio_token: '', slack_webhook: saved } }));
  const updated_at = f.stored().updated_at;
  assert.deepEqual(result, { status: 200, body: { success: true, revision: updated_at } });
  const [query] = f.writes();
  assert.deepEqual(query.filters, { organization_id: ORG_ID, updated_at: revision });
  assert.ok(Date.parse(updated_at) > Date.parse(revision));
  assert.deepEqual(query.fields, ['updated_at']);
  const { updated_at: submitted, ...patch } = query.payload;
  assert.equal(Date.parse(submitted), Date.parse(updated_at));
  assert.deepEqual(patch, { ...changes, ...edits });
  assert.deepEqual(f.stored(), { ...initial, ...changes, ...edits, updated_at });
  assert.equal((await f.call()).body.secrets.revision, updated_at);
});

test('old forms and invalid requests cannot replace settings or inject tenant and Meta fields', async () => {
  const f = fixture();
  for (const body of [
    '{', null, { op: 'save', secrets: initial }, save({ secrets: initial }), save({ expectedRevision: undefined }),
    save({ expectedRevision: 'not a date' }), save({ expectedRevision: revision.slice(0, 26) }),
    save({ expectedRevision: '2026-02-29T00:00:00Z' }), save({ expectedRevision: '2026-12-12T00:00:00.1234567Z' }),
    { op: 'get', organization_id: 'other' }, save({ changes: undefined }), save({ replacements: undefined }),
    save({ changes: null }), save({ replacements: [] }), save({ changes: { resend_token: marker } }),
    save({ changes: { active_llm: 'other' } }), save({ changes: { manus_model: 'unknown' } }),
    save({ changes: { resend_from_address: 'a@example.invalid\nBcc: b@example.invalid' } }),
    ...[{ organization_id: 'other' }, { meta_app_secret: marker }, { updated_at: revision },
      { n8n_webhooks: { chat: marker } }, { slack_webhook: 'http://example.invalid' },
      { n8n_webhook_chat: 'https://user@example.invalid' }, { manus_api_key: 42 },
      { resend_token: 'x'.repeat(4097) }, { gemini_api_key: 'contains spaces' },
    ].map(replacements => save({ changes: { active_llm: 'gemini' }, replacements })),
  ]) assert.equal((await f.call(body)).status, 400);
  assert.equal(f.writes().length, 0);
});

test('two stale tabs cannot overwrite each other on first insert or on update', async () => {
  for (const row of [null, { ...initial }]) {
    const f = fixture({ row });
    const expectedRevision = (await f.call()).body.secrets.revision;
    const writes = ['first', 'second'].map(name => save({ expectedRevision, replacements: { resend_token: marker + name } }));
    const responses = await Promise.all(writes.map(body => f.call(body)));
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    const winner = responses.findIndex(r => r.status === 200);
    assert.equal(f.stored().organization_id, ORG_ID);
    assert.equal(responses[winner].body.revision, f.stored().updated_at);
    assert.ok(f.stored().resend_token === writes[winner].replacements.resend_token);
    assert.equal((await f.call(writes[1 - winner])).status, 409);
    const fresh = (await f.call()).body.secrets.revision;
    assert.equal((await f.call(save({ expectedRevision: fresh, changes: { active_llm: 'anthropic' } }))).status, 200);
    assert.ok(Date.parse(f.stored().updated_at) > Date.parse(fresh));
    assert.ok(f.stored().resend_token === writes[winner].replacements.resend_token);
  }
});

test('read and write failures remain visible without exposing values or SDK diagnostics', async () => {
  for (const failure of ['read', 'update', 'insert', 'throw']) {
    const first = failure === 'insert';
    const f = fixture({ failure, row: first ? null : { ...initial } });
    const request = save({ expectedRevision: first ? null : revision, replacements: { xai_api_key: marker + 'new' } });
    const result = await f.call(failure === 'read' ? { op: 'get' } : request);
    assert.equal(result.status, 500);
    assert.ok(result.body.error && !result.body.success);
    assert.deepEqual(f.stored(), first ? null : initial);
  }
  const corrupt = fixture({ row: { ...initial, updated_at: 'bad' } });
  assert.equal((await corrupt.call()).status, 500);
});

// Only the transport is stubbed between the actual UI service and the handler.
function connectClient(server) {
  const requests = [];
  const supabase = { functions: { async invoke(name, { body }) {
    assert.equal(name, 'tenant-secrets');
    requests.push(JSON.parse(JSON.stringify(body)));
    const result = await server.call(body);
    if (result.status !== 200) return { error: { context: { status: result.status } } };
    return { data: result.body };
  } } };
  const path = 'services/secretsService.ts';
  const client = {};
  vm.runInNewContext(ts.transpile(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }), {
    exports: client, require(name) {
      if (name === '../lib/supabase') return { supabase };
      if (name === './aiBackend') return contract;
      throw new Error('Unexpected import ' + name);
    },
  }, { filename: path });
  return { client, requests };
}

test('browser reads, edits one field, reloads and rejects a stale tab without replaying any other key', async () => {
  const server = fixture();
  const { client, requests } = connectClient(server);
  const before = await client.fetchSecrets();
  assert.equal(before.revision, revision);
  assert.ok(!JSON.stringify(before).includes(marker));
  const change = { resend_token: marker + 'replacement' };
  const result = await client.saveSecrets(ORG_ID, {
    expectedRevision: before.revision, changes: {},
    replacements: { ...change, twilio_token: '   ', n8n_webhook_chat: saved, openai_api_key: '' },
  });
  assert.deepEqual(requests[1], save({ replacements: change }));
  const after = await client.fetchSecrets();
  assert.equal(after.revision, result.revision);
  assert.notEqual(after.revision, before.revision);
  assert.equal(after.resend_token, saved);
  assert.ok(!JSON.stringify(after).includes(marker));
  const otherTab = { expectedRevision: before.revision, changes: {}, replacements: { resend_token: marker + 'older' } };
  assert.equal(await client.saveSecrets(ORG_ID, otherTab), 'conflict');
  assert.deepEqual(server.stored(), { ...initial, ...change, updated_at: after.revision });
});

test('a failed load and a read-only role leave the client unable to save defaults', async () => {
  for (const options of [{ failure: 'read' }, { role: 'operator' }]) {
    const server = fixture(options);
    const { client, requests } = connectClient(server);
    const current = await client.fetchSecrets();
    assert.equal(current.revision, undefined);
    assert.equal(await client.saveSecrets(ORG_ID, {
      expectedRevision: current.revision, changes: { active_llm: 'gemini' }, replacements: {},
    }), false);
    assert.deepEqual(requests, [{ op: 'get' }]);
    assert.deepEqual(server.stored(), initial);
  }
});

test('a failed refresh locks edits without losing drafts until a different revision is confirmed', () => {
  const { client: { settingsSnapshot, DEFAULT_SECRETS } } = connectClient(fixture());
  const first = settingsSnapshot(undefined, { revision });
  const acknowledged = '2026-12-26T12:00:01.000Z';
  const failed = settingsSnapshot(first, DEFAULT_SECRETS, acknowledged);
  const retry = settingsSnapshot(failed, DEFAULT_SECRETS);
  assert.equal(retry.keys.revision, undefined);
  assert.equal(retry.confirmedRevision, acknowledged);
  assert.equal(retry.epoch, first.epoch);
  const restored = settingsSnapshot(retry, { revision: acknowledged });
  assert.equal(restored.epoch, first.epoch);
  assert.equal(restored.keys.revision, acknowledged);
  const updated = settingsSnapshot(retry, { revision: '2026-12-26T12:00:02.000Z' });
  assert.equal(updated.epoch, first.epoch + 1);
  const empty = settingsSnapshot(updated, { revision: null });
  assert.equal(empty.epoch, updated.epoch + 1);
  assert.equal(settingsSnapshot(empty, { revision }).epoch, empty.epoch + 1);
});
