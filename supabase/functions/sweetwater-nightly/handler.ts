// GitHub's signature, issuer, audience and lifetime are verified in index.ts.
// Accept only the scheduled job on this repository's main branch, including
// GitHub's newer immutable subject format. A PR or a manual run cannot write.
export const issuer = 'https://token.actions.githubusercontent.com';
export const audience = 'trellis-sweetwater-nightly';
const repository = 'boilermanc/sproutify-trellis';
const branch = 'refs/heads/main';
const workflow = `${repository}/.github/workflows/sweetwater-nightly.yml@${branch}`;
type Fields = Record<string, unknown>;

function scheduledJob(claims: Fields) {
  return claims.iss === issuer && claims.aud === audience &&
    claims.repository === repository && claims.repository_id === '1133858696' &&
    claims.repository_owner_id === '656498' && claims.event_name === 'schedule' &&
    claims.ref === branch && claims.workflow_ref === workflow &&
    (!claims.job_workflow_ref || claims.job_workflow_ref === workflow) &&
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
          input.domains.length <= 1000 && input.domains.every(hostname)) {
        return { rpc: 'sw_nightly_candidates', args: { p_night, p_domains: input.domains } };
      }
      break;
    case 'add':
      if (exact(input, [...base, 'item']) && draft(input.item)) {
        return { rpc: 'sw_nightly_add', args: { p_night, p_item: input.item } };
      }
      break;
    case 'finish': {
      const { checked, failed, error } = input;
      if (exact(input, [...base, 'checked', 'failed', 'error']) &&
          typeof checked === 'number' && Number.isInteger(checked) && checked >= 0 && checked <= 80 &&
          typeof failed === 'number' && Number.isInteger(failed) && failed >= 0 && failed <= checked &&
          (error === null || error === 'discovery_unavailable' || error === 'capture_unavailable' ||
            error === 'worker_failed' || error === 'queue_unavailable')) {
        return { rpc: 'sw_nightly_finish', args: { p_night, p_checked: checked, p_failed: failed, p_error: error } };
      }
    }
  }
}

async function parse(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return;
  // 1000 domains of up to 253 bytes, plus JSON delimiters.
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 260_000) {
      await reader.cancel();
      return;
    }
    body += decoder.decode(value, { stream: true });
  }
  return command(JSON.parse(body + decoder.decode()));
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
}

export function createHandler({ verify, hubUrl, serviceKey, transport = fetch }: Backend) {
  return async (req: Request) => {
    if (req.method !== 'POST') return reply(405);
    if (req.headers.has('Origin')) return reply(403);
    const bearer = req.headers.get('Authorization')?.match(/^Bearer ([^\s,]+)$/i)?.[1];
    if (!bearer) return reply(401);
    const claims = await verify(bearer).catch(() => null);
    if (!claims) return reply(401);
    if (!scheduledJob(claims)) return reply(403);
    if (req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(415);
    }
    const call = await parse(req).catch(() => null);
    if (!call) return reply(400);
    if (!hubUrl || !serviceKey) return reply(503);
    try {
      const res = await transport(`${hubUrl}/rest/v1/rpc/${call.rpc}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(call.args),
      });
      if (!res.ok) return reply(503);
      if (call.rpc === 'sw_nightly_finish') return reply(200);
      const result = await res.json();
      if (call.rpc === 'sw_nightly_candidates') {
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
