// The real Hub migrations run in PGlite. The fixture's only implementations of
// cron and net.http_post are local table inserts. No model, network or timer runs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { batchFixture, id, user } from './helpers/autopilot-batch-fixture.mjs';
import { checkedAgency } from '../services/autopilot/agency.ts';
import { frontageIssue, landCase } from '../services/autopilot/frontageIssues.ts';
import { snapshotSchema } from '../services/autopilot/review.ts';
import { BRAND_SITES } from '../services/autopilot/discoverySources.ts';
import { catalogue } from '../supabase/functions/autopilot-discovery/catalogue.ts';

const baselineDay = '2026-12-31';
const dailyDay = '2027-01-01';
const slugs = ['247-morning-brief', 'atlurbanfarms', 'frontageiq', 'pera', 'rejoice', 'rekkrd', 'sweetwater-technology'];
const paired = new Set(['atlurbanfarms', 'rekkrd', 'rejoice']);
const discover = 'SELECT private.autopilot_discover()';
const compare = 'SELECT private.autopilot_compare()';
const model = 'gemini-3.1-flash-lite';
const usage = (calls, estimatedMicros = calls * 5800) => ({ model, calls, estimatedMicros });
const denied = request => assert.rejects(request, { code: '42501' });
const invalid = request => assert.rejects(request, { code: '22023' });

function candidate({ brand, sources }, index, edition) {
  const tag = edition + ' ' + brand;
  return {
    brand, topicId: 'topic_' + brand + '_fresh_' + (edition * 10 + index).toString(16).padStart(16, '0'),
    question: 'Which details would you check in the synthetic draft ' + tag + '?',
    answer: 'Review the fictional exercise ' + tag + ' and identify one detail that might need further checking.',
    headline: 'A practice exercise ' + tag,
    ...(paired.has(brand) && { instagram: 'Choose one detail in the practice worksheet for the sample ' + tag + '.' }),
    source: { ...sources[0], url: BRAND_SITES[brand], observedAt: new Date().toISOString(),
      evidence: sources[0].evidence + ' AI draft from brand evidence. No new public observation was available.' },
  };
}

function trace(brand) {
  const ranks = size => Array.from({ length: size }, (_, i) => ({
    label: brand + ' option ' + i, scores: [95 - i, 92 - i, 96 - i],
    reason: 'Specific to the verified brand evidence.', eligible: i !== size - 1,
  }));
  return { ideas: ranks(5), drafts: ranks(3), idea: 0, draft: 0, art: 'type',
    editor: 'Matches the selected idea and the stated evidence.', score: 94 };
}

test('Autopilot agency uses a bounded daily ledger and a separate read-only comparison', async t => {
  // PGlite uses the host clock. Seed yesterday's library before simulating the
  // Dec 31 production sequence, keeping the real date and lease expressions.
  const clock = day => Date.parse(day + 'T13:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: clock('2026-12-30') });
  const { scalar, exec, installed, review, batch, withChange } = await batchFixture(t);
  await exec(await installed('AUTOPILOT_BATCH_SQL'));
  await exec(await installed('TRELLIS_REJOICE_SQL'));
  await exec("UPDATE cron.job SET active=true WHERE jobname='trellis-autopilot-discovery'");
  const requests = () => scalar('SELECT count(*)::int FROM net.captured');
  const nonce = () => scalar("SELECT headers->>'x-trellis-discovery' FROM net.captured ORDER BY id DESC LIMIT 1");
  async function rpc(sql, args, role = 'service_role', claims = {}) {
    assert.ok(['anon', 'authenticated', 'service_role'].includes(role));
    await exec('SAVEPOINT caller; SET LOCAL ROLE ' + role);
    try {
      const jwt = { role, ...(role === 'authenticated' && user()), ...claims };
      await scalar("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify(jwt)]);
      const result = await scalar('SELECT public.' + sql, args);
      await exec("RESET ROLE; SET LOCAL request.jwt.claims='{}'; RELEASE caller");
      return result;
    } catch (error) {
      await exec('ROLLBACK TO caller; RELEASE caller');
      throw error;
    }
  }
  const claim = (value, ...auth) => rpc('autopilot_agency_claim($1)', [value], ...auth);
  const reserve = (run, ...auth) => rpc('autopilot_agency_reserve($1)', [run], ...auth);
  const step = (run, brand, number, ...auth) => rpc('autopilot_agency_step($1,$2,$3)', [run, brand, number], ...auth);
  const snapshot = (day, role = 'authenticated', claims = {}) =>
    rpc('autopilot_agency_snapshot($1)', [day], role, claims);
  const finish = (run, { topics, issues, cost, traces }, ...auth) => rpc(
    'autopilot_agency_finish($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb,$5::text::jsonb)',
    [run, ...[topics, issues, cost, traces].map(x => JSON.stringify(x))], ...auth);
  const runUsage = run => scalar('SELECT usage FROM private.autopilot_agency_runs WHERE id=$1', [run]);
  const noChange = check => withChange('SELECT 1', check);

  t.mock.timers.setTime(clock(baselineDay));
  await exec(discover);
  const legacy = await rpc('autopilot_discovery_claim($1)', [await nonce()]);
  assert.deepEqual(legacy.brands.map(row => row.brand).sort(), slugs);
  await rpc('autopilot_discovery_reserve($1)', [legacy.runId]);
  const originalTopics = legacy.brands.map((row, index) => candidate(row, index, 1));
  const morning = usage(7, 3811);
  await rpc("autopilot_discovery_finish($1,$2::text::jsonb,'[]',$3)", [legacy.runId, JSON.stringify(originalTopics), morning]);
  const { items } = await review('prepare', {});
  assert.equal(items.length, 10);
  for (const [i, status] of ['reviewed', 'held'].entries()) {
    await review('decide', { id: items[i].id, revision: 0, status });
  }
  const baseline = await review('snapshot', {});
  assert.equal(baseline.day, baselineDay);
  const agency = await installed('AUTOPILOT_AGENCY_SQL');
  const artwork = await installed('AUTOPILOT_ART_LIBRARY_SQL');
  const frontage = await installed('AUTOPILOT_FRONTAGE_SQL');
  const land = await installed('AUTOPILOT_LAND_SQL');
  async function installAgency() {
    await exec(agency);
    await exec(artwork);
    await exec(frontage);
    await exec(land);
  }
  await installAgency();

  await t.test('upgrades and replays keep existing drafts, delivery locks and all three timers intact', async () => {
    await installAgency();
    await exec(discover);
    assert.deepEqual(await review('snapshot', {}), baseline);
    assert.equal(await requests(), 1);
    assert.ok(await scalar(`SELECT count(*)=3 AND
      count(*) FILTER (WHERE jobname='trellis-autopilot-delivery' AND NOT active)=1 AND
      count(*) FILTER (WHERE jobname='trellis-autopilot-daily-review' AND active AND schedule='0 11 * * *')=1 AND
      count(*) FILTER (WHERE jobname='trellis-autopilot-discovery' AND active AND schedule='30 10 * * *')=1
      FROM cron.job`));
    assert.equal(await snapshot(baselineDay), null);
    assert.ok(await scalar("SELECT relrowsecurity FROM pg_class WHERE oid='private.autopilot_agency_runs'::regclass"));
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(await scalar("SELECT has_function_privilege($1,'private.autopilot_compare()','EXECUTE')", [role]), false);
      assert.equal(await scalar(`SELECT has_table_privilege($1,'private.autopilot_agency_runs',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')`, [role]), false);
    }
  });

  await t.test('the private validator admits only each brand’s own catalogued art and text cards', async () => {
    await exec(artwork);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(await scalar("SELECT has_function_privilege($1,'private.autopilot_agency_trace(text,jsonb,boolean)','EXECUTE')", [role]), false);
    }
    const ids = new Set(Object.values(catalogue).flatMap(entries => entries.map(([id]) => id)));
    for (const slug of [...slugs, 'pera-home']) {
      const allowed = (catalogue[slug] ?? []).map(([id]) => id);
      const candidates = [...ids, 'land-269045', '../pera/photo', 'unknown', 'https://invalid.example/image.webp'];
      if (slugs.includes(slug)) {
        candidates.push('type');
        allowed.push('type');
      }
      const accepted = await scalar(`SELECT coalesce(jsonb_agg(id ORDER BY id), '[]'::jsonb)
        FROM jsonb_array_elements_text($1::text::jsonb) AS candidates(id)
        WHERE private.autopilot_agency_trace($2, $3::text::jsonb || jsonb_build_object('art', id), false)`,
      [JSON.stringify(candidates), slug, JSON.stringify(trace(slug))]);
      assert.deepEqual(accepted.sort(), allowed.sort(), slug);
    }
  });

  await t.test('only active administrator sessions can inspect the selected day', async () => {
    for (const role of ['anon', 'service_role']) await denied(snapshot(baselineDay, role, user()));
    for (const claims of [user(3), user(4), user(5), { session_id: null }, { session_id: id(32) }]) {
      await denied(snapshot(baselineDay, 'authenticated', claims));
    }
    await withChange("UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 minute'",
      () => denied(snapshot(baselineDay)));
    assert.equal(await snapshot(baselineDay, 'authenticated', user(2)), null);
  });

  // A failed attempt must never produce a second request or reserve any spend.
  const noComparison = async () => {
    await exec(compare);
    assert.equal(await requests(), 1);
    assert.ok(await scalar('SELECT NOT EXISTS(TABLE private.autopilot_agency_runs)'));
  };
  await t.test('a comparison requires the original completed seven-brand run and disabled delivery', async () => {
    for (const change of [
      "UPDATE cron.job SET active=true WHERE jobname='trellis-autopilot-delivery'",
      "UPDATE cron.job SET active=false WHERE jobname='trellis-autopilot-discovery'",
      'UPDATE private.autopilot_control SET paused=true',
      "UPDATE private.autopilot_discovery_runs SET status='failed'",
      "UPDATE private.autopilot_discovery_runs SET usage=jsonb_set(usage,'{calls}','8')",
      "UPDATE private.autopilot_discovery_runs SET usage=jsonb_set(usage,'{estimatedMicros}','50000')",
      "UPDATE branches SET is_active=false WHERE slug='rekkrd'",
      "UPDATE branches SET website_url='https://wrong.invalid/' WHERE slug='pera'",
      "UPDATE private.autopilot_discovery_runs SET branches=branches-'rejoice'",
      "DELETE FROM private.autopilot_items WHERE discovered AND brand='frontageiq'",
    ]) await withChange(change, noComparison);
  });
  await exec(compare);
  await exec(compare);
  await exec(discover);
  assert.equal(await requests(), 2);
  const comparisonNonce = await nonce();

  await t.test('only one verified service request can consume a nonce for the comparison', async () => {
    for (const role of ['anon', 'authenticated']) await denied(claim(comparisonNonce, role, { role: 'service_role' }));
    await denied(claim(comparisonNonce, 'service_role', { role: 'authenticated' }));
    await denied(claim('a'.repeat(64)));
    await denied(rpc('autopilot_discovery_claim($1)', [comparisonNonce]));
    await withChange("UPDATE private.autopilot_agency_runs SET expires_at=clock_timestamp()-interval '1 minute'",
      () => denied(claim(comparisonNonce)));
    await noChange(async () => {
      await review('pause', {});
      await review('resume', {});
      await denied(claim(comparisonNonce));
    });
  });
  const comparison = await claim(comparisonNonce);
  const run = comparison.runId;
  await t.test('same-day comparison sees exactly its own brand and dated, scoped history', async () => {
    assert.equal(comparison.mode, 'comparison');
    assert.equal(comparison.day, baselineDay);
    assert.equal(comparison.steps, 5);
    assert.deepEqual(comparison.brands.map(b => b.brand).sort(), slugs);
    for (const { brand, recent } of comparison.brands) {
      const expected = baseline.items.filter(row => row.brand === brand).map(row => row.caption);
      assert.deepEqual(recent.filter(row => row.day === baselineDay).map(row => row.caption).sort(), expected.sort());
      assert.ok(recent.some(row => row.day === '2026-12-30'));
    }
    await denied(claim(comparisonNonce));
    await denied(step(run, 'pera', 1));
    await denied(reserve(id(99)));
    for (const role of ['anon', 'authenticated']) await denied(reserve(run, role, { role: 'service_role' }));
    await withChange("UPDATE branches SET website_url='https://wrong.invalid/' WHERE slug='pera'", () => denied(reserve(run)));
    assert.equal(await reserve(run), true);
    await denied(reserve(run));
    assert.deepEqual(await runUsage(run), usage(35));
  });

  await t.test('one-use stage grants cannot skip steps, cross identities or outlive approval', async () => {
    for (const role of ['anon', 'authenticated']) await denied(step(run, 'pera', 1, role, { role: 'service_role' }));
    await denied(step(run, 'pera', 1, 'service_role', { role: 'authenticated' }));
    await denied(step(run, 'pera-home', 1));
    await denied(step(run, 'pera', 2));
    for (const change of [
      "UPDATE branches SET is_active=false WHERE slug='pera'",
      "UPDATE cron.job SET active=false WHERE jobname='trellis-autopilot-discovery'",
      "UPDATE private.autopilot_agency_runs SET expires_at=clock_timestamp()-interval '1 minute'",
    ]) await withChange(change, () => denied(step(run, 'pera', 1)));
    await noChange(async () => {
      assert.equal(await step(run, 'pera', 1), true);
      await denied(step(run, 'pera', 1));
      await review('pause', {});
      await denied(step(run, 'pera', 2));
      await review('resume', {});
      await denied(step(run, 'pera', 2));
    });
  });

  function reportFor(claimed, edition, issues = []) {
    const topics = claimed.brands.filter(b => !issues.includes(b.brand)).map((b, i) => candidate(b, i, edition));
    const traces = Object.fromEntries(claimed.brands.map(({ brand }) =>
      [brand, issues.includes(brand) ? { hold: 'Insufficient evidence.' } : trace(brand)]));
    return { topics, traces, issues, cost: usage(claimed.steps * topics.length) };
  }
  async function authorize(claimed, topics) {
    for (const { brand } of topics) {
      for (let i = 1; i <= claimed.steps; ++i) assert.equal(await step(claimed.runId, brand, i), true);
      await denied(step(claimed.runId, brand, claimed.steps + 1));
    }
  }
  const report = reportFor(comparison, 2);
  report.traces.rekkrd.art = 'shelf';
  await authorize(comparison, report.topics);
  await t.test('a comparison cannot overspend, misattribute an option or smuggle another brand’s evidence', async () => {
    for (const role of ['anon', 'authenticated']) await denied(finish(run, report, role, { role: 'service_role' }));
    await denied(finish(run, report, 'service_role', { role: 'authenticated' }));
    for (const cost of [usage(36, 10), usage(35, 250001), usage(35, 203001), usage(34),
      { ...report.cost, model: 'unapproved' }]) await invalid(finish(run, { ...report, cost }));
    const [a, b] = report.topics;
    for (const patch of [{ brand: 'pera-home' }, { source: b.source }, { topicId: b.topicId },
      { source: { ...a.source, observedAt: '2026-12-30T18:00:00Z' } }]) {
      await invalid(finish(run, { ...report, topics: [{ ...a, ...patch }, ...report.topics.slice(1)] }));
    }
    for (const patch of [{ idea: 5 }, { draft: -1 }, { idea: 4 }, { score: 101 }, { score: 99 },
      { art: '../another-brand' }, { art: 'seedlings' }]) {
      const traces = { ...report.traces, pera: { ...report.traces.pera, ...patch } };
      await invalid(finish(run, { ...report, traces }));
    }
    for (const stage of ['ideas', 'drafts']) {
      for (const scores of [[84, 84, 84], [100, 64, 100]]) {
        const traces = structuredClone(report.traces);
        traces.pera[stage][0].scores = scores;
        if (stage === 'drafts') traces.pera.score = Math.round(scores.reduce((a, b) => a + b, 0) / 3);
        await invalid(finish(run, { ...report, traces }));
      }
    }
    await invalid(finish(run, { ...report, traces: { ...report.traces, 'pera-home': trace('pera-home') } }));
    await noChange(async () => {
      const topics = report.topics.map(row => row.brand === 'rekkrd'
        ? { ...row, question: originalTopics.find(r => r.brand === 'rekkrd').question.toUpperCase() }
        : row);
      assert.deepEqual(await finish(run, { ...report, topics }), { brands: 6, created: 8 });
      const partial = checkedAgency(baseline, await snapshot(baselineDay));
      assert.match(partial.traces.rekkrd.hold, /repeat/);
      assert.equal(partial.items.length, 8);
    });
    await noChange(async () => { await review('pause', {}); await denied(finish(run, report)); });
    assert.deepEqual(await runUsage(run), usage(35));
    assert.deepEqual(await review('snapshot', {}), baseline);
  });

  await t.test('comparison is visible to reviewers without changing original copy or creating publishable rows', async () => {
    await finish(run, report);
    await denied(finish(run, report));
    await denied(step(run, 'pera', 1));
    await installAgency();
    await exec(compare);
    await exec(discover);
    assert.equal(await requests(), 2);
    const after = checkedAgency(baseline, await snapshot(baselineDay));
    assert.equal(after.mode, 'comparison');
    assert.equal(after.status, 'finished');
    assert.deepEqual(after.usage, usage(35));
    assert.deepEqual(after.traces, report.traces);
    assert.equal(after.items.length, 10);
    assert.ok(snapshotSchema.safeParse({ ...baseline, items: after.items }).success);
    assert.deepEqual(await review('snapshot', {}), baseline);
    const batchState = await batch('snapshot', { day: baselineDay });
    assert.equal(batchState.enabled, false);
    assert.equal(batchState.rows.length, 10);
    for (const row of after.items) {
      assert.ok(!batchState.rows.some(b => b.id === row.id));
      assert.equal(row.card.creativeDirectionId, 'agency:' + report.traces[row.brand].art);
      assert.equal(row.status, 'pending');
    }
    await invalid(review('decide', { id: after.items[0].id, revision: 0, status: 'reviewed' }));
    assert.deepEqual(await scalar('SELECT usage FROM private.autopilot_discovery_runs'), morning);
    assert.equal(after.usage.calls + morning.calls, 42);
    assert.ok(after.usage.estimatedMicros + morning.estimatedMicros <= 250000);
  });

  t.mock.timers.setTime(clock(dailyDay));
  await t.test('the date changes in New York, with no new comparison or repeat spend after a failed request', async () => {
    // UTC midnight is still the original calendar day in New York.
    t.mock.timers.setTime(Date.parse(dailyDay + 'T02:00:00Z'));
    await exec(discover);
    assert.equal(await requests(), 2);
    t.mock.timers.setTime(clock(dailyDay));
    await exec(compare);
    assert.equal(await requests(), 2);
    await withChange(`CREATE OR REPLACE FUNCTION net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer)
      RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated transport failure'; END $$`, async () => {
      await exec(discover);
      await exec(discover);
      assert.equal(await scalar('SELECT status FROM private.autopilot_agency_runs WHERE day=$1', [dailyDay]), 'failed');
      assert.equal((await review('prepare', {})).items.length, 0);
      assert.equal(await requests(), 2);
    });
  });

  await t.test('disabled brands cannot rejoin the sealed request after a change in availability', async () => {
    await withChange("UPDATE branches SET is_active=false WHERE slug='rekkrd'", async () => {
      await exec(discover);
      await exec("UPDATE branches SET is_active=true WHERE slug='rekkrd'");
      const scoped = await claim(await nonce());
      assert.deepEqual(scoped.brands.map(row => row.brand).sort(), slugs.filter(b => b !== 'rekkrd'));
      await reserve(scoped.runId);
      assert.deepEqual(await runUsage(scoped.runId), usage(36));
      await denied(step(scoped.runId, 'rekkrd', 1));
    });
  });
  await exec(discover);
  await exec(discover);
  assert.equal(await requests(), 3);
  const daily = await claim(await nonce());
  const next = daily.runId;
  await t.test('daily discovery reserves 42 calls once and cannot publish, exceed the cap or replay', async () => {
    assert.equal(daily.day, dailyDay);
    assert.equal(daily.mode, 'daily');
    assert.equal(daily.steps, 6);
    assert.deepEqual(daily.brands.map(row => row.brand).sort(), slugs);
    const prior = report.topics.find(row => row.brand === 'rekkrd');
    for (const { brand, recent } of daily.brands) {
      const matched = recent.filter(row => row.question === prior.question);
      assert.equal(matched.length, brand === 'rekkrd' ? 2 : 0);
      assert.ok(matched.every(row => row.day === baselineDay && row.art === 'shelf'));
    }
    assert.equal(await reserve(next), true);
    assert.deepEqual(await runUsage(next), usage(42, 243600));
    await denied(reserve(next));
    await denied(claim(await nonce()));
    await noChange(async () => {
      const full = reportFor(daily, 3);
      await authorize(daily, full.topics);
      for (const cost of [usage(43, 50000), usage(42, 243601), usage(42, 250001)]) {
        await invalid(finish(next, { ...full, cost }));
      }
      await noChange(async () => {
        const topics = full.topics.map(row => row.brand === 'rekkrd'
          ? { ...row, question: prior.question.toUpperCase() } : row);
        assert.deepEqual(await finish(next, { ...full, topics }), { brands: 6, created: 8 });
        const partial = checkedAgency(await review('prepare', {}), await snapshot(dailyDay));
        assert.match(partial.traces.rekkrd.hold, /repeat/);
      });
      await finish(next, full);
      await denied(finish(next, full));
      assert.deepEqual(await runUsage(next), usage(42));
      assert.equal((await review('snapshot', {})).items.length, 10);
      assert.equal((await batch('snapshot', { day: dailyDay })).enabled, false);
    });
    await withChange("UPDATE private.autopilot_agency_runs SET expires_at=clock_timestamp()-interval '1 minute'", async () => {
      await denied(step(next, 'pera', 1));
      await exec(discover);
      assert.equal(await requests(), 3);
      assert.deepEqual(await runUsage(next), usage(42));
      assert.equal((await review('prepare', {})).items.length, 0);
    });
  });

  await t.test('a winner requires its own completed stages, and an unreported authorization keeps its full cost', async () => {
    await noChange(async () => {
      const onlyPera = reportFor(daily, 3, slugs.filter(b => b !== 'pera'));
      await authorize(daily, [{ brand: 'rekkrd' }]);
      await invalid(finish(next, onlyPera));
      const held = reportFor(daily, 3, slugs);
      await finish(next, { ...held, cost: usage(5, 1234) });
      assert.deepEqual(await runUsage(next), usage(6, 1234 + 5800));
      assert.equal((await review('prepare', {})).items.length, 0);
    });
  });

  await t.test('only eligible drafts enter review, and the library cannot replace rejected subjects', async () => {
    const partial = reportFor(daily, 3, ['rejoice', 'frontageiq']);
    await authorize(daily, partial.topics);
    await finish(next, partial);
    await denied(step(next, 'rejoice', 1));
    await exec(discover);
    await exec('SELECT private.autopilot_prepare()');
    const saved = await review('prepare', {});
    assert.ok(snapshotSchema.safeParse(saved).success);
    assert.equal(saved.items.length, 7);
    assert.ok(saved.items.every(row => !partial.issues.includes(row.brand) && row.revision === 0 &&
      row.status === 'pending' && row.card.creativeDirectionId === 'agency:type'));
    const notes = checkedAgency(saved, await snapshot(dailyDay));
    assert.deepEqual(notes.traces, partial.traces);
    assert.deepEqual(notes.items, []);
    assert.deepEqual(notes.usage, usage(30));
    const { id: item } = saved.items[0];
    await review('decide', { id: item, revision: 0, status: 'held' });
    await installAgency();
    const after = await review('prepare', {});
    assert.equal(after.items.length, 7);
    assert.ok(after.items.some(row => row.id === item && row.status === 'held' && row.revision === 1));
    assert.deepEqual((await review('snapshot', { day: baselineDay })).items, baseline.items);
    assert.equal(await requests(), 3);
    assert.ok(await scalar(`SELECT NOT private.autopilot_delivery_enabled()
      AND NOT EXISTS(TABLE private.autopilot_deliveries) AND NOT EXISTS(TABLE public.scheduled_social_posts)`));
  });

  const monday = '2027-01-11';
  const earlierRequests = await requests();
  const otherBrands = slugs.filter(brand => brand !== 'frontageiq');
  const firstProperty = 'topic_frontageiq_fresh_land_269045';
  const propertyFor = async day => (await review('snapshot', { day })).items.find(row => row.brand === 'frontageiq');
  // A missing or blocked property must not turn into a paid fallback.
  async function claimMondayAgency() {
    assert.equal(await requests(), earlierRequests + 1);
    const scope = await scalar(`SELECT jsonb_agg(brand ORDER BY brand) FROM private.autopilot_agency_runs r
      CROSS JOIN LATERAL jsonb_object_keys(r.branches) AS b(brand) WHERE r.day=$1`, [monday]);
    assert.deepEqual(scope, otherBrands);
    const claimed = await claim(await nonce());
    assert.equal(claimed.day, monday);
    assert.deepEqual(claimed.brands.map(row => row.brand).sort(), otherBrands);
    return claimed;
  }

  t.mock.timers.setTime(clock(monday));
  await t.test('the Monday draft requires the original active discovery timer, enabled brand and both pinned sources', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(await scalar("SELECT has_function_privilege($1,'private.autopilot_discover()','EXECUTE')", [role]), false);
    }
    for (const change of [
      "UPDATE cron.job SET active=false WHERE jobname='trellis-autopilot-discovery'",
      "UPDATE cron.job SET schedule='* * * * *' WHERE jobname='trellis-autopilot-discovery'",
      'UPDATE private.autopilot_control SET paused=true',
    ]) await withChange(change, async () => {
      await exec(discover);
      assert.equal(await requests(), earlierRequests);
      assert.equal(await snapshot(monday), null);
      assert.equal(await propertyFor(monday), undefined);
    });
    for (const change of [
      "UPDATE branches SET is_active=false WHERE slug='frontageiq'",
      `UPDATE private.autopilot_sources SET content=(SELECT jsonb_agg(i)
        FROM jsonb_array_elements(content) i WHERE i->>'brand'<>'frontageiq')`,
      `UPDATE private.autopilot_sources SET content=replace(content::text,
        'landman@2bc9021/guide.html:46-80','lantern@2bc9021/guide.html:46-80')::jsonb`,
      `UPDATE private.autopilot_sources SET content=replace(content::text,
        'landman@2bc9021/landing.html:112-113','lantern@2bc9021/landing.html:112-113')::jsonb`,
      `UPDATE private.autopilot_sources SET content=replace(content::text,
        'The feasibility demo distinguishes acreage estimates','Unsupported claim')::jsonb`,
    ]) await withChange(change, async () => {
      await exec(discover);
      assert.equal(await propertyFor(monday), undefined);
      await claimMondayAgency();
    });
  });

  await t.test('a paused Monday is skipped without backfilling the property after resume', async () => {
    await noChange(async () => {
      assert.equal((await review('pause', {})).paused, true);
      await exec(discover);
      assert.equal(await requests(), earlierRequests);
      t.mock.timers.setTime(clock('2027-01-18'));
      assert.equal((await review('resume', {})).paused, false);
      await exec(discover);
      assert.equal(await propertyFor(monday), undefined);
      assert.equal((await propertyFor('2027-01-18')).topicId, 'topic_frontageiq_fresh_land_011133');
    });
  });

  await t.test('a mismatched artwork or parcel link blocks the draft and the replacement agency request', async () => {
    t.mock.timers.setTime(clock(monday));
    for (const altered of [
      land.replaceAll('land-269045', 'land-011133'),
      land.replaceAll('parcel=269045', 'parcel=011133'),
      land.replaceAll('parcel=269045', 'parcel=2690459'),
      land.replaceAll('parcel=269045', 'parcel=269045 https://frontageiq.com/explore/#parcel=011133'),
    ]) {
      assert.notEqual(altered, land);
      await withChange(altered, async () => {
        await exec(discover);
        assert.equal(await propertyFor(monday), undefined);
        await claimMondayAgency();
      });
    }
  });

  await t.test('104 different Monday properties use New York dates across both clock changes and stop without recycling', async () => {
    for (const [instant, day] of [
      ['2027-01-04T10:30:00Z', '2027-01-04'], // Monday before launch
      ['2027-01-12T10:30:00Z', '2027-01-12'], // Tuesday
      ['2027-03-15T03:59:00Z', '2027-03-14'], // Sunday, EDT
      ['2027-11-08T04:59:00Z', '2027-11-07'], // Sunday, EST
      ['2029-01-08T10:30:00Z', '2029-01-08'], // week 105
    ]) await noChange(async () => {
      t.mock.timers.setTime(Date.parse(instant));
      await exec(discover);
      const ordinary = await claim(await nonce());
      assert.equal(ordinary.day, day);
      assert.deepEqual(ordinary.brands.map(row => row.brand).sort(), slugs);
      assert.equal(await propertyFor(day), undefined);
    });
    await noChange(async () => {
      const firstThree = [
        ['269045', 'Crow Road', 'review'],
        ['011133', 'Howard Rd', 'hold'],
        ['033232', 'Hyde Rd', 'size'],
      ];
      for (let week = 1; week <= 104; ++week) {
        const day = new Date(clock(monday) + (week - 1) * 7 * 86_400_000).toISOString().slice(0, 10);
        // One minute after midnight in New York on both transition Mondays.
        const time = week === 10 ? '04:01' : week === 44 ? '05:01' : '10:30';
        t.mock.timers.setTime(Date.parse(day + 'T' + time + ':00Z'));
        await exec(discover);
        // Exercise the signed-in reader's full date, evidence, copy and art checks.
        const { items } = snapshotSchema.parse(await review('snapshot', { day }));
        assert.equal(items.length, 1, day);
        const [item] = items;
        const { parcel } = landCase(week - 1);
        const issue = frontageIssue(week - 1);
        if (week <= firstThree.length) assert.deepEqual([parcel.key, parcel.title, parcel.kind], firstThree[week - 1]);
        assert.match(parcel.key, /^\d{6}$/);
        assert.equal(item.topicId, 'topic_frontageiq_fresh_land_' + parcel.key);
        assert.equal(item.card.creativeDirectionId, 'agency:land-' + parcel.key);
        assert.equal(item.card.statement, issue.headline);
        assert.equal(item.caption, issue.caption);
        assert.equal(item.question, issue.question);
        assert.deepEqual(item.source, {
          title: 'Parcel review', path: 'landman@2bc9021/landing.html:112-113',
          evidence: issue.evidence, url: BRAND_SITES.frontageiq, observedAt: new Date().toISOString(),
        });
        assert.ok(item.caption.includes('https://frontageiq.com/explore/#parcel=' + parcel.key), day);
        if (parcel.kind === 'review') {
          assert.match(item.source.evidence, /Preliminary layout/);
          assert.match(item.caption, /&case=/);
        } else {
          assert.match(item.source.evidence, parcel.kind === 'hold' ? /On hold/ : /Size estimate only/);
          assert.match(item.caption, parcel.kind === 'hold' ? /On hold\./ : /Size only\./);
          assert.doesNotMatch(item.caption, /&case=|\$\d/);
        }
        assert.ok(await scalar(`SELECT count(*)=1 AND bool_and(i.brand='frontageiq' AND b.slug=i.brand
          AND i.channel='facebook' AND i.discovered AND i.status='pending' AND i.revision=0 AND i.topic_id=$2)
          FROM private.autopilot_items i JOIN branches b ON b.id=i.branch_id WHERE i.day=$1`,
        [day, item.topicId]), day);
      }
      assert.ok(await scalar(`SELECT count(*)=104 AND count(DISTINCT topic_id)=104
        AND count(DISTINCT question)=104 AND count(DISTINCT caption)=104
        FROM private.autopilot_items WHERE day >= $1`, [monday]));
      assert.ok(await scalar(`SELECT NOT private.autopilot_delivery_enabled()
        AND NOT EXISTS(TABLE private.autopilot_deliveries) AND NOT EXISTS(TABLE public.scheduled_social_posts)`));
    });
  });

  t.mock.timers.setTime(clock(monday));
  await t.test('a property alone needs no agency request and respects prior FrontageIQ questions', async () => {
    let question;
    await withChange("UPDATE branches SET is_active=false WHERE slug<>'frontageiq'", async () => {
      await exec(discover);
      await exec(discover);
      const property = await propertyFor(monday);
      assert.equal(property.topicId, firstProperty);
      question = property.question;
      assert.equal(await snapshot(monday), null);
      assert.equal(await requests(), earlierRequests);
    });
    for (const brand of ['frontageiq', 'pera']) await noChange(async () => {
      assert.ok(await scalar(`UPDATE private.autopilot_items SET question=upper($1)
        WHERE day=$2 AND brand=$3 RETURNING true`, [question, baselineDay, brand]));
      await exec(discover);
      assert.equal((await propertyFor(monday))?.topicId, brand === 'frontageiq' ? undefined : firstProperty);
      await claimMondayAgency();
    });
  });

  await t.test('a held property on another day blocks the same parcel even when the copy differs', async () => {
    await noChange(async () => {
      const prior = await propertyFor(baselineDay);
      assert.notEqual(prior.question, frontageIssue(0).question);
      await review('decide', { id: prior.id, revision: prior.revision, status: 'held' });
      assert.ok(await scalar(`UPDATE private.autopilot_items SET topic_id=$1,
        card=jsonb_set(card,'{id}',to_jsonb($1::text || '_facebook'))
        WHERE id=$2 AND status='held' RETURNING true`, [firstProperty, prior.id]));
      await exec(discover);
      await exec(discover);
      assert.equal(await propertyFor(monday), undefined);
      await claimMondayAgency();
      assert.ok(await scalar(`SELECT count(*)=1 AND bool_and(day=$2 AND status='held')
        FROM private.autopilot_items WHERE topic_id=$1`, [firstProperty, baselineDay]));
    });
  });

  await t.test('manual Monday preparation keeps pending and held drafts without triggering a FrontageIQ fallback', async () => {
    for (const held of [false, true]) await noChange(async () => {
      const manual = (await review('prepare', {})).items.find(i => i.brand === 'frontageiq');
      if (held) await review('decide', { id: manual.id, revision: 0, status: 'held' });
      await exec(discover);
      await claimMondayAgency();
      const preserved = (await review('prepare', {})).items.filter(i => i.brand === 'frontageiq');
      assert.deepEqual(preserved, [held ? { ...manual, status: 'held', revision: 1 } : manual]);
    });
  });

  await t.test('the existing timer queues one review draft before reserving only six brands of model work', async () => {
    await exec(discover);
    await exec(discover);
    const saved = snapshotSchema.parse(await review('prepare', {}));
    assert.equal(saved.items.length, 1);
    const [property] = saved.items;
    assert.equal(property.topicId, firstProperty);
    assert.equal(property.source.url, 'https://frontageiq.com/');
    assert.equal(property.card.creativeDirectionId, 'agency:land-269045');
    assert.match(property.caption, /Crow Road/);
    const agencyDay = await claimMondayAgency();
    assert.equal(await runUsage(agencyDay.runId), null);
    await reserve(agencyDay.runId);
    await denied(step(agencyDay.runId, 'frontageiq', 1));
    assert.deepEqual(await runUsage(agencyDay.runId), usage(36, 208800));
    const full = reportFor(agencyDay, 4);
    await authorize(agencyDay, full.topics);
    await invalid(finish(agencyDay.runId, { ...full, cost: usage(37) }));
    await invalid(finish(agencyDay.runId, { ...full, traces: { ...full.traces, frontageiq: trace('frontageiq') } }));
    assert.deepEqual(await finish(agencyDay.runId, full), { brands: 6, created: 9 });
    const combined = snapshotSchema.parse(await review('prepare', {}));
    assert.equal(combined.items.length, 10);
    const notes = checkedAgency(combined, await snapshot(monday));
    assert.deepEqual(notes.traces, full.traces);
    assert.deepEqual(notes.usage, usage(36, 208800));
    assert.deepEqual(await propertyFor(monday), property);
    assert.ok(await scalar(`SELECT count(*)=1 AND sum(created_count)=1 FROM private.autopilot_audit
      WHERE action='prepare' AND day=$1`, [monday]));
  });

  await t.test('a held property survives reinstallation and retries, stays out of delivery and only enters its own history', async () => {
    const property = await propertyFor(monday);
    await review('decide', { id: property.id, revision: 0, status: 'held' });
    await installAgency();
    await exec(discover);
    const after = await review('prepare', {});
    assert.deepEqual(after.history[0], { day: monday, total: 10, reviewed: 0, held: 1 });
    assert.deepEqual(await propertyFor(monday), { ...property, status: 'held', revision: 1 });
    assert.equal(await requests(), earlierRequests + 1);
    const queue = await batch('snapshot', { day: monday });
    assert.equal(queue.enabled, false);
    const row = queue.rows.find(r => r.id === property.id);
    assert.equal(row.state, 'blocked');
    assert.equal(row.pin, null);
    assert.match(row.reason, /hold/i);
    t.mock.timers.setTime(clock('2027-01-12'));
    await exec(discover);
    const tomorrow = await claim(await nonce());
    assert.deepEqual(tomorrow.brands.map(row => row.brand).sort(), slugs);
    for (const { brand, recent } of tomorrow.brands) {
      const prior = recent.filter(r => r.day === monday && r.caption === property.caption);
      assert.equal(prior.length, brand === 'frontageiq' ? 1 : 0);
      if (brand === 'frontageiq') {
        assert.equal(prior[0].url, property.source.url);
        assert.equal('agency:' + prior[0].art, property.card.creativeDirectionId);
      }
    }
    const ordinary = reportFor(tomorrow, 5);
    await reserve(tomorrow.runId);
    await authorize(tomorrow, ordinary.topics);
    // An ordinary worker cannot issue a reserved parcel topic or borrow its artwork.
    await invalid(finish(tomorrow.runId, { ...ordinary, topics: ordinary.topics.map(topic =>
      topic.brand === 'frontageiq' ? { ...topic, topicId: property.topicId } : topic) }));
    await invalid(finish(tomorrow.runId, { ...ordinary, traces: {
      ...ordinary.traces, frontageiq: { ...ordinary.traces.frontageiq, art: 'land-269045' },
    } }));
    assert.deepEqual(await finish(tomorrow.runId, ordinary), { brands: 7, created: 10 });
    const tuesday = snapshotSchema.parse(await review('snapshot', {}));
    assert.equal(tuesday.items.find(i => i.brand === 'frontageiq').card.creativeDirectionId, 'agency:type');
    assert.deepEqual(checkedAgency(tuesday, await snapshot(tuesday.day)).traces, ordinary.traces);
    assert.ok(await scalar(`SELECT NOT private.autopilot_delivery_enabled()
      AND NOT EXISTS(TABLE private.autopilot_deliveries) AND NOT EXISTS(TABLE public.scheduled_social_posts)`));
  });
});
