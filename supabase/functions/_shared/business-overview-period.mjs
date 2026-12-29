export const BUSINESS_TIME_ZONE = 'America/New_York';

function zonedParts(value) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  return Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
}

function zonedMidnight(year, month, day) {
  const target = Date.UTC(year, month - 1, day, 0, 0, 0);
  let guess = target;
  for (let attempt = 0; attempt < 3; attempt++) {
    const actual = zonedParts(guess);
    const represented = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    guess += target - represented;
  }
  return guess;
}

export function businessWindowBounds(window, now = Date.now()) {
  const days = window === '30d' ? 30 : 7;
  const current = zonedParts(now);
  const startDate = new Date(Date.UTC(current.year, current.month - 1, current.day - (days - 1)));
  const start = zonedMidnight(startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, startDate.getUTCDate());
  // The upcoming window always covers the rest of today and the next six
  // New York dates, even when the historical report spans thirty days.
  const endingBefore = zonedMidnight(current.year, current.month, current.day + 7);
  return { start, end: now, days, endingBefore };
}

export function formatBusinessRange(window, now = new Date()) {
  const days = window === '30d' ? 30 : 7;
  const current = zonedParts(now.getTime());
  const start = new Date(Date.UTC(current.year, current.month - 1, current.day - (days - 1), 12));
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: BUSINESS_TIME_ZONE,
    month: 'short',
    day: 'numeric',
    year: start.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
  return `${format.format(start)}–${format.format(now)} ET`;
}
