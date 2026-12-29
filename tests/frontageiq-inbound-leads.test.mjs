import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFrontageLeadsHandler } from '../supabase/functions/frontageiq-inbound-leads/handler.mjs';

const origin = 'https://trellis.sproutify.app';
const secret = 'x'.repeat(64);
const user = { id: 'actor', email: 'Admin@example.org', email_confirmed_at: '2026-12-29T01:00:00Z' };
const operator = { role: 'admin', status: 'active' };
const branch = { slug: 'frontageiq', is_active: true };
const row = {
  id: '00000000-0000-0000-0000-000000000001',
  name: 'Sample visitor', email: 'visitor@example.org',
  message: 'Parcel review request\nParcel ID: 123\nCounty: Forsyth\nIntended use: Building',
  created_at: '2026-12-29T10:20:30.123456+00:00', status: 'open',
};

function fixture(overrides = {}) {
  const calls = [];
  const settings = {
    user, operator, branch, secret,
    source: () => Response.json({ leads: [], hasMore: false }),
    ...overrides,
  };
  const handler = createFrontageLeadsHandler({
    getHub: () => ({
      auth: { async getUser(token) {
        calls.push(['auth', token]);
        return { data: { user: settings.user }, error: settings.authError };
      } },
      from(table) {
        return {
          select() { return this; },
          eq(column, value) { calls.push([table, column, value]); return this; },
          async maybeSingle() {
            return { data: table === 'trellis_users' ? settings.operator : settings.branch, error: settings.queryError };
          },
        };
      },
    }),
    getSecret: () => settings.secret,
    getOwnerBinding: () => settings.binding,
    fetchImpl: async (url, init) => {
      calls.push(['source', url, init]);
      return settings.source();
    },
  });
  const post = (body = { offset: 0 }, headers = {}, method = 'POST') => handler(new Request('https://hub.example.org', {
    method,
    headers: { origin, authorization: 'Bearer user-session', 'Content-Type': 'application/json', ...headers },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  }));
  return { post, calls };
}

test('the verified operator and dedicated credential reach only the fixed source, extra fields are stripped', async () => {
  const leads = Array.from({ length: 25 }, (_, i) => ({
    ...row, id: row.id.slice(0, -2) + String(i).padStart(2, '0'), status: ['open', 'in_progress', 'resolved'][i % 3],
  }));
  const { post, calls } = fixture({
    operator: { ...operator, role: 'owner' },
    source: () => Response.json({ leads: leads.map(item => ({ ...item, admin_notes: 'private' })), hasMore: true, debug: 'private' }),
  });
  const response = await post({ offset: 25 }, { 'x-operator-email': 'spoof@example.org' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { leads, hasMore: true });
  assert.deepEqual(calls.slice(0, -1), [
    ['auth', 'user-session'], ['trellis_users', 'auth_user_id', 'actor'], ['branches', 'slug', 'frontageiq'],
  ]);
  const [, url, init] = calls.at(-1);
  assert.equal(url, 'https://nnkuaghxbzurlxctqdep.supabase.co/functions/v1/trellis-parcel-reviews');
  assert.equal(init.method, 'POST');
  assert.deepEqual(init.headers, { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' });
  assert.deepEqual(JSON.parse(init.body), { offset: 25, operatorEmail: 'admin@example.org' });
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal instanceof AbortSignal);
});

const link = {
  ownerId: '11111111-1111-4111-8111-111111111111', ownerEmail: 'owner@example.org',
  operatorId: '22222222-2222-4222-8222-222222222222', operatorEmail: 'support@example.org',
};
const linked = {
  binding: JSON.stringify(link),
  user: { ...user, id: link.ownerId, email: 'Owner@example.org' },
  operator: { ...operator, role: 'owner' },
};

test('only the pinned active owner can use a different FrontageIQ identity, and revocation takes effect immediately', async () => {
  const { post, calls } = fixture(linked);
  const result = await post({ offset: 25 }, { 'x-operator-id': user.id });
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(calls.at(-1)[2].body), {
    offset: 25, operatorId: link.operatorId, operatorEmail: link.operatorEmail,
  });
  assert.doesNotMatch(await result.text(), /example.org|operatorId|ownerId/);
  const revoked = fixture({ ...linked, source: () => new Response(null, { status: 403 }) });
  assert.equal((await revoked.post()).status, 403);
  assert.equal((await post({ offset: 0, operatorId: link.operatorId })).status, 400);
});

test('a role change, different account, changed email or removed binding never delegates access', async () => {
  for (const options of [
    { operator }, { binding: undefined },
    { user: { ...linked.user, email: 'new@example.org' } },
    { user: { ...linked.user, id: '33333333-3333-4333-8333-333333333333' } },
  ]) {
    const settings = { ...linked, ...options };
    const { post, calls } = fixture(settings);
    await post();
    assert.deepEqual(JSON.parse(calls.at(-1)[2].body), {
      offset: 0, operatorEmail: settings.user.email.toLowerCase(),
    });
  }
});

test('unverified or suspended owners and invalid private configuration never reach the source', async () => {
  for (const [options, status] of [
    [{ user: { ...linked.user, email_confirmed_at: null } }, 403],
    [{ user: { ...linked.user, deleted_at: '2026-01-01' } }, 403],
    [{ user: { ...linked.user, banned_until: '2999-01-01' } }, 403],
    [{ operator: { ...linked.operator, status: 'suspended' } }, 403],
    [{ binding: 'invalid' }, 503],
    ...Object.keys(link).map(key => [{ binding: JSON.stringify({ ...link, [key]: 'invalid' }) }, 503]),
  ]) {
    const { post, calls } = fixture({ ...linked, ...options });
    const result = await post();
    assert.equal(result.status, status);
    assert.ok(!calls.some(([call]) => call === 'source'));
    assert.doesNotMatch(await result.text(), /example.org|operatorId|ownerId/);
  }
});

test('CORS, methods, authentication header and the page-only request contract are enforced before lookup', async () => {
  const { post, calls } = fixture();
  const preflight = await post(undefined, {}, 'OPTIONS');
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal(preflight.headers.get('vary'), 'Origin');
  const blocked = await post(undefined, { origin: origin + '.example.org' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get('access-control-allow-origin'), null);
  assert.equal((await post(undefined, {}, 'GET')).status, 405);
  assert.equal((await post(undefined, { authorization: '' })).status, 401);
  assert.equal((await post(undefined, { 'content-type': 'text/plain' })).status, 415);
  for (const body of [null, {}, [], { offset: 0, operatorEmail: user.email }, { offset: 0, slug: 'other' },
    ...['25', -25, 2, 0.5, 1_000_025, null].map(offset => ({ offset }))]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.deepEqual(calls, []);
});

test('inactive, unauthorized or unverified Hub callers never reach FrontageIQ', async () => {
  for (const [options, status] of [
    [{ user: null }, 401], [{ authError: true }, 401],
    [{ user: { ...user, email_confirmed_at: null } }, 403], [{ user: { ...user, is_anonymous: true } }, 403],
    [{ user: { ...user, email: null } }, 403], [{ operator: null }, 403],
    [{ operator: { ...operator, status: 'suspended' } }, 403], [{ operator: { ...operator, role: 'operator' } }, 403],
    [{ branch: null }, 403], [{ branch: { ...branch, is_active: false } }, 403],
    [{ branch: { ...branch, slug: 'another' } }, 403], [{ queryError: true }, 503],
    [{ secret: undefined }, 503], [{ secret: 'short' }, 503],
  ]) {
    const { post, calls } = fixture(options);
    assert.equal((await post()).status, status);
    assert.ok(!calls.some(([call]) => call === 'source'));
  }
});

test('empty pages are distinct from denial, network errors and malformed or oversized responses', async () => {
  const empty = await fixture().post({ offset: 1_000_000 });
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { leads: [], hasMore: false });
  const invalidPages = [
    {}, { leads: [], hasMore: 0 }, { leads: [], hasMore: true },
    { leads: Array(26).fill(row), hasMore: false }, { leads: [row, row], hasMore: false },
    ...[{ id: 'bad' }, { email: 'bad' }, { name: ' ' }, { message: '' }, { status: 'closed' },
      { created_at: '2026-01-01T00:00:00' }, { created_at: '2026-01-50T00:00:00Z' },
    ].map(fields => ({ leads: [{ ...row, ...fields }], hasMore: false })),
  ];
  for (const [source, expected] of [
    [() => new Response(row.email, { status: 403 }), 403],
    [() => new Response(row.email, { status: 401 }), 502],
    [() => new Response(row.email, { status: 503 }), 502],
    [() => { throw new Error(row.email); }, 502],
    [() => new Response('not JSON'), 502],
    ...invalidPages.map(page => [() => Response.json(page), 502]),
  ]) {
    const response = await fixture({ source }).post();
    assert.equal(response.status, expected);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await response.text(), /example\.org|leads":/);
  }
});
