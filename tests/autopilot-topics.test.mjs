import assert from 'node:assert/strict';
import test from 'node:test';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import { backupOptions } from '../supabase/functions/autopilot-discovery/backup.ts';
import { repeatsTopic, topicKeys } from '../supabase/functions/autopilot-discovery/topics.ts';

const pack = sourcePack();
const copy = row => [row.question, row.answer, row.headline ?? row.card.statement, row.instagram].join(' ');
const library = brand => pack.filter(row => row.brand === brand).map(copy);

// Observed question, a different way of teaching the same idea, then a
// neighboring subject that should remain eligible for this brand.
const examples = [
  ['atlurbanfarms', 'How can you determine if your garden bed receives enough consistent light?',
    'Push a stake into each corner and mark the moving shadows during the day.',
    'Set a stake at each end of the bed and mark row spacing for seedlings.'],
  ['rekkrd', 'How do you organize your shelves to spark fresh listening habits?',
    'Rearrange the sleeves on your shelf to refresh your spins. Pick another record outside the usual rotation.',
    'Take the same sleeve down again. Which player is named in the credits for that track?'],
  ['247-morning-brief', 'Is your evening commute clear of delays near the city center?',
    'Check local traffic alerts for blocked lanes before leaving work.',
    'Are you driving across town to a meeting? Check how to sign up to speak.'],
  ['rejoice', 'How can silence become a place of deep rest before the coming year ends?',
    'Could a little stillness help you slow down and find peace tonight?',
    'In a quiet moment, tell a friend about a small joy from your morning.'],
  ['frontageiq', 'How do you evaluate potential access and utility constraints before purchasing a parcel?',
    'Trace the driveway on the lot sketch. Where could power and sewer lines enter?',
    'Before purchasing a lot, confirm whether you can choose your own builder.'],
  ['sweetwater-technology', 'Is your current intake process losing potential leads before they ever reach your inbox?',
    'Follow a test inquiry from the contact form. Who receives the notification?',
    'Ask your assistant to flag missing deadlines in the meeting notes for the sales team.'],
  ['pera', 'How did your favorite childhood game change when you played with different friends?',
    'Who invented the playground rules for tag at recess?',
    'Look at a photo from childhood. Ask your friends what happened after the shutter clicked.'],
];

for (const [brand, question, paraphrase, neighbor] of examples) {
  test(brand + ' distinguishes a repeated exercise from a related subject', () => {
    const keys = topicKeys(brand, question);
    assert.equal(keys.length, 1);
    assert.ok(keys[0].length < 40);
    assert.ok(repeatsTopic(brand, paraphrase, [neighbor, question]));
    assert.ok(repeatsTopic(brand, question, [paraphrase.toUpperCase()]));
    assert.equal(repeatsTopic(brand, neighbor, [question, paraphrase]), false);
  });
}

test('only three questions repeat the first library draft across the seven brands', () => {
  const repeats = examples.filter(([brand, question]) => repeatsTopic(brand, question, [library(brand)[0]]));
  assert.deepEqual(repeats.map(([brand]) => brand), ['atlurbanfarms', 'rekkrd', '247-morning-brief']);
  for (const [brand] of examples) assert.equal(topicKeys(brand, library(brand)[0]).length, 1, brand);
});

test('sunset prayer, joyful news and a child leading bedtime prayer are distinct', () => {
  const sunset = 'When the sun sets, can you pause for a prayer?';
  const bedtime = 'Let a child lead your bedtime prayer.';
  assert.ok(repeatsTopic('rejoice', 'What would you say to God at dusk?', [sunset]));
  assert.equal(repeatsTopic('rejoice', sunset, [library('rejoice')[0], bedtime]), false);
  assert.equal(repeatsTopic('rejoice', bedtime, ['Pray for a child on their first day of school.']), false);
});

test('topic evidence must belong to one draft and one exact brand', () => {
  const interest = 'Could a single meeting be missing a due date?';
  assert.equal(repeatsTopic('sweetwater-technology', interest, ['Schedule a meeting.', 'A missing form field.']), false);
  assert.deepEqual(topicKeys('pera', 'Picture the house after your cousins fell asleep.'), []);
  for (const brand of ['pera-home', 'Pera', 'toString', '__proto__', '']) {
    assert.deepEqual(topicKeys(brand, 'Do you remember the rules of a childhood game?'), []);
  }
  assert.deepEqual(topicKeys('rekkrd', 'The shelf holds a record in its sleeve.'), []);
  assert.deepEqual(topicKeys('rejoice', 'What is on your heart as you pray?'), []);
});

test('each brand’s editorial alternatives remain eligible beside its whole library', () => {
  for (const [brand, observed] of examples) {
    const history = [...library(brand), observed];
    const options = backupOptions(brand, '2026-12-31');
    assert.ok(options.length > 0);
    for (const option of options) {
      const candidate = copy(option);
      assert.equal(repeatsTopic(brand, candidate, history), false, option.question);
      history.push(candidate);
    }
  }
});
