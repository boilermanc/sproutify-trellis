import assert from 'node:assert/strict';
import test from 'node:test';
import { profileEmailConsent, reportedHubPreference, reportedSpokePreference } from '../services/profileEmailConsent.mjs';

const profile = { email: ' Collector@Example.Test ', subscribed: false };

test('source preferences preserve missing values and distinguish membership from consent', () => {
  const toggles = { email_digest_optin: 'digest', email_updates_optin: 'updates' };
  assert.equal(reportedSpokePreference('profiles', toggles, { digest: null, updates: true }), true);
  assert.equal(reportedSpokePreference('profiles', toggles, { digest: false, updates: false }), false);
  assert.equal(reportedSpokePreference('profiles', toggles, { digest: false, updates: null }), null);
  assert.equal(reportedSpokePreference('profiles', { subscribed: 'opt_in' }, { opt_in: null }), null);
  assert.equal(reportedSpokePreference('trellis_home_customers', { subscribed: 'newsletter_subscribed' }, { newsletter_subscribed: true }), null);
  assert.equal(profileEmailConsent({ ...profile, reported_email_preference: null }, new Set()), 'unverified');
});

test('Hub global defaults cannot grant consent for a different business', () => {
  const row = { is_subscribed: true, branch_consent: { one: { subscribed: false }, two: { subscribed: true } } };
  assert.equal(reportedHubPreference(row, 'one'), false);
  assert.equal(reportedHubPreference(row, 'two'), true);
  assert.equal(reportedHubPreference(row, 'other'), null);
  assert.equal(reportedHubPreference({ ...row, is_subscribed: false }, 'two'), false);
});

test('a scoped unsubscribe wins over a stale, missing or disabled email preference', () => {
  const records = new Set(['collector@example.test']);
  for (const subscribed of [true, undefined, false]) {
    assert.equal(profileEmailConsent({ ...profile, subscribed }, records), 'unsubscribed');
  }
});

test('no matching record leaves the current preference separate from opt-out history', () => {
  const records = new Set(['someone-else@example.test']);
  assert.equal(profileEmailConsent(profile, records), 'not_opted_in');
  assert.equal(profileEmailConsent({ ...profile, subscribed: true }, records), 'subscribed');
  assert.equal(profileEmailConsent({ ...profile, subscribed: null }, records), 'unverified');
  assert.equal(profileEmailConsent({ email: '  ', subscribed: true }, records), 'unverified');
});

test('a pending or failed lookup cannot imply that a profile has no unsubscribe', () => {
  for (const subscribed of [true, false]) {
    assert.equal(profileEmailConsent({ ...profile, subscribed }, undefined), 'checking');
    assert.equal(profileEmailConsent({ ...profile, subscribed }, null), 'unverified');
  }
});
