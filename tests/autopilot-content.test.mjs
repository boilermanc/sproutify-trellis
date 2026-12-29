import assert from 'node:assert/strict';
import test from 'node:test';
import { generate, review } from '../services/autopilot/content.ts';
import { getBrandCardStyle } from '../services/brandCardStyles.ts';

const profiles = {
  atlurbanfarms: ['ATL Urban Farms', 'atlurbanfarms'],
  rekkrd: ['Rekkrd', 'crowe_collection'],
  rejoice: ['Rejoice', 'lets_rejoice_website'],
};
const date = offset => new Date(Date.UTC(2026, 11, 29 + offset)).toISOString().slice(0, 10);

for (const [brand, [name, repo]] of Object.entries(profiles)) {
  test(`${name} has a complete week of distinct paired outputs with scoped evidence`, () => {
    const previous = [];
    for (let day = 0; day < 7; day++) {
      for (let slot = 0; slot < 3; slot++) {
        const fb = generate(brand, 'facebook', date(day), slot);
        const ig = generate(brand, 'instagram', date(day), slot);
        assert.equal(fb.topicId, ig.topicId);
        assert.equal(fb.question, ig.question);
        assert.match(fb.question, /\?$/);
        assert.ok(fb.caption.startsWith(fb.question + '\n\n'));
        assert.ok(!fb.caption.includes(ig.caption));
        assert.ok(ig.caption.length >= 50 && ig.caption.length <= 2200);
        assert.equal(ig.card.caption, ig.caption);
        assert.equal(ig.card.logoText, name);
        assert.ok(ig.card.statement.length <= 36 && ig.card.eyebrow.length <= 20);
        assert.equal(ig.card.backgroundUrl, undefined);
        assert.equal(fb.source.path.split('@')[0], repo);
        assert.match(fb.source.path, /@[\da-f]{7,40}\/.+\.tsx:\d+/);
        assert.deepEqual(fb.source, ig.source);
        for (const output of [fb, ig]) {
          assert.deepEqual(review(JSON.parse(JSON.stringify(output)), previous), []);
          previous.push(output);
        }
      }
    }
    assert.equal(new Set(previous.map(row => row.question)).size, 21);
    assert.equal(new Set(previous.map(row => row.card.statement)).size, 21);
    const defaultTopics = Array.from({ length: 21 }, (_, d) => generate(brand, 'instagram', date(d), 0).topicId);
    assert.deepEqual(new Set(defaultTopics), new Set(previous.map(row => row.topicId)));
  });
}

test('Rekkrd uses an allowed template and the locked Card Studio colors', () => {
  const { card } = generate('rekkrd', 'instagram', date(0), 0);
  const { palettePolicy, templatePolicy } = getBrandCardStyle('rekkrd');
  assert.ok(templatePolicy.allowed.includes(card.template));
  for (const key of ['bg1', 'bg2', 'accent', 'muted', 'text']) assert.equal(card.palette[key], palettePolicy[key]);
});

test('unknown or changed copy, sources, identities and media stop in review', () => {
  const draft = generate('rejoice', 'instagram', date(0), 0);
  const other = generate('rekkrd', 'instagram', date(0), 0);
  const held = changes => review({ ...draft, ...changes }, []).join(' ');
  assert.match(held({ caption: 'Breaking news. New USDA regulation approved.' }), /regulatory or news/);
  assert.match(held({ card: { ...draft.card, statement: 'A customer says it changed everything.' } }), /testimonial/);
  assert.match(held({ caption: 'Invented feature text without warning keywords' }), /differs/);
  assert.match(held({ source: other.source }), /evidence/);
  assert.match(held({ source: null }), /evidence/);
  assert.match(held({ brand: 'rekkrd' }), /brand/);
  assert.match(held({ card: { ...draft.card, backgroundUrl: 'third-party.png' } }), /artwork/);
  assert.match(held({ channel: 'facebook' }), /differs/);
  draft.card.palette.text = 'red';
  draft.source.evidence = 'Invented';
  assert.ok(review(draft, []).length);
  assert.deepEqual(review(generate('rejoice', 'instagram', date(0), 0), []), []);
});

test('minor wording and punctuation edits do not defeat the duplicate gate', () => {
  const draft = generate('atlurbanfarms', 'facebook', date(0), 0);
  const earlier = { ...draft, topicId: 'another', question: 'Different topic?', caption: draft.caption.toUpperCase() + ' Try it!' };
  assert.match(review(draft, [earlier]).join(' '), /near-duplicate/);
  assert.deepEqual(review(draft, [{ ...earlier, brand: 'rekkrd' }, { ...earlier, channel: 'instagram' }]), []);
});

test('inputs must resolve to the local pilot and an actual calendar day', () => {
  for (const args of [['unknown', 'facebook', date(0), 0], ['rejoice', 'x', date(0), 0],
    ['rekkrd', 'facebook', '2026-02-30', 0], ['rekkrd', 'instagram', date(0), 3]]) {
    assert.throws(() => generate(...args), /Invalid/);
  }
});
