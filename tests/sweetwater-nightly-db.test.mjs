// Disposable synthetic Hub. No network, scheduler, delivery provider or production data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const require = createRequire(process.env.PGLITE_MODULE
  ? resolve(process.env.PGLITE_MODULE, 'package.json') : import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp');
const owner = '00000000-0000-4000-8000-000000000001';
const session = '00000000-0000-4000-8000-000000000002';
const sweetwater = '00000000-0000-4000-8000-000000000003';
const otherBrand = '00000000-0000-4000-8000-000000000004';
const night = '2027-01-04';
const draft = n => ({
  name: 'Garden ' + n + ' LLC', domain: 'garden' + n + '.example',
  category: 'landscaping', email: 'info@garden' + n + '.example',
  website: 'https://www.garden' + n + '.example/',
  contactUrl: 'https://garden' + n + '.example/contact/',
  capturedAt: '2027-01-05T02:15:00.000Z', summary: 'A clearer page title could help residents.',
  findings: [{ title: 'Page title', evidence: 'Home', why: 'Missing city', fix: 'Add the service area.' }],
  subject: 'A homepage tip', body: 'We noticed the page title is Home.',
});

test('nightly drafts are review-only, bounded, deduplicated and gated by live owner access', async t => {
  const db = await PGlite.create('memory://', { extensions: { uuid_ossp } });
  t.after(() => db.close());
  const exec = sql => db.exec(sql);
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const master = await readFile(new URL('../constants.ts', import.meta.url), 'utf8');
  const path = master.match(/import SWEETWATER_NIGHTLY_SQL from '[.]\/supabase\/migrations\/(\d+_sweetwater_nightly[.]sql)\?raw'/);
  assert.ok(path && master.includes('${SWEETWATER_NIGHTLY_SQL}'));
  const migration = await readFile(new URL('../supabase/migrations/' + path[1], import.meta.url), 'utf8');
  await exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE SCHEMA extensions;
    CREATE EXTENSION "uuid-ossp" WITH SCHEMA extensions;
    GRANT USAGE ON SCHEMA extensions TO service_role;
    SET search_path = public;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT current_setting('request.jwt.claims',true)::jsonb $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
    CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid, not_after timestamptz);
    CREATE TABLE trellis_users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), auth_user_id uuid, role text, status text);
    INSERT INTO trellis_users(auth_user_id,role,status) VALUES ('${owner}','owner','active');
    INSERT INTO auth.sessions VALUES ('${session}','${owner}',NULL);
    CREATE TABLE branches (id uuid PRIMARY KEY, slug text, is_active boolean);
    INSERT INTO branches VALUES ('${sweetwater}','sweetwater-technology',true),('${otherBrand}','other-brand',true);
    CREATE TABLE email_suppressions (email text, scope text);
    GRANT SELECT (email) ON email_suppressions TO service_role;
    CREATE TABLE profiles (id int, email text, branches jsonb, branch_consent jsonb,
      status text DEFAULT 'active', is_subscribed boolean DEFAULT true, marketing_pause boolean DEFAULT false);
    CREATE TABLE leads (id int, profile_id int, branch_id uuid);
    CREATE TABLE lead_email_messages (lead_id int, recipient_email text);
    CREATE TABLE campaigns (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), branches jsonb);
    CREATE TABLE campaign_sends (campaign_id uuid, email text);
    CREATE TABLE campaign_recipients (campaign_id uuid, email text);
    CREATE TABLE sweetwater_inquiries (email text, context jsonb, is_test boolean);
    CREATE TABLE sw_client_accounts (email text);
    CREATE TABLE sw_portal_engagements (client text);
    CREATE TABLE sw_signalscout_prospects (name text, website text);
    CREATE TABLE sw_ai_visibility_audits (domain text, email text, business text, is_owner_test boolean);
    INSERT INTO email_suppressions VALUES ('info@a.example','global'),('OFFICE@b.example','sweetwater-technology'),
      ('hello@c.example','other-brand');
    INSERT INTO profiles(id,email,branches,branch_consent,marketing_pause) VALUES
      (1,'hello@d.example','["sweetwater-technology"]','{}',false),
      (2,'hello@e.example','[]','{}',true),(3,'old@f.example','[]','{}',false),
      (4,'hello@g.example','["other-brand"]','{}',false),(5,'info@h.example','[]','{"sweetwater-technology":false}',false);
    INSERT INTO leads VALUES (1,3,'${sweetwater}'),(2,4,'${otherBrand}');
    INSERT INTO lead_email_messages VALUES (1,'hello@i.example'),(2,'hello@g.example');
    INSERT INTO campaigns(branches) VALUES ('["other-brand","sweetwater-technology"]'),
      ('["${sweetwater}"]'),('["sweetwater.technology"]'),('["sweetwater-urban-farms"]');
    INSERT INTO campaign_sends SELECT id,'contact@sent.example' FROM campaigns WHERE branches ? 'sweetwater-technology';
    INSERT INTO campaign_recipients SELECT id,'info@recipient.example' FROM campaigns WHERE branches ? '${sweetwater}';
    INSERT INTO campaign_recipients SELECT id,'info@legacy.example' FROM campaigns WHERE branches ? 'sweetwater.technology';
    INSERT INTO campaign_sends SELECT id,'office@farm.example' FROM campaigns WHERE branches ? 'sweetwater-urban-farms';
    INSERT INTO sweetwater_inquiries VALUES ('info@j.example','{}',false);
    INSERT INTO sw_client_accounts VALUES ('info@k.example');
    INSERT INTO sw_portal_engagements VALUES ('Garden & Stone Inc.');
    INSERT INTO sw_signalscout_prospects VALUES ('Other company','https://www.l.example/contact');
    INSERT INTO sw_ai_visibility_audits VALUES ('m.example','office@requester.example','Another business',false),
      ('owner-test.example','info@owner.example','Owner test',true);
    CREATE FUNCTION deny_writes() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Unexpected external write'; END $$;
    BEGIN;
  `);
  for (const table of ['lead_email_messages','leads','sweetwater_inquiries','profiles','sw_ai_visibility_audits',
    'campaigns','campaign_sends','campaign_recipients']) {
    await exec(`CREATE TRIGGER no_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION deny_writes()`);
  }
  await exec(migration);
  await exec(migration);
  // Check actual local boundaries across both standard and daylight saving time.
  for (const [stamp, result] of [
    ['2027-01-05T01:59:59Z',null],['2027-01-05T02:00:00Z',night],
    ['2027-01-05T10:59:59Z',night],['2027-01-05T11:00:00Z',null],
    ['2027-07-05T01:00:00Z','2027-07-04'],['2027-07-05T10:00:00Z',null],
  ]) assert.equal(await scalar('SELECT private.sw_nightly_night($1)::text',[stamp]),result);
  // Freeze only the default clock in this transaction.
  await exec("SET LOCAL test.clock='2027-01-05T02:20:00Z'");
  await exec(migration.replace('DEFAULT clock_timestamp()', "DEFAULT current_setting('test.clock')::timestamptz"));
  async function rpc(sql, args = [], role = 'service_role', sub = owner) {
    assert.ok(['anon','authenticated','service_role'].includes(role));
    await exec('SAVEPOINT caller; SET LOCAL ROLE ' + role);
    try {
      await scalar("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub, session_id: session, role })]);
      const result = await scalar(sql, args);
      await exec('RESET ROLE; RELEASE caller');
      return result;
    } catch (e) {
      await exec('ROLLBACK TO caller; RELEASE caller');
      throw e;
    }
  }
  const queue = sub => rpc('SELECT sw_nightly_queue()', [], 'authenticated', sub);
  const claim = date => rpc('SELECT sw_nightly_claim($1)', [date]);
  const eligible = domains => rpc('SELECT sw_nightly_candidates($1,$2)', [night, domains]);
  const add = item => rpc('SELECT sw_nightly_add($1,$2)', [night,item]);
  const review = (row, action, subject = row.subject, body = row.body) =>
    rpc('SELECT sw_nightly_review($1,$2,$3,$4,$5)', [row.id,row.revision,action,subject,body], 'authenticated');
  const reject = (request, code = '42501') => assert.rejects(request,{ code });
  assert.deepEqual(await queue(),{ run:null, items:[] });
  await reject(rpc('SELECT sw_nightly_queue()', [], 'anon'));
  await reject(rpc('SELECT sw_nightly_queue()'));
  await reject(queue(session));
  await reject(rpc('SELECT sw_nightly_claim($1)',[night],'authenticated'));
  await reject(rpc('SELECT * FROM private.sw_nightly_items',[],'authenticated'));
  await reject(rpc('SELECT sw_nightly_review(NULL,NULL,NULL,NULL,NULL)'));
  await exec("UPDATE auth.sessions SET not_after=now()-interval '1 hour'");
  await reject(queue());
  await exec("UPDATE auth.sessions SET not_after=NULL; UPDATE trellis_users SET role='admin'");
  await reject(queue());
  await exec("UPDATE trellis_users SET role='owner'; INSERT INTO trellis_users(role,status) VALUES ('owner','active')");
  await reject(queue());
  await exec('DELETE FROM trellis_users WHERE auth_user_id IS NULL');

  assert.equal(await claim('2027-01-03'),false);
  assert.equal(await claim(night),true);
  assert.equal(await claim(night),false);
  assert.deepEqual(await eligible([...'gabcdefghijklm'].map(ch => ch + '.example')), ['g.example','c.example']);
  assert.deepEqual(await eligible(['requester.example','owner.example','owner-test.example','sent.example',
    'recipient.example','legacy.example','farm.example']), ['owner.example','owner-test.example','farm.example']);
  await reject(eligible(['a.invalid/']), '22023');
  await reject(eligible(Array(1001).fill('a.example')), '22023');
  assert.equal(await add({ ...draft(1),name:'Garden and Stone LLC' }),false);
  assert.equal(await add({ ...draft(1),name:'Other-Company' }),false);
  await reject(add({ ...draft(1),email:'staffperson@garden1.example' }), '22023');
  await reject(add({ ...draft(1),contactUrl:'https://garden1.example@elsewhere.example/' }), '22023');
  await reject(add({ ...draft(1),website:'https://garden1.example/a?b=c' }), '22023');
  await reject(add({ ...draft(1),status:'approved' }), '22023');
  await reject(add({ ...draft(1),findings:[] }), '22023');
  await exec("UPDATE branches SET is_active=false");
  await assert.rejects(add(draft(1)));
  await exec("UPDATE branches SET is_active=true");

  assert.equal(await add(draft(1)),true);
  assert.equal(await add({ ...draft(2),name:'Garden 1 Inc.' }),false);
  assert.equal(await add({ ...draft(1),name:'Different',email:'office@garden1.example' }),false);
  assert.deepEqual(await eligible([draft(1).domain,draft(2).domain]),[draft(2).domain]);
  for (const i of [2,3,4,5]) assert.equal(await add(draft(i)),true);
  assert.equal(await add(draft(6)),false);
  await reject(rpc('SELECT sw_nightly_finish($1,3,2,NULL)',[night]),'23514');
  await reject(rpc('SELECT sw_nightly_finish($1,81,2,NULL)',[night]),'23514');
  await rpc('SELECT sw_nightly_finish($1,80,2,NULL)',[night]);
  await reject(rpc("SELECT sw_nightly_finish($1,0,0,'worker_failed')",[night]),'22023');
  assert.equal(await claim(night),false);
  const first = await queue();
  assert.deepEqual(first.run,{ night,status:'completed',checked:80,failed:2,added:5,error:null });
  const latest = async () => (await queue()).items.find(i => i.domain===draft(1).domain);
  const item = await latest();
  assert.deepEqual(item,{ ...draft(1), night,id:item.id,revision:1,status:'pending' });
  await reject(review(item,'send'),'22023');
  await reject(review(item,'approve','Alternate'),'22023');
  await reject(review(item,'save','bad\nheader'),'22023');
  await reject(review(item,'save','   '),'22023');
  await review(item,'approve');
  assert.equal((await latest()).status,'approved');
  await reject(review(item,'save'),'40001');
  await review(await latest(),'save','Reviewed','A newly edited draft.');
  const edited = await latest();
  assert.equal(edited.status,'pending');
  assert.equal(edited.revision,3);
  assert.equal(edited.body,'A newly edited draft.');
  await review(edited,'approve');
  await review(await latest(),'dismiss');
  assert.equal((await latest()).status,'dismissed');
  await reject(review(await latest(),'save'),'22023');
  await review(await latest(),'suppress');
  const suppressed = await latest();
  assert.equal(suppressed.status,'suppressed');
  for (const field of ['email','contactUrl','subject','body']) assert.equal(suppressed[field],'');
  await reject(review(suppressed,'save','New','New'),'22023');
  const other = first.items.find(i => i.domain===draft(2).domain);
  const approved = first.items.find(i => i.domain===draft(3).domain);
  await review(approved,'approve');
  await exec("INSERT INTO email_suppressions VALUES ('hello@garden2.example','global')");
  await exec("INSERT INTO email_suppressions VALUES ('contact@garden3.example','sweetwater-technology')");
  await reject(review(other,'approve'),'22023');
  assert.equal((await queue()).items.find(i => i.id===other.id).email,'');
  assert.equal((await queue()).items.find(i => i.id===approved.id).body,'');

  // A later search must retain prior reviews, suppressions and pending drafts.
  const tomorrow = '2027-01-05';
  await exec("SET LOCAL test.clock='2027-01-06T02:30:00Z'");
  assert.equal(await claim(tomorrow),true);
  assert.deepEqual(await rpc('SELECT sw_nightly_candidates($1,$2)',
    [tomorrow,[draft(1).domain,draft(5).domain,draft(6).domain]]),[draft(6).domain]);
  await exec("SET LOCAL test.clock='2027-01-06T11:00:00Z'");
  const stale = await queue();
  assert.equal(stale.run.error,'worker_failed');
  assert.equal(stale.items.length,5);
  await rpc("SELECT sw_nightly_finish($1,80,80,'capture_unavailable')",[tomorrow]);
  assert.deepEqual((await queue()).run,{ night:tomorrow,status:'failed',checked:80,failed:80,added:0,error:'capture_unavailable' });
  await t.test('morning summary stores five bounded decisions without exposing the queue or bypassing suppressions', async () => {
    const path = master.match(/import SWEETWATER_MORNING_SQL from '[.]\/supabase\/migrations\/(\d+_sweetwater_morning[.]sql)\?raw'/);
    assert.ok(path && master.includes('${SWEETWATER_MORNING_SQL}'));
    assert.ok(master.indexOf('${SWEETWATER_NIGHTLY_SQL}') < master.indexOf('${SWEETWATER_MORNING_SQL}'));
    const morning = await readFile(new URL('../supabase/migrations/' + path[1], import.meta.url), 'utf8');
    await exec(morning);
    await exec(morning);
    const day = '2027-01-06';
    const digest = (date, recipient = 'owner@digest.example', role) =>
      rpc('SELECT sw_morning_digest($1,$2)', [date,recipient], role);
    const finish = (date, checked, failed, error, rows, role) =>
      rpc('SELECT sw_nightly_finish_v2($1,$2,$3,$4,$5)', [date,checked,failed,error,JSON.stringify(rows)], role);
    for (const role of ['anon','authenticated']) {
      await reject(digest(night,undefined,role));
      await reject(finish(day,0,0,null,[],role));
    }
    for (const recipient of [null, '', '  ', 'INFO@a.example', 'office@b.example', 'hello@c.example']) {
      await reject(digest(night, recipient));
    }
    assert.deepEqual(await digest(night), {night,status:'completed',checked:80,failed:2,added:5,outcomes:null});
    assert.equal(await digest(day), null);
    await exec("SET LOCAL test.clock='2027-01-07T02:30:00Z'");
    assert.equal(await claim(day), true);
    const row = {domain:'garden6.example',category:'landscaping',reason:'trade'};
    const initial = {night:day,status:'running',checked:0,failed:0,added:0,outcomes:null};
    for (const invalid of [
      null, {}, [null], [row,row], Array.from({length:6}, (_,i) => ({...row,domain:'site'+i+'.example'})),
      [{...row,email:'info@site.example'}], [{...row,domain:'contact@example.com'}],
      [{...row,domain:'www.example.com'}], [{...row,domain:'site.example/path'}],
      [{...row,category:null}], [{...row,category:'other'}], [{domain:row.domain,category:row.category}],
      [{...row,reason:'free text'}], [{...row,reason:'incomplete'}], [{...row,reason:'queued'}],
    ]) await reject(finish(day,1,0,null,invalid),'23514');
    await reject(finish(day,6,0,null,[]),'22023');
    assert.deepEqual(await digest(day), initial);
    assert.equal(await rpc('SELECT sw_nightly_add($1,$2)', [day,{...draft(6),capturedAt:'2027-01-07T02:31:00Z'}]),true);
    const outcomes = ['queued','franchise','trade','unavailable','excluded'].map((reason,i) =>
      ({...row, domain:draft(6+i).domain, reason}));
    await finish(day,4,1,null,outcomes);
    await reject(finish(day,0,0,null,[]),'22023');
    assert.deepEqual(await digest(day), {night:day,status:'completed',checked:4,failed:1,added:1,outcomes});
    assert.equal('outcomes' in (await queue()).run, false);

    // An interrupted capture may leave both attempted and unattempted selections.
    const later = '2027-01-07';
    await exec("SET LOCAL test.clock='2027-01-08T02:30:00Z'");
    assert.equal(await claim(later), true);
    const partial = ['one.example','two.example'].map(domain => ({...row,domain,reason:'incomplete'}));
    await finish(later,1,0,'worker_failed',partial);
    assert.deepEqual(await digest(later), {night:later,status:'failed',checked:1,failed:0,added:0,outcomes:partial});
    await exec("SET LOCAL test.clock='2027-01-09T02:30:00Z'");
    assert.equal(await claim('2027-01-08'), true);
    await finish('2027-01-08',0,0,null,[]);
    assert.deepEqual((await digest('2027-01-08')).outcomes, []);
    await exec('REVOKE SELECT (email) ON email_suppressions FROM service_role');
    await reject(digest(day));
  });
  await t.test('Needs Review ranks unreadable sites, rechecks history and permanently honors owner decisions', async () => {
    const path = master.match(/import SWEETWATER_REVIEW_SQL from '[.]\/supabase\/migrations\/(\d+_sweetwater_review[.]sql)\?raw'/);
    assert.ok(path && master.includes('${SWEETWATER_REVIEW_SQL}'));
    assert.ok(master.indexOf('${SWEETWATER_MORNING_SQL}') < master.indexOf('${SWEETWATER_REVIEW_SQL}'));
    const reviewSql = await readFile(new URL('../supabase/migrations/' + path[1], import.meta.url), 'utf8');
    await exec(reviewSql);
    await exec(reviewSql);
    const pending = async () => (await queue()).needsReview;
    const resolveSite = (row, action, role = 'authenticated', user = owner) =>
      rpc('SELECT sw_nightly_resolve($1,$2,$3)', [row.night,row.domain,action],role,user);
    const old = (n, reason) => ({night:'2027-01-06',domain:draft(n).domain,category:'landscaping',reason});
    const broken = old(9,'unavailable');
    const franchise = old(7,'franchise');
    assert.deepEqual(await pending(), [broken,franchise]);
    assert.equal((await queue()).items.length, 6);
    for (const role of ['anon','service_role']) {
      await reject(resolveSite(broken,'dismiss',role));
      await reject(rpc('SELECT sw_nightly_queue()',[],role));
    }
    await reject(rpc('SELECT * FROM private.sw_nightly_resolutions',[],'authenticated'));
    await reject(resolveSite(broken,'dismiss','authenticated',session));
    await reject(queue(session));
    await reject(resolveSite(broken,'approve'),'22023');
    await reject(resolveSite(old(6,'queued'),'dismiss'),'40001');
    await reject(resolveSite({...broken,domain:'invented.example'},'suppress'),'40001');
    const record = async (day, entries) => {
      const stamp = new Date(day + 'T22:00:00-05:00').toISOString();
      await scalar("SELECT set_config('test.clock',$1,true)",[stamp]);
      assert.equal(await claim(day),true);
      const rows = entries.map(([n, reason]) => ({domain:draft(n).domain,category:'painting',reason}));
      const failed = rows.filter(o => o.reason==='unavailable').length;
      await rpc('SELECT sw_nightly_finish_v2($1,$2,$3,$4,$5)',
        [day,rows.length,failed,failed===rows.length?'capture_unavailable':null,JSON.stringify(rows)]);
    };
    await record('2027-01-09',[[11,'invalid'],[12,'area'],[13,'inbox'],[14,'name'],[15,'ownership']]);
    assert.deepEqual((await pending()).map(row => row.reason),
      ['unavailable','invalid','area','inbox','name','ownership','franchise']);
    await record('2027-01-10',[[11,'restricted'],[12,'noFinding'],[13,'franchise'],[14,'trade'],[5,'area']]);
    await reject(resolveSite({night:'2027-01-09',domain:draft(13).domain},'dismiss'),'40001');
    await exec("INSERT INTO email_suppressions VALUES ('info@garden15.example','global')");
    await reject(resolveSite({night:'2027-01-09',domain:draft(15).domain},'dismiss'),'40001');
    await record('2027-01-11',[[16,'unavailable']]);
    assert.deepEqual((await pending()).map(row => row.domain),[16,9,13,7].map(n => draft(n).domain));
    await resolveSite(broken,'suppress');
    await resolveSite(franchise,'dismiss');
    await reject(resolveSite(broken,'dismiss'),'40001');
    await reject(resolveSite(franchise,'suppress'),'40001');
    assert.equal(await scalar('SELECT count(*)::int FROM private.sw_nightly_resolutions'),2);
    assert.equal(await scalar('SELECT count(*)::int FROM private.sw_nightly_items'),6);
    // A schema-engine replay must retain both decisions and the original blocks.
    await exec(migration.replace('DEFAULT clock_timestamp()', "DEFAULT current_setting('test.clock')::timestamptz"));
    await exec(reviewSql);
    assert.deepEqual((await pending()).map(row => row.domain),[16,13].map(n => draft(n).domain));
    const next = '2027-01-12';
    await exec("SET LOCAL test.clock='2027-01-13T02:30:00Z'");
    assert.equal(await claim(next),true);
    assert.deepEqual(await rpc('SELECT sw_nightly_candidates($1,$2)',
      [next,[broken.domain,franchise.domain,'sent.example','fresh.example']]),['fresh.example']);
    for (const n of [7,9]) assert.equal(await rpc('SELECT sw_nightly_add($1,$2)',
      [next,{...draft(n),capturedAt:'2027-01-13T02:31:00Z'}]),false);
    assert.equal(await rpc('SELECT sw_nightly_add($1,$2)',
      [next,{...draft(16),capturedAt:'2027-01-13T02:31:00Z'}]),true);
    assert.deepEqual((await pending()).map(row => row.domain),[draft(13).domain]);
  });
  await exec('ALTER TABLE sw_client_accounts RENAME TO unavailable');
  await assert.rejects(queue());
  await exec('ROLLBACK');
});
