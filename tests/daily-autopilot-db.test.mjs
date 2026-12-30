// A disposable Hub with synthetic staff, branches and cron metadata. No timer
// runs, no database URL is accepted and no provider credentials are involved.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { seedSql, sourcePack } from '../scripts/autopilot/seed.ts';
import { REVIEW_BRANDS, snapshotSchema } from '../services/autopilot/review.ts';

const require = createRequire(process.env.PGLITE_MODULE
  ? resolve(process.env.PGLITE_MODULE, 'package.json') : import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const owner = { sub: id(11), session_id: id(21) };
const admin = { sub: id(12), session_id: id(22) };
const paired = ['atlurbanfarms', 'rekkrd', 'rejoice'];
const brands = [...paired, 'frontageiq', '247-morning-brief', 'sweetwater-technology', 'pera'];
const job = 'trellis-autopilot-daily-review';
const command = 'SELECT private.autopilot_prepare()';
const protectedTables = [
  'public.scheduled_social_posts', 'public.social_credentials', 'public.marketing_task_queue',
  'private.meta_bindings', 'private.meta_attempts', 'private.meta_publish_grants', 'private.meta_facebook_dispatches',
];

// Never echo a SQL payload, source pack or complete draft on failure.
async function checked(request) {
  try { return await request; }
  catch (e) {
    throw Object.assign(new Error('SQL error ' + e.code + ' at position ' + (e.position || 'unknown')), { code: e.code });
  }
}

test('daily Autopilot review on a disposable Hub', async t => {
  const db = await PGlite.create('memory://');
  t.after(() => db.close());
  const exec = sql => checked(db.exec(sql));
  const scalar = async (sql, args = []) => Object.values((await checked(db.query(sql, args))).rows[0])[0];
  const master = await readFile(new URL('../constants.ts', import.meta.url), 'utf8');
  const migration = master.match(/import AUTOPILOT_REVIEW_SQL from '\.\/supabase\/migrations\/(\d+_autopilot_daily_review\.sql)\?raw'/);
  assert.ok(migration && master.includes('${AUTOPILOT_REVIEW_SQL}'));
  const sql = await readFile(new URL('../supabase/migrations/' + migration[1], import.meta.url), 'utf8');
  assert.ok(!sql.includes('$sources$'), 'Editorial content belongs outside the public schema');
  const seed = seedSql();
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
    INSERT INTO public.trellis_users VALUES
      ('${id(1)}','${id(11)}','owner','active'), ('${id(2)}','${id(12)}','admin','active'),
      ('${id(3)}','${id(13)}','operator','active'), ('${id(4)}','${id(14)}','owner','disabled');
    INSERT INTO auth.sessions VALUES
      ('${id(21)}','${id(11)}',NULL), ('${id(22)}','${id(12)}',now()+interval '1 day'),
      ('${id(23)}','${id(13)}',NULL), ('${id(24)}','${id(14)}',NULL), ('${id(25)}','${id(15)}',NULL),
      ('${id(26)}','${id(11)}',now()-interval '1 minute');
    CREATE SCHEMA cron;
    CREATE TABLE cron.job (jobid bigint GENERATED ALWAYS AS IDENTITY,jobname text,schedule text,command text,
      username text DEFAULT current_user,database text DEFAULT current_database(),active boolean DEFAULT true);
    CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO cron.job(jobname,schedule,command) VALUES ($1,$2,$3) RETURNING jobid $$;
    INSERT INTO cron.job(jobname,schedule,command) VALUES ('unrelated','0 11 * * *','SELECT 1');
    CREATE FUNCTION private.deny_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Unexpected delivery write'; END $$;
    BEGIN;
    SET LOCAL cron.timezone='UTC';
  `);
  for (const table of protectedTables) await exec(`
    CREATE TABLE ${table} (id uuid PRIMARY KEY);
    CREATE TRIGGER deny_delivery BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION private.deny_delivery()`);
  for (const [i, slug] of [...brands, 'pera-home', 'other'].entries()) {
    await scalar('INSERT INTO branches VALUES ($1,$2,$3,true,$4) RETURNING true',
      [id(40+i), slug, REVIEW_BRANDS[slug] ?? slug, slug === 'pera' ? 'https://hellopera.com/' : 'https://example.invalid']);
  }

  async function rpc(action, data = {}, claims = owner, role = 'authenticated') {
    assert.ok(['anon','authenticated','service_role'].includes(role));
    await exec('SAVEPOINT caller; SET LOCAL ROLE ' + role);
    let result;
    try {
      await scalar("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role, ...claims })]);
      result = await scalar('SELECT public.autopilot_review($1,$2::text::jsonb)', [action, JSON.stringify(data)]);
      await exec("RESET ROLE; SET LOCAL request.jwt.claims=''; RELEASE caller");
    } catch (error) {
      await exec('ROLLBACK TO caller; RELEASE caller');
      throw error;
    }
    const parsed = snapshotSchema.safeParse(result);
    assert.ok(parsed.success, 'Unexpected response to ' + action);
    return parsed.data;
  }
  async function fixture(change, probe) {
    await exec('SAVEPOINT fixture');
    try { await exec(change); await probe(); }
    finally { await exec('ROLLBACK TO fixture; RELEASE fixture'); }
  }
  const auditCount = () => scalar('SELECT count(*)::int FROM private.autopilot_audit');
  const reject = (request, code = '42501') => assert.rejects(request, { code });
  const decide = (item, status, actor = owner) => rpc('decide', { id: item.id, revision: item.revision, status }, actor);
  const actualDate = "(clock_timestamp() AT TIME ZONE 'America/New_York')::date";
  const today = await scalar('SELECT ' + actualDate + '::text');

  await t.test('only one matching UTC timer is installed, and replay cannot change another job', async () => {
    await exec(sql);
    await exec(sql);
    await exec(command);
    assert.equal(await auditCount(), 0);
    assert.ok(await scalar(`SELECT count(*)=2 AND count(*) FILTER (WHERE jobname=$1 AND command=$2
      AND schedule='0 11 * * *' AND active)=1 AND count(*) FILTER (WHERE jobname='unrelated' AND command='SELECT 1')=1
      FROM cron.job`, [job, command]));
    for (const change of ["command='SELECT 2'", "schedule='1 11 * * *'", 'active=false',
      "database='other'", "username='other'"]) {
      await fixture(`UPDATE cron.job SET ${change} WHERE jobname='${job}'`, () => reject(exec(sql), 'P0001'));
    }
    await fixture(`INSERT INTO cron.job(jobname,schedule,command) VALUES ('${job}','0 11 * * *','${command}')`,
      () => reject(exec(sql), 'P0001'));
    await fixture("SET LOCAL cron.timezone='America/New_York'", () => reject(exec(sql), 'P0001'));
  });

  await t.test('the real seed, timer and manual retry produce ten scoped drafts, one topic per brand', async () => {
    await exec(seed);
    await exec(sql);
    await exec(seed);
    await exec(command);
    const snapshot = await rpc('prepare', {}, admin);
    assert.equal(snapshot.day, today);
    assert.equal(snapshot.today, today);
    assert.deepEqual(snapshot.history, [{ day: today, total: 10, held: 0, reviewed: 0 }]);
    assert.equal(snapshot.notices.length, 0);
    assert.equal(snapshot.items.length, 10);
    for (const [i, brand] of brands.entries()) {
      const items = snapshot.items.filter(item => item.brand === brand);
      assert.deepEqual(items.map(row => row.channel), paired.includes(brand) ? ['facebook','instagram'] : ['facebook']);
      assert.equal(new Set(items.map(row => row.topicId)).size, 1);
      assert.equal(new Set(items.map(row => row.caption)).size, items.length);
      assert.ok(items.every(row => row.status === 'pending' && row.revision === 0 && row.source.path === items[0].source.path));
      assert.ok(await scalar('SELECT bool_and(branch_id=$1) FROM private.autopilot_items WHERE brand=$2', [id(40+i),brand]));
    }
    assert.equal(await auditCount(), 1);
    assert.ok(await scalar("SELECT action='prepare' AND created_count=10 AND actor_id IS NULL FROM private.autopilot_audit"));
    await fixture("UPDATE private.autopilot_sources SET content='[{}]'", () => reject(exec(seed), 'P0001'));
  });

  const first = (await rpc('snapshot')).items[0];
  await t.test('only an active owner or administrator with their matching live session can read or mutate', async () => {
    for (const role of ['anon','authenticated','service_role']) {
      for (const table of ['sources','days','items','control','audit']) {
        assert.ok(await scalar(`SELECT relrowsecurity AND NOT has_table_privilege($1,oid,'SELECT,INSERT,UPDATE,DELETE')
          FROM pg_class WHERE oid=$2::regclass`, [role,'private.autopilot_' + table]));
      }
      for (const method of ['catalog','prepare']) assert.equal(await scalar(
        "SELECT has_function_privilege($1,$2,'EXECUTE')", [role,'private.autopilot_' + method + '()']), false);
      if (role !== 'authenticated') await reject(rpc('snapshot', {}, owner, role));
    }
    for (const user of [{}, { sub: owner.sub }, { ...owner, session_id: 'malformed' },
      { ...owner, session_id: id(26) }, { ...owner, session_id: admin.session_id },
      ...[3,4,5].map(n => ({ sub: id(10+n), session_id: id(20+n), staff_role: 'owner' })),
    ]) {
      for (const action of ['snapshot','prepare','pause','resume']) await reject(rpc(action, {}, user));
      await reject(decide(first, 'reviewed', user));
    }
    assert.equal(await auditCount(), 1);
  });

  await t.test('the API accepts no publishing, payload edits, branch changes, bad dates or forged revisions', async () => {
    const valid = { id: first.id, revision: 0, status: 'held' };
    for (const [action, data] of [
      ['publish', {}], ['prepare', { day: today }], ['pause', { actorId: owner.sub }], ['resume', []],
      ['snapshot', null], ['snapshot', { day: '2026-02-30' }], ['snapshot', { day: '9999-12-31' }],
      ['snapshot', { brand: 'other' }], ['snapshot', { day: '01/01/2026' }],
    ]) await reject(rpc(action, data), '22023');
    for (const edit of [{ id: 'invalid' }, { id: id(99) }, { revision: -1 }, { revision: '0' },
      { revision: 0.5 }, { revision: 9999999999 }, { day: '2000-01-01' }, { status: 'published' },
      { caption: 'replacement' }, { branchId: id(40) }, { pageToken: 'forbidden' },
    ]) await reject(rpc('decide', { ...valid, ...edit }), '22023');
    assert.equal(await auditCount(), 1);
  });

  await t.test('reviews and holds are item-specific, audited and guarded against stale edits', async () => {
    const initial = await rpc('snapshot');
    const held = await decide(first, 'held', admin);
    await reject(decide(first, 'reviewed'), '40001');
    assert.equal(held.items[0].revision, 1);
    assert.deepEqual(held.history, [{ day: today, total: 10, reviewed: 0, held: 1 }]);
    assert.ok(held.items.slice(1).every((item,i) => item.id === initial.items[i+1].id && item.revision === 0));
    const reviewed = await decide(held.items[1], 'reviewed');
    await decide(reviewed.items[1], 'reviewed');
    assert.deepEqual(reviewed.history, [{ day: today, total: 10, reviewed: 1, held: 1 }]);
    assert.equal(await auditCount(), 3);
    assert.ok(await scalar(`SELECT actor_id=$1 AND session_id=$2 AND revision=1 AND status='held'
      FROM private.autopilot_audit WHERE item_id=$3`, [id(2),admin.session_id,first.id]));
    await exec(seed);
    assert.equal((await rpc('snapshot')).items[0].status, 'held');
  });

  // The unmodified migration has already run with its real New York clock.
  // Substitute only the local date for the following multi-day simulation.
  const setDay = offset => scalar(`SELECT set_config('fixture.review_day', ($1::date+$2::int)::text,true)`,
    [today, offset]);
  await setDay(0);
  await exec(sql.replaceAll(actualDate, "current_setting('fixture.review_day')::date"));
  await t.test('pause survives a seed retry and blocks the timer while allowing editorial decisions', async () => {
    const before = await auditCount();
    assert.ok((await rpc('pause')).paused);
    await rpc('pause', {}, admin);
    const next = await setDay(1);
    await exec(seed);
    await exec(command);
    const paused = await rpc('prepare');
    assert.ok(paused.paused && paused.today === next && paused.day === next);
    assert.equal(paused.items.length, 0);
    assert.equal(paused.history.length, 1);
    assert.equal(await auditCount(), before+1);
    const yesterday = await rpc('snapshot', { day: today });
    const changed = await decide(yesterday.items[0], 'pending', admin);
    assert.equal(changed.day, today);
    assert.equal(changed.items[0].revision, 2);
    assert.equal(changed.items[0].status, 'pending');
    const resumed = await rpc('resume');
    await rpc('resume');
    assert.ok(!resumed.paused && resumed.items.length === 0);
    assert.equal(await auditCount(), before+3);
  });

  await t.test('unavailable branches and a Pera lookalike are skipped and a same-day retry fills only missing routes', async () => {
    await fixture(`
      UPDATE branches SET is_active=false WHERE slug='rekkrd';
      UPDATE branches SET slug='unlinked' WHERE slug='atlurbanfarms';
      UPDATE branches SET website_url='https://hellopera.com.example.org/' WHERE slug='pera';
    `, async () => {
      await exec(command);
      const partial = await rpc('snapshot');
      assert.equal(partial.items.length, 5);
      assert.equal(partial.notices.length, 3);
      assert.ok(partial.items.every(row => !['rekkrd','atlurbanfarms','pera','pera-home'].includes(row.brand)));
      await exec(`
        UPDATE branches SET is_active=true WHERE slug='rekkrd';
        UPDATE branches SET slug='atlurbanfarms' WHERE slug='unlinked';
        UPDATE branches SET website_url='https://hellopera.com/' WHERE slug='pera';
      `);
      const complete = await rpc('prepare', {}, admin);
      assert.equal(complete.items.length, 10);
      assert.equal(complete.notices.length, 0);
      assert.ok(partial.items.every(item => complete.items.some(row => row.id === item.id)));
      assert.ok(await scalar(`SELECT actor_id=$1 AND session_id=$2 AND created_count=5
        FROM private.autopilot_audit WHERE day=$3 AND action='prepare' AND actor_id IS NOT NULL`,
        [id(2),admin.session_id,complete.day]));
    });
  });

  await t.test('incomplete pairs, crossed artwork, invalid sources and reused topics or text never fill a quota', async () => {
    const pack = sourcePack();
    const prior = brand => pack.find(row => row.brand === brand && row.position === 1);
    const second = brand => pack.find(row => row.brand === brand && row.position === 2);
    const repeat = text => text.toUpperCase().replaceAll(' ', '   ');
    const rows = brands.map(brand => structuredClone(second(brand)));
    delete rows[0].instagram;
    rows[1].instagram = repeat(prior('rekkrd').instagram);
    rows[2].topicId = prior('rejoice').topicId;
    rows[3].question = repeat(prior('frontageiq').question);
    rows[4].source.evidence = '';
    rows[5].card.logoText = REVIEW_BRANDS.pera;
    rows[6].position = 1;
    await fixture('SELECT 1', async () => {
      await scalar('UPDATE private.autopilot_sources SET content=$1::text::jsonb RETURNING true', [JSON.stringify(rows)]);
      const empty = await rpc('prepare');
      assert.equal(empty.items.length, 0);
      assert.equal(empty.notices.length, brands.length);
    });
  });

  await t.test('the complete 21-day pack stops at exhaustion and never schedules or dispatches', async () => {
    const pack = sourcePack();
    assert.equal(pack.length, brands.length*21);
    for (let offset=1; offset<21; offset++) {
      const date = await setDay(offset);
      await exec(command);
      const day = await rpc('prepare', {}, admin);
      assert.equal(day.day, date);
      assert.equal(day.items.length, 10, 'day ' + (offset+1));
      assert.equal(day.notices.length, 0);
      assert.equal(day.history.length, offset+1);
      for (const row of day.items) {
        const topic = pack.find(p => p.topicId === row.topicId && p.brand === row.brand);
        assert.ok(topic && topic.position === offset+1 && topic.source.path === row.source.path);
        const caption = row.channel === 'facebook' ? topic.question + '\n\n' + topic.answer : topic.instagram;
        assert.ok(row.caption === caption && row.card.caption === caption && row.card.statement === topic.card.statement);
      }
    }
    await setDay(21);
    await exec(command);
    const before = await auditCount();
    const empty = await rpc('prepare');
    assert.equal(empty.history.length, 22);
    assert.equal(empty.items.length, 0);
    assert.equal(empty.notices.length, 7);
    assert.equal(await auditCount(), before);
    assert.deepEqual(empty.history.at(-1), { day: today, total: 10, held: 0, reviewed: 1 });
    assert.ok(await scalar(`SELECT count(*)=210 AND count(DISTINCT (brand,topic_id,channel))=210
      AND count(DISTINCT (day,brand))=147 AND count(DISTINCT (brand,caption))=210
      FROM private.autopilot_items`));
    // A separately reviewed future pack can extend a single brand beyond
    // position 21. This direct fixture edit is unavailable to RPC callers.
    const next = structuredClone(pack.find(row => row.brand === 'rekkrd'));
    Object.assign(next, { position: 22, topicId: 'topic_rekkrd_fixture22', question: 'A new fixture question?',
      answer: 'A new fixture answer.', instagram: 'A distinct fixture adaptation.' });
    next.card.statement = 'Fixture extension';
    await scalar('UPDATE private.autopilot_sources SET content=content || $1::text::jsonb RETURNING true',
      [JSON.stringify([next])]);
    const extended = await rpc('prepare');
    assert.equal(extended.notices.length, 6);
    assert.equal(extended.items.length, 2);
    assert.ok(extended.items.every(row => row.brand === 'rekkrd' && row.topicId === next.topicId));
    for (const table of protectedTables) assert.ok(await scalar(`SELECT NOT EXISTS (TABLE ${table})`));
    assert.equal(await scalar('SELECT count(*)::int FROM cron.job'), 2);
  });
  await exec('ROLLBACK');
});
