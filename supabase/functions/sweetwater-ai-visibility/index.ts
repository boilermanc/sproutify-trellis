import { buyerQuestions, includesName, normalizeDomain, readText } from './audit.ts';
import { compareProviders, providersReady, type Engine } from './providers.ts';
import { renderVisibilityEmail, type VisibilityReport } from './report-email.ts';
import { checkManus } from './manus.ts';

const action = 'ai_visibility';
const ownerEmail = 'clint@sweetwater.technology';
const organizationId = '00000000-0000-0000-0000-000000000001';
const origin = Deno.env.get('AI_VISIBILITY_ORIGIN') || 'https://sweetwater.technology';
const host = new URL(origin).hostname;
const url = Deno.env.get('SUPABASE_URL');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const turnstileSecret = Deno.env.get('AI_VISIBILITY_TURNSTILE_SECRET');
const emailKey = Deno.env.get('RESEND_API_KEY');
const emailFrom = Deno.env.get('AI_VISIBILITY_EMAIL_FROM');
const emailAvailable = Boolean(emailKey && emailFrom);
const claudeKey = Deno.env.get('ANTHROPIC_API_KEY')?.trim();
const manusKey = Deno.env.get('MANUS_API_KEY')?.trim();
const receiptPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers': 'content-type, authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Vary': 'Origin',
};

const reply = (status: number, body: unknown) => Response.json(body, { status, headers });
const auditTable = 'sw_ai_visibility_audits';

function settleExpiredSearch(report: VisibilityReport): VisibilityReport {
  if (Date.now() - Date.parse(report.generatedAt) < 120000) return report;
  return { ...report, engines: report.engines.map((engine) => engine.pending ? { ...engine, pending: false } : engine) };
}

async function db(path: string, method: string, body?: object) {
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: {
      'apikey': serviceKey!,
      'Authorization': `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Trellis request failed (${response.status})`);
  return response.json();
}

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Missing body');
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 8192) {
      void reader.cancel().catch(() => undefined);
      throw new Error('Body too large');
    }
    text += decoder.decode(value, { stream: true });
  }
  const body = JSON.parse(text + decoder.decode());
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Expected an object');
  return body as Record<string, unknown>;
}

async function verify(token: string) {
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: turnstileSecret!, response: token }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('Turnstile unavailable');
  const result = await response.json();
  return result.success === true && result.action === action && result.hostname === host;
}

async function verifyOwner(authorization: string | null) {
  if (!authorization || !/^Bearer [\w.-]+$/.test(authorization)) return false;
  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: serviceKey!, Authorization: authorization },
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 401 || response.status === 403) return false;
  if (!response.ok) throw new Error(`Trellis Auth request failed (${response.status})`);
  const user = await response.json();
  return user.role === 'authenticated' && user.is_anonymous !== true &&
    typeof user.email_confirmed_at === 'string' && readText(user.email).toLowerCase() === ownerEmail;
}

async function sendReport(id: string, email: string, report: VisibilityReport) {
  if (!emailKey || !emailFrom) return 'unavailable';
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${emailKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `sweetwater-ai-visibility/${id}`,
      },
      body: JSON.stringify({
        from: emailFrom,
        to: [email],
        reply_to: 'clint@sweetwater.technology',
        ...renderVisibilityEmail(report),
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) return 'accepted';
    console.warn('Visibility email provider rejected request', response.status);
  } catch {
    console.warn('Visibility email request could not complete');
  }
  return 'unavailable';
}

Deno.serve(async (request) => {
  if (request.headers.get('origin') !== origin) return reply(403, { error: 'Origin denied' });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (!url || !serviceKey) {
    return reply(503, { error: 'Audits unavailable' });
  }
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return reply(400, { error: 'Expected JSON' });
  }

  let body: Record<string, unknown>;
  try {
    body = await readBody(request);
  } catch {
    return reply(400, { error: 'Invalid request' });
  }

  const id = readText(body.receipt);
  if (!receiptPattern.test(id)) return reply(400, { error: 'Invalid receipt' });

  try {
    if (body.operation === 'recover' || body.operation === 'email') {
      // The short-lived receipt authorizes access to this audit, never a different recipient.
      const cutoff = encodeURIComponent(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
      const [audit] = await db(`${auditTable}?id=eq.${id}&created_at=gte.${cutoff}&select=status,report,created_at,email`, 'GET');
      if (body.operation === 'email') {
        if (audit?.status !== 'completed' || !audit.email || !audit.report) {
          return reply(404, { error: 'Report unavailable' });
        }
        const report = settleExpiredSearch(audit.report);
        if (report.engines.some((engine) => engine.pending)) {
          return reply(202, { emailDelivery: 'pending' });
        }
        const emailDelivery = await sendReport(id, audit.email, report);
        return reply(emailDelivery === 'accepted' ? 200 : 503, { emailDelivery });
      }
      if (audit?.status === 'completed') {
        return reply(200, { report: settleExpiredSearch(audit.report), emailAvailable: emailAvailable && Boolean(audit.email) });
      }
      if (audit?.status === 'running' && Date.now() - Date.parse(audit.created_at) < 5 * 60 * 1000) {
        return reply(202, { status: 'running' });
      }
      return reply(404, { error: 'Report unavailable' });
    }

    if (!turnstileSecret || !providersReady) return reply(503, { error: 'Audits unavailable' });

    const email = readText(body.email).toLowerCase();
    const domain = normalizeDomain(readText(body.domain));
    const business = readText(body.business);
    const category = readText(body.category);
    const token = readText(body.token);
    const validCategory = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ,.&'’()\/-]{2,99}$/u.test(category);
    if (!domain || business.length < 2 || business.length > 100 || !validCategory ||
        includesName(category, business) || category.toLowerCase().includes(domain) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !token || token.length > 2048) {
      return reply(400, { error: 'Enter an email, website, business name, and an unbranded buyer category.' });
    }

    if (!await verify(token)) return reply(400, { error: 'Verification expired or failed.' });

    const ownerTest = email === ownerEmail;
    if (ownerTest && !await verifyOwner(request.headers.get('authorization'))) {
      return reply(401, { error: 'Sign in to the Sweetwater portal with this email to run an owner test.' });
    }

    const [secrets] = claudeKey && manusKey ? [] : await db(
      `tenant_secrets?organization_id=eq.${organizationId}&select=anthropic_api_key,manus_api_key`, 'GET',
    );
    const keys = {
      claude: claudeKey || readText(secrets?.anthropic_api_key),
      manus: manusKey || readText(secrets?.manus_api_key),
    };
    if (!keys.claude) return reply(503, { error: 'Audits unavailable' });

    const claim = await db('rpc/sw_claim_ai_visibility_audit', 'POST', {
      ...(ownerTest ? { p_owner_test: true } : {}),
      p_id: id, p_email: email, p_domain: domain, p_business: business, p_category: category,
    });
    if (claim === 'duplicate') return reply(409, { error: 'This email has already started or completed an audit' });
    if (claim === 'capacity') return reply(429, { error: 'Daily audit limit reached' });
    if (claim !== 'claimed') throw new Error('Unexpected reservation response');

    const auditFilter = `${auditTable}?id=eq.${id}&status=eq.running&select=id`;
    const runtime = (globalThis as typeof globalThis & {
      EdgeRuntime?: { waitUntil(task: Promise<unknown>): void };
    }).EdgeRuntime;
    const backgroundManus = Boolean(keys.manus && runtime);
    const questions = buyerQuestions(category, business);
    let engines: Engine[];
    try {
      engines = await compareProviders(questions, business, domain, {
        ...keys, manus: backgroundManus ? '' : keys.manus,
      });
    } catch {
      console.warn('A required visibility provider failed');
      await db(auditFilter, 'PATCH', { status: 'failed', email: null });
      return reply(502, { error: 'A required provider could not complete the audit. Try again with a fresh verification.' });
    }

    const report: VisibilityReport = {
      business, domain, generatedAt: new Date().toISOString(),
      engines: backgroundManus ? [...engines, { name: 'Manus', model: 'Lite agent', answers: [], pending: true }] : engines,
    };
    const saved = await db(auditFilter, 'PATCH', { status: 'completed', report });
    if (saved.length !== 1) throw new Error('Reservation expired before completion');
    if (backgroundManus && runtime) {
      const finishManus = async () => {
        try {
          const manus = await checkManus(keys.manus, questions, business, domain, new AbortController().signal, 90000);
          const finishedReport = { ...report, engines: [...engines, manus] };
          const updated = await db(`${auditTable}?id=eq.${id}&status=eq.completed&select=id`, 'PATCH', { report: finishedReport });
          if (updated.length === 1 && body.emailReport === true) await sendReport(id, email, finishedReport);
        } catch {
          console.warn('The background Manus result could not be saved');
        }
      };
      runtime.waitUntil(finishManus());
    }
    const emailDelivery = body.emailReport === true
      ? backgroundManus ? 'pending' : await sendReport(id, email, report)
      : undefined;
    return reply(200, { report, emailDelivery, emailAvailable });
  } catch {
    console.warn('Visibility request could not complete');
    return reply(503, { error: 'Audit temporarily unavailable' });
  }
});
