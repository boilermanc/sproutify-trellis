import { parseModelJson, sanitizePII } from '../_shared/trend-radar.mjs';
import { runAgency, type AgencyTrace } from './agency.ts';
import { catalogue } from './catalogue.ts';
import { BRAND_SITES } from './domains.ts';
import { type Brand, type Claim, type Reference, closeMatch, endpoint, isSafeSignal, model, profiles } from './writer.ts';

export type AgencyClaim = Claim & { mode: 'daily' | 'comparison'; steps: 5 | 6 };
type Signal = { url: string; detail: string };
type Usage = { model: string; calls: number; estimatedMicros: number };
type Input = {
  key: string;
  fetchFn: typeof fetch;
  now: () => Date;
  discover: (brand: string, day: string, seen: string[]) => Promise<Signal | null>;
  reserve: () => Promise<boolean>;
  authorize: (brand: string, step: number) => Promise<boolean>;
};
type Topic = {
  brand: string; topicId: string; question: string; answer: string; headline: string; instagram?: string;
  source: Reference & { url: string; observedAt: string };
};
type Decision = { hold: string } | { trace: AgencyTrace; topic: Topic };

// Standard text only. No tools, paid retries or model-selected endpoints.
// Reserve more than 11 KiB of input and 1,450 output tokens per request.
// A missing or malformed receipt retains the full charge against the cap.
const allowance = 5800, maxBytes = 11264, maxOutputTokens = 1450;
const encoder = new TextEncoder();
function cost(counts: { promptTokenCount?: number; totalTokenCount?: number } | undefined) {
  const prompt = counts?.promptTokenCount ?? 0;
  const total = counts?.totalTokenCount ?? 0;
  if (!Number.isSafeInteger(prompt) || !Number.isSafeInteger(total) || prompt < 1 ||
      prompt > maxBytes || total <= prompt || total - prompt > maxOutputTokens) return allowance;
  return Math.ceil(.25 * prompt + 1.5 * (total - prompt));
}

function sourceValid(brand: string, ref: Reference) {
  return ref.path.startsWith(profiles[brand][0] + '@') && !ref.path.includes('..') &&
    /^[\w-]+@[a-f0-9]{7,40}\/[\w./-]+:\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(ref.path) &&
    [ref.evidence, ref.title].every(s => s && s.length <= 1000 && sanitizePII(s) === s);
}

async function oneBrand(
  ctx: Brand, claim: AgencyClaim, observation: Signal | null, usage: Usage, input: Input,
): Promise<Decision> {
  const { day, steps } = claim;
  const { brand } = ctx;
  const signal = isSafeSignal(brand, observation) ? observation : null;
  const observedAt = input.now().toISOString();
  const art = catalogue[brand].filter(([, , , from]) => !from || day >= from)
    .map(([id, description]) => ({ id, description }));
  const sources = ctx.sources.filter(ref => sourceValid(brand, ref));
  if (!sources.length) return { hold: 'No verified material was available for this brand.' };
  if (!input.key) return { hold: 'The writer was unavailable. No draft was generated.' };
  let index = 0;
  const stages = steps === 6 ? ['ideas', 'judges', 'writing', 'director', 'art', 'editor']
    : ['ideas', 'judges', 'writing', 'director', 'editor'];
  let failure = '';
  const result = await runAgency({
    ctx: { ...ctx, sources }, day, signal, steps, art,
    async ask(stage, instruction, data, schema, temperature) {
      if (failure || index >= stages.length || stages[index] !== stage) throw Error('Invalid stage');
      const body = JSON.stringify({
        systemInstruction: { parts: [{ text: instruction }] },
        contents: [{ role: 'user', parts: [{ text: sanitizePII(JSON.stringify(data)) }] }],
        generationConfig: {
          temperature, maxOutputTokens, responseMimeType: 'application/json', responseSchema: schema,
        },
      });
      if (encoder.encode(body).length > maxBytes) {
        failure = 'The ' + stage + ' brief exceeded its input limit.';
        throw Error('Brief too large');
      }
      // One durable authorization per brand and step. A timed-out RPC is
      // never replayed. The Hub retains the reserved cost for uncertain calls.
      failure = 'The ' + stage + ' step could not be authorized.';
      if (await input.authorize(brand, index + 1) !== true || usage.calls >= steps * claim.brands.length ||
          usage.estimatedMicros + allowance > 250000) throw Error('No authorization');
      index++;
      usage.calls++;
      usage.estimatedMicros += allowance;
      failure = 'The ' + stage + ' step did not return a usable response.';
      const response = await input.fetchFn(endpoint, {
        method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(18000),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': input.key },
      });
      if (!response.ok) {
        failure = 'The ' + stage + ' request was unavailable (HTTP ' + response.status + ').';
        throw Error('Provider unavailable');
      }
      const json = await response.json();
      usage.estimatedMicros += cost(json.usageMetadata) - allowance;
      const answer = json.candidates?.[0];
      if (answer?.finishReason !== 'STOP') throw Error('Incomplete result');
      const raw = answer.content?.parts?.filter((p: { thought?: boolean }) => !p.thought)
        .map((p: { text?: string }) => p.text ?? '').join('');
      if (!raw || raw.length > 10000 || sanitizePII(raw) !== raw) throw Error('Unusable response');
      const value = parseModelJson(raw);
      failure = '';
      return value;
    },
  }).catch(() => ({ hold: failure || 'Editorial checks could not be completed.' }));
  if (failure) return { hold: failure };
  if ('hold' in result) return result;
  const { trace, ref, copy } = result;
  const live = result.useSignal ? signal : null;
  if (index !== steps || !sources.includes(ref) ||
      (trace.art !== 'type' && !art.some(a => a.id === trace.art)) ||
      (live && closeMatch(copy.answer, live.detail))) return { hold: 'The final source or artwork could not be verified.' };
  const evidence = ref.evidence + (live
    ? ' Public context for the AI draft. ' + live.detail
    : ' AI draft from brand evidence. No public observation was used.');
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(brand + '|' + copy.question.toLowerCase()));
  const suffix = Array.from(new Uint8Array(bytes).slice(0, 8), n => n.toString(16).padStart(2, '0')).join('');
  return { trace, topic: {
    ...copy, brand, topicId: 'topic_' + brand + '_fresh_' + suffix,
    source: { ...ref, evidence, observedAt, url: live?.url ?? BRAND_SITES[brand] },
  } };
}

export async function generateAgency(claim: AgencyClaim, input: Input) {
  const { brands, day, steps, mode } = claim;
  if (!/^\d{4}-\d\d-\d\d$/.test(day) ||
      !((mode === 'daily' && steps === 6) || (mode === 'comparison' && steps === 5 && day === '2026-12-31')) ||
      !brands.length || brands.length > 7 || new Set(brands.map(c => c.brand)).size !== brands.length ||
      brands.some(c => !Object.hasOwn(profiles, c.brand) || !Array.isArray(c.recent) || !Array.isArray(c.sources))) {
    throw Error('Invalid agency scope');
  }
  const signals = await Promise.all(brands.map(({ brand, recent }) =>
    input.discover(brand, day, recent.flatMap(row => row.url ? [row.url] : [])).catch(() => null)));
  if (await input.reserve() !== true) throw Error('Draft budget unavailable');
  const usage = { calls: 0, estimatedMicros: 0, model };
  const results = await Promise.all(brands.map((ctx, i) =>
    oneBrand(ctx, claim, signals[i], usage, input).catch(() => ({ hold: 'Invalid brand evidence or editorial decision.' }))));
  const topics: Topic[] = [], issues: string[] = [];
  const traces: Record<string, AgencyTrace | { hold: string }> = {};
  for (const [i, result] of results.entries()) {
    const slug = brands[i].brand;
    if ('hold' in result) {
      issues.push(slug);
      traces[slug] = { hold: result.hold };
    } else if (topics.some(t => closeMatch(t.question, result.topic.question) || closeMatch(t.answer, result.topic.answer))) {
      issues.push(slug);
      traces[slug] = { hold: 'Another brand already covered the same material.' };
    } else {
      topics.push(result.topic);
      traces[slug] = result.trace;
    }
  }
  return { topics, issues, traces, usage };
}
