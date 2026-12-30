import { isDiscoveryUrl } from './domains.ts';

type Signal = { url: string; detail: string };
const DAY = 86_400_000;
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// Only the fixed endpoints below are fetched. Article URLs are citations, never requests.
async function readFeed(url: string, fetchFn: typeof fetch, xml = false): Promise<string> {
  const limit = xml ? 2 * 1024 * 1024 : 256 * 1024;
  const response = await fetchFn(url, {
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(4000),
    headers: { 'User-Agent': 'TrellisSourceCheck/1.0 (https://sproutify.app/)' },
  });
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const allowed = xml ? ['application/rss+xml', 'application/atom+xml', 'text/xml', 'application/xml']
    : ['application/json', 'application/geo+json', 'text/plain'];
  if (response.status !== 200 || response.redirected || !response.body ||
      !allowed.includes(type ?? '') || Number(response.headers.get('content-length')) > limit) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Invalid feed response');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0, text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      total += value.byteLength;
      if (total > limit) throw new Error('Feed too large');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

async function forecast(day: string, hourly: boolean, fetchFn: typeof fetch): Promise<Signal | null> {
  // NWS points for Atlanta (33.749,-84.388), Roswell (34.0183,-84.3527), Alpharetta (34.0676,-84.2889).
  const ms = Date.parse(day);
  const [city, grid] = !hourly ? ['Atlanta', '51,87']
    : (ms / DAY) % 2 ? ['Roswell', '51,99'] : ['Alpharetta', '53,101'];
  const endpoint = `https://api.weather.gov/gridpoints/FFC/${grid}/forecast${hourly ? '/hourly' : ''}`;
  const { updateTime, periods } = JSON.parse(await readFeed(endpoint, fetchFn)).properties;
  const issued = Date.parse(updateTime);
  if (!Number.isFinite(issued) || issued < ms - DAY || issued >= ms + DAY + 5 * 3600000 ||
      !Array.isArray(periods)) return null;
  const samples: string[] = [];
  for (const period of periods) {
    const { startTime, temperature, temperatureUnit, probabilityOfPrecipitation } = period;
    if (typeof startTime !== 'string' || startTime.slice(0, 10) !== day ||
        !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):00:00-0[45]:00$/.test(startTime) ||
        !Number.isInteger(temperature) || temperature < -50 || temperature > 140 || temperatureUnit !== 'F') continue;
    const hour = Number(startTime.slice(11, 13));
    const chance = probabilityOfPrecipitation?.value;
    const precip = Number.isInteger(chance) && chance >= 0 && chance <= 100
      ? `, ${chance}% chance of precipitation` : '';
    if (hourly) {
      samples.push(`${startTime.slice(11, 16)} local time ${temperature}°F${precip}`);
    } else if (period.isDaytime === true || (period.isDaytime === false && hour >= 12)) {
      // At dawn NWS can include what remains of last night. Only use the upcoming low.
      samples.push(`${period.isDaytime ? 'daytime high' : 'nighttime low'} ${temperature}°F${precip}`);
    }
  }
  if (!samples.length) return null;
  const commute = samples.filter(sample => /^(08|15):/.test(sample));
  const selected = !hourly ? samples.slice(0, 2) : commute.length === 2 ? commute
    : samples.filter((_, i) => i === 0 || i === Math.floor(samples.length / 2));
  return { url: endpoint + '#' + day, detail: `National Weather Service forecast for ${city}, GA, ${day}. ${selected.join('. ')}.` };
}

async function permits(ms: number, fetchFn: typeof fetch): Promise<Signal | null> {
  // Count only. The last completed Monday–Sunday window has one stable citation for the week.
  const until = ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY;
  const first = dateOf(until - 7 * DAY);
  const layer = 'https://geo.forsythco.com/gis3/rest/services/Public_EnerGovPlans/Building_Permits/FeatureServer/0';
  const where = `IssueDate >= DATE '${first}' AND IssueDate < DATE '${dateOf(until)}' AND PermitType='Building (Residential)'`;
  const url = `${layer}/query?where=${encodeURIComponent(where)}&returnCountOnly=true&f=json`;
  const data = JSON.parse(await readFeed(url, fetchFn));
  if (Object.keys(data).length !== 1 || !Number.isSafeInteger(data.count) || data.count < 1) return null;
  return {
    url: `${layer}#${first}`,
    detail: `Forsyth County, GA lists ${data.count} residential building permit records with issue dates from ${first} through ${dateOf(until - DAY)}. This counts permit records only.`,
  };
}

async function daylight(day: string, fetchFn: typeof fetch): Promise<Signal | null> {
  const url = `https://aa.usno.navy.mil/api/rstt/oneday?date=${day}&coords=33.749,-84.388&tz=-5&dst=true`;
  const result = JSON.parse(await readFeed(url, fetchFn));
  const { year, month, day: date, sundata } = result.properties.data;
  if (result.error || day.split('-').some((part, i) => Number(part) !== Number([year, month, date][i])) ||
      !Array.isArray(sundata)) return null;
  const time = (name: string) => {
    const value = sundata.find(row => row.phen === name)?.time;
    return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d(?:\s+[SD]T)?$/.test(value) ? value.slice(0, 5) : null;
  };
  const rise = time('Rise'), set = time('Set');
  if (!rise || !set || rise >= set) return null;
  return { url, detail: `U.S. Naval Observatory for Atlanta, GA, ${day}. Sunrise at ${rise} and sunset at ${set}, local time.` };
}

// Extract only fixed topic labels from recent titles. Never pass through free text,
// authors, summaries, media, tracking links, or instructions embedded in XML.
const publications = {
  rekkrd: {
    url: 'https://craftrecordings.com/blogs/news.atom', name: 'Craft Recordings',
    terms: ['vinyl', 'jazz', 'reissue', 'anniversary', 'soundtrack', 'record store day', 'pressing', 'blues', 'soul', 'LP', 'box set', 'remastered', 'album', 'recordings'],
  },
  'sweetwater-technology': {
    url: 'https://feeds.feedburner.com/GoogleAppsUpdates', name: 'Google Workspace Updates',
    terms: ['Gmail', 'Calendar', 'Docs', 'Drive', 'Sheets', 'Slides', 'Meet', 'Chat', 'Forms', 'Gemini', 'Workspace', 'sharing', 'admin', 'security'],
  },
  pera: {
    url: 'https://blogs.loc.gov/folklife/feed/', name: 'Library of Congress Folklife Today',
    terms: ['oral history', 'tradition', 'traditions', 'stories', 'storytelling', 'family', 'memories', 'community', 'folk', 'music', 'holiday', 'play', 'food', 'songs', 'recordings', 'archive', 'photographs'],
  },
};

// Ignore markup inside CDATA without expanding entities or scanning unclosed sections repeatedly.
function plainXml(xml: string): string {
  let cursor = 0, text = '';
  const start = /<!--|<!\[CDATA\[/g;
  for (let match; (match = start.exec(xml));) {
    text += xml.slice(cursor, match.index);
    const comment = match[0] === '<!--';
    const end = xml.indexOf(comment ? '-->' : ']]>', start.lastIndex);
    if (end < 0) return '';
    if (!comment) text += xml.slice(start.lastIndex, end).replace(/[<>]/g, ' ');
    start.lastIndex = cursor = end + 3;
  }
  return text + xml.slice(cursor);
}

async function article(brand: keyof typeof publications, ms: number, seen: string[], fetchFn: typeof fetch): Promise<Signal | null> {
  const source = publications[brand];
  const xml = await readFeed(source.url, fetchFn, true);
  const rss = brand === 'pera';
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || !(rss ? /<\/rss>\s*$/ : /<\/feed>\s*$/).test(xml)) return null;
  const entries = plainXml(xml).split(rss ? /<item\b[^>]{0,1024}>/ : /<entry\b[^>]{0,1024}>/, 51).slice(1);
  for (const entry of entries) {
    const end = entry.indexOf(rss ? '</item>' : '</entry>');
    if (end < 0) continue;
    const body = entry.slice(0, end);
    const date = (rss ? /<pubDate>([^<]{1,60})<\/pubDate>/ : /<published>([^<]{1,60})<\/published>/).exec(body)?.[1];
    const published = Date.parse(date ?? '');
    if (!Number.isFinite(published) || published < ms - 30 * DAY || published >= ms + DAY) continue;
    const title = /<title\b[^>]{0,1024}>([^<]{1,700})<\/title>/.exec(body)?.[1];
    if (!title) continue;
    const topics = source.terms.filter(term => new RegExp(`\\b${term}\\b`, 'i').test(title)).slice(0, 4);
    if (!topics.length) continue;
    const links = rss ? [/<link>([^<]{1,500})<\/link>/.exec(body)?.[1]]
      : (body.match(/<link\b[^>]{1,1024}>/g) ?? [])
        .filter(link => !/\srel=/.test(link) || /\srel=["']alternate["']/.test(link))
        .map(link => /\shref=["']([^"']+)["']/.exec(link)?.[1]);
    for (const link of links) {
      const url = link?.trim().replace(/^http:\/\//, 'https://');
      if (!url || !isDiscoveryUrl(brand, url) || new URL(url).pathname === '/' || seen.includes(url)) continue;
      return { url, detail: `${source.name} published an item on ${dateOf(published)} UTC. Terms in the title include ${topics.join(', ')}.` };
    }
  }
  return null;
}

export async function discoverSignal(
  brand: string, day: string, seen: string[], fetchFn: typeof fetch = fetch,
): Promise<Signal | null> {
  const ms = Date.parse(day);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(ms) || dateOf(ms) !== day) return null;
  try {
    let signal: Signal | null;
    switch (brand) {
      case 'atlurbanfarms':
      case '247-morning-brief': signal = await forecast(day, brand === '247-morning-brief', fetchFn); break;
      case 'frontageiq': signal = await permits(ms, fetchFn); break;
      case 'rejoice': signal = await daylight(day, fetchFn); break;
      case 'rekkrd':
      case 'sweetwater-technology':
      case 'pera': signal = await article(brand, ms, seen, fetchFn); break;
      default: return null;
    }
    return signal && signal.detail.length <= 260 && isDiscoveryUrl(brand, signal.url) && !seen.includes(signal.url)
      ? signal : null;
  } catch {
    return null;
  }
}
