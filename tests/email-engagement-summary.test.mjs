import assert from 'node:assert/strict';
import test from 'node:test';
import { campaignTotals, emailRate, engagementSummary } from '../services/emailEngagementSummary.ts';

const campaign = (sent, delivered, opened, clicked, bounced) => ({ sent, delivered, opened, clicked, bounced });

test('nonzero results remain visible and missing denominators stay unknown', () => {
  assert.equal(emailRate(269, 56881), '0.47%');
  assert.equal(emailRate(6, 1407), '0.43%');
  assert.equal(emailRate(1, 90000), '<0.01%');
  assert.equal(emailRate(89999, 90000), '>99.99%');
  assert.equal(emailRate(0, 20), '0%');
  assert.equal(emailRate(0, 0), '—');
});

test('ATL comparisons pool three campaigns per group and distinguish click rate from click volume', () => {
  const latest = [
    campaign(5253, 5231, 1684, 54, 26), campaign(3184, 3165, 1713, 70, 22),
    campaign(3195, 3175, 1810, 113, 24),
  ];
  const prior = [
    campaign(5340, 5329, 2099, 81, 20), campaign(5357, 5335, 2202, 84, 29),
    campaign(2895, 2893, 1737, 87, 4),
  ];
  assert.deepEqual(campaignTotals(latest), campaign(11632, 11571, 5207, 237, 72));
  const summary = engagementSummary([...latest, ...prior, campaign(100000, 100000, 0, 0, 0)]);
  assert.match(summary.text, /rose from 44\.54% to 45%/);
  assert.match(summary.text, /rose from 1\.86% to 2\.05%/);
  assert.match(summary.text, /1,986 fewer deliveries.*fell from 252 to 237/);
  assert.match(summary.text, /rose from 0\.39% to 0\.62%/);
});

test('sparse histories use equal groups and avoid trends for missing delivery data', () => {
  const row = campaign(110, 100, 12, 0, 1);
  const waiting = campaign(100, 0, 0, 0, 0);
  assert.equal(engagementSummary([]), null);
  assert.match(engagementSummary([row]).text, /12%.*0%/);
  assert.match(engagementSummary([waiting, row]).text, /Waiting/);
  assert.match(engagementSummary([row, row, waiting]).text, /held at 12%/);
  assert.match(engagementSummary([row, row, row, row, waiting]).period, /2 campaigns.*previous 2/);
  assert.match(engagementSummary([row, campaign(110, 100, 33, 4, 1)]).text, /fell from 33% to 12%/);
});
