import { type AgencyClaim, generateAgency } from './agency-worker.ts';
import { discoverSignal } from './feeds.ts';

const hub = 'https://horvjqqifgrzxesuxtfm.supabase.co';
const tenant = '00000000-0000-0000-0000-000000000001';

type Runtime = {
  env: (name: string) => string | undefined;
  waitUntil: (task: Promise<void>) => void;
  fetchFn: typeof fetch;
};

async function run(nonce: string, runtime: Runtime) {
  const service = runtime.env('SUPABASE_SERVICE_ROLE_KEY');
  if (!service || runtime.env('SUPABASE_URL') !== hub) return;
  const { fetchFn } = runtime;
  async function rest(path: string, body?: object) {
    const response = await fetchFn(hub + '/rest/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { apikey: service!, Authorization: 'Bearer ' + service, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error('Database request unavailable');
    return await response.json();
  }

  // The queue carries no authority over the date, budget, content or brands.
  const claim: AgencyClaim = await rest('rpc/autopilot_agency_claim', { p_nonce: nonce });
  if (!claim?.runId || !Array.isArray(claim.brands) || !claim.brands.length) return;
  let key = runtime.env('GEMINI_API_KEY');
  if (!key) {
    const rows = await rest('tenant_secrets?select=gemini_api_key&organization_id=eq.' + tenant + '&limit=1')
      .catch(() => []);
    key = rows?.[0]?.gemini_api_key;
  }
  const result = await generateAgency(claim, {
    key: key || '',
    fetchFn,
    now: () => new Date(),
    reserve: () => rest('rpc/autopilot_agency_reserve', { p_run_id: claim.runId }),
    authorize: (brand, step) => rest('rpc/autopilot_agency_step', {
      p_run_id: claim.runId, p_brand: brand, p_step: step,
    }),
    discover: (brand, day, seen) => discoverSignal(brand, day, seen, fetchFn),
  });
  await rest('rpc/autopilot_agency_finish', {
    p_run_id: claim.runId,
    p_topics: result.topics,
    p_issues: result.issues,
    p_usage: result.usage,
    p_traces: result.traces,
  });
}

// A gateway may remove Content-Length. Accept only the literal empty JSON object.
async function emptyObject(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return false;
  let offset = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return offset === 2;
      for (const byte of chunk.value) {
        if (byte !== '{}'.charCodeAt(offset++)) {
          await reader.cancel();
          return false;
        }
      }
    }
  } catch {
    return false;
  }
}

export async function handle(request: Request, runtime: Runtime) {
  const url = new URL(request.url);
  const nonce = request.headers.get('x-trellis-discovery');
  if (
    request.method !== 'POST' || url.search ||
    !['/autopilot-discovery', '/functions/v1/autopilot-discovery'].includes(url.pathname) ||
    !nonce || !/^[0-9a-f]{64}$/.test(nonce) ||
    request.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
    !(await emptyObject(request))
  ) {
    return new Response(null, { status: 403 });
  }
  // Never return claim status, source data, internal diagnostics or provider errors.
  runtime.waitUntil(run(nonce, runtime).catch(() => {}));
  return new Response(null, { status: 202 });
}
