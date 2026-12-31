// In-memory Hub and Vault only. All credentials, sessions and grants are synthetic.
// The application and Page IDs are the same public routing constants as production.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { handleMetaRequest } from '../supabase/functions/social-oauth/meta-flow.mjs';
import { handleFacebookPost } from '../supabase/functions/social-oauth/facebook-post.mjs';

const require = createRequire(process.env.PGLITE_MODULE
  ? resolve(process.env.PGLITE_MODULE, 'package.json') : import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp');
const read = file => readFile(new URL(file, import.meta.url), 'utf8');
const migration = file => read('../supabase/migrations/' + file + '.sql');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const app = '1914313466690825', previous = '2339658906483600';
const apps = [
  { appId: app, appLabel: 'Trellis', slot: 'trellis_meta_app_secret' },
  { appId: '3724311734401210', appLabel: 'Trellis Morning Brief', slot: 'trellis_morning_brief_meta_app_secret' },
  { appId: '1172297758736016', appLabel: 'Trellis Sweetwater Technology', slot: 'trellis_sweetwater_technology_meta_app_secret' },
  { appId: '1489421586671603', appLabel: 'Trellis Pera', slot: 'trellis_pera_meta_app_secret' },
];
const { appId: briefApp, appLabel: briefLabel } = apps[1];
const pages = [
  ['frontageiq', 'Frontage IQ', '1616428924879090'],
  ['247-morning-brief', '24/7 Morning Brief', '1518246971375845'],
  ['sweetwater-technology', 'Sweetwater Technology', '1451431684722407'],
  ['pera', 'Pera', '1508039525731255'],
];
const owner = { actorId: id(11), sessionId: id(31), branchId: id(1), platform: 'facebook' };
const admin = { ...owner, actorId: id(12), sessionId: id(32) };
const actorFor = i => ({ ...(i ? admin : owner), branchId: id(i+1) });
const rejoice = { ...owner, branchId: id(6) };
const scopes = ['pages_show_list', 'pages_read_engagement'];
const confirmation = (actor, { pageId, appId, revision }) => ({ ...actor, pageId, appId, revision });
const grantFor = (attempt, { pageId, pageName }) => ({
  ...attempt, pageId, pageName, instagramId: null, pageToken: crypto.randomUUID(), scopes,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
});

// Database errors can contain SQL and parameters. Assert SQLSTATE only.
async function checked(request) {
  try { return await request; }
  catch (e) {
    throw Object.assign(new Error('SQL error ' + e.code + ' at position ' + e.position), { code: e.code });
  }
}

test('dedicated Trellis app upgrades a Hub with existing Rejoice approvals', async t => {
  const db = await PGlite.create('memory://', { extensions: { pgcrypto, uuid_ossp } });
  t.after(() => db.close());
  const exec = sql => checked(db.exec(sql));
  const scalar = async (sql, params = []) => Object.values((await checked(db.query(sql, params))).rows[0])[0];
  // Use the real PostgreSQL role and a separate JWT claim. Roll back failed
  // statements independently so we can probe without resetting the fixtures.
  const rpc = fn => async (action, data, role = 'service_role', claim = role) => {
    assert.ok(['anon', 'authenticated', 'service_role'].includes(role));
    await exec('SAVEPOINT probe; SET LOCAL ROLE ' + role);
    try {
      await scalar("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: claim })]);
      const result = await scalar('SELECT public.' + fn + '($1,$2)', [action, data]);
      await exec('RESET ROLE; RELEASE probe');
      return result;
    } catch (error) {
      await exec('ROLLBACK TO probe; RELEASE probe');
      throw error;
    }
  };
  const step = rpc('meta_oauth_step'), legacy = rpc('meta_admin_step'), setup = rpc('trellis_meta_page_step');
  const status = (actor = owner) => setup('status', actor);
  const options = async (actor = owner) => (await step('options', actor)).bindings;
  const denied = request => assert.rejects(request, e => ['42501', 'P0001', 'P0002'].includes(e.code));
  async function fault(sql, check) {
    await exec('SAVEPOINT fault; ' + sql);
    try { await check(); }
    finally { await exec('ROLLBACK TO fault; RELEASE fault'); }
  }
  const schema = await read('../constants.ts');
  const stamp = '20261230125600_trellis_meta_app';
  const briefStamp = '20261230143854_trellis_morning_brief';
  const dedicatedStamp = '20261230150519_trellis_sweetwater_pera';
  const publishingStamp = '20261230162516_trellis_facebook_publishing';
  // Historical deployments run each migration. The Schema Engine replays only
  // the current Meta block, whose last stamp supersedes the two-app constraint.
  const imports = new Map([...schema.matchAll(/import (\w+) from '\.\/supabase\/migrations\/(\w+)\.sql\?raw'/g)]
    .map(([, name, file]) => [name, file]));
  const metaBlock = schema.match(/\$\{HARDEN_SOCIAL_CREDENTIALS_SQL\}[\s\S]*?\$\{TRELLIS_FACEBOOK_PUBLISHING_SQL\}/)?.[0];
  assert.ok(metaBlock && !schema.includes('TRELLIS_MORNING_BRIEF_SQL'));
  const master = [...metaBlock.matchAll(/\$\{(?:deferLegacyMetaCheck\()?(\w+)\)?\}/g)].map(([, name]) => imports.get(name));
  assert.deepEqual(master, [
    '20261229140438_harden_social_credentials', '20261229140439_meta_oauth',
    '20261229152412_meta_admin', '20261229201344_rejoice_identity_reconnect', stamp, dedicatedStamp, publishingStamp,
  ]);
  await exec(await read('./meta-credentials-local.sql'));
  await exec(schema.match(/CREATE TABLE IF NOT EXISTS social_credentials \([\s\S]+?\n\);/i)[0]);
  await exec(schema.match(/CREATE TABLE IF NOT EXISTS scheduled_social_posts \([\s\S]+?\n\);/i)[0]);
  await exec('ALTER TABLE social_credentials ADD COLUMN shared_credential_id uuid REFERENCES social_credentials(id)');
  for (const name of [
    '20260812172928_add_branch_social_accounts',
    '20260812173342_restrict_branch_social_accounts_privileges',
    '20260812175054_add_account_scoped_social_credentials',
    '20260812180340_narrow_account_credential_rpc_permissions',
    '20260812193500_authorize_branch_social_account_policies',
    '20261229140438_harden_social_credentials',
    '20261229140439_meta_oauth',
    '20261229152412_meta_admin',
    '20261229201344_rejoice_identity_reconnect',
  ]) await exec(await migration(name));
  for (const [i, [slug]] of pages.entries()) {
    await scalar('INSERT INTO branches (id,slug,website_url) VALUES ($1,$2,$3) RETURNING true',
      [id(i + 1), slug, slug === 'pera' ? 'https://hellopera.com/' : 'https://fixture.invalid']);
  }
  await exec(`
    INSERT INTO branches (id,slug) VALUES ('${id(5)}','pera-home'),('${id(6)}','rejoice'),('${id(7)}','other');
    INSERT INTO trellis_users (id,auth_user_id,role,status) VALUES
      ('${id(11)}','${id(21)}','owner','active'),('${id(12)}','${id(22)}','admin','active'),
      ('${id(13)}','${id(23)}','operator','active'),('${id(14)}','${id(24)}','admin','disabled');
    INSERT INTO auth.sessions (id,user_id) VALUES ('${id(31)}','${id(21)}'),('${id(32)}','${id(22)}'),
      ('${id(33)}','${id(23)}'),('${id(34)}','${id(24)}'),('${id(35)}','${id(21)}');
    INSERT INTO auth.sessions VALUES ('${id(36)}','${id(21)}',now() - interval '1 minute');
    INSERT INTO social_credentials(id,branch_id,platform,app_id,app_secret_encrypted,access_token_encrypted,
      platform_user_id,platform_metadata,status,token_expires_at)
    SELECT fid::uuid,'${id(6)}',p,'${previous}',encode(pgp_sym_encrypt(md5(gen_random_uuid()::text),get_encryption_key()),'base64'),
      encode(pgp_sym_encrypt(gen_random_uuid()::text,get_encryption_key()),'base64'),
      uid,'{"page_id":"887035347819963","instagram_business_account_id":"17841478187689724"}','active',now()+interval '1 day'
    FROM (VALUES ('${id(41)}','facebook','887035347819963'),('${id(42)}','instagram','17841478187689724')) s(fid,p,uid);
    CREATE SCHEMA vault;
    CREATE TABLE vault.secrets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), secret text);
    CREATE SEQUENCE vault.reads;
    CREATE FUNCTION vault.read_fixture(v text) RETURNS text LANGUAGE plpgsql AS $$
      BEGIN PERFORM nextval('vault.reads'); RETURN extensions.pgp_sym_decrypt(decode(v,'base64'),public.get_encryption_key()); END $$;
    CREATE VIEW vault.decrypted_secrets AS SELECT id, vault.read_fixture(secret) AS decrypted_secret FROM vault.secrets;
    INSERT INTO vault.secrets(name,secret) VALUES ('trellis_rejoice_meta_next',
      encode(pgp_sym_encrypt(md5(gen_random_uuid()::text),get_encryption_key()),'base64'));
    BEGIN;
  `);
  // Establish genuine legacy receipts and an active Rejoice identity via the
  // previous RPCs. Keep Pera unapproved to exercise first-time setup as well.
  await legacy('adminRotate', confirmation(owner, await legacy('adminStatus', owner)));
  for (const n of [1, 2, 3]) {
    const actor = { ...admin, branchId: id(n) };
    await legacy('adminApprove', confirmation(actor, await legacy('adminStatus', actor)));
  }
  const [old] = await options();
  const [self] = await options(rejoice);
  const login = await step('begin', { ...rejoice, bindingId: self.id, pageId: self.pageId, instagramId: null });
  const attempt = { ...rejoice, attemptId: login.attemptId };
  await step('callback', { state: login.state, code: crypto.randomUUID() });
  await step('claim', attempt);
  await step('commit', grantFor(attempt, self));
  const fresh = { ...owner, branchId: id(4) };
  const oldApproval = confirmation(fresh, await legacy('adminStatus', fresh));
  await exec(`
    CREATE TEMP TABLE baseline AS SELECT * FROM social_credentials;
    CREATE TEMP TABLE old_bindings AS SELECT * FROM private.meta_bindings;
    CREATE TEMP TABLE old_audit AS SELECT * FROM private.meta_admin_audit;
    ALTER SEQUENCE vault.reads RESTART;
    COMMIT;
  `);
  const sql = await migration(stamp);
  await exec(sql);
  await exec(sql);
  await exec('BEGIN READ ONLY');
  assert.equal((await status()).state, 'missing_secret');
  await exec('COMMIT');
  const secret = crypto.randomUUID().replaceAll('-', '');
  const appSecrets = [secret, ...apps.slice(1).map(() => crypto.randomUUID().replaceAll('-', ''))];
  const stage = i => scalar(`INSERT INTO vault.secrets(id,name,secret) VALUES ($1,$2,
    encode(pgp_sym_encrypt($3,get_encryption_key()),'base64')) RETURNING true`,
    [id(50 + i), apps[i].slot, appSecrets[i]]);
  await stage(0);
  await exec('BEGIN');
  const reads = () => scalar('SELECT CASE WHEN is_called THEN last_value::int ELSE 0 END FROM vault.reads');
  const unchanged = async () => {
    for (const [table, snapshot] of [['social_credentials','baseline'], ['private.meta_admin_audit','old_audit']]) {
      assert.ok(await scalar(`SELECT NOT EXISTS (SELECT FROM ${table} a FULL JOIN ${snapshot} b USING(id)
        WHERE to_jsonb(a) IS DISTINCT FROM to_jsonb(b))`));
    }
    assert.ok(await scalar(`SELECT EXISTS (SELECT FROM private.meta_bindings b JOIN old_bindings a USING(id)
      WHERE a.branch_slug='rejoice' AND to_jsonb(a) = to_jsonb(b) - 'app_secret_id')`));
  };
  await t.test('replaying the stamp preserves all approvals and the existing Rejoice grant', async () => {
    await unchanged();
    assert.ok(await scalar(`SELECT NOT EXISTS (SELECT FROM private.meta_bindings b FULL JOIN old_bindings a USING(id)
      WHERE to_jsonb(a) IS DISTINCT FROM to_jsonb(b) - 'app_secret_id')`));
    const [existing] = await options(rejoice);
    assert.ok(existing.connected && existing.pageId === self.pageId && existing.appId === previous);
    assert.deepEqual(await options(), []);
    await denied(step('begin', { ...owner, bindingId: old.id, pageId: old.pageId, instagramId: null }));
    await denied(step('sources', owner));
    await denied(step('approve', { ...owner, sourceId: id(41), pageName: old.pageName, pageId: old.pageId,
      appLabel: 'Rejoice', expectedAppId: previous, instagramId: null }));
    await denied(legacy('adminApprove', oldApproval));
    await fault('DELETE FROM vault.secrets', async () => {
      const start = await step('begin', { ...rejoice, bindingId: self.id, pageId: self.pageId, instagramId: null });
      const renewal = { ...rejoice, attemptId: start.attemptId };
      await step('callback', { state: start.state, code: crypto.randomUUID() });
      const claim = await step('claim', renewal);
      assert.ok(claim.appId === previous && claim.pageId === self.pageId && claim.appSecret !== secret);
      await step('cancel', renewal);
      assert.ok((await options(rejoice))[0].connected);
      await unchanged();
    });
    assert.equal(await reads(), 0);
  });

  await t.test('hosted Vault can protect a reference without granting UPDATE or decrypting it', async () => {
    await fault(`
      CREATE ROLE fixture_vault_reader NOLOGIN;
      GRANT USAGE ON SCHEMA vault, private TO fixture_vault_reader;
      GRANT SELECT, DELETE ON vault.secrets TO fixture_vault_reader;
      GRANT SELECT, UPDATE ON public.branches TO fixture_vault_reader;
      GRANT SELECT ON public.social_credentials, private.meta_bindings, private.meta_attempts,
        private.trellis_meta_page_approvals, private.meta_admin_audit TO fixture_vault_reader;
      GRANT EXECUTE ON FUNCTION private.trellis_meta_target(uuid,boolean) TO fixture_vault_reader;
      SET LOCAL ROLE fixture_vault_reader;
    `, async () => {
      assert.equal(await scalar("SELECT has_any_column_privilege(current_user,'vault.secrets','UPDATE')"), false);
      assert.equal(await scalar('SELECT decision FROM private.trellis_meta_target($1,true)', [fresh.branchId]), 'ready');
    });
    assert.equal(await reads(), 0);
  });

  await t.test('service-only RPCs reject mismatched sessions, inactive staff and unrelated branches before Vault', async () => {
    for (const role of ['anon', 'authenticated']) {
      await denied(setup('status', owner, role, 'service_role'));
      await denied(step('options', owner, role, 'service_role'));
      assert.equal(await scalar(`SELECT has_table_privilege($1,'private.trellis_meta_page_approvals',
        'SELECT,INSERT,UPDATE,DELETE')`, [role]), false);
    }
    await denied(setup('status', owner, 'service_role', 'authenticated'));
    for (const [actor, session] of [[13,33],[14,34],[11,32],[11,36],[11,99],[99,31]]) {
      const input = { ...owner, actorId: id(actor), sessionId: id(session) };
      await denied(status(input));
      await denied(step('options', input));
    }
    for (const branch of [5,6,7,99]) await denied(status({ ...owner, branchId: id(branch) }));
    await denied(status({ ...owner, platform: 'instagram' }));
    await denied(setup('rotate', owner));
    await fault("UPDATE branches SET website_url='https://hellopera.com.example.org/' WHERE slug='pera'",
      () => denied(status(fresh)));
    await fault("UPDATE branches SET is_active=false WHERE slug='frontageiq'", () => denied(status()));
    assert.equal(await reads(), 0);
  });

  const approve = input => setup('approve', input);
  const first = confirmation(owner, await status());
  const prior = `WHERE id='${old.id}'`;
  await t.test('only an exact fresh confirmation can supersede an empty, idle legacy binding', async () => {
    for (const patch of [{ appId: previous }, { pageId: pages[1][2] }, { branchId: id(2), pageId: pages[1][2] },
      { revision: '0'.repeat(64) }, { sourceId: id(41) }, { sessionId: id(35) }, admin]) {
      await denied(approve({ ...first, ...patch }));
    }
    const blocked = async () => {
      assert.equal((await status()).state, 'blocked');
      await denied(approve(confirmation(owner, await status())));
      assert.ok(await scalar(`SELECT revoked_at IS NULL FROM private.meta_bindings ${prior}`));
    };
    for (const edit of [
      `DELETE FROM private.meta_admin_audit WHERE binding_id='${old.id}'`,
      ...[`actor_id='${owner.actorId}'`, `source_id='${id(42)}'`, 'facebook_revision=gen_random_bytes(32)',
        "binding_id=(SELECT id FROM private.meta_bindings WHERE branch_slug='rejoice')"]
        .map(assignment => `UPDATE private.meta_admin_audit SET ${assignment} WHERE binding_id='${old.id}'`),
      `UPDATE private.meta_bindings SET source_revision=gen_random_bytes(32) ${prior}`,
      `UPDATE private.meta_bindings SET verified_at=now() ${prior}`,
      `UPDATE private.meta_bindings SET page_token_encrypted=gen_random_bytes(32), expires_at=now()+interval '1 day' ${prior}`,
      `UPDATE private.meta_bindings SET page_id='${pages[3][2]}' ${prior}`,
      `UPDATE social_credentials SET app_secret_encrypted=encode(gen_random_bytes(32),'base64') WHERE id='${id(41)}'`,
      `UPDATE social_credentials SET platform_user_id='${old.pageId}' WHERE id='${id(42)}'`,
      `INSERT INTO private.meta_attempts(binding_id,actor_id,session_id,state_digest,status,code_encrypted,expires_at)
        VALUES ('${old.id}','${owner.actorId}','${owner.sessionId}',gen_random_bytes(32),'returned',
          gen_random_bytes(32),now()-interval '1 minute')`,
      ...['pending', 'returned', 'checking'].map(state => `
        INSERT INTO private.meta_attempts(binding_id,actor_id,session_id,state_digest,status,code_encrypted)
        VALUES ('${old.id}','${owner.actorId}','${owner.sessionId}',gen_random_bytes(32),'${state}',
          CASE WHEN '${state}'='returned' THEN gen_random_bytes(32) END)`),
    ]) await fault(edit, blocked);
    await fault('UPDATE vault.secrets SET id=gen_random_uuid()', () => denied(approve(first)));
    // An approval receipt failure must also roll back the replacement.
    await fault(`CREATE FUNCTION private.reject_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'injected failure'; END $$;
      CREATE TRIGGER reject_fixture BEFORE INSERT ON private.trellis_meta_page_approvals
        FOR EACH ROW EXECUTE FUNCTION private.reject_fixture()`, async () => {
      await denied(approve(first));
      assert.ok(await scalar(`SELECT revoked_at IS NULL FROM private.meta_bindings ${prior}`));
      assert.equal(await scalar('SELECT count(*)::int FROM private.meta_bindings'), 4);
    });
    assert.equal(await reads(), 0);
  });

  const targets = [];
  await t.test('the four approvals are distinct, audited, and confer no login or grant', async () => {
    for (const [i, [, pageName, pageId]] of pages.entries()) {
      const actor = actorFor(i);
      const info = await status(actor);
      assert.match(info.revision, /^[a-f0-9]{64}$/);
      assert.deepEqual(info, { pageName, pageId, appId: app, appLabel: 'Trellis',
        revision: info.revision, canRotate: false, state: 'ready' });
      assert.deepEqual(await options(actor), []);
      const input = confirmation(actor, info);
      assert.deepEqual(await approve(input), { success: true });
      await denied(approve(input));
      assert.equal((await status(actor)).state, 'approved');
      const [b] = await options(actor);
      assert.deepEqual(b, { id: b.id, appId: app, appLabel: 'Trellis', pageName, pageId,
        connected: false, instagramId: null, expiresAt: null });
      assert.deepEqual(await options({ ...actor, platform: 'instagram' }), []);
      targets.push({ ...actor, bindingId: b.id, pageId, instagramId: null });
    }
    assert.ok(await scalar(`SELECT count(*)=4 AND count(a.replaced_id)=3 AND bool_and(
        b.source_id IS NULL AND b.app_secret_id='${id(50)}' AND b.page_token_encrypted IS NULL AND b.verified_at IS NULL
        AND b.approved_by=a.actor_id AND b.page_id=a.page_id AND b.branch_id=a.branch_id)
      FROM private.meta_bindings b JOIN private.trellis_meta_page_approvals a ON a.binding_id=b.id`));
    assert.equal(await reads(), 0);
    await unchanged();
  });

  await t.test('single-use consent cannot cross Pages, actors, sessions, app revisions or approved scopes', async () => {
    const target = targets[0];
    for (const patch of [
      { pageId: self.pageId }, { bindingId: old.id }, { bindingId: targets[1].bindingId }, { platform: 'instagram' },
      { branchId: rejoice.branchId }, { branchId: targets[1].branchId },
    ]) await denied(step('begin', { ...target, ...patch }));
    const start = await step('begin', target);
    const request = { ...owner, attemptId: start.attemptId };
    const callback = { state: start.state, code: crypto.randomUUID() };
    assert.equal(start.appId, app);
    assert.deepEqual(await step('claim', request), { pending: true });
    await step('callback', callback);
    await denied(step('callback', callback));
    for (const patch of [admin, { sessionId: id(35) }, { branchId: id(2) }]) {
      await denied(step('claim', { ...request, ...patch }));
    }
    for (const change of [
      "UPDATE vault.secrets SET name='renamed'",
      'DELETE FROM vault.secrets',
      "UPDATE vault.secrets SET updated_at=updated_at+interval '1 minute'",
      "UPDATE vault.secrets SET secret=encode(gen_random_bytes(32),'base64')",
      'DELETE FROM private.trellis_meta_page_approvals',
    ]) await fault(change, async () => {
      assert.deepEqual(await options(), []);
      await denied(step('begin', target));
      await denied(step('claim', request));
    });
    assert.equal(await reads(), 0);
    const claim = await step('claim', request);
    assert.ok(claim.appSecret === secret && claim.appId === app && claim.pageId === target.pageId && claim.code === callback.code);
    await denied(step('begin', target));
    await denied(step('begin', { ...target, ...admin }));
    await denied(step('claim', request));
    assert.equal(await reads(), 1);
    const grant = grantFor(request, claim);
    for (const patch of [
      { branchId: id(2) }, { pageId: targets[1].pageId }, { pageName: self.pageName }, { instagramId: '222' },
      { scopes: [...scopes, 'pages_manage_posts'] }, { expiresAt: '2000-01-01T00:00:00Z' },
    ]) await denied(step('commit', { ...grant, ...patch }));
    await fault("UPDATE vault.secrets SET name='renamed'", () => denied(step('commit', grant)));
    await step('fail', request);
    await denied(step('commit', grant));
    assert.equal((await options())[0].connected, false);
  });

  await t.test('HTTP handler preserves isolated grants through the dedicated Page app upgrades', async t => {
    const endpoint = 'https://hub.invalid/social-oauth';
    const briefSql = await migration(briefStamp);
    const brief = actorFor(1);
    const former = targets[1];
    const connect = async i => {
      const { branchId, platform, actorId, sessionId, bindingId, pageId, instagramId } = targets[i];
      const { appId: expectedApp, appLabel: expectedLabel } = apps[i];
      const code = crypto.randomUUID();
      const grant = grantFor({}, { pageId, pageName: pages[i][1] });
      let calls = 0;
      const deps = {
        appOrigin: 'https://trellis.invalid', redirectUri: endpoint + '/callback', step,
        adminStep: (action, input) => setup(action === 'adminStatus' ? 'status' : 'approve', input),
        authenticate: async () => ({ actorId, sessionId, role: i ? 'admin' : 'owner' }),
        verify: async data => {
          calls++;
          assert.ok(data.businessVerified && data.appSecret === appSecrets[i] && data.appId === expectedApp &&
            data.code === code && data.pageId === pageId && data.pageName === grant.pageName);
          return grant;
        },
      };
      const request = async (action, data = {}, expected = 200) => {
        const response = await handleMetaRequest(new Request(endpoint, {
          method: 'POST', headers: { origin: deps.appOrigin, 'content-type': 'application/json' },
          body: JSON.stringify({ action, branchId, platform, ...data }),
        }), deps);
        assert.equal(response.status, expected, action);
        const body = await response.text();
        assert.ok(![...appSecrets, code, grant.pageToken, 'appSecret', 'pageToken', '_encrypted'].some(v => body.includes(v)));
        return JSON.parse(body);
      };
      const info = await request('adminStatus');
      assert.deepEqual([info.state, info.appId, info.appLabel], ['approved', expectedApp, expectedLabel]);
      const [binding] = (await request('options')).bindings;
      assert.deepEqual([binding.id, binding.appLabel, binding.connected], [bindingId, expectedLabel, false]);
      const { attemptId, authorizationUrl } = await request('begin', { bindingId, pageId, instagramId });
      const auth = new URL(authorizationUrl).searchParams;
      assert.equal(auth.get('client_id'), expectedApp);
      assert.equal(auth.get('scope'), scopes.join(','));
      await request('finish', { attemptId }, 409);
      const redirect = new URL(deps.redirectUri);
      redirect.search = new URLSearchParams({ state: auth.get('state'), code });
      const result = await handleMetaRequest(new Request(redirect), deps);
      assert.ok(result.ok && !(await result.text()).includes(code));
      assert.equal((await request('finish', { attemptId })).pageId, pageId);
      await request('finish', { attemptId }, 400);
      assert.equal(calls, 1);
      assert.equal((await request('options')).bindings[0].connected, true);
      assert.ok(await scalar(`SELECT pgp_sym_decrypt(page_token_encrypted,get_encryption_key())=$2
        FROM private.meta_bindings WHERE id=$1`, [bindingId, grant.pageToken]));
    };

    const preserved = async () => {
      await unchanged();
      for (const [snapshot, table] of [
        ['before_receipts', 'private.trellis_meta_page_approvals'],
        ['before_logins', 'private.meta_attempts'],
      ]) assert.ok(await scalar(`SELECT NOT EXISTS (SELECT FROM ${snapshot} s WHERE NOT EXISTS
        (SELECT FROM ${table} c WHERE to_jsonb(c) @> to_jsonb(s)))`));
      assert.ok(await scalar(`SELECT NOT EXISTS (SELECT * FROM before_pilot WHERE id <> $1 AND
          (page_token_encrypted IS NOT NULL OR revoked_at IS NOT NULL) EXCEPT TABLE private.meta_bindings)`,
        [former.bindingId]));
      const [frontage] = await options();
      assert.ok(frontage.connected && frontage.appId === app && frontage.id === targets[0].bindingId);
    };

    await t.test('installation preserves active Frontage and Rejoice grants and the failed Morning Brief attempt', async () => {
      await connect(0);
      const start = await step('begin', former);
      const request = { ...brief, attemptId: start.attemptId };
      await step('callback', { state: start.state, code: crypto.randomUUID() });
      const claim = await step('claim', request);
      assert.ok(claim.appId === app && claim.appSecret === secret);
      await step('fail', request);
      await exec(`
        CREATE TEMP TABLE before_pilot AS TABLE private.meta_bindings;
        CREATE TEMP TABLE before_receipts AS TABLE private.trellis_meta_page_approvals;
        CREATE TEMP TABLE before_logins AS TABLE private.meta_attempts;
      `);
      await exec(briefSql);
      await exec(briefSql);
      assert.ok(await scalar('SELECT NOT EXISTS (TABLE before_pilot EXCEPT TABLE private.meta_bindings)'));
      await preserved();
      const info = await status(brief);
      assert.deepEqual([info.appId, info.appLabel, info.pageId, info.state],
        [briefApp, briefLabel, former.pageId, 'missing_secret']);
      await denied(approve(confirmation(brief, info)));
      await denied(step('begin', former));
      assert.deepEqual(await options(brief), []);
      assert.equal(await reads(), 3);
    });

    await stage(1);
    const ready = await status(brief);
    const input = confirmation(brief, ready);
    await t.test('only the audited, idle and empty original Trellis approval is eligible', async () => {
      assert.deepEqual([ready.state, ready.appId, ready.pageId], ['ready', briefApp, former.pageId]);
      await denied(setup('approve', input, 'authenticated', 'service_role'));
      await denied(setup('approve', input, 'service_role', 'authenticated'));
      for (const patch of [
        { appId: app }, { appId: previous }, { pageId: targets[0].pageId }, { branchId: id(1) },
        { actorId: owner.actorId, sessionId: owner.sessionId }, { sessionId: owner.sessionId },
        { actorId: id(14), sessionId: id(34) }, { revision: '0'.repeat(64) },
      ]) await denied(approve({ ...input, ...patch }));
      const prior = `WHERE id='${former.bindingId}'`;
      const audit = `WHERE binding_id='${former.bindingId}'`;
      for (const edit of [
        `DELETE FROM private.trellis_meta_page_approvals ${audit}`,
        ...[`actor_id='${owner.actorId}'`, `secret_id='${id(51)}'`, 'secret_revision=gen_random_bytes(32)',
          `branch_id='${id(1)}'`, `page_id='${targets[0].pageId}'`]
          .map(field => `UPDATE private.trellis_meta_page_approvals SET ${field} ${audit}`),
        `DELETE FROM vault.secrets WHERE id='${id(50)}'`,
        `UPDATE vault.secrets SET updated_at=updated_at+interval '1 second' WHERE id='${id(50)}'`,
        `UPDATE private.meta_bindings SET verified_at=now() ${prior}`,
        `UPDATE private.meta_bindings SET page_token_encrypted=gen_random_bytes(32),expires_at=now()+interval '1 hour' ${prior}`,
        `UPDATE private.meta_attempts SET status='returned',code_encrypted=gen_random_bytes(32),
          expires_at=now()-interval '1 minute' ${audit}`,
        ...['pending', 'checking', 'connected'].map(state => `UPDATE private.meta_attempts SET status='${state}' ${audit}`),
      ]) await fault(edit, async () => {
        const blocked = await status(brief);
        assert.equal(blocked.state, 'blocked');
        await denied(approve(confirmation(brief, blocked)));
        assert.ok(await scalar(`SELECT revoked_at IS NULL FROM private.meta_bindings ${prior}`));
      });
      await fault(`UPDATE vault.secrets SET id=gen_random_uuid() WHERE id='${id(51)}'`, () => denied(approve(input)));
      await fault(`DELETE FROM vault.secrets WHERE id='${id(51)}';
        UPDATE vault.secrets SET name='trellis_morning_brief_meta_app_secret' WHERE id='${id(50)}'`, async () => {
        // A previously used slot still belongs to the original app even
        // after its name changes and the old binding is explicitly revoked.
        await step('revoke', former);
        assert.equal((await status(brief)).state, 'blocked');
      });
      await fault('SELECT 1', () => assert.rejects(exec(`UPDATE private.trellis_meta_page_approvals
        SET app_id='${briefApp}' WHERE binding_id='${targets[0].bindingId}'`), { code: '23514' }));
      assert.equal(await reads(), 3);
    });

    await t.test('fresh approval pins the new app, receipt and slot to Morning Brief alone', async () => {
      assert.deepEqual(await approve(input), { success: true });
      await denied(approve(input));
      await denied(step('begin', former));
      const [binding] = await options(brief);
      assert.deepEqual([binding.appId, binding.appLabel, binding.pageId, binding.connected],
        [briefApp, briefLabel, former.pageId, false]);
      assert.ok(await scalar(`SELECT a.app_id=$1 AND a.secret_id=$2 AND a.replaced_id=$3 AND b.app_secret_id=a.secret_id
          AND b.source_revision=a.secret_revision AND prior.revoked_at IS NOT NULL AND prior.revoked_by=a.actor_id
        FROM private.trellis_meta_page_approvals a JOIN private.meta_bindings b ON b.id=a.binding_id
        JOIN private.meta_bindings prior ON prior.id=a.replaced_id WHERE a.binding_id=$4`,
        [briefApp,id(51),former.bindingId,binding.id]));
      targets[1] = { ...former, bindingId: binding.id };
      await denied(step('begin', { ...targets[1], pageId: targets[0].pageId }));
      await denied(step('begin', { ...targets[0], bindingId: binding.id }));
      const pending = await step('begin', targets[1]);
      const request = { ...brief, attemptId: pending.attemptId };
      await step('callback', { state: pending.state, code: crypto.randomUUID() });
      await fault(`UPDATE vault.secrets SET secret=encode(gen_random_bytes(32),'base64') WHERE id='${id(51)}'`, async () => {
        assert.equal((await status(brief)).state, 'blocked');
        assert.deepEqual(await options(brief), []);
        await denied(step('claim', request));
        await denied(step('begin', targets[1]));
        await preserved();
      });
      await step('cancel', request);
      assert.equal(await reads(), 3);
      await connect(1);
      await preserved();
    });

    await t.test('Sweetwater and Pera installation preserves previous grants, pending approvals and audit history', async () => {
      await exec(sql);
      await exec(briefSql);
      const [binding] = await options(brief);
      assert.ok(binding.connected && binding.appId === briefApp && binding.id === targets[1].bindingId);
      await fault(`DELETE FROM vault.secrets WHERE id='${id(50)}'`, async () => {
        assert.deepEqual(await options(), []);
        assert.ok((await options(brief))[0].connected);
      });
      await exec(`
        CREATE TEMP TABLE prior_routes AS TABLE private.meta_bindings;
        CREATE TEMP TABLE prior_receipts AS TABLE private.trellis_meta_page_approvals;
        CREATE TEMP TABLE prior_attempts AS TABLE private.meta_attempts;
      `);
      const successor = await migration(dedicatedStamp);
      await exec(successor);
      await exec(successor);
      assert.ok(await scalar('SELECT NOT EXISTS (TABLE prior_routes EXCEPT TABLE private.meta_bindings)'));
      for (const i of [2, 3]) {
        const actor = actorFor(i);
        const info = await status(actor);
        assert.deepEqual([info.appId, info.appLabel, info.pageId, info.state],
          [apps[i].appId, apps[i].appLabel, targets[i].pageId, 'missing_secret']);
        assert.deepEqual(await options(actor), []);
        await denied(approve(confirmation(actor, info)));
        await denied(step('begin', targets[i]));
      }
      await denied(status(actorFor(4))); // Pera Home
      await denied(options(actorFor(4)));
      await fault("UPDATE branches SET website_url='https://hellopera.com.example.org/' WHERE slug='pera'",
        () => denied(status(actorFor(3))));
      await stage(2);
      assert.equal((await status(actorFor(3))).state, 'missing_secret');
      await stage(3);
      assert.equal(await reads(), 4);
      await preserved();
    });

    for (const i of [2, 3]) await t.test(pages[i][1] + ' requires its own app, Vault revision and Page approval', async () => {
      const actor = actorFor(i), old = targets[i], other = i === 2 ? 3 : 2;
      const info = await status(actor);
      assert.deepEqual([info.state, info.appId, info.pageId], ['ready', apps[i].appId, old.pageId]);
      const input = confirmation(actor, info);
      const before = await reads();
      for (const patch of [
        { appId: app }, { appId: apps[other].appId }, { pageId: targets[other].pageId },
        { branchId: targets[other].branchId }, { branchId: id(5) }, { revision: '0'.repeat(64) },
      ]) await denied(approve({ ...input, ...patch }));
      const slot = `WHERE id='${id(50 + i)}'`;
      await fault(`UPDATE vault.secrets SET updated_at=updated_at+interval '1 second' ${slot}`,
        () => denied(approve(input)));
      for (const edit of [
        `DELETE FROM private.trellis_meta_page_approvals WHERE binding_id='${old.bindingId}'`,
        `UPDATE private.meta_bindings SET verified_at=now() WHERE id='${old.bindingId}'`,
        `UPDATE vault.secrets SET secret=encode(gen_random_bytes(32),'base64') WHERE id='${id(50)}'`,
        `INSERT INTO private.meta_attempts(binding_id,actor_id,session_id,state_digest,status)
          VALUES ('${old.bindingId}','${actor.actorId}','${actor.sessionId}',gen_random_bytes(32),'checking')`,
      ]) await fault(edit, async () => {
        const blocked = await status(actor);
        assert.equal(blocked.state, 'blocked');
        await denied(approve(confirmation(actor, blocked)));
      });
      assert.deepEqual(await approve(input), { success: true });
      await denied(approve(input));
      await denied(step('begin', old));
      const [binding] = await options(actor);
      assert.ok(!binding.connected && binding.id !== old.bindingId && binding.appId === apps[i].appId);
      assert.ok(await scalar(`SELECT a.replaced_id=$2 AND a.secret_id=$3 AND a.app_id=$4
          AND a.secret_revision=b.source_revision AND b.app_secret_id=a.secret_id AND b.page_token_encrypted IS NULL
        FROM private.trellis_meta_page_approvals a JOIN private.meta_bindings b ON b.id=a.binding_id
        WHERE a.binding_id=$1`, [binding.id, old.bindingId, id(50+i), apps[i].appId]));
      targets[i] = { ...old, bindingId: binding.id };
      await denied(step('begin', { ...targets[i], bindingId: targets[other].bindingId }));
      await denied(step('begin', { ...targets[i], branchId: id(5) }));
      await fault(`DELETE FROM vault.secrets ${slot}`, async () => {
        assert.deepEqual(await options(actor), []);
        await denied(step('begin', targets[i]));
      });
      assert.equal(await reads(), before);
      await connect(i);
      await preserved();
    });

    await t.test('replaying the current master Meta block twice preserves all four independent grants', async () => {
      await exec('CREATE TEMP TABLE all_grants AS TABLE private.meta_bindings');
      await exec(await migration(publishingStamp));
      assert.equal(await scalar('SELECT count(*)::int FROM private.meta_publish_grants'), 0);
      assert.ok(await scalar("SELECT bool_and(purpose='read') FROM private.meta_attempts"));
      for (let pass = 0; pass < 2; pass++) {
        for (const file of master) await exec(await migration(file));
        for (const [i, route] of apps.entries()) {
          const [binding] = await options(actorFor(i));
          assert.ok(binding.connected && binding.id === targets[i].bindingId && binding.appId === route.appId);
        }
      }
      for (const [prior, current] of [
        ['all_grants', 'meta_bindings'], ['prior_receipts', 'trellis_meta_page_approvals'], ['prior_attempts', 'meta_attempts'],
      ]) assert.ok(await scalar(`SELECT NOT EXISTS (SELECT FROM ${prior} s WHERE NOT EXISTS
        (SELECT FROM private.${current} c WHERE to_jsonb(c) @> to_jsonb(s)))`));
      assert.ok(await scalar(`SELECT NOT EXISTS (SELECT * FROM prior_routes WHERE page_token_encrypted IS NOT NULL
        EXCEPT TABLE private.meta_bindings)`));
      // Swapping the two names cannot transfer either authorization.
      await fault(`
        UPDATE vault.secrets SET name='temporary' WHERE id='${id(52)}';
        UPDATE vault.secrets SET name='${apps[2].slot}' WHERE id='${id(53)}';
        UPDATE vault.secrets SET name='${apps[3].slot}' WHERE id='${id(52)}';
      `, async () => {
        for (const i of [2, 3]) {
          assert.equal((await status(actorFor(i))).state, 'blocked');
          assert.deepEqual(await options(actorFor(i)), []);
          await denied(step('begin', targets[i]));
        }
        assert.ok((await options(brief))[0].connected);
        await preserved();
      });
    });
    assert.ok(await scalar(`SELECT count(*)=4 AND count(DISTINCT pgp_sym_decrypt(page_token_encrypted,get_encryption_key()))=4
      FROM private.meta_bindings WHERE app_secret_id IS NOT NULL AND revoked_at IS NULL`));
    assert.ok(await scalar('SELECT NOT EXISTS(SELECT FROM private.meta_attempts WHERE code_encrypted IS NOT NULL)'));
    assert.equal(await reads(), 6);
    await unchanged();
    await t.test('publishing requires separate Page consent and one approved dispatch', async t => {
      await exercisePublishing(t, { targets, appSecrets, master, rpc, step, options, denied, scalar, exec, fault, reads });
    });
    await unchanged();
    await step('revoke', { ...owner, bindingId: targets[0].bindingId });
    await denied(approve(first));
    assert.deepEqual(await options(), []);
    for (const target of targets.slice(1)) assert.ok((await options(target))[0].connected);
    await unchanged();
  });
  await t.test('a malformed Vault entry fails at the first authorized claim without falling back to Rejoice', async () => {
    await fault(`UPDATE vault.secrets SET secret=encode(pgp_sym_encrypt('invalid',get_encryption_key()),'base64')`,
      async () => {
        const before = await reads();
        await approve(confirmation(owner, await status()));
        const [binding] = await options();
        const start = await step('begin', { ...owner, bindingId: binding.id, pageId: binding.pageId, instagramId: null });
        await step('callback', { state: start.state, code: crypto.randomUUID() });
        assert.equal(await reads(), before);
        const request = { ...owner, attemptId: start.attemptId };
        await denied(step('claim', request));
        assert.equal(await reads(), before + 1);
        await step('cancel', request);
        assert.equal((await options())[0].connected, false);
        await unchanged();
      });
  });
  await exec('ROLLBACK');
});

// Reuse the upgraded Hub, including all four real read state machines. These
// probes stop at the service boundary. No provider or scheduler is invoked.
async function exercisePublishing(t, { targets, appSecrets, master, rpc, step, options, denied, scalar, exec, fault, reads }) {
  const dispatch = rpc('trellis_facebook_dispatch');
  const publishScopes = [...scopes, 'pages_manage_posts'];
  const publish = i => ({ ...actorFor(i), publishing: true });
  const begin = i => ({ ...targets[i], publishing: true, confirmed: true });
  const details = i => ({
    ...actorFor(i), bindingId: targets[i].bindingId, pageId: targets[i].pageId,
    caption: 'Synthetic review for ' + pages[i][1], imageUrl: null,
  });
  const disable = i => ({ ...publish(i), bindingId: targets[i].bindingId, pageId: targets[i].pageId, confirmed: true });
  const history = () => scalar('SELECT count(*)::int FROM scheduled_social_posts');
  const connected = async i => (await options(publish(i)))[0]?.connected === true;
  const tokens = targets.map(() => crypto.randomUUID());
  const activeReads = async () => {
    assert.ok(await scalar('SELECT NOT EXISTS (TABLE all_grants EXCEPT TABLE private.meta_bindings)'));
    for (const [i, target] of targets.entries()) {
      const [binding] = await options(actorFor(i));
      assert.ok(binding.connected && binding.id === target.bindingId);
    }
  };
  const wrongActor = { actorId: id(13), sessionId: id(33) };
  const disabled = { actorId: id(14), sessionId: id(34) };
  await t.test('read access confers no publish authority, queue entry or browser rights', async () => {
    const before = await reads();
    for (const role of ['anon', 'authenticated']) {
      for (const table of ['private.meta_publish_grants', 'private.meta_facebook_dispatches']) {
        assert.equal(await scalar("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE')", [role, table]), false);
      }
      await denied(step('begin', begin(0), role, 'service_role'));
      await denied(dispatch('prepare', details(0), role, 'service_role'));
    }
    assert.equal(await scalar(`SELECT has_function_privilege('service_role',
      'private.trellis_publish_grant(uuid,uuid,text)','EXECUTE')`), false);
    await denied(step('begin', begin(0), 'service_role', 'authenticated'));
    for (const patch of [
      wrongActor, disabled, { sessionId: id(36) }, { sessionId: admin.sessionId }, { branchId: id(5) },
      { branchId: rejoice.branchId }, { bindingId: targets[1].bindingId }, { pageId: targets[1].pageId },
      { confirmed: false }, { confirmed: undefined }, { platform: 'instagram' },
    ]) await denied(step('begin', { ...begin(0), ...patch }));
    for (const i of targets.keys()) {
      const [b] = await options(publish(i));
      assert.ok(b.id === targets[i].bindingId && !b.connected && b.expiresAt === null);
      await denied(dispatch('prepare', details(i)));
    }
    await fault(`UPDATE private.meta_bindings SET expires_at=now()-interval '1 minute'
      WHERE id='${targets[0].bindingId}'`, async () => {
      assert.deepEqual(await options(publish(0)), []);
      await denied(step('begin', begin(0)));
    });
    assert.equal(await history(), 0);
    assert.equal(await reads(), before);
  });

  await t.test('OAuth attempts, claims and grants are purpose-specific, single-use and bound to current read access', async () => {
    const read = await step('begin', targets[0]);
    const readAttempt = { ...owner, attemptId: read.attemptId };
    await step('callback', { state: read.state, code: crypto.randomUUID() });
    await denied(step('claim', { ...readAttempt, publishing: true }));
    await step('cancel', readAttempt);
    for (const i of targets.keys()) {
      const start = await step('begin', begin(i));
      const input = { ...publish(i), attemptId: start.attemptId };
      const wrongPurpose = { ...actorFor(i), attemptId: start.attemptId };
      const callback = { state: start.state, code: crypto.randomUUID() };
      assert.equal(start.appId, apps[i].appId);
      assert.deepEqual(await step('claim', input), { pending: true });
      await step('callback', callback);
      await denied(step('callback', callback));
      const before = await reads();
      for (const action of ['claim', 'cancel', 'fail']) await denied(step(action, wrongPurpose));
      await denied(step('claim', { ...input, branchId: targets[(i + 1) % 4].branchId }));
      await fault(`UPDATE private.meta_bindings SET page_token_encrypted=gen_random_bytes(32)
        WHERE id='${targets[i].bindingId}'`, () => denied(step('claim', input)));
      assert.equal(await reads(), before);
      const claim = await step('claim', input);
      assert.ok(claim.publishing && claim.code === callback.code && claim.appSecret === appSecrets[i]
        && claim.appId === apps[i].appId && claim.pageId === targets[i].pageId);
      await denied(step('claim', input));
      const grant = { ...grantFor(input, claim), pageToken: tokens[i], scopes: publishScopes };
      for (const patch of [
        { publishing: undefined, scopes }, { scopes }, { scopes: [...publishScopes, 'business_management'] },
        { pageId: targets[(i+1)%4].pageId }, { expiresAt: '2000-01-01T00:00:00Z' },
      ]) await denied(step('commit', { ...grant, ...patch }));
      await fault(`UPDATE vault.secrets SET updated_at=updated_at+interval '1 second' WHERE id='${id(50+i)}'`,
        () => denied(step('commit', grant)));
      await denied(dispatch('prepare', details(i)));
      assert.deepEqual(await step('commit', grant), { success: true });
      await denied(step('commit', grant));
      assert.ok(await connected(i));
      assert.ok(await scalar(`SELECT pgp_sym_decrypt(page_token_encrypted,get_encryption_key())=$2
        FROM private.meta_publish_grants WHERE binding_id=$1 AND revoked_at IS NULL`, [targets[i].bindingId,tokens[i]]));
    }
    for (const file of master) await exec(await migration(file));
    await activeReads();
    for (const i of targets.keys()) assert.ok(await connected(i));
    assert.equal(await history(), 0);
  });

  const digest = createHash('sha256').update('test').digest('hex');
  const image = (i, extension = 'jpg') => 'https://horvjqqifgrzxesuxtfm.supabase.co/storage/v1/object/public/avatars/social/'
    + pages[i][0] + '-1700000000000-' + digest + '.' + extension;
  const prepare = async body => {
    const review = await dispatch('prepare', body);
    assert.deepEqual(Object.keys(review).sort(), ['appId','caption','expiresAt','imageUrl','pageId','pageName','reviewId']);
    assert.ok(review.caption === body.caption && review.pageId === body.pageId && review.imageUrl === body.imageUrl);
    return { ...body, reviewId: review.reviewId };
  };
  const expiredGrant = `UPDATE private.meta_publish_grants SET expires_at=now()-interval '1 minute'
    WHERE binding_id='${targets[0].bindingId}'`;
  await t.test('changed media, Page, staff, grant, approval or deadline blocks the review before any claim', async () => {
    const body = details(0);
    await denied(dispatch('prepare', body, 'service_role', 'authenticated'));
    for (const role of ['anon', 'authenticated']) await denied(dispatch('prepare', body, role, 'service_role'));
    for (const patch of [wrongActor, disabled, { sessionId: id(36) }, { platform: 'instagram' },
      { branchId: id(2) }, { pageId: targets[1].pageId }, { bindingId: targets[1].bindingId },
      { caption: ' ' }, { caption: 'x'.repeat(5001) }, { caption: '🪴'.repeat(2501) }, { caption: 'tab\there' },
      { imageUrl: image(1) }, { imageUrl: image(0) + '?other' },
      { imageUrl: image(0).replace(digest, 'abc123') }, { imageUrl: image(0).replace(digest, digest.toUpperCase()) },
      { imageUrl: image(0, 'svg') },
      { imageUrl: 'https://fixture.invalid/photo.jpg' }, { postId: '1' },
    ]) await denied(dispatch('prepare', { ...body, ...patch }));
    for (const ext of ['jpg','jpeg','PNG','webp']) await prepare({ ...body, imageUrl: image(0, ext) });
    const review = await prepare(body);
    for (const patch of [admin, { sessionId: id(35) }, { caption: body.caption + '!' }, { imageUrl: image(0) },
      { reviewId: id(99) }, { pageId: targets[2].pageId }, { branchId: id(3) },
    ]) await denied(dispatch('claim', { ...review, ...patch }));
    for (const change of [
      expiredGrant,
      `UPDATE trellis_users SET status='disabled' WHERE id='${owner.actorId}'`,
      `UPDATE private.meta_publish_grants SET expires_at=expires_at-interval '1 minute'`,
      `UPDATE private.meta_bindings SET verified_at=verified_at-interval '1 minute'`,
      `UPDATE private.trellis_meta_page_approvals SET approved_at=approved_at-interval '1 minute'`,
      `UPDATE vault.secrets SET name='retired' WHERE id='${id(50)}'`,
      `UPDATE private.meta_facebook_dispatches SET created_at=now()-interval '11 minutes',
        expires_at=now()-interval '1 minute' WHERE id='${review.reviewId}'`,
    ]) await fault(change, () => denied(dispatch('claim', review)));
    await fault('SELECT 1', async () => {
      // A new consent for the same Page is still a different authorization.
      const start = await step('begin', begin(0));
      const next = { ...publish(0), attemptId: start.attemptId };
      await step('callback', { state: start.state, code: crypto.randomUUID() });
      const claim = await step('claim', next);
      await step('commit', { ...grantFor(next, claim), scopes: publishScopes,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
      assert.ok(await connected(0));
      assert.ok(await scalar(`SELECT count(*)=2 AND bool_and(g.expires_at<=b.expires_at)
          AND count(g.page_token_encrypted)=1 AND count(g.revoked_at)=1
        FROM private.meta_publish_grants g JOIN private.meta_bindings b ON b.id=g.binding_id
        WHERE b.id=$1`, [body.bindingId]));
      await denied(dispatch('claim', review));
    });
    await denied(dispatch('record', { ...review, postId: null }));
    assert.equal(await history(), 0);
  });

  await t.test('interleaved owner and admin reviews yield one claim, one validated receipt and no queued work', async () => {
    const body = { ...details(0), caption: 'An exact synthetic caption.\nSecond line.' };
    const review = await prepare(body);
    const other = await prepare({ ...body, ...admin });
    assert.notEqual(review.reviewId, other.reviewId);
    assert.equal(await history(), 0);
    const claim = await dispatch('claim', review);
    assert.ok(claim.pageToken === tokens[0] && claim.pageId === body.pageId && claim.appId === apps[0].appId);
    await denied(dispatch('claim', review));
    await denied(dispatch('claim', other));
    await denied(dispatch('prepare', body));
    const receipt = { ...review, postId: body.pageId + '_9001' };
    for (const patch of [{ postId: targets[1].pageId + '_9001' }, { postId: '9001' }, { caption: 'changed' }, admin]) {
      await denied(dispatch('record', { ...receipt, ...patch }));
    }
    assert.equal(await history(), 0);
    for (let i = 0; i < 2; i++) assert.deepEqual(await dispatch('record', receipt), { success: true });
    await denied(dispatch('record', { ...receipt, postId: null }));
    await denied(dispatch('claim', other));
    await denied(dispatch('prepare', body));
    assert.equal(await history(), 1);
    assert.ok(await scalar(`SELECT status='published' AND branch_id=$1 AND caption=$2 AND post_id=$3
      AND published_at IS NOT NULL AND media_urls='[]'::jsonb AND created_by=$4 AND platform='facebook'
      FROM scheduled_social_posts`, [body.branchId,body.caption,receipt.postId,owner.actorId]));
  });

  await t.test('an ambiguous receipt consumes the claim permanently without a published row', async () => {
    const body = details(1);
    const review = await prepare(body);
    const duplicate = await prepare(body);
    assert.ok((await dispatch('claim', review)).pageToken === tokens[1]);
    const ambiguous = { ...review, postId: null };
    for (let i = 0; i < 2; i++) assert.deepEqual(await dispatch('record', ambiguous), { success: true });
    await denied(dispatch('record', { ...review, postId: body.pageId + '_9002' }));
    await denied(dispatch('claim', duplicate));
    await denied(dispatch('prepare', body));
    assert.ok(await scalar(`SELECT status='uncertain' AND post_id IS NULL AND history_id IS NULL
      FROM private.meta_facebook_dispatches WHERE id=$1`, [review.reviewId]));
    assert.equal(await history(), 1);
  });

  await t.test('a photo reupload cannot replace the reviewed URL or bypass a sending or uncertain claim', async () => {
    const body = { ...details(1), imageUrl: image(1) };
    const again = { ...body, imageUrl: image(1).replace('1700000000000', '1700000001000') };
    const review = await prepare(body);
    const duplicate = await prepare(again);
    await denied(dispatch('claim', { ...review, imageUrl: again.imageUrl }));
    assert.ok((await dispatch('claim', review)).pageToken === tokens[1]);
    await denied(dispatch('claim', duplicate));
    await denied(dispatch('prepare', again));
    await denied(dispatch('record', { ...review, imageUrl: again.imageUrl, postId: null }));
    assert.deepEqual(await dispatch('record', { ...review, postId: null }), { success: true });
    await denied(dispatch('prepare', again));
    await denied(dispatch('claim', duplicate));
    assert.equal(await history(), 1);
  });

  await t.test('the paused or unconfirmed Edge route cannot claim, and a simulated photo gets one receipt', async () => {
    const { actorId, sessionId, ...body } = { ...details(2), imageUrl: image(2) };
    const actor = { actorId, sessionId, role: 'admin' };
    let sends = 0, claims = 0;
    const postId = body.pageId + '_9003';
    const call = (action, fields = {}, publishPaused = false) => handleFacebookPost({ ...body, action, ...fields }, actor, {
      publishPaused, json: data => data,
      loadPhoto: async () => new Blob(['test'], { type: 'image/jpeg' }),
      dispatch: (action, data) => {
        if (action === 'claim') claims++;
        return dispatch(action, data);
      },
      send: async (url, init) => {
        sends++;
        assert.ok(url.endsWith('/' + body.pageId + '/photos') && init.headers.Authorization === 'Bearer ' + tokens[2]);
        assert.ok(init.body instanceof FormData && !init.body.has('url') && init.body.get('message') === body.caption);
        const source = init.body.get('source');
        assert.ok(source instanceof Blob && source.type === 'image/jpeg' && await source.text() === 'test');
        return Response.json({ post_id: postId });
      },
    });
    const { reviewId } = await call('prepareFacebookPost');
    const confirmation = { reviewId, confirmed: true };
    assert.equal((await call('sendFacebookPost', confirmation, true)).success, false);
    assert.equal((await call('sendFacebookPost', { reviewId })).success, false);
    assert.deepEqual([claims, sends], [0, 0]);
    const result = await call('sendFacebookPost', confirmation);
    assert.ok(result.success && result.postId === postId && !JSON.stringify(result).includes(tokens[2]));
    assert.equal((await call('sendFacebookPost', confirmation)).success, false);
    assert.equal(sends, 1);
    assert.ok(await scalar(`SELECT status='published' AND media_urls=jsonb_build_array($1::text)
      FROM scheduled_social_posts WHERE post_id=$2`, [body.imageUrl, postId]));
    assert.equal(await history(), 2);
  });

  await t.test('disable, revocation and a new read login each invalidate publishing without crossing Pages', async () => {
    const stale = await prepare(details(3));
    const pending = await step('begin', begin(3));
    await step('callback', { state: pending.state, code: crypto.randomUUID() });
    for (const patch of [wrongActor, { confirmed: false }, { pageId: targets[0].pageId }, { bindingId: targets[0].bindingId }]) {
      await denied(step('disable', { ...disable(3), ...patch }));
    }
    await step('disable', disable(3));
    await denied(step('claim', { ...publish(3), attemptId: pending.attemptId }));
    await denied(dispatch('claim', stale));
    assert.equal(await connected(3), false);
    assert.ok(await scalar(`SELECT page_token_encrypted IS NULL AND revoked_at IS NOT NULL
      FROM private.meta_publish_grants WHERE binding_id=$1`, [targets[3].bindingId]));
    await fault(expiredGrant, async () => {
      assert.equal(await connected(0), false);
      await step('disable', disable(0));
    });
    await fault('SELECT 1', async () => {
      await step('revoke', targets[0]);
      assert.equal(await connected(0), false);
      await denied(dispatch('prepare', details(0)));
    });
    await fault('SELECT 1', async () => {
      const start = await step('begin', targets[0]);
      const request = { ...owner, attemptId: start.attemptId };
      await step('callback', { state: start.state, code: crypto.randomUUID() });
      const claim = await step('claim', request);
      await step('commit', grantFor(request, claim));
      assert.ok((await options())[0].connected);
      assert.equal(await connected(0), false);
      await denied(dispatch('prepare', details(0)));
    });
    for (const i of [0, 1, 2]) assert.ok(await connected(i));
    await activeReads();
    assert.ok(await scalar(`SELECT count(*)=2 AND bool_and(status='published') FROM scheduled_social_posts`));
  });
}
