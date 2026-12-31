import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'parse5';
import { renderMorning, validOutcomes } from '../supabase/functions/sweetwater-nightly/morning.ts';

const night = '2026-12-31';
const item = { domain: 'garden.example', category: 'landscaping', reason: 'queued' };
const run = { night, status: 'completed', checked: 1, failed: 0, added: 1, outcomes: [item] };
const queue = 'https://trellis.sproutify.app/?view=sweetwater-leads&panel=local-prospects';

test('the morning brief links only to the owner queue and keeps the Eastern night across year end', () => {
  const { subject, html, text } = renderMorning(night, run);
  assert.match(subject, /1 new draft · Dec 31, 2026/);
  assert.ok(text.includes(queue));
  const nodes = [];
  function visit(node) {
    if (node.tagName) nodes.push(node);
    node.childNodes?.forEach(visit);
  }
  visit(parse(html));
  const tags = tag => nodes.filter(node => node.tagName === tag);
  const attrs = node => Object.fromEntries(node.attrs.map(attr => [attr.name, attr.value]));
  assert.equal(tags('title')[0].childNodes[0].value, subject);
  assert.equal(tags('h1').length, 1);
  for (const node of [tags('html')[0], ...tags('body')[0].childNodes.filter(n => n.tagName)]) {
    assert.equal(attrs(node).lang, 'en');
    assert.equal(attrs(node).dir, 'ltr');
  }
  assert.ok(tags('table').every(table => attrs(table).role === 'presentation'));
  assert.deepEqual(nodes.flatMap(node => node.attrs.filter(a => a.name === 'href' || a.name === 'src')
    .map(a => a.value)), [queue]);
  for (const part of [html, text]) {
    assert.match(part, /garden\.example/);
    assert.match(part, /Draft created/);
    assert.match(part, /Trellis sends no emails to prospects/);
    assert.doesNotMatch(part, /mailto:|@|https?:\/\/garden/);
  }
});

test('each business receives a distinct explanation in both formats, even on a zero-draft morning', () => {
  const cases = {
    excluded: 'Skipped before visiting', duplicate: 'No new draft', unavailable: 'Possible website issue',
    invalid: 'Insufficient evidence', restricted: 'Skip outreach', franchise: 'Check ownership',
    trade: 'Trade unconfirmed', area: 'Check location', inbox: 'No verified inbox',
    ownership: 'Check ownership', name: 'Check business name', noFinding: 'No clear recommendation',
    incomplete: 'Review incomplete',
  };
  const codes = Object.keys(cases);
  for (let i = 0; i < codes.length; i += 5) {
    const outcomes = codes.slice(i, i + 5).map((reason, index) => ({
      reason, category: ['landscaping', 'painting', 'home improvement'][index % 3], domain: `team-${index}.example`,
    }));
    const report = renderMorning(night, { ...run, outcomes, added: 0,
      checked: outcomes.filter(o => !['excluded', 'incomplete'].includes(o.reason)).length,
      failed: outcomes.filter(o => o.reason === 'unavailable').length });
    assert.match(report.subject, /business(es)? need(s)? review|No new drafts/);
    for (const part of [report.html, report.text]) {
      assert.doesNotMatch(part, /Draft created/);
      for (const { reason, domain } of outcomes) {
        assert.ok(part.includes(domain));
        assert.ok(part.includes(cases[reason]));
      }
    }
  }
});

test('unreachable sites lead the review list, while skipped and drafted domains stay separate', () => {
  const outcomes = ['trade', 'area', 'queued', 'restricted', 'unavailable'].map((reason, i) =>
    ({ ...item, domain: 'site' + i + '.example', reason }));
  const report = renderMorning(night, { ...run, checked: 5, failed: 1, outcomes });
  assert.match(report.subject, /2 businesses need review/);
  assert.match(report.text, /Needs Review · 2/);
  assert.match(report.text, /New drafts · 1/);
  assert.match(report.text, /site3.example · Landscaping · Skipped/);
  for (const part of [report.html, report.text]) {
    assert.ok(part.indexOf('site4.example') < part.indexOf('site1.example'));
    assert.match(part, /Possible website issue/);
    assert.match(part, /blocked automated visit/);
  }
  const allUnavailable = renderMorning(night, { ...run, checked: 1, failed: 1, added: 0,
    status: 'failed', outcomes: [outcomes[4]] });
  assert.match(allUnavailable.text, /Check the connection/);
  assert.match(allUnavailable.text, /site4.example/);
});

test('missing or partial results never look like a successful search with no matches', () => {
  for (const [record, expected] of [
    [null, 'No search recorded'],
    [{ ...run, status: 'running', outcomes: null }, 'Search incomplete'],
    [{ ...run, status: 'failed' }, 'Search interrupted'],
  ]) {
    const report = renderMorning(night, record);
    for (const part of Object.values(report)) {
      assert.ok(part.includes(expected));
      assert.doesNotMatch(part, /No new drafts/);
    }
    if (record?.status === 'failed') assert.ok(report.text.includes(item.domain));
    else assert.doesNotMatch(report.text, /sites checked/);
  }
  assert.match(renderMorning(night, { ...run, outcomes: null }).text, /Individual website results are unavailable/);
  assert.match(renderMorning(night, { ...run, checked: 0, added: 0, outcomes: [] }).text, /no website visits/);
});

test('reject malformed, oversized or duplicate outcomes and unrelated report dates', () => {
  assert.ok(validOutcomes([]));
  assert.ok(validOutcomes([item]));
  for (const invalid of [
    null, {}, [item, item], [null], Array(1),
    Array.from({ length: 6 }, (_, i) => ({ ...item, domain: `extra${i}.example` })),
    [{ ...item, email: 'outside@example.test' }], [{ ...item, category: 'building' }],
    [{ ...item, reason: 'constructor' }], [{ ...item, reason: ['queued'] }],
    ...['www.garden.example', 'GARDEN.example', 'garden', 'garden..example', 'garden.example/path', '127.0.0.1',
      '-garden.example', 'garden-.example', '<script>.example', 'https://garden.example', 'x'.repeat(64) + '.example']
      .map(domain => [{ ...item, domain }]),
  ]) assert.equal(validOutcomes(invalid), false);
  assert.throws(() => renderMorning('2026-02-30', null));
  assert.throws(() => renderMorning(night, { ...run, night: '2026-12-30' }));
  assert.throws(() => renderMorning(night, { ...run, checked: '5' }));
  assert.throws(() => renderMorning(night, { ...run, outcomes: [{ ...item, domain: '<img src=bad>' }] }));
});
