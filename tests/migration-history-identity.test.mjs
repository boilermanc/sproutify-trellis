import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply, database, exec } from './helpers/migration-history.mjs';

const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rows = async (db, sql) => (await exec(db, sql))[0].rows;
const denied = (db, sql, code = '42501') => assert.rejects(exec(db, sql), { code });

async function session(db, user, aal = 'aal2', role = 'authenticated') {
  const claims = JSON.stringify({ sub: user ? id(user) : undefined, aal, role });
  await exec(db, `RESET ROLE; SET ROLE ${role}; SET request.jwt.claims = '${claims}'`);
}

// These historical migrations amend the existing signup trigger in place.
async function signupFixture(db) {
  await exec(db, `
    CREATE TABLE profiles (
      id uuid PRIMARY KEY, email text, first_name text, status text,
      branches jsonb, is_subscribed boolean
    );
    CREATE TABLE trellis_users (
      email text PRIMARY KEY, auth_user_id uuid, status text DEFAULT 'invited', updated_at timestamptz
    );
    CREATE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO public.profiles(id, email) VALUES (NEW.id, NEW.email);
      UPDATE public.trellis_users SET auth_user_id = NEW.id, status = 'active' WHERE email = NEW.email;
      RETURN NEW;
    END $$;
    CREATE TRIGGER signup AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
    CREATE FUNCTION public.is_trellis_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT coalesce(auth.uid() = '${id(9)}', false)
    $$;
  `);
  await apply(db, 'onestep_signup_isolation');
}

const portal = ['sweetwater_portal_workspace', 'sweetwater_portal_answers', 'sweetwater_signalscout'];

test('Sweetwater preserves MFA, validates shared answers and protects SignalScout activity and quota', async t => {
  const db = await database(t);
  await apply(db, ...portal);
  await exec(db, `
    INSERT INTO auth.users(id) VALUES ('${id(1)}'), ('${id(2)}'), ('${id(3)}');
    INSERT INTO sw_portal_members(user_id, display_name) VALUES ('${id(1)}', 'Existing member');
  `);
  await apply(db, 'sweetwater_owner_email_only');
  await exec(db, `INSERT INTO sw_portal_members(user_id, display_name) VALUES ('${id(2)}', 'New member')`);
  assert.deepEqual(await rows(db, 'SELECT bool_and(mfa_required) AS required FROM sw_portal_members'),
    [{ required: true }]);

  const insert = `INSERT INTO sw_portal_engagements(client, workflow, discovery_answers)
    VALUES ('Example', 'Onboarding', '{"step":"draft"}')`;
  for (const [user, level] of [[1, 'aal1'], [2, 'aal1'], [3, 'aal2']]) {
    await session(db, user, level);
    await denied(db, insert);
    await denied(db, 'SELECT sw_signalscout_reserve_search()');
    await denied(db, 'UPDATE sw_portal_members SET mfa_required = false');
  }

  await session(db, 1);
  await exec(db, insert);
  await denied(db, `UPDATE sw_portal_engagements SET discovery_answers = '{"step":42}'`, '23514');
  await exec(db, `INSERT INTO sw_signalscout_prospects(name) VALUES ('Example prospect')`);
  await exec(db, 'SELECT sw_signalscout_reserve_search()');
  await denied(db, 'SELECT sw_signalscout_reserve_search()', 'P0001');
  await denied(db, 'DELETE FROM sw_signalscout_search_requests');

  await session(db, 2);
  assert.deepEqual(await rows(db, 'SELECT discovery_answers FROM sw_portal_engagements'),
    [{ discovery_answers: { step: 'draft' } }]);
  await exec(db, `UPDATE sw_portal_engagements SET discovery_answers = '{"step":"ready"}'`);
  assert.deepEqual(await rows(db, 'SELECT action, actor_id FROM sw_portal_audit ORDER BY action'),
    [{ action: 'INSERT', actor_id: id(1) }, { action: 'UPDATE', actor_id: id(2) }]);
  const edit = `UPDATE sw_signalscout_prospects SET status = 'priority' WHERE revision = 1 RETURNING revision`;
  assert.deepEqual(await rows(db, edit), [{ revision: 2 }]);
  assert.deepEqual(await rows(db, edit), []);
  assert.deepEqual(await rows(db, 'SELECT actor_id FROM sw_signalscout_activity ORDER BY action'),
    [{ actor_id: id(1) }, { actor_id: id(2) }]);
  assert.deepEqual(await rows(db, 'SELECT id FROM sw_signalscout_search_requests'), []);
  await exec(db, `RESET ROLE; UPDATE sw_portal_members SET active = false WHERE user_id = '${id(2)}'`);
  await session(db, 2);
  assert.deepEqual(await rows(db, 'SELECT id FROM sw_portal_engagements'), []);
  assert.deepEqual(await rows(db, 'SELECT id FROM sw_signalscout_prospects'), []);
});

test('final signup guard isolates OneStep and client accounts and only exposes published assignments', async t => {
  const db = await database(t);
  await apply(db, ...portal);
  await signupFixture(db);
  await apply(db, 'sweetwater_owner_email_only', 'sweetwater_client_isolation', 'sweetwater_client_enrollment_guard');
  await exec(db, `
    INSERT INTO trellis_users(email) VALUES ('one@example.test'), ('portal@example.test'),
      ('client@example.test'), ('staff@example.test');
    INSERT INTO auth.users(id, email, role, raw_user_meta_data) VALUES
      ('${id(1)}', 'one@example.test', 'authenticated', '{"signup_source":"onestep"}'),
      ('${id(2)}', 'portal@example.test', 'authenticated', '{"signup_source":"sweetwater_client"}'),
      ('${id(3)}', 'client@example.test', 'sw_portal_client', '{}'),
      ('${id(4)}', 'staff@example.test', 'authenticated', '{}');
  `);
  assert.deepEqual(await rows(db, 'SELECT id FROM profiles'), [{ id: id(4) }]);
  assert.deepEqual(await rows(db, "SELECT auth_user_id FROM trellis_users WHERE status = 'active'"),
    [{ auth_user_id: id(4) }]);

  await exec(db, `INSERT INTO sw_portal_members(user_id, display_name) VALUES ('${id(4)}','Member');
    INSERT INTO sw_client_accounts(user_id,email) VALUES ('${id(3)}','client@example.test')`);
  await session(db, 4);
  await exec(db, `
    INSERT INTO sw_portal_engagements(id, client, workflow) VALUES
      ('${id(11)}','A','internal'), ('${id(12)}','A','draft'), ('${id(13)}','B','other');
    INSERT INTO sw_client_projects(id, title, stage, published) VALUES
      ('${id(11)}','Visible','Fit',true), ('${id(12)}','Draft','Fit',false), ('${id(13)}','Other','Fit',true);
    INSERT INTO sw_client_project_access(project_id, user_id) VALUES
      ('${id(11)}','${id(3)}'), ('${id(12)}','${id(3)}'), ('${id(13)}','${id(3)}');
    DELETE FROM sw_client_project_access WHERE project_id = '${id(13)}';
  `);
  await session(db, 3, 'aal1', 'sw_portal_client');
  assert.deepEqual(await rows(db, 'SELECT title FROM sw_client_projects'), [{ title: 'Visible' }]);
  await denied(db, 'UPDATE sw_client_projects SET published = true');
  await denied(db, 'SELECT * FROM sw_portal_engagements');
  await denied(db, 'SELECT * FROM sw_signalscout_prospects');
  await denied(db, 'SELECT * FROM sw_client_accounts');
  await session(db, 2);
  assert.deepEqual(await rows(db, 'SELECT title FROM sw_client_projects'), []);
});

test('OneStep verifies participants, isolates workbook revisions and shares only a revocable summary', async t => {
  const db = await database(t);
  await signupFixture(db);
  await apply(db, 'onestep_workbooks', 'onestep_staff_leads', 'onestep_personal_friday',
    'onestep_finish_sharing_deletion');
  await exec(db, `
    INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
      ('${id(1)}','one@example.test',now(),'{"signup_source":"onestep"}'),
      ('${id(2)}','two@example.test',now(),'{"signup_source":"onestep"}'),
      ('${id(3)}','unverified@example.test',null,'{"signup_source":"onestep"}');
  `);
  assert.deepEqual(await rows(db, 'SELECT id FROM profiles'), []);
  const register = email => `SELECT current_day, revision FROM onestep_complete_registration(
    '{"email":"${email}@example.test","role":"owner","company_size":"2-10","time_sink":"email","wants_contact":"yes"}',
    '{"places":[{"id":"a","name":"A","category":"files"},{"id":"b","name":"B","category":"inbox"},
    {"id":"c","name":"C","category":"other"}],"overlaps":[]}', 'test')`;
  await session(db, 3);
  await denied(db, register('unverified'), 'P0001');
  await session(db, 1);
  await denied(db, register('two'), 'P0001');
  assert.deepEqual(await rows(db, register('one')), [{ current_day: 2, revision: 0 }]);
  await denied(db, 'SELECT onestep_set_sharing(true)', 'P0001');
  await denied(db, 'SELECT * FROM onestep_staff_leads()');
  await denied(db, 'UPDATE onestep_workbooks SET current_day = 6');
  await session(db, 2);
  assert.deepEqual(await rows(db, 'SELECT * FROM onestep_workbooks'), []);
  await denied(db, 'SELECT onestep_set_marketing(true)', 'P0001');

  await session(db, 1);
  const save = (day, revision, body) => `SELECT current_day, revision FROM onestep_save_day(
    ${day}, ${revision}, '${JSON.stringify(body)}', true)`;
  const tasks = Array.from({ length: 10 }, (_, i) => ({ text: 'Activity ' + i, repeated: true }));
  const steps = Array.from({ length: 5 }, (_, i) => ({ label: 'Private ' + i, kind: 'click', minutes: 2 }));
  const tuesday = save(2, 0, { tuesday: { items: tasks } });
  const wednesday = save(3, 1, { steps, process_title: 'Weekly task' });
  await denied(db, wednesday, 'P0001');
  await exec(db, tuesday);
  await denied(db, tuesday, 'P0001');
  await exec(db, wednesday);
  await denied(db, save(4, 2, { steps }), 'P0001');
  await exec(db, save(4, 2, { steps: steps.map(step => ({
    ...step, decision: 'delete', cant_delete: false, cant_code: false,
  })) }));
  const friday = { rows: [{ label: 'Private change', workMin: 1, waitMin: 2 }], pickedRow: 0, smallestFix: 'Private fix' };
  assert.deepEqual(await rows(db, save(5, 3, { friday })), [{ current_day: 6, revision: 4 }]);
  await session(db, 9);
  assert.deepEqual(await rows(db, 'SELECT current_day, is_hot_lead FROM onestep_staff_leads()'),
    [{ current_day: 6, is_hot_lead: true }]);

  await session(db, 1);
  const share = 'SELECT share_slug FROM onestep_set_sharing(true)';
  const [{ share_slug: slug }] = await rows(db, share);
  const summary = `SELECT onestep_get_public_result('${slug}') AS result`;
  await session(db, null, 'aal1', 'anon');
  await denied(db, 'SELECT * FROM onestep_workbooks');
  assert.deepEqual(await rows(db, summary), [{ result: {
    process_title: 'Weekly task', total: 5, minutesTotal: 10, minutesSaved: 10,
    byDecision: { delete: 5, code: 0, ai: 0, keep: 0 },
  } }]);
  await session(db, 1);
  await exec(db, 'SELECT onestep_set_sharing(false)');
  assert.deepEqual(await rows(db, summary), [{ result: null }]);
  assert.notEqual((await rows(db, share))[0].share_slug, slug);

  await session(db, 2);
  await exec(db, register('two'));
  await session(db, 1);
  await denied(db, "SELECT onestep_delete_data('wrong')", 'P0001');
  await exec(db, "SELECT onestep_delete_data('DELETE'); RESET ROLE");
  assert.deepEqual(await rows(db, 'SELECT user_id FROM onestep_workbooks'), [{ user_id: id(2) }]);
  assert.deepEqual(await rows(db, `SELECT id FROM auth.users WHERE id = '${id(1)}'`), [{ id: id(1) }]);
});
