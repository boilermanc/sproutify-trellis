import { sanitizePII } from '../_shared/trend-radar.mjs';
import { type Brand, type Reference, validateCopy } from './writer.ts';
import { libraryQuestions } from './library-questions.ts';
import { demoMatches, demos, thirdEdition } from './catalogue.ts';
import { repeatsTopic } from './topics.ts';
import { artDirection, directing, editing, editorialBrief, judging, strategy, writing } from './agency-prompts.ts';

type Rank = { label: string; scores: number[]; reason: string; eligible: boolean };
export type AgencyTrace = {
  ideas: Rank[]; drafts: Rank[]; idea: number; draft: number;
  art: string; editor: string; score: number;
};
type Inputs = {
  ctx: Brand;
  day: string;
  signal: { url: string; detail: string } | null;
  steps: 5 | 6;
  ask: (stage: string, instruction: string, data: unknown, schema: Record<string, unknown>, temperature: number) => Promise<unknown>;
  art: { id: string; description: string }[];
};
type Copy = NonNullable<ReturnType<typeof validateCopy>>;
type Result = { copy: Copy; ref: Reference; useSignal: boolean; trace: AgencyTrace } | { hold: string };
type Row = Record<string, unknown>;

const text = { type: 'STRING' }, integer = { type: 'INTEGER' }, flag = { type: 'BOOLEAN' };
const faith = /\b(?:God|Jesus|Christ|Lord|Scripture|Bible|devotion(?:al)?|psalms?|pray(?:er|ers|ing|ed)?|amen)\b/i;
const object = (properties: Row) => ({ type: 'OBJECT', properties, required: Object.keys(properties) });
const list = (properties: Row, size: '3' | '5') => ({ type: 'ARRAY', minItems: size, maxItems: size, items: object(properties) });

function exact(value: unknown, fields: Row): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === Object.keys(fields).length &&
    Object.keys(fields).every(k => Object.hasOwn(value, k));
}

function safe(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value &&
    sanitizePII(value) === value &&
    !/[<>@\u0000-\u001f\u202a-\u202e\u2066-\u2069]|https?:|www\.|\[REDACTED|ignore previous|system prompt|pera home/i.test(value);
}

const normalized = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const mean = (scores: number[]) => Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);

// A judge may return rows in a different order. Bind scores to explicit
// candidate IDs and never accept a partial, duplicate or out-of-range ballot.
function rank(
  response: unknown,
  fields: Row,
  dimensions: string[],
  labels: string[],
  gate: 'fresh' | 'onBrief',
  blocked: (index: number) => boolean,
) {
  if (!exact(response, { votes: true }) || !Array.isArray(response.votes) || response.votes.length !== labels.length) return null;
  const ranks: Rank[] = [];
  const votes: Row[] = [];
  for (const vote of response.votes) {
    if (!exact(vote, fields) || typeof vote.id !== 'number' || !Number.isInteger(vote.id) ||
      vote.id < 1 || vote.id > labels.length || votes[vote.id - 1] ||
      typeof vote.supported !== 'boolean' || typeof vote[gate] !== 'boolean') return null;
    const index = vote.id - 1;
    votes[index] = vote;
    const scores = dimensions.map(key => vote[key]);
    if (!scores.every((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100)) return null;
    const excluded = blocked(index);
    const eligible = !excluded && vote.supported && vote[gate] && safe(vote.reason, 300) &&
      Math.min(...scores) >= 65 && mean(scores) >= 85;
    ranks[index] = {
      label: labels[index], scores, eligible,
      reason: excluded ? 'Excluded by the copy, source or repetition checks.'
        : safe(vote.reason, 300) ? vote.reason : 'Invalid editorial reason.',
    };
  }
  let winner = -1;
  ranks.forEach((row, i) => {
    if (row.eligible && (winner < 0 || mean(row.scores) > mean(ranks[winner].scores))) winner = i;
  });
  return winner < 0 ? null : { ranks, winner, vote: votes[winner] };
}

function memory(ctx: Brand, day: string) {
  const week = new Map<string, { title: string; lesson: string }>();
  const month = new Set<string>(), images = new Set<string>();
  const history: string[] = [];
  for (const row of ctx.recent) {
    const age = row.day ? (Date.parse(day) - Date.parse(row.day)) / 86400000 : 0;
    const { question, statement, caption } = row;
    history.push([question, statement, caption].join(' '));
    if (age <= 7) {
      // Group paired channels without spending the same prompt space twice.
      if (!week.has(question) || caption.startsWith(question)) {
        const lesson = caption.replace(question, '').replace(/\s+/g, ' ').trim();
        week.set(question, { title: question + ' / ' + statement, lesson });
      }
      if (row.art && row.art !== 'type') images.add(row.art);
    } else if (age <= 30) month.add(statement);
  }
  // Include the action behind the headline when space permits. Never drop
  // a recent topic just to squeeze more examples into the 11 KiB envelope.
  const titles = [...week.values()].map(row => row.title);
  const available = 3650 - new TextEncoder().encode(JSON.stringify(titles)).length;
  const limit = Math.min(105, Math.floor(available / Math.max(week.size, 1)) - 4);
  const lastWeek = [...week.values()].map(({ title, lesson }) =>
    limit > 20 && lesson ? title + ' / ' + lesson.slice(0, limit) : title);
  const library = libraryQuestions[ctx.brand];
  return {
    prior: [...history, ...library],
    exclusions: {
      lastWeek, lastMonth: [...month].slice(0, 24), library,
    },
    recentArt: [...images].slice(0, 3),
    recentDemo: demos.some(d => d.brand === ctx.brand && images.has(d.id)),
  };
}

// Only the local evidence index, never a generated citation, can choose a reference.
function parseIdeas(value: unknown, sources: Reference[]) {
  if (!exact(value, { ideas: true }) || !Array.isArray(value.ideas) || value.ideas.length !== 5) return null;
  const ideas: { id: number; theme: string; source: number }[] = [];
  for (const row of value.ideas) {
    if (!exact(row, { theme: true, source: true }) || !safe(row.theme, 200) ||
      typeof row.source !== 'number' || !Number.isInteger(row.source) || row.source < 1 || row.source > sources.length) return null;
    ideas.push({ id: ideas.length + 1, theme: row.theme, source: row.source });
  }
  return ideas;
}

export async function runAgency({ ctx, day, signal, steps, ask, art }: Inputs): Promise<Result> {
  const { brand } = ctx;
  if (!Object.hasOwn(libraryQuestions, brand) || ![5, 6].includes(steps)) return { hold: 'Invalid editorial scope.' };
  const refs = [...new Map(ctx.sources.map(r => [r.path + ' ' + r.title, r])).values()];
  if (!refs.length) return { hold: 'No approved brand evidence available.' };
  const sources = refs.map(({ title, evidence }, i) => ({ id: i + 1, title, evidence }));
  const { exclusions, prior, recentArt, recentDemo } = memory(ctx, day);
  const productArt = demos.filter(d => d.brand === brand);
  const eligible = steps === 6 && day >= thirdEdition && !recentDemo
    ? productArt.filter(d => art.some(a => a.id === d.id) && refs.some(r => demoMatches(d, r))) : [];
  const features = eligible.filter(d => d.id.startsWith('screen-')).map(d => d.title);
  const suggestion = features.length
    ? ' Where fresh, include one practical walkthrough pitch using one of these sources: ' + features.join(', ') + '.'
    : '';
  const context = { day, publicContext: signal?.detail ?? null };
  const paired = ['atlurbanfarms', 'rekkrd', 'rejoice'].includes(brand);
  const brief = editorialBrief(brand) + ' ';
  const ideas = parseIdeas(await ask('ideas', brief + strategy + suggestion, { ...context, sources, ...exclusions },
    object({ ideas: list({ theme: text, source: integer }, '5') }), .88), refs);
  if (!ideas) return { hold: 'The strategist did not return five safe pitches tied to valid sources.' };
  const old = new Set([...prior, ...ctx.recent.map(r => r.question)].map(normalized));
  const themes = ideas.map(i => normalized(i.theme));
  if (new Set(themes).size === 1) return { hold: 'The strategist repeated one pitch instead of offering alternatives.' };
  const ideaFields = { id: integer, audience: integer, brand: integer, originality: integer, supported: flag, fresh: flag, reason: text };
  const judged = rank(await ask('judges', brief + judging, { ...context, sources, ideas, ...exclusions },
    object({ votes: list(ideaFields, '5') }), .15),
    ideaFields, ['audience', 'brand', 'originality'], ideas.map(i => i.theme), 'fresh',
    i => themes.indexOf(themes[i]) !== i || old.has(themes[i]) || repeatsTopic(brand, themes[i], prior));
  if (!judged) return { hold: 'No pitch cleared the evidence, originality and quality checks.' };

  const idea = ideas[judged.winner];
  const selected = { ...context, theme: idea.theme, source: sources[idea.source - 1] };
  const fields = { question: text, answer: text, headline: text, ...(paired ? { instagram: text } : {}) };
  const writingResult = await ask('writing', brief + writing(paired), { ...selected, ...exclusions },
    object({ drafts: list(fields, '3') }), .78);
  if (!exact(writingResult, { drafts: true }) || !Array.isArray(writingResult.drafts) || writingResult.drafts.length !== 3) {
    return { hold: 'The writer did not provide three executions.' };
  }
  // Never forward an unsafe variant to the next model or the review panel.
  // A bad variant does not disqualify its siblings.
  const drafts: (Copy | null)[] = writingResult.drafts.map((row: unknown) => {
    if (!exact(row, fields) || !Object.values(row).every(v => safe(v, 460))) return null;
    const draft = validateCopy(row, ctx);
    // The general copy checker tests Facebook. Rejoice's other channel
    // must also retain the connection to prayer or Scripture on its own.
    if (brand === 'rejoice' && !faith.test(draft?.instagram ?? '')) return null;
    return draft;
  });
  if (!drafts.some(Boolean)) return { hold: 'All three executions failed the copy or repeat checks.' };
  const answers = drafts.map(d => d && normalized(d.answer));
  if (new Set(answers).size === 1) return { hold: 'The writer returned the same execution three times.' };
  const candidates = drafts.map((draft, i) => draft ? { id: i + 1, ...draft } : { id: i + 1, excluded: true });
  const options = [...art.filter(a => !productArt.some(d => d.id === a.id)),
    { id: 'type', description: 'Text only. Use the brand typography.' }];
  const artField = { type: 'STRING', enum: options.map(o => o.id) };
  const menu = { options, recentArt };
  // On comparison day the earlier writer already spent one call per brand.
  // Art direction shares the director call. Final review remains independent.
  const compact = steps === 5;
  const draftFields = {
    id: integer, hook: integer, voice: integer, value: integer, supported: flag, onBrief: flag, reason: text,
    ...(compact ? { art: artField } : {}),
  };
  const directed = rank(await ask('director', brief + directing +
    ' Return zero scores and false checks for excluded candidates.' + (compact ? ' ' + artDirection : ''),
    { ...selected, candidates, ...(compact ? menu : {}) }, object({ votes: list(draftFields, '3') }), .15),
    draftFields, ['hook', 'voice', 'value'], drafts.map(d => d?.question ?? 'Excluded execution'), 'onBrief',
    i => !drafts[i] || answers.indexOf(answers[i]) !== i);
  if (!directed) return { hold: 'No execution cleared the creative and evidence checks.' };
  const copy = drafts[directed.winner]!;
  // Offer the real screen only after the winning execution is known. Both
  // captions share the same image, so each must cover its specific feature.
  const demo = eligible.find(d => demoMatches(d, refs[idea.source - 1]) &&
    d.feature.test(copy.question + ' ' + copy.answer) && (!paired || d.feature.test(copy.instagram ?? '')));
  if (demo) {
    options.push({ id: demo.id, description: demo.description });
    artField.enum.push(demo.id);
  }
  const artwork = compact ? { art: directed.vote.art }
    : await ask('art', brief + artDirection + (demo
      ? ' Prefer the product view when it illustrates the exact action. Demo data never proves a claim.' : ''),
      { ...selected, copy, ...menu }, object({ art: artField }), .2);
  const chosen = exact(artwork, { art: true }) ? options.find(o => o.id === artwork.art) : null;
  if (!chosen) return { hold: 'The art choice was outside the approved brand library.' };
  const checks = { grounded: flag, fresh: flag, voice: flag, visual: flag, useSignal: flag, reason: text };
  const editor = await ask('editor', brief + editing,
    { ...selected, copy, artwork: chosen, lastWeek: exclusions.lastWeek }, object(checks), .1);
  if (!exact(editor, checks) || typeof editor.useSignal !== 'boolean' || !safe(editor.reason, 300)) {
    return { hold: 'The final editorial review was incomplete.' };
  }
  if (editor.grounded !== true || editor.fresh !== true || editor.voice !== true || editor.visual !== true) {
    return { hold: editor.reason };
  }
  return {
    copy, ref: refs[idea.source - 1], useSignal: !!signal && editor.useSignal,
    trace: {
      ideas: judged.ranks, drafts: directed.ranks, idea: judged.winner, draft: directed.winner,
      art: chosen.id, editor: editor.reason, score: mean(directed.ranks[directed.winner].scores),
    },
  };
}
