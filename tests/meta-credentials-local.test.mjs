// Requires @electric-sql/pglite 0.5.8 with pgcrypto, installed locally or
// available at PGLITE_MODULE (the package directory). No network or database URL.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { handleMetaRequest } from '../supabase/functions/social-oauth/meta-flow.mjs';

const require = createRequire(process.env.PGLITE_MODULE
  ? resolve(process.env.PGLITE_MODULE, 'package.json') : import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp');
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const migration = name => read('../supabase/migrations/' + name + '.sql');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const source = id(1), target = id(2), other = id(3);
const actor = { actorId: id(11), sessionId: id(31), branchId: target, platform: 'facebook' };
const approval = {
  ...actor, sourceId: id(40), expectedAppId: '123456789012345', appLabel: 'Fixture app',
  pageId: '222222222222222', pageName: 'Frontage IQ', instagramId: null,
};

// Prevent database errors from including SQL values or parameter dumps.
async function checked(request) {
  try {
    return await request;
  } catch (error) {
    const code = error.code || 'unknown';
    throw Object.assign(new Error('SQL error ' + code + ' at position ' + (error.position || 'unknown')), { code });
  }
}

test('Meta credential migrations on a fresh, isolated PostgreSQL database', async t => {
  const db = await PGlite.create('memory://', { extensions: { pgcrypto, uuid_ossp } });
  t.after(() => db.close());
  const exec = sql => checked(db.exec(sql));
  const scalar = async (sql, params = []) => {
    const { rows } = await checked(db.query(sql, params));
    return Object.values(rows[0])[0];
  };
  const step = (action, data) => scalar('SELECT public.meta_oauth_step($1, $2)', [action, data]);
  const denied = (action, data) => assert.rejects(step(action, data), error =>
    ['42501', 'P0001'].includes(error.code), 'Expected policy denial for ' + action);
  const role = async (name, sub) => {
    assert.ok(['service_role', 'authenticated', 'anon'].includes(name));
    await exec('RESET ROLE; SET ROLE ' + name);
    await scalar("SELECT set_config('request.jwt.claims', $1, false)", [JSON.stringify({ role: name, sub })]);
  };

  await exec(await read('./meta-credentials-local.sql'));
  const schema = await read('../constants.ts');
  const table = schema.match(/CREATE TABLE IF NOT EXISTS social_credentials \([\s\S]+?\n\);/i);
  assert.ok(table, 'Missing social_credentials definition in master schema');
  await exec(table[0]);
  await exec('ALTER TABLE social_credentials ENABLE ROW LEVEL SECURITY; GRANT ALL ON social_credentials TO anon, authenticated, service_role');
  for (const name of [
    '20260812172928_add_branch_social_accounts',
    '20260812173342_restrict_branch_social_accounts_privileges',
    '20260812175054_add_account_scoped_social_credentials',
    '20260812180340_narrow_account_credential_rpc_permissions',
    '20260812193500_authorize_branch_social_account_policies',
  ]) await exec(await migration(name));

  await exec(`
    INSERT INTO branches (id, slug, website_url) VALUES
      ('${source}', 'fixture-source', 'https://fixture.invalid'),
      ('${target}', 'frontageiq', 'https://frontageiq.com'),
      ('${other}', 'sweetwater-technology', 'https://sweetwater.technology'),
      ('${id(4)}', 'pera-home', 'https://example.invalid'),
      ('${id(5)}', 'fixture-second', 'https://example.invalid'),
      ('${id(6)}', 'fixture-shared', 'https://example.invalid');
    INSERT INTO trellis_users (id, auth_user_id, role) VALUES
      ('${actor.actorId}', '${id(21)}', 'owner'),
      ('${id(12)}', '${id(22)}', 'operator');
    INSERT INTO trellis_user_branches (trellis_user_id, branch_id) VALUES ('${id(12)}', '${source}');
    INSERT INTO auth.sessions (id, user_id) VALUES ('${actor.sessionId}', '${id(21)}'), ('${id(32)}', '${id(22)}'), ('${id(33)}', '${id(21)}');
    INSERT INTO auth.sessions VALUES ('${id(34)}', '${id(21)}', now() - interval '1 minute');
    INSERT INTO social_credentials (
      id, branch_id, platform, app_id, app_secret_encrypted, access_token_encrypted,
      platform_user_id, platform_username, platform_metadata, token_expires_at, status
    ) VALUES (
      '${approval.sourceId}', '${source}', 'facebook', '${approval.expectedAppId}',
      encode(pgp_sym_encrypt('fixture-app', get_encryption_key()), 'base64'),
      encode(pgp_sym_encrypt('fixture-user', get_encryption_key()), 'base64'),
      '111111111111111', 'fixture', '{"page_id":"111111111111111","page_access_token":"fixture-page","nested":{"access_token":"fixture-extra"},"page_name":{"access_token":"fixture-extra"}}',
      now() + interval '2 days', 'active'
    );
    INSERT INTO social_credentials (id, branch_id, platform, app_id, app_secret_encrypted, access_token_encrypted,
      platform_user_id, platform_metadata, token_expires_at, status)
    SELECT '${id(41)}', '${id(5)}', 'instagram', '876543210987654',
      encode(pgp_sym_encrypt('fixture-second',get_encryption_key()),'base64'), access_token_encrypted,
      '555555555555555', '{"page_id":"555","ig_user_id":"555555555555555","page_name":{"code":"fixture-extra"},"username":["fixture-extra"]}',
      token_expires_at, 'active' FROM social_credentials WHERE id='${approval.sourceId}';
    INSERT INTO social_credentials (id, branch_id, platform, app_id, app_secret_encrypted, access_token_encrypted,
      platform_user_id, platform_metadata, token_expires_at, status)
    SELECT '${id(42)}', '${id(6)}', 'facebook', app_id, app_secret_encrypted, access_token_encrypted,
      '666', '{"page_id":"666"}', token_expires_at, 'active'
    FROM social_credentials WHERE id='${approval.sourceId}';
  `);

  const hardening = await migration('20261225120000_harden_social_credentials');
  const oauth = await migration('20261225121000_meta_oauth');
  await t.test('an unavailable encryption key blocks conversion before metadata is removed', async () => {
    await exec('BEGIN; UPDATE private.fixture_keys SET value = NULL');
    try {
      await assert.rejects(exec(hardening), { code: 'P0001' });
    } finally {
      await exec('ROLLBACK');
    }
    assert.equal(await scalar("SELECT platform_metadata ? 'page_access_token' FROM social_credentials WHERE id = $1",
      [approval.sourceId]), true);
  });
  await t.test('a fresh install without the deployed legacy getter can still retrieve non-Meta app credentials', async () => {
    await exec('BEGIN; DROP FUNCTION public.get_social_credential(text,text,text)');
    try {
      await exec(hardening);
      await role('authenticated', id(21));
      await scalar("SELECT public.save_social_app_credentials($1,'linkedin','fixture','fixture-non-meta')", [source]);
      await role('service_role');
      const credential = await scalar("SELECT public.get_social_credential($1,'linkedin')", [source]);
      assert.ok(credential.success && credential.app_secret === 'fixture-non-meta');
    } finally {
      await exec('ROLLBACK');
    }
  });
  for (let pass = 0; pass < 2; pass++) {
    await exec(hardening);
    await exec(oauth);
  }

  await t.test('legacy Page data is protected and its independent user token survives reapplication', async () => {
    assert.equal(await scalar(`
      SELECT pgp_sym_decrypt(decode(legacy_page_token_encrypted, 'base64'), get_encryption_key()) = 'fixture-page'
        AND pgp_sym_decrypt(decode(access_token_encrypted, 'base64'), get_encryption_key()) = 'fixture-user'
        AND platform_metadata->>'page_id' = '111111111111111'
        AND platform_metadata::text NOT LIKE '%fixture-%'
      FROM social_credentials WHERE id = $1`, [approval.sourceId]), true);
  });

  await t.test('even recognized Meta keys cannot contain nested data before or after migration', async () => {
    await role('service_role');
    assert.equal(await scalar(`
      SELECT platform_metadata->>'ig_user_id' = '555555555555555'
        AND platform_metadata::text NOT LIKE '%fixture-extra%'
      FROM social_credentials WHERE id = $1`, [id(41)]), true);
    for (const patch of [{ page_name: { code: 'fixture-extra' } }, { username: ['fixture-extra'] }, { username: 123 }, []]) {
      await assert.rejects(scalar(`
        UPDATE social_credentials SET platform_metadata = $1::jsonb
        WHERE id = $2 RETURNING id`, [patch, id(41)]), { code: '23514' });
    }
  });

  await t.test('browser roles cannot execute the OAuth service or sensitive credential RPCs', async () => {
    for (const name of ['anon', 'authenticated']) {
      await role(name, name === 'authenticated' ? id(21) : undefined);
      await assert.rejects(step('approve', approval), { code: '42501' });
      await assert.rejects(step('sources', actor), { code: '42501' });
      for (const tableName of ['social_credentials', 'tenant_secrets', 'private.meta_attempts', 'private.meta_bindings']) {
        await assert.rejects(scalar('SELECT count(*) FROM ' + tableName), { code: '42501' });
      }
      for (const rpc of [
        'get_encryption_key()', 'get_social_credential(text,text,text)', 'get_active_social_tokens(text)',
        'get_meta_insight_credentials(text)', 'get_social_account_credential(text,text,uuid,text)',
        'upsert_social_credential(text,text,text,text,text,text,text[],timestamptz)',
        'upsert_social_credential(text,text,text,text,text,text,timestamptz,text,text,jsonb,jsonb,text)',
      ]) assert.equal(await scalar("SELECT has_function_privilege($1, 'EXECUTE')", [rpc]), false, rpc);
    }
  });

  await t.test('service-only source discovery groups app identities without disclosing app IDs or secrets', async () => {
    await role('service_role');
    await denied('sources', { ...actor, sessionId: id(32) });
    await denied('sources', { ...actor, actorId: id(12), sessionId: id(32) });
    const result = await step('sources', actor);
    assert.deepEqual(Object.keys(result), ['sources']);
    const sources = result.sources;
    assert.equal(sources.length, 3);
    for (const row of sources) {
      assert.deepEqual(Object.keys(row).sort(), ['appGroup', 'branchSlug', 'platform', 'sourceId']);
    }
    const details = sources.sort((a, b) => a.sourceId.localeCompare(b.sourceId))
      .map(row => [row.sourceId, row.branchSlug, row.platform, row.appGroup]);
    assert.deepEqual(details, [
      [approval.sourceId, 'fixture-source', 'facebook', 1],
      [id(41), 'fixture-second', 'instagram', 2],
      [id(42), 'fixture-shared', 'facebook', 1],
    ]);
    await exec(`BEGIN; UPDATE social_credentials SET is_valid=false WHERE id='${id(41)}'`);
    try {
      const filtered = await step('sources', actor);
      assert.equal(filtered.sources.length, 2);
      assert.ok(filtered.sources.every(row => row.sourceId !== id(41)));
    } finally {
      await exec('ROLLBACK');
    }
  });

  await t.test('an assigned operator sees status only and cannot inspect another branch or save secrets', async () => {
    await role('authenticated', id(22));
    const list = await scalar('SELECT public.list_social_connections($1)', [source]);
    assert.equal(list.length, 1);
    assert.ok(!/fixture-(page|user|app|extra)|access_token|_encrypted/.test(JSON.stringify(list)));
    await assert.rejects(scalar('SELECT public.list_social_connections($1)', [target]), { code: '42501' });
    await assert.rejects(scalar("SELECT public.save_social_app_credentials($1,'x','fixture','fixture')", [source]),
      { code: '42501' });
  });

  await t.test('legacy account labels retain only validated display strings without exposing metadata', async () => {
    await exec('RESET ROLE; BEGIN');
    try {
      const check = async (platform, column, metadata, expected) => {
        await role('service_role');
        await scalar(`UPDATE social_credentials SET platform = $1, platform_username = $2,
          platform_metadata = $3::jsonb WHERE id = $4 RETURNING id`, [platform, column, metadata, id(41)]);
        await role('authenticated', id(21));
        const [row] = await scalar('SELECT public.list_social_connections($1)', [id(5)]);
        assert.equal(row.platform_username, expected);
        assert.ok(!('platform_metadata' in row) && !JSON.stringify(row).includes('private-marker'));
      };
      await check('instagram', null, { username: '  brand_ig  ' }, 'brand_ig');
      await check('instagram', 'preferred', { username: 'other' }, 'preferred');
      await check('x', '  ', { username: 'brand_x', other: 'private-marker' }, 'brand_x');
      await check('linkedin', null, { username: 'Company News' }, 'Company News');
      await check('tiktok', null, { display_name: 'Garden tips' }, 'Garden tips');
      for (const username of [42, ['private-marker'], { value: 'private-marker' }, 'Bearer private-marker',
        'https://example.invalid/', 'x'.repeat(48), 'long '.repeat(30), 'bad\nvalue']) {
        await check('x', null, { username }, null);
      }
    } finally {
      await exec('ROLLBACK');
    }
  });

  await t.test('legacy reads select the matching Page and only non-Meta apps can use the legacy form', async () => {
    await role('service_role');
    const legacy = () => scalar("SELECT public.get_social_credential($1,'facebook')", [source]);
    assert.ok((await legacy()).access_token === 'fixture-page');
    assert.ok((await scalar("SELECT public.get_meta_insight_credentials($1)", [source])).facebook.access_token === 'fixture-page');
    for (const invalid of ["platform_user_id='777'", "token_expires_at=now()", "is_valid=false"]) {
      await exec(`BEGIN; UPDATE social_credentials SET ${invalid}`);
      try {
        const result = await legacy();
        assert.ok(result.success === false && !result.access_token);
      } finally {
        await exec('ROLLBACK');
      }
    }
    await role('authenticated', id(21));
    const save = platform => scalar("SELECT public.save_social_app_credentials($1,$2,'fixture','fixture')", [other, platform]);
    await assert.rejects(save('facebook'), { code: '42501' });
    await assert.rejects(scalar("SELECT public.revoke_social_credential($1,'facebook')", [source]), { code: '42501' });
    assert.equal((await save('x')).status, 'pending');
    assert.equal((await scalar("SELECT public.revoke_social_credential($1,'x')", [other])).success, true);
  });

  await t.test('approval requires the right session, target branch, Page and source application', async () => {
    await role('service_role');
    for (const invalid of [
      { sessionId: id(32) }, { sessionId: id(34) }, { actorId: id(12), sessionId: id(32) },
      { branchId: id(4), pageName: 'Pera' }, { sourceId: id(55) }, { expectedAppId: '999' },
      { pageName: 'Another business' }, { pageId: '111111111111111' },
    ]) await denied('approve', { ...approval, ...invalid });
    assert.equal((await step('options', actor)).bindings.length, 0);
  });

  await t.test('Pera requires a separate approved domain and a Page cannot be assigned across brands', async () => {
    await exec('RESET ROLE; BEGIN');
    try {
      await exec(`INSERT INTO branches (id, slug, website_url) VALUES
        ('${id(7)}','pera','https://hellopera.com.example.invalid/'),
        ('${id(8)}','247-morning-brief',NULL)`);
      await role('service_role');
      const pera = { ...approval, branchId: id(7), pageName: 'Pera' };
      await exec('SAVEPOINT wrong_site');
      await denied('approve', pera);
      await exec("ROLLBACK TO wrong_site; RESET ROLE; UPDATE branches SET website_url='https://hellopera.com/' WHERE slug='pera'");
      await role('service_role');
      const { bindingId } = await step('approve', pera);
      const brief = { ...approval, branchId: id(8), pageName: '24/7 Morning Brief' };
      await exec('SAVEPOINT wrong_brand');
      await denied('approve', { ...brief, platform: 'instagram', instagramId: '333' });
      await exec('ROLLBACK TO wrong_brand');
      assert.ok((await step('approve', { ...brief, pageId: '444' })).bindingId);
      const hints = (await step('options', { ...pera, platform: 'instagram' })).bindings;
      assert.ok(hints.length === 1 && !hints[0].connected && hints[0].instagramId === null);
      await exec('SAVEPOINT missing_link');
      await denied('begin', { ...pera, bindingId, platform: 'instagram', instagramId: '333' });
      await exec('ROLLBACK TO missing_link');
      const login = await step('begin', { ...pera, bindingId });
      await exec("RESET ROLE; UPDATE private.meta_attempts SET expires_at = now() - interval '1 minute'");
      await role('service_role');
      await denied('callback', { state: login.state, code: 'fixture-expired' });
    } finally {
      await exec('ROLLBACK');
    }
  });

  await t.test('begin retires only its own expired attempt and revoke cancels the replacement', async () => {
    await exec('RESET ROLE; BEGIN');
    try {
      await role('service_role');
      const second = { ...approval, branchId: other, pageName: 'Sweetwater Technology', pageId: '444' };
      const firstTarget = { ...approval, ...await step('approve', approval) };
      const secondTarget = { ...second, ...await step('approve', second) };
      const first = await step('begin', firstTarget);
      await step('callback', { state: first.state, code: 'fixture-return' });
      const unrelated = await step('begin', secondTarget);
      await exec("RESET ROLE; UPDATE private.meta_attempts SET expires_at = now() - interval '1 minute'");
      await role('service_role');
      const replacement = await step('begin', firstTarget);
      await step('revoke', firstTarget);
      await exec('RESET ROLE');
      const status = id => scalar('SELECT status FROM private.meta_attempts WHERE id = $1', [id]);
      assert.equal(await status(first.attemptId), 'expired');
      assert.equal(await status(unrelated.attemptId), 'pending');
      assert.equal(await status(replacement.attemptId), 'cancelled');
      assert.equal(await scalar('SELECT code_encrypted IS NULL FROM private.meta_attempts WHERE id = $1',
        [first.attemptId]), true);
      await role('service_role');
      await denied('callback', { state: unrelated.state, code: 'fixture-expired' });
    } finally {
      await exec('ROLLBACK');
    }
  });

  for (const platform of ['facebook', 'instagram']) {
    await t.test(platform + ' consumes one callback, verifies exact identity and stores only an encrypted private grant', async () => {
      await role('service_role');
      const instagramId = platform === 'instagram' ? '333333333333333' : null;
      const base = { ...actor, platform };
      const { bindingId } = await step('approve', { ...approval, platform, instagramId });
      const identity = { pageId: approval.pageId, instagramId };
      const begin = { ...base, bindingId, ...identity };
      const options = async () => (await step('options', base)).bindings;
      const [unconnected] = await options();
      assert.ok(unconnected.id === bindingId && unconnected.connected === false);
      await denied('begin', { ...begin, pageId: '444' });
      await denied('begin', { ...begin, branchId: other });
      const cancelled = await step('begin', begin);
      await step('cancel', { ...base, attemptId: cancelled.attemptId });
      await denied('callback', { state: cancelled.state, code: 'fixture' });
      const { attemptId, state } = await step('begin', begin);
      const attempt = { ...base, attemptId };
      assert.equal((await step('claim', attempt)).pending, true);
      const callback = { state, code: 'fixture-return' };
      assert.equal((await step('callback', callback)).success, true);
      await denied('callback', callback);
      await denied('claim', { ...attempt, sessionId: id(33) });
      const claim = await step('claim', attempt);
      assert.ok(claim.appSecret === 'fixture-app' && claim.code === callback.code &&
        claim.pageId === identity.pageId && claim.instagramId === instagramId);
      await denied('claim', attempt);

      const scopes = ['pages_show_list', 'pages_read_engagement'];
      if (instagramId) scopes.push('instagram_basic');
      const grant = {
        ...attempt, ...identity, scopes, pageName: approval.pageName, pageToken: 'fixture-read-only',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      };
      for (const invalid of [
        { pageId: '999' }, { instagramId: '999' }, { pageName: 'Another business' },
        { scopes: [...scopes, 'pages_manage_posts'] }, { expiresAt: '2020-01-01T00:00:00Z' },
      ]) await denied('commit', { ...grant, ...invalid });
      assert.equal((await options())[0].connected, false);
      assert.equal((await step('commit', grant)).success, true);
      await denied('commit', grant);
      const connected = await options();
      assert.ok(connected[0].connected && !/fixture-(read-only|app|return)/.test(JSON.stringify(connected)));
      await exec('RESET ROLE');
      assert.equal(await scalar(`
        SELECT pgp_sym_decrypt(b.page_token_encrypted, get_encryption_key()) = 'fixture-read-only'
          AND a.status = 'connected' AND a.code_encrypted IS NULL
          AND NOT EXISTS (SELECT 1 FROM social_credentials WHERE branch_id = b.branch_id::text)
        FROM private.meta_bindings b JOIN private.meta_attempts a ON a.binding_id = b.id
        WHERE b.id = $1 AND a.id = $2`, [bindingId, attemptId]), true);
    });
  }

  await t.test('the HTTP handler round-trips through real SQL without exposing credentials or contacting Meta', async () => {
    await role('service_role');
    const pageId = '444444444444444', pageName = 'Sweetwater Technology';
    const { bindingId } = await step('approve', { ...approval, branchId: other, pageId, pageName });
    const endpoint = 'https://hub.invalid/social-oauth';
    let verifications = 0;
    const deps = {
      appOrigin: 'https://trellis.invalid', redirectUri: endpoint + '/callback', step,
      authenticate: async () => ({ actorId: actor.actorId, sessionId: actor.sessionId, role: 'owner' }),
      verify: async grant => {
        verifications++;
        assert.ok(grant.code === 'fixture-http' && grant.appSecret === 'fixture-app' && grant.pageId === pageId);
        return { pageId, pageName, instagramId: null, scopes: grant.scopes,
          pageToken: 'fixture-private', expiresAt: new Date(Date.now() + 600_000).toISOString() };
      },
    };
    async function request(action, data = {}, status = 200) {
      const response = await handleMetaRequest(new Request(endpoint, {
        method: 'POST', headers: { origin: deps.appOrigin, 'content-type': 'application/json' },
        body: JSON.stringify({ action, branchId: other, platform: 'facebook', ...data }),
      }), deps);
      assert.equal(response.status, status, action);
      const body = await response.json();
      assert.ok(!/fixture-(app|private|http)|appSecret|pageToken|_encrypted/.test(JSON.stringify(body)));
      return body;
    }
    assert.equal((await request('options')).bindings[0].connected, false);
    const { attemptId, authorizationUrl } = await request('begin', { bindingId, pageId, instagramId: null });
    const state = new URL(authorizationUrl).searchParams.get('state');
    assert.equal((await request('finish', { attemptId }, 409)).pending, true);
    const callback = new URL(deps.redirectUri);
    callback.search = new URLSearchParams({ state, code: 'fixture-http' });
    const result = await handleMetaRequest(new Request(callback), deps);
    assert.ok(result.ok && !(await result.text()).includes('fixture-http'));
    assert.equal((await request('finish', { attemptId })).pageId, pageId);
    await request('finish', { attemptId }, 400);
    assert.equal(verifications, 1);
    assert.equal((await request('options')).bindings[0].connected, true);
  });

  await t.test('changing the source invalidates pending consent and revocation erases the saved grant', async () => {
    await role('service_role');
    const [binding] = (await step('options', actor)).bindings;
    const { attemptId, state } = await step('begin', {
      ...actor, bindingId: binding.id, pageId: binding.pageId, instagramId: null,
    });
    await step('callback', { state, code: 'fixture-return' });
    await exec("UPDATE public.social_credentials SET app_id='999' WHERE platform='facebook'");
    await denied('claim', { ...actor, attemptId });
    assert.equal((await step('options', actor)).bindings.length, 0);
    await step('revoke', { ...actor, bindingId: binding.id });
    await exec('RESET ROLE');
    assert.equal(await scalar(`
      SELECT b.page_token_encrypted IS NULL AND b.revoked_at IS NOT NULL
        AND a.status='cancelled' AND a.code_encrypted IS NULL
      FROM private.meta_bindings b JOIN private.meta_attempts a ON a.binding_id = b.id
      WHERE a.id = $1`, [attemptId]), true);
  });
});
