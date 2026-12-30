import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMetaRequest } from '../supabase/functions/social-oauth/meta-flow.mjs';
import { createMetaAdminClient, validateAdminStatusForBranch } from '../services/metaAdminService.ts';

const appOrigin = 'https://trellis.example';
const endpoint = 'https://hub.invalid/functions/v1/social-oauth';
const actor = { actorId: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'owner' };
const target = { branchId: crypto.randomUUID(), platform: 'facebook' };
const confirmation = { appId: '1489421586671603', pageId: '1508039525731255', revision: 'a'.repeat(64) };
const display = { ...confirmation, pageName: 'Pera', appLabel: 'Trellis Pera', canRotate: false };
const ready = { ...display, state: 'ready' };
const destinations = [
  { slug: 'frontageiq', pageName: 'Frontage IQ', pageId: '1616428924879090', appLabel: 'Trellis', appId: '1914313466690825' },
  { slug: '247-morning-brief', pageName: '24/7 Morning Brief', pageId: '1518246971375845', appLabel: 'Trellis Morning Brief', appId: '3724311734401210' },
  { slug: 'sweetwater-technology', pageName: 'Sweetwater Technology', pageId: '1451431684722407', appLabel: 'Trellis Sweetwater Technology', appId: '1172297758736016' },
  { slug: 'pera', pageName: display.pageName, pageId: display.pageId, appLabel: display.appLabel, appId: display.appId },
];

function fixture(verified = actor, response = ready) {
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
  assert.deepEqual(status, ready);
  assert.equal('rotate' in client, false);
  await client.approve(target.branchId, status);
  const base = { ...target, actorId: actor.actorId, sessionId: actor.sessionId };
  assert.deepEqual(calls, [
    ['adminStatus', base], ['adminApprove', { ...base, ...confirmation }],
  ]);
});

test('the exact Trellis app and selected brand must agree for every administrator status', async () => {
  for (const { slug, ...destination } of destinations) {
    for (const state of ['missing_secret', 'ready', 'approved', 'blocked']) {
      const expected = { ...display, ...destination, state };
      const { client } = fixture(actor, expected);
      const status = await client.status(target.branchId);
      assert.deepEqual(validateAdminStatusForBranch(status, slug), expected);
      for (const other of ['rejoice', 'pera-home', 'sweetwater-urban-farms', ...destinations.map(row => row.slug)]) {
        if (other === slug) continue;
        assert.throws(() => validateAdminStatusForBranch(status, other));
      }
    }
  }
});

test('each Page requires its own app for status and approval, even if another app was approved', async () => {
  for (const { slug, ...destination } of destinations) {
    const branchId = crypto.randomUUID();
    const { client, calls, post } = fixture(actor, { ...ready, ...destination });
    const status = validateAdminStatusForBranch(await client.status(branchId), slug);
    await client.approve(branchId, status);
    const approval = { ...target, branchId, pageId: destination.pageId, appId: destination.appId, revision: status.revision };
    assert.deepEqual(calls[1], ['adminApprove', { ...approval, actorId: actor.actorId, sessionId: actor.sessionId }]);
    for (const other of destinations) {
      if (other.slug === slug) continue;
      assert.equal((await post({ ...approval, appId: other.appId, action: 'adminApprove' })).status, 400);
      for (const patch of [
        { appId: other.appId }, { appLabel: other.appLabel }, { pageId: other.pageId },
        { appId: other.appId, appLabel: other.appLabel },
      ]) {
        await assert.rejects(client.approve(branchId, { ...status, ...patch }));
        for (const state of ['missing_secret', 'ready', 'approved', 'blocked']) {
          const bad = { ...status, ...patch, state };
          assert.throws(() => validateAdminStatusForBranch(bad, slug));
          await assert.rejects(createMetaAdminClient(async () => ({ success: true, ...bad })).status(branchId));
          assert.equal((await fixture(actor, bad).post({ action: 'adminStatus', ...target, branchId })).status, 400);
        }
      }
    }
    assert.equal(calls.length, 2);
  }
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
    { pageId: 123 }, { branchId: 'bad' }, { revision: 'bad' }, { appId: '' }, { action: 'adminStatus' },
    { pageId: '887035347819963' }, { appId: '2339658906483600' }, { pageId: '1234' }, { action: 'adminRotate' }]) {
    assert.equal((await post({ ...body, ...patch })).status, 400);
  }
  assert.equal(calls.length, 0);
});

test('admin can approve only the targeted Page and there is no rotation action', async () => {
  const { calls, client, post } = fixture({ ...actor, role: 'admin' }, ready);
  const status = await client.status(target.branchId);
  assert.equal(status.canRotate, false);
  await client.approve(target.branchId, status);
  assert.equal((await post({ action: 'adminRotate', ...target, ...confirmation })).status, 400);
  assert.equal(calls.length, 2);
});

test('a disabled action or unexpected response cannot be used for a mutation', async () => {
  const { client, calls } = fixture();
  for (const state of ['blocked', 'missing_secret', 'staged', 'needs_rotation', 'approved']) {
    await assert.rejects(client.approve(target.branchId, { ...ready, state }));
  }
  for (const patch of [
    { appId: '2339658906483600' }, { appLabel: 'Rejoice' }, { pageName: 'Pera Home' }, { pageId: '1616428924879090' },
    { appLabel: display.appLabel + ' ' },
    { pageId: '887035347819963', pageName: 'Rejoice, the app' }, { canRotate: true }, { secret: 'fixture' }, { token: 'fixture' },
  ]) {
    await assert.rejects(client.approve(target.branchId, { ...ready, ...patch }));
    await assert.rejects(createMetaAdminClient(async () => ({ success: true, ...ready, ...patch })).status(target.branchId));
  }
  assert.equal(calls.length, 0);
});

test('database errors and malformed status do not escape in a browser response', async () => {
  for (const bad of [new Error('omit-me'), { ...ready, pageId: 0 }, { ...ready, state: 'invalid' },
    { ...ready, revision: 'omit-me' }, { ...ready, canRotate: 'true' }, { ...ready, canRotate: true },
    { ...ready, appLabel: 'Rejoice' }, { ...ready, appId: '2339658906483600' }, { ...ready, pageName: 'Pera Home' }]) {
    const res = await fixture(actor, bad).post({ action: 'adminStatus', ...target });
    assert.equal(res.status, 400);
    assert.doesNotMatch(await res.text(), /omit-me/);
  }
});
