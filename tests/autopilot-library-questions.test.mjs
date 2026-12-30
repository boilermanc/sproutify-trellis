import assert from 'node:assert/strict';
import test from 'node:test';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import {
  libraryQuestions,
  libraryWordSets,
} from '../supabase/functions/autopilot-discovery/library-questions.ts';
import { validateCopy } from '../supabase/functions/autopilot-discovery/writer.ts';
import { backupDraft } from '../supabase/functions/autopilot-discovery/backup.ts';
import { BRAND_SITES } from '../supabase/functions/autopilot-discovery/domains.ts';

test('Discovery reserves exactly the trusted library questions in fallback order for each brand', () => {
  const pack = sourcePack();
  assert.equal(pack.length, 147);
  assert.deepEqual(Object.keys(libraryQuestions).sort(), Object.keys(BRAND_SITES).sort());
  for (const [brand, questions] of Object.entries(libraryQuestions)) {
    const expected = pack.filter((row) => row.brand === brand).sort((a, b) => a.position - b.position);
    assert.equal(questions.length, 21, brand);
    assert.deepEqual(
      libraryWordSets[brand],
      expected.flatMap((row) =>
        [row.answer, row.instagram, row.card.statement].filter(Boolean).map((text) =>
          [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu))].sort().join(' ')
        )
      ),
    );
    assert.deepEqual(
      questions,
      expected.map((row) => row.question),
      'Refresh ' + brand + ' with node --experimental-strip-types scripts/autopilot/library-questions.ts',
    );
  }
});

test('a rewritten question cannot recycle any individual surface of a future library post', () => {
  const ctx = { brand: 'atlurbanfarms', recent: [], sources: [] };
  const copy = backupDraft(ctx.brand, '2026-12-31');
  const prior = sourcePack().find((t) => t.brand === ctx.brand && t.position === 2);
  assert.deepEqual(validateCopy(copy, ctx), copy);
  for (
    const patch of [{ answer: prior.answer }, { answer: prior.answer + ' Try it.' }, {
      instagram: prior.instagram,
    }, { headline: prior.card.statement }]
  ) {
    assert.equal(validateCopy({ ...copy, ...patch }, ctx), null);
  }
});
