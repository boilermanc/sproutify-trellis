import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { sourcePack, validateTopics } from '../scripts/autopilot/seed.ts';
import { REVIEW_BRANDS, snapshotSchema } from '../services/autopilot/review.ts';

const pack = sourcePack();
const paired = ['atlurbanfarms', 'rekkrd', 'rejoice'];
const brands = [...paired, 'frontageiq', '247-morning-brief', 'sweetwater-technology', 'pera'];
const topic = (brand, position = 1) => structuredClone(pack.find(row => row.brand === brand && row.position === position));

// Match the persisted daily view, including the channel suffix and the exact
// Facebook paragraph break. The database suite exercises the SQL independently.
function dailyPlan(position = 1) {
  const day = '2027-01-' + String(position).padStart(2, '0');
  const items = [];
  for (const { brand, topicId, question, answer, instagram, card, source } of pack.filter(row => row.position === position)) {
    for (const [channel, caption] of [['facebook', question + '\n\n' + answer], ['instagram', instagram]]) {
      if (caption == null) continue;
      items.push({
        id: '00000000-0000-4000-8000-' + String(items.length + 1).padStart(12, '0'),
        revision: 0, status: 'pending', brand, channel, topicId, question, caption, source,
        card: { ...card, id: topicId + '_' + channel, caption },
      });
    }
  }
  return JSON.parse(JSON.stringify({ day, today: day, paused: false, items, notices: [],
    history: [{ day, total: items.length, reviewed: 0, held: 0 }] }));
}

test('21 daily source sets round-trip through the review schema with seven Facebook and three Instagram drafts', () => {
  assert.deepEqual(Object.keys(REVIEW_BRANDS).sort(), [...brands].sort());
  assert.equal(pack.length, 21 * brands.length);
  assert.equal(new Set(pack.map(row => row.topicId)).size, pack.length);
  const captions = new Set();
  for (let position = 1; position <= 21; position++) {
    const plan = dailyPlan(position);
    const parsed = snapshotSchema.parse(plan);
    assert.deepEqual(parsed, plan);
    const routes = channel => parsed.items.filter(item => item.channel === channel).map(item => item.brand).sort();
    assert.deepEqual(routes('facebook'), [...brands].sort());
    assert.deepEqual(routes('instagram'), [...paired].sort());
    for (const item of parsed.items) {
      assert.equal(item.card.logoText, REVIEW_BRANDS[item.brand]);
      assert.equal(item.card.caption, item.caption);
      assert.match(item.source.path, /@[a-f0-9]{7,40}\/\S+:\d+/);
      captions.add(item.brand + '/' + item.caption.toLowerCase().replace(/\s+/g, ' '));
    }
  }
  assert.equal(captions.size, 210);
});

test('catalog rejects foreign evidence, missing support, wrong channel formats and risky copy', () => {
  const atl = topic('atlurbanfarms');
  const pera = topic('pera');
  for (const [label, row] of [
    ['foreign source', { ...pera, source: atl.source, card: { ...pera.card, eyebrow: atl.source.title } }],
    ['blank evidence', { ...pera, source: { ...pera.source, evidence: ' ' } }],
    ['unversioned source', { ...pera, source: { ...pera.source, path: 'lantern@index.html' } }],
    ['external card', { ...pera, card: { ...pera.card, backgroundUrl: 'https://example.invalid/photo' } }],
    ['spoofed source', { ...pera, source: { ...pera.source, path: 'lantern@' + atl.source.path } }],
    ['wrong logo', { ...pera, card: { ...pera.card, logoText: 'Pera Home' } }],
    ['missing Instagram', { ...atl, instagram: undefined }],
    ['foreign Instagram', { ...pera, instagram: atl.instagram }],
    ['unadapted caption', { ...atl, instagram: atl.answer }],
    ['oversized caption', { ...atl, instagram: 'a'.repeat(2201) }],
    ['news', { ...pera, answer: 'Breaking news! ' + pera.answer }],
    ['regulatory', { ...atl, instagram: 'USDA approved. ' + atl.instagram }],
    ['testimonial', { ...pera, card: { ...pera.card, statement: 'Customer testimonial' } }],
    ['guarantee', { ...pera, answer: pera.answer + ' Guaranteed results.' }],
    ['link', { ...atl, instagram: 'https://example.invalid/third-party' }],
  ]) assert.throws(() => validateTopics([row]), /editorial evidence or format/i, label);
});

test('catalog refuses duplicate identities, near-identical text and repeated artwork within a brand', () => {
  const first = topic('rekkrd');
  const second = topic('rekkrd', 2);
  for (const patch of [
    { topicId: first.topicId }, { question: first.question.toUpperCase() },
    { answer: first.answer + ' Today.' }, { instagram: first.instagram.toUpperCase() },
    { card: { ...second.card, statement: first.card.statement } },
  ]) assert.throws(() => validateTopics([first, { ...second, ...patch }]), /duplicate topic/i);
});

test('a single invalid item fails the whole review snapshot before rendering', () => {
  const base = dailyPlan();
  const pera = base.items.find(item => item.brand === 'pera');
  const instagram = base.items.find(item => item.channel === 'instagram');
  const remaining = base.items.filter(item => item !== pera);
  for (const [label, patch] of [
    ['foreign identity', { brand: 'pera-home' }],
    ['foreign source file', { source: { ...pera.source, path: instagram.source.path } }],
    ['foreign logo', { card: { ...pera.card, logoText: 'Frontage IQ' } }],
    ['foreign caption', { card: { ...pera.card, caption: instagram.caption } }],
    ['foreign graphic', { card: { ...pera.card, id: instagram.card.id } }],
    ['misrouted Instagram', { channel: 'instagram', card: { ...pera.card, id: pera.topicId + '_instagram' } }],
    ['remote image', { card: { ...pera.card, backgroundUrl: 'https://example.invalid/photo' } }],
    ['remote font', { card: { ...pera.card, fonts: { ...pera.card.fonts, display: 'url(https://example.invalid)' } } }],
    ['missing evidence', { source: { ...pera.source, evidence: ' ' } }],
    ['duplicate ID', { id: instagram.id }],
    ['duplicate route', { ...instagram, id: pera.id }],
    ['unknown status', { status: 'published' }],
    ['delivery directive', { scheduledAt: '2027-01-01T11:00:00Z' }],
  ]) {
    const plan = { ...base, items: [...remaining, { ...pera, ...patch }] };
    assert.equal(snapshotSchema.safeParse(plan).success, false, label);
  }
});

test('review UI shares only matching artwork, preserves channel decisions and has no delivery action', async t => {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' },
    plugins: [{ name: 'offline-only', enforce: 'pre', load(id) {
      if (id.endsWith('/lib/supabase.ts')) throw new Error('Unexpected Hub initialization');
    } }],
  });
  t.after(() => server.close());
  const { default: Page } = await server.ssrLoadModule('/pages/AutopilotReview.tsx');
  const { default: Card, groupReviewItems } = await server.ssrLoadModule('/components/AutopilotReviewCard.tsx');
  const shell = renderToStaticMarkup(createElement(Page, { client: () => assert.fail('Unexpected request') }));
  assert.match(shell, /Publishing off/);
  const { items } = dailyPlan();
  items.find(item => item.channel === 'instagram').status = 'held';
  items.find(item => item.channel === 'facebook').status = 'reviewed';
  const groups = groupReviewItems(items);
  assert.equal(groups.length, 7);
  const html = groups.map(group => renderToStaticMarkup(createElement(Card, {
    items: group, busy: false, onDecide: () => assert.fail('Unexpected decision'),
  }))).join('');
  assert.equal(html.match(/<canvas width="1080" height="1350"/g)?.length, 7);
  assert.equal(html.match(/Copy [^"]+ caption"/g)?.length, 10);
  assert.match(html, /Release hold/);
  assert.match(html, /Reopen/);
  for (const item of items) assert.ok(html.includes(item.source.path));
  assert.doesNotMatch(shell + html, />\s*(?:Publish|Schedule|Dispatch|Send)\b/i);
  const pair = groups.find(group => group.length === 2);
  for (const change of [item => { item.card.statement += ' Changed'; }, item => { item.source.path += ':1'; }]) {
    const changed = structuredClone(pair);
    change(changed[1]);
    assert.equal(groupReviewItems(changed).length, 2);
  }
});
