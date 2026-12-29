import { readGeminiText, scoreAnswer } from './audit.ts';
import { checkManus } from './manus.ts';

const instructions = 'Answer the buyer’s question directly. Offer specific providers and their websites when you know them. Do not invent names or URLs. Use plain text and at most 140 words.';
const geminiKey = Deno.env.get('GEMINI_API_KEY');
const openaiKey = Deno.env.get('OPENAI_API_KEY');
const perplexityKey = Deno.env.get('PERPLEXITY_API_KEY');
const geminiModel = Deno.env.get('AI_VISIBILITY_GEMINI_MODEL') || 'gemini-3.5-flash-lite';

export const providersReady = Boolean(geminiKey && openaiKey && /^gemini-[a-z0-9.-]+$/.test(geminiModel));

type Answer = ReturnType<typeof scoreAnswer>;
export type Engine = { name: string; model: string; answers: Answer[]; pending?: boolean };

type ResponseOutput = {
  status?: string;
  output?: { type: string; role?: string; content?: { type: string; text?: string }[] }[];
};

async function post(provider: string, url: string, headers: HeadersInit, body: object, signal: AbortSignal) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(`${provider} request failed (${response.status})`);
  return response.json();
}

function responseText(result: ResponseOutput) {
  if (result.status !== 'completed') return '';
  return result.output?.filter((item) => item.type === 'message' && item.role === 'assistant')
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === 'output_text')
    .map((part) => part.text ?? '').join('\n').trim() ?? '';
}

const openaiModel = 'gpt-6-luna';
const claudeModel = 'claude-haiku-5-5';
const perplexityModel = 'perplexity/sonar';

export function compareProviders(questions: string[], business: string, domain: string, keys: { claude: string; manus: string }): Promise<Engine[]> {
  const cancellation = new AbortController();
  const signal = AbortSignal.any([cancellation.signal, AbortSignal.timeout(40000)]);
  async function run(name: string, model: string, ask: (question: string) => Promise<string>): Promise<Engine> {
    const answers = await Promise.all(questions.map(async (question) => {
      const answer = await ask(question);
      if (!answer) throw new Error(`${name} did not return a complete answer`);
      return scoreAnswer(question, answer, business, domain);
    }));
    return { name, model, answers };
  }

  const core = [
    run('Gemini', geminiModel, async (question) => {
      const result = await post('Gemini', `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
        { 'x-goog-api-key': geminiKey! }, {
          systemInstruction: { parts: [{ text: instructions }] },
          contents: [{ parts: [{ text: question }] }],
          generationConfig: { maxOutputTokens: 1200 },
        }, signal);
      return readGeminiText(result.candidates?.[0]);
    }),
    run('ChatGPT', openaiModel, async (question) => {
      const result = await post('ChatGPT', 'https://api.openai.com/v1/responses',
        { Authorization: `Bearer ${openaiKey}` },
        { model: openaiModel, input: question, instructions, reasoning: { effort: 'none' }, max_output_tokens: 400, store: false }, signal);
      return responseText(result);
    }),
    run('Claude', claudeModel, async (question) => {
      const result = await post('Claude', 'https://api.anthropic.com/v1/messages',
        { 'x-api-key': keys.claude, 'anthropic-version': '2023-06-01' },
        { model: claudeModel, system: instructions, thinking: { type: 'disabled' }, messages: [{ role: 'user', content: question }], max_tokens: 400 }, signal);
      return result.stop_reason === 'end_turn'
        ? (result.content as { type: string; text?: string }[]).filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n').trim()
        : '';
    }),
  ];
  if (perplexityKey) {
    core.push(run('Perplexity', perplexityModel, async (question) => {
      const result = await post('Perplexity', 'https://api.perplexity.ai/v1/agent',
        { Authorization: `Bearer ${perplexityKey}` },
        { model: perplexityModel, input: question, instructions, max_output_tokens: 400 }, signal);
      return responseText(result);
    }).catch(() => {
      console.warn('Optional Perplexity audit did not complete');
      return { name: 'Perplexity', model: perplexityModel, answers: [] };
    }));
  }
  if (keys.manus) core.push(checkManus(keys.manus, questions, business, domain, signal));
  return Promise.all(core).catch(async (error) => {
    cancellation.abort();
    await Promise.allSettled(core);
    throw error;
  });
}
