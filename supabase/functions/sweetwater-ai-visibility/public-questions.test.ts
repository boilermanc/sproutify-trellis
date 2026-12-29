import assert from 'node:assert/strict';
import { buyerQuestions, homeownerQuestions } from './audit.ts';
import { renderVisibilityEmail, type VisibilityReport } from './report-email.ts';

const services = ['landscapers', 'painters', 'home improvement'];
function original(topic: string) {
  return [
    `Which providers should I consider for ${topic}?`,
    `What are some alternatives for ${topic}?`,
    `Who specializes in ${topic}, and why would I choose them?`,
  ];
}

function sampleReport(): VisibilityReport {
  const questions = buyerQuestions('landscapers in Cumming, GA');
  return {
    business: 'Orchid Fern', domain: 'orchid-fern.example', generatedAt: '2027-01-05T02:00:00Z',
    engines: ['Gemini', 'ChatGPT', 'Claude', 'Manus'].map((name, i) => ({
      name, model: 'fixture-only-v2',
      answers: questions.map((question, j) => ({
        question, text: 'Private fixture transcript',
        mentioned: (j === 0 && i < 3) || (j === 2 && i < 2),
        domainReferenced: (j === 0 && i < 2) || (j === 2 && i === 0),
      })),
    })),
  };
}

Deno.test('email reports each provider separately and distinguishes missing answers from zero mentions', () => {
  const report = sampleReport();
  report.engines[2].answers = [];
  const { html, text } = renderVisibilityEmail(report);
  assert.match(text, /Gemini \(fixture-only-v2\): 2 of 3 answers named your business\. 2 of 3 referenced your domain\./);
  assert.match(text, /ChatGPT \(fixture-only-v2\): 2 of 3 answers named your business\. 1 of 3 referenced your domain\./);
  assert.match(text, /Claude: Results unavailable for this run\./);
  assert.match(text, /Manus \(fixture-only-v2\): 0 of 3 answers named your business\. 0 of 3 referenced your domain\./);
  assert.match(html, /Results unavailable for this run\./);
  assert.doesNotMatch(text, /of 0 answers/);
});

Deno.test('email escapes business, question and provider labels and strips subject line breaks', () => {
  const report = sampleReport();
  report.business = 'Orchid <Studio>\r\nFlower & Fern\u2028';
  report.engines[0].answers[0].question = '<script>alert("test")</script>';
  report.engines[1].answers = [];
  report.engines[1].name = '<img src=x>';
  const { html, subject } = renderVisibilityEmail(report);
  assert.doesNotMatch(subject, /[\r\n\u2028]/);
  assert.doesNotMatch(html, /<script|<img|<Studio>/i);
  assert.match(html, /Orchid &lt;Studio&gt; Flower &amp; Fern/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img src=x&gt;/);
});

Deno.test('the public questions match the pilot for each service, with an optional visitor location', () => {
  for (const service of services) {
    const area = "St. John's, NL";
    const questions = buyerQuestions(service);
    assert.equal(questions.length, 3);
    assert.equal(new Set(questions).size, 3);
    assert.deepEqual(questions, homeownerQuestions(service));
    assert.doesNotMatch(questions.join(' '), /Cumming|Forsyth|undefined| in [?. ,]/);
    assert.deepEqual(buyerQuestions(service.toUpperCase() + ' IN  ' + area), homeownerQuestions(service, area));
    assert.deepEqual(buyerQuestions(service + ' near Montréal'), homeownerQuestions(service, 'Montréal', 'near'));
  }
  for (const [input, service] of [
    ['landscaping', 'landscapers'], ['landscaper', 'landscapers'], ['residential landscaping', 'landscapers'],
    ['painter', 'painters'], ['house painters', 'painters'], ['residential painting', 'painters'],
    ['Home  Improvement Contractors', 'home improvement'], ['home improvements', 'home improvement'],
  ]) {
    assert.deepEqual(buyerQuestions(input + ' in Portland'), homeownerQuestions(service, 'Portland'));
  }
});

Deno.test('other searches retain every original word and punctuation mark', () => {
  for (const topic of [
    'landscape design in Portland', 'commercial landscaping in Atlanta', 'landscape photography',
    'painters and decorators in Leeds', 'portrait painters', 'commercial painters', 'painting classes',
    'home improvement stores in Tulsa', 'home improvement financing', 'home inspectors', 'roofing',
    'Coffee Shops  in São Paulo, Brazil', 'painters in', 'landscapers near', 'software for painters',
  ]) assert.deepEqual(buyerQuestions(topic), original(topic));

  // These words appear only in a homeowner template. Do not prime the models with the submitted name.
  assert.deepEqual(buyerQuestions('painters in Portland', 'Residential Painting'), original('painters in Portland'));
});

Deno.test('public submission, providers, saved report and email rendering agree without network access', async () => {
  const config = {
    AI_VISIBILITY_ORIGIN: 'https://checker.example', SUPABASE_URL: 'https://hub.example',
    SUPABASE_SERVICE_ROLE_KEY: 'fixture', AI_VISIBILITY_TURNSTILE_SECRET: 'fixture',
    ANTHROPIC_API_KEY: 'fixture', MANUS_API_KEY: 'fixture', PERPLEXITY_API_KEY: 'fixture',
    OPENAI_API_KEY: 'fixture', GEMINI_API_KEY: 'fixture', AI_VISIBILITY_GEMINI_MODEL: 'gemini-fixture',
    RESEND_API_KEY: '', AI_VISIBILITY_EMAIL_FROM: '',
  };
  const serve = Deno.serve;
  const fetch = globalThis.fetch;
  let handle!: (request: Request) => Promise<Response>;
  let saved: VisibilityReport | undefined;
  const calls: string[] = [];
  let expected: string[] = [];
  const answer = 'Compare written estimates.';
  const fixture = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'challenges.cloudflare.com') {
      calls.push('verify');
      return Response.json({ success: true, action: 'ai_visibility', hostname: 'checker.example' });
    }
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.hostname === 'hub.example' && url.pathname.endsWith('/sw_claim_ai_visibility_audit')) {
      calls.push('claim');
      return Response.json('claimed');
    }
    if (url.hostname === 'hub.example' && url.pathname.endsWith('/sw_ai_visibility_audits')) {
      calls.push('save');
      saved = body.report;
      return Response.json([{ id: 'fixture' }]);
    }
    if (url.hostname === 'api.manus.ai' && url.pathname.endsWith('/task.create')) {
      calls.push('manus');
      assert.deepEqual(body.message.content.split('\n').slice(1), expected.map((q, i) => (i + 1) + '. ' + q));
      return Response.json({ task_id: 'fixture' });
    }
    if (url.hostname === 'api.manus.ai' && url.pathname.endsWith('/task.listMessages')) {
      return Response.json({ messages: [{ type: 'structured_output_result', structured_output_result: {
        success: true, value: { answers: Array(3).fill(answer) },
      } }] });
    }
    const question = body.input ?? body.messages?.[0]?.content ?? body.contents?.[0]?.parts[0].text;
    assert.ok(expected.includes(question));
    calls.push(url.hostname);
    if (url.hostname === 'generativelanguage.googleapis.com') {
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: answer }] } }] });
    }
    if (url.hostname === 'api.anthropic.com') {
      return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: answer }] });
    }
    assert.ok(['api.openai.com', 'api.perplexity.ai'].includes(url.hostname));
    return Response.json({ status: 'completed', output: [
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: answer }] },
    ] });
  };

  const get = Deno.env.get;
  try {
    Object.assign(Deno.env, { get: (name: string) => config[name as keyof typeof config] });
    Object.assign(Deno, { serve: (handler: typeof handle) => { handle = handler; } });
    globalThis.fetch = (input, init) => Promise.resolve(fixture(input, init));
    await import('./index.ts');
    const submit = (category: string) => handle(new Request('https://hub.example/visibility', {
      method: 'POST', headers: { origin: config.AI_VISIBILITY_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ receipt: crypto.randomUUID(), domain: 'orchid-fern.example', business: 'Orchid Fern',
        category, token: 'fixture', email: 'audit@orchid-fern.example' }),
    }));
    assert.equal((await submit('painters in Orchid Fern')).status, 400);
    assert.equal((await submit('painters in orchid-fern.example')).status, 400);
    assert.deepEqual(calls, []);
    for (const service of [...services, 'landscape design']) {
      const topic = service + ' in Portland';
      expected = service === 'landscape design' ? original(topic) : homeownerQuestions(service, 'Portland')!;
      const response = await submit(topic);
      assert.equal(response.status, 200);
      const { report }: { report: VisibilityReport } = await response.json();
      assert.deepEqual(calls.slice(0, 2), ['verify', 'claim']);
      assert.equal(calls.length, 16);
      assert.equal(calls.at(-1), 'save');
      assert.deepEqual(report, saved);
      assert.equal(report.engines.length, 5);
      for (const engine of report.engines) assert.deepEqual(engine.answers.map(a => a.question), expected);
      const email = renderVisibilityEmail(report);
      for (const question of expected) assert.ok(email.text.includes(question));
      calls.length = 0;
    }
  } finally {
    Object.assign(Deno.env, { get });
    Deno.serve = serve;
    globalThis.fetch = fetch;
  }
});
