import assert from 'node:assert/strict';
import test from 'node:test';
import { sourcePack, validateTopics } from '../scripts/autopilot/seed.ts';
import { REVIEW_BRANDS } from '../services/autopilot/review.ts';
import { BRANDS } from '../services/autopilot/types.ts';
import { backupDraft, backupOptions, fallbackSource } from '../supabase/functions/autopilot-discovery/backup.ts';
import { generate, validateCopy } from '../supabase/functions/autopilot-discovery/writer.ts';

const pack = sourcePack();
const brands = Object.keys(REVIEW_BRANDS);
const days = ['2028-02-28', '2028-02-29', '2028-03-01', '2028-03-02', '2028-03-03'];
const reviewDay = '2026-12-31';

// Synthetic summaries of the earlier generated batch. The other batch is
// covered by the full library history in context().
const earlier = {
  atlurbanfarms: ['How does the shadow of a stake move across your garden?', /tomato.*curl/i],
  rekkrd: ['Could rearranging sleeves break your listening rut?', /tracks.*shuffle/i],
  rejoice: ['How can sunset prayer bring a moment of stillness at year end?', /child.*bedtime prayer/i],
  frontageiq: ['Does the parcel have road access and utilities?', /grading bid.*north forsyth/i],
  '247-morning-brief': ['Will traffic alerts and weather delay your commute?', /speak.*alpharetta/i],
  'sweetwater-technology': ['Where do new leads get lost between intake and the inbox?', /tape measure.*photo/i],
  pera: ['What were the rules of your childhood games?', /dance.*lead/i],
};

function context(brand) {
  const originals = pack.filter(row => row.brand === brand);
  const recent = originals.flatMap(row => [row.question + ' ' + row.answer, row.instagram].filter(Boolean)
    .map(caption => ({ question: row.question, statement: row.card.statement, caption, url: null })));
  return { brand, sources: originals.map(row => row.source), recent };
}

function checkText(text, min, max) {
  assert.equal(typeof text, 'string');
  assert.ok(text.length >= min && text.length <= max, text);
  assert.equal(text.trim(), text);
  assert.doesNotMatch(text, /[0-9#@\n]|https?:|www\.|\b(?:guaranteed|testimonial|breaking|regulation|FDA|USDA|today|tomorrow|yesterday)\b/i);
}

test('each brand has distinct evergreen candidates with exact channel limits and a matching pinned reference', () => {
  const questions = new Set(pack.map(row => row.question));
  for (const brand of brands) {
    const title = fallbackSource(brand);
    assert.ok(pack.some(row => row.brand === brand && row.source.title === title && row.source.evidence.trim()));
    for (const day of days) {
      const draft = backupDraft(brand, day);
      assert.ok(draft, brand);
      checkText(draft.question, 30, 105);
      assert.match(draft.question, /^[^?]+\?$/);
      checkText(draft.answer, 140, 330);
      checkText(draft.headline, 10, 38);
      assert.ok(!questions.has(draft.question), draft.question);
      questions.add(draft.question);
      const hasInstagram = BRANDS.includes(brand);
      assert.deepEqual(Object.keys(draft).sort(), hasInstagram
        ? ['answer', 'headline', 'instagram', 'question'] : ['answer', 'headline', 'question']);
      if (hasInstagram) {
        checkText(draft.instagram, 85, 190);
        assert.notEqual(draft.answer, draft.instagram);
      }
    }
  }
});

test('the December 31 rotation opens with a distinct topic for every brand, even after both earlier batches', () => {
  const alternatives = new Set();
  for (const brand of brands) {
    const [question, subject] = earlier[brand];
    const ctx = context(brand);
    ctx.recent.push({ question, caption: question, statement: '', url: null });
    const options = backupOptions(brand, reviewDay);
    assert.equal(options.length, 5);
    assert.deepEqual(options[0], backupDraft(brand, reviewDay));
    assert.match(options[0].question, subject);
    for (const candidate of options) {
      assert.deepEqual(validateCopy(candidate, ctx), candidate, candidate.question);
      assert.ok(!alternatives.has(candidate.question));
      alternatives.add(candidate.question);
    }
    assert.deepEqual(backupOptions(brand, '2027-01-01'), [...options.slice(1), options[0]]);
    assert.deepEqual(backupOptions(brand, '2026-12-30'), [options.at(-1), ...options.slice(0, -1)]);
    options[1].answer = 'edited';
    assert.notEqual(backupOptions(brand, reviewDay)[1].answer, 'edited');
  }
});

test('the shared editorial gate accepts the candidates alongside the original pack and rejects replay', () => {
  const rows = [...pack];
  for (const brand of brands) {
    const ctx = context(brand);
    const reference = pack.find(row => row.brand === brand && row.source.title === fallbackSource(brand));
    let position = pack.filter(row => row.brand === brand).length;
    for (const day of days) {
      const candidate = backupDraft(brand, day);
      assert.deepEqual(validateCopy(candidate, ctx), candidate);
      const { headline, ...draft } = candidate;
      ctx.recent.push({ question: draft.question, statement: headline, caption: draft.answer, url: null });
      assert.equal(validateCopy(candidate, ctx), null);
      rows.push({ brand, position: ++position, topicId: 'topic_' + brand + '_fresh_' + day,
        ...draft, source: reference.source, card: { ...reference.card, statement: headline } });
    }
  }
  assert.doesNotThrow(() => validateTopics(rows));
  const last = rows.at(-1);
  assert.throws(() => validateTopics([...rows, { ...last, position: last.position + 1, topicId: last.topicId + '_retry' }]),
    /Duplicate topic/);
});

test('a valid model draft wins and a failed call needs eligible evidence and unused copy', async () => {
  const day = days[0];
  const ctx = context('pera');
  const modelDraft = { question: 'What used to happen on the walk to the mailbox?',
    answer: 'Ask who usually carried the key. If a letter comes to mind, let the storyteller decide how much of it to share.',
    headline: 'A walk to the mailbox.' };
  const run = (brand, fetchFn) => generate({ day, runId: crypto.randomUUID(), brands: [brand] }, {
    fetchFn, key: 'fixture', reserve: async () => true, discover: async () => null, now: () => new Date(day),
  });
  const fresh = await run(ctx, async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(modelDraft) }] } }],
  }));
  assert.equal(fresh.topics[0].question, modelDraft.question);

  const unavailable = async () => new Response(null, { status: 503 });
  const backup = await run(ctx, unavailable);
  assert.equal(backup.usage.calls, 1);
  assert.equal(backup.topics[0].question, backupDraft('pera', day).question);
  assert.equal(backup.topics[0].source.title, fallbackSource('pera'));
  assert.match(backup.topics[0].source.evidence, /fallback/i);
  const withoutEvidence = ctx.sources.filter(s => s.title !== fallbackSource('pera'));
  const options = backupOptions('pera', day);
  const history = options.map(d => ({ question: d.question, statement: d.headline, caption: d.answer, url: null }));
  for (let used = 1; used < options.length; used++) {
    const alternative = await run({ ...ctx, recent: history.slice(0, used) }, unavailable);
    assert.equal(alternative.topics[0].question, options[used].question);
    assert.equal(alternative.usage.calls, 1);
  }
  for (const patch of [{ sources: withoutEvidence }, { recent: history }]) {
    const held = await run({ ...ctx, ...patch }, unavailable);
    assert.deepEqual(held.topics, []);
    assert.deepEqual(held.issues, ['pera']);
  }
});

test('selection is stable per calendar day and never borrows another brand or accepts a malformed date', () => {
  for (const brand of brands) {
    const a = backupDraft(brand, days[0]);
    const b = backupDraft(brand, days[0]);
    assert.deepEqual(a, b);
    a.answer = 'edited';
    assert.deepEqual(backupDraft(brand, days[0]), b);
  }
  for (const brand of ['pera-home', 'Pera', 'frontage-iq', 'constructor', '__proto__', '']) {
    assert.equal(backupDraft(brand, days[0]), null);
    assert.deepEqual(backupOptions(brand, days[0]), []);
    assert.equal(fallbackSource(brand), '');
  }
  for (const day of ['', '2027-02-29', '2028-13-01', '2028-01-32', '2028-1-1', '2028-01-01T00:00:00Z']) {
    assert.equal(backupDraft(brands[0], day), null);
    assert.deepEqual(backupOptions(brands[0], day), []);
  }
});
