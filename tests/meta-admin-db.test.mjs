// Only in-memory PostgreSQL, using the same PGLITE_MODULE as test:meta:db.
// The Page and application numbers are public routing constants. All records,
// sessions and credentials are synthetic. No network or database URL is used.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';

const require = createRequire(process.env.PGLITE_MODULE
  ? resolve(process.env.PGLITE_MODULE, 'package.json') : import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp');
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const migration = name => read('../supabase/migrations/' + name + '.sql');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const app = '2339658906483600';
const pages = [
  ['frontageiq', 'Frontage IQ', '1616428924879090'],
  ['247-morning-brief', '24/7 Morning Brief', '1518246971375845'],
  ['sweetwater-technology', 'Sweetwater Technology', '1451431684722407'],
  ['pera', 'Pera', '1508039525731255'],
];
const owner = { actorId: id(11), sessionId: id(31), branchId: id(1), platform: 'facebook' };
const admin = { ...owner, actorId: id(12), sessionId: id(32) };
const confirmation = (actor, { pageId, appId, revision }) => ({ ...actor, pageId, appId, revision });

// Never print exceptions containing database queries, parameters or records.
async function checked(request) {
  try { return await request; }
  catch (e) {
    const code = e.code || 'unknown';
    throw Object.assign(new Error('SQL error ' + code + ' at position ' + (e.position || 'unknown')), { code });
  }
}

test('Meta administrator controls on a disposable Hub', async t => {
  const db = await PGlite.create('memory://', { extensions: { pgcrypto, uuid_ossp } });
  t.after(() => db.close());
  const exec = sql => checked(db.exec(sql));
  const scalar = async (sql, params = []) => Object.values((await checked(db.query(sql, params))).rows[0])[0];
  async function rpc(action, input, role = 'service_role', claim = role) {
    assert.ok(['service_role', 'authenticated', 'anon'].includes(role));
    await exec('SET ROLE ' + role);
    try {
      await scalar("SELECT set_config('request.jwt.claims', $1, false)", [JSON.stringify({ role: claim })]);
      return await scalar(action === 'options' || action === 'revoke'
        ? 'SELECT public.meta_oauth_step($1,$2)' : 'SELECT public.meta_admin_step($1,$2)', [action, input]);
    } finally {
      await exec('RESET ROLE');
    }
  }
  const denied = (...args) => assert.rejects(rpc(...args), { code: '42501' });
  const status = (actor = owner) => rpc('adminStatus', actor);
  const state = async expected => assert.equal((await status()).state, expected);
  const unchanged = () => scalar(`SELECT NOT EXISTS (
    SELECT FROM social_credentials c FULL JOIN baseline b USING(id)
    WHERE to_jsonb(c) IS DISTINCT FROM to_jsonb(b))`);
  // Successful status probes can exercise temporary fixture changes. Keep
  // expected SQL failures outside this helper to check their real SQLSTATE.
  async function fault(sql, check) {
    await exec('BEGIN');
    try { await exec(sql); await check(); }
    finally { await exec('ROLLBACK'); }
  }

  await exec(await read('./meta-credentials-local.sql'));
  const schema = await read('../constants.ts');
  const table = schema.match(/CREATE TABLE IF NOT EXISTS social_credentials \([\s\S]+?\n\);/i);
  assert.ok(table);
  await exec(table[0]);
  await exec('ALTER TABLE social_credentials ADD COLUMN shared_credential_id uuid REFERENCES social_credentials(id)');
  for (const name of [
    '20260812172928_add_branch_social_accounts',
    '20260812173342_restrict_branch_social_accounts_privileges',
    '20260812175054_add_account_scoped_social_credentials',
    '20260812180340_narrow_account_credential_rpc_permissions',
    '20260812193500_authorize_branch_social_account_policies',
    '20261229140438_harden_social_credentials',
    '20261229140439_meta_oauth',
  ]) await exec(await migration(name));
  const controls = await migration('20261229152412_meta_admin');
  await exec(controls);
  await exec(controls);
  const reconnect = await migration('20261229200000_rejoice_identity_reconnect');
  await exec(reconnect);
  await exec(reconnect);
  for (const [i, [slug]] of pages.entries()) {
    await scalar('INSERT INTO branches (id,slug,website_url) VALUES ($1,$2,$3) RETURNING true',
      [id(i + 1), slug, slug === 'pera' ? 'https://hellopera.com/' : 'https://fixture.invalid']);
  }
  await exec(`
    INSERT INTO branches (id,slug) VALUES ('${id(5)}','pera-home'),('${id(6)}','rejoice'),('${id(7)}','unrelated');
    INSERT INTO trellis_users (id,auth_user_id,role,status) VALUES
      ('${id(11)}','${id(21)}','owner','active'),('${id(12)}','${id(22)}','admin','active'),
      ('${id(13)}','${id(23)}','operator','active'),('${id(14)}','${id(24)}','owner','disabled');
    INSERT INTO auth.sessions (id,user_id) VALUES ('${id(31)}','${id(21)}'),('${id(32)}','${id(22)}'),
      ('${id(33)}','${id(23)}'),('${id(34)}','${id(24)}'),('${id(35)}','${id(21)}');
    INSERT INTO auth.sessions VALUES ('${id(36)}','${id(21)}',now() - interval '1 minute');
    WITH prior AS (SELECT md5(gen_random_uuid()::text) AS value)
    INSERT INTO social_credentials(id,branch_id,platform,app_id,app_secret_encrypted,access_token_encrypted,
      legacy_page_token_encrypted,platform_user_id,platform_metadata,status,token_expires_at)
    SELECT fid::uuid,'${id(6)}',p,'${app}',encode(pgp_sym_encrypt(prior.value,get_encryption_key()),'base64'),
      encode(pgp_sym_encrypt(gen_random_uuid()::text,get_encryption_key()),'base64'),
      CASE WHEN p='facebook' THEN encode(pgp_sym_encrypt(gen_random_uuid()::text,get_encryption_key()),'base64') END,
      uid,'{"page_id":"111","instagram_business_account_id":"222"}','active',now() + interval '1 day'
    FROM prior CROSS JOIN (VALUES ('${id(41)}','facebook','111'),('${id(42)}','instagram','222')) s(fid,p,uid);
    INSERT INTO social_credentials(id,branch_id,platform,app_id) VALUES ('${id(43)}','${id(7)}','facebook','999');
    CREATE TEMP TABLE baseline AS SELECT * FROM social_credentials;
    CREATE FUNCTION private.fixture_updated() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
    CREATE TRIGGER trg_social_credentials_updated BEFORE UPDATE ON social_credentials
      FOR EACH ROW EXECUTE FUNCTION private.fixture_updated();
  `);

  await t.test('only the backend with an active matching owner or admin session may inspect the source', async () => {
    for (const role of ['authenticated', 'anon']) {
      await denied('adminStatus', owner, role, 'service_role');
      assert.equal(await scalar("SELECT has_table_privilege($1,'private.meta_admin_audit','SELECT,INSERT,UPDATE,DELETE')", [role]), false);
    }
    await denied('adminStatus', owner, 'service_role', 'authenticated');
    for (const [actor, session] of [[13,33],[14,34],[11,32],[11,36],[11,99],[99,31]]) {
      await denied('adminStatus', { ...owner, actorId: id(actor), sessionId: id(session) });
    }
    await state('needs_rotation');
    assert.equal((await status(admin)).canRotate, false);
    assert.equal((await status()).canRotate, true);
    await denied('adminApprove', confirmation(owner, await status()));
    await denied('adminRotate', confirmation(owner, await status()));
  });

  await t.test('routing rejects Pera Home, lookalike domains, disabled targets and non-Facebook requests', async () => {
    for (const branch of [5, 6, 7, 99]) await denied('adminStatus', { ...owner, branchId: id(branch) });
    await denied('adminStatus', { ...owner, platform: 'instagram' });
    await denied('adminStatus', { ...owner, sourceId: id(43) });
    await exec("UPDATE branches SET website_url='https://hellopera.com.example.org/' WHERE slug='pera'");
    await denied('adminStatus', { ...owner, branchId: id(4) });
    await exec("UPDATE branches SET website_url='https://hellopera.com/' WHERE slug='pera'");
    await exec("UPDATE branches SET is_active=false WHERE slug='frontageiq'");
    await denied('adminStatus', owner);
    await exec("UPDATE branches SET is_active=true WHERE slug='frontageiq'");
  });

  await t.test('missing, ambiguous, mismatched, shared and expired sources cannot authorize a target', async () => {
    for (const sql of [
      "DELETE FROM social_credentials WHERE platform='instagram'",
      "UPDATE social_credentials SET app_id='999' WHERE platform='instagram'",
      `UPDATE social_credentials SET app_id='${app}' WHERE app_id='999'`,
      "UPDATE social_credentials SET token_expires_at=now() WHERE platform='instagram'",
      "UPDATE social_credentials SET platform_metadata=jsonb_set(platform_metadata,'{page_id}','\"333\"') WHERE platform='instagram'",
      `UPDATE social_credentials SET shared_credential_id='${id(41)}' WHERE app_id='999'`,
      `UPDATE social_credentials SET shared_credential_id='${id(43)}' WHERE platform='instagram'`,
      `UPDATE social_credentials SET platform_user_id='${pages[0][2]}' WHERE app_id='999'`,
    ]) await fault(sql, () => state('blocked'));
  });

  await exec(`
    CREATE SCHEMA vault;
    CREATE TABLE vault.secrets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), fixture text);
    CREATE SEQUENCE vault.reads;
    CREATE FUNCTION vault.read_fixture(v text) RETURNS text LANGUAGE plpgsql AS $$
      BEGIN PERFORM nextval('vault.reads'); RETURN v; END $$;
    CREATE VIEW vault.decrypted_secrets AS SELECT id, vault.read_fixture(fixture) AS decrypted_secret FROM vault.secrets;
    INSERT INTO vault.secrets(name,fixture) VALUES ('unrelated',md5(gen_random_uuid()::text)),
      ('trellis_rejoice_meta_next',md5(gen_random_uuid()::text));
  `);
  const slot = "name='trellis_rejoice_meta_next'";
  await t.test('status is redacted and unauthorized or stale requests cannot read the staged replacement', async () => {
    await exec('BEGIN READ ONLY');
    const result = await status();
    await exec('ROLLBACK');
    assert.deepEqual(Object.keys(result).sort(), ['appId','appLabel','canRotate','pageId','pageName','revision','state']);
    assert.match(result.revision, /^[a-f0-9]{64}$/);
    assert.equal(result.state, 'staged');
    const rotate = confirmation(owner, result);
    await denied('adminRotate', confirmation(admin, await status(admin)));
    await denied('adminRotate', { ...rotate, sessionId: id(35) });
    await denied('adminRotate', { ...rotate, pageId: pages[1][2] });
    await denied('adminRotate', { ...rotate, appId: '999' });
    await denied('adminRotate', { ...rotate, replacement: 'forbidden' });
    await denied('adminRotate', { ...rotate, revision: '0'.repeat(64) });
    await denied('adminApprove', rotate);
    await fault(`UPDATE vault.secrets SET created_at=now()-interval '31 min' WHERE ${slot}`, () => state('blocked'));
    await exec(`UPDATE vault.secrets SET id=gen_random_uuid() WHERE ${slot}`);
    await denied('adminRotate', rotate);
    assert.equal(await scalar('SELECT is_called FROM vault.reads'), false);
  });

  await t.test('invalid staged material and an injected post-write fault roll back both grants, the slot and the audit', async () => {
    await exec(`UPDATE vault.secrets SET fixture='invalid' WHERE ${slot}`);
    await denied('adminRotate', confirmation(owner, await status()));
    await exec(`UPDATE vault.secrets SET fixture=(
      SELECT pgp_sym_decrypt(decode(app_secret_encrypted,'base64'),get_encryption_key())
      FROM social_credentials WHERE platform='instagram') WHERE ${slot}`);
    await denied('adminRotate', confirmation(owner, await status()));
    await exec(`
      UPDATE vault.secrets SET fixture=md5(gen_random_uuid()::text) WHERE ${slot};
      CREATE FUNCTION private.block_rotation() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'synthetic failure'; END $$;
      CREATE TRIGGER fail_audit BEFORE INSERT ON private.meta_admin_audit
        FOR EACH ROW EXECUTE FUNCTION private.block_rotation();
    `);
    await denied('adminRotate', confirmation(owner, await status()));
    await exec('DROP TRIGGER fail_audit ON private.meta_admin_audit');
    assert.equal(await unchanged(), true);
    assert.equal(await scalar('SELECT count(*)::int FROM private.meta_admin_audit'), 0);
    assert.equal(await scalar(`SELECT count(*)::int FROM vault.secrets WHERE ${slot}`), 1);
    await state('staged');
  });

  await t.test('owner rotation changes only both encrypted app secrets and timestamps, once', async () => {
    const command = confirmation(owner, await status());
    await exec(`CREATE TEMP TABLE expected AS SELECT md5(fixture) AS signature FROM vault.secrets WHERE ${slot}`);
    assert.deepEqual(await rpc('adminRotate', command), { success: true });
    await denied('adminRotate', command);
    assert.equal(await scalar(`SELECT count(*)=2 AND bool_and(
      (to_jsonb(c)-'updated_at'-'app_secret_encrypted') = (to_jsonb(b)-'updated_at'-'app_secret_encrypted')
      AND c.app_secret_encrypted<>b.app_secret_encrypted
      AND md5(pgp_sym_decrypt(decode(c.app_secret_encrypted,'base64'),get_encryption_key()))=(SELECT signature FROM expected))
      FROM social_credentials c JOIN baseline b USING(id) WHERE c.app_id='${app}'`), true);
    assert.equal(await scalar("SELECT to_jsonb(c)=to_jsonb(b) FROM social_credentials c JOIN baseline b USING(id) WHERE c.app_id='999'"), true);
    assert.equal(await scalar("SELECT count(*)=1 AND bool_and(name='unrelated') FROM vault.secrets"), true);
    assert.equal(await scalar("SELECT count(*)::int FROM private.meta_admin_audit WHERE action='adminRotate'"), 1);
    await state('ready');
  });

  await t.test('only exact confirmed pairs can be approved and none inherit a Page grant', async () => {
    const saved = confirmation(owner, await status());
    await denied('adminApprove', { ...saved, pageId: pages[1][2] });
    await denied('adminApprove', { ...saved, branchId: id(2), pageId: pages[1][2] });
    await denied('adminApprove', { ...saved, appId: '999' });
    await denied('adminApprove', { ...saved, sourceId: id(43) });
    for (const [i, [, name, page]] of pages.entries()) {
      const actor = { ...admin, branchId: id(i+1) };
      const result = await status(actor);
      assert.deepEqual([result.appLabel,result.appId,result.pageName,result.pageId,result.state], ['Rejoice',app,name,page,'ready']);
      const approval = confirmation(actor, result);
      assert.deepEqual(await rpc('options', actor), { bindings: [] });
      assert.deepEqual(await rpc('adminApprove', approval), { success: true });
      await denied('adminApprove', approval);
      assert.equal((await status(actor)).state, 'approved');
      const { bindings } = await rpc('options', actor);
      assert.equal(bindings.length, 1);
      assert.deepEqual(bindings[0], { id: bindings[0].id, appLabel: 'Rejoice', pageId: page,
        pageName: name, instagramId: null, connected: false, expiresAt: null });
    }
    assert.equal(await scalar(`SELECT count(*)=4 AND bool_and(source_id='${id(41)}' AND approved_by='${admin.actorId}'
      AND page_token_encrypted IS NULL AND instagram_id IS NULL) FROM private.meta_bindings`), true);
    assert.equal(await scalar("SELECT count(*)::int FROM private.meta_admin_audit WHERE action='adminApprove'"), 4);
    assert.equal(await scalar('SELECT count(*)::int FROM private.meta_attempts'), 0);
    // Returning to the same visible state after a revoke must not revive
    // the owner's pre-approval confirmation or affect any other Page.
    const { bindings } = await rpc('options', owner);
    assert.deepEqual(await rpc('revoke', { ...owner, bindingId: bindings[0].id }), { success: true });
    await state('ready');
    await denied('adminApprove', saved);
    assert.deepEqual(await rpc('options', owner), { bindings: [] });
    assert.equal(await scalar('SELECT count(*)::int FROM private.meta_bindings WHERE revoked_at IS NULL'), 3);
    await exec(`INSERT INTO vault.secrets(name,fixture) VALUES ('trellis_rejoice_meta_next',md5(gen_random_uuid()::text))`);
    await state('blocked');
    await denied('adminRotate', confirmation(owner, await status()));
  });

  await t.test('Rejoice reconnect grants only private, read-only access to its exact Facebook Page', async () => {
    const actor = { ...owner, branchId: id(6) };
    const pageId = '887035347819963', igId = '17841478187689724', pageName = 'Rejoice, the app';
    const target = { ...actor, bindingId: id(41), pageId, instagramId: null };
    // Keep the previously approved Pages for isolation checks. Model Rejoice's
    // legacy user-only credential and linked professional account after rotation.
    await fault(`
      DELETE FROM vault.secrets WHERE ${slot};
      UPDATE social_credentials SET legacy_page_token_encrypted=NULL,
        platform_user_id=CASE WHEN platform='facebook' THEN '${pageId}' ELSE '${igId}' END,
        platform_metadata=CASE WHEN platform='facebook' THEN '{"page_id":"${pageId}","page_name":"${pageName}"}'::jsonb
          ELSE '{"page_id":"${pageId}","instagram_business_account_id":"${igId}"}'::jsonb END
      WHERE branch_id='${actor.branchId}';
      CREATE TEMP TABLE before_reconnect AS SELECT * FROM social_credentials;
      CREATE TEMP TABLE prior_bindings AS SELECT * FROM private.meta_bindings;
    `, async () => {
      // Each failed call needs its own savepoint so an expected SQLSTATE
      // doesn't abort the surrounding rollback-only fixture transaction.
      async function call(action, data, role = 'service_role', claim = role) {
        assert.ok(['service_role', 'authenticated', 'anon'].includes(role));
        await exec('SAVEPOINT probe; SET LOCAL ROLE ' + role);
        try {
          await scalar("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: claim })]);
          const result = action === 'identity'
            ? await scalar('SELECT public.get_rejoice_identity($1)', [data])
            : await scalar('SELECT public.meta_oauth_step($1,$2)', [action, data]);
          await exec('RESET ROLE; RELEASE probe');
          return result;
        } catch (error) {
          await exec('ROLLBACK TO probe; RELEASE probe');
          throw error;
        }
      }
      // SELECT INTO STRICT raises NO_DATA_FOUND if a receipt or source disappears.
      const rejected = (...args) => assert.rejects(call(...args), e => ['42501', 'P0001', 'P0002'].includes(e.code));
      const options = async who => (await call('options', who)).bindings;
      const identity = () => call('identity', actor.branchId);
      const inactive = async state => {
        const result = await identity();
        assert.ok(result.state === state && Object.keys(result).length === 1);
      };
      const unchangedRows = async () => {
        for (const [table, snapshot] of [
          ['social_credentials', 'before_reconnect'], ['private.meta_bindings', 'prior_bindings'],
        ]) {
          const exclude = table === 'social_credentials' ? '' : `WHERE branch_id <> '${actor.branchId}'`;
          assert.equal(await scalar(`SELECT NOT EXISTS (
            SELECT FROM (SELECT * FROM ${table} ${exclude}) c FULL JOIN ${snapshot} b USING(id)
            WHERE to_jsonb(c) IS DISTINCT FROM to_jsonb(b))`), true);
        }
      };

      for (const role of ['anon', 'authenticated']) {
        await rejected('identity', actor.branchId, role, 'service_role');
        await rejected('options', actor, role, 'service_role');
      }
      await rejected('identity', actor.branchId, 'service_role', 'authenticated');
      for (const [actorId, sessionId] of [[13,33],[14,34],[11,32],[11,36]]) {
        await rejected('options', { ...actor, actorId: id(actorId), sessionId: id(sessionId) });
      }
      await rejected('begin', { ...target, platform: 'instagram' });
      await rejected('begin', { ...target, pageId: pages[0][2] });
      await rejected('begin', { ...target, bindingId: id(42) });
      await rejected('begin', { ...target, branchId: id(2) });
      await rejected('sources', actor);
      await rejected('approve', { ...actor, pageId, pageName, sourceId: id(41), expectedAppId: app });
      const [initial] = await options({ ...admin, branchId: actor.branchId });
      assert.ok(initial.id === target.bindingId && initial.pageId === pageId && initial.pageName === pageName
        && initial.instagramId === null && !initial.connected && initial.expiresAt === null);
      await inactive('absent');
      assert.equal(await scalar("SELECT count(*)::int FROM private.meta_bindings WHERE branch_slug='rejoice'"), 0);

      const cancelled = await call('begin', target);
      await call('cancel', { ...actor, attemptId: cancelled.attemptId });
      await rejected('callback', { state: cancelled.state, code: crypto.randomUUID() });
      const login = async () => {
        const start = await call('begin', target);
        const attempt = { ...actor, attemptId: start.attemptId };
        const callback = { state: start.state, code: crypto.randomUUID() };
        await call('callback', callback);
        await rejected('callback', callback);
        await rejected('claim', { ...attempt, sessionId: id(35) });
        await rejected('claim', { ...attempt, branchId: id(2) });
        const claim = await call('claim', attempt);
        assert.ok(claim.code === callback.code && claim.appId === app && claim.pageId === pageId
          && claim.pageName === pageName && claim.instagramId === null);
        await rejected('claim', attempt);
        return attempt;
      };
      await call('fail', await login());
      await inactive('absent');
      const grant = { ...await login(), pageId, pageName, instagramId: null, pageToken: crypto.randomUUID(),
        scopes: ['pages_show_list','pages_read_engagement'], expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
      for (const change of [
        { pageName: 'Other' }, { pageId: pages[0][2] }, { instagramId: igId }, { branchId: id(2) },
        { expiresAt: '2000-01-01T00:00:00Z' }, { scopes: [...grant.scopes, 'pages_manage_posts'] },
      ]) await rejected('commit', { ...grant, ...change });
      await inactive('absent');
      assert.ok((await call('commit', grant)).success);
      await rejected('commit', grant);
      const active = await identity();
      assert.ok(active.state === 'active' && active.page_id === pageId && active.access_token === grant.pageToken);
      assert.deepEqual(Object.keys(active).sort(), ['access_token','page_id','state']);
      const [verified] = await options(actor);
      assert.ok(verified.id === initial.id && verified.connected && verified.pageId === pageId);
      assert.deepEqual(Object.keys(verified).sort(), ['appLabel','connected','expiresAt','id','instagramId','pageId','pageName']);
      assert.equal(JSON.stringify(verified).includes(grant.pageToken), false);
      await unchangedRows();

      // A changed source, unapproved Page, or missing rotation receipt must
      // suppress the grant even if the stored private token has not expired.
      for (const change of [
        "DELETE FROM private.meta_admin_audit WHERE action='adminRotate'",
        "UPDATE social_credentials SET app_secret_encrypted='changed' WHERE platform='instagram'",
        "UPDATE social_credentials SET app_secret_encrypted='changed' WHERE app_id<>'999' AND platform='facebook'",
        "UPDATE social_credentials SET is_valid=false WHERE platform='instagram'",
        "UPDATE social_credentials SET status='expired' WHERE platform='instagram'",
        "UPDATE social_credentials SET token_expires_at=now() WHERE platform='instagram'",
        `UPDATE social_credentials SET legacy_page_token_encrypted=access_token_encrypted WHERE id='${id(41)}'`,
        `UPDATE social_credentials SET shared_credential_id='${id(41)}' WHERE app_id='999'`,
        "UPDATE social_credentials SET platform_user_id='999' WHERE platform='instagram'",
        `UPDATE social_credentials SET platform_user_id='${pageId}' WHERE app_id='999'`,
        `UPDATE social_credentials SET platform_user_id='${igId}' WHERE app_id='999'`,
        "UPDATE branches SET is_active=false WHERE slug='rejoice'",
      ]) {
        await exec('SAVEPOINT drift; ' + change);
        await rejected('begin', target);
        await rejected('identity', actor.branchId);
        await exec('ROLLBACK TO drift; RELEASE drift');
      }
      await rejected('identity', id(2));
      await exec("UPDATE private.meta_bindings SET expires_at=now()-interval '1 minute' WHERE branch_slug='rejoice'");
      await inactive('expired');
      assert.equal((await options(actor))[0].connected, false);
      const bindingId = await scalar("SELECT id FROM private.meta_bindings WHERE branch_slug='rejoice'");
      await call('revoke', { ...actor, bindingId });
      await inactive('revoked');
      await unchangedRows();
    });
  });
});
