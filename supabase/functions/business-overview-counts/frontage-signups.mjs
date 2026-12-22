// A reporting credential cannot be used for arbitrary database queries.
const endpoint = 'https://nnkuaghxbzurlxctqdep.supabase.co/functions/v1/trellis-signups';

export async function countFrontageSignups(startAt, endAt, secret, fetchImpl = fetch) {
  if (!secret || !/^[A-Za-z0-9_-]{43,128}$/.test(secret)) return null;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_start_at: startAt, p_end_at: endAt }),
    signal: AbortSignal.timeout(10_000), redirect: 'error',
  });
  if (!response.ok) return null;
  const data = await response.json();
  return Number.isSafeInteger(data?.value) && data.value >= 0 ? data.value : null;
}
