// One GA4 property and a fixed set of aggregates. Never accept a browser-supplied
// property, filter, dimension, URL or arbitrary Google Analytics query.
const endpoint = 'https://analyticsdata.googleapis.com/v1beta/properties/571236251:batchRunReports';
const metrics = ['activeUsers', 'sessions', 'screenPageViews'];
const actions = ['demo_started', 'demo_completed', 'map_opened', 'login', 'scenario_saved'];
const branchIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function batchRequest(days) {
  // Both boundaries are inclusive in the property's reporting time zone.
  const dateRanges = [{ startDate: `${days - 1}daysAgo`, endDate: 'today' }];
  return { requests: [
    { dateRanges, metrics: metrics.map(name => ({ name })) },
    {
      dateRanges,
      dimensions: [{ name: 'eventName' }],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: {
        filter: { fieldName: 'eventName', inListFilter: { values: actions, caseSensitive: true } },
      },
    },
  ] };
}

function check(condition) {
  if (!condition) throw new Error('Invalid analytics response');
}

function readRows(report, names, byEvent) {
  check(report && !report.error && Array.isArray(report.metricHeaders));
  check(report.metricHeaders.length === names.length && report.metricHeaders.every((header, i) =>
    header?.name === names[i] && (header.type === undefined || header.type === 'TYPE_INTEGER')));
  const { dimensionHeaders = [], rows = [], metadata = {} } = report;
  check(Array.isArray(dimensionHeaders) && dimensionHeaders.length === (byEvent ? 1 : 0));
  if (byEvent) check(dimensionHeaders[0]?.name === 'eventName');
  // Google can omit empty arrays and a zero rowCount in its JSON encoding.
  check(Array.isArray(rows) && rows.length <= (byEvent ? actions.length : 1));
  check(report.rowCount === undefined || report.rowCount === rows.length);
  check(!metadata.timeZone || metadata.timeZone === 'America/New_York');
  check(!metadata.dataLossFromOtherRow && !metadata.dataTruncationReasons?.length);
  check(!metadata.subjectToThresholding || rows.length === (byEvent ? actions.length : 1));
  return rows.map(({ dimensionValues = [], metricValues }) => {
    check(Array.isArray(dimensionValues) && dimensionValues.length === dimensionHeaders.length);
    check(Array.isArray(metricValues) && metricValues.length === names.length);
    const counts = metricValues.map(({ value }) => {
      // GA4 returns metric values as strings, including integer counts.
      check(typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)));
      return Number(value);
    });
    return { name: dimensionValues[0]?.value, counts };
  });
}

function readBatch(batch) {
  check(batch && !batch.error && Array.isArray(batch.reports) && batch.reports.length === 2);
  const [total] = readRows(batch.reports[0], metrics, false);
  const [active_users, sessions, page_views] = total?.counts ?? [0, 0, 0];
  const events = Object.fromEntries(actions.map(name => [name, 0]));
  const seen = new Set();
  for (const { name, counts } of readRows(batch.reports[1], ['eventCount'], true)) {
    check(actions.includes(name) && !seen.has(name));
    seen.add(name);
    events[name] = counts[0];
  }
  return { active_users, sessions, page_views, events };
}

export function createGA4Handler({ cors, authorize, findBranch, getAccessToken, fetchImpl = fetch, now = () => new Date() }) {
  const respond = (body, status = 200) => Response.json(body, {
    status, headers: { ...cors, 'Cache-Control': 'no-store' },
  });
  return async request => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return respond({ error: 'POST required' }, 405);
    try {
      const actor = await authorize(request);
      if (actor instanceof Response) return actor;
      if (!actor?.operatorId || !actor.role) return respond({ error: 'Authentication required' }, 401);
      const input = await request.json().catch(() => null);
      if (typeof input?.branch_id !== 'string' || !branchIdPattern.test(input.branch_id) ||
          ![7, 30, 90].includes(input.window_days) || Object.keys(input).length !== 2) {
        return respond({ error: 'A branch and reporting window are required.' }, 400);
      }
      // findBranch checks the operator's assignment and the active branch in Trellis.
      const { branch_id, window_days } = input;
      const branch = await findBranch(actor, branch_id);
      if (branch?.id !== branch_id || branch.slug !== 'frontageiq' || branch.is_active === false) {
        return respond({ error: 'Google Analytics is unavailable for this branch.' }, 404);
      }
      const token = await getAccessToken();
      check(typeof token === 'string' && /^\S+$/.test(token));
      const response = await fetchImpl(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(batchRequest(window_days)),
      });
      check(response.ok);
      const summary = readBatch(await response.json());
      return respond({ branch_id, window_days, fetched_at: now().toISOString(), ...summary });
    } catch {
      // Provider and credential diagnostics can contain sensitive information.
      return respond({ error: 'Google Analytics could not be refreshed.' }, 503);
    }
  };
}
