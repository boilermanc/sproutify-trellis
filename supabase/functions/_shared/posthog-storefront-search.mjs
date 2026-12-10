const storefrontSearchProfiles = new Map([
  ['atlurbanfarms', {
    projectId: '797316',
    event: 'product_search',
    termProperty: 'search_term',
    resultsProperty: 'result_count',
    hosts: ['atlurbanfarms.com', 'www.atlurbanfarms.com'],
    startedAt: '2026-12-10T01:50:00Z',
    excludedTerms: ['atl search qa zz'],
  }],
]);

export function getStorefrontSearchProfile(branchSlug) {
  return storefrontSearchProfiles.get(branchSlug);
}

const MAX_RANK = 10;
const DAY_MS = 86400000;
const quote = value => "'" + value.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'";
const list = values => values.map(quote).join(', ');
const termCharacters = String.raw`^[\p{L}\p{M}\p{N} ,&'’().-]+$`;
const decimalPoints = String.raw`(^|[ ,(])(\p{Nd}+)\.(\p{Nd}+)([ ,)-]|$)`;
const maskDecimalPoints = value => 'replaceRegexpAll(' + value + ', ' + quote(decimalPoints) + ', ' +
  quote(String.raw`\1\2\3\4`) + ')';
const streetAddress = String.raw`\b[0-9]+[a-z]?\s+.+\b(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|way)\b`;

export function buildStorefrontSearchQueries(profile, days, nowMs) {
  const start = Math.floor(Math.max(nowMs - days * DAY_MS, Date.parse(profile.startedAt)) / 1000);
  const end = Math.floor(nowMs / 1000);
  const term = 'lowerUTF8(trim(toString(properties[' + quote(profile.termProperty) + '])))';
  const result = 'toString(properties[' + quote(profile.resultsProperty) + '])';
  // Two passes cover decimal values that share a separator consumed by the first pass.
  const maskedTerm = maskDecimalPoints(maskDecimalPoints(term));
  const scope = 'FROM events\n' +
    'WHERE event = ' + quote(profile.event) + '\n' +
    '  AND timestamp >= toDateTime(' + start + ') AND timestamp < toDateTime(' + end + ')\n' +
    (profile.hosts.length ? '  AND properties.$host IN (' + list(profile.hosts) + ')\n' : '') +
    (profile.excludedTerms.length ? '  AND ' + term + ' NOT IN (' + list(profile.excludedTerms) + ')\n' : '') +
    '  AND lengthUTF8(' + term + ') BETWEEN 1 AND 80\n' +
    '  AND match(' + term + ', ' + quote(termCharacters) + ')\n' +
    '  AND match(' + term + ', ' + quote(String.raw`\p{L}`) + ')\n' +
    '  AND NOT match(' + term + ', ' + quote(String.raw`(?:\p{Nd}[^\p{Nd}]*){7}`) + ')\n' +
    '  AND NOT match(' + term + ', ' + quote(streetAddress) + ')\n' +
    '  AND NOT match(' + maskedTerm + ', ' + quote(String.raw`\.`) + ')\n' +
    '  AND match(' + result + ", '^(0|[1-9][0-9]*)$')";

  // Rank each list separately so zero-result terms can appear even when their
  // overall search volume is below the most popular terms.
  return {
    ranks: [
      'WITH grouped AS (',
      '  SELECT ' + term + ' AS term, count() AS searches, countIf(' + result + " = '0') AS zero_results",
      scope,
      '  GROUP BY term',
      '), ranked AS (',
      '  SELECT term, searches, zero_results,',
      '    row_number() OVER (ORDER BY searches DESC, term ASC) AS search_rank,',
      '    row_number() OVER (ORDER BY zero_results DESC, term ASC) AS zero_rank',
      '  FROM grouped',
      ')',
      'SELECT term, searches, zero_results, search_rank, zero_rank FROM ranked',
      'WHERE search_rank <= ' + MAX_RANK + ' OR (zero_rank <= ' + MAX_RANK + ' AND zero_results > 0)',
      'ORDER BY search_rank',
    ].join('\n'),
    weeks: [
      "SELECT formatDateTime(toStartOfWeek(toTimeZone(timestamp, 'America/New_York'), 1), '%Y-%m-%d') AS week,",
      '  count() AS searches, countIf(' + result + " = '0') AS zero_results",
      scope,
      'GROUP BY week ORDER BY week',
    ].join('\n'),
  };
}

function reportCount(value) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < 0) throw new Error('Invalid PostHog search count');
  return number;
}

export function readStorefrontSearchReport(rankRows, weekRows, fetchedAt) {
  const ranks = rankRows.map(([term, searches, zeroResults, searchRank, zeroRank]) => {
    if (typeof term !== 'string' || !term.trim() || term.length > 160) throw new Error('Invalid PostHog search term');
    const row = { term, searches: reportCount(searches), zero_results: reportCount(zeroResults) };
    if (row.zero_results > row.searches) throw new Error('Invalid PostHog zero-result count');
    return { row, searchRank: reportCount(searchRank), zeroRank: reportCount(zeroRank) };
  });
  const weeks = weekRows.map(([week, searches, zeroResults]) => {
    const row = { week, searches: reportCount(searches), zero_results: reportCount(zeroResults) };
    if (typeof week !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(week) || row.zero_results > row.searches) {
      throw new Error('Invalid PostHog search week');
    }
    return row;
  });
  const searches = weeks.reduce((total, week) => total + week.searches, 0);
  const zeroResults = weeks.reduce((total, week) => total + week.zero_results, 0);
  if ((searches > 0) !== (ranks.length > 0)) throw new Error('Inconsistent PostHog search totals');

  return {
    status: 'ready',
    fetched_at: fetchedAt,
    searches,
    zero_results: zeroResults,
    weeks,
    top_searches: ranks.filter(item => item.searchRank <= MAX_RANK)
      .sort((a, b) => a.searchRank - b.searchRank).map(item => item.row),
    top_zero_results: ranks.filter(item => item.zeroRank <= MAX_RANK && item.row.zero_results > 0)
      .sort((a, b) => a.zeroRank - b.zeroRank).map(item => item.row),
  };
}

export function fallbackStorefrontSearchReport(previous) {
  return previous?.status === 'ready' || previous?.status === 'stale'
    ? { ...previous, status: 'stale' }
    : { status: 'unavailable' };
}
