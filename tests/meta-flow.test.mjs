import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMetaRequest, sessionIdFor } from '../supabase/functions/social-oauth/meta-flow.mjs';
import { MetaReadVerifiedError } from '../supabase/functions/social-oauth/meta-provider.mjs';

const appOrigin = 'https://trellis.example';
const endpoint = 'https://hub.example/functions/v1/social-oauth';
const redirectUri = endpoint + '/callback';
const actor = { actorId: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'owner' };
const target = { branchId: crypto.randomUUID(), platform: 'facebook' };
const identity = { pageId: '1616428924879090', instagramId: null };
const trellisApp = '1914313466690825';
const trellis = { ...identity, pageName: 'Frontage IQ', appId: trellisApp };
const approved = { ...trellis, state: 'approved', appLabel: 'Trellis', revision: 'a'.repeat(64), canRotate: false };
const dedicated = [
  { pageId: '1518246971375845', pageName: '24/7 Morning Brief', appId: '3724311734401210', appLabel: 'Trellis Morning Brief' },
  { pageId: '1451431684722407', pageName: 'Sweetwater Technology', appId: '1172297758736016', appLabel: 'Trellis Sweetwater Technology' },
  { pageId: '1508039525731255', pageName: 'Pera', appId: '1489421586671603', appLabel: 'Trellis Pera' },
  { pageId: '887035347819963', pageName: 'Rejoice, the app', appId: '981570941560809', appLabel: 'Trellis Rejoice' },
];
const rejoice = { appId: '2339658906483600', pageId: '887035347819963', pageName: 'Rejoice, the app', instagramId: null };
const routes = [trellis, ...dedicated];
const bindingId = crypto.randomUUID(), attemptId = crypto.randomUUID();
const state = 'meta.' + crypto.randomUUID();
const binding = { ...identity, id: bindingId, pageName: 'Frontage IQ', appLabel: 'Trellis', connected: false, expiresAt: null };
const scopes = ['pages_show_list', 'pages_read_engagement'];
const publishScopes = [...scopes, 'pages_manage_posts'];
const privateMarker = 'DO-NOT-REFLECT';
const expiresAt = new Date(Date.now() + 60_000).toISOString();

function fixture(overrides = {}) {
  const calls = [];
  const config = {
    appOrigin, redirectUri, authenticate: async () => actor,
    adminStep: async action => action === 'adminStatus' ? approved : { success: true },
    step: async (action, data) => {
      calls.push([action, data]);
      switch (action) {
        case 'options': return { bindings: data.platform === 'instagram' ? [] : [{ ...binding, ...trellis, hidden: privateMarker }] };
        case 'begin': return { ...trellis, state, attemptId, hidden: privateMarker };
        case 'claim': return trellis;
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

test('only approved display fields reach setup and IG cannot start or finish a login', async () => {
  const { post, calls } = fixture();
  assert.deepEqual(await (await post('options')).json(), { success: true, bindings: [binding], scopes });
  const ig = await (await post('options', { platform: 'instagram' })).json();
  assert.deepEqual(ig.bindings, []);
  assert.equal((await post('begin', { bindingId, ...identity, platform: 'instagram' })).status, 400);
  assert.equal((await post('begin', { bindingId, ...identity, instagramId: '301', platform: 'instagram' })).status, 400);
  assert.equal((await post('finish', { attemptId, platform: 'instagram' })).status, 400);
  assert.equal(calls.length, 2);
  const login = await (await post('begin', { bindingId, ...identity })).json();
  const url = new URL(login.authorizationUrl);
  assert.equal(url.origin, 'https://www.facebook.com');
  assert.equal(url.searchParams.get('client_id'), trellisApp);
  assert.equal(url.searchParams.get('redirect_uri'), redirectUri);
  assert.equal(url.searchParams.get('scope'), scopes.join(','));
  assert.equal(url.searchParams.get('state'), state);
  assert.equal(login.attemptId, attemptId);
  assert.ok(!JSON.stringify(login).includes(privateMarker));
});

test('old Rejoice options, login and claims cannot bypass the dedicated Trellis Rejoice approval', async () => {
  const calls = [];
  const { post } = fixture({
    step: async action => {
      calls.push(action);
      if (action === 'options') return { bindings: [{ ...binding, ...rejoice, appLabel: 'Rejoice' }] };
      if (action === 'begin') return { state, attemptId, ...rejoice };
      if (action === 'claim') return { ...rejoice, businessVerified: true };
      return { success: true };
    },
    adminStep: async () => calls.push('admin'),
    verify: async () => calls.push('verify'),
  });
  const own = { pageId: rejoice.pageId, instagramId: null };
  assert.equal((await post('options')).status, 400);
  assert.equal((await post('begin', { bindingId, ...own })).status, 400);
  assert.equal((await post('publishBegin', { bindingId, ...own, confirmed: true })).status, 400);
  assert.deepEqual(await (await post('finish', { attemptId })).json(),
    { success: false, terminal: true, reason: 'identity_mismatch' });
  assert.deepEqual(calls, ['options', 'begin', 'begin', 'claim', 'fail']);
});

for (const route of dedicated) {
  test(route.pageName + ' uses its own approval, app and read-only login through commit', () => checkLogin(route));
  test(route.pageName + ' refuses stale labels and another Page’s approval', () => checkApproval(route));
}

async function checkLogin(route) {
  const { appLabel, ...page } = route;
  const selected = { ...page, instagramId: null };
  const calls = [];
  let stateOfApproval = 'ready';
  const { post } = fixture({
    adminStep: async (action, data) => {
      calls.push(action);
      if (action === 'adminStatus') return { ...approved, ...route, state: stateOfApproval };
      assert.equal(data.appId, route.appId);
      assert.equal(data.pageId, route.pageId);
      stateOfApproval = 'approved';
      return { success: true };
    },
    step: async action => {
      calls.push(action);
      if (action === 'options') return { bindings: [{ ...binding, ...route }] };
      if (action === 'begin') return { ...page, state, attemptId };
      if (action === 'claim') return selected;
      return { success: true };
    },
    verify: async data => {
      assert.equal(data.businessVerified, true);
      assert.equal(data.appId, route.appId);
      assert.deepEqual(data.scopes, scopes);
      return { ...selected, pageToken: privateMarker, scopes, expiresAt };
    },
  });
  const own = { pageId: route.pageId, instagramId: null };
  const status = await (await post('adminStatus')).json();
  assert.equal(status.appLabel, appLabel);
  assert.equal(status.appId, route.appId);
  assert.equal((await post('adminApprove', { pageId: status.pageId, appId: status.appId, revision: status.revision })).status, 200);
  assert.equal((await (await post('options')).json()).bindings[0].appLabel, appLabel);
  const login = await (await post('begin', { bindingId, ...own })).json();
  const url = new URL(login.authorizationUrl);
  assert.equal(url.searchParams.get('client_id'), route.appId);
  assert.equal(url.searchParams.get('scope'), scopes.join(','));
  assert.deepEqual(await (await post('finish', { attemptId })).json(), { success: true, ...own });
  assert.deepEqual(calls, ['adminStatus', 'adminApprove', 'options', 'begin', 'claim', 'adminStatus', 'commit']);
}

async function checkApproval(route) {
  const approval = { ...approved, ...route };
  for (const wrong of [
    { ...approval, appLabel: 'Trellis' }, { ...approval, appLabel: undefined }, { ...approval, state: 'ready' },
    ...routes.filter(other => other !== route).flatMap(other => [
      { ...approved, ...other }, { ...approval, appId: other.appId },
    ]),
  ]) {
    const actions = [];
    const { post } = fixture({
      adminStep: async () => wrong,
      step: async action => {
        actions.push(action);
        return action === 'claim' ? { ...route, instagramId: null, businessVerified: true } : { success: true };
      },
      verify: async () => actions.push('verify'),
    });
    const result = await post('finish', { attemptId });
    assert.deepEqual(await result.json(), { success: false, terminal: true, reason: 'identity_mismatch' });
    assert.deepEqual(actions, ['claim', 'fail']);
  }
}

test('crossed Page and app approvals never reach the database', async () => {
  let approvals = 0;
  const { post } = fixture({ adminStep: async () => { approvals++; return { success: true }; } });
  for (const route of routes) {
    for (const other of [...routes, rejoice]) {
      if (route === other) continue;
      const body = { pageId: route.pageId, appId: other.appId, revision: approved.revision };
      assert.equal((await post('adminApprove', body)).status, 400);
    }
  }
  assert.equal(approvals, 0);
});

test('wrong app, wrong Page and unknown routes never reach the dialog or grant verifier', async () => {
  for (const wrong of [
    { ...trellis, appId: '123' },
    { ...trellis, pageId: '123' }, { ...trellis, pageName: 'Pera' },
    ...dedicated.map(route => ({ ...route, instagramId: null, appLabel: 'Trellis' })),
    ...routes.flatMap(route => routes.filter(other => other !== route)
      .map(other => ({ ...route, instagramId: null, appId: other.appId }))),
  ]) {
    const calls = [];
    const { post } = fixture({
      step: async action => {
        calls.push(action);
        if (action === 'options') return { bindings: [{ ...binding, ...wrong }] };
        if (action === 'fail') return { success: true };
        return { state, attemptId, ...wrong };
      },
      verify: async () => calls.push('verify'),
    });
    assert.equal((await post('options')).status, 400);
    assert.equal((await post('begin', { bindingId, pageId: wrong.pageId, instagramId: null })).status, 400);
    const failure = await (await post('finish', { attemptId })).json();
    assert.deepEqual(failure, { success: false, terminal: true, reason: 'identity_mismatch' });
    assert.deepEqual(calls.slice(-2), ['claim', 'fail']);
  }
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
  assert.equal(await res.text(),
    'Return to Trellis now. Verification runs automatically. If needed, select Verify connection. You can close this window.');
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

test('each approved publishing login has separate status, explicit confirmation, a purpose-bound claim and no dispatch', async () => {
  for (const route of [{ ...trellis, appLabel: 'Trellis' }, ...dedicated]) {
    const selected = { ...route, instagramId: null };
    const own = { pageId: route.pageId, instagramId: null };
    const transitions = [];
    const { post, callback } = fixture({
      step: async (action, data) => {
        transitions.push([action, data]);
        if (action === 'options') return { bindings: [{ ...binding, ...selected, hidden: privateMarker }] };
        if (action === 'begin') return { ...selected, attemptId, state };
        if (action === 'claim') return { ...selected, publishing: true };
        return { success: true, hidden: privateMarker };
      },
      adminStep: async (action, data) => {
        assert.equal(action, 'adminStatus');
        assert.deepEqual(data, { ...target, actorId: actor.actorId, sessionId: actor.sessionId });
        return { ...approved, ...selected };
      },
      verify: async data => {
        assert.equal(data.publishing, true);
        assert.equal(data.businessVerified, true);
        assert.deepEqual(data.scopes, publishScopes);
        return { ...selected, pageToken: privateMarker, scopes: publishScopes, expiresAt };
      },
      dispatch: async () => transitions.push(['unexpected dispatch']),
    });
    const options = await (await post('publishOptions')).json();
    assert.deepEqual(options, { success: true, scopes: publishScopes,
      bindings: [{ ...binding, ...own, pageName: route.pageName, appLabel: route.appLabel }] });
    const login = await (await post('publishBegin', { ...own, bindingId, confirmed: true })).json();
    assert.equal(login.attemptId, attemptId);
    const url = new URL(login.authorizationUrl);
    assert.equal(url.origin + url.pathname, 'https://www.facebook.com/v24.0/dialog/oauth');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      client_id: route.appId, redirect_uri: redirectUri, state, scope: publishScopes.join(','), response_type: 'code',
    });
    assert.equal((await callback('state=' + state + '&code=fixture&publishing=false')).status, 200);
    assert.deepEqual(await (await post('publishFinish', { attemptId })).json(), { success: true, ...own });
    const disable = { bindingId, pageId: route.pageId, confirmed: true };
    assert.deepEqual(await (await post('publishDisable', disable)).json(), { success: true });
    assert.deepEqual(transitions.map(([action]) => action), ['options', 'begin', 'callback', 'claim', 'commit', 'disable']);
    for (const [action, data] of transitions) {
      if (action === 'callback') {
        assert.deepEqual(data, { state, code: 'fixture' });
        continue;
      }
      assert.equal(data.publishing, true);
      assert.equal(data.sessionId, actor.sessionId);
      assert.equal(data.branchId, target.branchId);
      if (action === 'begin' || action === 'disable') assert.equal(data.confirmed, true);
      if (action === 'commit') assert.deepEqual(data.scopes, publishScopes);
    }
  }
});

test('publishing cannot be enabled by client overrides, another platform, legacy Rejoice or incomplete confirmation', async () => {
  const { post, calls } = fixture();
  const begin = { ...identity, bindingId, confirmed: true };
  const disable = { pageId: identity.pageId, bindingId, confirmed: true };
  for (const override of [{ confirmed: undefined }, { confirmed: 'true' }, { confirmed: false },
    { platform: 'instagram' }, { pageId: rejoice.pageId, appId: rejoice.appId }, { pageId: '999' }, { bindingId: null }, { publishing: true }]) {
    assert.equal((await post('publishBegin', { ...begin, ...override })).status, 400);
    assert.equal((await post('publishDisable', { ...disable, ...override })).status, 400);
  }
  for (const [action, body] of [
    ['disable', disable], ['begin', begin], ['options', { publishing: true }], ['publishBegin', { ...begin, scopes }],
    ['publishOptions', { platform: 'instagram' }], ['publishDisable', begin], ['publishCancel', { attemptId, confirmed: true }],
    ['publishFinish', { attemptId, scopes: publishScopes }], ['finish', { attemptId, publishing: true }],
  ]) assert.equal((await post(action, body)).status, 400);
  assert.equal(calls.length, 0);
  const legacy = fixture({ step: async () => ({ bindings: [{ ...binding, ...rejoice, appLabel: 'Rejoice' }] }) });
  assert.equal((await legacy.post('publishOptions')).status, 400);
});

test('publishing attempts cannot cross purpose, identity, app or approval, including a stale read-only claim', async () => {
  const claimed = { ...trellis, publishing: true };
  for (const [action, claim, status] of [
    ['finish', claimed, approved], ['publishFinish', trellis, approved],
    ['publishFinish', { ...trellis, publishing: 'true' }, approved],
    ['publishFinish', { ...rejoice, publishing: true }, approved],
    ['publishFinish', { ...claimed, appId: dedicated[1].appId }, approved],
    ['publishFinish', claimed, { ...approved, ...dedicated[0] }],
    ['publishFinish', claimed, { ...approved, state: 'ready' }],
  ]) {
    const actions = [];
    const { post } = fixture({
      step: async (name, data) => {
        actions.push([name, data.publishing]);
        return name === 'claim' ? claim : { success: true };
      },
      adminStep: async () => status,
      verify: async () => actions.push(['unexpected verification']),
    });
    const result = await post(action, { attemptId });
    assert.deepEqual(await result.json(), { success: false, terminal: true, reason: 'identity_mismatch' });
    const purpose = action === 'publishFinish' ? true : undefined;
    assert.deepEqual(actions, [['claim', purpose], ['fail', purpose]]);
  }
});

test('pending and cancelled publishing requests stay separate and read-only or broad results never commit', async () => {
  const waiting = fixture({ step: async (action, data) => {
    assert.equal(data.publishing, true);
    return action === 'claim' ? { pending: true } : { success: action === 'cancel' };
  } });
  assert.equal((await waiting.post('publishFinish', { attemptId })).status, 409);
  assert.deepEqual(await (await waiting.post('publishCancel', { attemptId })).json(), { success: true });
  for (const result of [scopes, [...publishScopes, 'business_management'], null]) {
    const actions = [];
    const { post } = fixture({
      step: async name => {
        actions.push(name);
        return name === 'claim' ? { ...trellis, publishing: true } : { success: true };
      },
      verify: async () => {
        if (!result) throw new MetaReadVerifiedError({ extraPermissions: true });
        return { ...trellis, pageToken: privateMarker, scopes: result, expiresAt };
      },
    });
    const failure = await post('publishFinish', { attemptId });
    assert.equal(failure.status, 400);
    assert.deepEqual(await failure.json(), { success: false, terminal: true, reason: result ? 'unavailable' : 'scope_mismatch' });
    assert.deepEqual(actions, ['claim', 'fail']);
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
  for (const override of [{}, ...dedicated, { state: 'ready' }, { state: 'missing_secret' }, { revision: null }, { appId: rejoice.appId },
    { pageName: 'Pera' }, { pageId: '1508039525731255', pageName: 'Pera' }, { appLabel: 'Rejoice' }, { canRotate: true }]) {
    const transitions = [];
    let statusInput, providerInput;
    const { post } = fixture({
      step: async action => {
        transitions.push(action);
        return action === 'claim' ? { ...trellis, businessVerified: true } : { success: true };
      },
      adminStep: async (action, input) => {
        statusInput = [action, input];
        return { ...approved, ...override };
      },
      verify: async input => {
        providerInput = input;
        return { ...trellis, scopes, pageToken: privateMarker, expiresAt };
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

test('verified read diagnostics require a confirmed failure and allow only fixed combinations', async () => {
  for (const [missingList, extraPermissions, otherTargets, reason] of [
    [true, false, false, 'read_missing_list'],
    [false, true, false, 'read_extra_permissions'],
    [false, false, true, 'read_other_targets'],
    [true, true, false, 'read_missing_list_extra_permissions'],
    [true, false, true, 'read_missing_list_other_targets'],
    [false, true, true, 'read_extra_permissions_other_targets'],
    [true, true, true, 'read_missing_list_extra_permissions_other_targets'],
  ]) {
    const error = new MetaReadVerifiedError({ missingList, extraPermissions, otherTargets, hidden: privateMarker });
    const verify = async () => { throw error; };
    const { post, calls } = fixture({ verify });
    const result = await post('finish', { attemptId });
    assert.equal(result.status, 400);
    assert.deepEqual(await result.json(), { success: false, terminal: true, reason });
    assert.deepEqual(calls.map(([action]) => action), ['claim', 'fail']);
    const uncertain = fixture({ verify, step: async action => action === 'claim' ? trellis : { success: false } });
    const failure = await (await uncertain.post('finish', { attemptId })).json();
    assert.equal(failure.reason, undefined);
    assert.equal(failure.terminal, undefined);
  }
  const forged = Object.assign(new Error('META_READ_VERIFIED_NOT_SAVED'), { reason: 'read_missing_list' });
  const unknown = new MetaReadVerifiedError({ extraPermissions: true });
  Object.defineProperty(unknown, 'reason', { value: privateMarker });
  for (const error of [forged, unknown]) {
    const { post } = fixture({ verify: async () => { throw error; } });
    assert.deepEqual(await (await post('finish', { attemptId })).json(),
      { success: false, terminal: true, reason: 'read_verified_not_saved' });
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
        if (action === 'claim') return trellis;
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
      if (action === 'claim') return trellis;
      if (failed === 'throw') throw Error(privateMarker);
      return failed;
    } });
    const ambiguous = await (await post('finish', { attemptId })).json();
    assert.equal(ambiguous.success, false);
    assert.equal(ambiguous.terminal, undefined);
    assert.doesNotMatch(JSON.stringify(ambiguous), /DO-NOT-REFLECT/);
  }
});
