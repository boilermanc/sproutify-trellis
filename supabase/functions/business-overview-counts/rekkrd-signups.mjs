export function rekkrdSignupQuery(startAt, endAt) {
  const start = Date.parse(startAt);
  const end = Date.parse(endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
    throw new RangeError('Invalid Rekkrd signup window');
  }

  // Format parsed values as UTC literals accepted by HogQL, preserving milliseconds.
  const formatUtc = (value) => new Date(value).toISOString().replace('T', ' ').slice(0, -1);
  return `
    SELECT uniqExact(distinct_id) AS signed_up
    FROM events
    WHERE event = 'signup_completed'
      AND distinct_id != ''
      AND timestamp >= toDateTime64('${formatUtc(start)}', 6, 'UTC')
      AND timestamp < toDateTime64('${formatUtc(end)}', 6, 'UTC')
  `;
}

export function normalizeRekkrdSignupCount(value) {
  // PostHog may serialize a ClickHouse UInt64 as a string.
  const count = typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}
