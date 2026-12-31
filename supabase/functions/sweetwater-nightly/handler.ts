import { renderMorning, validOutcomes } from './morning.ts';

// GitHub's signature, issuer, audience and lifetime are verified in index.ts.
// A manual run of the morning workflow can only check readiness.
export const issuer = 'https://token.actions.githubusercontent.com';
export const audience = 'trellis-sweetwater-nightly';
const repository = 'boilermanc/sproutify-trellis';
const branch = 'refs/heads/main';
const nightly = `${repository}/.github/workflows/sweetwater-nightly.yml@${branch}`;
const morning = `${repository}/.github/workflows/sweetwater-morning.yml@${branch}`;
type Fields = Record<string, unknown>;

function trustedJob(claims: Fields) {
  return claims.iss === issuer && claims.aud === audience &&
    claims.repository === repository && claims.repository_id === '1133858696' &&
    claims.repository_owner_id === '656498' && claims.ref === branch &&
    ((claims.workflow_ref === nightly && claims.event_name === 'schedule') ||
      (claims.workflow_ref === morning && (claims.event_name === 'workflow_dispatch' || claims.event_name === 'schedule'))) &&
    (!claims.job_workflow_ref || claims.job_workflow_ref === claims.workflow_ref) &&
    (claims.sub === `repo:${repository}:ref:${branch}` ||
      claims.sub === `repo:boilermanc@656498/sproutify-trellis@1133858696:ref:${branch}`);
}

function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function exact(value: Fields, keys: string[]) {
  return Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

function hostname(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 253 && !value.startsWith('www.') &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value);
}

// SQL enforces recipient, URL, suppression, history and per-night constraints.
// Keep the wire format closed so raw captures or approval state cannot slip in.
function draft(item: unknown) {
  const text = ['name', 'domain', 'category', 'email', 'website', 'contactUrl',
    'capturedAt', 'summary', 'subject', 'body'];
  const fields = ['title', 'evidence', 'why', 'fix'];
  return object(item) && exact(item, [...text, 'findings']) && hostname(item.domain) &&
    text.every(k => typeof item[k] === 'string' && item[k].trim()) &&
    Array.isArray(item.findings) && item.findings.length >= 1 && item.findings.length <= 10 &&
    item.findings.every(f => object(f) && exact(f, fields) &&
      fields.every(k => typeof f[k] === 'string' && f[k].trim()));
}

function command(input: unknown) {
  if (!object(input) || typeof input.night !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(input.night)) return;
  const date = new Date(input.night);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== input.night) return;
  const base = ['action', 'night'];
  const p_night = input.night;
  switch (input.action) {
    case 'claim':
      if (exact(input, base)) return { rpc: 'sw_nightly_claim', args: { p_night } };
      break;
    case 'candidates':
      if (exact(input, [...base, 'domains']) && Array.isArray(input.domains) &&
          input.domains.length <= 5 && input.domains.every(hostname)) {
        return { rpc: 'sw_nightly_candidates', args: { p_night, p_domains: input.domains } };
      }
      break;
    case 'add':
      if (exact(input, [...base, 'item']) && draft(input.item)) {
        return { rpc: 'sw_nightly_add', args: { p_night, p_item: input.item } };
      }
      break;
    case 'finish': {
      const { checked, failed, error, outcomes } = input;
      const fields = [...base, 'checked', 'failed', 'error'];
      if ((exact(input, fields) || (exact(input, [...fields, 'outcomes']) && validOutcomes(outcomes))) &&
          typeof checked === 'number' && Number.isInteger(checked) && checked >= 0 && checked <= 5 &&
          typeof failed === 'number' && Number.isInteger(failed) && failed >= 0 && failed <= checked &&
          (error === null || error === 'discovery_unavailable' || error === 'capture_unavailable' ||
            error === 'worker_failed' || error === 'queue_unavailable')) {
        const args = { p_night, p_checked: checked, p_failed: failed, p_error: error };
        // The previous worker can still finish while the release rolls out.
        return outcomes === undefined ? { rpc: 'sw_nightly_finish', args }
          : { rpc: 'sw_nightly_finish_v2', args: { ...args, p_outcomes: outcomes } };
      }
    }
  }
}

async function parse(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 65_536) {
      await reader.cancel();
      return;
    }
    body += decoder.decode(value, { stream: true });
  }
  return JSON.parse(body + decoder.decode()) as unknown;
}

function reply(status: number, result: boolean | string[] | null = null) {
  return Response.json(status === 200 ? { ok: true, result } : { ok: false },
    { status, headers: { 'Cache-Control': 'no-store' } });
}

interface Backend {
  verify: (value: string) => Promise<Fields>;
  hubUrl: string;
  serviceKey: string;
  transport?: typeof fetch;
  mail?: { from: string; to: string; key: string };
  now?: () => Date;
}

function previousNight(now: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit',
    year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(now);
  const { year, month, day, hour } = Object.fromEntries(parts.map(p => [p.type, Number(p.value)]));
  return { hour, night: new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10) };
}

export function createHandler({ verify, hubUrl, serviceKey, mail, transport = fetch, now = () => new Date() }: Backend) {
  const rpc = (name: string, args: Fields) => transport(`${hubUrl}/rest/v1/rpc/${name}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });

  // Neither workflow can choose the recipient, report date or email contents.
  async function summarize(input: unknown, check: boolean) {
    if (!object(input) || !exact(input, ['action']) || input.action !== (check ? 'check' : 'morning')) return reply(400);
    const { hour, night } = previousNight(now());
    if (!check && (hour < 7 || hour >= 12)) return reply(403);
    if (!mail?.key || !mail.from || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(mail.to)) return reply(503);
    const source = await rpc('sw_morning_digest', { p_night: night, p_recipient: mail.to });
    if (!source.ok) return reply(503);
    const { subject, html, text } = renderMorning(night, await source.json());
    if (check) return reply(200);
    const sent = await transport('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: 'Bearer ' + mail.key, 'Content-Type': 'application/json',
        'Idempotency-Key': 'sweetwater-morning/' + night,
      },
      body: JSON.stringify({ from: mail.from, to: [mail.to], subject, html, text }),
    });
    if (!sent.ok) return reply(503);
    const receipt = await sent.json();
    return typeof receipt?.id === 'string' && receipt.id ? reply(200) : reply(503);
  }

  return async (req: Request) => {
    if (req.method !== 'POST') return reply(405);
    if (req.headers.has('Origin')) return reply(403);
    const bearer = req.headers.get('Authorization')?.match(/^Bearer ([^\s,]+)$/i)?.[1];
    if (!bearer) return reply(401);
    const claims = await verify(bearer).catch(() => null);
    if (!claims) return reply(401);
    if (!trustedJob(claims)) return reply(403);
    if (req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(415);
    }
    const input = await parse(req).catch(() => null);
    if (!hubUrl || !serviceKey) return reply(503);
    try {
      if (claims.workflow_ref === morning) return await summarize(input, claims.event_name === 'workflow_dispatch');
      const call = command(input);
      if (!call) return reply(400);
      const res = await rpc(call.rpc, call.args);
      if (!res.ok) return reply(503);
      if (call.rpc === 'sw_nightly_finish' || call.rpc === 'sw_nightly_finish_v2') return reply(200);
      const result = await res.json();
      if ('p_domains' in call.args) {
        const requested = new Set(call.args.p_domains);
        return Array.isArray(result) && result.length <= requested.size &&
          result.every(d => requested.has(d)) ? reply(200, result) : reply(503);
      }
      return typeof result === 'boolean' ? reply(200, result) : reply(503);
    } catch {
      return reply(503);
    }
  };
}
