import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import { BRAND_SITES } from '../services/autopilot/discoverySources.ts';
import { reviewOrigin, snapshotSchema } from '../services/autopilot/review.ts';

// Preserve the first library set. Use different synthetic discovery records
// for the same channels. No URL is retrieved when creating or rendering these.
const day = '2027-01-09';
const observedAt = day + 'T10:31:00.000Z';
const items = [];
for (const row of sourcePack().filter(topic => topic.position <= 2).sort((a, b) => a.position - b.position)) {
  const { brand, question, answer, instagram, card } = row;
  const fresh = row.position === 2;
  const topicId = fresh ? 'topic_' + brand + '_fresh_fixture' : row.topicId;
  const source = fresh ? { ...row.source, url: BRAND_SITES[brand], observedAt } : row.source;
  for (const [channel, caption] of [['facebook', question + '\n\n' + answer], ['instagram', instagram]]) {
    if (!caption) continue;
    items.push({
      id: '00000000-0000-4000-8000-' + String(items.length + 1).padStart(12, '0'),
      revision: 0, status: 'pending', brand, channel, topicId, question, caption, source,
      card: { ...card, caption, id: topicId + '_' + channel },
    });
  }
}
const snapshot = drafts => ({ day, today: day, items: drafts, paused: false, history: [], notices: [] });
const library = items.filter(item => !item.source.url);
const fresh = items.filter(item => item.source.url);

test('preserved library drafts and discoveries coexist, with only one item per brand, channel and origin', () => {
  assert.equal(items.length, 20);
  assert.deepEqual(snapshotSchema.parse(snapshot(items)).items, items);
  for (const origin of [fresh, library]) {
    assert.equal(origin.length, 10);
    assert.ok(snapshotSchema.safeParse(snapshot(origin)).success);
    const previous = origin[0];
    const topicId = previous.topicId + '_another';
    const duplicate = { ...previous, topicId, id: '00000000-0000-4000-8000-000000001234',
      card: { ...previous.card, id: topicId + '_' + previous.channel } };
    assert.equal(snapshotSchema.safeParse(snapshot([previous, duplicate])).success, false);
  }
  const sameId = { ...fresh[0], id: library[0].id };
  assert.equal(snapshotSchema.safeParse(snapshot([library[0], sameId])).success, false);
});

test('fresh evidence requires matching brand, versioned reference, allowed HTTPS source and UTC observation', () => {
  const pera = fresh.find(row => row.brand === 'pera');
  const original = library.find(row => row.brand === 'pera');
  const other = fresh.find(row => row.brand === 'rekkrd');
  const check = (row, source) => snapshotSchema.safeParse(snapshot([{ ...row, source }])).success;
  assert.ok(check(pera, { ...pera.source, url: 'https://blogs.loc.gov/folklife/2027/01/example/' }));
  assert.equal(check(pera, original.source), false);
  assert.equal(check(original, pera.source), false);
  for (const bad of [
    { url: undefined }, { observedAt: undefined }, { observedAt: '2027-02-30T10:31:00Z' },
    { observedAt: day + 'T10:31:00' }, { observedAt: day + 'T05:31:00-05:00' },
    { path: other.source.path }, { evidence: ' ' }, { path: 'lantern@index.html' },
    { url: other.source.url }, { url: 'https://hellopera.com.example.invalid/' },
    { url: 'https://hellopera.com@foreign.invalid/' }, { url: 'http://hellopera.com/' },
    { url: 'javascript:alert(1)' }, { url: '/local' }, { url: 'https://hellopera.com/?redirect=bad' },
  ]) assert.equal(check(pera, { ...pera.source, ...bad }), false, JSON.stringify(bad));
});

test('the review screen orders fresh ideas first and filters by channel counts, brand, origin and decision', async t => {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' },
    plugins: [{ name: 'offline-only', enforce: 'pre', load(id) {
      if (id.endsWith('/lib/supabase.ts')) throw new Error('Unexpected Hub initialization');
    } }],
  });
  t.after(() => server.close());
  const { reviewSelection } = await server.ssrLoadModule('/pages/AutopilotReview.tsx');
  const { default: Card } = await server.ssrLoadModule('/components/AutopilotReviewCard.tsx');
  const drafts = snapshotSchema.parse(snapshot(items)).items;
  drafts.find(row => row.brand === 'rekkrd' && row.channel === 'instagram' && row.source.url).status = 'held';
  const all = reviewSelection(drafts, '', 'all', 'all');
  assert.deepEqual(all.originCounts, { all: 20, fresh: 10, library: 10 });
  assert.deepEqual(all.statusCounts, { all: 20, pending: 19, reviewed: 0, held: 1 });
  assert.equal(all.groups.length, 14);
  assert.ok(all.groups.every((group, index) => group.every(item =>
    reviewOrigin(item) === (index < 7 ? 'fresh' : 'library') && item.topicId === group[0].topicId)));
  const held = reviewSelection(drafts, 'rekkrd', 'fresh', 'held');
  assert.deepEqual(held.originCounts, { all: 4, library: 2, fresh: 2 });
  assert.deepEqual(held.statusCounts, { all: 2, pending: 1, reviewed: 0, held: 1 });
  assert.deepEqual(held.groups.flat().map(row => row.channel), ['instagram']);
  assert.equal(reviewSelection(drafts, 'rekkrd', 'library', 'held').groups.length, 0);
  const render = group => renderToStaticMarkup(createElement(Card, {
    items: group, day, busy: false, onDecide: () => assert.fail('Unexpected decision'),
  }));
  const record = structuredClone(held.groups[0]);
  record[0].question = 'Where do you keep your record collection?';
  const illustrated = render(record);
  assert.match(illustrated, />AI illustration</);
  assert.match(illustrated, /Trellis original illustration/);
  assert.match(illustrated, /Preparing graphic/);
  assert.match(illustrated, /<button[^>]+disabled=""[^>]*><svg[^>]+lucide-check/);
  assert.match(illustrated, /Release hold/);
  const photo = render([{ ...fresh.find(draft => draft.brand === 'atlurbanfarms'), question: 'Which seedling needs light?' }]);
  assert.match(photo, />Brand photo</);
  assert.match(photo, /ATL Urban Farms gallery/);
  assert.doesNotMatch(photo, /AI illustration/);
  const brandOnly = render(held.groups[0]);
  assert.match(brandOnly, /Brand evidence only/);
  assert.match(brandOnly, /Brand website/);
  assert.ok(brandOnly.includes('href="' + BRAND_SITES.rekkrd + '"'));
  assert.doesNotMatch(brandOnly, /Checked|Fresh draft|<time/);
  const alternative = structuredClone(held.groups[0]);
  alternative[0].source.evidence += ' Editorial fallback from brand evidence. The AI draft was unavailable or did not pass review checks.';
  const fallback = render(alternative);
  assert.match(fallback, />Editorial fallback</);
  assert.match(fallback, /Brand website/);
  assert.doesNotMatch(fallback, /Checked|Fresh draft|Brand evidence only|<time/);
  const observed = structuredClone(held.groups[0]);
  observed[0].source.url = 'https://craftrecordings.com/blogs/news/example';
  const html = render(observed);
  assert.match(html, /Fresh draft/);
  assert.match(html, /Checked <time/);
  assert.ok(html.includes('href="' + observed[0].source.url + '"'));
  assert.doesNotMatch(html, /Brand website|Brand evidence only|Editorial fallback/);
  assert.match(html, /target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"/i);
  assert.ok(html.includes(observedAt));
  assert.match(html, /5:31\s*AM\s*EST/);
  assert.match(html, /Release hold/);
  const original = render(all.groups.at(-1));
  assert.match(original, /Library/);
  assert.doesNotMatch(original, /href="https?:|Checked|Fresh draft/);
});
