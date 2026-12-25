import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { autopilotPreview } from '../scripts/autopilot/local.ts';
import { localStore } from '../scripts/autopilot/store.ts';
import { accounts } from '../services/autopilot/accounts.ts';

// Exercise the same Vite middleware without binding a port or touching the
// operator's local queue. React SSR verifies markup, not browser rendering.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'trellis-preview-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let handle;
  autopilotPreview(localStore(join(root, 'queue.local'))).configureServer({
    config: { mode: 'development' }, middlewares: { use(fn) { handle = fn; } },
    transformIndexHtml: async (_, html) => html,
  });
  return async (url, payload, origin = 'http://127.0.0.1:4398') => {
    const req = Object.assign(Readable.from(payload ? [JSON.stringify(payload)] : []), {
      url, method: payload ? 'POST' : 'GET', headers: { host: '127.0.0.1:4398', origin, 'content-type': 'application/json' },
      socket: { remoteAddress: '127.0.0.1' },
    });
    const res = {
      status: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
      writeHead(code) { this.status = code; return this; },
      end(body) { this.data = body.startsWith('<') ? body : JSON.parse(body); },
    };
    await handle(req, res, () => { res.status = 404; });
    return res;
  };
}

test('preview is isolated, rejects cross-origin decisions and verifies a scoped synthetic Meta login', async t => {
  const call = fixture(t);
  const page = await call('/?view=autopilot');
  assert.match(page.data, /scripts\/autopilot\/preview.tsx/);
  assert.doesNotMatch(page.data, /https?:|index.tsx/);
  assert.match(page.headers['Content-Security-Policy'], /connect-src 'self'/);
  assert.equal((await call('/')).status, 404);
  const setup = '/__autopilot/meta';
  const before = (await call('/__autopilot')).data;
  const begin = { type: 'begin', brand: 'frontageiq', channel: 'instagram', app: 'Fixture app A' };
  assert.equal((await call(setup, begin, 'https://example.invalid')).status, 403);
  assert.equal((await call(setup, { ...begin, app: 'Fixture app B' })).status, 400);
  const { pending } = (await call(setup, begin)).data;
  const consent = { type: 'consent', state: pending.state, pageId: pending.pageId, accountId: pending.igId, approved: true };
  assert.equal((await call(setup, consent)).data.grants.length, 1);
  assert.equal((await call(setup, consent)).status, 400);
  assert.deepEqual((await call('/__autopilot')).data, before);
});

test('actual plan renders scoped controls, paired cards, evidence, holds, uncertain receipts, and daily totals', async t => {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' },
  });
  t.after(() => server.close());
  const { default: Plan } = await server.ssrLoadModule('/components/AutopilotPlan.tsx');
  const day = '2026-12-25';
  const call = fixture(t);
  const path = '/__autopilot';
  let snapshot = (await call(path)).data;
  const html = () => renderToStaticMarkup(createElement(Plan, { state: snapshot.state, day }));
  async function act(action) {
    const res = await call(path, { revision: snapshot.revision, action });
    assert.equal(res.status, 200);
    snapshot = res.data;
  }
  const config = {
    type: 'configure', enabled: true, routes: Object.fromEntries(accounts.map(row => [row.id, true])),
    limit: 1, budgetCents: 15,
  };
  assert.equal((html().match(/type="checkbox"/g) || []).length, 6);
  assert.doesNotMatch(html(), /checked=""/);
  await act(config);
  assert.equal((await call(path, { revision: 0, action: config })).status, 409);
  await act({ type: 'prepare', day });
  const ready = html();
  assert.equal((ready.match(/<canvas width="1080" height="1350"/g) || []).length, 3);
  assert.equal((ready.match(/Source evidence/g) || []).length, 3);
  assert.match(ready, /Simulate all ready \(6\)/);
  for (const row of accounts) assert.ok(ready.includes(row.id));
  const id = snapshot.state.jobs[0].id;
  await act({ type: 'hold', id });
  assert.match(html(), /Held by reviewer/);
  await act({ type: 'approve', id });
  await act({ type: 'dispatch', day, outcome: 'ambiguous' });
  assert.match(html(), /Reconcile receipt/);
  await act({ type: 'reconcile', id });
  assert.equal((html().match(/>Simulated receipt</g) || []).length, 6);
  await act({ ...config, limit: 3 });
  await act({ type: 'prepare', day });
  assert.equal((html().match(/<article/g) || []).length, 9);
  await act({ ...config, limit: 3, enabled: false });
  assert.match(html(), /disabled="">[^<]*<svg[^>]*[\s\S]*?Prepare day/);
  assert.match(html(), /Provider metrics are unavailable/);
});
