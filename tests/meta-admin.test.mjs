import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMetaRequest } from '../supabase/functions/social-oauth/meta-flow.mjs';
import { createMetaAdminClient } from '../services/metaAdminService.ts';

const appOrigin = 'https://trellis.example';
const endpoint = 'https://hub.invalid/functions/v1/social-oauth';
const actor = { actorId: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'owner' };
const target = { branchId: crypto.randomUUID(), platform: 'facebook' };
const confirmation = { appId: '12345', pageId: '56789', revision: 'a'.repeat(64) };
const display = { ...confirmation, pageName: 'Fixture Page', appLabel: 'Fixture app', canRotate: true };
const staged = { ...display, state: 'staged' };
const ready = { ...display, state: 'ready' };

function fixture(verified = actor, response = staged) {
  const calls = [];
  const post = (body, origin = appOrigin) => handleMetaRequest(new Request(endpoint, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), {
    appOrigin, authenticate: async () => verified,
    adminStep: async (action, data) => {
      calls.push([action, data]);
      if (response instanceof Error) throw response;
      return { ...(action === 'adminStatus' ? response : { success: true }), privateValue: 'omit-me' };
    },
    step: () => assert.fail('unexpected legacy operation'),
    verify: () => assert.fail('unexpected provider call'),
  });
  const client = createMetaAdminClient(async body => {
    const res = await post(body);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    return res.json();
  });
  return { calls, client, post };
}

test('the administrator client and handler pass only the server actor and destination confirmation', async () => {
  const { client, calls } = fixture();
  const status = await client.status(target.branchId);
  assert.deepEqual(status, staged);
  await client.rotate(target.branchId, status);
  await client.approve(target.branchId, ready);
  const base = { ...target, actorId: actor.actorId, sessionId: actor.sessionId };
  assert.deepEqual(calls, [
    ['adminStatus', base], ['adminRotate', { ...base, ...confirmation }], ['adminApprove', { ...base, ...confirmation }],
  ]);
});

test('authorization and request shape are checked before any administrative RPC', async () => {
  for (const verified of [null, { ...actor, role: 'operator' }, { ...actor, sessionId: null }]) {
    const { calls, post } = fixture(verified);
    for (const action of ['adminStatus', 'adminApprove', 'adminRotate']) {
      assert.equal((await post({ action, ...target })).status, 403);
    }
    assert.equal(calls.length, 0);
  }
  const { post, calls } = fixture();
  const body = { action: 'adminApprove', ...target, ...confirmation };
  assert.equal((await post(body, 'https://other.invalid')).status, 403);
  for (const patch of [{ actorId: actor.actorId }, { sessionId: actor.sessionId }, { platform: 'instagram' },
    { sourceId: crypto.randomUUID() }, { appSecret: 'fixture' }, { pageToken: 'fixture' }, { scopes: [] },
    { pageId: 123 }, { branchId: 'bad' }, { revision: 'bad' }, { appId: '' }, { action: 'adminStatus' }]) {
    assert.equal((await post({ ...body, ...patch })).status, 400);
  }
  assert.equal(calls.length, 0);
});

test('admin can approve but cannot apply the replacement, even with a crafted request', async () => {
  const { calls, client, post } = fixture({ ...actor, role: 'admin' }, ready);
  const status = await client.status(target.branchId);
  assert.equal(status.canRotate, false);
  await client.approve(target.branchId, status);
  assert.equal((await post({ action: 'adminRotate', ...target, ...confirmation })).status, 403);
  assert.equal(calls.length, 2);
});

test('a disabled action or unexpected response cannot be used for a mutation', async () => {
  const { client, calls } = fixture();
  for (const state of ['blocked', 'needs_rotation', 'approved']) {
    await assert.rejects(client.approve(target.branchId, { ...ready, state }));
    await assert.rejects(client.rotate(target.branchId, { ...staged, state }));
  }
  await assert.rejects(client.approve(target.branchId, staged));
  await assert.rejects(client.rotate(target.branchId, ready));
  await assert.rejects(client.rotate(target.branchId, { ...staged, canRotate: false }));
  await assert.rejects(client.approve(target.branchId, { ...ready, secret: 'fixture' }));
  await assert.rejects(createMetaAdminClient(async () => ({ success: true, ...ready, token: 'fixture' })).status(target.branchId));
  assert.equal(calls.length, 0);
});

test('database errors and malformed status do not escape in a browser response', async () => {
  for (const bad of [new Error('omit-me'), { ...ready, pageId: 0 }, { ...ready, state: 'invalid' },
    { ...ready, revision: 'omit-me' }, { ...ready, canRotate: 'true' }]) {
    const res = await fixture(actor, bad).post({ action: 'adminStatus', ...target });
    assert.equal(res.status, 400);
    assert.doesNotMatch(await res.text(), /omit-me/);
  }
});
