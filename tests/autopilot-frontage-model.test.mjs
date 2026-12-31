import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  calculateFrontage, FRONTAGE_BASE, FRONTAGE_SCENARIOS, frontageUrl, scenarioAt,
} from '../supabase/functions/autopilot-discovery/frontage-model.ts';

// Public Dr Bramblett Road demo inputs only. The purchase is a hypothetical
// override of Model.defaults, so it must be present in both links.
const baseline = {
  buy: 650000, values: [250000, 280000, 300000, 270000], work: 100000, carry: 10000,
  extras: 0, target: 20, sell: 6, fee: 2, loan: 65, rate: 9, months: 12, reserve: 15, cut: 10,
};
const prefix = 'https://frontageiq.com/explore/#parcel=097080&case=';

test('first FrontageIQ edition includes the contingency on the extra $25,000 of direct work', () => {
  const first = scenarioAt(0);
  assert.deepEqual(FRONTAGE_BASE, baseline);
  assert.equal(first.id, 'site-work');
  assert.equal(first.label, 'Site work & soft costs');
  assert.equal(first.from, '$100,000');
  assert.equal(first.to, '$125,000');
  assert.equal(first.beforeUrl, prefix + '%7B%22buy%22%3A650000%7D');
  assert.equal(first.afterUrl, prefix + '%7B%22buy%22%3A650000%2C%22work%22%3A125000%7D');
  // Full-precision vectors from landman d32ad8d model.js, before UI rounding.
  assert.deepEqual(first.before, {
    gross: 1100000, cost: 892025, profit: 207975, margin: 0.18906818181818183,
    cap: 638850.2549837738, gap: -11149.745016226196, stress: 104575,
    stressMargin: 0.10563131313131313, lost: -74025, buyFees: 13000, interest: 38025,
    saleFees: 66000, holding: 10000, contingency: 15000, avgTarget: 279062.5,
  });
  assert.deepEqual(first.after, {
    gross: 1100000, cost: 920775, profit: 179225, margin: 0.16293181818181818,
    cap: 612192.8604543348, gap: -37807.13954566524, stress: 75825,
    stressMargin: 0.07659090909090908, lost: -102775, buyFees: 13000, interest: 38025,
    saleFees: 66000, holding: 10000, contingency: 18750, avgTarget: 288775.33783783787,
  });
});

test('each link changes exactly one editor field, including individual lot sale prices', () => {
  for (const s of FRONTAGE_SCENARIOS) {
    assert.equal(s.beforeUrl, scenarioAt(0).beforeUrl);
    assert.ok(s.afterUrl.startsWith(prefix));
    const params = new URLSearchParams(new URL(s.afterUrl).hash.slice(1));
    assert.deepEqual([...params.keys()], ['parcel', 'case']);
    const patch = JSON.parse(params.get('case'));
    const [key, lot] = s.field.split('.');
    assert.deepEqual(Object.keys(patch), ['buy', key]);
    assert.equal(patch.buy, 650000);
    if (key === 'values') {
      assert.equal(patch.values.length, 4);
      assert.equal(s.label, `Lot ${Number(lot) + 1} sale price`);
      for (const [i, price] of patch.values.entries()) {
        if (i === Number(lot)) assert.ok(price < baseline.values[i]);
        else assert.equal(price, baseline.values[i]);
      }
    } else {
      assert.ok(patch[key] > baseline[key]);
    }
    const input = { ...baseline, ...patch };
    assert.deepEqual(calculateFrontage(input), s.after, s.id);
    assert.ok(s.after.profit < s.before.profit && s.after.cap < s.before.cap, s.id);
    assert.ok((s.after.margin * 100).toFixed(1) !== (s.before.margin * 100).toFixed(1), s.id);
  }
});

test('all 104 weeks match the pinned public calculator and have distinct displayed profits', () => {
  assert.equal(FRONTAGE_SCENARIOS.length, 104);
  assert.equal(new Set(FRONTAGE_SCENARIOS.map(s => s.id)).size, 104);
  assert.equal(new Set(FRONTAGE_SCENARIOS.map(s => s.afterUrl)).size, 104);
  assert.equal(new Set(FRONTAGE_SCENARIOS.map(s => Math.round(s.after.profit))).size, 104);
  for (let cycle = 0; cycle < 8; cycle++) {
    const block = FRONTAGE_SCENARIOS.slice(13 * cycle, 13 * (cycle + 1));
    assert.equal(new Set(block.map(s => s.field)).size, 13);
    assert.ok(block.every(s => s.cycle === cycle));
  }
  // Reproduce against landman d32ad8db7f006df58cf7ec45a1d1a82ba23b4181.
  // In week order, decode each afterUrl's case and run the original app.js
  // validated(case, row097080) then model.js Model.calculate. Hash the
  // JSON.stringify of that result array, without rounding. CI needs no sibling checkout.
  const results = FRONTAGE_SCENARIOS.map((_, i) => scenarioAt(i).after);
  assert.equal(createHash('sha256').update(JSON.stringify(results)).digest('hex'),
    'a947e1e6cffdc326388a272389ef748577e665e071aa1731320b132497648b01');
  for (const invalid of [-1, 0.5, '1', NaN, Infinity, 104]) {
    assert.throws(() => scenarioAt(invalid), RangeError);
  }
});

test('invalid calculator inputs and non-demo or ambiguous links fail closed', () => {
  for (const patch of [
    { values: [] }, { values: [0] }, { values: [NaN] }, { values: Array(7).fill(1) },
    { work: -1 }, { months: Infinity }, { loan: 101 }, { rate: -1 },
    { target: 94 }, { values: [Number.MAX_VALUE, Number.MAX_VALUE] },
  ]) {
    assert.throws(() => calculateFrontage({ ...baseline, ...patch }));
  }
  for (const patch of [
    { buy: 640000 }, { values: [250000] }, { target: 25 }, { cut: 15 },
    { values: [230000, 250000, 300000, 270000] }, { months: 18, work: 125000 },
    { sell: 6.001 }, { extras: 10000000000 },
  ]) {
    assert.throws(() => frontageUrl({ ...baseline, ...patch }));
  }
  assert.equal(frontageUrl({ ...baseline, note: 'not a model field' }), scenarioAt(0).beforeUrl);
  assert.equal(calculateFrontage({ ...baseline, cut: 100 }).stressMargin, null);
});
