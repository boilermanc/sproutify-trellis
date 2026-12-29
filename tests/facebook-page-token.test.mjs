import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const workflow = JSON.parse(readFileSync(
  new URL('../n8n-blueprints/B4-facebook-publisher-v1.json', import.meta.url), 'utf8',
));
const code = workflow.nodes.find(node => node.name === 'Choose Page Token').parameters.jsCode;

function choose(response, stored = 'fixture-stored') {
  const logs = [];
  const [result] = vm.runInNewContext(`(function () { ${code} })()`, {
    $input: { first: () => ({ json: response }) },
    $: name => {
      assert.equal(name, 'Extract & Normalize Request');
      return { first: () => ({ json: { stored_token: stored, page_id: 'sample-page' } }) };
    },
    console: { log: (...args) => logs.push(args) },
  }, { timeout: 1000 });
  assert.doesNotMatch(JSON.stringify(logs), /fixture-/);
  assert.equal(result.json.page_id, 'sample-page');
  return result.json;
}

test('n8n full text responses reach the Page token selector in the inactive export', () => {
  assert.equal(workflow.active, false);
  const resolver = workflow.nodes.find(node => node.name === 'Resolve Page Token');
  assert.equal(resolver.parameters.options.response.response.fullResponse, true);
  assert.equal(resolver.parameters.options.response.response.responseFormat, 'text');
  assert.equal(workflow.connections[resolver.name].main[0][0].node, 'Choose Page Token');
});

for (const field of ['data', 'body']) {
  test(`uses the exchanged Page token from text or parsed ${field}`, () => {
    const payload = { access_token: ' fixture-exchanged ', id: 'sample-page' };
    for (const value of [JSON.stringify(payload), payload]) {
      const result = choose({ statusCode: 200, [field]: value });
      assert.equal(result.access_token, 'fixture-exchanged');
      assert.equal(result.token_source, 'exchanged');
    }
  });
}

test('prefers body when both fields are present and handles a null body', () => {
  const body = { access_token: 'fixture-body' };
  const data = { access_token: 'fixture-data' };
  assert.equal(choose({ body, data }).access_token, 'fixture-body');
  assert.equal(choose({ body: null, data }).access_token, 'fixture-data');
});

test('keeps the stored Page token when the exchange yields no usable token', () => {
  for (const data of ['not JSON', '{"error":{"code":200}}', {}, { access_token: ' ' }, { access_token: 42 }]) {
    const result = choose({ statusCode: 400, data });
    assert.equal(result.access_token, 'fixture-stored');
    assert.equal(result.token_source, 'stored');
  }
});

test('stops if neither an exchanged nor a stored token is available', () => {
  assert.throws(() => choose({ data: '{}' }, ''), /Could not resolve a Facebook Page access token/);
});
