// Offline only. Use PGLITE_MODULE as described in docs/MIGRATION_HISTORY_RECOVERY.md.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { apply, database, exec, scalar } from './helpers/migration-history.mjs';

const slug = 'sweetwater-technology';
const source = 'website:/resources/2027-readiness-checklist';
const consent = (checklistUpdates, newsletter) => ({ version: 'checklist-v2', marketing: false, checklistUpdates, newsletter });
const queue = 'sweetwater_checklist_followups';
const fn = 'claim_sweetwater_checklist_followup';
const finishFn = 'finish_sweetwater_checklist_followup';
const migration = 'sweetwater_checklist_consent';

test('checklist capture, opt-ins and follow-ups in a disposable Trellis Hub', async t => {
  const db = await database(t);
  const query = async (sql, args = []) => (await db.query(sql,args)).rows;
  const first = async (sql, args) => (await query(sql,args))[0];
  const run = sql => exec(db,sql);
  const schema = (await readFile(new URL('../constants.ts',import.meta.url),'utf8')).replaceAll('\r\n','\n');
  assert.ok(schema.includes('${SWEETWATER_CONTACT_SQL_SCHEMA}\n${SWEETWATER_CHECKLIST_SQL_SCHEMA}'));
  await run(`
    ${schema.match(/CREATE TABLE IF NOT EXISTS profiles \([\s\S]+?\n\);/i)[0]}
    ${schema.match(/CREATE TABLE IF NOT EXISTS email_suppressions \([\s\S]+?\n\);/i)[0]}
    CREATE TABLE branches(slug text PRIMARY KEY, name text, website_url text, contact_email text, description text, is_active boolean DEFAULT true);
    CREATE FUNCTION public.is_trellis_admin() RETURNS boolean LANGUAGE sql AS 'SELECT false';
    GRANT ALL ON profiles,branches,email_suppressions TO service_role;
  `);
  await apply(db,'sweetwater_inquiry_capture','sweetwater_website_contact');
  const capture = async (name, choices, overrides = {}) => {
    const payload = {requestId:randomUUID(),event:'intro_contact_request',intent:'website-contact',source,
      contactMethod:'email',contact:{name:'Ada Example',email:name+'@example.invalid'},
      context:{summary:'Checklist'},consent:choices,testMode:false,...overrides};
    await query('SELECT capture_sweetwater_inquiry($1::jsonb)',[payload]);
    return first('SELECT * FROM sweetwater_inquiries WHERE request_id=$1',[payload.requestId]);
  };
  const deliver = async row => {
    await query("UPDATE sweetwater_inquiries SET notification_status='sending' WHERE id=$1",[row.id]);
    await query("SELECT finish_sweetwater_notification($1,'receipt',NULL)",[row.id]);
  };
  const profile = row => first('SELECT * FROM profiles WHERE id=$1',[row.profile_id]);
  const jobs = row => query(`SELECT * FROM ${queue} WHERE profile_id=$1 ORDER BY day`,[row.profile_id]);
  const claim = () => scalar(db,fn+'()');
  const finish = async (job,id,error=null) => (await first(`SELECT ${finishFn}($1,$2,$3,$4) AS result`,
    [job.job_id,job.claim_id,id,error])).result;
  const due = async (row,day=2,age='1 minute') =>
    query(`UPDATE ${queue} SET due_at=now()-$1::interval WHERE profile_id=$2 AND day=$3`,[age,row.profile_id,day]);

  const old = await capture('old',consent(true,true));
  await apply(db,migration,migration);
  for (const role of ['anon','authenticated']) {
    await run('SET ROLE '+role);
    await assert.rejects(claim(),{code:'42501'});
    await assert.rejects(finish({job_id:randomUUID(),claim_id:randomUUID()},'x'),{code:'42501'});
    await assert.rejects(run(`SELECT * FROM ${queue}`),{code:'42501'});
    await run('RESET ROLE');
  }
  await run('SET ROLE service_role');
  await deliver(old);
  assert.deepEqual(await jobs(old),[]);
  assert.equal((await profile(old)).is_subscribed,false);
  const rows = [];
  for (const [choices, overrides] of [
    [consent(false,false)], [{marketing:false,checklistUpdates:true}], [consent('true',true)],
    [consent(true,'true')], [consent(true,true),{testMode:true}], [consent(true,true),{source:'other'}],
    [{...consent(true,true),version:'checklist-v1'}],
  ]) {
    const row = await capture('skip'+rows.length,choices,overrides);
    rows.push(row);
    await deliver(row);
    assert.deepEqual(await jobs(row),[]);
    assert.equal((await profile(row)).is_subscribed,false);
  }
  const newsletter = await capture('skip0',consent(false,true));
  assert.equal((await profile(newsletter)).is_subscribed,true);
  assert.deepEqual((await profile(newsletter)).branch_consent[slug],{subscribed:true,paused:false});
  assert.deepEqual(await jobs(newsletter),[]);
  const both = await capture('both',consent(true,true));
  assert.deepEqual((await profile(both)).branch_consent[slug],{subscribed:true,paused:false});
  assert.equal((await jobs(both)).length,2);

  const follow = await capture('follow',consent(true,false));
  assert.equal((await profile(follow)).is_subscribed,false);
  assert.equal((await profile(follow)).branch_consent[slug],false);
  assert.deepEqual((await jobs(follow)).map(j=>j.due_at),[null,null]);
  await deliver(follow);
  assert.deepEqual((await query(`SELECT extract(epoch FROM (f.due_at-i.notified_at))::int AS elapsed
    FROM ${queue} f JOIN sweetwater_inquiries i ON f.inquiry_id=i.id WHERE i.id=$1 ORDER BY day`,[follow.id]))
    .map(j=>j.elapsed), [48*3600,120*3600]);
  assert.deepEqual(await claim(),{});
  const repeat = await capture('follow',consent(true,false));
  await deliver(repeat);
  assert.deepEqual((await jobs(repeat)).map(j=>j.inquiry_id),[follow.id,follow.id]);
  await due(follow,5);
  assert.deepEqual(await claim(),{});
  await due(follow);
  const two = await claim();
  const {job_id,claim_id,due_at,...payload} = two;
  assert.ok(Date.parse(due_at)<=Date.now() && job_id && claim_id);
  assert.deepEqual(payload,{day:2,email:follow.email,first_name:'Ada',opted_in:true,consent_version:'checklist-v2'});
  assert.deepEqual(await claim(),{});
  await assert.rejects(finish({...two,claim_id:randomUUID()},'wrong'),{code:'P0001'});
  assert.deepEqual(await finish(two,null,'transient'),{ok:true});
  assert.deepEqual(await claim(),{});
  const expire = () => query(`UPDATE ${queue} SET next_attempt_at=now()-interval '1 second' WHERE job_id=$1`,[job_id]);
  await expire();
  const retry = await claim();
  assert.equal(retry.job_id,job_id);
  assert.notEqual(retry.claim_id,claim_id);
  await expire();
  await assert.rejects(finish(retry,'expired'),{code:'P0001'});
  const final = await claim();
  assert.equal(final.job_id,job_id);
  await assert.rejects(finish(retry,'stale'),{code:'P0001'});
  assert.deepEqual(await finish(final,'accepted_2'),{ok:true});
  await assert.rejects(finish(final,'duplicate'),{code:'P0001'});
  const five = await claim();
  assert.equal(five.day,5);
  assert.notEqual(five.job_id,job_id);
  assert.deepEqual(await finish(five,'accepted-5'),{ok:true});
  assert.deepEqual(await claim(),{});

  // A later newsletter sign-up cannot erase a veto. No prior address,
  // branch or pause can be inherited just from a positive form submission.
  for (const [name, global, paused, pref, status] of [
    ['global-veto',false,false,null,'active'], ['paused',true,true,null,'active'],
    ['branch-veto',true,false,{subscribed:false,paused:false},'active'],
    ['branch-paused',true,false,{subscribed:true,paused:true},'active'],
    ['ambiguous',false,false,false,'active'], ['deleted',true,false,null,'deleted'],
  ]) {
    const prior = {'other-brand':{subscribed:true,paused:false},...(pref===null?{}:{[slug]:pref})};
    await query(`INSERT INTO profiles(email,branches,is_subscribed,marketing_pause,branch_consent,status)
      VALUES ($1,'["other-brand"]',$2,$3,$4,$5)`, [name+'@example.invalid',global,paused,prior,status]);
    const blocked = await capture(name,consent(true,true));
    assert.deepEqual(await jobs(blocked),[]);
    const after = await profile(blocked);
    assert.equal(after.is_subscribed,global);
    assert.equal(after.marketing_pause,paused);
    assert.deepEqual(after.branch_consent,prior);
  }
  const suppress = (email,scope) => query(
    'INSERT INTO email_suppressions (email,scope) VALUES ($1,$2)',[email,scope]);
  await suppress('veto@example.invalid',slug);
  const veto = await capture('veto',consent(true,true));
  assert.equal((await profile(veto)).is_subscribed,false);
  assert.deepEqual(await jobs(veto),[]);

  await run(`INSERT INTO profiles(email,branches,branch_consent)
    VALUES ('multi@example.invalid','["another"]','{"another":{"subscribed":false,"paused":true}}')`);
  const multi = await capture('multi',consent(false,true));
  assert.deepEqual((await profile(multi)).branch_consent,
    {another:{subscribed:false,paused:true},[slug]:{subscribed:true,paused:false}});

  await run("UPDATE branches SET is_active=false");
  const disabled = await capture('disabled',consent(true,true));
  assert.equal((await profile(disabled)).is_subscribed,false);
  assert.deepEqual(await jobs(disabled),[]);
  await run("UPDATE branches SET is_active=true");

  // Both declined, legacy and over-quota PDF requests count in the 24h window.
  await capture('limit',{marketing:false,checklistUpdates:false});
  await capture('limit',consent(false,false));
  const third = await capture('limit',consent(true,false));
  await deliver(third);
  assert.deepEqual((await jobs(third)).map(j=>j.due_at),[null,null]);
  await query("UPDATE sweetwater_inquiries SET created_at=created_at-interval '25 hours' WHERE profile_id=$1",[third.profile_id]);
  await query("UPDATE profiles SET created_at=created_at-interval '25 hours' WHERE id=$1",[third.profile_id]);
  const tomorrow = await capture('limit',consent(true,false));
  await deliver(tomorrow);
  for(const job of await jobs(tomorrow)) {
    assert.equal(job.inquiry_id,tomorrow.id);
    assert.ok(job.due_at);
  }

  // Make a job due and remove one send-time permission at a time.
  await deliver(both);
  await due(both);
  for (const revoke of [
    "UPDATE profiles SET marketing_pause=true",
    "UPDATE profiles SET is_subscribed=false",
    "UPDATE profiles SET status='archived'",
    "UPDATE profiles SET branches='[]'",
    "UPDATE profiles SET branch_consent='{}'",
    "UPDATE profiles SET branch_consent='{\"sweetwater-technology\":{\"subscribed\":true,\"paused\":true}}'",
    "UPDATE profiles SET branch_consent='{\"sweetwater-technology\":{\"subscribed\":false,\"paused\":false}}'",
    "UPDATE profiles SET email='replacement@example.invalid' WHERE email='both@example.invalid'",
    "UPDATE branches SET is_active=false",
    "UPDATE sweetwater_inquiries SET consent=consent||'{\"checklistUpdates\":false}'",
    "UPDATE sweetwater_inquiries SET is_test=true",
    "UPDATE sweetwater_inquiries SET notification_status='failed'",
    "INSERT INTO email_suppressions (email,scope) VALUES ('both@example.invalid','global')",
    "INSERT INTO email_suppressions (email,scope) VALUES ('both@example.invalid','sweetwater-technology')",
    `UPDATE ${queue} SET attempts=8`,
    `UPDATE ${queue} SET due_at=now()-interval '23 hours' WHERE day=2`
  ]) {
    await run('BEGIN; '+revoke);
    assert.deepEqual(await claim(),{},revoke);
    await run('ROLLBACK');
  }
  await suppress(both.email,'other-brand');
  assert.deepEqual(await finish(await claim(),'accepted'),{ok:true});
  await due(both,5);
  await suppress(both.email,'global');
  assert.deepEqual(await claim(),{});
});
