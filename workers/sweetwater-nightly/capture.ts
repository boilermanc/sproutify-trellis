import { Resolver } from 'node:dns/promises';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import { addAbortSignal } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import robotsParser from 'robots-parser';
import { robotsBlocks } from './robots.ts';

export type CapturedPage = { url: string; html: string; capturedAt: string; xRobotsTag?: string | string[] };
export type SiteCapture = { home: CapturedPage; contact?: CapturedPage; about?: CapturedPage };

const bot = 'SweetwaterReviewBot';
const homePath = /^\/(?:$|(?:home|index|en|en-us)(?:\/|\.html?|\.php)?$)/i;
// Only follow conventional company pages, including a single known directory prefix.
const contactPath = /^\/(?:(?:en|en-us|pages|company|about(?:-?us)?)\/)?(?:contact(?:-?us)?|get-in-touch)(?:\/|\.html?|\.php)?$/i;
const aboutPath = /^\/(?:(?:en|en-us|pages|company)\/)?(?:about(?:-?us)?|our-story|who-we-are|our-company|our-history)(?:\/|\.html?|\.php)?$/i;
const robotsPath = /^\/robots\.txt$/;
const unavailable = () => new Error('Website capture unavailable.');

// Special-use IPv4 ranges and the Azure platform virtual address.
const blocked = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24',
  '192.88.99.0/24', '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15',
  '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
]) {
  const [ip, prefix] = cidr.split('/');
  blocked.addSubnet(ip, Number(prefix));
}
blocked.addAddress('168.63.129.16');

function homepage(website: string) {
  if (!website || website.length > 2048 || /[\s\\]/.test(website)) throw unavailable();
  const url = new URL(/^https?:\/\//i.test(website) ? website : 'https://' + website);
  const host = url.hostname;
  if (url.username || url.password || url.port || host.length > 253 || !host.replace(/^www\./, '').includes('.') ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ||
    /\.(?:localhost|internal|local|invalid|test|example|lan|arpa|onion|alt)$/.test(host)) throw unavailable();
  // Never follow a search result's deep link, tracking parameters or fragment.
  return new URL('https://' + host + '/');
}

function sameSite(link: string, from: URL, path: RegExp) {
  if (!link || link.length > 2048 || /[\s\\?#]/.test(link)) throw unavailable();
  const url = new URL(link, from);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
    url.hostname.replace(/^www\./, '') !== from.hostname.replace(/^www\./, '') ||
    !path.test(url.pathname)) throw unavailable();
  return url;
}

async function get(url: URL, parent: AbortSignal) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(6_000)]);
  signal.throwIfAborted();
  const resolver = new Resolver({ timeout: 2_000, tries: 1 });
  const cancel = () => resolver.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const ips = await resolver.resolve4(url.hostname + '.');
    if (!ips.length || ips.some(ip => !isIPv4(ip) || blocked.check(ip))) throw unavailable();
    signal.throwIfAborted();
    // Pin this connection to a verified address. Keep the original hostname for
    // certificate verification, SNI and Host. No pooled sockets across requests.
    return await new Promise<IncomingMessage>((resolve, reject) => {
      https.get(url, {
        agent: false, signal, family: 4, rejectUnauthorized: true, maxHeaderSize: 32_768,
        lookup: (_hostname, _options, done) => done(null, ips[0], 4),
        headers: { 'User-Agent': bot + '/1.0', 'Accept-Encoding': 'identity' },
      }, response => resolve(addAbortSignal(signal, response))).once('error', reject);
    });
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function readBody(response: IncomingMessage, robots: boolean) {
  const limit = robots ? 512_000 : 1_048_576;
  const headers = response.headers;
  const type = headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (type !== (robots ? 'text/plain' : 'text/html') ||
    (headers['content-encoding'] || 'identity').toLowerCase() !== 'identity' ||
    headers['content-range'] || Number(headers['content-length']) > limit) throw unavailable();
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const part of response) {
    bytes += part.length;
    if (bytes > limit) throw unavailable();
    parts.push(part);
  }
  if (!response.complete || (headers['content-length'] && Number(headers['content-length']) !== bytes)) throw unavailable();
  const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts));
  if (body.includes('\0') || /<title[^>]*>\s*(?:just a moment|access denied|attention required|captcha|verify you are human)|_cf_chl_opt/i.test(body)) throw unavailable();
  return body;
}

function linkedPages(home: CapturedPage): { contact?: URL; about?: URL } {
  if (robotsBlocks(home.xRobotsTag, 'nofollow', bot)) return {};
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(home.html)];
  const from = new URL(home.url);
  const links: { contact?: URL; about?: URL } = {};
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('tagName' in node) {
      const attr = (name: string) => node.attrs.find(a => a.name === name)?.value || '';
      if (node.tagName === 'base' && attr('href') && URL.parse(attr('href'), home.url)?.href !== home.url) return {};
      if (node.tagName === 'meta' && ['robots', bot.toLowerCase()].includes(attr('name').toLowerCase()) &&
        robotsBlocks(attr('content'), 'nofollow')) return {};
      if (node.tagName === 'a' && !attr('rel').toLowerCase().split(/[\t\n\f\r ]+/).includes('nofollow')) {
        const raw = attr('href');
        // An anchor identifies a section within a page. Never send or persist it.
        const href = raw.length <= 2048 ? raw.split('#', 1)[0] : '';
        const path = href && URL.parse(href, from)?.pathname;
        if (path) {
          try {
            if (!links.contact && contactPath.test(path)) links.contact = sameSite(href, from, contactPath);
            if (!links.about && aboutPath.test(path)) links.about = sameSite(href, from, aboutPath);
          } catch { /* Skip unrelated links. */ }
        }
      }
    }
    if ('childNodes' in node) for (const child of node.childNodes) nodes.push(child);
  }
  return links;
}

function parsePolicy(origin: URL, rules: string) {
  // RFC 9309 compares percent-encoded unreserved characters by their literal values.
  const text = rules.replace(/%[a-f\d]{2}/gi, encoded => {
    const char = String.fromCharCode(parseInt(encoded.slice(1), 16));
    return /[a-z\d._~-]/i.test(char) ? char : encoded;
  });
  // Each group duplicates every rule for every agent. Bound that expansion as
  // well as the wire size. Skip ambiguous 200 responses such as text error pages.
  const lines = text.split(/\r\n?|\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  const agents = lines.filter(line => /^user-agent\s*:/i.test(line)).length;
  if (/<html|<!doctype/i.test(text) || lines.length > 2048 || agents > 128 ||
    (!agents && lines.some(line => !/^sitemap\s*:/i.test(line)))) throw unavailable();
  return robotsParser(origin.href, text);
}

/** Read the homepage and at most one linked contact and About page. No scripts, forms or subresources. */
export async function captureSite(website: string, options: { signal?: AbortSignal } = {}): Promise<SiteCapture> {
  const deadline = AbortSignal.timeout(20_000);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const policies = new Map<string, ReturnType<typeof robotsParser>>();
  let remaining = 8;
  async function allowed(url: URL) {
    let policy = policies.get(url.origin);
    if (!policy) {
      const origin = new URL('/robots.txt', url);
      const rules = (await fetchPage(origin, robotsPath)).html;
      policy = parsePolicy(origin, rules);
      policies.set(url.origin, policy);
    }
    if (policy.isAllowed(url.href, bot) !== true) throw unavailable();
    const delay = policy.getCrawlDelay(bot) || 0;
    if (delay < 0 || delay > 10) throw unavailable();
    if (delay) await sleep(1000 * delay, undefined, { signal });
  }

  async function fetchPage(url: URL, path: RegExp): Promise<CapturedPage> {
    const robots = path === robotsPath;
    if (!robots) await allowed(url);
    if (--remaining < 0) throw unavailable();
    const response = await get(url, signal);
    try {
      const { statusCode, headers } = response;
      if (headers['cf-mitigated']) throw unavailable();
      if (statusCode && [301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
        return fetchPage(sameSite(headers.location, url, path), path);
      }
      const missing = robots && (statusCode === 404 || statusCode === 410);
      if (!missing && statusCode !== 200) throw unavailable();
      const html = missing ? '' : await readBody(response, robots);
      if (!robots && !/<body[\s>]/i.test(html)) throw unavailable();
      // Keep each field line separate so an agent prefix cannot scope the next header.
      const xRobotsTag = response.headersDistinct?.['x-robots-tag'] ?? headers['x-robots-tag'];
      return { url: url.href, html, capturedAt: new Date().toISOString(), xRobotsTag };
    } finally {
      response.destroy();
    }
  }

  try {
    const home = await fetchPage(homepage(website), homePath);
    const links = linkedPages(home);
    const capture: SiteCapture = { home };
    for (const kind of ['contact', 'about'] as const) {
      const link = links[kind];
      if (!link || remaining <= 0) continue;
      try { capture[kind] = await fetchPage(link, kind === 'contact' ? contactPath : aboutPath); }
      catch { /* A blocked or missing optional page provides no evidence. */ }
    }
    signal.throwIfAborted();
    return capture;
  } catch {
    // DNS and network errors may contain untrusted URLs or internal details.
    throw unavailable();
  }
}
