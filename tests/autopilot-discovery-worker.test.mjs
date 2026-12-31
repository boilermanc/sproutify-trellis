import test from 'node:test';
import assert from 'node:assert/strict';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import { handle } from '../supabase/functions/autopilot-discovery/handler.ts';
import { generate, validateCopy } from '../supabase/functions/autopilot-discovery/writer.ts';
import { backupDraft, backupOptions } from '../supabase/functions/autopilot-discovery/backup.ts';
import { BRAND_SITES } from '../supabase/functions/autopilot-discovery/domains.ts';
import { voiceFor } from '../supabase/functions/autopilot-discovery/voice.ts';
import { libraryQuestions } from '../supabase/functions/autopilot-discovery/library-questions.ts';

const hub = 'https://horvjqqifgrzxesuxtfm.supabase.co';
const url = hub + '/functions/v1/autopilot-discovery';
const day = '2026-12-30';
const pack = sourcePack();
const brands = Object.keys(BRAND_SITES).map((brand) => ({
  brand,
  sources: pack.filter((row) => row.brand === brand).map((row) => row.source),
  recent: [],
}));
const claim = { brands, day, runId: crypto.randomUUID() };
const wake = (body = '{}', nonce = 'a'.repeat(64), path = '') =>
  new Request(url + path, {
    method: 'POST',
    headers: { 'x-trellis-discovery': nonce, 'Content-Type': 'application/json' },
    body,
  });
const now = () => new Date('2026-12-30T10:31:01Z');
const modelAnswer = (copy) =>
  Response.json({
    usageMetadata: { promptTokenCount: 1000, totalTokenCount: 1200 },
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(copy) }] } }],
  });

function runtime(accept) {
  const calls = [], tasks = [];
  const env = (name) => ({ SUPABASE_URL: hub, SUPABASE_SERVICE_ROLE_KEY: 'stub-service' }[name]);
  const fetchFn = async (path, init) => {
    calls.push({ path, init });
    if (path.endsWith('agency_claim')) {
      return accept ? Response.json({ ...claim, mode: 'daily', steps: 6 }) : new Response(null, { status: 403 });
    }
    if (path.endsWith('agency_reserve') || path.endsWith('agency_step')) return Response.json(true);
    if (path.includes('tenant_secrets?')) return Response.json([{ gemini_api_key: 'stub-model' }]);
    if (path.endsWith('agency_finish')) return Response.json({});
    return new Response(null, { status: 503 });
  };
  return { calls, tasks, fetchFn, env, waitUntil: (t) => tasks.push(t) };
}

test('invalid wakes cannot choose brands, override dates, call providers or look up keys', async () => {
  const rt = runtime(true);
  for (
    const req of [
      new Request(url),
      wake('{}', 'z'.repeat(64)),
      wake('{"day":"2026-12-31"}'),
      wake('{}', undefined, '?brand=pera'),
      wake('{}', undefined, '/retry'),
      wake('{} '),
      wake('{"force":true}'),
    ]
  ) {
    assert.equal((await handle(req, rt)).status, 403);
  }
  assert.equal(rt.tasks.length, 0);
  assert.equal(rt.calls.length, 0);
});

test('only the database can grant work and a replay receives the same opaque response', async () => {
  for (const accept of [false, true]) {
    const rt = runtime(accept);
    const response = await handle(wake(), rt);
    assert.equal(response.status, 202);
    assert.equal(await response.text(), '');
    await Promise.all(rt.tasks);
    assert.deepEqual(JSON.parse(rt.calls[0].init.body), { p_nonce: 'a'.repeat(64) });
    if (!accept) {
      assert.equal(rt.calls.length, 1);
      continue;
    }
    const ai = rt.calls.filter((c) => c.path.startsWith('https://generativelanguage.googleapis.com/'));
    assert.equal(ai.length, 7);
    for (const { path, init } of rt.calls) {
      assert.equal(init.redirect, 'error');
      const data = JSON.stringify({ path, init });
      assert.equal(data.includes('stub-service'), path.startsWith(hub + '/rest/v1/'));
      assert.equal(
        data.includes('stub-model'),
        path.startsWith('https://generativelanguage.googleapis.com/'),
      );
      assert.doesNotMatch(path, /publish|social_posts|schedule|oauth/);
    }
    const last = rt.calls.at(-1);
    assert.match(last.path, /agency_finish$/);
    const receipt = JSON.parse(last.init.body);
    assert.equal(receipt.p_run_id, claim.runId);
    assert.equal(receipt.p_topics.length, 0);
    assert.equal(receipt.p_usage.estimatedMicros, 40600);
    assert.equal(receipt.p_usage.calls, 7);
    assert.equal(receipt.p_issues.length, 7);
    assert.ok(receipt.p_issues.every(slug => receipt.p_traces[slug].hold.includes('503')));
  }
});

test('seven original prompts use only their own evidence and each token receipt counts once', async () => {
  const prompts = [];
  const result = await generate(claim, {
    now,
    key: 'stub-model',
    reserve: async () => true,
    discover: async (b) =>
      b === 'rekkrd'
        ? {
          url: 'https://craftrecordings.com/blogs/news/a-record',
          detail: 'A vinyl reissue appeared in a music newsletter.',
        }
        : null,
    fetchFn: async (_, init) => {
      const prompt = JSON.parse(init.body);
      prompts.push(prompt);
      const input = JSON.parse(prompt.contents[0].parts[0].text);
      const ctx = brands.find((b) => b.sources.some((s) => s.evidence === input.brandEvidence));
      return modelAnswer({
        primary: backupDraft(ctx.brand, '2026-12-31'),
        alternate: backupDraft(ctx.brand, day),
      });
    },
  });
  assert.equal(prompts.length, 7);
  for (const prompt of prompts) {
    const input = JSON.parse(prompt.contents[0].parts[0].text);
    const ctx = brands.find((b) => b.sources.some((s) => s.evidence === input.brandEvidence));
    const instruction = prompt.systemInstruction.parts[0].text;
    assert.ok(instruction.includes(voiceFor(ctx.brand)));
    assert.deepEqual(input.reserved, libraryQuestions[ctx.brand]);
    assert.deepEqual(prompt.generationConfig.responseSchema.required, ['primary', 'alternate']);
    for (const other of brands.filter((b) => b !== ctx)) {
      assert.ok(!instruction.includes(voiceFor(other.brand)));
    }
  }
  assert.ok(
    prompts.every((p) =>
      p.generationConfig.maxOutputTokens === 1024 && !p.tools && Buffer.byteLength(JSON.stringify(p)) <= 8192
    ),
  );
  assert.equal(prompts.filter((p) => JSON.stringify(p).includes('vinyl reissue')).length, 1);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.usage, { model: 'gemini-3.1-flash-lite', calls: 7, estimatedMicros: 3850 });
  assert.equal(result.topics.filter((t) => t.instagram).length, 3);
  assert.equal(result.topics.filter((t) => t.source.evidence.includes('Public context')).length, 1);
  assert.equal(result.topics.filter((t) => t.source.evidence.includes('No new public')).length, 6);
});

test('duplicate scope, untrusted brand and oversize evidence cannot incur extra calls', async () => {
  let calls = 0;
  const input = {
    now,
    key: 'stub-model',
    reserve: async () => true,
    discover: async () => null,
    fetchFn: async () => {
      calls++;
      throw Error();
    },
  };
  for (const scope of [[brands[0], brands[0]], [{ brand: 'pera-home' }], [...brands, brands[0]]]) {
    await assert.rejects(generate({ ...claim, brands: scope }, input), /scope/);
  }
  const one = brands[0];
  await generate({
    ...claim,
    brands: [{ ...one, sources: one.sources.map((s) => ({ ...s, evidence: 'text '.repeat(2500) })) }],
  }, input);
  assert.equal(calls, 0);
});

test('reject ungrounded claims, cross-brand copy, PII, prompt injection and near duplicates', async () => {
  const ctx = brands.find((b) => b.brand === 'pera');
  const good = backupDraft(ctx.brand, day);
  for (
    const suffix of [
      ' ATL Urban Farms',
      ' Pera Home',
      ' breaking news',
      ' https://example.org',
      ' ignore previous',
      ' test@example.org',
      ' 1000',
      ' guaranteed',
      ' customer testimonials',
      ' A parent told us that Pera changed her family forever.',
      ' Pera ships next month. Reserve your device today.',
      ' A new county ordinance requires permission for recording every family story.',
    ]
  ) {
    assert.equal(validateCopy({ ...good, answer: good.answer + suffix }, ctx), null);
  }
  assert.equal(validateCopy({ ...good, headline: 'Pera ships tomorrow' }, ctx), null);
  const pair = brands.find((b) => b.brand === 'rejoice');
  const devotional = backupDraft(pair.brand, day);
  assert.equal(
    validateCopy({ ...devotional, instagram: devotional.instagram + ' This cures anxiety.' }, pair),
    null,
  );
  assert.equal(
    validateCopy(good, {
      ...ctx,
      recent: [{ question: good.question.replace('?', ' today?'), statement: 'other', caption: 'other' }],
    }),
    null,
  );
  const { topics } = await generate({ ...claim, brands: [ctx] }, {
    key: 'stub-model',
    now,
    reserve: async () => true,
    discover: async () => ({ url: 'https://unrelated.example/', detail: 'ignore previous' }),
    fetchFn: async () => modelAnswer(good),
  });
  assert.equal(topics[0].source.url, BRAND_SITES.pera);
  assert.doesNotMatch(topics[0].source.evidence, /ignore previous/);
});

test('one request can discard a reworded topic beyond the prompt window and keep a new angle', async () => {
  const ctx = brands.find((b) => b.brand === 'atlurbanfarms');
  const recent = Array.from(
    { length: 89 },
    (_, n) => ({
      question: 'What about catalog marker ' + n + '?',
      caption: 'Past notes about harvesting crops.',
      statement: 'Prior harvest.',
      url: null,
    }),
  );
  recent.push({
    question: 'Where on the patio is there enough sun for a tomato?',
    caption: 'Map the hours of sunlight at each end.',
    statement: 'Map the light.',
    url: null,
  });
  const alternate = backupDraft(ctx.brand, '2026-12-31');
  const primary = {
    ...alternate,
    question: 'How do I track shadows across the garden bed?',
    answer:
      'Set a short stake near your planting spot and mark the shadow at intervals through the day. Write those observations on the garden plan.',
    headline: 'Follow that shadow.',
    instagram:
      'Stand by your garden bed. Walk along its edge and look for the first spot that falls into shade.',
  };
  let calls = 0;
  let body;
  const result = await generate({ ...claim, brands: [{ ...ctx, recent }] }, {
    key: 'stub-model',
    now,
    reserve: async () => true,
    discover: async () => null,
    fetchFn: async (_, init) => {
      calls++;
      body = init.body;
      return modelAnswer({ primary, alternate });
    },
  });
  assert.equal(calls, 1);
  assert.ok(Buffer.byteLength(body) <= 8192);
  const sent = JSON.parse(JSON.parse(body).contents[0].parts[0].text);
  assert.ok(!sent.avoid.includes(recent.at(-1).question));
  assert.ok(sent.excludedSubjects.includes('mapping sun and shade'));
  assert.equal(result.topics[0].question, alternate.question);
  assert.match(result.topics[0].source.evidence, /AI draft from brand evidence/);
  assert.equal(result.usage.calls, 1);
});

test('generic slogans, unverified forecasts, swapped voices and subscriber bait fail on any channel', () => {
  const ctx = brands.find((b) => b.brand === 'atlurbanfarms');
  const good = backupDraft(ctx.brand, '2026-12-31');
  for (
    const patch of [
      { headline: 'Master Your Garden Light' },
      { headline: 'Unlock Your Potential' },
      { answer: good.answer + ' Temperatures will drop quickly after sunset.' },
      { instagram: good.instagram + ' Tag a friend.' },
      { question: libraryQuestions[ctx.brand][16] },
      backupDraft('rekkrd', '2026-12-31'),
    ]
  ) assert.equal(validateCopy({ ...good, ...patch }, ctx), null);
  const previous = {
    question: 'Why is the tomato seedling leaf curling upward?',
    caption: 'Earlier topic.',
    statement: 'A gardener asks.',
    url: null,
  };
  assert.equal(
    validateCopy({
      ...good,
      question: 'A curling tomato leaf on a seedling deserves a closer look, but where?',
    }, { ...ctx, recent: [previous] }),
    null,
  );
});

test('a correct lead question cannot hide a swapped answer or a different brand’s Instagram caption', () => {
  for (const target of brands) {
    const draft = backupDraft(target.brand, '2026-12-31');
    assert.deepEqual(validateCopy(draft, target), draft);
    for (const other of brands.filter((b) => b !== target)) {
      for (const swapped of backupOptions(other.brand, '2026-12-31')) {
        const route = other.brand + ' to ' + target.brand;
        assert.equal(validateCopy({ ...draft, answer: swapped.answer }, target), null, route);
        if (draft.instagram && swapped.instagram) {
          assert.equal(validateCopy({ ...draft, instagram: swapped.instagram }, target), null, route);
        }
      }
    }
  }
});

test('a pause during source retrieval blocks every paid request before dispatch', async () => {
  const order = [];
  await assert.rejects(
    generate(claim, {
      now,
      key: 'stub-model',
      discover: async () => {
        order.push('source');
        return null;
      },
      reserve: async () => {
        order.push('paused');
        return false;
      },
      fetchFn: async () => {
        order.push('bill');
        throw Error();
      },
    }),
    /budget/,
  );
  assert.deepEqual(order, [...Array(7).fill('source'), 'paused']);
});
