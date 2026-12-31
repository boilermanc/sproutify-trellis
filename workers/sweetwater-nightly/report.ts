import { parse, type DefaultTreeAdapterMap } from 'parse5';
import type { ProspectDraft } from '../../services/sweetwaterNightlyTypes.ts';
import type { CapturedPage, SiteCapture } from './capture.ts';
import { robotsBlocks } from './robots.ts';

type Finding = ProspectDraft['findings'][number];
type Element = DefaultTreeAdapterMap['element'];
type Node = DefaultTreeAdapterMap['node'];

const trades = new Map([
  ['landscaping', /\b(?:landscap(?:e|es|ing|ers?)|lawn (?:care|maintenance|mowing|services?)|hardscap(?:e|es|ing))\b/i],
  ['painting', /\b(?:painters?|painting)\b/i],
  ['home improvement', /\b(?:home improvements?|renovations?|remodel(?:s|ing|ers?)?|general contractors?|handym[ae]n)\b/i],
]);
const roles = ['info', 'office', 'contact', 'hello', 'estimate', 'estimates', 'quote', 'quotes',
  'sales', 'service', 'services', 'team', 'inquiries', 'admin', 'support', 'bookings', 'scheduling',
  'reception', 'projects', 'request'];
const localBusiness = /\b(?:(?:locally|independently|family|privately|veteran)[ ‑–-]+(?:owned|run|operated)|owner[ /‑–-]+operated|(?:local|small|family) (?:family |local |small )?(?:business|company)|local,? (?:and )?independent\b)\b/i;
const excluded = /\b(?:business directory|no (?:solicitations?|soliciting|marketing emails?|sales emails?)|do not (?:solicit|contact|email)|no unsolicited)\b/i;
const franchise = /\bfranchis(?:e|es|or|ee|ees|ing)\b/i;
const skip = new Set(['style', 'template', 'noscript', 'textarea', 'iframe', 'object', 'svg', 'canvas']);
const blocks = new Set(['p', 'br', 'div', 'li', 'section', 'footer', 'article', 'td', 'header', 'address', 'h1', 'h2', 'h3']);
const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
const attr = (el: Element, name: string) => el.attrs.find(a => a.name === name)?.value.trim() ?? '';
const textOf = (el: Element) => el.childNodes.map(n => 'value' in n ? n.value : '').join('');

function pageDomain(page: CapturedPage) {
  const url = URL.parse(page.url);
  if (url?.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash || url.href !== page.url ||
      !Number.isFinite(Date.parse(page.capturedAt))) return null;
  const domain = url.hostname.replace(/^www\./, '');
  return domain.length <= 253 && /^(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/.test(domain) ? domain : null;
}

type Organization = { name: string; homepage: boolean; email?: string; location: boolean };

// Only consider first-party organization records, never review authors or graph references.
function organizations(json: string, domain: string): Organization[] {
  if (json.length > 100_000) return [];
  let root;
  try { root = JSON.parse(json); } catch { return []; }
  const records = Array.isArray(root) ? root : Array.isArray(root?.['@graph']) ? root['@graph'] : [root];
  const matching: Organization[] = [];
  for (const record of records) {
    const types = [record?.['@type']].flat();
    if (typeof record?.name !== 'string' || types.includes('Person') ||
        !types.some(t => ['Organization', 'LocalBusiness', 'GeneralContractor', 'HomeAndConstructionBusiness', 'HousePainter'].includes(t))) continue;
    const url = typeof record.url === 'string' && URL.parse(record.url);
    if (record.url && (!url || url.hostname.replace(/^www\./, '') !== domain)) continue;
    const homepage = !!url && url.protocol === 'https:' && url.href === url.origin + '/' && !url.port;
    const email = typeof record.email === 'string' ? record.email.toLowerCase() : '';
    matching.push({
      name: clean(record.name), homepage,
      email: homepage && roles.some(role => email === role + '@' + domain) ? email : undefined,
      location: ['address', 'location', 'geo', 'areaServed', 'serviceArea'].some(key => key in record),
    });
    if (matching.length === 20) break;
  }
  return matching;
}

function inspect(page: CapturedPage, domain: string) {
  const text: string[] = [];
  const plain: string[] = [];
  const names: string[] = [];
  const businesses: Organization[] = [];
  const inboxes = new Set<string>();
  let missingAlt = 0;
  let title = '', description = '', noindex = '', jsonLd = false, headings = 0;
  // Iterative walk keeps deep markup off the call stack. Never execute scripts or fetch assets.
  const pending: { node: Node; linked: boolean }[] = [{ node: parse(page.html), linked: false }];
  while (pending.length) {
    const { node, linked } = pending.pop()!;
    let isLink = linked;
    if ('value' in node) {
      text.push(node.value);
      if (!linked) plain.push(node.value);
    }
    if ('tagName' in node) {
      const tag = node.tagName;
      if (skip.has(tag) || node.attrs.some(a => a.name === 'hidden' || a.name === 'inert') ||
          attr(node, 'aria-hidden').toLowerCase() === 'true' || /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attr(node, 'style'))) continue;
      if (blocks.has(tag)) plain.push(' ');
      if (tag === 'script') {
        if (attr(node, 'type').split(';')[0].trim().toLowerCase() === 'application/ld+json') {
          jsonLd = true;
          if (businesses.length < 20) businesses.push(...organizations(textOf(node), domain));
        }
        continue;
      }
      if (tag === 'title') {
        title ||= clean(textOf(node));
        continue;
      }
      if (tag === 'meta') {
        const name = attr(node, 'name').toLowerCase(), content = attr(node, 'content');
        if (name === 'description') description ||= content;
        if (name === 'robots' && robotsBlocks(content, 'noindex')) noindex = 'robots meta tag';
        if (attr(node, 'property').toLowerCase() === 'og:site_name' && names.length < 20) names.push(content);
      }
      if (tag === 'h1') headings++;
      // An intentionally empty alt is valid for decoration. Count only missing
      // attributes on non-hidden images without an alternative ARIA label.
      if (tag === 'img' && (attr(node, 'src') || attr(node, 'srcset')) &&
          !node.attrs.some(a => ['alt', 'aria-label', 'aria-labelledby'].includes(a.name)) &&
          !/^(presentation|none)$/i.test(attr(node, 'role')) &&
          ![attr(node, 'width'), attr(node, 'height')].some(size => /^(0|1)(px)?$/.test(size))) missingAlt++;
      if (tag === 'a' && attr(node, 'href')) {
        isLink = true;
        plain.push(' ');
        const address = attr(node, 'href').match(/^mailto:([^?#]+)(?:\?.*)?$/i)?.[1];
        if (address) {
          try {
            const email = decodeURIComponent(address).toLowerCase();
            if (roles.some(role => email === role + '@' + domain)) inboxes.add(email);
          } catch { /* Malformed published link. Do not guess a recipient. */ }
        }
      }
    }
    if ('childNodes' in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push({ node: node.childNodes[i], linked: isLink });
    }
  }
  // Match a whole address, even when inline styling splits a personal address into several nodes.
  const addresses = plain.join('').matchAll(/(?:^|[\s(<,;:])([a-z]+@[a-z0-9.-]+)(?=$|[\s)>,;:!?])/gi);
  for (const address of addresses) inboxes.add(address[1].replace(/\.$/, '').toLowerCase());
  if (robotsBlocks(page.xRobotsTag, 'noindex')) noindex = 'X-Robots-Tag header';
  const email = roles.map(role => role + '@' + domain).find(address => inboxes.has(address));
  return { url: page.url, title, description, text: clean(text.join(' ')), email, names, businesses, noindex, jsonLd, headings, missingAlt };
}

type Inspection = ReturnType<typeof inspect>;

function companyName(pages: Inspection[], domain: string) {
  const names = pages.flatMap(page => [...page.names, ...page.businesses.map(record => record.name)]);
  const pieces = pages.flatMap(page => page.title.slice(0, 300).split(/\s+(?:[-–—•]|::)\s+|\|/));
  const copy = pages.map(page => page.title + ' ' + page.text).join(' ').toLowerCase();
  const stem = domain.split('.')[0].replaceAll('-', '');
  for (const value of [...names, ...pieces]) {
    const name = clean(value);
    if (!/^[\p{L}\p{N}][\p{L}\p{N} &.,'’®™()-]{2,79}$/u.test(name) ||
        /\d{5}|\d{3}[. -]\d{3}|\b(?:near me|welcome|best|top rated|contact us|in Cumming|in Forsyth)\b/i.test(name) ||
        /^(?:home|about|contact|services|landscaping|painting|home improvement|general contractor|Cumming|Forsyth County)(?:,? GA)?$/i.test(name)) continue;
    const lower = name.toLowerCase();
    // Metadata must be corroborated by the page. A title alone needs a brand match with the hostname.
    const aligned = lower.split(/[^a-z0-9]+/).some(word => word.length >= 3 &&
      !/^(?:the|inc|llc|home|painting|landscaping|services|cumming|forsyth|georgia)$/.test(word) && stem.includes(word));
    if ((names.includes(value) && copy.includes(lower)) || aligned) return name;
  }
  return null;
}

function serviceArea(text: string) {
  if (!/\b(?:GA|Georgia|30040|30041|30028)\b/i.test(text)) return null;
  if (/\bCumming\b/i.test(text)) return 'Cumming, GA';
  if (/\bForsyth County\b/i.test(text)) return 'Forsyth County, GA';
  return null;
}

function observations(home: Inspection, category: string, area: string, name: string): Finding[] {
  const issues: Finding[] = [];
  if (home.noindex) issues.push({
    title: 'Check whether the homepage should appear in search',
    evidence: `The homepage requested exclusion from indexing in its ${home.noindex}.`,
    why: 'Search engines that follow this instruction can leave the page out of their results.',
    fix: 'If the page should appear in search, ask your web manager to remove that instruction and request a fresh crawl.',
  });
  if (!home.title || /^(?:home|homepage|home page|untitled|welcome)$/i.test(home.title)) issues.push({
    title: 'Give the homepage a recognizable title',
    evidence: home.title ? `The homepage title was “${home.title}”.` : 'The homepage HTML had no page title.',
    why: 'A descriptive title helps homeowners pick out your business when comparing several browser tabs.',
    fix: `Include your business name, ${category} and ${area} in the page title.`,
  });
  if (!home.headings) issues.push({
    title: 'Introduce the service area in a main heading',
    evidence: 'I found no visible H1 heading in the homepage HTML before scripts ran.',
    why: 'A clear main heading gives visitors who navigate by headings a quick way to identify the page.',
    fix: `Mark the main headline as an H1 and use it to describe your ${category} work in ${area}.`,
  });
  if (!home.description) issues.push({
    title: 'Write a local introduction for search results',
    evidence: 'I found no meta description in the homepage HTML.',
    why: 'Search tools can use that description when they show a short preview of your page.',
    fix: `Write one sentence about your ${category} work in ${area} and how a homeowner can request an estimate.`,
  });
  if (home.missingAlt >= 2) issues.push({
    title: 'Check the descriptions on homepage images',
    evidence: `I counted ${home.missingAlt} image tags in the homepage HTML without an alt attribute or an ARIA label.`,
    why: 'A visitor using a screen reader may miss what a project photo shows.',
    fix: 'Review the images on the live page. Describe the completed work in the alt text for project photos and use an empty alt attribute for purely decorative images.',
  });
  if (!home.jsonLd) issues.push({
    title: 'Make local business details easier for search tools to read',
    evidence: 'I found no JSON-LD script in the homepage HTML. Other markup formats may be present.',
    why: 'Structured business details can help automated tools distinguish your company from others with similar names.',
    fix: 'Ask your web manager to check existing markup and add LocalBusiness JSON-LD if needed, matching the business name and service area on the page.',
  });
  const records = home.businesses.filter(b => b.homepage && b.name.toLowerCase() === name.toLowerCase());
  if (records.length && records.every(b => !b.location)) issues.push({
    title: 'Connect the business listing to the service area',
    evidence: 'I found your name and website in the homepage JSON-LD business record, but no address, location, geo, areaServed or serviceArea field on that record.',
    why: 'A service area gives automated search tools a location to associate with your business name.',
    fix: `Have your web manager confirm the locations you serve and add an areaServed field for ${area} if appropriate.`,
  });
  return issues;
}

export type SkipReason = 'invalid' | 'restricted' | 'franchise' | 'trade' | 'area' | 'inbox' | 'ownership' | 'name' | 'noFinding';

/** Count reasons, never addresses or raw text, when diagnosing an empty batch. */
export function createReport(capture: SiteCapture, category: string, skipped?: (reason: SkipReason) => void): ProspectDraft | null {
  const skip = (reason: SkipReason) => { skipped?.(reason); return null; };
  const domain = pageDomain(capture.home);
  const trade = trades.get(category);
  const extra = [capture.contact, capture.about].filter((page): page is CapturedPage => !!page);
  if (!domain || !trade || extra.some(page => pageDomain(page) !== domain)) return skip('invalid');
  const home = inspect(capture.home, domain);
  const pages = [home, ...extra.map(page => inspect(page, domain))];
  if (pages.some(page => excluded.test(page.text))) return skip('restricted');
  if (home.text.length < 80 || /captcha|access denied|just a moment|verify you are human/i.test(home.title)) return skip('invalid');
  if (pages.some(page => franchise.test(page.text))) return skip('franchise');
  if (!pages.some(page => trade.test(page.text))) return skip('trade');
  const area = pages.map(page => serviceArea(page.text)).find(Boolean);
  if (!area) return skip('area');
  const name = companyName(pages, domain);
  // Prefer visible inboxes. Markup alone cannot establish both identity and contact.
  let source = pages.find(page => page.email);
  let email = source?.email;
  if (!email && name && pages.some(page => (page.title + ' ' + page.text).toLowerCase().includes(name.toLowerCase()))) {
    for (const page of pages) {
      email = page.businesses.find(b => b.email && b.name.toLowerCase() === name.toLowerCase())?.email;
      if (email) { source = page; break; }
    }
  }
  if (!email || email.length > 254) return skip('inbox');
  if (!pages.some(page => localBusiness.test(page.text))) return skip('ownership');
  if (!name) return skip('name');
  const findings = observations(home, category, area, name);
  const primary = findings[0];
  if (!primary) return skip('noFinding');
  return {
    name, domain, category, email, website: capture.home.url,
    contactUrl: source!.url,
    capturedAt: capture.home.capturedAt, findings,
    summary: `${name} · ${category} in ${area}. ${primary.title}. This review covers the homepage before scripts run. It does not measure search rankings or AI recommendations.`,
    subject: `A homepage suggestion for ${name}`,
    body: [
      `Hello ${name} team,`,
      `I’m Clint with Sweetwater Technology. I help local businesses improve their websites. I took a look at the homepage code for ${domain} and noticed something that might help homeowners in ${area}.`,
      `${primary.evidence} ${primary.why}`,
      primary.fix,
      'Would you like me to share the short review I put together for your site?',
      'Clint\nSweetwater Technology',
      'If you prefer no further emails, just reply “stop”.',
    ].join('\n\n'),
  };
}
