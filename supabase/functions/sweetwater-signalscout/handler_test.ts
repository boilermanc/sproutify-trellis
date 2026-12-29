import { strict as assert } from 'node:assert';
import { createHandler } from './handler.ts';
import { parseInput, searchPlaces } from './search.ts';
const input = { locations: ['Atlanta, GA'], categories: ['Plumbers'], requireWebsite: false, minRating: 0, excludeLargeCompanies: true };
const request = (body: unknown, token = 'test-token', origin = 'https://sweetwater.technology') => new Request('https://test.invalid', { method: 'POST', headers: { Authorization: `Bearer ${token}`, Origin: origin }, body: JSON.stringify(body) });
Deno.test('unauthorized callers cannot reach provider or quota reservation', async () => {
  let touched = false;
  const handler = createHandler({ authorize: async () => ({ allowed: false, reserve: async () => { touched = true; return true; } }), placesKey: () => 'test-key', fetcher: async () => { touched = true; return new Response('{}'); } });
  assert.equal((await handler(request({ action: 'search', ...input }))).status, 403);
  assert.equal(touched, false);
});
Deno.test('missing key is explicit and consumes no quota', async () => {
  let reserved = false;
  const handler = createHandler({ authorize: async () => ({ allowed: true, reserve: async () => { reserved = true; return true; } }), placesKey: () => undefined });
  assert.deepEqual(await (await handler(request({ action: 'status' }))).json(), { ready: false });
  assert.equal((await handler(request({ action: 'search', ...input }))).status, 503);
  assert.equal(reserved, false);
});
Deno.test('valid user still needs quota; invalid origin and body are rejected', async () => {
  const handler = createHandler({ authorize: async () => ({ allowed: true, reserve: async () => false }), placesKey: () => 'test-key' });
  assert.equal((await handler(request({ action: 'search', ...input }))).status, 429);
  assert.equal((await handler(request({ action: 'status' }, 'test-token', 'https://evil.invalid'))).status, 403);
  assert.equal((await handler(request({ action: 'search', ...input, categories: [] }))).status, 400);
  assert.equal((await handler(request({ action: 'status', padding: 'x'.repeat(9000) }))).status, 413);
});
Deno.test('search input bounds reject cost amplification and malformed filters', () => {
  assert.throws(() => parseInput({ ...input, locations: ['one','two','three'], categories: ['one','two','three'] }));
  assert.throws(() => parseInput({ ...input, minRating: NaN }));
  assert.throws(() => parseInput({ ...input, requireWebsite: 'false' }));
  assert.deepEqual(parseInput({ ...input, locations: [' Atlanta, GA ', 'Atlanta, GA'] }).locations, ['Atlanta, GA']);
});
Deno.test('Google search uses a fixed endpoint, deduplicates, filters brands, preserves attribution and does not claim website scans', async () => {
  const calls: string[] = [];
  const result = await searchPlaces({ ...input, categories: ['Plumbers','Roofers'] }, 'test-key', async (url, init) => {
    calls.push(String(url));
    assert.equal(new Headers(init?.headers).get('X-Goog-Api-Key'), 'test-key');
    assert.equal(JSON.parse(String(init?.body)).pageSize, 10);
    return new Response(JSON.stringify({ places: [
      { id: 'local', displayName: { text: 'Example Local Plumbing' }, websiteUri: 'https://example.com', attributions: [{ displayName: 'Source', uri: 'https://example.com' }] },
      { id: 'chain', displayName: { text: 'Walmart' } },
    ] }));
  });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => url === 'https://places.googleapis.com/v1/places:searchText'));
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].assessment.scanned, false);
  assert.equal(result.candidates[0].attributions[0].displayName, 'Source');
  assert.doesNotMatch(JSON.stringify(result), /test-key/);
});
Deno.test('partial provider failures are visible and complete failures do not pretend there are no matches', async () => {
  let n = 0;
  const result = await searchPlaces({ ...input, categories: ['Plumbers','Roofers'] }, 'key', async () => ++n === 1 ? new Response('{}') : new Response('failure', { status: 500 }));
  assert.equal(result.warnings.length, 1);
  await assert.rejects(searchPlaces(input, 'key', async () => new Response('private provider message', { status: 403 })), /could not complete/);
});
