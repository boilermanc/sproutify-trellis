import { parseInput, searchPlaces } from './search.ts';
export type Authorization = { allowed: boolean; reserve: () => Promise<boolean> };
export type Dependencies = { authorize: (token: string) => Promise<Authorization>; placesKey: () => string | undefined; fetcher?: typeof fetch };
const allowedOrigins = new Set(['https://sweetwater.technology', 'http://localhost:4014', 'http://127.0.0.1:4014', 'http://localhost:4003', 'http://127.0.0.1:4003']);
export function createHandler(deps: Dependencies) {
  return async (req: Request): Promise<Response> => {
    const origin = req.headers.get('Origin');
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Vary': 'Origin', ...(origin && allowedOrigins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}), 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
    if (origin && !allowedOrigins.has(origin)) return json({ error: 'Origin not allowed.' }, 403);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
    const token = req.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return json({ error: 'Sign in to the Sweetwater portal.' }, 401);
    try {
      const auth = await deps.authorize(token);
      if (!auth.allowed) return json({ error: 'Active portal membership and MFA are required.' }, 403);
      // Bound the body while reading; Content-Length alone is not trustworthy.
      const reader = req.body?.getReader();
      let bytes = 0, raw = ''; const decoder = new TextDecoder();
      if (reader) { try { while (true) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; if (bytes > 8192) { await reader.cancel(); return json({ error: 'Request too large.' }, 413); } raw += decoder.decode(value, { stream: true }); } raw += decoder.decode(); } finally { reader.releaseLock(); } }
      let body: Record<string, unknown>;
      try { body = JSON.parse(raw); if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error(); } catch { return json({ error: 'Invalid JSON request.' }, 400); }
      if (body.action === 'status') return json({ ready: Boolean(deps.placesKey()) });
      if (body.action !== 'search') return json({ error: 'Unknown action.' }, 400);
      let input; try { input = parseInput(body); } catch (e) { return json({ error: (e as Error).message }, 400); }
      const key = deps.placesKey();
      if (!key) return json({ error: 'Google Places is not configured yet. You can add prospects manually.' }, 503);
      if (!await auth.reserve()) return json({ error: 'Search limit reached or access changed. Wait before trying again.' }, 429);
      try { return json(await searchPlaces(input, key, deps.fetcher)); } catch (e) { return json({ error: (e as Error).message }, 502); }
    } catch { return json({ error: 'Unable to verify workspace access. Please sign in again.' }, 401); }
  };
}
