// The website emits a per-tab visit ID, never a reader or account identifier.
export const BRIEF_SLUG = '247-morning-brief';
export const BRIEF_PROJECT = '835271';
export const BRIEF_HOST = 'https://us.posthog.com';
export const BRIEF_EVENTS = ['$pageview', 'newsletter_signup', 'community_partner_application'];
export const BRIEF_EDITIONS = {
  hub: 'Edition hub',
  cumming: 'Cumming',
  roswell: 'Roswell',
  alpharetta: 'Alpharetta',
  chattanooga: 'Chattanooga',
  'soddy-daisy': 'Soddy-Daisy',
};

export function briefActivityQuery(days) {
  if (![7, 30, 90].includes(days)) throw new Error('Invalid Morning Brief window');
  return `SELECT properties.edition AS edition_slug, uniq(distinct_id) AS visits,
    countIf(event = '$pageview') AS views,
    countIf(event = 'newsletter_signup') AS signups,
    countIf(event = 'community_partner_application') AS applications
    FROM events
    WHERE timestamp >= now() - INTERVAL ${days} DAY
      AND event IN ('${BRIEF_EVENTS.join("', '")}')
      AND properties.edition IN ('${Object.keys(BRIEF_EDITIONS).join("', '")}')
      AND (properties.edition != 'hub' OR event = '$pageview')
    GROUP BY properties.edition`;
}

// Only a valid, successful query can supply zeroes for missing editions.
export function readBriefEditions({ columns, results }) {
  if (columns?.join(',') !== 'edition_slug,visits,views,signups,applications' || !Array.isArray(results)) {
    throw new Error('Invalid Morning Brief report');
  }
  const rows = new Map();
  for (const row of results) {
    if (!Array.isArray(row) || row.length !== 5 || !Object.hasOwn(BRIEF_EDITIONS, row[0]) ||
        rows.has(row[0]) || !row.slice(1).every(value => Number.isSafeInteger(value) && value >= 0)) {
      throw new Error('Invalid Morning Brief totals');
    }
    const [edition, visits, views, signups, applications] = row;
    if (typeof edition !== 'string' || (edition === 'hub' && (signups || applications))) {
      throw new Error('Invalid Morning Brief edition');
    }
    rows.set(edition, { edition, visits, views, signups, applications });
  }
  return Object.keys(BRIEF_EDITIONS).map(edition => rows.get(edition) ??
    { edition, visits: 0, views: 0, signups: 0, applications: 0 });
}
