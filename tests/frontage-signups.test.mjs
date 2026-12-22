import assert from 'node:assert/strict';
import test from 'node:test';
import { countFrontageSignups } from '../supabase/functions/business-overview-counts/frontage-signups.mjs';

const start = '2026-12-16T05:00:00.000Z';
const end = '2026-12-22T16:00:00.000Z';
const credential = 'x'.repeat(64);

test('FrontageIQ requests only the selected window from a fixed count endpoint', async () => {
  const count = await countFrontageSignups(start, end, credential, async (url, options) => {
    assert.equal(url, 'https://nnkuaghxbzurlxctqdep.supabase.co/functions/v1/trellis-signups');
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer ' + credential);
    assert.deepEqual(JSON.parse(options.body), {p_start_at: start, p_end_at: end});
    return Response.json({value: 0});
  });
  assert.equal(count, 0);
});

test('missing reporting permission or an invalid count never looks like zero', async () => {
  assert.equal(await countFrontageSignups(start, end, undefined, assert.fail), null);
  for (const [value,status] of [[0,403],[-1,200],[2.5,200],['0',200],[null,200]]) {
    const request = async () => Response.json({value}, {status});
    assert.equal(await countFrontageSignups(start, end, credential, request), null);
  }
});
