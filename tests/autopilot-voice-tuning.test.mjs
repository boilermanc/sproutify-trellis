import assert from 'node:assert/strict';
import test from 'node:test';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import { runAgency } from '../supabase/functions/autopilot-discovery/agency.ts';

const cases = [
  {
    brand: 'pera', source: 'In their own voice', cue: /storyteller decides/i, leak: /test copy/i,
    weak: {
      question: 'How should I signal that I am ready to record your family story?',
      answer: 'Once I give the signal, start talking about the sounds of your childhood. I will save your story so the whole family can listen later.',
      headline: 'Ready for your story',
    },
    pick: {
      question: 'What sound do you remember from the walk home?',
      answer: 'Take your time. If a sound comes to mind and you feel like telling me more, I’d love to hear where you first heard it. We can leave it there, too.',
      headline: 'The walk home',
    },
  },
  {
    brand: 'sweetwater-technology', source: 'How the work moves', cue: /test copy/i, leak: /storyteller decides/i,
    weak: {
      question: 'How can you improve your pricing workflow?',
      answer: 'Keep everyone aligned by clarifying your approval process. Assign responsibility for the quote so your team can focus on what matters.',
      headline: 'Keep your team aligned',
    },
    pick: {
      question: 'Would you book a job if the quote still showed the old price?',
      answer: 'Try a dry run with a fictional repair. Change the labor charge on a test copy and ask the scheduler to read back the approved total. If the numbers differ, stop before booking.',
      headline: 'Two prices for one repair',
    },
  },
];

// The model votes here are fixtures. Even perfect marks elsewhere must not
// rescue a failed voice check or mask the wrong brief reaching the editor.
for (const { brand, source, cue, leak, weak, pick } of cases) {
  test(brand + ' carries the same voice standard through selection and editing', async () => {
    const ref = sourcePack().find(row => row.brand === brand && row.source.title === source).source;
    const ids = [1, 2, 3, 4, 5];
    const replies = {
      ideas: { ideas: ids.map(id => ({ theme: 'Angle ' + id, source: 1 })) },
      judges: { votes: ids.map(id => ({
        id, brand: 90, audience: 90, originality: 90, supported: true, fresh: true, reason: 'Fits the evidence.',
      })) },
      writing: { drafts: [weak, pick, pick] },
      director: { votes: [64, 85, 85].map((voice, i) => ({
        id: i + 1, hook: i === 0 ? 100 : 85, voice, value: i === 0 ? 100 : 85,
        onBrief: true, supported: true, reason: 'Voice assessed.',
      })) },
      art: { art: 'type' },
      editor: { grounded: true, fresh: true, voice: true, visual: true, useSignal: false, reason: 'Fits.' },
    };
    const result = await runAgency({
      ctx: { brand, sources: [ref], recent: [] }, day: '2027-01-01', art: [], signal: null, steps: 6,
      async ask(stage, instruction, data) {
        assert.match(instruction, cue);
        assert.doesNotMatch(instruction, leak);
        if (stage === 'director') {
          assert.match(instruction, /voice below 65/);
          assert.equal(data.candidates[0].question, weak.question);
        }
        if (stage === 'editor') {
          assert.match(instruction, /voice false/);
          assert.deepEqual(data.copy, pick);
        }
        return replies[stage];
      },
    });
    assert.deepEqual(result.copy, pick, result.hold);
    assert.equal(result.trace.score, 85);
    assert.equal(result.trace.drafts[0].eligible, false);
  });
}
