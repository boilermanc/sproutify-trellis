import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const oauth = await readFile(new URL('../supabase/functions/social-oauth/index.ts', import.meta.url), 'utf8');
const wizard = await readFile(new URL('../pages/PlatformSetupWizard.tsx', import.meta.url), 'utf8');

test('Meta uses the authenticated identity handler and cannot reach the legacy credential upsert', () => {
  assert.match(oauth, /await handleMetaRequest\(req,/);
  assert.match(oauth, /await requireTrellisUser\(request, \["owner", "admin"\]\)/);
  assert.doesNotMatch(oauth, /^\s*(facebook|instagram):\s*\{/m);
  assert.equal(oauth.match(/!Object\.hasOwn\(PLATFORM_CONFIGS, platform\)/g)?.length, 2);
  const guard = oauth.indexOf('if (meta) return meta');
  const upsert = oauth.indexOf('"upsert_social_credential"');
  assert.ok(guard >= 0, 'Meta handler must return its response');
  assert.ok(upsert >= 0, 'Legacy OAuth must retain the credential upsert');
  assert.ok(guard < upsert, 'Meta must return before the legacy credential upsert');
});

test('the setup wizard live-tests an active credential before reporting success', () => {
  assert.match(wizard, /const live = await testConnection\(/);
  assert.match(wizard, /if \(live\.ok\) \{\s*setIsConnected\(true\)/);
  assert.match(wizard, /setConnectError\(live\.error/);
});
