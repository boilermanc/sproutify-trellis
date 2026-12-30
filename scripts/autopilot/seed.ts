// Run only on a trusted release machine. This module never connects to a
// database. Its bounded source pack is separate from the public Vite schema.
import { BRANDS, type Creative } from '../../services/autopilot/types.ts';
import { editorialPairs, review, similar } from '../../services/autopilot/content.ts';
import { expansionIdeas } from '../../services/autopilot/expansion.ts';
import { editorialCardSchema, isBrandEvidence, REVIEW_BRANDS } from '../../services/autopilot/review.ts';
import type { CardConcept, CardPalette } from '../../types.ts';

const palettes: Record<keyof typeof expansionIdeas, CardPalette> = {
  frontageiq: { bg1:'#0e2d33', bg2:'#1a4744', text:'#f4efdb', muted:'#deecdf', accent:'#f6c86e' },
  '247-morning-brief': { bg1:'#fcf5e6', bg2:'#f8e3bb', text:'#192958', muted:'#314866', accent:'#a33812' },
  'sweetwater-technology': { bg1:'#13244a', bg2:'#0d4362', text:'#f0fcff', muted:'#c5e5f7', accent:'#72e4dd' },
  pera: { bg1:'#fbe7db', bg2:'#f0c7b5', text:'#44211e', muted:'#643735', accent:'#933622' },
};
type Topic = {
  brand: string; position: number; topicId: string; question: string;
  source: Creative['source']; answer: string; instagram?: string;
  card: Omit<CardConcept, 'id' | 'caption'>;
};

export function validateTopics(rows: Topic[]) {
  for (const [index, row] of rows.entries()) {
    const { brand, source, question, answer, instagram, card } = row;
    const prior = rows.slice(0, index).filter(other => other.brand === brand);
    const copy = [question, answer, instagram ?? '', card.statement].join(' ');
    if (!Object.hasOwn(REVIEW_BRANDS, brand) || !row.topicId.startsWith('topic_' + brand + '_')
      || row.position !== prior.length + 1
      || !isBrandEvidence(brand, source.path) || !editorialCardSchema.safeParse(card).success
      || question.length + 2 + answer.length > 5000
      || !source.evidence.trim() || !source.title.trim() || !question.endsWith('?') || answer.trim().length < 40
      || BRANDS.some(b => b === brand) !== !!instagram
      || (instagram && (instagram.length > 2200 || instagram === answer))
      || !card.statement?.trim() || card.eyebrow !== source.title || card.logoText !== REVIEW_BRANDS[brand]
      || /https?:|\b(breaking news|as of today|guaranteed|testimonials?|FDA|USDA|regulations?)\b/i.test(copy)) {
      throw new Error('Check editorial evidence or format for ' + row.topicId);
    }
    if (prior.some(p => p.topicId === row.topicId || similar(p.question, question)
      || similar(p.answer, answer) || (instagram && p.instagram && similar(p.instagram, instagram))
      || card.statement === p.card.statement)) throw new Error('Duplicate topic ' + row.topicId);
  }
  return rows;
}

export function sourcePack(): Topic[] {
  const rows: Topic[] = [];
  for (const brand of BRANDS) {
    const previous: Creative[] = [];
    const pairs = editorialPairs(brand);
    // Launch with a listening exercise for collectors.
    const first = pairs.findIndex(p => p.facebook.topicId === 'topic_rekkrd_weeknight');
    if (first > 0) pairs.unshift(...pairs.splice(first, 1));
    pairs.forEach(({ facebook, instagram, answer }, i) => {
      for (const output of [facebook, instagram]) {
        if (review(output, previous).length) throw new Error('Source review failed for ' + output.topicId);
        previous.push(output);
      }
      const { id, caption, ...card } = facebook.card;
      rows.push({ brand, position: i + 1, topicId: facebook.topicId, question: facebook.question,
        source: facebook.source, answer, instagram: instagram.caption, card });
    });
  }
  for (const brand of Object.keys(expansionIdeas) as (keyof typeof expansionIdeas)[]) {
    expansionIdeas[brand].forEach(({ id, question, answer, source, headline }, i) => {
      rows.push({ brand, position: i + 1, topicId: 'topic_' + brand + '_' + id, question, source, answer,
        card: { template: 'statement', statement: headline, eyebrow: source.title,
          logoText: REVIEW_BRANDS[brand], palette: palettes[brand],
          fonts: { display: 'Georgia', label: brand === 'frontageiq' ? 'Consolas' : 'Segoe UI' } } });
    });
  }
  return validateTopics(rows);
}

export function seedSql() {
  const pack = JSON.stringify(sourcePack());
  if (pack.includes('$sources$') || pack.includes('$install$')) throw new Error('Unexpected pack delimiter');
  // Never replace a live catalog or alter any decision on retry.
  return `DO $install$
DECLARE pack CONSTANT jsonb := $sources$${pack}$sources$::jsonb;
BEGIN
  INSERT INTO private.autopilot_sources(content) VALUES (pack) ON CONFLICT DO NOTHING;
  IF NOT EXISTS (SELECT FROM private.autopilot_sources WHERE singleton AND content = pack) THEN
    RAISE EXCEPTION 'A different editorial pack is already installed';
  END IF;
  PERFORM private.autopilot_prepare();
END;
$install$;`;
}
