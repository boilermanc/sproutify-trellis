import assert from 'node:assert/strict';
import test from 'node:test';
import { projectBreakdown, projectInsights, total } from '../services/youtubePerformanceInsights.ts';

const upload = (project_format, seven_day_views, latest_retention_pct = null) =>
  ({ project_format, seven_day_views, latest_retention_pct });

test('each format filters rows and totals while unknown uploads stay in All', () => {
  const short = { ...upload('short', 8), total_views: 99, comments: 2 };
  const video = { ...upload('video', 2), total_views: 75, comments: 0 };
  const unknown = { ...upload('upload', null), total_views: 12, comments: null };
  const rows = [short, unknown, video];
  const all = projectBreakdown(rows, 'all');
  assert.deepEqual(all.rows, rows);
  assert.equal(all.unclassified, 1);
  assert.equal(total(all.rows, 'total_views'), 186);
  assert.deepEqual(projectBreakdown(rows, 'short').rows, [short]);
  assert.deepEqual(projectBreakdown(rows, 'video').rows, [video]);
  assert.equal(total(all.groups.short, 'comments'), 2);
  assert.equal(total(all.groups.video, 'comments'), 0);
  assert.deepEqual(projectBreakdown([unknown], 'video').rows, []);
});

test('missing measurements stay unknown and real zeroes count toward coverage', () => {
  const delayed = upload('short', null);
  const zero = upload('short', 0);
  assert.equal(total([], 'seven_day_views'), null);
  assert.equal(projectInsights([delayed]).views, null);
  assert.equal(projectInsights([zero, delayed]).views, 0);
  assert.equal(projectInsights([zero, upload('video', 0)]).shortsShare, null);
  assert.equal(projectInsights([delayed, upload('video', 4)]).shortsShare, null);
  const mixed = projectInsights([delayed, zero, upload('video', 4)]);
  assert.equal(mixed.shortsShare, 0);
  assert.equal(mixed.reported, 2);
  assert.equal(total([{ seven_day_watch_minutes: 1.5 }, { seven_day_watch_minutes: null },
    { seven_day_watch_minutes: 4 }], 'seven_day_watch_minutes'), 5.5);
});

test('small cohorts contribute to view share without pooling formats for rankings', () => {
  const insights = projectInsights([
    upload('video', 1, 12), upload('short', 40, 105), upload('video', 9, 31),
    upload('short', 50, 80), upload('short', null), upload('upload', 20),
  ]);
  assert.equal(insights.views, 120);
  assert.equal(insights.shortsShare, 90 / 120);
  assert.equal(insights.leader, null);
  assert.equal(insights.opportunity, null);
});

test('compares against the same format median, allowing replay rates above 100%', () => {
  const highest = upload('short', 90, 148);
  const review = upload('short', 50, 110);
  const insights = projectInsights([
    upload('video', 12, 19), review, upload('short', 10, 70), highest,
    upload('video', 5, 13), upload('short', 21, 120), upload('video', 4, 10),
  ]);
  assert.deepEqual(insights.leader, { row: highest, median: 35.5, count: 4 });
  // Prioritize the higher reach of the two Shorts below the median retention.
  assert.deepEqual(insights.opportunity, { row: review, median: 115, count: 4 });
});

test('retention requires three viewed uploads with reported percentages', () => {
  const top = upload('video', 19);
  const rows = [upload('video', 0, 0), upload('video', 3, 48), top, upload('video', 11, 26)];
  assert.equal(projectInsights(rows).opportunity, null);
  const measured = projectInsights([...rows, upload('video', 1, 74)]);
  assert.deepEqual(measured.leader, { row: top, median: 3, count: 5 });
  assert.deepEqual(measured.opportunity, { row: rows[3], median: 48, count: 3 });
});

test('a tie at the median does not produce a positive or negative signal', () => {
  const result = projectInsights([upload('video', 2, 41), upload('video', 4, 41), upload('video', 4, 61)]);
  assert.equal(result.leader, null);
  assert.equal(result.opportunity, null);
});
