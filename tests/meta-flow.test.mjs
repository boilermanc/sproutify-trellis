import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMetaRequest, sessionIdFor } from '../supabase/functions/social-oauth/meta-flow.mjs';

const appOrigin = 'https://trellis.example';
const endpoint = 'https://hub.example/functions/v1/social-oauth';
const redirectUri = endpoint + '/callback';
const actor = { actorId: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'owner' };
const target = { branchId: crypto.randomUUID(), platform: 'facebook' };
const identity = { pageId: '101', instagramId: null };
const bindingId = crypto.randomUUID(), attemptId = crypto.randomUUID();
const state = 'meta.' + crypto.randomUUID();
const binding = { ...identity, id: bindingId, pageName: 'Frontage IQ', appLabel: 'Example', connected: false, expiresAt: null };
const scopes = ['pages_show_list', 'pages_read_engagement'];
const privateMarker = 'DO-NOT-REFLECT';
const expiresAt = new Date(Date.now() + 60_000).toISOString();

function fixture(overrides = {}) {
  const calls = [];
  const config = {
    appOrigin, redirectUri, authenticate: async () => actor,
    step: async (action, data) => {
      calls.push([action, data]);
      switch (action) {
        case 'options': return { bindings: [{ ...binding, hidden: privateMarker }] };
        case 'begin': return { state, attemptId, appId: '123', hidden: privateMarker };
        case 'claim': return { ...identity, pageName: binding.pageName };
        default: return { success: true, hidden: privateMarker };
      }
    },
    verify: async () => ({ ...identity, pageName: binding.pageName, pageToken: privateMarker, scopes, expiresAt }),
    ...overrides,
  };
  const post = (action, rest = {}, origin = appOrigin) => handleMetaRequest(new Request(endpoint, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ ...target, action, ...rest }),
  }), config);
  const callback = query => handleMetaRequest(new Request(redirectUri + '?' + query), config);
  return { post, callback, calls };
}

test('only the matching verified subject can supply a session identifier', () => {
  const claims = { sub: actor.actorId, session_id: actor.sessionId };
  const header = 'Bearer fixture.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.fixture';
  const req = new Request(endpoint, { headers: { authorization: header } });
  assert.equal(sessionIdFor(req, actor.actorId), actor.sessionId);
  assert.equal(sessionIdFor(req, crypto.randomUUID()), null);
  assert.equal(sessionIdFor(new Request(endpoint), actor.actorId), null);
});

test('browser cannot submit app provisioning, actor overrides or callback grants', async () => {
  const { post, calls } = fixture();
  for (const action of ['approve', 'revoke', 'sources', 'claim', 'commit', 'callback', 'fail']) {
    assert.equal((await post(action)).status, 400);
  }
  for (const data of [{ actorId: actor.actorId }, { platform: 'other' }, { branchId: 'wrong' },
    { pageToken: privateMarker }, { sessionId: actor.sessionId }]) assert.equal((await post('options', data)).status, 400);
  assert.equal((await post('options', {}, 'https://elsewhere.example')).status, 403);
  for (const auth of [null, { ...actor, role: 'operator' }, { ...actor, sessionId: null }]) {
    const denied = fixture({ authenticate: async () => auth });
    assert.equal((await denied.post('options')).status, 403);
    assert.equal(denied.calls.length, 0);
  }
  assert.equal(calls.length, 0);
});

test('only approved display fields reach setup and IG cannot start without its own verified ID', async () => {
  const { post, calls } = fixture();
  assert.deepEqual(await (await post('options')).json(), { success: true, bindings: [binding], scopes });
  const ig = await (await post('options', { platform: 'instagram' })).json();
  assert.deepEqual(ig.bindings, [binding]);
  assert.equal((await post('begin', { bindingId, ...identity, platform: 'instagram' })).status, 400);
  assert.equal(calls.length, 2);
  const login = await (await post('begin', { bindingId, ...identity })).json();
  const url = new URL(login.authorizationUrl);
  assert.equal(url.origin, 'https://www.facebook.com');
  assert.equal(url.searchParams.get('redirect_uri'), redirectUri);
  assert.equal(url.searchParams.get('scope'), scopes.join(','));
  assert.equal(url.searchParams.get('state'), state);
  assert.equal(login.attemptId, attemptId);
  assert.ok(!JSON.stringify(login).includes(privateMarker));
});

test('public callback can only deposit one unambiguous code or a denial, with static responses', async () => {
  const { callback, calls } = fixture();
  const query = 'state=' + state + '&code=' + privateMarker;
  for (const args of ['state=meta.bad&code=no', query + '&state=' + state, query + '&code=other', 'state=' + state]) {
    assert.equal((await callback(args)).status, 400);
  }
  assert.equal(calls.length, 0);
  const res = await callback(query + '&branchId=untrusted');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.ok(!(await res.text()).includes(privateMarker));
  assert.deepEqual(calls[0], ['callback', { state, code: privateMarker }]);
  const denial = await callback(query + '&error_description=' + privateMarker);
  assert.ok(!(await denial.text()).includes(privateMarker));
  assert.deepEqual(calls[1], ['callback', { state, code: null }]);
});

test('pending, cancellation, and successful finish use distinct protected transitions', async () => {
  let verified = false;
  const waiting = fixture({ step: async () => ({ pending: true }), verify: async () => { verified = true; } });
  assert.equal((await waiting.post('finish', { attemptId })).status, 409);
  assert.equal(verified, false);
  const { post, calls } = fixture();
  assert.deepEqual(await (await post('cancel', { attemptId })).json(), { success: true });
  assert.deepEqual(await (await post('finish', { attemptId })).json(), { success: true, ...identity });
  assert.deepEqual(calls.map(([action]) => action), ['cancel', 'claim', 'commit']);
  for (const [, data] of calls) {
    assert.equal(data.sessionId, actor.sessionId);
    assert.equal(data.branchId, target.branchId);
  }
});

test('provider failures, identity swaps, broader permissions and expired grants cannot commit', async () => {
  for (const patch of [null, { pageId: '102' }, { instagramId: '203' }, { pageName: 'Other' },
    { scopes: [...scopes, 'pages_manage_posts'] }, { expiresAt: '2000-01-01T00:00:00Z' }]) {
    const { post, calls } = fixture({ verify: async () => {
      if (!patch) throw new Error(privateMarker);
      return { ...identity, pageName: binding.pageName, scopes, pageToken: privateMarker, expiresAt, ...patch };
    } });
    const res = await post('finish', { attemptId });
    assert.equal(res.status, 400);
    assert.ok(!(await res.text()).includes(privateMarker));
    assert.deepEqual(calls.map(([action]) => action), ['claim', 'fail']);
  }
});

test('only the audited app and exact approved Facebook target can use direct business verification', async () => {
  const pinned = { appId: '2339658906483600', pageId: '1616428924879090', pageName: 'Frontage IQ', instagramId: null };
  const approved = { ...pinned, state: 'approved', appLabel: 'Rejoice', revision: 'a'.repeat(64) };
  for (const override of [{}, { state: 'ready' }, { revision: null }, { appId: '123' },
    { pageName: 'Pera' }, { pageId: '1508039525731255' }, { appLabel: 'Other' }]) {
    const transitions = [];
    let statusInput, providerInput;
    const { post } = fixture({
      step: async action => {
        transitions.push(action);
        return action === 'claim' ? { ...pinned, businessVerified: true } : { success: true };
      },
      adminStep: async (action, input) => {
        statusInput = [action, input];
        return { ...approved, ...override };
      },
      verify: async input => {
        providerInput = input;
        return { ...pinned, scopes, pageToken: privateMarker, expiresAt };
      },
    });
    assert.equal((await post('finish', { attemptId, businessVerified: true })).status, 400);
    assert.deepEqual(transitions, []);
    const response = await post('finish', { attemptId });
    assert.deepEqual(statusInput, ['adminStatus', { ...target, actorId: actor.actorId, sessionId: actor.sessionId }]);
    if (!Object.keys(override).length) {
      assert.equal(providerInput.businessVerified, true);
      assert.deepEqual(transitions, ['claim', 'commit']);
      assert.equal(response.status, 200);
    } else {
      assert.equal(providerInput, undefined);
      assert.deepEqual(transitions, ['claim', 'fail']);
      assert.deepEqual(await response.json(), { success: false, terminal: true, reason: 'identity_mismatch' });
    }
  }
});

test('only a confirmed failed transition returns a fixed, terminal reason', async () => {
  for (const [message, reason] of [
    ['META_PAGE_ACCESS_REQUIRED', 'management_missing'], ['META_PAGE_MISSING', 'page_missing'],
    ['META_SCOPE_MISMATCH', 'scope_mismatch'], ['META_TOKEN_MISMATCH', 'identity_mismatch'],
    ['META_EXPIRED', 'grant_invalid'], ['META_PROVIDER_REJECTED', 'provider_rejected'],
    ['META_INVALID_EXCHANGE', 'exchange_invalid'], ['META_USER_EXPIRY', 'user_expiry'],
    ['META_PAGE_EXPIRY', 'page_expiry'], ['META_READ_VERIFIED_NOT_SAVED', 'read_verified_not_saved'],
    [privateMarker, 'unavailable'], [null, 'save_failed'],
  ]) {
    const { post } = fixture({
      step: async action => {
        if (action === 'claim') return { ...identity, pageName: binding.pageName };
        if (action === 'commit') throw Error(privateMarker);
        return { success: action === 'fail' };
      },
      verify: async () => {
        if (message) throw Error(message);
        return { ...identity, pageName: binding.pageName, scopes, expiresAt, pageToken: privateMarker };
      },
    });
    const failure = await post('finish', { attemptId });
    assert.equal(failure.status, 400);
    assert.deepEqual(await failure.json(), { success: false, terminal: true, reason });
  }
  for (const failed of [null, { success: false }, 'throw']) {
    const { post } = fixture({ step: async action => {
      if (action === 'claim') return { ...identity, pageName: binding.pageName };
      if (failed === 'throw') throw Error(privateMarker);
      return failed;
    } });
    const ambiguous = await (await post('finish', { attemptId })).json();
    assert.equal(ambiguous.success, false);
    assert.equal(ambiguous.terminal, undefined);
    assert.doesNotMatch(JSON.stringify(ambiguous), /DO-NOT-REFLECT/);
  }
});
