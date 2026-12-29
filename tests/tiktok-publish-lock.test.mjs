import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the real services with only the network, database and imports stubbed.
function service(name, imports, globals = {}) {
  const file = new URL('../services/' + name + '.ts', import.meta.url);
  const code = ts.transpile(readFileSync(file, 'utf8'), {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  });
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require(key) {
      assert.ok(Object.hasOwn(imports, key), 'Unexpected import ' + key);
      return imports[key];
    },
    ...globals,
  });
  return exports;
}

function social(calls = []) {
  return service('socialService', {
    '../lib/supabase': {},
    '../constants': { WEBHOOK_SPECS: {
      social_publish: 'https://fixture.invalid/instagram',
      facebook_publish: 'https://fixture.invalid/facebook',
      tiktok_publish: 'https://fixture.invalid/tiktok',
    } },
  }, {
    async fetch(url) {
      calls.push(url);
      return { ok: true, json: async () => ({ success: true, post_id: 'demo' }) };
    },
  });
}

test('TikTok direct publishing rejects default and override webhooks while Meta sends still work', async () => {
  const calls = [];
  const api = social(calls);
  const image = 'https://fixture.invalid/image.jpg';
  for (const override of [undefined, 'https://fixture.invalid/custom']) {
    const result = await api.publishToTikTok('branch', 'draft', [image], 'image', null, override);
    assert.equal(result.ok, false);
    assert.match(result.error, /TikTok.*disabled/);
  }
  assert.deepEqual(calls, []);
  assert.equal((await api.publishToSocial('branch', 'draft', image)).ok, true);
  assert.equal((await api.publishToFacebook('branch', 'draft', null)).ok, true);
  assert.deepEqual(calls, ['https://fixture.invalid/instagram', 'https://fixture.invalid/facebook']);
});

function queue(rows) {
  const supabase = {
    from(table) {
      assert.equal(table, 'scheduled_social_posts');
      let selected = [...rows];
      let patch;
      return {
        insert(batch) { selected = batch; rows.push(...batch); return this; },
        update(value) { patch = value; return this; },
        eq(key, value) { selected = selected.filter(row => row[key] === value); return this; },
        in(key, values) { selected = selected.filter(row => values.includes(row[key])); return this; },
        select() { return this; },
        order() { return this; },
        maybeSingle() {
          if (selected[0]) Object.assign(selected[0], patch);
          return { data: selected[0] ?? null };
        },
        then(resolve) {
          if (patch) selected.forEach(row => Object.assign(row, patch));
          resolve({ data: selected });
        },
      };
    },
  };
  return service('scheduledPostService', {
    '../lib/supabase': { supabase }, '../lib/supabaseService': {},
    './socialService': social(), './buildSchedule': {},
  });
}

test('TikTok queue additions fail atomically, including mixed batches and platform changes', async () => {
  const rows = [];
  const api = queue(rows);
  const facebook = { id: 'fb', platform: 'facebook' };
  const tiktok = { id: 'tt', platform: 'tiktok' };
  await assert.rejects(api.createScheduledPosts([tiktok]), /TikTok.*disabled/);
  await assert.rejects(api.createScheduledPosts([facebook, tiktok]), /TikTok.*disabled/);
  assert.equal(rows.length, 0);
  await api.createScheduledPosts([facebook, { platform: 'instagram' }]);
  assert.deepEqual(rows.map(row => row.platform), ['facebook', 'instagram']);
  rows[0].id = 'fb';
  await assert.rejects(api.updateScheduledPost('fb', { platform: 'tiktok' }), /TikTok.*disabled/);
  assert.equal(rows[0].platform, 'facebook');
  assert.equal((await api.updateScheduledPost('fb', { scheduled_for: 'later' })).scheduled_for, 'later');
});

test('existing TikTok rows remain visible and cancellable but cannot be retried or rescheduled', async () => {
  const post = { id: 'tt', platform: 'tiktok', status: 'failed', scheduled_for: 'old' };
  const rows = [{ ...post }];
  const api = queue(rows);
  assert.equal((await api.fetchScheduledPosts())[0].platform, 'tiktok');
  for (const patch of [{ status: 'scheduled' }, { scheduled_for: 'now' }, { platform: 'facebook' }]) {
    await assert.rejects(api.updateScheduledPost('tt', patch), /TikTok.*disabled/);
    assert.deepEqual(rows[0], post);
  }
  await api.cancelScheduledPost('tt');
  assert.equal(rows[0].status, 'cancelled');
});
