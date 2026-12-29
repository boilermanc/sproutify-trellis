export const peraHomeUrl = 'https://rzxrsdgqmaxuozuksrlw.supabase.co';
const signupEndpoint = peraHomeUrl + '/functions/v1/trellis-signups';
const peraHost = new URL(peraHomeUrl).hostname;

// Block every spelling of this host from generic table probes. The count
// endpoint itself still requires an exact, canonical project URL.
export function isPeraHost(url) {
  if (typeof url !== 'string') return false;
  try {
    return new URL(url).hostname.replace(/\.+$/, '') === peraHost;
  } catch {
    return false;
  }
}

function isSignupOnly(connection) {
  if (!connection?.id || ![peraHomeUrl, peraHomeUrl + '/'].includes(connection.supabase_url)) return false;
  const tables = typeof connection.tables === 'string' ? JSON.parse(connection.tables) : connection.tables;
  return Array.isArray(tables) && tables.length === 0;
}

// The bearer is only for the fixed count endpoint. Pera's database key
// never leaves Pera and the Hub connection contains no credentials.
async function readCount(start, end, secret, fetchImpl, timeout) {
  if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret)) return null;
  const response = await fetchImpl(signupEndpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
    headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_start_at: start, p_end_at: end }),
  });
  if (!response.ok) return null;
  const data = await response.json();
  return Number.isSafeInteger(data?.value) && data.value >= 0 ? data.value : null;
}

// The branch has already been resolved against this operator's assignments.
export async function countPeraHomeSignups(db, organizationId, branch, start, end, secret, fetchImpl = fetch) {
  if (branch?.slug !== 'pera-home' || !branch.spoke_connection_id) return null;
  const { data, error } = await db.from('spoke_connections').select('id,supabase_url,tables,status')
    .eq('id', branch.spoke_connection_id).eq('organization_id', organizationId).eq('status', 'active').maybeSingle();
  if (error || !isSignupOnly(data)) return null;
  return readCount(start, end, secret, fetchImpl, 10_000);
}

// Health checks can retry an errored connection but never return the count.
export async function checkPeraHomeSignups(db, connection, secret, fetchImpl = fetch) {
  const failed = { status: 'error', detail: 'Check the Pera Home signup endpoint, branch link and count-only configuration.' };
  try {
    if (!isSignupOnly(connection) || !['active', 'error'].includes(connection.status)) return failed;
    const { data, error } = await db.from('branches').select('id')
      .eq('slug', 'pera-home').eq('is_active', true).eq('spoke_connection_id', connection.id).maybeSingle();
    if (error || !data) return failed;
    const now = Date.now();
    const value = await readCount(new Date(now - 60_000).toISOString(), new Date(now).toISOString(), secret, fetchImpl, 5000);
    if (value === null) return failed;
    return { status: 'ok', detail: 'Pera Home signup count is reachable. No customer tables are mapped.' };
  } catch {
    return failed;
  }
}
