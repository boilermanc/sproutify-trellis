import { createClient } from 'npm:@supabase/supabase-js@2.90.1';

const feed = 'https://dkfgrmpwcufbcwfyutko.supabase.co/functions/v1/trellis-website-leads';
const origins = new Set(['https://trellis.sproutify.app', 'http://localhost:3000', 'http://localhost:5173']);

Deno.serve(async (request) => {
  const origin = request.headers.get('origin') ?? '';
  const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
  if (origins.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info');
  }
  const reply = (body: unknown, status: number) => Response.json(body, { status, headers });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return reply({ error: 'Sign in to view leads.' }, 401);
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc('spectiq_prospecting_access_status');
  const access = Array.isArray(data) ? data[0] : data;
  if (error || access?.authorized !== true) return reply({ error: 'SpectIQ founder access is required.' }, 403);

  const body = await request.json().catch(() => null);
  const offset = body?.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
    return reply({ error: 'Invalid page.' }, 400);
  }
  const secret = Deno.env.get('TRELLIS_WEBSITE_LEADS_SECRET') ?? '';
  if (secret.length < 32) return reply({ error: 'SpectIQ lead access is unavailable.' }, 503);
  const url = new URL(feed);
  url.searchParams.set('offset', String(offset));
  const response = await fetch(url, {
    headers: { 'x-trellis-leads-secret': secret },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!response?.ok) return reply({ error: 'SpectIQ lead access is unavailable.' }, 502);
  return reply(await response.json(), 200);
});
