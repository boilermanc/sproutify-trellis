// The network extension is a local table insert. No scheduler, model,
// external database or provider is started by these tests.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { seedSql } from '../scripts/autopilot/seed.ts';
import { REVIEW_BRANDS, reviewOrigin, snapshotSchema } from '../services/autopilot/review.ts';
import { BRAND_SITES, isDiscoveryUrl } from '../services/autopilot/discoverySources.ts';

const require = createRequire(process.env.PGLITE_MODULE
  ? resolve(process.env.PGLITE_MODULE, 'package.json') : import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const paired = ['atlurbanfarms', 'rekkrd', 'rejoice'];
const brands = [...paired, 'frontageiq', '247-morning-brief', 'sweetwater-technology', 'pera'];
const usage = { calls: 7, estimatedMicros: 30000, model: 'gemini-3.1-flash-lite' };
const job = 'trellis-autopilot-discovery';
const command = 'SELECT private.autopilot_discover()';
const toggle = active => `SELECT cron.alter_job(jobid, active := ${active}) FROM cron.job WHERE jobname='${job}'`;
const deliveries = [
  'public.scheduled_social_posts', 'public.social_credentials', 'public.marketing_task_queue',
  'private.meta_bindings', 'private.meta_attempts', 'private.meta_publish_grants', 'private.meta_facebook_dispatches',
];

// Do not include SQL, drafts, request details or even fixture nonces in errors.
async function checked(request) {
  try { return await request; }
  catch (e) {
    throw Object.assign(new Error('SQL error ' + e.code + ' at position ' + (e.position || 'unknown')), { code: e.code });
  }
}

function candidate({ brand, sources }, index) {
  return {
    brand, topicId: 'topic_' + brand + '_fresh_' + (index+1).toString(16).padStart(16,'0'),
    question: 'What would you add to a practice checklist for ' + REVIEW_BRANDS[brand] + '?',
    answer: 'For this synthetic ' + brand + ' draft, choose one detail to verify before sharing the checklist with a colleague.',
    headline: 'A practice checklist ' + (index+1),
    ...(paired.includes(brand) && { instagram: 'A separate synthetic ' + brand + ' exercise for checking a draft before review.' }),
    source: { ...sources[0], evidence: sources[0].evidence + ' Additional context.',
      url: BRAND_SITES[brand], observedAt: new Date().toISOString() },
  };
}

test('daily discovery upgrades the review-only Hub and isolates each source request', async t => {
  const db = await PGlite.create('memory://', { extensions: { pgcrypto } });
  t.after(() => db.close());
  const exec = sql => checked(db.exec(sql));
  const scalar = async (sql, args = []) => Object.values((await checked(db.query(sql, args))).rows[0])[0];
  const master = await readFile(new URL('../constants.ts', import.meta.url), 'utf8');
  const migration = async name => {
    const path = master.match(new RegExp("import " + name + " from '\\./supabase/migrations/(\\d+_autopilot_\\w+\\.sql)\\?raw'"));
    assert.ok(path && master.includes('${' + name + '}'));
    return readFile(new URL('../supabase/migrations/' + path[1], import.meta.url), 'utf8');
  };
  const daily = await migration('AUTOPILOT_REVIEW_SQL');
  const discovery = await migration('AUTOPILOT_DISCOVERY_SQL');
  assert.ok(master.indexOf('${AUTOPILOT_REVIEW_SQL}') < master.indexOf('${AUTOPILOT_DISCOVERY_SQL}'));
  const seed = seedSql();
  // Same branch, session and cron shape as the daily review migration tests.
  await exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE SCHEMA private;
    GRANT USAGE ON SCHEMA auth,private TO anon,authenticated,service_role;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
    CREATE TABLE auth.sessions (id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);
    CREATE TABLE public.trellis_users (id uuid PRIMARY KEY,auth_user_id uuid UNIQUE,role text,status text);
    CREATE TABLE public.branches (id uuid PRIMARY KEY,slug text UNIQUE,name text,is_active boolean,website_url text);
    INSERT INTO public.trellis_users VALUES ('${id(1)}','${id(11)}','owner','active');
    INSERT INTO auth.sessions VALUES ('${id(21)}','${id(11)}',NULL);
    CREATE SCHEMA cron;
    CREATE TABLE cron.job (jobid bigint GENERATED ALWAYS AS IDENTITY,jobname text,schedule text,command text,
      username text DEFAULT current_user,database text DEFAULT current_database(),active boolean DEFAULT true);
    CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO cron.job(jobname,schedule,command) VALUES ($1,$2,$3) RETURNING jobid $$;
    CREATE FUNCTION cron.alter_job(job_id bigint,active boolean) RETURNS void LANGUAGE sql AS $$
      UPDATE cron.job SET active=$2 WHERE jobid=$1 $$;
    CREATE SCHEMA net;
    CREATE TABLE net.captured (id bigint GENERATED ALWAYS AS IDENTITY,url text,body jsonb,headers jsonb);
    CREATE FUNCTION net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer)
      RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.captured(url,body,headers) VALUES ($1,$2,$3) RETURNING id $$;
    CREATE FUNCTION private.deny_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Unexpected delivery write'; END $$;
    BEGIN;
    SET LOCAL cron.timezone='UTC';
  `);
  for (const table of deliveries) await exec(`
    CREATE TABLE ${table} (id uuid PRIMARY KEY);
    CREATE TRIGGER deny_delivery BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION private.deny_delivery()`);
  for (const [i, slug] of [...brands, 'pera-home', 'other'].entries()) {
    await scalar('INSERT INTO branches VALUES ($1,$2,$3,true,$4) RETURNING true',
      [id(40+i), slug, REVIEW_BRANDS[slug] ?? slug, BRAND_SITES[slug] ?? 'https://example.invalid']);
  }

  async function rpc(query, params, role = 'service_role', jwtRole = role) {
    assert.ok(['anon','authenticated','service_role'].includes(role));
    await exec('SAVEPOINT caller; SET LOCAL ROLE ' + role);
    try {
      await scalar("SELECT set_config('request.jwt.claims',$1,true)",
        [JSON.stringify({ role: jwtRole, ...(role === 'authenticated' && { sub: id(11), session_id: id(21) }) })]);
      const result = await scalar(query, params);
      await exec("RESET ROLE; SET LOCAL request.jwt.claims=''; RELEASE caller");
      return result;
    } catch (error) {
      await exec('ROLLBACK TO caller; RELEASE caller');
      throw error;
    }
  }
  async function fixture(change, probe) {
    await exec('SAVEPOINT fixture');
    try { await exec(change); await probe(); }
    finally { await exec('ROLLBACK TO fixture; RELEASE fixture'); }
  }
  const reject = (request, code = '42501') => assert.rejects(request, { code });
  const review = async (action = 'snapshot', data = {}) => {
    const response = await rpc('SELECT public.autopilot_review($1,$2)', [action,data], 'authenticated');
    const parsed = snapshotSchema.safeParse(response);
    assert.ok(parsed.success, 'Invalid snapshot after ' + action);
    return parsed.data;
  };
  const claim = (nonce, ...roles) => rpc('SELECT public.autopilot_discovery_claim($1)', [nonce], ...roles);
  const reserve = (run, ...roles) => rpc('SELECT public.autopilot_discovery_reserve($1)', [run], ...roles);
  const finish = (run, topics, issues = [], cost = usage, ...roles) => rpc(
    'SELECT public.autopilot_discovery_finish($1,$2::text::jsonb,$3::text::jsonb,$4::text::jsonb)',
    [run, JSON.stringify(topics), JSON.stringify(issues), JSON.stringify(cost)], ...roles);
  const requestCount = () => scalar('SELECT count(*)::int FROM net.captured');
  await exec(daily);
  await exec(seed);
  const original = await review();
  assert.equal(original.items.length, 10);
  for (const [i, status] of ['held','reviewed'].entries()) {
    await review('decide', { id: original.items[i].id, revision: 0, status });
  }
  await exec('CREATE TEMP TABLE baseline AS TABLE private.autopilot_items');
  const preserved = async () => assert.ok(await scalar(`SELECT NOT EXISTS (
    SELECT FROM baseline b LEFT JOIN private.autopilot_items c ON c.id=b.id
    WHERE c.id IS NULL OR NOT (to_jsonb(c) @> to_jsonb(b)))`));

  await t.test('the timer needs activation, preserves decisions on replay and rejects collisions', async () => {
    await exec(discovery);
    await exec(discovery);
    assert.ok(await scalar(`SELECT count(*)=2 AND count(*) FILTER (WHERE jobname=$1 AND command=$2
      AND schedule='30 10 * * *' AND NOT active)=1 AND count(*) FILTER (WHERE jobname='trellis-autopilot-daily-review'
      AND schedule='0 11 * * *' AND active)=1 FROM cron.job`, [job, command]));
    await exec(command);
    assert.equal(await requestCount(), 0);
    await exec(toggle(true));
    await exec(discovery);
    assert.ok(await scalar('SELECT active FROM cron.job WHERE jobname=$1', [job]));
    for (const edit of ["command='SELECT 2'", "schedule='0 10 * * *'", "username='other'", "database='other'"]) {
      await fixture(`UPDATE cron.job SET ${edit} WHERE jobname='${job}'`, () => reject(exec(discovery), 'P0001'));
    }
    assert.equal(await requestCount(), 0);
    await preserved();
  });

  const nonce = () => scalar("SELECT headers->>'x-trellis-discovery' FROM net.captured ORDER BY id DESC LIMIT 1");
  const runState = () => scalar('SELECT status FROM private.autopilot_discovery_runs ORDER BY day DESC LIMIT 1');
  await t.test('worker, review and SQL agree on each brand’s exact source routes', async () => {
    const links = {
      atlurbanfarms: 'https://api.weather.gov/gridpoints/FFC/51,87/forecast#2026-12-30',
      rekkrd: 'https://craftrecordings.com/blogs/news/offline-fixture',
      rejoice: 'https://aa.usno.navy.mil/api/rstt/oneday?date=2026-12-30&coords=33.749,-84.388&tz=-5&dst=true',
      frontageiq: 'https://geo.forsythco.com/gis3/rest/services/Public_EnerGovPlans/Building_Permits/FeatureServer/0#2026-12-01',
      '247-morning-brief': 'https://api.weather.gov/gridpoints/FFC/51,99/forecast/hourly#2026-12-30',
      'sweetwater-technology': 'https://workspaceupdates.googleblog.com/2026/12/offline-fixture.html',
      pera: 'https://blogs.loc.gov/folklife/2026/12/offline-fixture/',
    };
    for (const [i, brand] of brands.entries()) {
      const valid = links[brand];
      const crossed = links[brands[(i+1) % brands.length]];
      for (const [link, expected] of [[valid, true], [crossed, false], [valid+'?redirect=other', false]]) {
        assert.equal(isDiscoveryUrl(brand, link), expected);
        assert.equal(await scalar('SELECT private.autopilot_discovery_url($1,$2)', [brand,link]), expected);
      }
    }
  });

  await t.test('pause, absent sources and disabled branches cannot authorize a request for another brand', async () => {
    await review('pause');
    await exec(command);
    assert.equal(await requestCount(), 0);
    await review('resume');
    await fixture('DELETE FROM private.autopilot_sources', async () => {
      await exec(command);
      assert.equal(await requestCount(), 0);
    });
    await fixture(`UPDATE branches SET is_active=false WHERE slug='rekkrd';
      UPDATE branches SET website_url='https://hellopera.com.example.org/' WHERE slug='pera';
      UPDATE branches SET slug='removed' WHERE slug='atlurbanfarms'`, async () => {
      await exec(command);
      // Re-enabling a brand between request and claim cannot widen the sealed scope.
      await exec(`UPDATE branches SET is_active=true WHERE slug='rekkrd';
        UPDATE branches SET website_url='https://hellopera.com/' WHERE slug='pera';
        UPDATE branches SET slug='atlurbanfarms' WHERE slug='removed'`);
      const filtered = await claim(await nonce());
      const scope = ['rejoice','frontageiq','247-morning-brief','sweetwater-technology'];
      assert.deepEqual(filtered.brands.map(row => row.brand).sort(), scope.sort());
      assert.equal(await reserve(filtered.runId), true);
      await reject(finish(filtered.runId, [], scope, { ...usage, calls: 5, estimatedMicros: 10000 }), '22023');
    });
    await fixture(`CREATE OR REPLACE FUNCTION net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer)
      RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated transport failure'; END $$`, async () => {
      await exec(command);
      await exec(command);
      assert.equal(await runState(), 'failed');
      assert.equal(await scalar('SELECT count(*)::int FROM private.autopilot_discovery_runs'), 1);
      const { notices } = await review('prepare');
      assert.equal(notices.filter(notice => notice.startsWith('Discovery did not finish')).length, 1);
    });
    assert.equal(await requestCount(), 0);
  });

  await t.test('a single short-lived nonce is sent only to the discovery worker with no bearer, API key or drafts', async () => {
    // Check the extension-backed path too, after exercising the UUID fallback above.
    await exec('CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions');
    for (const role of ['anon','authenticated','service_role']) {
      assert.equal(await scalar(`SELECT has_table_privilege($1,'private.autopilot_discovery_runs',
        'SELECT,INSERT,UPDATE,DELETE')`, [role]), false);
      for (const fn of ['private.autopilot_discover()', 'private.autopilot_discovery_brands()',
        'private.autopilot_discovery_claimed(uuid)']) {
        assert.equal(await scalar("SELECT has_function_privilege($1,$2::text,'EXECUTE')", [role, fn]), false);
      }
    }
    await exec(command);
    await exec(command);
    assert.equal(await requestCount(), 1);
    await reject(reserve(await scalar('SELECT id FROM private.autopilot_discovery_runs')));
    const value = await nonce();
    assert.ok(/^[a-f0-9]{64}$/.test(value));
    assert.ok(await scalar(`SELECT url='https://horvjqqifgrzxesuxtfm.supabase.co/functions/v1/autopilot-discovery'
      AND body='{}'::jsonb AND headers=jsonb_build_object('Content-Type','application/json','x-trellis-discovery',$1::text)
      FROM net.captured`, [value]));
    assert.ok(await scalar(`SELECT status='requested' AND nonce_hash=sha256(convert_to($1,'UTF8'))
      AND NOT (to_jsonb(r)::text LIKE '%'||$1||'%') AND expires_at>requested_at
      AND expires_at<=requested_at+interval '6 minutes' FROM private.autopilot_discovery_runs r`, [value]));
    for (const role of ['anon','authenticated']) await reject(claim(value, role, 'service_role'));
    await reject(claim(value, 'service_role', 'authenticated'));
    await reject(claim('invalid'));
    await reject(claim('0'.repeat(64)));
    await fixture(toggle(false), () => reject(claim(value)));
    await fixture(`UPDATE branches SET is_active=false WHERE slug='frontageiq';
      UPDATE branches SET slug='former' WHERE slug='pera';
      INSERT INTO branches VALUES (gen_random_uuid(),'pera','Pera',true,'https://hellopera.com/')`, async () => {
      const narrowed = await claim(value);
      assert.deepEqual(narrowed.brands.map(row => row.brand).sort(),
        brands.filter(b => !['frontageiq','pera'].includes(b)).sort());
    });
    await fixture(`UPDATE private.autopilot_discovery_runs SET expires_at=clock_timestamp()+interval '30 seconds'`, async () => {
      await claim(value);
      assert.ok(await scalar(`SELECT expires_at BETWEEN claimed_at+interval '299 seconds'
        AND claimed_at+interval '301 seconds' FROM private.autopilot_discovery_runs`));
    });
    await fixture('SELECT 1', async () => {
      await review('pause');
      await reject(claim(value));
      await review('resume');
      await reject(claim(value));
      await exec(command);
      assert.equal(await requestCount(), 1);
    });
    await fixture(`UPDATE private.autopilot_discovery_runs SET requested_at=clock_timestamp()-interval '10 minutes',
      expires_at=clock_timestamp()-interval '5 minutes'`, async () => {
      await reject(claim(value));
      await exec(command);
      assert.equal(await requestCount(), 1);
    });
    assert.equal(await runState(), 'requested');
  });
  const value = await nonce();
  const claimed = await claim(value);
  const run = claimed.runId;
  const topics = claimed.brands.map(candidate);

  await t.test('only one service claim can retrieve the approved sources and recent history', async () => {
    assert.equal(claimed.day, original.day);
    assert.deepEqual(claimed.brands.map(row => row.brand).sort(), [...brands].sort());
    for (const row of claimed.brands) {
      assert.ok(row.sources.length > 0);
      const expected = original.items.filter(item => item.brand === row.brand).map(item => item.caption);
      assert.ok(row.recent.length === expected.length && row.recent.every(item => expected.includes(item.caption)));
    }
    assert.ok(await scalar("SELECT status='claimed' AND nonce_hash IS NULL FROM private.autopilot_discovery_runs"));
    await reject(claim(value));
    await exec(command);
    assert.equal(await requestCount(), 1);
    await preserved();
  });

  await t.test('each live claim can reserve a single bounded budget, while zero-cost fallback needs none', async () => {
    for (const role of ['anon','authenticated']) await reject(reserve(run, role, 'service_role'));
    await reject(reserve(run, 'service_role', 'authenticated'));
    await reject(reserve(id(98)));
    await reject(finish(run, topics));
    await fixture('SELECT 1', async () => {
      assert.deepEqual(await finish(run, [], brands, { ...usage, calls: 0, estimatedMicros: 0 }),
        { created: 0, brands: 0 });
      await reject(reserve(run));
    });
    await fixture('SELECT 1', async () => {
      await review('pause');
      await reject(reserve(run));
      await review('resume');
      await reject(reserve(run));
    });
    for (const change of [
      toggle(false), "UPDATE branches SET is_active=false WHERE slug='frontageiq'",
      "UPDATE branches SET website_url='https://example.invalid/' WHERE slug='pera'",
      "UPDATE private.autopilot_discovery_runs SET expires_at=clock_timestamp()-interval '1 minute'",
    ]) await fixture(change, () => reject(reserve(run)));
    assert.equal(await reserve(run), true);
    await reject(reserve(run));
    assert.deepEqual(await scalar('SELECT usage FROM private.autopilot_discovery_runs WHERE id=$1', [run]),
      { ...usage, estimatedMicros: 35000 });
  });

  await t.test('only an authorized service with a live claim and unchanged branches may finish', async () => {
    for (const role of ['anon','authenticated']) await reject(finish(run, topics, [], usage, role, 'service_role'));
    await reject(finish(run, topics, [], usage, 'service_role', 'authenticated'));
    await reject(finish(id(98), topics));
    await fixture(toggle(false), () => reject(finish(run, topics)));
    await fixture('SELECT 1', async () => {
      await review('pause');
      await reject(finish(run, topics));
      await review('resume');
      await reject(finish(run, topics));
    });
    await fixture("UPDATE private.autopilot_discovery_runs SET expires_at=clock_timestamp()-interval '1 minute'",
      () => reject(finish(run, topics)));
    for (const change of [
      "UPDATE branches SET is_active=false WHERE slug='frontageiq'",
      "UPDATE branches SET website_url='https://example.invalid/' WHERE slug='pera'",
      `UPDATE branches SET slug='old' WHERE slug='rekkrd';
        INSERT INTO branches(id,slug,name,is_active) VALUES (gen_random_uuid(),'rekkrd','Rekkrd',true)`,
    ]) await fixture(change, () => reject(finish(run, topics)));
    assert.equal(await runState(), 'claimed');
    await preserved();
  });

  await t.test('invalid budgets, crossed identities and duplicate topics cannot partially commit', async () => {
    for (const patch of [{ calls: 8 }, { calls: -1 }, { estimatedMicros: 250001 }, { model: 'unapproved' },
      { estimatedMicros: 35001 }, { calls: 1, estimatedMicros: 5001 }]) {
      await reject(finish(run, topics, [], { ...usage, ...patch }), '22023');
    }
    const [a,b] = topics;
    const old = original.items.find(item => item.brand === a.brand);
    for (const edit of [
      { brand: 'pera-home' }, { topicId: b.topicId }, { source: b.source },
      { question: old.question.toUpperCase().replaceAll(' ', '  ') }, { headline: old.card.statement },
      { source: { ...a.source, path: b.source.path } }, { source: { ...a.source, evidence: 'unverified' } },
      { source: { ...a.source, url: 'http://example.invalid/' } }, { source: { ...a.source, url: b.source.url } },
    ]) await fixture('SELECT 1', () => reject(finish(run, [{ ...a, ...edit }, ...topics.slice(1)]), '22023'));
    await reject(finish(run, [...topics, a]), '22023');
    await reject(finish(run, topics, ['pera-home']), '22023');
    assert.equal((await review()).items.length, 10);
    assert.equal(await runState(), 'claimed');
    await preserved();
  });

  await t.test('one completed run adds ten fresh drafts alongside ten unchanged library drafts', async () => {
    const result = await finish(run, topics);
    assert.deepEqual(result, { created: 10, brands: 7 });
    await reject(finish(run, topics));
    await exec(command);
    assert.equal(await requestCount(), 1);
    const current = await review('prepare');
    assert.equal(current.items.length, 20);
    assert.deepEqual(current.history, [{ day: original.day, total: 20, held: 1, reviewed: 1 }]);
    for (const topic of topics) {
      const items = current.items.filter(row => row.brand === topic.brand && reviewOrigin(row) === 'fresh');
      assert.deepEqual(items.map(row => row.channel).sort(),
        paired.includes(topic.brand) ? ['facebook','instagram'] : ['facebook']);
      assert.ok(items.every(row => row.topicId === topic.topicId && row.source.url === topic.source.url
        && row.card.statement === topic.headline && row.status === 'pending' && row.revision === 0));
    }
    assert.ok(await scalar(`SELECT status='finished' AND created_count=10 AND usage=$1::jsonb
      FROM private.autopilot_discovery_runs WHERE id=$2`, [usage, run]));
    const fresh = current.items.find(item => reviewOrigin(item) === 'fresh');
    await review('decide', { id: fresh.id, revision: 0, status: 'held' });
    await preserved();
    await exec(daily);
    await exec(discovery);
    await exec(seed);
    await exec(command);
    const after = await review();
    assert.equal(after.items.length, 20);
    assert.ok(after.items.some(row => row.id === fresh.id && row.status === 'held' && row.revision === 1));
    assert.equal(await requestCount(), 1);
    await preserved();
    for (const table of deliveries) assert.ok(await scalar(`SELECT NOT EXISTS (TABLE ${table})`));
  });

  // Only the New York date changes. Leases keep using the real clock.
  async function advance(days) {
    const day = "(clock_timestamp() AT TIME ZONE 'America/New_York')::date";
    const date = `('${original.day}'::date + ${days})`;
    await exec(daily.replaceAll(day, date));
    await exec(discovery.replaceAll(day, date));
    await exec(command);
  }

  await t.test('the next timer skips repeats and the library covers brands missing a fresh topic', async () => {
    await advance(1);
    assert.equal(await requestCount(), 2);
    await reject(claim(value));
    await fixture(`UPDATE private.autopilot_discovery_runs SET expires_at=clock_timestamp()-interval '1 minute'
      WHERE status='requested'`, async () => {
      await reject(claim(await nonce()));
      const fallback = await review('prepare');
      assert.equal(fallback.items.length, 10);
      assert.ok(fallback.items.every(row => reviewOrigin(row) === 'library'));
      assert.equal(fallback.notices.filter(notice => notice.startsWith('Discovery did not finish')).length, 1);
    });
    const next = await claim(await nonce());
    assert.notEqual(next.day, original.day);
    assert.equal(await reserve(next.runId), true);
    await fixture('SELECT 1', async () => {
      assert.deepEqual(await finish(next.runId, topics), { created: 0, brands: 0 });
      const fallback = await review('prepare');
      assert.equal(fallback.items.length, 10);
      assert.ok(fallback.items.every(row => reviewOrigin(row) === 'library'));
      await reject(finish(next.runId, topics));
    });
    const pera = next.brands.find(row => row.brand === 'pera');
    const issues = brands.filter(brand => brand !== 'pera');
    const topic = { ...candidate(pera, 42), question: 'Which practice story will you bring to the table?',
      answer: 'Choose a familiar object and use its story as a starting point for this synthetic Pera exercise.',
      headline: 'A second practice story' };
    const result = await finish(next.runId, [topic], issues, { ...usage, calls: 1, estimatedMicros: 4000 });
    assert.deepEqual(result, { created: 1, brands: 1 });
    await exec('SELECT private.autopilot_prepare()');
    const current = await review('prepare');
    assert.equal(current.items.length, 10);
    assert.ok(current.items.every(row => (row.brand === 'pera') === (reviewOrigin(row) === 'fresh')));
    const notices = current.notices.filter(notice => notice.startsWith('No fresh draft for '));
    assert.equal(notices.length, 1);
    assert.ok(issues.every(brand => notices[0].includes(brand)) && !notices[0].includes('pera'));
    const yesterday = await review('snapshot', { day: original.day });
    assert.equal(yesterday.items.length, 20);
    await preserved();
    for (const table of deliveries) assert.ok(await scalar(`SELECT NOT EXISTS (TABLE ${table})`));
  });
  await t.test('duplicates older than the 90-day worker history do not discard other brands', async () => {
    await advance(92);
    const later = await claim(await nonce());
    assert.ok(later.brands.every(row => row.recent.length === 0));
    assert.equal(await reserve(later.runId), true);
    const mixed = topics.map(topic => topic.brand === 'pera' ? {
      ...topic, topicId: 'topic_pera_fresh_1234567890abcdef',
      question: 'How might a practice session begin with an ordinary photograph?',
      answer: 'Pick a photo, then describe the moment just before the camera clicked for this synthetic exercise.',
      headline: 'A photo and the moment before',
    } : topic);
    assert.deepEqual(await finish(later.runId, mixed), { created: 1, brands: 1 });
    const current = await review('prepare');
    assert.equal(current.items.length, 10);
    assert.deepEqual(current.items.filter(row => reviewOrigin(row) === 'fresh').map(row => row.brand), ['pera']);
    assert.deepEqual((await scalar('SELECT issues FROM private.autopilot_discovery_runs WHERE id=$1',
      [later.runId])).sort(), brands.filter(brand => brand !== 'pera').sort());
    await preserved();
    for (const table of deliveries) assert.ok(await scalar(`SELECT NOT EXISTS (TABLE ${table})`));
  });
  await exec('ROLLBACK');
});
