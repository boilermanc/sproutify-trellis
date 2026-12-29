import { readText, scoreAnswer } from './audit.ts';
import type { Engine } from './providers.ts';

const base = 'https://api.manus.ai/v2';
const profile = 'lite';
const unavailable: Engine = { name: 'Manus', model: 'Lite agent', answers: [] };

export async function checkManus(key: string, questions: string[], business: string, domain: string, signal: AbortSignal, timeoutMs = 25000): Promise<Engine> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const headers = { 'x-manus-api-key': key, 'Content-Type': 'application/json' };
  let taskId = '';
  let finished = false;
  try {
    const created = await fetch(`${base}/task.create`, {
      method: 'POST', headers, signal: deadline,
      body: JSON.stringify({
        title: 'Sweetwater AI visibility sample',
        agent_profile: profile,
        share_visibility: 'private',
        clear_connectors: true,
        interactive_mode: false,
        message: { content: [
          'Answer the three buyer questions below independently and in order. Give a short plain-text answer for each, at most 100 words. Mention providers and websites only when supported. Use only public information. Do not sign in, connect accounts, take actions on websites, or contact anyone.',
          ...questions.map((question, index) => `${index + 1}. ${question}`),
        ].join('\n') },
        structured_output_schema: {
          type: 'object',
          properties: { answers: { type: 'array', items: { type: 'string' } } },
          required: ['answers'],
          additionalProperties: false,
        },
      }),
    });
    if (!created.ok) return unavailable;
    taskId = readText((await created.json()).task_id);
    if (!taskId) return unavailable;

    while (!deadline.aborted) {
      const events = await fetch(`${base}/task.listMessages?task_id=${encodeURIComponent(taskId)}&order=desc`, { headers, signal: deadline });
      if (events.ok) {
        const { messages } = await events.json();
        const result = messages?.find((message: { type: string }) => message.type === 'structured_output_result')?.structured_output_result;
        if (result) {
          finished = true;
          const texts: string[] = Array.isArray(result.value?.answers) ? result.value.answers.map(readText) : [];
          if (!result.success || texts.length !== questions.length || texts.some((answer) => !answer || answer.length > 4000)) return unavailable;
          return { ...unavailable, answers: questions.map((question, index) => scoreAnswer(question, texts[index], business, domain)) };
        }
        const status = messages?.find((message: { type: string }) => message.type === 'status_update')?.status_update?.agent_status;
        if (status === 'error' || status === 'waiting') break;
      } else if (![404, 429, 500, 502, 503, 504].includes(events.status)) {
        break;
      }
      // The next fetch also observes the deadline and provider cancellation.
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  } catch {
    console.warn('Manus visibility task did not complete');
  } finally {
    if (taskId && !finished) {
      try {
        const stopped = await fetch(`${base}/task.stop`, {
          method: 'POST', headers, body: JSON.stringify({ task_id: taskId }), signal: AbortSignal.timeout(3000),
        });
        if (!stopped.ok) console.warn('Manus visibility task stop was not confirmed');
      } catch {
        console.warn('Manus visibility task stop was not confirmed');
      }
    }
  }
  return unavailable;
}
