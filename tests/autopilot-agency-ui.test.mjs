import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { agencyPreview } from '../scripts/autopilot/agency-preview.ts';
import { checkedAgency } from '../services/autopilot/agency.ts';
import { walkthroughFor, walkthroughPreview } from '../services/autopilot/frontage.ts';
import { REVIEW_BRANDS } from '../services/autopilot/review.ts';

let server, ui, Card;
before(async () => {
  server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }, esbuild: { jsx: 'automatic' },
    plugins: [{ name: 'offline-only', enforce: 'pre', load(id) {
      if (id.endsWith('/lib/supabase.ts')) throw Error('Unexpected Hub initialization');
    } }],
  });
  ui = await server.ssrLoadModule('/components/AutopilotAgency.tsx');
  Card = (await server.ssrLoadModule('/components/AutopilotReviewCard.tsx')).default;
});
after(() => server?.close());

function parcelPreview(today, monday) {
  const { day, item } = walkthroughPreview(today);
  assert.equal(day, monday);
  const { parcel, scenario } = walkthroughFor(item, day);
  const html = renderToStaticMarkup(createElement(Card, { items: [item], day, preview: true }));
  assert.match(html, /Frontage IQ · Walkthrough preview/);
  assert.match(html, /<h2[^>]*>Would You Buy This Land\?<\/h2>/);
  assert.match(html, /aria-label="FrontageIQ parcel screen"/);
  for (const text of [item.question, 'Site details', parcel.reason, 'Check next', parcel.check, item.source.path]) {
    assert.ok(html.includes(renderToStaticMarkup(text)), text);
  }
  assert.doesNotMatch(html, /Mark reviewed|Reopen|> Hold|Copy .* caption|Save PNG|Approve|Schedule|Upload|Checked|<time|Brand website/);
  const links = Array.from(html.matchAll(/href="([^"]+)"/g), match => match[1].replaceAll('&amp;', '&'));
  return { html, links, parcel, scenario };
}

test('the Crow Road preview compares only the two hypothetical Lot 1 cases', () => {
  const { html, links, scenario } = parcelPreview('2027-01-01', '2027-01-11');
  assert.match(html, /Crow Road/);
  assert.match(html, /Parcel screen · Review/);
  assert.match(html, /Hypothetical purchase · \$800,000/);
  assert.match(html, /Layout and prices are assumptions/);
  const table = html.match(/<table[^>]*aria-label="FrontageIQ calculation".*?<\/table>/s)?.[0];
  assert.match(table, /Lot 1.*\$245,000.*\$215,000/s);
  assert.match(table, /Pretax profit.*\$227,200.*\$199,000/s);
  assert.match(table, /Margin.*17\.8%.*15\.9%/s);
  assert.deepEqual(links, [scenario.beforeUrl, scenario.afterUrl]);
  assert.ok(links.every(url => url.startsWith('https://frontageiq.com/explore/#parcel=269045')));
});

test('Hold and Size only previews show the stop reason and a single parcel link without financials', () => {
  for (const [today, monday, name, status, reason] of [
    ['2027-01-12', '2027-01-18', 'Howard Rd', 'Hold', 'Stream / Flood / Terrain'],
    ['2027-01-19', '2027-01-25', 'Hyde Rd', 'Size only', 'No accepted layout'],
  ]) {
    const { html, links, parcel } = parcelPreview(today, monday);
    assert.ok(html.includes(name));
    assert.ok(html.includes('Parcel screen · ' + status));
    assert.ok(html.includes(reason));
    assert.match(html, /Open parcel in FrontageIQ/);
    assert.deepEqual(links, [parcel.url]);
    assert.doesNotMatch(html, /\$\d|<table|Pretax profit|How the numbers work|[?&]case=|Open starting case|Open changed case/);
  }
});

test('a parcel on Hold still has its own independent Trellis review status', () => {
  const { day, item } = walkthroughPreview('2027-01-18');
  const html = render(Card, { items: [item], day, busy: false, onDecide: () => assert.fail() });
  assert.match(html, /Parcel screen · Hold/);
  assert.match(html, />Pending</);
  assert.match(html, /Mark reviewed/);
  assert.doesNotMatch(html, /Release hold|Checked|<time|Brand website/);
});

async function example(mode = 'comparison', withHold = false) {
  const { client, agencyClient } = agencyPreview(mode, withHold);
  const snapshot = await client('snapshot');
  const agency = checkedAgency(snapshot, await agencyClient(snapshot.day));
  return { snapshot, agency };
}
const render = (component, props) => renderToStaticMarkup(createElement(component, props));

test('all seven comparisons are read only, with both sets of real channel slots, evidence and reasons', async () => {
  const state = await example();
  const before = structuredClone(state);
  const html = render(ui.AgencyComparison, { ...state, brand: '' });
  assert.equal((html.match(/<canvas width="1080" height="1350"/g) ?? []).length, 14);
  assert.equal((html.match(/Why this post\?/g) ?? []).length, 7);
  assert.equal((html.match(/>Selected</g) ?? []).length, 14);
  for (const name of Object.values(REVIEW_BRANDS)) {
    assert.ok(html.includes(name + ' · Morning draft'));
    assert.ok(html.includes(name + ' · Phase 5'));
  }
  for (const { caption, source } of [...state.snapshot.items, ...state.agency.items]) {
    assert.ok(html.includes(caption));
    assert.ok(html.includes(source.path));
  }
  assert.match(html, /Five ideas/);
  assert.match(html, /Three approaches/);
  assert.match(html, /Audience 93 · Brand 95 · Originality 94/);
  assert.match(html, /Hook 91 · Voice 93 · Value 92/);
  assert.doesNotMatch(html, /Mark reviewed|Reopen|> Hold|Copy .* caption|Approve|Queue|Schedule|Upload|Select .*Facebook/);
  assert.deepEqual(state, before);
});

test('brand filtering preserves a held comparison with just the original preview and the exact reason', async () => {
  const state = await example('comparison', true);
  const html = render(ui.AgencyComparison, { ...state, brand: '247-morning-brief' });
  assert.equal(html.match(/<canvas /g).length, 1);
  assert.match(html, /24\/7 Morning Brief · Morning draft/);
  assert.match(html, /Phase 5 held/);
  assert.ok(html.includes(state.agency.traces['247-morning-brief'].hold));
  assert.doesNotMatch(html, /Rekkrd|Why this post\?|Mark reviewed/);
  const summary = render(ui.AgencySummary, { agency: state.agency, compare: () => assert.fail() });
  assert.match(summary, /6 brands selected · 1 held/);
  assert.match(summary, /35 Gemini calls · \$0.024000 estimated/);
  assert.match(summary, /Compare drafts/);
});

test('daily selections keep review controls and never expose a comparison or replace a held brand', async () => {
  const state = await example('daily', true);
  assert.equal(render(ui.AgencyComparison, { ...state, brand: '' }), '');
  const summary = render(ui.AgencySummary, { agency: state.agency });
  assert.match(summary, /42 Gemini calls/);
  assert.ok(summary.includes(state.agency.traces['247-morning-brief'].hold));
  assert.doesNotMatch(summary, /Compare drafts/);
  const items = state.snapshot.items.filter(item => item.brand === 'rekkrd');
  const html = render(Card, { items, day: state.snapshot.day, busy: false, onDecide: () => assert.fail(),
    children: createElement(ui.WhyThisPost, { trace: state.agency.traces.rekkrd }) });
  assert.equal(html.match(/Mark reviewed/g).length, 2);
  assert.equal(html.match(/Why this post\?/g).length, 1);
});

test('stale, misrouted, altered or incomplete comparisons are rejected without touching the morning run', async () => {
  const { snapshot, agency } = await example();
  const before = structuredClone(snapshot);
  for (const mutate of [
    data => { data.day = '2026-12-30'; },
    data => { data.usage.calls = 36; },
    data => { data.usage.calls = 43; },
    data => { data.usage.estimatedMicros = 250001; },
    data => { data.traces['pera-home'] = data.traces.pera; },
    data => { data.traces.pera = { hold: 'Not selected' }; },
    data => { data.traces.rejoice.ideas.pop(); },
    data => { data.traces.rejoice.idea = 0; },
    data => { data.traces.pera.drafts[0].scores[0] = 200; },
    data => { data.traces.pera.score = 99; },
    data => { data.items[0].question = 'An unrelated question?'; },
    data => { data.items[0].source.url = 'https://unverified.invalid'; },
    data => { data.items[0].card.creativeDirectionId = 'agency:type'; },
    data => { data.items[0].id = snapshot.items[0].id; },
    data => { data.items[0].status = 'reviewed'; },
    data => { data.items.shift(); },
    data => { data.mode = 'daily'; },
    data => { data.status = 'claimed'; },
  ]) {
    const bad = structuredClone(agency);
    mutate(bad);
    assert.throws(() => checkedAgency(snapshot, bad));
  }
  assert.deepEqual(snapshot, before);
  assert.equal(checkedAgency(snapshot, null), null);
  for (const status of ['requested', 'claimed', 'failed']) {
    const report = checkedAgency(snapshot, { ...agency, status, items: [], traces: {}, usage: null });
    assert.doesNotMatch(render(ui.AgencySummary, { agency: report, compare: () => assert.fail() }), /Compare drafts/);
  }
});
