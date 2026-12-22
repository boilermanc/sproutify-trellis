// Fixed read-only source. Never send the operator's JWT to the spoke.
const endpoint = 'https://hapwthwssqzbxsbndkqr.supabase.co/functions/v1/trellis-confirmations';
const branchIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const cities = ['alpharetta', 'chattanooga', 'cumming', 'roswell', 'soddy-daisy'];
const isCount = value => Number.isSafeInteger(value) && value >= 0;

function readEditions(result, days) {
  if (result?.window_days !== days || Object.keys(result).length !== 2 ||
      !Array.isArray(result.editions) || result.editions.length !== cities.length) {
    throw new Error('Unexpected report');
  }
  const remaining = new Set(cities);
  return result.editions.map(row => {
    if (!remaining.delete(row?.edition) || Object.keys(row).length !== 3 ||
        !isCount(row.newsletter_signups) || !isCount(row.community_partner_applications)) {
      throw new Error('Unexpected edition');
    }
    const { edition, newsletter_signups, community_partner_applications } = row;
    return { edition, newsletter_signups, community_partner_applications };
  });
}

export function createMorningBriefCountsHandler({ cors, authorize, findBranch, getSecret, fetchImpl = fetch }) {
  const headers = { ...cors, 'Cache-Control': 'no-store' };
  const respond = (body, status = 200) => Response.json(body, { status, headers });
  const unavailable = () => respond({ error: 'Morning Brief counts are unavailable.' }, 503);
  return async request => {
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST') return respond({ error: 'POST required' }, 405);
    try {
      const actor = await authorize(request);
      if (actor instanceof Response) return respond({ error: 'Access denied' }, actor.status);
      if (!actor?.operatorId || !actor.role) return respond({ error: 'Authentication required' }, 401);
      const input = await request.json().catch(() => null);
      if (typeof input?.branch_id !== 'string' || !branchIdPattern.test(input.branch_id) ||
          ![7, 30, 90].includes(input.window_days) || Object.keys(input).length !== 2) {
        return respond({ error: 'A branch and reporting window are required.' }, 400);
      }
      const { branch_id, window_days } = input;
      // findReportingBranch checks active status and the operator's assignment.
      const branch = await findBranch(actor, branch_id);
      if (branch?.id !== branch_id || branch.slug !== '247-morning-brief' || branch.is_active === false) {
        return respond({ error: 'Report unavailable for this branch.' }, 404);
      }
      const secret = getSecret();
      if (typeof secret !== 'string' || !/^[0-9a-f]{64}$/i.test(secret)) return unavailable();
      const response = await fetchImpl(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ window_days }),
      });
      if (!response.ok) return unavailable();
      const editions = readEditions(await response.json(), window_days);
      return respond({ branch_id, window_days, editions });
    } catch {
      // Never forward provider diagnostics, unexpected fields or partial totals.
      return unavailable();
    }
  };
}
