import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const workflow = JSON.parse(read('n8n-blueprints/B5-tiktok-publisher-v1.json'));
const node = name => workflow.nodes.find(item => item.name === name);
const outputs = name => workflow.connections[name].main.map(branch => branch.map(edge => edge.node));

// Run individual code nodes with synthetic inputs. Never run the workflow or its HTTP nodes.
function run(name, input, upstream = {}, runIndex = 0) {
  assert.equal(node(name).type, 'n8n-nodes-base.code');
  const context = {
    URL, $runIndex: runIndex,
    $input: { first: () => ({ json: input }) },
    $: key => ({ first: (_branch, index) => ({ json: typeof upstream[key] === 'function' ? upstream[key](index) : upstream[key] }) }),
  };
  return vm.runInNewContext(`(function(){${node(name).parameters.jsCode}})()`, context)[0].json;
}

test('the dormant photo and video paths require private visibility', () => {
  const result = run('Choose Privacy & Settings', { data: { privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'] } }, { 'Extract & Normalize Request': {} });
  assert.equal(result.privacy_level, 'SELF_ONLY');
  for (const name of ['Init Photo Post', 'Init Video Post']) {
    const expression = node(name).parameters.jsonBody.slice(3, -2);
    const body = vm.runInNewContext(expression, { $json: { ...result, media_urls: ['https://example.invalid/fixture'] } });
    assert.equal(JSON.parse(body).post_info.privacy_level, 'SELF_ONLY');
  }
});

test('sandbox rejects public requests and accounts without private visibility', () => {
  assert.throws(() => run('Choose Privacy & Settings', { data: { privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'] } }, { 'Extract & Normalize Request': { requested_privacy: 'PUBLIC_TO_EVERYONE' } }), /SELF_ONLY only/);
  assert.throws(() => run('Choose Privacy & Settings', { data: { privacy_level_options: ['PUBLIC_TO_EVERYONE'] } }, { 'Extract & Normalize Request': {} }), /does not offer SELF_ONLY/);
});

function status(body, attempt = 0, field = 'body') {
  return run('Interpret Status', { [field]: JSON.stringify(body) }, {
    'Start Polling': { publish_id: 'test-publish' },
    'Wait Before Status Check': index => { assert.equal(index, 7); return { attempt }; },
  }, 7);
}
test('polling reads the current iteration and stops at its bound', () => {
  const pending = status({ data: { status: 'PROCESSING_UPLOAD' } }, 6);
  assert.equal(pending.done, false);
  assert.equal(pending.attempt, 7);
  const result = status({ data: { status: 'PROCESSING_UPLOAD' } }, 7);
  assert.equal(result.done, true);
  assert.equal(result.attempt, 8);
  assert.equal(result.outcome, 'needs_review');
  assert.equal(outputs('Terminal?')[1][0], 'Wait Before Status Check');
});
test('accepted posts with unavailable status are not marked retryable failures', () => {
  assert.equal(status({ error: { code: 'rate_limit_exceeded' } }).outcome, 'needs_review');
  for (const name of ['Check Publish Status', 'Interpret Status', 'Terminal?', 'Route Outcome']) {
    assert.equal(node(name).onError, 'continueErrorOutput');
    assert.deepEqual(outputs(name).at(-1), ['Prepare Timeout']);
  }
  assert.equal(node('Route Outcome').parameters.options.fallbackOutput, 'extra');
  assert.deepEqual(outputs('Route Outcome')[2], ['Prepare Timeout']);
  const review = run('Prepare Timeout', {}, { 'Start Polling': { publish_id: 'fixture' } });
  assert.equal(review.publish_id, 'fixture');
  const response = run('Error Response', review);
  assert.equal(response.success, false);
  assert.equal(response.needs_review, true);
});
test('inbox delivery is not reported as a published post', () => {
  assert.equal(status({ data: { status: 'SEND_TO_USER_INBOX' } }).outcome, 'needs_review');
});
test('terminal publish success and rejection remain distinct', () => {
  const result = status({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: ['123'] } });
  assert.equal(result.outcome, 'published');
  assert.equal(result.post_id, '123');
  const privatePost = status({ data: { status: 'PUBLISH_COMPLETE' } }, 0, 'data');
  assert.equal(privatePost.outcome, 'published');
  assert.equal(privatePost.has_public_post_id, false);
  assert.equal(privatePost.post_id, 'test-publish');
  assert.equal(status({ data: { status: 'FAILED', fail_reason: 'invalid_media' } }).outcome, 'failed');
});
test('invalid media is rejected before reaching TikTok', () => {
  const execute = body => run('Extract & Normalize Request', { success: true, access_token: 'fixture' }, { 'Internal Input': { body: { caption: 'test', ...body } } });
  assert.throws(() => execute({ media_type: 'image', media_urls: ['http://example.invalid/a.jpg'] }), /HTTPS/);
  assert.throws(() => execute({ media_type: 'other', media_urls: ['https://example.invalid/a.jpg'] }), /Unsupported/);
  assert.throws(() => execute({ media_type: 'image', media_urls: ['https://example.invalid/a.jpg', 'https://example.invalid/b.jpg'] }), /exactly one/);
});

test('publisher has no public trigger and blocks all internal callers', () => {
  assert.equal(workflow.active, false);
  const passive = new Set(['code', 'httpRequest', 'if', 'stickyNote', 'switch', 'wait'].map(type => 'n8n-nodes-base.' + type));
  assert.deepEqual(workflow.nodes.filter(n => !passive.has(n.type)).map(n => n.name), ['Internal Input']);
  assert.equal(node('Internal Input').type, 'n8n-nodes-base.manualTrigger');
  assert.deepEqual(outputs('Internal Input'), [['Publishing Locked']]);
  const lock = node('Publishing Locked');
  assert.notEqual(lock.disabled, true);
  assert.notEqual(lock.continueOnFail, true);
  assert.equal(lock.onError ?? 'stopWorkflow', 'stopWorkflow');
  assert.equal(lock.parameters.mode, 'runOnceForAllItems');
  for (const input of [{}, { enabled: true, approved: true }, { body: { publish: true } }]) {
    assert.throws(() => run('Publishing Locked', input), /TIKTOK_PUBLISHING_DISABLED/);
  }
});

test('internal result nodes retain success and review signals', () => {
  assert.equal(run('Success Response', { post_id: 'fixture', privacy_level: 'SELF_ONLY' }).success, true);
  assert.equal(run('Error Response', { error: 'uncertain', needs_review: true }).needs_review, true);
  assert.equal(run('Error: Missing Fields', {}).success, false);
});
test('publisher and refresher do not retain decrypted tokens in execution history', () => {
  for (const wf of [workflow, JSON.parse(read('n8n-blueprints/T1-tiktok-token-refresh.json'))]) {
    assert.equal(wf.active, false);
    assert.deepEqual(wf.pinData ?? {}, {});
    assert.equal(wf.settings.saveDataErrorExecution, 'none');
    assert.equal(wf.settings.saveDataSuccessExecution, 'none');
    assert.equal(wf.settings.saveManualExecutions, false);
    assert.equal(wf.settings.saveExecutionProgress, false);
  }
});
