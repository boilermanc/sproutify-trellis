import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

// Reviewed subset of the Trellis migration ledger on 2026-12-29.
// Keep applied IDs stable. Subsequent changes need a new migration.
const applied = [
  '20261015182842_sweetwater_inquiry_capture.sql',
  '20261015185106_sweetwater_portal_workspace.sql',
  '20261015190419_sweetwater_website_contact.sql',
  '20261016112208_sweetwater_portal_answers.sql',
  '20261016195122_sweetwater_booking_claims.sql',
  '20261016214451_sweetwater_booking_management.sql',
  '20261019153135_shared_tiktok_credentials.sql',
  '20261019180913_tiktok_readonly_metrics.sql',
  '20261020154023_x_automatic_project_tags.sql',
  '20261021220449_sweetwater_signalscout.sql',
  '20261027175132_sweetwater_flow_meter.sql',
  '20261027175434_flow_meter_report_grants.sql',
  '20261031214559_onestep_signup_isolation.sql',
  '20261031214705_onestep_workbooks.sql',
  '20261031215121_onestep_staff_leads.sql',
  '20261031221009_onestep_personal_friday.sql',
  '20261031223036_onestep_finish_sharing_deletion.sql',
  '20261106033838_project_rooms.sql',
  '20261107201542_sweetwater_owner_email_only.sql',
  '20261107204046_sweetwater_client_isolation.sql',
  '20261107204511_sweetwater_client_enrollment_guard.sql',
  '20261108194131_sweetwater_ai_visibility.sql',
  '20261109132900_sweetwater_ai_visibility_owner_tests.sql',
  '20261113130442_scheduler_service_auth.sql',
  '20261116145138_newsletter_resend_safety.sql',
  '20261116151934_newsletter_scheduler_authorization.sql',
  '20261229140438_harden_social_credentials.sql',
  '20261229140439_meta_oauth.sql',
  '20261229152412_meta_admin.sql',
];

test('each recovered migration has one nonempty file at its applied version', async () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = (await readdir(dir)).filter(file => file.endsWith('.sql'));
  for (const expected of applied) {
    const version = expected.slice(0, 14);
    const name = expected.slice(15);
    assert.deepEqual(files.filter(file => file.startsWith(version + '_')), [expected]);
    assert.deepEqual(files.filter(file => file.replace(/^\d+_/, '') === name), [expected]);
    assert.ok((await readFile(new URL(expected, dir), 'utf8')).trim(), expected);
  }
});
