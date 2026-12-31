import assert from 'node:assert/strict';
import test from 'node:test';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import { handle } from '../supabase/functions/autopilot-discovery/handler.ts';
import { generateAgency } from '../supabase/functions/autopilot-discovery/agency-worker.ts';
import { backupOptions } from '../supabase/functions/autopilot-discovery/backup.ts';
import { BRAND_SITES } from '../supabase/functions/autopilot-discovery/domains.ts';
import { artworkFor } from '../services/autopilot/artwork.ts';

const hub = 'https://horvjqqifgrzxesuxtfm.supabase.co';
const pack = sourcePack();
const brands = Object.keys(BRAND_SITES).map(brand => ({
  brand, sources: pack.filter(r => r.brand === brand).map(r => r.source),
  recent: [{ question: 'Earlier item from ' + brand, day: '2026-12-29', statement: 'A different topic',
    caption: 'Previously reviewed detail', url: null }],
}));
const day = '2026-12-31';
const makeClaim = mode => ({ runId: crypto.randomUUID(), mode, day, steps: mode === 'daily' ? 6 : 5, brands });
const ids = [1, 2, 3, 4, 5];
function modelResponse(brand, step, steps) {
  const reason = 'The evidence and the practical takeaway agree.';
  if (step === 1) return { ideas: ids.map(id => ({ theme: 'A new subject for a local reader ' + id, source: 1 })) };
  if (step === 2) return { votes: ids.map(id => ({ id, audience: 95, brand: 96, originality: 90, supported: true, fresh: true, reason })) };
  if (step === 3) return { drafts: backupOptions(brand, day).slice(0, 3) };
  if (step === 4) return { votes: ids.slice(0, 3).map(id => ({
    id, hook: 92, voice: 91, value: 95, supported: true, onBrief: true, reason,
    ...(steps === 5 ? { art: 'type' } : {}),
  })) };
  if (step !== steps) return { art: 'type' };
  return { grounded: true, fresh: true, voice: true, visual: true, useSignal: false, reason };
}

for (const mode of ['daily', 'comparison']) {
  test(mode + ' wake checks each step and closes the ledger once with all ten channel drafts', async () => {
    const claim = makeClaim(mode), pending = [], observed = [], requests = [], reports = [], tasks = [];
    const env = name => ({ SUPABASE_URL: hub, SUPABASE_SERVICE_ROLE_KEY: 'service-fixture', GEMINI_API_KEY: 'writer-fixture' })[name];
    const fetchFn = async (url, init) => {
      if (url.startsWith(hub + '/rest/v1/rpc/')) {
        const data = JSON.parse(init.body);
        requests.push(url.split('/').at(-1));
        if (url.endsWith('agency_claim')) return Response.json(claim);
        if (url.endsWith('agency_reserve')) return Response.json(true);
        if (url.endsWith('agency_step')) {
          pending.push(data);
          return Response.json(true);
        }
        if (url.endsWith('agency_finish')) {
          reports.push(data);
          return Response.json({});
        }
        throw Error('Unexpected RPC');
      }
      if (!url.startsWith('https://generativelanguage.googleapis.com/')) return new Response(null, { status: 503 });
      const authorization = pending.shift();
      observed.push({ authorization, url, init });
      const value = modelResponse(authorization.p_brand, authorization.p_step, claim.steps);
      return Response.json({
        usageMetadata: { promptTokenCount: 1200, totalTokenCount: 1600 },
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }],
      });
    };
    const req = new Request(hub + '/functions/v1/autopilot-discovery', {
      method: 'POST', body: '{}', headers: { 'x-trellis-discovery': '3'.repeat(64), 'content-type': 'application/json' },
    });
    assert.equal((await handle(req, { env, fetchFn, waitUntil: t => tasks.push(t) })).status, 202);
    await Promise.all(tasks);
    assert.equal(reports.length, 1);
    const receipt = reports[0], n = claim.steps * 7;
    assert.equal(requests.length, n + 3);
    assert.equal(observed.length, n, JSON.stringify(receipt.p_traces).slice(0, 500));
    assert.equal(pending.length, 0);
    assert.deepEqual(receipt.p_usage, { calls: n, estimatedMicros: 900 * n, model: 'gemini-3.1-flash-lite' });
    assert.deepEqual(receipt.p_issues, []);
    assert.equal(receipt.p_topics.length, 7);
    assert.equal(receipt.p_topics.filter(t => t.instagram).length, 3);
    for (const ctx of brands) {
      const sent = observed.filter(x => x.authorization.p_brand === ctx.brand);
      assert.deepEqual(sent.map(x => x.authorization.p_step), Array.from({ length: claim.steps }, (_, i) => i + 1));
      for (const { url, init, authorization } of sent) {
        assert.equal(authorization.p_run_id, claim.runId);
        assert.ok(url.endsWith('/models/gemini-3.1-flash-lite:generateContent'));
        assert.equal(init.redirect, 'error');
        assert.ok(Buffer.byteLength(init.body) <= 11264);
        assert.equal(JSON.parse(init.body).generationConfig.maxOutputTokens, 1450);
        assert.ok(!init.body.includes('service-fixture'));
        for (const other of brands.filter(b => b.brand !== ctx.brand)) {
          assert.ok(!init.body.includes(other.recent[0].question));
        }
      }
      const trace = receipt.p_traces[ctx.brand];
      assert.equal(trace.ideas.length, 5);
      assert.equal(trace.drafts.length, 3);
      const winner = receipt.p_topics.find(t => t.brand === ctx.brand);
      assert.equal(winner.source.url, BRAND_SITES[ctx.brand]);
      const { card } = pack.find(r => r.brand === ctx.brand);
      assert.equal(artworkFor({ ...winner, card: { ...card, creativeDirectionId: 'agency:' + trace.art } }, day), null);
    }
    assert.doesNotMatch(JSON.stringify(receipt), /writer-fixture|service-fixture|nonce|Authorization/);
  });
}

test('scope and budget fail before spending, interrupted authorizations do not retry', async () => {
  const claim = makeClaim('daily');
  let calls = 0;
  const input = {
    key: 'fixture', now: () => new Date(), discover: async () => null, reserve: async () => true,
    authorize: async (_, step) => step < 2,
    fetchFn: async () => {
      calls++;
      return Response.json({ candidates: [{ finishReason: 'STOP',
        content: { parts: [{ text: JSON.stringify(modelResponse('pera', 1, 6)) }] } }] });
    },
  };
  for (const bad of [{ steps: 7 }, { brands: [brands[1], brands[1]] }, { brands: [{ brand: 'pera-home' }] },
    { steps: 5, mode: 'comparison', day: '2027-01-01' }]) {
    await assert.rejects(generateAgency({ ...claim, ...bad }, input), /scope/);
  }
  await assert.rejects(generateAgency(claim, { ...input, reserve: async () => false }), /budget/);
  assert.equal(calls, 0);
  const result = await generateAgency(claim, input);
  assert.equal(calls, 7);
  assert.equal(result.usage.estimatedMicros, 7 * 5800);
  assert.equal(result.topics.length, 0);
  assert.ok(brands.every(({ brand }) => result.traces[brand].hold.includes('authorized')));
});
