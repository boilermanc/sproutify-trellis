import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { apply, database, exec, scalar } from './helpers/migration-history.mjs';

const owner = '00000000-0000-4000-8000-000000000001';
const alias = '00000000-0000-4000-8000-000000000002';
const staff = '00000000-0000-4000-8000-000000000003';

test('shared TikTok owner resolution survives the later Meta credential hardening', async t => {
  const db = await database(t);
  // Use the same base table as the app. The recovered migration must add the alias column.
  const schema = await readFile(new URL('../constants.ts', import.meta.url), 'utf8');
  const table = schema.match(/CREATE TABLE IF NOT EXISTS social_credentials \([\s\S]+?\n\);/i);
  assert.ok(table);
  await exec(db, `
    CREATE SCHEMA private;
    CREATE SCHEMA extensions;
    ALTER EXTENSION pgcrypto SET SCHEMA extensions;
    CREATE TABLE branches (id uuid PRIMARY KEY, is_active boolean DEFAULT true);
    INSERT INTO branches (id) VALUES ('${owner}'), ('${alias}');
    CREATE TABLE branch_social_accounts (id uuid PRIMARY KEY);
    CREATE TABLE trellis_users (id uuid PRIMARY KEY, auth_user_id uuid, role text, status text);
    CREATE TABLE trellis_user_branches (trellis_user_id uuid, branch_id uuid);
    INSERT INTO trellis_users VALUES (gen_random_uuid(), '${staff}', 'admin', 'active');
    SELECT set_config('test.fixture_key',gen_random_uuid()::text,false);
    CREATE FUNCTION public.get_encryption_key() RETURNS text LANGUAGE sql
      AS $$ SELECT current_setting('test.fixture_key') $$;
    ${table[0]}
  `);
  await apply(db, 'add_account_scoped_social_credentials', 'shared_tiktok_credentials');
  await exec(db, `
    INSERT INTO social_credentials(branch_id,platform,status,platform_username,access_token_encrypted)
    VALUES ('${owner}','tiktok','active','sample-owner',
      encode(extensions.pgp_sym_encrypt('fixture',public.get_encryption_key()),'base64'));
    INSERT INTO social_credentials(branch_id,platform,status,shared_credential_id)
    SELECT '${alias}','tiktok','active',id FROM social_credentials WHERE branch_id='${owner}';
  `);
  await assert.rejects(exec(db, `
    UPDATE social_credentials SET shared_credential_id =
      (SELECT id FROM social_credentials WHERE branch_id='${alias}') WHERE branch_id='${owner}'
  `), { code: 'P0001' });
  await apply(db, 'harden_social_credentials', 'harden_social_credentials');

  for (const role of ['anon', 'authenticated']) {
    for (const scope of ['public', 'private']) {
      assert.equal(await scalar(db,
        `has_function_privilege('${role}','${scope}.get_social_credential(text,text,text)','EXECUTE')`), false);
    }
  }
  const lookup = `public.get_social_credential('${alias}','tiktok')`;
  await exec(db, 'SET ROLE service_role');
  assert.equal(await scalar(db, `${lookup}->>'branch_id'`), owner);
  assert.equal(await scalar(db, `${lookup}->>'access_token' = 'fixture'`), true);
  await exec(db, 'RESET ROLE; SET ROLE authenticated');
  const list = `public.list_social_connections('${alias}')->0`;
  await assert.rejects(scalar(db, list), { code: '42501' });
  await exec(db, `SELECT set_config('request.jwt.claim.sub','${staff}',false)`);
  assert.equal(await scalar(db, `${list}->>'platform_username'`), 'sample-owner');
  assert.equal(await scalar(db, `(${list}) ? 'access_token'`), false);
  await assert.rejects(scalar(db,
    `public.save_social_app_credentials('${alias}','tiktok','sample-app','fixture')`), { code: '42501' });
  assert.equal(await scalar(db, `public.revoke_social_credential('${alias}','tiktok')->>'success'`), 'true');
  await exec(db, 'RESET ROLE; SET ROLE service_role');
  assert.equal(await scalar(db, `${lookup}->>'success'`), 'false');
  assert.equal(await scalar(db,
    `public.get_social_credential('${owner}','tiktok')->>'access_token' = 'fixture'`), true);
});

test('X tags apply to new posts only and respect deliberate edits and removals', async t => {
  const db = await database(t);
  await exec(db, `
    CREATE TABLE branches(id uuid PRIMARY KEY, name text, slug text, website_url text, is_active boolean);
    GRANT SELECT ON branches TO service_role;
    INSERT INTO branches VALUES
      ('${owner}', 'Sweetwater Technology', 'sweetwater-technology', null, true),
      ('${alias}', 'Rejoice', 'rejoice', 'https://rejoice.example.test', true),
      (gen_random_uuid(), 'Inactive Project', 'inactive', null, false);
  `);
  await apply(db, 'shared_x_tracking', 'x_automatic_project_tags');
  await exec(db, 'SET ROLE anon');
  await assert.rejects(scalar(db, "x_project_tags_for_text('Pera')"), { code: '42501' });
  await exec(db, 'RESET ROLE; SET ROLE service_role');
  assert.deepEqual(await scalar(db,
    "x_project_tags_for_text('We rejoice! Inactive Project, operating temperature')"), []);
  assert.deepEqual(await scalar(db,
    "x_project_tags_for_text('Pera and rejoice.example.test')"), [owner, alias]);

  const sync = `SELECT record_x_post('{"post_id":"123","account_id":"42","is_own":false,
    "text":"Pera","published_at":"2026-10-20T12:00:00Z","metrics":{}}'::jsonb,true)`;
  const tags = "(SELECT project_tags FROM x_tracked_posts WHERE post_id='123')";
  await exec(db, sync);
  assert.deepEqual(await scalar(db, tags), [owner]);
  for (const manual of [[alias], []]) {
    await exec(db, `UPDATE x_tracked_posts SET project_tags='${JSON.stringify(manual)}'; ${sync}`);
    assert.deepEqual(await scalar(db, tags), manual);
  }
  assert.equal(await scalar(db, '(SELECT count(*)::int FROM x_post_daily)'), 1);
});

test('newsletter authorization upgrades the restored scheduler without changing other workers', async t => {
  const db = await database(t);
  // Capture only routing and auth checks. This stub cannot make HTTP requests.
  await exec(db, `
    CREATE SCHEMA vault;
    CREATE TABLE vault.decrypted_secrets(name text, decrypted_secret text);
    CREATE SCHEMA net;
    CREATE TABLE net.requests(id bigserial, worker text, gateway_ok boolean, newsletter_ok boolean);
    CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
    RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO net.requests(worker,gateway_ok,newsletter_ok)
      VALUES (regexp_replace(url,'^.*/',''),
        headers->>'Authorization' = 'Bearer fixture' AND headers->>'apikey' = 'fixture',
        headers->>'x-newsletter-worker-token' = repeat('x',48))
      RETURNING id
    $$;
    CREATE TABLE campaigns(send_status text,last_attempt_at timestamptz,updated_at timestamptz);
    INSERT INTO campaigns VALUES ('sending',now()-interval '20 minutes',now());
    CREATE TABLE lead_email_messages(enrollment_id int,status text,last_error text,updated_at timestamptz,attempt_count int);
    CREATE TABLE lead_email_sequence_enrollments(id int,status text,next_run_at timestamptz,updated_at timestamptz);
    CREATE TABLE lead_research(status text);
    INSERT INTO lead_email_messages VALUES (1,'processing',null,now()-interval '20 minutes',1);
    INSERT INTO lead_email_sequence_enrollments VALUES (1,'active',now()+interval '1 day',now());
    INSERT INTO vault.decrypted_secrets VALUES ('trellis_scheduler_service_role_key','fixture');
  `);
  await apply(db, 'scheduler_service_auth', 'newsletter_scheduler_authorization', 'newsletter_scheduler_authorization');
  const campaign = 'SELECT public.run_campaign_sender_tick()';
  await exec(db, 'SET ROLE authenticated');
  await assert.rejects(exec(db, campaign), { code: '42501' });
  await exec(db, 'RESET ROLE; SET ROLE service_role');
  await assert.rejects(exec(db, campaign), { code: 'P0002' });
  await exec(db, 'RESET ROLE');
  assert.equal(await scalar(db, '(SELECT send_status FROM campaigns)'), 'sending');
  assert.equal(await scalar(db, '(SELECT count(*)::int FROM net.requests)'), 0);
  await exec(db, `
    INSERT INTO vault.decrypted_secrets VALUES ('newsletter_worker_token',repeat('x',48));
    SET ROLE service_role;
    ${campaign};
    SELECT public.run_lead_sequence_worker_tick();
    SELECT public.run_manus_poller_tick();
    RESET ROLE;
  `);
  assert.equal(await scalar(db, '(SELECT count(*)::int FROM net.requests)'), 2);
  assert.equal(await scalar(db, '(SELECT send_status FROM campaigns)'), 'queued');
  assert.equal(await scalar(db, '(SELECT status FROM lead_email_messages)'), 'failed');
  assert.equal(await scalar(db, '(SELECT next_run_at <= now() FROM lead_email_sequence_enrollments)'), true);
  await exec(db, `
    INSERT INTO lead_research VALUES ('running');
    SET ROLE service_role;
    SELECT public.run_manus_poller_tick();
    RESET ROLE;
  `);
  const [requests] = await exec(db, 'SELECT worker,gateway_ok,newsletter_ok FROM net.requests ORDER BY id');
  assert.deepEqual(requests.rows, [
    { worker: 'campaign-sender', gateway_ok: true, newsletter_ok: true },
    { worker: 'lead-sequence-worker', gateway_ok: true, newsletter_ok: null },
    { worker: 'manus-poller', gateway_ok: true, newsletter_ok: null },
  ]);
});
