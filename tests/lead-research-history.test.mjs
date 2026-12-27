import assert from 'node:assert/strict';
import test from 'node:test';
import { createFixture } from './lead-research-history-fixture.mjs';

test('research history access on disposable PostgreSQL', async t => {
  const f = await createFixture({ migrate: false });
  t.after(f.close);
  const { leadIds, branchIds, profileIds, exec, queryAs, migration } = f;
  const worker = (sql, params) => queryAs('service', sql, params);
  const visible = async persona => {
    const { rows } = await queryAs(persona, 'SELECT lead_id FROM public.lead_research ORDER BY lead_id');
    return rows.map(row => row.lead_id);
  };
  const deny = (persona, sql) => assert.rejects(queryAs(persona, sql), { code: '42501' });
  const north = [leadIds.assigned, leadIds.assigned];
  const active = [...north, leadIds.other, leadIds.swt];
  const all = [...active, leadIds.inactive];
  assert.ok(migration.trim());

  await t.test('the master schema history block safely skips installations without Manus', async () => {
    await exec('BEGIN; ALTER TABLE public.lead_research RENAME TO absent_history');
    try {
      await exec(migration);
      await exec(migration);
      const [result] = await exec("SELECT to_regclass('public.lead_research') IS NULL AS absent");
      assert.equal(result.rows[0].absent, true);
    } finally {
      await exec('ROLLBACK');
    }
  });

  await t.test('unexpected read policies and insufficient worker privileges abort the whole migration', async () => {
    await exec('CREATE POLICY extra_read ON lead_research FOR SELECT USING (true)');
    await assert.rejects(exec(migration), { code: 'P0001' });
    await exec('DROP POLICY extra_read ON lead_research; REVOKE UPDATE ON lead_research FROM service_role');
    await assert.rejects(exec(migration), { code: 'P0001' });
    assert.deepEqual(await visible('anon'), all, 'failed worker check leaves the previous policy intact');
    await exec('GRANT UPDATE ON lead_research TO service_role');
  });

  await t.test('a transaction rollback restores the original privileges and policy together', async () => {
    assert.deepEqual(await visible('anon'), all, 'reproduce the permissive baseline');
    await assert.rejects(exec('BEGIN;\n' + migration + '\nSELECT 1/0;'), { code: '22012' });
    await exec('ROLLBACK');
    assert.deepEqual(await visible('anon'), all);
  });

  await exec(migration);
  await exec(migration);

  await t.test('closing browser access preserves polling and reapplying restores only scoped reads', async () => {
    await exec('REVOKE ALL ON TABLE public.lead_research FROM PUBLIC, anon, authenticated');
    await deny('anon', 'SELECT * FROM lead_research');
    await deny('admin', 'SELECT * FROM lead_research');
    assert.deepEqual(await visible('service'), all);
    await exec(migration);
    await deny('anon', 'SELECT * FROM lead_research');
    assert.deepEqual(await visible('nonmember'), []);
    assert.deepEqual(await visible('operator'), north);
    assert.deepEqual(await visible('swt'), [leadIds.swt]);
  });

  await t.test('anonymous access and old column grants are removed, staff have no writes or TRUNCATE', async () => {
    await deny('anon', 'SELECT * FROM lead_research');
    await deny('anon', 'SELECT result_md, prompt FROM lead_research');
    for (const role of ['anon', 'owner']) {
      const { rows } = await queryAs(role, `
        SELECT has_table_privilege('lead_research','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS writes,
          has_any_column_privilege('lead_research','INSERT,UPDATE,REFERENCES') AS column_writes`);
      assert.deepEqual(rows, [{ writes: false, column_writes: false }]);
      await deny(role, 'UPDATE lead_research SET raw = null');
      await deny(role, 'INSERT INTO lead_research DEFAULT VALUES');
      await deny(role, 'DELETE FROM lead_research');
    }
  });

  await t.test('JWT and membership checks fail closed even for an otherwise eligible portal user', async () => {
    for (const persona of [
      'missing', 'missingRole', 'wrongRole', 'malformedAnonymous', 'anonymous', 'nonmember',
      'unknown', 'disabled', 'unassigned', 'invalidAssignment', 'viewer', 'staffViewer', 'portal', 'swtNoMfa',
    ]) assert.deepEqual(await visible(persona), [], persona);
  });

  await t.test('active staff see current branch history, including the newest report and status badges', async () => {
    for (const persona of ['owner', 'admin']) assert.deepEqual(await visible(persona), active, persona);
    for (const persona of ['lead', 'operator', 'assignedPortal']) assert.deepEqual(await visible(persona), north, persona);
    assert.deepEqual(await visible('otherBranch'), [leadIds.other]);
    const history = await queryAs('operator', `
      SELECT * FROM lead_research WHERE lead_id=$1 ORDER BY created_at DESC`, [leadIds.assigned]);
    assert.equal(history.rows.length, 2);
    assert.match(history.rows[0].result_md, /new project brief/);
    const badges = await queryAs('operator', `
      SELECT lead_id, status, created_at FROM lead_research WHERE lead_id = ANY($1::uuid[]) ORDER BY created_at DESC`,
    [Object.values(leadIds)]);
    assert.deepEqual(badges.rows.map(r => r.lead_id), north);
    assert.equal(badges.rows[0].status, 'complete');
  });

  await t.test('moving a lead or changing its profile hides old reports from both branches', async () => {
    const change = (branch, profile) => worker('UPDATE leads SET branch_id=$1, profile_id=$2 WHERE id=$3',
      [branch, profile, leadIds.assigned]);
    try {
      await change(branchIds.other, profileIds.assigned);
      assert.deepEqual(await visible('operator'), []);
      assert.deepEqual(await visible('otherBranch'), [leadIds.other]);
      assert.deepEqual(await visible('owner'), [leadIds.other, leadIds.swt]);
      await change(branchIds.assigned, profileIds.other);
      assert.deepEqual(await visible('operator'), []);
      await change(branchIds.assigned, null);
      assert.deepEqual(await visible('admin'), [leadIds.other, leadIds.swt]);
      await worker('UPDATE lead_research SET profile_id=NULL WHERE lead_id=$1', [leadIds.assigned]);
      assert.deepEqual(await visible('operator'), north, 'two null profile IDs are a valid match');
    } finally {
      await worker('UPDATE lead_research SET profile_id=$1 WHERE lead_id=$2', [profileIds.assigned, leadIds.assigned]);
      await change(branchIds.assigned, profileIds.assigned);
    }
  });

  await t.test('only the original active Sweetwater branch is visible to a portal-only MFA session', async () => {
    assert.deepEqual(await visible('swt'), [leadIds.swt]);
    await worker('UPDATE branches SET is_active = false WHERE id=$1', [branchIds.swt]);
    assert.deepEqual(await visible('swt'), []);
    await worker("UPDATE branches SET is_active=true, slug='renamed' WHERE id=$1", [branchIds.swt]);
    await worker("UPDATE branches SET slug='sweetwater-technology' WHERE id=$1", [branchIds.other]);
    assert.deepEqual(await visible('swt'), []);
    await assert.rejects(exec(migration), { code: 'P0001' });
    assert.deepEqual(await visible('swt'), [], 'a restamp cannot transfer portal access');
    await worker("UPDATE branches SET slug='east-orchard' WHERE id=$1", [branchIds.other]);
    await worker("UPDATE branches SET slug='sweetwater-technology' WHERE id=$1", [branchIds.swt]);
  });

  await t.test('service workers retain read, insert and completion access without exposing orphan reports', async () => {
    assert.deepEqual(await visible('service'), all);
    const inserted = await worker(`
      INSERT INTO lead_research (lead_id, branch_id, profile_id, status, manus_task_id)
      VALUES ($1,$2,$3,'running','worker') RETURNING id`,
    [leadIds.other, branchIds.other, profileIds.other]);
    const { rows } = await worker(`
      UPDATE lead_research SET status='complete', result_md='Worker result', completed_at=now()
      WHERE id=$1 RETURNING status`, [inserted.rows[0].id]);
    assert.equal(rows[0].status, 'complete');
    await worker(`INSERT INTO lead_research (lead_id, branch_id, profile_id)
      VALUES (NULL,$1,$2), (gen_random_uuid(),$1,$2), ($3,NULL,$2)`,
    [branchIds.assigned, profileIds.assigned, leadIds.assigned]);
    assert.deepEqual(await visible('admin'), [...north, leadIds.other, leadIds.other, leadIds.swt]);
    assert.deepEqual(await visible('operator'), north);
  });
});
