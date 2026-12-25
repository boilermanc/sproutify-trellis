import test from 'node:test';
import assert from 'node:assert/strict';
import { createMetaRehearsal } from '../scripts/autopilot/meta.ts';
import { accounts } from '../services/autopilot/accounts.ts';

const actor = { id: 'fixture-admin', active: true, role: 'admin', branches: ['frontageiq'] };
const start = { type: 'begin', brand: 'frontageiq', channel: 'facebook', app: 'Fixture app A' };
function consent(meta, command = start, user = undefined) {
  const { state, pageId, channel, igId } = meta.decide(command, user).pending;
  return { type: 'consent', state, pageId, accountId: channel === 'facebook' ? pageId : igId, approved: true };
}

test('app reuse grants only the selected account and never affects Autopilot routes', () => {
  const m = createMetaRehearsal();
  const before = structuredClone(accounts);
  const fb = consent(m);
  assert.deepEqual(m.view().grants, []);
  assert.equal(m.view().pending, undefined);
  const first = m.decide(fb);
  const [{ expiresAt, ...saved }] = first.grants;
  assert.ok(Date.parse(expiresAt) > Date.now());
  assert.deepEqual(saved, { brand: 'frontageiq', channel: 'facebook', accountId: fb.accountId });
  assert.deepEqual(first.scopes.facebook, ['pages_show_list', 'pages_read_engagement']);
  assert.deepEqual(first.scopes.instagram, [...first.scopes.facebook, 'instagram_basic']);
  assert.equal(JSON.stringify(first).includes(fb.state), false);
  const ig = consent(m, { ...start, channel: 'instagram' });
  assert.notEqual(ig.accountId, fb.accountId);
  m.decide(ig);
  const other = consent(m, { ...start, brand: 'sweetwater-technology' });
  assert.notEqual(other.pageId, fb.pageId);
  assert.equal(m.decide(other).grants.length, 3);
  const scoped = m.view(actor);
  assert.equal(scoped.grants.length, 2);
  assert.equal(scoped.targets.length, 1);
  assert.ok(scoped.audit.every(text => !text.includes('Sweetwater')));
  assert.deepEqual(accounts, before);
});

test('branch, platform, role and server app pins cannot be widened from the request', () => {
  const m = createMetaRehearsal();
  for (const patch of [{ role: 'operator' }, { active: false }, { branches: [] }]) {
    assert.throws(() => m.decide(start, { ...actor, ...patch }));
  }
  for (const patch of [
    { role: 'owner' }, { brand: 'pera' }, { brand: 'pera-home' }, { channel: 'youtube' },
    { brand: '247-morning-brief' }, { app: 'Fixture app B' }, { scopes: [] }, { ownsPage: true },
  ]) assert.throws(() => m.decide({ ...start, ...patch }));
  const brief = { ...start, brand: '247-morning-brief', app: 'Fixture app B' };
  assert.throws(() => m.decide({ ...brief, channel: 'instagram' }), /Link an eligible/);
  assert.equal(m.decide(consent(m, brief)).grants[0].brand, brief.brand);
  assert.ok(m.view().audit.some(line => line.includes('operator') && line.includes('Blocked')));
});

test('a single-use review expires, binds the actor, and rechecks branch access and explicit consent', () => {
  let t = 0;
  const m = createMetaRehearsal({ now: () => t });
  const expired = consent(m);
  t += 300000;
  assert.throws(() => m.decide(expired), /expired/);
  for (const patch of [{ id: 'different' }, { branches: [] }, { role: 'operator' }]) {
    assert.throws(() => m.decide(consent(m, start, actor), { ...actor, ...patch }));
  }
  const denied = consent(m);
  m.decide({ ...denied, approved: false });
  assert.throws(() => m.decide(denied), /used/);
  assert.deepEqual(m.view().grants, []);
  const accepted = consent(m);
  m.decide(accepted);
  assert.throws(() => m.decide(accepted), /used/);
  t += 3600000;
  assert.deepEqual(m.view().grants, []);
});

test('wrong or missing provider proof and cross-Page substitution never produce a grant', () => {
  const m = createMetaRehearsal();
  const ig = { ...start, channel: 'instagram' };
  const other = consent(m, { ...ig, brand: 'sweetwater-technology' });
  for (const patch of [{ pageId: other.pageId }, { accountId: other.accountId }]) {
    const challenge = consent(m, ig);
    assert.throws(() => m.decide({ ...challenge, ...patch }), /does not match/);
    assert.throws(() => m.decide(challenge), /used/);
  }
  for (const patch of [
    null, { ownsPage: false }, { expiresAt: 0 }, { eligible: false }, { appId: '900002' },
    { linkedIgId: null }, { accountId: other.accountId }, { pageId: other.pageId }, { scopes: [] },
    { scopes: [...m.view().scopes.instagram, 'pages_manage_posts'] },
  ]) {
    const rehearsal = createMetaRehearsal({ exchange: (target, channel, at) => patch && ({
      appId: '900001', pageId: target.pageId, accountId: target.igId, linkedIgId: target.igId,
      ownsPage: true, expiresAt: at + 10000, eligible: true, scopes: m.view().scopes[channel], ...patch,
    }) });
    assert.throws(() => rehearsal.decide(consent(rehearsal, ig)), /failed verification/);
    assert.deepEqual(rehearsal.view().grants, []);
  }
});

test('provider error details never reach the decision response or audit', () => {
  const m = createMetaRehearsal({ exchange() { throw new Error('untrusted provider diagnostic'); } });
  assert.throws(() => m.decide(consent(m)), { message: 'Fixture login could not be verified. Start again.' });
  assert.doesNotMatch(JSON.stringify(m.view()), /untrusted provider diagnostic/);
  assert.deepEqual(m.view().grants, []);
});
