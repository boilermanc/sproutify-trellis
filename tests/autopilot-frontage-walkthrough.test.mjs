import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { agencyPreview } from '../scripts/autopilot/agency-preview.ts';
import { checkedAgency } from '../services/autopilot/agency.ts';
import { artworkFor } from '../services/autopilot/artwork.ts';
import { walkthroughFor, walkthroughPreview } from '../services/autopilot/frontage.ts';
import { frontageIssue, dollars, margin, SERIES_TITLE } from '../services/autopilot/frontageIssues.ts';
import { snapshotSchema } from '../services/autopilot/review.ts';
import { closeMatch } from '../supabase/functions/autopilot-discovery/writer.ts';

test('each Monday matches the packed issue, the exact case and a distinct editorial question', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const file = readdirSync(dir).find(f => f.endsWith('_autopilot_land_series.sql'));
  const issues = JSON.parse(readFileSync(new URL(file, dir), 'utf8').split('$walks$')[1]);
  assert.equal(issues.length, 104);
  assert.equal(walkthroughPreview('2026-12-31').day, '2027-01-11');
  assert.equal(walkthroughPreview('2027-03-14').day, '2027-03-15');
  assert.equal(walkthroughPreview('2029-01-02'), null);
  assert.equal(walkthroughPreview('invalid'), null);
  for (const key of ['topicId', 'question', 'headline', 'caption']) {
    assert.equal(new Set(issues.map(i => i[key].toLowerCase().replace(/[^a-z0-9]/g, ''))).size, 104, key);
  }
  const keys = new Set();
  const counts = { review: 0, hold: 0, size: 0 };
  for (const [index, issue] of issues.entries()) {
    assert.deepEqual(issue, frontageIssue(index));
    const body = draft => draft.caption.split('\n\n').slice(2).join(' ');
    for (const prior of issues.slice(Math.max(index - 12, 0), index)) {
      for (const key of ['question', 'headline', 'caption']) {
        assert.equal(closeMatch(issue[key], prior[key]), false, issue.topicId + ' ' + prior.topicId + ' ' + key);
      }
      assert.equal(closeMatch(body(issue), body(prior)), false, issue.topicId + ' ' + prior.topicId);
    }
    const day = new Date(Date.parse('2027-01-11') + index * 604800000).toISOString().slice(0, 10);
    const { item } = walkthroughPreview(day);
    const { scenario: s, parcel } = walkthroughFor(item, day);
    assert.ok(!keys.has(parcel.key));
    keys.add(parcel.key);
    counts[parcel.kind]++;
    assert.equal(item.channel, 'facebook');
    assert.match(parcel.key, /^[0-9]{6}$/);
    assert.equal(issue.topicId, 'topic_frontageiq_fresh_land_' + parcel.key);
    assert.equal(issue.art, 'land-' + parcel.key);
    for (const text of [SERIES_TITLE, parcel.url, parcel.title, parcel.check]) {
      assert.ok(item.caption.includes(text), day + ' ' + text);
    }
    if (parcel.kind === 'review') {
      for (const text of [s.label, s.from, s.to, s.beforeUrl, dollars(s.before.profit),
        dollars(s.after.profit), margin(s.before.margin), margin(s.after.margin)]) {
        assert.ok(item.caption.includes(text), day + ' ' + text);
      }
    } else {
      assert.equal(s, null);
      assert.match(item.caption, /Why this was flagged/);
      assert.doesNotMatch(item.caption, /\$[0-9]|\d%|&case=/);
    }
    assert.ok(item.caption.length < 700);
    const visual = artworkFor(item, day);
    assert.equal(visual.file, 'frontageiq/' + issue.art + '.webp');
    assert.ok(visual.description.includes(parcel.reason));
  }
  assert.deepEqual(counts, { review: 12, hold: 16, size: 76 });
  assert.equal(keys.size, 104);
  assert.ok(!keys.has('097080'));
  for (const invalid of [-1, 104, NaN, 1.2]) assert.throws(() => frontageIssue(invalid), RangeError);
});

test('only a verified walkthrough may lack an AI trace and the preview cannot impersonate another day or brand', async () => {
  const { client, agencyClient } = agencyPreview('daily', false, true);
  const review = await client('snapshot');
  const report = await agencyClient(review.day);
  assert.equal(checkedAgency(review, report).usage.calls, 36);
  assert.equal(review.items.length, 10);
  assert.equal(report.traces.frontageiq, undefined);
  assert.throws(() => checkedAgency(review, { ...report, traces: { ...report.traces, frontageiq: { hold: 'No' } } }));
  const item = review.items.find(i => i.brand === 'frontageiq');
  for (const change of [
    { brand: 'pera' }, { channel: 'instagram' }, { question: 'A different question?' },
    { caption: 'New text', card: { ...item.card, caption: 'New text' } },
    { source: { ...item.source, evidence: 'Unrelated' } }, { source: { ...item.source, url: 'https://frontageiq.com/other' } },
    { source: { ...item.source, observedAt: '2027-01-11T04:59:59Z' } },
    { card: { ...item.card, creativeDirectionId: 'agency:walk-lots' } },
    { card: { ...item.card, creativeDirectionId: 'agency:land-011133' } },
    { topicId: 'topic_frontageiq_fresh_land_011133' },
  ]) {
    const fake = { ...item, ...change };
    assert.equal(artworkFor(fake, review.day), null);
    assert.equal(snapshotSchema.safeParse({ ...review, items: [fake] }).success, false);
  }
  for (const day of ['2027-01-04', '2027-01-12', '2027-01-18', '2029-01-08']) {
    assert.equal(artworkFor(item, day), null);
    assert.equal(snapshotSchema.safeParse({ ...review, day }).success, false);
  }
  delete report.traces.pera;
  assert.throws(() => checkedAgency(review, report));
});

test('the recorded calculation must belong to the same Eastern day even after the clocks change', () => {
  const { day, item } = walkthroughPreview('2027-03-15');
  const dated = observedAt => walkthroughFor({ ...item, source: { ...item.source, observedAt } }, day);
  assert.ok(dated('2027-03-15T04:00:00Z'));
  assert.ok(dated('2027-03-16T03:59:59Z'));
  assert.equal(dated('2027-03-16T04:00:00Z'), null);
});
