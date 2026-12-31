import { BRAND_SITES } from '../../services/autopilot/discoverySources.ts';
import { walkthroughPreview } from '../../services/autopilot/frontage.ts';
import { REVIEW_BRANDS, snapshotSchema, type ReviewClient, type ReviewItem } from '../../services/autopilot/review.ts';
import { demos } from '../../supabase/functions/autopilot-discovery/catalogue.ts';

// Only the loopback preview imports these fixtures. No account, provider,
// production source pack or persistent local queue is needed.
type Example = [repo: string, art: string, morning: string, idea: string, headline: string, action: string, instagram?: string];
const examples: Record<string, Example> = {
  atlurbanfarms: ['atlurbanfarms', 'seedlings', 'Which seedling needs light?', 'Which tray did you sow first?',
    'The date on the tray', 'Read the date on each tray and compare the leaves that have emerged so far.',
    'Line up your seedling labels by date. Which tray surprised you?'],
  rekkrd: ['crowe_collection', 'headphones', 'Where do your record sleeves go?', 'What changes when you listen with headphones?',
    'Same record, second listen', 'Play one familiar track on speakers, then try headphones. Write down one sound you missed.',
    'Listen for the last instrument to fade out. Do you hear it twice?'],
  rejoice: ['lets_rejoice_website', 'table', 'How do you start a prayer?', 'Who would you invite to your table?',
    'An extra place', 'Think of one person you could share breakfast with and bring their name into prayer.',
    'Before breakfast, thank God for someone who once made room for you.'],
  frontageiq: ['landman', 'type', 'How much road frontage is shown?', 'Which parcel estimate depends on your layout?',
    'Change one assumption', 'Compare two concept sketches. Mark the assumption you would take to a local professional.'],
  '247-morning-brief': ['morning_brief', 'meeting', 'Is your commute clear?', 'Which meeting time belongs on your calendar?',
    'When does the meeting start?', 'Check the date at the top of the agenda. Distinguish the doors opening from the start time.'],
  'sweetwater-technology': ['sweetwater-technology', 'phone', 'Who receives the intake form?', 'Who owns a missed call?',
    'Follow the callback', 'Run a fictional call through your workflow. Check that one person can see the follow-up task.'],
  pera: ['lantern', 'kitchen', 'Which photo brings back a memory?', 'What was always in that mixing bowl?',
    'A kitchen story', 'Ask who made the recipe first and give them time to remember. Ask permission before recording.'],
};

const january: Record<string, Example> = {
  atlurbanfarms: ['atlurbanfarms', 'propagation', '', 'Which tray did you sow first?',
    'The date on the tray', 'Look at the date on each tray. What do you notice about the first leaves on each one?',
    'Line up your seedling labels by date. Which tray surprised you?'],
  rekkrd: ['crowe_collection', 'screen-spins', '', 'Which record keeps making its way back onto your turntable?',
    'Last night’s repeat spin', 'Look through your recent spins. Pick the record you played twice and lift the needle onto the side you skipped.',
    'Look back at your recent spins. Which record deserves a flip tonight?'],
  rejoice: ['lets_rejoice_website', 'screen-feelings', '', 'What feeling would you bring to God this morning?',
    'A name for this morning', 'Start your devotion by choosing the feeling closest to yours. Take a moment to tell God what brought it to mind.',
    'Name the feeling you brought into prayer today. God can meet you there.'],
  frontageiq: ['landman', 'drainage', '', 'Where might water cross the entrance?',
    'A question about runoff', 'Mark the crossing on a rough sketch. Ask a local professional what to verify on site.'],
  '247-morning-brief': ['morning_brief', 'records', '', 'Which year does the report cover?',
    'Find the reporting period', 'Check the dates on the original filing before comparing two reports.'],
  'sweetwater-technology': ['sweetwater-technology', 'estimate-form', '', 'Would you book a job if the quote still showed the old price?',
    'Two prices for one repair', 'Change the labor charge on a test estimate. Have the scheduler read back the total on the booking screen. If the numbers differ, pause before booking.'],
  pera: ['lantern', 'postcard', '', 'Whose handwriting would you know without seeing a name?',
    'A letter in the drawer', 'Give them a moment. If they mention a letter, ask what they noticed first about the writing. If they’d rather leave it folded, let it be.'],
};

export function agencyPreview(mode: 'comparison' | 'daily', withHold: boolean, walk: boolean | 'hold' | 'size' = false) {
  const compare = mode === 'comparison';
  const example = !compare && walk
    ? walkthroughPreview(walk === 'hold' ? '2027-01-18' : walk === 'size' ? '2027-01-25' : '2027-01-11') : null;
  const day = compare ? '2026-12-31' : example?.day ?? '2027-01-01';
  const morning: ReviewItem[] = [];
  const updated: ReviewItem[] = [];
  const traces: Record<string, unknown> = {};
  const rank = (label: string, score: number, reason: string) =>
    ({ label, scores: [score - 1, score + 1, score], reason, eligible: score >= 85 });

  for (const [brand, [repo, art, original, question, headline, answer, instagram]] of Object.entries(compare ? examples : january)) {
    if (example && brand === 'frontageiq') {
      updated.push(example.item);
      continue;
    }
    const demo = demos.find(d => d.brand === brand && d.id === art);
    const hold = withHold && brand === '247-morning-brief';
    traces[brand] = hold ? { hold: 'The date was missing from the local notice.' } : {
      ideas: [
        rank(examples[brand][2], 63, 'This question was covered recently.'),
        rank(question, 94, 'A specific question with a new action for the reader.'),
        rank('Compare two examples', 78, 'The comparison lacks detail.'),
        rank('Explain the first step', 87, 'Good starting point for a beginner.'),
        rank('Tell a seasonal story', 73, 'The timing is unclear.'),
      ],
      drafts: [
        rank('A personal story', 68, 'No firsthand account is available.'),
        rank('A quick checklist', 88, 'Useful but less conversational.'),
        rank(headline, 92, 'The opening leads directly to the activity.'),
      ],
      idea: 1, draft: 2, art, editor: 'The text and visual fit the brief.', score: 92,
    };
    for (const phase5 of compare ? [false, true] : [true]) {
      if (phase5 && hold) continue;
      const rows = phase5 ? updated : morning;
      const topicId = 'topic_' + brand + '_fresh_' + (phase5 ? 'b' : 'a').repeat(16);
      const prompt = phase5 ? question : original;
      const title = phase5 ? demo?.title ?? 'Try this' : 'Daily notes';
      for (const channel of ['facebook', 'instagram'] as const) {
        if (channel === 'instagram' && !instagram) continue;
        const caption = channel === 'instagram' ? (phase5 ? instagram! : original)
          : prompt + '\n\n' + (phase5 ? answer : 'Compare your notes from last week and decide what you want to try next.');
        rows.push({
          id: '00000000-0000-4000-8000-' + String(rows.length + (phase5 ? 101 : 1)).padStart(12, '0'),
          brand, channel, topicId, question: prompt, caption, status: 'pending', revision: 0,
          source: { title, path: (phase5 && demo ? demo.path : repo + '@abcdef0/fixture.md:1'), url: BRAND_SITES[brand],
            observedAt: day + 'T10:30:00Z', evidence: 'Synthetic editorial brief for ' + REVIEW_BRANDS[brand] + '.' },
          card: {
            id: topicId + '_' + channel, template: 'statement', eyebrow: title, logoText: REVIEW_BRANDS[brand],
            statement: phase5 ? headline : original, caption,
            ...(phase5 && { creativeDirectionId: 'agency:' + art }),
            palette: { bg1: '#f5f4ea', bg2: '#ede4c6', text: '#15392d', muted: '#31554d', accent: '#874126' },
            fonts: { display: 'Georgia', label: 'Segoe UI' },
          },
        });
      }
    }
  }
  const items = compare ? morning : updated;
  let paused = false;
  const client: ReviewClient = async (action, data = {}) => {
    if (action === 'pause' || action === 'resume') paused = action === 'pause';
    if (action === 'decide') {
      const item = items.find(i => i.id === data.id);
      if (!item || item.revision !== data.revision || !data.status) throw Error('Invalid fixture decision');
      item.status = data.status;
      item.revision++;
    }
    const selected = data.day || day;
    return snapshotSchema.parse({ day: selected, today: day, paused, items: selected === day ? items : [],
      notices: [], history: [{ day, total: items.length, held: items.filter(i => i.status === 'held').length,
        reviewed: items.filter(i => i.status === 'reviewed').length }] });
  };
  const agencyClient = async (selected: string) => selected === day ? {
    day, mode, status: 'finished', traces, items: compare ? updated : [],
    usage: { model: 'gemini-3.1-flash-lite', calls: compare ? 35 : example ? 36 : 42, estimatedMicros: 24000 },
  } : null;
  return { client, agencyClient };
}
