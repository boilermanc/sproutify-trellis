const endpoint = 'https://nnkuaghxbzurlxctqdep.supabase.co/functions/v1/trellis-parcel-reviews';
const origins = new Set(['https://trellis.sproutify.app', 'http://localhost:3000', 'http://localhost:5173']);
const pageSize = 25;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const emailAddress = value => typeof value === 'string' && value.length <= 254
  && /^[^\s@,;<>]+@[^\s@,;<>]+$/.test(value);

// Never forward a raw support record, even if the source returns additional fields.
function reviewPage(page) {
  if (!Array.isArray(page?.leads) || typeof page.hasMore !== 'boolean' || page.leads.length > pageSize
    || (page.hasMore && page.leads.length !== pageSize)) return null;
  const ids = new Set();
  const leads = [];
  for (const row of page.leads) {
    const { id, name, email, message, created_at, status } = row ?? {};
    if (typeof id !== 'string' || !uuid.test(id) || ids.has(id)
      || typeof name !== 'string' || !name.trim() || [...name].length > 120
      || !emailAddress(email) || typeof message !== 'string' || !message.trim() || [...message].length > 5000
      || typeof created_at !== 'string' || !timestamp.test(created_at) || !Number.isFinite(Date.parse(created_at))
      || !['open', 'in_progress', 'resolved'].includes(status)) return null;
    ids.add(id);
    leads.push({ id, name, email, message, created_at, status });
  }
  return { leads, hasMore: page.hasMore };
}

// A link belongs to one verified owner. Other accounts always use their own verified email.
function sourceOperator(user, role, getOwnerBinding) {
  const operatorEmail = user.email.toLowerCase();
  const raw = role === 'owner' && getOwnerBinding?.();
  if (!raw) return { operatorEmail };
  const binding = JSON.parse(raw);
  if (!binding || typeof binding.ownerId !== 'string' || !uuid.test(binding.ownerId)
    || !emailAddress(binding.ownerEmail) || typeof binding.operatorId !== 'string'
    || !uuid.test(binding.operatorId) || !emailAddress(binding.operatorEmail)) {
    throw new Error('Invalid FrontageIQ owner binding');
  }
  if (user.id !== binding.ownerId || operatorEmail !== binding.ownerEmail.toLowerCase()) {
    return { operatorEmail };
  }
  return { operatorId: binding.operatorId, operatorEmail: binding.operatorEmail.toLowerCase() };
}

export function createFrontageLeadsHandler({ getHub, getSecret, getOwnerBinding, fetchImpl = fetch }) {
  return async request => {
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
    const fail = (status, error) => Response.json({ error }, { status, headers });
    const denied = () => fail(403, 'FrontageIQ lead access is required.');
    const unavailable = () => fail(503, 'FrontageIQ lead access is unavailable.');
    const origin = request.headers.get('origin');
    if (origin !== null) {
      if (!origins.has(origin)) return denied();
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info');
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return fail(405, 'Method not allowed.');
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return fail(401, 'Sign in to view leads.');
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) {
      return fail(415, 'JSON required.');
    }
    const body = await request.json().catch(() => null);
    const offset = body?.offset;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000 || offset % pageSize !== 0
      || Object.keys(body).length !== 1) return fail(400, 'Invalid page.');

    let source;
    try {
      const hub = getHub();
      // Resolve the caller's current verified Auth identity, never a profile or client-supplied email.
      const { data, error } = await hub.auth.getUser(token);
      const user = data?.user;
      if (error || !user?.id) return fail(401, 'Sign in to view leads.');
      if (user.is_anonymous || !user.email_confirmed_at || !emailAddress(user.email) || user.deleted_at
        || (user.banned_until && !(Date.parse(user.banned_until) <= Date.now()))) return denied();
      const operator = await hub.from('trellis_users').select('role,status').eq('auth_user_id', user.id).maybeSingle();
      if (operator.error) return unavailable();
      if (operator.data?.status !== 'active' || !['owner', 'admin'].includes(operator.data.role)) return denied();
      const branch = await hub.from('branches').select('slug,is_active').eq('slug', 'frontageiq').maybeSingle();
      if (branch.error) return unavailable();
      if (branch.data?.slug !== 'frontageiq' || branch.data.is_active !== true) return denied();
      source = sourceOperator(user, operator.data.role, getOwnerBinding);
    } catch {
      return unavailable();
    }

    const upstreamError = () => fail(502, 'Could not load FrontageIQ parcel reviews.');
    try {
      const secret = getSecret();
      if (typeof secret !== 'string' || !/^\S{32,256}$/.test(secret)) return unavailable();
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ offset, ...source }),
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
      if (response.status === 403) return denied();
      if (response.status !== 200) return upstreamError();
      const page = reviewPage(await response.json());
      return page ? Response.json(page, { headers }) : upstreamError();
    } catch {
      return upstreamError();
    }
  };
}
