import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, database, exec, scalar } from './helpers/migration-history.mjs';

test('booking slots remain claimed until the service verifies cancellation', async t => {
  const db = await database(t);
  await apply(db, 'sweetwater_booking_claims', 'sweetwater_booking_management');
  const id = "'00000000-0000-4000-8000-000000000001'";
  const operation = "'00000000-0000-4000-8000-000000000002'";
  const start = "'2099-01-06T15:00:00Z'";
  const register = `sweetwater_manage_booking('register', ${id}, p_start => ${start})`;
  for (const role of ['anon', 'authenticated']) {
    await exec(db, `SET ROLE ${role}`);
    await assert.rejects(exec(db, 'SELECT * FROM sweetwater_booking_claims'), { code: '42501' });
    await assert.rejects(scalar(db, register), { code: '42501' });
    await exec(db, 'RESET ROLE');
  }
  await exec(db, `SET request.jwt.claims = '{"role":"service_role"}'; SET ROLE service_role`);
  assert.equal((await scalar(db, register)).reason, 'missing_claim');
  const insert = 'INSERT INTO sweetwater_booking_claims(slot_start,request_id) VALUES';
  await exec(db, `${insert} (${start}, ${id})`);
  await assert.rejects(exec(db, `${insert} (${start}, gen_random_uuid())`), { code: '23505' });
  const booking = await scalar(db, register);
  assert.equal(booking.ok, true);
  assert.equal((await scalar(db, `sweetwater_manage_booking('lookup', ${id}, gen_random_uuid())`)).reason, 'invalid_link');
  const args = `${id}, '${booking.token}', ${operation}`;
  assert.equal((await scalar(db, `sweetwater_manage_booking('cancel', ${args}, ${start})`)).ok, true);
  assert.equal((await scalar(db, `sweetwater_manage_booking('finish', ${args})`)).reason, 'verification_required');
  const claimed = '(SELECT EXISTS (SELECT FROM sweetwater_booking_claims))';
  assert.equal(await scalar(db, claimed), true);
  const finished = await scalar(db, `sweetwater_manage_booking('finish', ${args}, p_verified_status => 'cancelled')`);
  assert.equal(finished.status, 'cancelled');
  assert.equal(await scalar(db, claimed), false);
});

test('Flow Meter excludes tests, prices cached usage separately and flags incomplete months', async t => {
  const db = await database(t);
  await exec(db, `
    CREATE TABLE sweetwater_inquiries(request_id uuid PRIMARY KEY, intent text, is_test boolean, created_at timestamptz);
    GRANT SELECT ON sweetwater_inquiries TO service_role;
  `);
  await apply(db, 'sweetwater_flow_meter', 'flow_meter_report_grants');
  await exec(db, 'SET ROLE anon');
  await assert.rejects(exec(db, 'SELECT * FROM sw_flow_monthly'), { code: '42501' });
  await exec(db, 'RESET ROLE; SET ROLE service_role');
  assert.equal(await scalar(db, "has_table_privilege('sw_flow_daily','UPDATE')"), false);
  const usage = (key, isTest) => `
    INSERT INTO sw_flow_events(occurred_at, client, workflow, kind, event_key, run_id, is_test,
      status, provider, model, input_tokens, output_tokens, cached_tokens)
    VALUES ('2026-10-27T12:00:00Z','sweetwater','sage-card-chat','usage','${key}','run-1',${isTest},
      'succeeded','fixture','test-model',1000000,500000,200000)
  `;
  await exec(db, usage('missing-rate', false));
  await exec(db, `INSERT INTO sw_flow_prices(provider, model, effective_from, input_per_million,
    output_per_million, cached_per_million, source_url)
    VALUES ('fixture','test-model','2026-10-01T00:00:00Z',1,2,0.1,'https://example.invalid')`);
  await exec(db, usage('priced', false));
  await exec(db, usage('test', true));
  const [report] = await exec(db, `SELECT logged_calls::int, unpriced_calls::int,
    known_cost_usd::float8, estimated_cost_usd FROM sw_flow_monthly`);
  assert.deepEqual(report.rows, [
    { logged_calls: 2, unpriced_calls: 1, known_cost_usd: 1.82, estimated_cost_usd: null },
  ]);
});

test('AI visibility preserves the original claim API and rejects unauthorized owner tests', async t => {
  const db = await database(t);
  await apply(db, 'sweetwater_ai_visibility', 'sweetwater_ai_visibility_owner_tests');
  const args = "gen_random_uuid(), 'fixture@example.test', 'example.test', 'Test Business', 'Test Service'";
  const claim = `sw_claim_ai_visibility_audit(${args})`;
  await exec(db, 'SET ROLE anon');
  await assert.rejects(scalar(db, claim), { code: '42501' });
  await exec(db, 'RESET ROLE; SET ROLE service_role');
  assert.equal(await scalar(db, `sw_claim_ai_visibility_audit(${args}, true)`), 'forbidden');
  assert.equal(await scalar(db, claim), 'claimed');
  assert.equal(await scalar(db, `sw_claim_ai_visibility_audit(${args}, false)`), 'duplicate');
  assert.equal(await scalar(db, '(SELECT count(*)::int FROM sw_ai_visibility_audits)'), 1);
  await exec(db, `SELECT sw_claim_ai_visibility_audit(gen_random_uuid(), 'test' || n || '@example.test',
    'example.test', 'Test Business', 'Test Service') FROM generate_series(2,25) AS n`);
  assert.equal(await scalar(db, claim.replace('fixture@', 'overflow@')), 'capacity');
});
