import assert from 'node:assert/strict';
import test from 'node:test';
import { accountIssues, accounts, inventory } from '../services/autopilot/accounts.ts';

const now = '2026-12-25T09:00:00.000Z';
const route = accounts.find(row => row.brand === 'rekkrd' && row.channel === 'instagram');
const check = (rows, approved = false, asOf = now) =>
  accountIssues(route.brand, route.channel, route.id, rows, asOf, approved);

test('only six synthetic Meta routes exist, independent of public account names', () => {
  assert.equal(accounts.length, 6);
  assert.equal(new Set(accounts.map(row => row.id)).size, 6);
  for (const account of accounts) {
    const { brand, channel, id } = account;
    assert.ok(['atlurbanfarms', 'rekkrd', 'rejoice'].includes(brand));
    assert.ok(['instagram', 'facebook'].includes(channel));
    assert.match(id, /^fixture:/);
    assert.deepEqual(accountIssues(brand, channel, id, accounts, now, false), []);
    const forged = { ...account, id: '@example-profile' };
    assert.ok(accountIssues(brand, channel, forged.id, [forged], now, true).length);
  }
  for (const { name, channels, identity } of inventory) {
    const forged = { ...route, brand: name, channel: channels, id: identity };
    assert.ok(accountIssues(name, channels, identity, [forged], now, true).length);
  }
});

test('no fallback to another account, channel or brand, even with reviewer approval', () => {
  assert.ok(check([], true).length);
  assert.ok(check([route, { ...route }], true).length);
  for (const patch of [
    { brand: 'rejoice' }, { channel: 'facebook' }, { id: 'fixture:rekkrd:facebook' },
    { connected: false }, { connected: 'true' }, { requiresApproval: undefined },
  ]) {
    assert.ok(check([{ ...route, ...patch }], true).length);
  }
});

test('expiry must be valid and strictly after the dispatch check', () => {
  for (const expiresAt of [now, '2026-01-01T12:00:00Z', '2027-02-29T12:00:00Z', '2027-01-01', '', null]) {
    assert.ok(check([{ ...route, expiresAt }], true).length);
  }
  assert.ok(check([route], true, 'unknown').length);
  assert.deepEqual(check([{ ...route, expiresAt: '2026-12-25T09:00:00.001Z' }]), []);
});

test('required approvals must be explicit and never override disconnection', () => {
  const gated = { ...route, requiresApproval: true };
  assert.match(check([gated])[0], /approval/);
  assert.ok(check([gated], 'true').length);
  assert.deepEqual(check([gated], true), []);
  assert.ok(check([{ ...gated, connected: false }], true).length);
});
