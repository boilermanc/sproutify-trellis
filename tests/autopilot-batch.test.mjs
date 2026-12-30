import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import { approveSelection, checkedBatch } from '../services/autopilot/batch.ts';
import { BRAND_SITES } from '../services/autopilot/discoverySources.ts';

const day = '2027-01-09';
const pack = sourcePack();
const ids = {
  atlurbanfarms: ['613693648665942', '17841409884536455'],
  rekkrd: ['1058684254005354', '17841437293597946'],
  rejoice: ['887035347819963', '17841478187689724'],
  frontageiq: ['1616428924879090'], '247-morning-brief': ['1518246971375845'],
  'sweetwater-technology': ['1451431684722407'], pera: ['1508039525731255'],
};

function fixture() {
  const review = { day, today: day, paused: false, history: [], items: [], notices: [] };
  const batch = { day, enabled: true, active: false, rows: [] };
  for (const [brand, accounts] of Object.entries(ids)) {
    for (const [index, accountId] of accounts.entries()) {
      const channel = index === 0 ? 'facebook' : 'instagram';
      for (const fresh of [false, true]) {
        const row = pack.find(topic => topic.brand === brand && topic.position === (fresh ? 2 : 1));
        const topicId = fresh ? 'topic_' + brand + '_fresh_9100aabbccddeeff' : row.topicId;
        const caption = index ? row.instagram : row.question + '\n\n' + row.answer;
        const id = '00000000-0000-4000-8000-' + String(review.items.length + 1).padStart(12, '0');
        review.items.push({ id, revision: 3, status: 'pending', brand, channel, topicId, question: row.question,
          caption, card: { ...row.card, id: topicId + '_' + channel, caption },
          source: fresh ? { ...row.source, url: BRAND_SITES[brand], observedAt: day + 'T10:30:00Z' } : row.source });
        if (fresh) batch.rows.push({ id, accountId, account: row.card.logoText, state: 'ready',
          reason: null, pin: 'a'.repeat(64), scheduledFor: null, postId: null });
      }
    }
  }
  return { review, batch };
}

function harness() {
  const { review, batch } = fixture();
  const controller = new AbortController();
  const calls = [];
  const selection = batch.rows.slice(0, 2).map(({ id }) => ({
    id, canvas: { width: 1080, height: 1350, toBlob(done, type) {
      calls.push(['encode', id, type]);
      done(new Blob([id], { type }));
    } },
  }));
  const client = {
    async snapshot(date) { calls.push(['snapshot', date]); return batch; },
    async upload(slug, file) {
      calls.push(['upload', slug, file.type, await file.text()]);
      const hash = createHash('sha256').update(await file.text()).digest('hex');
      return 'https://horvjqqifgrzxesuxtfm.supabase.co/storage/v1/object/public/avatars/social/' +
        slug + '-1800000000000-' + hash + (file.type === 'image/png' ? '.png' : '.jpg');
    },
    async approve(payload) {
      calls.push(['approve', payload]);
      const saved = structuredClone(batch);
      saved.active = true;
      for (const row of saved.rows) if (payload.items.some(entry => entry.id === row.id)) {
        row.state = 'queued';
        row.pin = null;
        row.scheduledFor = day + 'T14:03:00Z';
      }
      return saved;
    },
  };
  return { review, batch, client, controller, calls, selection,
    submit: (confirmed = true) => approveSelection(client, review, batch, selection, confirmed, controller.signal) };
}

test('batch uses one discovery draft per account and retains earlier library jobs without offering a repeat', () => {
  const { review, batch } = fixture();
  const checked = checkedBatch(review, batch);
  assert.equal(checked.entries.length, 10);
  assert.ok(checked.entries.every(entry => entry.item.source.url));
  const library = review.items[0];
  const current = batch.rows[0];
  current.id = library.id;
  assert.throws(() => checkedBatch(review, batch));
  current.state = 'sent';
  current.postId = current.accountId + '_145';
  current.pin = null;
  assert.equal(checkedBatch(review, batch).entries[0].item.id, library.id);
  current.postId = '67890_145';
  assert.throws(() => checkedBatch(review, batch));
  current.state = 'ready';
  current.pin = 'f'.repeat(64);
  current.postId = null;
  review.items.splice(1, 1);
  assert.equal(checkedBatch(review, batch).entries[0].item.id, library.id);
});

test('unauthorized or incomplete selections never trigger upload or approval', async () => {
  for (const change of [
    h => { h.review.paused = true; }, h => { h.review.today = '2027-01-10'; },
    h => { h.batch.rows[0].pin = null; }, h => { h.batch.rows[1].accountId = ids.rejoice[1]; },
    h => { h.batch.enabled = false; }, h => { delete h.batch.enabled; },
    h => { h.batch.rows.at(-1).accountId = ids.frontageiq[0]; },
    h => { h.batch.rows[0].account = null; }, h => { h.batch.rows.pop(); },
    h => { h.review.items[1].status = 'held'; }, h => { h.selection.pop(); h.selection.pop(); },
    h => { h.selection.push(h.selection[0]); }, h => { h.batch.rows[0].unknown = true; },
    h => { h.controller.abort(); },
    ...['blocked', 'sending', 'queued', 'sent', 'cancelled', 'uncertain', 'expired'].map(
      state => h => { h.batch.rows[0].state = state; }),
  ]) {
    const h = harness();
    change(h);
    await assert.rejects(h.submit());
    assert.deepEqual(h.calls, []);
  }
  const h = harness();
  await assert.rejects(h.submit(false));
  assert.deepEqual(h.calls, []);
});

test('a changed account or Stop before approval invalidates the entire selection before any public upload', async () => {
  for (const edit of [{ pin: 'f'.repeat(64) }, { account: 'Another Page' }, { state: 'blocked' }]) {
    const h = harness();
    const before = h.client.snapshot;
    h.client.snapshot = async date => {
      const result = structuredClone(await before(date));
      Object.assign(result.rows[1], edit);
      return result;
    };
    await assert.rejects(h.submit());
    assert.deepEqual(h.calls, [['snapshot', day]]);
  }
});

test('explicit approval uses exactly selected canvases, PNG for Facebook and JPEG for Instagram, pins and revisions', async () => {
  const h = harness();
  h.review.items[1].status = 'reviewed';
  const result = await h.submit();
  assert.deepEqual(h.calls.map(call => call[0]), ['snapshot', 'encode', 'upload', 'encode', 'upload', 'approve']);
  assert.deepEqual(h.calls[2], ['upload', 'atlurbanfarms', 'image/png', h.selection[0].id]);
  assert.deepEqual(h.calls[4], ['upload', 'atlurbanfarms', 'image/jpeg', h.selection[1].id]);
  const payload = h.calls.at(-1)[1];
  assert.deepEqual(payload, { day, confirmed: true, items: h.selection.map(({ id }, i) =>
    ({ id, pin: h.batch.rows[i].pin, revision: 3, imageUrl: payload.items[i].imageUrl })) });
  assert.equal(result.rows.filter(row => row.state === 'queued').length, 2);
});

test('invalid images, interrupted uploads and ambiguous server acknowledgements never cause a retry', async () => {
  for (const change of [
    h => { h.selection[0].canvas.width = 1200; }, h => { h.selection[0].canvas.toBlob = done => done(null); },
    h => { h.client.upload = async () => 'https://example.invalid/bad.png'; },
    h => { const send = h.client.upload; h.client.upload = async (_, file) => send('rejoice', file); },
    h => { const send = h.client.upload; h.client.upload = async (...args) => { h.controller.abort(); return send(...args); }; },
  ]) {
    const h = harness();
    change(h);
    await assert.rejects(h.submit());
    assert.ok(!h.calls.some(call => call[0] === 'approve'));
  }
  const h = harness();
  h.client.approve = async () => { h.calls.push(['approve']); return h.batch; };
  await assert.rejects(h.submit());
  assert.equal(h.calls.filter(call => call[0] === 'approve').length, 1);
});

test('account review starts collapsed with a separate Stop, then shows evidence, held reasons and unchecked opt-ins', async t => {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' },
    plugins: [{ name: 'offline-only', enforce: 'pre', load(id) {
      if (id.endsWith('/lib/supabase.ts')) throw new Error('Unexpected Hub initialization');
    } }],
  });
  t.after(() => server.close());
  const { default: Panel, BatchSheet } = await server.ssrLoadModule('/components/AutopilotBatch.tsx');
  const h = harness();
  const closed = renderToStaticMarkup(createElement(Panel, { snapshot: h.review, client: h.client, busy: false }));
  assert.match(closed, /aria-expanded="false"/);
  assert.match(closed, /Stop all unsent posts/);
  assert.match(closed, /Refresh publishing/);
  assert.doesNotMatch(closed, /<canvas|type="checkbox"/);
  assert.deepEqual(h.calls, []);
  Object.assign(h.batch.rows[0], { state: 'blocked', reason: 'No publishing scope', pin: null });
  Object.assign(h.batch.rows[1], { state: 'uncertain', reason: 'Check this account', pin: null });
  Object.assign(h.batch.rows[2], { state: 'sent', pin: null, postId: ids.rekkrd[0] + '_123' });
  const batch = checkedBatch(h.review, h.batch);
  const html = renderToStaticMarkup(createElement(BatchSheet, { batch, disabled: false, onApprove: () => assert.fail() }));
  assert.equal(html.match(/type="checkbox"/g)?.length, 7);
  assert.equal(html.match(/<canvas/g)?.length, 10);
  assert.equal(html.match(/Draft preview/g)?.length, 2);
  assert.match(html, /asks Meta to verify access at delivery/);
  assert.doesNotMatch(html, /checked=""|Upload and queue/);
  assert.match(html, /No publishing scope/);
  assert.match(html, /Unconfirmed/);
  assert.ok(html.includes(ids.rekkrd[0] + '_123'));
  for (const { item, row } of batch.entries) {
    assert.ok(html.includes(item.source.path) && html.includes(row.accountId));
    if (row.pin) assert.ok(!html.includes(row.pin));
  }
});
