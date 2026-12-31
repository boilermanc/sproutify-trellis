import assert from 'node:assert/strict';
import { Resolver } from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import test from 'node:test';
import { captureSite } from '../workers/sweetwater-nightly/capture.ts';
import { createReport } from '../workers/sweetwater-nightly/report.ts';

const domain = 'demo-business.com';
const base = 'https://' + domain;
const noRobots = { status: 404 };
const page = (html = '', headers = {}) => ({ body: '<html><body>' + html + '</body></html>', headers });
const rules = body => ({ body, headers: { 'content-type': 'text/plain' } });
const redirect = location => ({ status: 301, headers: { location } });

// Patch the actual Node entry points so no test can query DNS or a website.
function network(t, reply, resolve = () => ['93.184.216.34']) {
  const requests = [];
  const dns = t.mock.method(Resolver.prototype, 'resolve4', resolve);
  t.mock.method(https, 'get', (url, options, callback) => {
    requests.push({ url: url.href, ...options });
    const { body = '', status = 200, complete = true, headers = {}, headersDistinct } = reply(url, requests.length);
    const stream = body instanceof Readable ? body : Readable.from([Buffer.from(body)]);
    Object.assign(stream, { statusCode: status, complete, headersDistinct, headers: { 'content-type': 'text/html', ...headers } });
    queueMicrotask(() => callback(stream));
    return new EventEmitter();
  });
  return { requests, dns };
}

test('pins TLS to freshly checked public IPv4s, reads only the homepage and one linked contact', async t => {
  const { requests, dns } = network(t, url => {
    if (url.pathname === '/robots.txt') return rules('User-agent: *\nDisallow: /other');
    if (url.pathname === '/contact-us/') return page('Contact details');
    return page('<a href="/contact-us/">Contact</a><a href="//elsewhere.com/contact">Other</a>'
      + '<form action="/send"></form><img src="/asset"><script src="/tracker"></script>', { 'x-robots-tag': 'noindex' });
  });
  const { home, contact } = await captureSite('http://' + domain + '/random-path?ad=1');
  assert.equal(home.url, base + '/');
  assert.equal(home.xRobotsTag, 'noindex');
  assert.equal(new Date(home.capturedAt).toISOString(), home.capturedAt);
  assert.match(contact.html, /Contact details/);
  assert.equal(contact.url, base + '/contact-us/');
  assert.deepEqual(requests.map(r => r.url), [base + '/robots.txt', base + '/', base + '/contact-us/']);
  assert.deepEqual(dns.mock.calls.map(call => call.arguments[0]), Array(3).fill(domain + '.'));
  for (const req of requests) {
    assert.equal(req.family, 4);
    assert.equal(req.agent, false);
    assert.equal(req.rejectUnauthorized, true);
    assert.deepEqual(req.headers, { 'User-Agent': 'SweetwaterReviewBot/1.0', 'Accept-Encoding': 'identity' });
    const address = req.lookup(domain, {}, (...args) => args);
    assert.deepEqual(address, [null, '93.184.216.34', 4]);
  }
});

test('rejects unsafe input before DNS and mixed or nonpublic addresses before HTTPS', async t => {
  let ip;
  const { requests, dns } = network(t, () => noRobots, () => ['93.184.216.34', ip]);
  for (const input of ['https://u:p@demo-business.com/', 'localhost', 'http://10.0.0.1/', 'http://0x7f000001/',
    'https://[::1]/', 'ftp://demo-business.com/', domain + ':8080', 'intranet.internal']) {
    await assert.rejects(captureSite(input), /capture unavailable/);
  }
  assert.equal(dns.mock.callCount(), 0);
  for (ip of ['0.0.0.1', '10.0.0.2', '127.0.0.2', '172.31.0.2', '192.168.1.3', '100.64.0.3',
    '169.254.169.254', '168.63.129.16', '203.0.113.4', '198.18.1.2', '224.0.0.1', '::1', '255.255.255.255']) {
    await assert.rejects(captureSite(domain), /capture unavailable/);
  }
  assert.equal(requests.length, 0);
});

test('rejects DNS rebinding and checks target robots before a www redirect', async t => {
  let rebound = true;
  let queries = 0;
  const { requests } = network(t, url => {
    if (url.hostname === 'www.' + domain) return rules('User-agent: SweetwaterReviewBot\nDisallow: /');
    return url.pathname === '/robots.txt' ? noRobots : redirect('https://www.' + domain + '/');
  }, () => [rebound && ++queries === 2 ? '127.0.0.1' : '93.184.216.34']);
  await assert.rejects(captureSite(domain));
  assert.equal(requests.length, 1);
  rebound = false;
  await assert.rejects(captureSite(domain));
  assert.deepEqual(requests.slice(1).map(r => r.url), [base + '/robots.txt', base + '/', 'https://www.' + domain + '/robots.txt']);
});

test('allows canonical redirects and follows only a permitted contact page', async t => {
  const canonical = 'https://www.' + domain;
  const { requests } = network(t, url => {
    if (url.hostname === domain) return redirect(canonical + url.pathname);
    if (url.pathname === '/robots.txt') return rules('User-agent: *\nDisallow: /contact\nAllow: /contact-us/$');
    if (url.pathname === '/') return page('<base href="/"><a href="/contact-us/">Contact us</a>');
    return page('Contact details');
  });
  const { home, contact } = await captureSite(domain);
  assert.equal(home.url, canonical + '/');
  assert.equal(contact.url, canonical + '/contact-us/');
  assert.deepEqual(requests.map(r => r.url), [base + '/robots.txt', canonical + '/robots.txt',
    base + '/', canonical + '/robots.txt', canonical + '/', canonical + '/contact-us/']);
});

test('skips blocked or ambiguous robots policies, repeat redirects and nonpublic paths', async t => {
  let robots, next;
  const { requests } = network(t, url => url.pathname === '/robots.txt' ? robots : next);
  for (robots of [{ status: 403 }, { status: 429 }, { status: 503 }, page('Error'), rules('User-agent: *\nDisallow: /'),
    rules('User-agent: *\nCrawl-delay: 300'), rules('Service unavailable'), rules('User-agent: *\n'.repeat(129)),
    redirect('//elsewhere.com/robots.txt')]) {
    const count = requests.length;
    await assert.rejects(captureSite(domain));
    assert.equal(requests.length - count, 1);
  }
  robots = noRobots;
  for (const target of ['//unrelated.com/', 'http://' + domain + '/', '/submit', '/?action=join', '//127.0.0.1/', '//www.' + domain + ':444/']) {
    next = redirect(target);
    const count = requests.length;
    await assert.rejects(captureSite(domain));
    assert.equal(requests.length - count, 2);
  }
  next = redirect('/');
  const count = requests.length;
  await assert.rejects(captureSite(domain));
  assert.ok(requests.length - count <= 8);
});

test('image preview limits do not block contact and about pages, but standalone crawler restrictions do', async t => {
  let header, content;
  network(t, url => {
    if (url.pathname === '/robots.txt') return noRobots;
    if (url.pathname !== '/') return page('Details');
    return page('<meta name="robots" content="' + content + '"><a href="/contact">Contact</a><a href="/about">About</a>',
      { 'x-robots-tag': header });
  });
  for (const [tag, meta, follow] of [
    ['max-image-preview:none', 'index, follow', true],
    ['noarchive', 'max-image-preview: none, index', true],
    ['max-image-preview:none, NoFollow', '', false],
    ['noarchive, NONE', '', false],
    ['SweetwaterReviewBot: nofollow', '', false],
    ['SweetwaterReviewBot: noarchive, nofollow', '', false],
    ['otherbot: noarchive, nofollow', '', true],
    ['otherbot: nofollow, SweetwaterReviewBot: none', '', false],
    ['', 'max-image-preview:none, nofollow', false],
  ]) {
    header = tag;
    content = meta;
    const site = await captureSite(domain);
    assert.equal(!!site.contact, follow, tag + meta);
    assert.equal(!!site.about, follow, tag + meta);
  }
});

test('distinct X-Robots-Tag lines reset the crawler scope even when the joined header is identical', async t => {
  let lines;
  const { requests } = network(t, url => {
    if (url.pathname === '/robots.txt') return noRobots;
    if (url.pathname !== '/') return page('Details');
    return {
      ...page('<a href="/contact">Contact</a>', { 'x-robots-tag': lines.join(', ') }),
      headersDistinct: { 'x-robots-tag': lines },
    };
  });
  lines = ['otherbot: noarchive', 'nofollow'];
  assert.equal((await captureSite(domain)).contact, undefined);
  assert.equal(requests.length, 2);
  lines = ['otherbot: noarchive, nofollow'];
  assert.equal((await captureSite(domain)).contact.url, base + '/contact');
  assert.equal(requests.length, 5);
});

test('checks robots for each contact page and does not follow nofollow links or forms', async t => {
  let robots, html;
  const { requests } = network(t, url => url.pathname === '/robots.txt' ? robots : page(html));
  for (const [policy, link] of [
    [rules('User-agent: *\nDisallow: /%63ontact*'), '<a href="/contact-us">Link</a>'],
    [noRobots, '<meta name="robots" content="none"><a href="/contact">Link</a>'],
    [noRobots, '<a rel="nofollow" href="/contact">Link</a><form action="/contact"></form>'],
    [noRobots, '<a rel="custom: NoFoLlOw\texternal" href="/contact">Link</a>'],
    [noRobots, '<a href="/contact?submit=true">Link</a>'],
  ]) {
    robots = policy;
    html = link;
    const count = requests.length;
    assert.equal((await captureSite(domain)).contact, undefined);
    assert.equal(requests.length - count, 2);
  }
});

test('captures one first-party About page without following links from it or contacting directory sites', async t => {
  let path;
  const { requests } = network(t, url => {
    if (url.pathname === '/robots.txt') return noRobots;
    if (url.pathname === '/') return page('<a href="/contact/">Contact</a><a href="' + path + '">About us</a>'
      + '<a href="//elsewhere.com/about">Directory</a><a href="/about?signup=1">Sign up</a>');
    if (url.pathname === '/contact/') return page('Business inbox');
    return page('Locally owned <a href="/our-history">Read more</a>');
  });
  for (path of ['/about', '/about-us/', '/our-story', '/who-we-are.html']) {
    const before = requests.length;
    const capture = await captureSite(domain);
    assert.equal(capture.about.url, base + path);
    assert.match(capture.about.html, /Locally owned/);
    assert.equal(capture.contact.url, base + '/contact/');
    assert.equal(requests.length - before, 4);
  }
});

test('optional About pages share site limits and cannot bypass crawler rules', async t => {
  let policy;
  const { requests } = network(t, url => {
    if (url.pathname === '/robots.txt') return policy;
    if (url.pathname === '/') return page('<a href="/contact">Contact</a><a href="/about-us">About us</a>');
    if (url.pathname === '/contact') return page('Contact');
    return redirect('/about');
  });
  policy = rules('User-agent: *\nDisallow: /about');
  const first = await captureSite(domain);
  assert.equal(first.about, undefined);
  assert.equal(first.contact.url, base + '/contact');
  assert.equal(requests.length, 3);
  policy = noRobots;
  const second = await captureSite(domain);
  assert.equal(second.about, undefined);
  assert.equal(second.contact.url, base + '/contact');
  assert.equal(requests.length - 3, 8);
});

test('reads linked About and Contact evidence on conventional paths without fragments or subresources', async t => {
  let about, contact;
  const { requests } = network(t, url => {
    if (url.pathname === '/robots.txt') return noRobots;
    if (url.pathname === '/') return page('<title>Demo Business | Services</title>' +
      '<p>Demo Business has worked with homeowners in the community on outdoor projects since 1995.</p>' +
      `<a href="${about}#story">About</a><a href="${contact}#map">Contact</a>`);
    if (url.pathname === about) return page('Demo Business is a family-owned landscape design company.');
    if (url.pathname === contact) return page(`<p>Cumming, GA</p><p>office@${domain}</p><form action="/send"></form>`);
    return { status: 404 };
  });
  for ([about, contact] of [
    ['/about-us.html', '/contact-us.html'], ['/pages/about-us', '/company/contact/'],
    ['/en-us/our-story/', '/en/contact'], ['/company/who-we-are', '/about/contact-us'],
  ]) {
    const start = requests.length;
    const site = await captureSite(domain);
    assert.deepEqual(requests.slice(start).map(r => r.url), [base + '/robots.txt', base + '/', base + contact, base + about]);
    const draft = createReport(site, 'landscaping');
    assert.equal(draft.contactUrl, base + contact);
    assert.equal(draft.email, 'office@' + domain);
  }
});

test('nested links still obey robots, rel, same-origin and query restrictions', async t => {
  const { requests } = network(t, url => url.pathname === '/robots.txt'
    ? rules('User-agent: *\nDisallow: /company/about')
    : page('<a href="/company/about-us#team">About</a><a href="/pages/contact?submit=1#form">Contact</a>' +
      '<a href="/account/contact">Account</a><a href="/company/contact" rel="nofollow">No follow</a>' +
      '<a href="https://thirdparty.example/pages/contact">Other company</a>'));
  const site = await captureSite(domain);
  assert.deepEqual(Object.keys(site), ['home']);
  assert.deepEqual(requests.map(r => r.url), [base + '/robots.txt', base + '/']);
});

test('rejects challenge, partial, oversized, failed or non-HTML responses', async t => {
  let result;
  network(t, url => url.pathname === '/robots.txt' ? noRobots : result);
  for (result of [{ ...page(), status: 503 }, { ...page(), complete: false }, page('<title>Just a moment...</title>'),
    page('x'.repeat(1_048_576)), page('unusable', { 'content-type': 'application/json' }),
    page('challenge', { 'cf-mitigated': 'challenge' }), page('partial', { 'content-length': '1523' }),
    page('compressed', { 'content-encoding': 'gzip' })]) {
    await assert.rejects(captureSite(domain), /capture unavailable/);
  }
});

test('abort interrupts a pending body and does not reveal the error', async t => {
  const controller = new AbortController();
  const { requests } = network(t, () => {
    const body = new Readable({ read() {} });
    setImmediate(() => controller.abort(new Error('private details')));
    return { body, headers: { 'content-type': 'text/plain' } };
  });
  await assert.rejects(captureSite(domain, { signal: controller.signal }), { message: 'Website capture unavailable.' });
  await assert.rejects(captureSite(domain, { signal: controller.signal }), { message: 'Website capture unavailable.' });
  assert.equal(requests.length, 1);
});
