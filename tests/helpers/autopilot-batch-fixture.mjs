// Local PostgreSQL only. The real Hub migrations run against random test
// credentials. The only network and cron implementations are table inserts.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { seedSql } from '../../scripts/autopilot/seed.ts';
import { REVIEW_BRANDS } from '../../services/autopilot/review.ts';
import { deferLegacyMetaCheck } from '../../services/metaSchema.ts';

const require = createRequire(process.env.PGLITE_MODULE
  ? resolve(process.env.PGLITE_MODULE, 'package.json') : import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp');
const read = name => readFile(new URL(name, import.meta.url), 'utf8');
const migration = name => read('../../supabase/migrations/' + name + '.sql');
export const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
export const user = (n = 1) => ({ sub: id(20 + n), session_id: id(30 + n) });
export const page = '1508039525731255';
export const rejoicePage = '887035347819963';
export const rejoiceIg = '17841478187689724';

// Never print an RPC payload, evidence, credentials or a raw database error.
async function checked(request) {
  try { return await request; }
  catch (error) {
    throw Object.assign(new Error('SQL error ' + error.code + ' at ' + (error.position ?? '?')), { code: error.code });
  }
}

export async function batchFixture(t) {
  const db = await PGlite.create('memory://', { extensions: { pgcrypto, uuid_ossp } });
  t.after(() => db.close());
  const exec = sql => checked(db.exec(sql));
  const scalar = async (sql, params = []) => Object.values((await checked(db.query(sql, params))).rows[0])[0];
  const rpc = (fn, defaultRole) => async (action, data, role = defaultRole, claims = {}) => {
    assert.ok(['anon', 'authenticated', 'service_role'].includes(role));
    await exec('SAVEPOINT caller; SET LOCAL ROLE ' + role);
    try {
      const jwt = { role, ...(role === 'authenticated' && user()), ...claims };
      await scalar("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify(jwt)]);
      const result = await scalar('SELECT public.' + fn + '($1,$2)', [action, data]);
      await exec("RESET ROLE; SET LOCAL request.jwt.claims='{}'; RELEASE caller");
      return result;
    } catch (error) {
      await exec('ROLLBACK TO caller; RELEASE caller');
      throw error;
    }
  };
  async function withChange(sql, test) {
    await exec('SAVEPOINT fixture');
    try { await exec(sql); await test(); }
    finally { await exec('ROLLBACK TO fixture; RELEASE fixture'); }
  }
  const master = await read('../../constants.ts');
  const imports = new Map([...master.matchAll(/import (\w+) from '\.\/supabase\/migrations\/(\w+)\.sql\?raw'/g)]
    .map(([, key, name]) => [key, name]));
  const installed = async key => {
    const legacy = master.includes('${deferLegacyMetaCheck(' + key + ')}');
    assert.ok(imports.has(key) && (legacy || master.includes('$' + '{' + key + '}')), key);
    const sql = await migration(imports.get(key));
    return legacy ? deferLegacyMetaCheck(sql) : sql;
  };
  await exec(await read('../meta-credentials-local.sql'));
  await exec(master.match(/CREATE TABLE IF NOT EXISTS social_credentials \([\s\S]+?\n\);/i)[0]);
  await exec(master.match(/CREATE TABLE IF NOT EXISTS scheduled_social_posts \([\s\S]+?\n\);/i)[0]);
  await exec('ALTER TABLE social_credentials ADD COLUMN shared_credential_id uuid REFERENCES social_credentials(id)');
  for (const name of [
    '20260812172928_add_branch_social_accounts',
    '20260812173342_restrict_branch_social_accounts_privileges',
    '20260812175054_add_account_scoped_social_credentials',
    '20260812180340_narrow_account_credential_rpc_permissions',
    '20260812193500_authorize_branch_social_account_policies',
  ]) await exec(await migration(name));
  await exec(sqlFixtures);
  for (const [i, [slug, name]] of Object.entries({ pera: 'Pera', ...REVIEW_BRANDS, 'pera-home': 'Pera Home' }).entries()) {
    await scalar('INSERT INTO branches(id,slug,name,website_url) VALUES ($1,$2,$3,$4) RETURNING true',
      [id(i+1), slug, name, slug === 'pera' ? 'https://hellopera.com/' : 'https://fixture.invalid/']);
  }
  const block = master.match(/\$\{HARDEN_SOCIAL_CREDENTIALS_SQL\}[\s\S]*?\$\{AUTOPILOT_DISCOVERY_SQL\}/)?.[0];
  assert.ok(block);
  for (const [, key] of block.matchAll(/\$\{(?:deferLegacyMetaCheck\()?(\w+)\)?\}/g)) await exec(await installed(key));
  await exec(seedSql());
  const review = rpc('autopilot_review', 'authenticated');
  const setup = rpc('trellis_meta_page_step', 'service_role');
  const oauth = rpc('meta_oauth_step', 'service_role');
  async function configurePage(slug, slot) {
    const branchId = await scalar('SELECT id FROM branches WHERE slug=$1', [slug]);
    await scalar(`INSERT INTO vault.secrets(name,secret) VALUES ($1,
      encode(pgp_sym_encrypt(md5(gen_random_uuid()::text),get_encryption_key()),'base64')) RETURNING id`, [slot]);
    const actor = { actorId: id(11), sessionId: id(31), branchId, platform: 'facebook' };
    const { appId, pageId, revision } = await setup('status', actor);
    await setup('approve', { ...actor, appId, pageId, revision });
    const [binding] = (await oauth('options', actor)).bindings;
    const route = { ...actor, bindingId: binding.id, pageId };
    await connect(route, false);
    return route;
  }
  // Authorize read and publish separately using the real OAuth state machine.
  async function connect(route, publish, expectedApp) {
    const { pageId, bindingId, ...actor } = route;
    const pageToken = crypto.randomUUID();
    const flags = publish ? { publishing: true } : {};
    const start = await oauth('begin', { ...route, instagramId: null, ...flags, ...(publish && { confirmed: true }) });
    const attempt = { ...actor, attemptId: start.attemptId, ...flags };
    await oauth('callback', { state: start.state, code: crypto.randomUUID() });
    const claim = await oauth('claim', attempt);
    assert.equal(claim.pageId, pageId);
    if (expectedApp) assert.equal(claim.appId, expectedApp);
    const scopes = ['pages_show_list', 'pages_read_engagement'];
    if (publish) scopes.push('pages_manage_posts');
    await oauth('commit', { ...attempt, pageId, instagramId: null, pageName: claim.pageName, pageToken, scopes,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
    return pageToken;
  }
  const destination = await configurePage('pera', 'trellis_pera_meta_app_secret');
  assert.equal(destination.pageId, page);
  async function connectBrief() {
    const route = await configurePage('247-morning-brief', 'trellis_morning_brief_meta_app_secret');
    assert.equal(route.pageId, '1518246971375845');
    await connect(route, true);
  }
  async function connectRejoice() {
    const facebook = crypto.randomUUID(), instagram = crypto.randomUUID();
    const secret = crypto.randomUUID().replaceAll('-', '');
    await scalar(`WITH connected AS (
      INSERT INTO social_credentials (branch_id,platform,app_id,platform_user_id,status,is_valid,platform_metadata,
        token_expires_at,expires_at,granted_scopes,access_token_encrypted,legacy_page_token_encrypted,app_secret_encrypted)
      SELECT b.id::text,p,'2339658906483600',uid,'active',true,
        jsonb_build_object('page_id',$1::text,'instagram_business_account_id',$2::text,'page_name','Rejoice, the app'),
        now()+interval '1 day',now()+interval '1 day',
        '["pages_show_list","pages_read_engagement","pages_manage_posts","instagram_basic","instagram_content_publish"]',
        encode(pgp_sym_encrypt(CASE WHEN p='instagram' THEN $4 ELSE gen_random_uuid()::text END,get_encryption_key()),'base64'),
        CASE WHEN p='facebook' THEN encode(pgp_sym_encrypt($3,get_encryption_key()),'base64') END,
        encode(pgp_sym_encrypt($5,get_encryption_key()),'base64')
      FROM branches b CROSS JOIN (VALUES ('facebook',$1::text),('instagram',$2::text)) s(p,uid)
      WHERE b.slug='rejoice' RETURNING 1)
      SELECT count(*) FROM connected`, [rejoicePage, rejoiceIg, facebook, instagram, secret]);
    return { facebook, instagram, appToken: '2339658906483600|' + secret };
  }
  const batch = rpc('autopilot_batch', 'authenticated');
  const delivery = rpc('autopilot_delivery', 'service_role');
  return { scalar, exec, withChange, installed, review, batch, delivery, destination, connectBrief, connectRejoice,
    setup, oauth, connect, legacy: rpc('meta_admin_step', 'service_role'),
    dispatch: rpc('trellis_facebook_dispatch', 'service_role'), publishGrant: () => connect(destination, true) };
}

const sqlFixtures = `
ALTER TABLE public.branches ADD COLUMN name text;
GRANT USAGE ON SCHEMA private TO anon,authenticated,service_role;
CREATE SCHEMA vault;
CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE,
  created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),secret text);
CREATE VIEW vault.decrypted_secrets AS SELECT id,pgp_sym_decrypt(decode(secret,'base64'),get_encryption_key())
  AS decrypted_secret FROM vault.secrets;
CREATE SCHEMA cron;
CREATE TABLE cron.job(jobid bigint GENERATED ALWAYS AS IDENTITY,jobname text,schedule text,command text,
  username text DEFAULT current_user,database text DEFAULT current_database(),active boolean DEFAULT true);
CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO cron.job(jobname,schedule,command) VALUES ($1,$2,$3) RETURNING jobid $$;
CREATE FUNCTION cron.alter_job(job_id bigint,active boolean) RETURNS void LANGUAGE sql AS $$
  UPDATE cron.job SET active=$2 WHERE jobid=$1 $$;
CREATE SCHEMA net;
CREATE TABLE net.captured(id bigint GENERATED ALWAYS AS IDENTITY,url text,body jsonb,headers jsonb);
CREATE FUNCTION net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer)
  RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.captured(url,body,headers) VALUES ($1,$2,$3) RETURNING id $$;
BEGIN; SET LOCAL cron.timezone='UTC'; SET LOCAL request.jwt.claims='{}';
INSERT INTO trellis_users (id,auth_user_id,role,status) VALUES
  ('${id(11)}','${id(21)}','owner','active'), ('${id(12)}','${id(22)}','admin','active'),
  ('${id(13)}','${id(23)}','operator','active'), ('${id(14)}','${id(24)}','admin','disabled');
INSERT INTO auth.sessions (id,user_id) VALUES
  ('${id(31)}','${id(21)}'), ('${id(32)}','${id(22)}'), ('${id(33)}','${id(23)}'), ('${id(34)}','${id(24)}');
`;
