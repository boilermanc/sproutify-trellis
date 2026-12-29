import assert from 'node:assert/strict';

Deno.test('public checker claims before comparing models, tolerates an optional provider failure, and recovers by receipt', async () => {
  const originalGet = Deno.env.get;
  // Deliberately leave the optional Anthropic and Manus keys out to exercise the database fallback.
  const config: Record<string, string> = {
    SUPABASE_URL: 'https://trellis.test',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
    AI_VISIBILITY_TURNSTILE_SECRET: 'test-turnstile-secret',
    GEMINI_API_KEY: 'test-gemini-key',
    OPENAI_API_KEY: 'test-openai-key',
    PERPLEXITY_API_KEY: 'test-perplexity-key',
    AI_VISIBILITY_ORIGIN: 'https://sweetwater.technology',
    RESEND_API_KEY: 'test-email-key',
    AI_VISIBILITY_EMAIL_FROM: 'Sweetwater Technology <reports@example.test>',
  };
  const calls: string[] = [];
  const originalServe = Deno.serve;
  const originalFetch = globalThis.fetch;
  const originalRuntime = Object.getOwnPropertyDescriptor(globalThis, 'EdgeRuntime');
  const backgroundTasks: Promise<unknown>[] = [];
  let finishManus: (() => void) | undefined;
  let holdManus = false;
  let resolveManusRead!: () => void;
  const manusReadStarted = {
    promise: new Promise<void>(resolve => { resolveManusRead = resolve; }),
    resolve: () => resolveManusRead(),
  };
  let handler: (request: Request) => Promise<Response>;
  let action = 'incorrect_action';
  let claim = 'claimed';
  let providerFails = false;
  let optionalFails = false;
  let manusWaits = false;
  let emailFails = false;
  let savedStatus = 'completed';
  let stored: unknown;
  const receipt = crypto.randomUUID();

  try {
    Object.assign(Deno.env, { get: (name: string) => config[name] });
    Object.assign(Deno, { serve: (callback: typeof handler) => { handler = callback; } });
    const mockFetch = (input: RequestInfo | URL, options?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'challenges.cloudflare.com') {
        calls.push('verify');
        return Response.json({ success: true, hostname: 'sweetwater.technology', action });
      }
      if (url.pathname.endsWith('/sw_claim_ai_visibility_audit')) {
        calls.push('claim');
        const payload = JSON.parse(String(options?.body));
        assert.equal(payload.p_email, payload.p_owner_test ? 'clint@sweetwater.technology' : 'audit@example.com');
        return Response.json(claim);
      }
      if (url.pathname === '/auth/v1/user') {
        calls.push('auth');
        const bearer = new Headers(options?.headers).get('Authorization');
        if (bearer === 'Bearer expired-token') return new Response(null, { status: 401 });
        return Response.json({
          email: bearer === 'Bearer owner-token' ? 'clint@sweetwater.technology' : 'another@example.com',
          role: 'authenticated',
          email_confirmed_at: '2026-11-08T00:00:00Z',
        });
      }
      if (url.pathname.endsWith('/tenant_secrets')) {
        calls.push('tenant-secrets');
        assert.equal(url.searchParams.get('select'), 'anthropic_api_key,manus_api_key');
        assert.equal(url.searchParams.get('organization_id'), 'eq.00000000-0000-0000-0000-000000000001');
        return Response.json([{ anthropic_api_key: 'test-claude-key', manus_api_key: 'test-manus-key' }]);
      }
      if (url.hostname === 'api.manus.ai') {
        assert.equal(new Headers(options?.headers).get('x-manus-api-key'), 'test-manus-key');
        if (url.pathname === '/v2/task.create') {
          calls.push('manus-create');
          const body = JSON.parse(String(options?.body));
          assert.equal(body.share_visibility, 'private');
          assert.equal(body.clear_connectors, true);
          assert.equal(body.agent_profile, 'lite');
          assert.match(body.message.content, /1\. Which providers[\s\S]+2\. What are some alternatives[\s\S]+3\. Who specializes/);
          assert.doesNotMatch(body.message.content, /Alder Studio|audit@example.com|alder-studio.example/);
          return Response.json({ task_id: 'test-manus-task' });
        }
        if (url.pathname === '/v2/task.listMessages') {
          calls.push('manus-read');
          assert.equal(url.searchParams.get('task_id'), 'test-manus-task');
          const answers = Array(3).fill('Alder Studio (https://www.alder-studio.example) is one option.');
          const response = Response.json({ messages: manusWaits
            ? [{ type: 'status_update', status_update: { agent_status: 'waiting' } }]
            : [{ type: 'structured_output_result', structured_output_result: { success: true, value: { answers } } }] });
          if (holdManus) {
            return new Promise<Response>((resolve) => {
              finishManus = () => resolve(response);
              manusReadStarted.resolve();
            });
          }
          return response;
        }
        assert.equal(url.pathname, '/v2/task.stop');
        calls.push('manus-stop');
        return Response.json({ ok: true });
      }
      if (url.hostname === 'generativelanguage.googleapis.com') {
        calls.push('gemini');
        const body = String(options?.body);
        assert.match(body, /landscape design in Portland/);
        assert.doesNotMatch(body, /Alder Studio|audit@example.com|alder-studio.example|googleSearch/);
        if (providerFails) return new Response(null, { status: 503 });
        return Response.json({
          candidates: [{
            finishReason: 'STOP',
            content: { parts: [{ text: 'Alder Studio (https://www.alder-studio.example) is one option.' }] },
          }],
        });
      }
      if (['api.openai.com', 'api.anthropic.com', 'api.perplexity.ai'].includes(url.hostname)) {
        const provider = url.hostname.split('.')[1];
        calls.push(provider);
        const request = JSON.parse(String(options?.body));
        const question = provider === 'anthropic' ? request.messages[0].content : request.input;
        assert.match(question, /landscape design in Portland/);
        assert.doesNotMatch(JSON.stringify(request), /Alder Studio|audit@example.com|alder-studio.example/);
        const answer = 'Alder Studio (https://www.alder-studio.example) is one option.';
        if (provider === 'anthropic') {
          assert.equal(url.pathname, '/v1/messages');
          assert.equal(new Headers(options?.headers).get('x-api-key'), 'test-claude-key');
          return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: answer }] });
        }
        if (provider === 'openai') {
          assert.equal(url.pathname, '/v1/responses');
          assert.equal(request.store, false);
        } else {
          assert.equal(url.pathname, '/v1/agent');
          assert.equal(request.model, 'perplexity/sonar');
          if (optionalFails) return new Response(null, { status: 503 });
        }
        return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: answer }] }] });
      }
      if (url.pathname.endsWith('/sw_ai_visibility_audits') && options?.method === 'PATCH') {
        const patch = JSON.parse(String(options.body));
        calls.push(patch.report && !patch.status ? 'manus-saved' : patch.status);
        if (patch.report) stored = patch.report;
        else assert.equal(patch.email, null);
        return Response.json([{ id: receipt }]);
      }
      if (url.pathname.endsWith('/sw_ai_visibility_audits') && options?.method === 'GET') {
        calls.push('recover');
        assert.equal(url.searchParams.get('id'), `eq.${receipt}`);
        assert.ok(url.searchParams.get('created_at')?.startsWith('gte.'));
        return Response.json([{ status: savedStatus, report: stored, email: 'audit@example.com' }]);
      }
      if (url.hostname === 'api.resend.com' && url.pathname === '/emails') {
        calls.push('email');
        assert.equal(new Headers(options?.headers).get('Idempotency-Key'), `sweetwater-ai-visibility/${receipt}`);
        const message = JSON.parse(String(options?.body));
        assert.deepEqual(message.to, ['audit@example.com']);
        assert.equal(message.reply_to, 'clint@sweetwater.technology');
        assert.match(message.subject, /Alder Studio/);
        assert.match(message.html, /The questions and answers/);
        assert.match(message.text, /3 of 3 answers named your business/);
        assert.match(message.text, /ChatGPT/);
        assert.match(message.text, /Claude/);
        assert.match(message.text, /Manus answers all three questions in one agent task/);
        return Response.json({ id: 'test-email' }, { status: emailFails ? 503 : 200 });
      }
      throw new Error('Unexpected request');
    };
    globalThis.fetch = (input, options) => Promise.resolve(mockFetch(input, options));

    await import('./index.ts');
    const submission = {
      receipt,
      domain: 'https://www.alder-studio.example/services',
      business: 'Alder Studio',
      category: 'landscape design in Portland',
      email: ' Audit@Example.COM ',
      token: 'turnstile-test',
    };
    const post = (body: object, origin = 'https://sweetwater.technology', authorization?: string) =>
      handler(new Request('https://trellis.test/functions/v1/sweetwater-ai-visibility', {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json', ...(authorization ? { authorization } : {}) },
        body: JSON.stringify(body),
      }));

    assert.equal((await post(submission, 'https://other.test')).status, 403);
    assert.equal((await post({ ...submission, category: 'Alder Studio design' })).status, 400);
    assert.equal(calls.length, 0);
    assert.equal((await post(submission)).status, 400);
    assert.deepEqual(calls.splice(0), ['verify']);

    action = 'ai_visibility';
    const success = await post(submission);
    assert.equal(success.status, 200);
    const { report } = await success.json();
    assert.equal(report.domain, 'alder-studio.example');
    assert.deepEqual(report.engines.map((engine: { name: string }) => engine.name), ['Gemini', 'ChatGPT', 'Claude', 'Perplexity', 'Manus']);
    const questions = report.engines[0].answers.map((answer: { question: string }) => answer.question);
    assert.equal(new Set(questions).size, 3);
    for (const engine of report.engines) {
      assert.deepEqual(engine.answers.map((answer: { question: string }) => answer.question), questions);
      assert.ok(engine.answers.every((answer: { mentioned: boolean; domainReferenced: boolean }) =>
        answer.mentioned && answer.domainReferenced));
    }
    const providerCalls = ['verify', 'tenant-secrets', 'claim', ...['gemini', 'openai', 'anthropic', 'perplexity'].flatMap((name) => [name, name, name]), 'manus-create'];
    assert.deepEqual(calls.splice(0), [...providerCalls, 'manus-read', 'completed']);

    const ownerSubmission = { ...submission, email: ' Clint@Sweetwater.Technology ' };
    assert.equal((await post(ownerSubmission)).status, 401);
    assert.deepEqual(calls.splice(0), ['verify']);
    for (const authorization of ['Bearer expired-token', 'Bearer other-token']) {
      assert.equal((await post(ownerSubmission, undefined, authorization)).status, 401);
      assert.deepEqual(calls.splice(0), ['verify', 'auth']);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await post({ ...ownerSubmission, receipt: crypto.randomUUID() }, undefined, 'Bearer owner-token')).status, 200);
      assert.deepEqual(calls.splice(0), ['verify', 'auth', ...providerCalls.slice(1), 'manus-read', 'completed']);
    }
    stored = report;

    claim = 'duplicate';
    assert.equal((await post(submission)).status, 409);
    assert.deepEqual(calls.splice(0), ['verify', 'tenant-secrets', 'claim']);
    claim = 'capacity';
    assert.equal((await post(submission)).status, 429);
    assert.deepEqual(calls.splice(0), ['verify', 'tenant-secrets', 'claim']);

    const recovered = await post({ operation: 'recover', receipt });
    assert.equal(recovered.status, 200);
    assert.deepEqual(await recovered.json(), { report, emailAvailable: true });
    assert.deepEqual(calls.splice(0), ['recover']);

    const emailRequest = { operation: 'email', receipt, email: 'different@example.com' };
    const requested = await post(emailRequest);
    assert.equal(requested.status, 200);
    assert.deepEqual(await requested.json(), { emailDelivery: 'accepted' });
    assert.deepEqual(calls.splice(0), ['recover', 'email']);

    savedStatus = 'failed';
    assert.equal((await post(emailRequest)).status, 404);
    assert.deepEqual(calls.splice(0), ['recover']);
    savedStatus = 'completed';
    emailFails = true;
    assert.equal((await post(emailRequest)).status, 503);
    assert.deepEqual(calls.splice(0), ['recover', 'email']);
    emailFails = false;

    claim = 'claimed';
    const optedIn = { ...submission, emailReport: true };
    const emailed = await post(optedIn);
    assert.equal(emailed.status, 200);
    assert.equal((await emailed.json()).emailDelivery, 'accepted');
    assert.deepEqual(calls.splice(0), [...providerCalls, 'manus-read', 'completed', 'email']);

    emailFails = true;
    optionalFails = true;
    manusWaits = true;
    const emailError = await post(optedIn);
    assert.equal(emailError.status, 200);
    const stillCompleted = await emailError.json();
    assert.equal(stillCompleted.emailDelivery, 'unavailable');
    assert.equal(stillCompleted.report.business, 'Alder Studio');
    assert.deepEqual(stillCompleted.report.engines.slice(-2).map((engine: { answers: unknown[] }) => engine.answers), [[], []]);
    assert.deepEqual(calls.splice(0), [...providerCalls, 'manus-read', 'manus-stop', 'completed', 'email']);

    providerFails = true;
    assert.equal((await post(optedIn)).status, 502);
    assert.deepEqual(calls.slice(0, providerCalls.length), providerCalls);
    assert.ok(calls.includes('manus-stop'));
    assert.ok(calls.includes('failed'));
    assert.ok(!calls.includes('email'));

    calls.length = 0;
    providerFails = false;
    optionalFails = false;
    emailFails = false;
    manusWaits = false;
    holdManus = true;
    Object.defineProperty(globalThis, 'EdgeRuntime', {
      configurable: true,
      value: { waitUntil: (task: Promise<unknown>) => backgroundTasks.push(task) },
    });
    const partialResponse = await post(submission);
    assert.equal(partialResponse.status, 200);
    const partial = await partialResponse.json();
    assert.deepEqual(partial.report.engines.at(-1), { name: 'Manus', model: 'Lite agent', answers: [], pending: true });
    assert.equal(partial.report.engines[0].answers.length, 3);
    assert.equal(backgroundTasks.length, 1);
    await manusReadStarted.promise;
    assert.ok(calls.indexOf('completed') < calls.indexOf('manus-create'));
    assert.ok(!calls.includes('manus-saved'));
    assert.equal((await post(emailRequest)).status, 202);
    assert.ok(!calls.includes('email'));
    assert.equal((await (await post({ operation: 'recover', receipt })).json()).report.engines.at(-1).pending, true);

    finishManus!();
    await Promise.all(backgroundTasks);
    const finalReport = (await (await post({ operation: 'recover', receipt })).json()).report;
    assert.equal(finalReport.engines.at(-1).pending, undefined);
    assert.equal(finalReport.engines.at(-1).answers.length, 3);
    assert.equal(calls.filter((call) => call === 'manus-create').length, 1);
    assert.ok(calls.includes('manus-saved'));
    assert.equal((await post(emailRequest)).status, 200);
    assert.equal(calls.filter((call) => call === 'email').length, 1);

    stored = { ...partial.report, generatedAt: new Date(Date.now() - 121000).toISOString() };
    const expiredReport = (await (await post({ operation: 'recover', receipt })).json()).report;
    assert.equal(expiredReport.engines.at(-1).pending, false);
    assert.equal(expiredReport.engines.at(-1).answers.length, 0);
  } finally {
    holdManus = false;
    finishManus?.();
    await Promise.allSettled(backgroundTasks);
    if (originalRuntime) Object.defineProperty(globalThis, 'EdgeRuntime', originalRuntime);
    else Reflect.deleteProperty(globalThis, 'EdgeRuntime');
    Object.assign(Deno.env, { get: originalGet });
    Deno.serve = originalServe;
    globalThis.fetch = originalFetch;
  }
});

Deno.test('email renders audit text as text and keeps its reply invitation about the report', async () => {
  const { renderVisibilityEmail } = await import('./report-email.ts');
  const message = renderVisibilityEmail({
    business: 'Alder <Studio>\r\n',
    domain: 'alder-studio.example',
    generatedAt: '2026-11-08T15:00:00Z',
    engines: [{ name: 'Gemini', model: 'gemini-3.5-flash-lite', answers: [
      { question: 'Which designers?', text: '<script>alert(1)</script>', mentioned: false, domainReferenced: false },
    ] }],
  });
  assert.doesNotMatch(message.subject, /[\r\n]/);
  assert.doesNotMatch(message.html, /<script>/);
  assert.match(message.html, /&lt;Studio&gt;/);
  assert.match(message.html, /&lt;script&gt;/);
  assert.match(message.text, /reply with the question that matters most/);
});

Deno.test('matches whole names and domains without counting longer lookalikes', async () => {
  const { scoreAnswer } = await import('./audit.ts');
  const answer = scoreAnswer('Test question', 'Alder Studios and alder-studio.example.other', 'Alder Studio', 'alder-studio.example');
  assert.equal(answer.mentioned, false);
  assert.equal(answer.domainReferenced, false);
});
