import test from 'node:test';
import assert from 'node:assert/strict';
import { canReadPosthogConnection } from '../supabase/functions/_shared/posthog-access.mjs';
import {
  canonicalEventType,
  DEFAULT_POSTHOG_EVENTS,
  DEFAULT_POSTHOG_PROPERTIES,
  getPosthogBranchDefaults,
  REJOICE_CANONICAL_EVENTS,
  REJOICE_CANONICAL_PROPERTIES,
  normalizePosthogEmail,
  posthogEmailForBranch,
  posthogEventsForType,
  posthogLifecycleForBranch,
  qualifyPosthogEventId,
  sanitizePosthogProperties,
} from '../supabase/functions/_shared/posthog-contract.mjs';
import {
  buildStorefrontSearchQueries,
  fallbackStorefrontSearchReport,
  getStorefrontSearchProfile,
  readStorefrontSearchReport,
} from '../supabase/functions/_shared/posthog-storefront-search.mjs';

const frontage = {
  branch_id: 'frontage-branch', branches: { slug: 'frontageiq', is_active: true },
  host_url: 'https://us.posthog.com', project_id: '835113',
};

test('FrontageIQ defaults include only shipped actions and the save destination', () => {
  const defaults = getPosthogBranchDefaults('frontageiq');
  assert.deepEqual(defaults.allowed_events, [
    'demo_started', 'demo_completed', 'map_opened', 'parcel_selected', 'assumptions_changed',
    'login', 'scenario_saved', 'scenario_link_copied', 'support_submitted',
  ]);
  assert.deepEqual(defaults.allowed_properties, ['destination']);
  assert.deepEqual(sanitizePosthogProperties({
    destination: 'cloud', assumptions: 'private', message: 'private', email: 'private@example.com',
  }, defaults.allowed_properties), { destination: 'cloud' });
});

test('FrontageIQ requires a matching reporting assignment for the exact connection branch', async () => {
  const actor = { operatorId: 'staff' };
  const branch = { slug: 'frontageiq', id: frontage.branch_id };
  assert.equal(await canReadPosthogConnection(frontage, actor, async (who, id) => {
    assert.equal(who, actor);
    assert.equal(id, branch.id);
    return branch;
  }), true);
  for (const denied of [null, { ...branch, id: 'other' }, { ...branch, slug: 'other' }]) {
    assert.equal(await canReadPosthogConnection(frontage, actor, async () => denied), false);
  }
  assert.equal(await canReadPosthogConnection(frontage, undefined, assert.fail), false);
  assert.equal(await canReadPosthogConnection(frontage, actor, async () => { throw Error('offline'); }), false);
  const other = { ...frontage, project_id: '123', branches: { slug: 'rekkrd' } };
  assert.equal(await canReadPosthogConnection(other, actor, assert.fail), true);
});

test('scheduled refresh still requires the active FrontageIQ branch and the exact US project', async () => {
  assert.equal(await canReadPosthogConnection(frontage, 'scheduler', assert.fail), true);
  for (const change of [
    { project_id: '123' }, { host_url: 'https://eu.posthog.com' }, { branches: null },
    { branches: { slug: 'frontageiq', is_active: false } }, { branches: { slug: 'other', is_active: true } },
  ]) {
    assert.equal(await canReadPosthogConnection({ ...frontage, ...change }, 'scheduler', assert.fail), false);
  }
});

test('scopes the ATL search report to its project, production hosts, launch and requested period', () => {
  const profile = getStorefrontSearchProfile('atlurbanfarms');
  assert.equal(profile.projectId, '797316');
  assert.equal(getStorefrontSearchProfile('rekkrd'), undefined);
  const early = buildStorefrontSearchQueries(profile, 30, Date.parse('2026-12-11T01:00:00Z'));
  for (const query of Object.values(early)) {
    assert.match(query, /event = 'product_search'/);
    assert.match(query, /timestamp >= toDateTime\(1796867400\)/);
    assert.match(query, /IN \('atlurbanfarms.com', 'www.atlurbanfarms.com'\)/);
    assert.match(query, /NOT IN \('atl search qa zz'\)/);
    assert.match(query, /countIf\(toString\(properties\['result_count'\]\) = '0'\)/);
  }
  const later = Date.parse('2027-01-10T01:00:00Z');
  assert.match(early.weeks, /toStartOfWeek\(toTimeZone\(timestamp, 'America\/New_York'\), 1\)/);
  const native = buildStorefrontSearchQueries({ ...profile, event: 'catalog_search', hosts: [], excludedTerms: [] }, 7, later);
  assert.ok(native.ranks.includes('timestamp >= toDateTime(' + (later / 1000 - 7 * 86400) + ')'));
  assert.match(native.ranks, /event = 'catalog_search'/);
  assert.doesNotMatch(native.ranks, /\$host IN|NOT IN/);
});

test('counts all searches and ranks zero-result terms separately from the most popular terms', () => {
  const report = readStorefrontSearchReport([
    ['basil', 18, 1, 1, 2],
    ['tomato', '12', 0, 2, 3],
    ['cilantro', 6, 6, 16, 1],
  ], [
    ['2026-12-07', 23, 4],
    ['2026-12-14', '27', '3'],
  ], '2026-12-15T15:00:00.000Z');
  assert.equal(report.searches, 50);
  assert.equal(report.zero_results, 7);
  assert.deepEqual(report.top_searches.map(row => row.term), ['basil', 'tomato']);
  assert.deepEqual(report.top_zero_results.map(row => row.term), ['cilantro', 'basil']);
  assert.equal(report.top_zero_results[0].zero_results, 6);
  assert.equal(report.status, 'ready');
});

test('masks adjacent decimal dots in both reports and preserves domain dots for rejection', () => {
  const profile = getStorefrontSearchProfile('atlurbanfarms');
  const queries = buildStorefrontSearchQueries(profile, 30, Date.parse('2026-12-11T01:00:00Z'));
  for (const query of Object.values(queries)) {
    const replacements = [...query.matchAll(/, '(\(\^\|[^']+)', '([^']+)'\)/g)];
    const maskDecimals = term => replacements.reduce((masked, [, pattern, replacement]) => {
      const regex = new RegExp(pattern.replaceAll('\\\\', '\\'), 'gu');
      const jsReplacement = replacement.replace(/\\\\(\d)/g, (_, group) => '$' + group);
      return masked.replace(regex, jsReplacement);
    }, term);
    assert.equal(maskDecimals('ph 6.0 6.5 7.0'), 'ph 60 65 70');
    assert.equal(maskDecimals('ph 6.0 example.com'), 'ph 60 example.com');
  }
});

test('distinguishes no activity, incomplete results, an outage, and saved search data', () => {
  const fetchedAt = '2026-12-10T15:00:00.000Z';
  const empty = readStorefrontSearchReport([], [], fetchedAt);
  assert.equal(empty.searches, 0);
  assert.deepEqual(empty.top_zero_results, []);
  assert.throws(() => readStorefrontSearchReport([], [['2026-12-07', 1, 0]], fetchedAt), /Inconsistent/);
  assert.throws(() => readStorefrontSearchReport([], [['2026-12-07', 0, 1]], fetchedAt), /Invalid/);
  assert.deepEqual(fallbackStorefrontSearchReport(), { status: 'unavailable' });
  assert.deepEqual(fallbackStorefrontSearchReport(empty), { ...empty, status: 'stale' });
});

test('maps lifecycle events and normalizes custom milestones', () => {
  assert.equal(canonicalEventType('user_signed_up'), 'product_signup');
  assert.equal(canonicalEventType('onboarding_completed'), 'product_onboarding_completed');
  assert.equal(canonicalEventType('lesson_completed'), 'product_feature_milestone');
});

test('Home uses shipped event names without inventing signup or paid evidence', () => {
  const home = posthogLifecycleForBranch('sproutify-home');
  assert.deepEqual(home.signup_events, ['home signup confirmed']);
  assert.deepEqual(home.onboarding_events, ['onboarding completed']);
  assert.deepEqual(home.activation_events, ['tower added']);
  assert.equal(home.coverage.signup, false);
  assert.equal(home.coverage.paid, false);
  assert.equal(home.coverage.ordered_funnel, false);
  assert.equal(canonicalEventType('onboarding completed', 'sproutify-home'), 'product_onboarding_completed');
  assert.equal(canonicalEventType('tower added', 'sproutify-home'), 'product_activated');
  assert.equal(canonicalEventType('tower added', 'rekkrd'), 'product_feature_milestone');
  const defaults = getPosthogBranchDefaults('sproutify-home');
  assert.ok(defaults.allowed_events.includes('community post shared'));
  assert.ok(!defaults.allowed_events.includes('$identify'));
  assert.ok(!defaults.allowed_events.includes('purchase_started'));
  assert.deepEqual(sanitizePosthogProperties({
    app_platform: 'web', port_count: 24, email: 'private@example.com',
    caption: 'private', url: 'https://example.com/private',
  }, defaults.allowed_properties), { app_platform: 'web', port_count: 24 });
});

test('Home counts become available only with verified export coverage', () => {
  const start = '2026-10-20T13:00:00Z';
  const home = posthogLifecycleForBranch('sproutify-home', start, true);
  assert.equal(posthogLifecycleForBranch('sproutify-home', start).coverage.paid, false);
  assert.equal(home.coverage.signup, true);
  assert.equal(home.coverage.paid, true);
  assert.equal(home.coverage.started_at, start);
  assert.equal(home.coverage.ordered_funnel, false);
  assert.deepEqual(home.paid_events, ['home payment confirmed']);
  assert.equal(posthogLifecycleForBranch('sproutify-home', 'invalid').coverage.paid, false);
  assert.equal(canonicalEventType('home signup confirmed', 'sproutify-home'), 'product_signup');
});

test('Rekkrd signup and first record count as lifecycle events in reports and ingestion', () => {
  assert.equal(canonicalEventType('signup_completed'), 'product_signup');
  assert.ok(posthogEventsForType('product_signup').includes('signup_completed'));
  assert.equal(canonicalEventType('first_record_added'), 'product_activated');
  assert.ok(posthogEventsForType('product_activated').includes('first_record_added'));
  assert.equal(canonicalEventType('discogs_import_completed'), 'product_feature_milestone');
  assert.ok(!posthogEventsForType('product_onboarding_completed').includes('discogs_connected'));
});

test('Rekkrd defaults accept shipped product milestones and their categorical properties', () => {
  const defaults = getPosthogBranchDefaults('rekkrd');
  assert.deepEqual(defaults.allowed_events, [
    'signup_completed', 'first_record_added', 'discogs_connected',
    'discogs_import_completed', 'collection_value_viewed', 'third_spin_logged',
  ]);
  assert.deepEqual(sanitizePosthogProperties({
    platform: 'ios', surface: 'ios', placement: 'app', value: 12,
    source: 'https://rekkrd.com/private', campaign: 'private free text',
    email: 'collector@example.com', record_title: 'Private collection content',
  }, defaults.allowed_properties), { platform: 'ios', surface: 'ios', placement: 'app', value: 12 });
});

test('Rejoice reconciles canonical lifecycle events with its deployed proxy', () => {
  const rejoice = posthogLifecycleForBranch('rejoice');
  assert.deepEqual(rejoice.signup_events, ['user_signed_up', 'Application Installed']);
  assert.deepEqual(rejoice.onboarding_events, ['onboarding_completed', '$identify']);
  assert.equal(rejoice.labels.signed_up, 'Signup / install signal');
  assert.equal(rejoice.conversion_labels.signup_to_onboarding, 'Signup and onboarding signals');
  const rekkrd = posthogLifecycleForBranch('rekkrd');
  assert.ok(rekkrd.signup_events.includes('signup_completed'));
  assert.ok(!rekkrd.signup_events.includes('Application Installed'));
  assert.ok(rekkrd.activation_events.includes('first_record_added'));
  assert.equal(rekkrd.labels.signed_up, 'Signed up');
});

test('Rejoice defaults include canonical growth events and categorical properties', () => {
  const defaults = getPosthogBranchDefaults('rejoice');
  assert.deepEqual(defaults.allowed_events, REJOICE_CANONICAL_EVENTS);
  assert.deepEqual(defaults.allowed_properties, REJOICE_CANONICAL_PROPERTIES);
  for (const event of ['devotion_completed', 'paywall_viewed', 'share_card_created', 'review_prompt_requested']) {
    assert.ok(defaults.allowed_events.includes(event));
  }
  assert.deepEqual(sanitizePosthogProperties({
    custom_feeling: true,
    feeling: 'anxious',
    platform: 'ios',
    email: 'private@example.com',
  }, defaults.allowed_properties), { custom_feeling: true, platform: 'ios' });
});

test('other branches retain the existing defaults and receive independent editable lists', () => {
  for (const slug of ['unknown', undefined]) {
    assert.deepEqual(getPosthogBranchDefaults(slug), {
      allowed_events: DEFAULT_POSTHOG_EVENTS, allowed_properties: DEFAULT_POSTHOG_PROPERTIES,
    });
  }
  getPosthogBranchDefaults('rekkrd').allowed_events.push('custom_event');
  assert.ok(!getPosthogBranchDefaults('rekkrd').allowed_events.includes('custom_event'));
  assert.ok(posthogEventsForType('product_signup').includes('user_signed_up'));
  assert.ok(posthogEventsForType('product_activated').includes('activation_milestone_reached'));
});

test('keeps only approved categorical properties', () => {
  const sanitized = sanitizePosthogProperties({
    platform: 'ios',
    feature: 'daily-check-in',
    count: 3,
    nested: { unsafe: true },
    unknown: 'drop me',
  }, ['platform', 'feature', 'count', 'nested']);
  assert.deepEqual(sanitized, { platform: 'ios', feature: 'daily-check-in', count: 3 });
});

test('drops sensitive keys and free-text-like values even when allowlisted', () => {
  const sanitized = sanitizePosthogProperties({
    mood: 'anxious',
    prayer_text: 'private words',
    destination: 'https://letsrejoice.app/private',
    contact: 'person@example.com',
    platform: 'android',
  }, ['mood', 'prayer_text', 'destination', 'contact', 'platform']);
  assert.deepEqual(sanitized, { platform: 'android' });
});

test('normalizes valid email and rejects malformed identity values', () => {
  assert.equal(normalizePosthogEmail(' User@Example.com '), 'user@example.com');
  assert.equal(normalizePosthogEmail('anonymous-id'), null);
  assert.equal(posthogEmailForBranch('rejoice', 'user@example.com'), null);
  assert.equal(posthogEmailForBranch('atl', ' User@Example.com '), 'user@example.com');
});

test('qualifies event IDs by project for cross-project idempotency', () => {
  assert.equal(qualifyPosthogEventId('123', '018f8b6a-1234'), '123:018f8b6a-1234');
  assert.equal(qualifyPosthogEventId('123', 'bad id'), null);
});
