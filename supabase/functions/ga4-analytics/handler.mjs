import { confirmationLabels, editionLabels, morningBrief } from './morningBrief.mjs';

// Only the branch returned by the authorization check selects a property,
// credential and event list. The browser supplies no Google query parameters.
const properties = new Map([
  ['frontageiq', {
    property: '571236251',
    secret: 'FRONTAGEIQ_GA4_SERVICE_ACCOUNT',
    actions: ['demo_started', 'demo_completed', 'map_opened', 'login', 'scenario_saved'],
  }],
  [morningBrief, {
    property: '571284485',
    secret: 'MORNING_BRIEF_GA4_SERVICE_ACCOUNT',
    actions: Object.keys(confirmationLabels),
    // The site sends page_location on confirmation events. Match only city
    // receipts, even if the optional edition dimension isn't registered yet.
    actionPaths: Object.keys(editionLabels).filter(slug => slug !== 'hub')
      .map(slug => `/${slug}/signup/complete`),
  }],
]);
const metrics = ['activeUsers', 'sessions', 'screenPageViews'];
const branchIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function include(fieldName, values) {
  return { filter: { fieldName, inListFilter: { values, caseSensitive: true } } };
}

function actionFilter({ actions, actionPaths }) {
  const names = include('eventName', actions);
  return actionPaths
    ? { andGroup: { expressions: [names, include('pagePath', actionPaths)] } }
    : names;
}

function batchRequest(dateRanges, config) {
  return { requests: [
    { dateRanges, metrics: metrics.map(name => ({ name })) },
    {
      dateRanges,
      dimensions: [{ name: 'eventName' }],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: actionFilter(config),
    },
  ] };
}

// Only hard-coded validation categories may reach the diagnostic log.
class InvalidReport extends Error {}

function check(condition, category = 'report-shape') {
  if (!condition) throw new InvalidReport(category);
}

function readRows(report, names, dimensions, maxRows, allowSparse = false) {
  check(report && !report.error && Array.isArray(report.metricHeaders), 'metric-headers');
  check(report.metricHeaders.length === names.length && report.metricHeaders.every((header, i) =>
    header?.name === names[i] && (header.type === undefined || header.type === 'TYPE_INTEGER')), 'metric-headers');
  const { dimensionHeaders = [], rows = [], metadata = {} } = report;
  check(Array.isArray(dimensionHeaders) && dimensionHeaders.length === dimensions.length &&
    dimensionHeaders.every((header, i) => header?.name === dimensions[i]), 'dimension-headers');
  // Google can omit empty arrays and a zero rowCount in its JSON encoding.
  check(Array.isArray(rows) && rows.length <= maxRows, 'row-count');
  check(report.rowCount === undefined || report.rowCount === rows.length, 'row-count');
  check(!metadata.timeZone || metadata.timeZone === 'America/New_York', 'time-zone');
  check(!metadata.dataLossFromOtherRow, 'data-loss');
  check(!metadata.dataTruncationReasons?.length, 'truncated');
  const thresholded = metadata.subjectToThresholding === true;
  if (allowSparse) {
    check(metadata.subjectToThresholding === undefined || typeof metadata.subjectToThresholding === 'boolean', 'threshold-flag');
  } else {
    check(!metadata.subjectToThresholding || rows.length === maxRows, 'thresholded');
  }
  const parsed = rows.map(({ dimensionValues = [], metricValues }) => {
    check(Array.isArray(dimensionValues) && dimensionValues.length === dimensionHeaders.length);
    check(Array.isArray(metricValues) && metricValues.length === names.length);
    const counts = metricValues.map(({ value }) => {
      // GA4 returns metric values as strings, including integer counts.
      check(typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)), 'metric-value');
      return Number(value);
    });
    return { name: dimensionValues[0]?.value, edition: dimensionValues[1]?.value, counts };
  });
  // GA4 may withhold rows below its privacy threshold. Only a returned row
  // can establish a count in a thresholded report, including a genuine zero.
  return { rows: parsed, missing: allowSparse && thresholded ? null : 0 };
}

function readBatch(batch, actions, allowSparseActions) {
  check(batch && !batch.error && Array.isArray(batch.reports) && batch.reports.length === 2);
  const [total] = readRows(batch.reports[0], metrics, [], 1).rows;
  const [active_users, sessions, page_views] = total?.counts ?? [0, 0, 0];
  const { rows, missing } = readRows(batch.reports[1], ['eventCount'], ['eventName'], actions.length, allowSparseActions);
  const events = Object.fromEntries(actions.map(name => [name, missing]));
  const seen = new Set();
  for (const { name, counts } of rows) {
    check(actions.includes(name) && !seen.has(name), 'action');
    seen.add(name);
    events[name] = counts[0];
  }
  return { active_users, sessions, page_views, events };
}

// Request this separately. An unregistered custom dimension would invalidate
// the entire batch, including the independently useful property totals.
async function editionCounts(run, dateRanges, config) {
  const editions = Object.keys(editionLabels);
  const events = ['page_view', ...config.actions];
  const dimensions = ['eventName', 'customEvent:edition'];
  const report = await run('runReport', {
    dateRanges,
    dimensions: dimensions.map(name => ({ name })),
    metrics: [{ name: 'eventCount' }],
    dimensionFilter: { andGroup: { expressions: [
      include('customEvent:edition', editions),
      { orGroup: { expressions: [include('eventName', ['page_view']), actionFilter(config)] } },
    ] } },
  });
  const { rows, missing } = readRows(report, ['eventCount'], dimensions, editions.length * events.length, true);
  const byEdition = new Map();
  for (const { name, edition, counts } of rows) {
    check(editions.includes(edition) && events.includes(name));
    // The hub accepts town requests. Only edition routes confirm signups.
    if (edition === 'hub' && name !== 'page_view') continue;
    const row = byEdition.get(edition) ?? {};
    check(!Object.hasOwn(row, name));
    row[name] = counts[0];
    byEdition.set(edition, row);
  }
  if (!byEdition.size && missing === null) return null;
  return editions.filter(edition => missing === null || byEdition.has(edition)).map(edition => ({
    edition, page_view: missing, newsletter_signup: missing, community_partner_application: missing, ...byEdition.get(edition),
  }));
}

export function createGA4Handler({ cors, authorize, findBranch, getAccessToken, fetchImpl = fetch, now = () => new Date(), warn = console.warn }) {
  const diagnose = (stage, error) =>
    warn('Morning Brief GA4', stage, error instanceof InvalidReport ? error.message : 'request-failed');
  const respond = (body, status = 200) => Response.json(body, {
    status, headers: { ...cors, 'Cache-Control': 'no-store' },
  });
  return async request => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return respond({ error: 'POST required' }, 405);
    let stage;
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
      const config = properties.get(branch?.slug);
      if (!config || branch.id !== branch_id || branch.is_active === false) {
        return respond({ error: 'Google Analytics is unavailable for this branch.' }, 404);
      }
      const brief = branch.slug === morningBrief;
      if (brief) stage = 'authentication';
      const token = await getAccessToken(config.secret);
      check(typeof token === 'string' && /^\S+$/.test(token), 'token');
      const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${config.property}`;
      const run = async (method, body) => {
        const response = await fetchImpl(`${endpoint}:${method}`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        check(response.ok, 'http-error');
        return response.json();
      };
      // Both boundaries are inclusive in the property's reporting time zone.
      const dateRanges = [{ startDate: `${window_days - 1}daysAgo`, endDate: 'today' }];
      if (brief) stage = 'summary';
      const summary = readBatch(await run('batchRunReports', batchRequest(dateRanges, config)), config.actions, brief);
      if (brief) {
        summary.editions = await editionCounts(run, dateRanges, config).catch(error => {
          diagnose('editions', error);
          return null;
        });
      }
      return respond({ branch_id, window_days, fetched_at: now().toISOString(), ...summary });
    } catch (error) {
      // Provider and credential diagnostics can contain sensitive information.
      if (stage) diagnose(stage, error);
      return respond({ error: 'Google Analytics could not be refreshed.' }, 503);
    }
  };
}
