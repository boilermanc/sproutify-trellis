import assert from 'node:assert/strict';
import test from 'node:test';
import { sourcePack, validateTopics } from '../scripts/autopilot/seed.ts';
import { REVIEW_BRANDS } from '../services/autopilot/review.ts';
import { BRANDS } from '../services/autopilot/types.ts';
import { backupDraft, fallbackSource } from '../supabase/functions/autopilot-discovery/backup.ts';
import { generate, validateCopy } from '../supabase/functions/autopilot-discovery/writer.ts';

const pack = sourcePack();
const brands = Object.keys(REVIEW_BRANDS);
const days = ['2028-02-28', '2028-02-29', '2028-03-01', '2028-03-02'];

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
      checkText(draft.question, 30, 115);
      assert.ok(draft.question.endsWith('?'));
      checkText(draft.answer, 110, 370);
      checkText(draft.headline, 8, 45);
      assert.ok(!questions.has(draft.question), draft.question);
      questions.add(draft.question);
      const hasInstagram = BRANDS.includes(brand);
      assert.deepEqual(Object.keys(draft).sort(), hasInstagram
        ? ['answer', 'headline', 'instagram', 'question'] : ['answer', 'headline', 'question']);
      if (hasInstagram) {
        checkText(draft.instagram, 70, 230);
        assert.notEqual(draft.answer, draft.instagram);
      }
    }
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
  const previous = { question: backup.topics[0].question, statement: backup.topics[0].headline,
    caption: backup.topics[0].answer, url: null };
  for (const patch of [{ sources: withoutEvidence }, { recent: [previous] }]) {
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
    assert.equal(fallbackSource(brand), '');
  }
  for (const day of ['', '2027-02-29', '2028-13-01', '2028-01-32', '2028-1-1', '2028-01-01T00:00:00Z']) {
    assert.equal(backupDraft(brands[0], day), null);
  }
});
