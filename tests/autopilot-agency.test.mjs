import assert from 'node:assert/strict';
import test from 'node:test';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import { runAgency } from '../supabase/functions/autopilot-discovery/agency.ts';
import { backupOptions } from '../supabase/functions/autopilot-discovery/backup.ts';
import { catalogue } from '../supabase/functions/autopilot-discovery/catalogue.ts';

const sources = sourcePack();
const day = '2026-12-31';
const stages = ['ideas', 'judges', 'writing', 'director', 'art', 'editor'];
const history = (day, question, statement = 'A previous post') => ({
  day, question, statement, caption: question, url: null, art: 'shelf',
});

// The approved backups are safe stand-ins for provider output. The actual agency
// never substitutes a backup for a failed vote or a missing editor.
function studio(brand = 'rekkrd', steps = 6) {
  const ctx = { brand, recent: [], sources: sources.filter(r => r.brand === brand).map(r => r.source) };
  const art = catalogue[brand].map(([id, description]) => ({ id, description }));
  const calls = [];
  const ids = [1, 2, 3, 4, 5];
  const drafts = structuredClone(backupOptions(brand, day).slice(0, 3));
  if (brand === 'rejoice') drafts[1].instagram += ' Offer that prayer to God.';
  const replies = {
    ideas: { ideas: ids.map(source => ({ theme: 'Independent angle ' + source, source: source % 3 + 1 })) },
    judges: { votes: ids.map(id => ({
      id, audience: 90, brand: id === 3 ? 99 : 90, originality: 90, fresh: true,
      supported: true, reason: 'Fits the audience and has a clear takeaway.',
    })).reverse() },
    writing: { drafts },
    director: { votes: [3, 1, 2].map(id => ({
      id, hook: id === 2 ? 99 : 90, voice: 90, value: 89, supported: true, onBrief: true,
      reason: 'Names one action the reader can try.', ...(steps === 5 ? { art: art[0].id } : {}),
    })) },
    art: { art: art[0].id },
    editor: {
      grounded: true, fresh: true, voice: true, visual: true, useSignal: false,
      reason: 'The headline fits the evidence and creative.',
    },
  };
  const input = {
    ctx, day, steps, art, signal: null,
    ask: async (stage, instruction, data, schema) => {
      calls.push({ stage, instruction, data, schema });
      return replies[stage];
    },
  };
  return { input, replies, calls, run: () => runAgency(input) };
}

test('all seven brands complete 5 pitches → judged theme → 3 executions → judged artwork and independent final review', async () => {
  for (const brand of Object.keys(catalogue)) {
    const { replies, calls, run } = studio(brand);
    const result = await run();
    assert.ok(result.trace, brand + ': ' + result.hold);
    assert.deepEqual(calls.map(c => c.stage), stages);
    const { trace, copy, ref } = result;
    assert.equal(trace.ideas.length, 5);
    assert.equal(trace.idea, 2);
    assert.equal(trace.drafts.length, 3);
    assert.equal(trace.draft, 1);
    assert.deepEqual(trace.drafts[1].scores, [99, 90, 89]);
    assert.equal(trace.score, 93);
    assert.deepEqual(copy, replies.writing.drafts[1]);
    assert.equal(!!copy.instagram, ['atlurbanfarms', 'rekkrd', 'rejoice'].includes(brand));
    assert.equal(calls[2].data.theme, replies.ideas.ideas[2].theme);
    assert.equal(calls[2].data.source.evidence, ref.evidence);
    assert.equal(calls[5].data.artwork.id, trace.art);
    assert.deepEqual(calls[5].data.copy, copy);
    assert.ok(!JSON.stringify(calls[5]).includes(trace.drafts[1].reason));
    assert.doesNotMatch(calls.map(c => c.instruction).join(' '), /penciled sleeve date|changed appointment|damp pot rim|which entrance/i);
  }
});

test('comparison shares art direction with the creative vote and keeps a fresh editor call', async () => {
  const { calls, input, replies, run } = studio('rekkrd', 5);
  input.signal = { detail: 'The public feed mentions vinyl.', url: 'https://craftrecordings.com/blogs/news/vinyl' };
  replies.director.votes.find(v => v.id === 2).art = 'type';
  const result = await run();
  assert.equal(result.trace.art, 'type');
  assert.equal(result.useSignal, false);
  assert.deepEqual(calls.map(c => c.stage), stages.filter(s => s !== 'art'));
  assert.equal(calls.at(-1).data.artwork.id, 'type');
});

test('the winning feature, both captions and a week without demos gate the real screen', async () => {
  async function run({ last, title = 'The wantlist', otherCaption, wrongPath, wrongArt } = {}) {
    const { input, calls, replies, run } = studio();
    input.day = '2027-01-10';
    const source = input.ctx.sources.find(r => r.title === title);
    input.ctx.sources = [{ ...source, path: wrongPath ?? source.path }];
    for (const idea of replies.ideas.ideas) idea.source = 1;
    if (last) input.ctx.recent = [
      ...['needle', 'shelf', 'cleaning'].map((art, i) => ({ ...history('2027-01-09', 'Past subject ' + i), art })),
      { ...history(last, 'Which amp do you use?'), art: 'screen-gear' },
    ];
    replies.writing.drafts[1] = {
      question: 'What keeps you hunting for a particular pressing?',
      answer: 'Check your wantlist against the label before heading to the counter. If the pressing differs, keep the entry for your next trip.',
      instagram: otherCaption ?? 'Found a near match in the bins? Leave that record on the wantlist until you find your pressing.',
      headline: 'A near match in the bin',
    };
    replies.art.art = wrongArt ?? 'screen-wantlist';
    const result = await run();
    const stage = calls.find(c => c.stage === 'art');
    assert.ok(stage, result.hold);
    const ids = stage.data.options.map(o => o.id);
    assert.deepEqual(ids, stage.schema.properties.art.enum);
    return { result, screens: ids.filter(id => id.startsWith('screen-')), calls };
  }
  const win = await run({ last: '2027-01-02' });
  assert.deepEqual(win.screens, ['screen-wantlist']);
  assert.equal(win.result.trace?.art, 'screen-wantlist', win.result.hold);
  assert.equal(win.calls.at(-1).data.artwork.id, 'screen-wantlist');
  assert.match(win.calls[0].instruction, /walkthrough/);
  for (const change of [
    { last: '2027-01-03' }, { title: 'Signal chain' }, { wrongPath: 'crowe_collection@abcdef0/Other.tsx:5' },
    { otherCaption: 'Crate digging on Saturday? Pack a tote and take the longer way home.' },
  ]) {
    const blocked = await run(change);
    assert.deepEqual(blocked.screens, []);
    assert.match(blocked.result.hold, /outside the approved brand library/);
  }
  assert.match((await run({ wrongArt: 'screen-notes' })).result.hold, /outside the approved brand library/);
});

test('block repeated lessons, deduplicate paired history and make seven days inclusive', async () => {
  const { calls, input, replies, run } = studio();
  const prior = history('2026-12-24', 'How do you refresh the usual stack of records?');
  input.ctx.recent.push(prior, { ...prior, caption: 'Pull another album.' },
    history('2026-12-23', 'Where do the credits go?', 'Earlier this month'),
    history('2026-11-30', 'When did you get this LP?', 'Outside this month'));
  replies.ideas.ideas[2].theme = 'Reorganize shelves to rediscover forgotten vinyl';
  const result = await run();
  assert.equal(result.trace.ideas[2].eligible, false);
  assert.equal(result.trace.idea, 0);
  assert.equal(calls[1].data.lastWeek.length, 1);
  assert.ok(calls[1].data.lastWeek[0].includes(prior.question));
  assert.deepEqual(calls[1].data.lastMonth, ['Earlier this month']);
  assert.deepEqual(calls[4].data.recentArt, ['shelf']);
  assert.deepEqual(calls[5].data.lastWeek, calls[1].data.lastWeek);
});

test('scores cannot override votes against evidence, freshness or channel fit', async () => {
  for (const [stage, key] of [['judges', 'fresh'], ['judges', 'supported'], ['director', 'onBrief'], ['director', 'supported']]) {
    const { calls, replies, run } = studio();
    for (const vote of replies[stage].votes) vote[key] = false;
    assert.ok((await run()).hold);
    assert.equal(calls.at(-1).stage, stage);
  }
  for (const key of ['grounded', 'fresh', 'voice', 'visual']) {
    const { replies, run } = studio();
    replies.editor[key] = false;
    replies.editor.reason = 'Editorial mismatch.';
    assert.deepEqual(await run(), { hold: 'Editorial mismatch.' });
  }
});

test('fail closed on unbound sources, incomplete counts, forged or weak ballots, invalid artwork and unsafe metadata', async () => {
  for (const mutate of [
    r => r.ideas.ideas.pop(), r => r.ideas.ideas[0].source = 0,
    r => r.ideas.ideas[0].theme = 'Email test@example.org',
    r => r.judges.votes[0].id = 1, r => r.judges.votes[0].brand = 101,
    r => r.judges.votes.forEach(v => v.originality = 40),
    r => r.writing.drafts.pop(), r => r.director.votes[1].hook = '90',
    r => r.director.votes.forEach(v => v.voice = 65),
    r => r.art.art = 'kitchen',
    r => r.editor.reason = 'Email test@example.org',
    r => r.editor.grounded = 'true',
  ]) {
    const { replies, run } = studio();
    mutate(replies);
    const result = await run();
    assert.ok(result.hold, String(mutate));
    assert.doesNotMatch(JSON.stringify(result), /example\.org/);
  }
});

test('a failed candidate is removed before judging without losing its safe siblings', async () => {
  for (const issue of ['test@example.org', 'Pera Home', 'our customers', 'Atlanta seedling tray']) {
    const { replies, run, calls } = studio();
    replies.writing.drafts[1].instagram += ' ' + issue;
    const result = await run();
    assert.ok(result.trace);
    assert.equal(result.trace.drafts[1].eligible, false);
    assert.equal(result.trace.draft, 0);
    assert.deepEqual(calls[3].data.candidates[1], { id: 2, excluded: true });
    assert.ok(!JSON.stringify(result).includes(issue));
  }
});

test('a distinct Pera Home branch cannot request a Pera prompt', async () => {
  const { calls, input, run } = studio('pera');
  input.ctx.brand = 'pera-home';
  assert.ok((await run()).hold);
  assert.equal(calls.length, 0);
});

test('a Rejoice caption must still connect to faith when read apart from Facebook', async () => {
  const { run, replies } = studio('rejoice');
  replies.writing.drafts[1].instagram = 'Pause between your tasks and take a breath before starting again.';
  const result = await run();
  assert.equal(result.trace.drafts[1].eligible, false);
  assert.match(result.copy.instagram, /pray/i);
});

test('an entire set of repeated proposals or repeated answers cannot win on scores alone', async () => {
  for (const stage of ['ideas', 'writing']) {
    const { calls, run, replies } = studio();
    const variants = stage === 'ideas' ? replies.ideas.ideas : replies.writing.drafts;
    const key = stage === 'ideas' ? 'theme' : 'answer';
    for (const variant of variants) variant[key] = variants[0][key].toUpperCase();
    assert.ok((await run()).hold);
    assert.equal(calls.at(-1).stage, stage);
  }
});

test('full library plus 90 days of history fit the request cap without omitting the last week', async () => {
  for (const brand of Object.keys(catalogue)) {
    const { run, input, calls, replies } = studio(brand, 5);
    input.signal = { detail: 'Local context. '.repeat(20), url: 'unused' };
    for (const idea of replies.ideas.ideas) idea.theme += ' with a distinct takeaway'.repeat(4);
    for (let age = 0; age < 90; age++) {
      const past = new Date(Date.parse(day) - age * 86400000).toISOString().slice(0, 10);
      for (const slot of ['early', 'late']) {
        const question = 'What matters to the reader '.repeat(4) + age + ' ' + slot + '?';
        const row = history(past, question, 'A specific headline from the earlier review ' + age);
        row.caption = question + '\n\n' + 'Synthetic reader takeaway. '.repeat(9);
        input.ctx.recent.push(row);
      }
    }
    const result = await run();
    assert.ok(result.trace, brand + ': ' + result.hold);
    assert.equal(calls[1].data.lastWeek.length, 16);
    for (const { stage, instruction, data, schema } of calls) {
      const envelope = {
        systemInstruction: { parts: [{ text: instruction }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify(data) }] }],
        generationConfig: { temperature: .88, maxOutputTokens: 1450, responseMimeType: 'application/json', responseSchema: schema },
      };
      const bytes = Buffer.byteLength(JSON.stringify(envelope));
      assert.ok(bytes <= 11264, brand + ' ' + stage + ' ' + bytes);
    }
  }
});
