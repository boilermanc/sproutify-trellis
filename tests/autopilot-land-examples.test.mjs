import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { dollars, margin, reviewCase } from '../services/autopilot/landExamples.ts';
import { calculateFrontage, FRONTAGE_BASE } from '../supabase/functions/autopilot-discovery/frontage-model.ts';

// Public defaults unique to each parcel in landman@d32ad8d, in calendar order.
// The two Campground Rd examples have different road edges and cost estimates.
const parcels = [
  ['269045', 'Crow Road', [245000, 335000, 350000, 350000], 88000, 12000],
  ['180029', 'Hope Dr', [350000, 350000, 270000], 79000, 13000],
  ['212224', 'Jewell Bennett Road', [270000, 270000, 270000], 69000, 9000],
  ['052028', 'McConnell Road', [350000, 350000], 58000, 7000],
  ['169150', 'Twin Lakes Road', [350000, 350000, 350000, 350000], 88000, 14000],
  ['238002', 'Martin Road', [325000, 325000, 325000], 79000, 11000],
  ['215620', 'Tallant Road', [340000, 320000, 290000], 79000, 11000],
  ['249020', 'Blue Ridge Overlook', [315000, 315000, 315000, 315000], 88000, 12000],
  ['187039', 'Concord Road', [350000, 260000, 295000, 350000], 100000, 14000],
  ['014042', 'Campground Rd', [325000, 325000, 325000, 325000], 100000, 15000],
  ['216084', 'Settingdown Road', [350000, 350000, 350000], 79000, 14000],
  ['016047', 'Campground Rd', [350000, 350000, 350000, 350000], 100000, 16000],
];

function edits(url, key) {
  const link = new URL(url);
  assert.equal(link.href.split('#')[0], 'https://frontageiq.com/explore/');
  const params = new URLSearchParams(link.hash.slice(1));
  assert.deepEqual([...params.keys()], ['parcel', 'case']);
  assert.equal(params.get('parcel'), key);
  return JSON.parse(params.get('case'));
}

test('all 24 public links reproduce the selected parcel with only a purchase and one optional edit', () => {
  const results = [];
  for (const [key, title, values, work, carry] of parcels) {
    const item = reviewCase(key);
    const { scenario: s } = item;
    assert.equal(item.key, key);
    assert.equal(item.title, title);
    assert.equal(s.lots, values.length);
    const initial = edits(s.beforeUrl, key);
    const changed = edits(s.afterUrl, key);
    assert.deepEqual(initial, { buy: s.buy });
    assert.equal(changed.buy, s.buy);
    const fields = Object.keys(changed).filter(field => field !== 'buy');
    assert.equal(fields.length, 1);
    const [field] = fields;
    assert.ok(Object.hasOwn(FRONTAGE_BASE, field));
    if (field === 'values') {
      if (key === '249020') assert.deepEqual(changed.values, values.slice(0, -1));
      else {
        assert.equal(changed.values.length, values.length);
        const edits = values.flatMap((v, i) => v === changed.values[i] ? [] : [i + 1]);
        assert.equal(edits.length, 1);
        assert.equal(s.label, `Lot ${edits[0]} sale price`);
      }
    }
    const base = { ...FRONTAGE_BASE, work, carry, values };
    assert.deepEqual(s.before, calculateFrontage({ ...base, ...initial }), key);
    assert.deepEqual(s.after, calculateFrontage({ ...base, ...changed }), key);
    assert.ok(s.after.profit < s.before.profit);
    results.push(s.before, s.after);
  }
  // Independently calculated in landman d32ad8db7f006df58cf7ec45a1d1a82ba23b4181.
  // For each link in order, run app.js validated(case, row) then Model.calculate.
  // Hash the unrounded result array so CI doesn't require the sibling checkout.
  assert.equal(createHash('sha256').update(JSON.stringify(results)).digest('hex'),
    '185fd5de96d44c46d8684510f3505733d90649a9e74291b1620dbd092e8cfca4');
});

test('Crow Road explains the lower selling fees on the smallest lot and rounds like the demo', () => {
  const { scenario: s, caption } = reviewCase('269045');
  assert.deepEqual(edits(s.afterUrl, '269045'), { buy: 800000, values: [215000, 335000, 350000, 350000] });
  assert.equal(s.before.gross - s.after.gross, 30000);
  assert.equal(s.before.saleFees - s.after.saleFees, 1800);
  assert.equal(s.before.profit - s.after.profit, 28200);
  for (const text of ['$227,200', '17.8%', '$199,000', '15.9%', '$30,000', '$28,200', '6%', '$1,800']) {
    assert.ok(caption.includes(text), text);
  }
});

test('each review teaches a distinct question, includes the starting case and qualifies the numbers', () => {
  const items = parcels.map(([key]) => reviewCase(key));
  for (const field of ['question', 'headline', 'check']) {
    assert.equal(new Set(items.map(item => item[field])).size, parcels.length, field);
  }
  for (const { headline, caption, check, question, scenario: s } of items) {
    assert.ok(headline.length < 34 && caption.length < 700);
    assert.match(caption, /^Would You Buy This Land\?/);
    assert.match(caption, /preliminary review/i);
    assert.match(caption, /educational/i);
    assert.match(caption, /hypothetical/i);
    for (const text of [check, question, s.beforeUrl, dollars(s.buy), s.label, s.from, s.to,
      dollars(s.before.profit), dollars(s.after.profit), margin(s.before.margin), margin(s.after.margin)]) {
      assert.ok(caption.includes(text), text);
    }
  }
  const fewer = reviewCase('249020');
  assert.match(fewer.caption, /untested layout/i);
  assert.match(fewer.caption, /all other costs stay fixed/i);
  assert.equal(fewer.scenario.after.profit, fewer.scenario.before.lost);
  assert.match(fewer.caption, /−\$33,775/);
  assert.match(reviewCase('052028').reason, /Confirm building records before assuming vacant land\.$/);
  assert.match(reviewCase('014042').check, /driveway permits/);
  assert.match(reviewCase('016047').check, /Wills Road/);
});

test('no modeled returns for hold, size-only, retired, malformed or unknown parcel keys', () => {
  for (const key of ['011133', '033232', '097080', '52028', '269045&case={}', 'toString', 269045, null]) {
    assert.throws(() => reviewCase(key), RangeError);
  }
});
