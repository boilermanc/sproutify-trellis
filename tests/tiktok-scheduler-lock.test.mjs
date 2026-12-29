import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { WEBHOOKS } from '../supabase/functions/_shared/system-health.mjs';

const raw = readFileSync(new URL('../n8n-blueprints/S1-scheduled-post-publisher.json', import.meta.url), 'utf8');
const scheduler = JSON.parse(raw);
const node = name => scheduler.nodes.find(item => item.name === name);

test('the scheduler excludes TikTok before applying the queue limit and when claiming a row', () => {
  const filters = node('Fetch Due Posts').parameters.queryParameters.parameters;
  assert.equal(filters.find(filter => filter.name === 'platform')?.value, 'in.(instagram,facebook)');
  const claim = node('Claim Post').parameters.url;
  assert.ok(claim.includes('&platform=in.(instagram,facebook)'));
  assert.ok(claim.includes('&status=eq.scheduled'));
});

test('mixed scheduled batches keep supported platforms and exclude every other row', () => {
  const input = [
    { json: [{ id: 1, platform: 'tiktok' }, { id: 2, platform: 'instagram' }] },
    { json: { id: 3, platform: 'facebook' } },
    { json: { id: 4, platform: 'unknown' } },
    { json: { id: 5 } },
  ];
  const code = node('Normalize Due Posts').parameters.jsCode;
  const output = vm.runInNewContext('(function () {' + code + '})()', {
    $input: { all: () => input },
  }, { timeout: 1000 });
  assert.deepEqual(Array.from(output, item => item.json.id), [2, 3]);
});

test('the scheduler has no TikTok publisher or catch-all HTTP dispatch', () => {
  const route = node('Route by Platform');
  assert.deepEqual(route.parameters.rules.values.map(rule => rule.conditions.conditions[0].rightValue),
    ['instagram', 'facebook']);
  assert.equal(route.parameters.options.fallbackOutput ?? 'none', 'none');
  assert.deepEqual(scheduler.connections[route.name].main.map(edges => edges.map(edge => edge.node)),
    [['Publish Instagram'], ['Publish Facebook']]);
  assert.doesNotMatch(raw, /trellis-tiktok-publish|Publish TikTok/i);
  assert.equal(WEBHOOKS.some(w => w.path === 'trellis-tiktok-publish'), false);
  assert.ok(WEBHOOKS.some(w => w.path === 'trellis-facebook-publish' && w.critical));
  assert.ok(WEBHOOKS.some(w => w.path === 'trellis-social-publish' && w.critical));
});
