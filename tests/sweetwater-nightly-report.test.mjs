import assert from 'node:assert/strict';
import test from 'node:test';
import { createReport } from '../workers/sweetwater-nightly/report.ts';

const capturedAt = '2027-01-05T02:00:00.000Z';
const email = 'office@quillpine.example';
const ld = '<script type="application/ld+json">{"@type":"LocalBusiness","name":"Quillpine"}</script>';
const description = '<meta name="description" content="A locally owned business">';
const page = (options = {}) => ({
  url: 'https://www.quillpine.example/', capturedAt, xRobotsTag: options.header,
  html: `<!doctype html>
    <html><head>
    <title>${options.title ?? 'Quillpine | Local services'}</title>
    ${options.meta ?? '<meta property="og:site_name" content="Quillpine">'}
    ${options.head ?? ''}
    </head><body>
    ${options.heading ?? '<h1>Quillpine</h1>'}
    <p>We are a ${options.owner ?? 'family-owned'} company offering ${options.service ?? 'residential landscaping'}
      in ${options.area ?? 'Cumming, GA'}. Call for a free estimate on your next project.</p>
    <footer>${options.inbox ?? email}</footer>
    </body></html>`,
});
const report = (options = {}, contact) => createReport({ home: page(options), contact }, 'landscaping');
const contactPage = html => ({ html, url: 'https://quillpine.example/contact/', capturedAt });

test('builds an evidence-based review and one personalized draft from published HTML', () => {
  const draft = report({ inbox: 'Office&#64;Quillpine.example.', head: '<meta content="follow, NOINDEX" name="Robots">' });
  assert.equal(draft.email, email);
  assert.equal(draft.name, 'Quillpine');
  assert.equal(draft.domain, 'quillpine.example');
  assert.equal(draft.website, draft.contactUrl);
  assert.equal(draft.capturedAt, capturedAt);
  assert.equal(draft.findings.length, 3);
  const [issue] = draft.findings;
  assert.match(issue.evidence, /robots meta/);
  assert.match(issue.fix, /fresh crawl/);
  assert.match(draft.summary, /before scripts run/);
  assert.match(draft.subject, /Quillpine/);
  assert.match(draft.body, /Cumming, GA/);
  assert.ok(draft.body.includes(issue.evidence) && draft.body.includes(issue.fix));
  assert.match(draft.body, /reply “stop”/);
  assert.ok(!draft.body.includes(email));
  assert.equal(JSON.stringify(draft).includes('<footer>'), false);
});

test('report missing image descriptions with a count and no image URLs or claims about decorative images', () => {
  const images = '<img src="photo1.png"><img srcset="photo2.png 2x">';
  const ignored = '<img src="a" alt=""><img src="b" role="presentation"><img src="c" aria-label="Patio"><img src="d" width="1">';
  const options = { head: description + ld, inbox: email + ignored };
  assert.equal(report(options), null);
  const draft = report({ ...options, inbox: options.inbox + images });
  assert.match(draft.findings[0].evidence, /2 image tags/);
  assert.match(draft.body, /decorative/);
  assert.doesNotMatch(JSON.stringify(draft), /photo1|photo2/);
});

test('indexing checks consider each complete directive, excluding parameter values and partial names', () => {
  const head = description + ld;
  for (const header of ['noarchive, noindex', 'max-snippet:40, NONE, noarchive', 'follow NOINDEX']) {
    assert.match(report({ head, header }).findings[0].evidence, /X-Robots-Tag header/);
  }
  for (const directive of ['max-image-preview:none', 'max-image-preview: none', 'other-noindex', 'noindex-extra']) {
    assert.equal(report({ head, header: directive }), null);
    assert.equal(report({ head: head + '<meta name="robots" content="' + directive + '">' }), null);
  }
  for (const header of ['otherbot: noindex, noarchive', 'otherbot: noarchive, noindex',
    'otherbot: max-image-preview:none, noindex']) {
    assert.equal(report({ head, header }), null);
  }
  // A second header line starts a new scope, even after a scoped first line.
  assert.match(report({ head, header: ['otherbot: noarchive', 'noindex'] }).findings[0].evidence, /X-Robots-Tag/);
});

test('accepts a published first-party role mailto without carrying over query parameters', () => {
  const contact = contactPage('<a href="mailto:Projects%40Quillpine.example?body=untrusted&amp;cc=abc">Get in touch</a>');
  const draft = report({ inbox: '' }, contact);
  assert.equal(draft.contactUrl, contact.url);
  assert.equal(draft.email, 'projects@quillpine.example');
  assert.ok(!JSON.stringify(draft).includes('untrusted'));
  assert.equal(report({ inbox: '' }, { ...contact, url: 'https://other.example/contact' }), null);
});

test('does not infer an inbox, use personal addresses or collect hidden text, scripts and links to other sites', () => {
  for (const inbox of [
    '', 'john@quillpine.example', 'office@thirdparty.example', 'info@gmail.com',
    'person.' + email, 'person+' + email, email + '.other', email + '-other', email + 's',
    'person.<strong>' + email + '</strong>', '<span>' + email + '</span>.other',
    '<template>' + email + '</template>', '<p aria-hidden="true">' + email + '</p>',
    '<span style="display : none">' + email + '</span>',
    '<div hidden>' + email + '</div>', '<script>const addr="' + email + '"</script>',
    '<!-- ' + email + ' -->', '<a href="mailto:someone@thirdparty.example">' + email + '</a>',
    '<a href="mailto:office%40quillpine.example%0ABcc:whoever">Ask us</a>',
    '<a href="mailto:office%40quillpine.example,%ZZ">Ask us</a>',
  ]) assert.equal(report({ inbox }), null, inbox);
});

test('allows a styled role address and rejects contact records with invalid provenance', () => {
  const inbox = '<br>Estimates<strong>@</strong>quillpine.example';
  assert.equal(report({ inbox }).email, 'estimates@quillpine.example');
  for (const url of ['https://quillpine.example/contact?token=omitted', 'https://other.example/',
    'http://quillpine.example/', 'https://name@quillpine.example/']) {
    assert.equal(report({ inbox: '' }, { ...contactPage(email), url }), null);
  }
  assert.equal(report({ inbox: '' }, { ...contactPage(email), capturedAt: 'invalid' }), null);
});

test('rejects off-target, syndicated, opt-out and unsupported businesses', () => {
  for (const options of [
    { area: 'Atlanta, GA' }, { area: 'Cumming, Iowa' }, { area: 'Forsyth County, NC' },
    { owner: 'long-established' }, { owner: 'locally owned franchise' },
    { inbox: email + ' • No solicitation.' }, { inbox: email + ' • Do not contact us.' },
    { service: 'boat cleaning' }, { title: 'Just a moment...' },
    { title: 'Home', meta: '' },
  ]) assert.equal(report(options), null, JSON.stringify(options));
  assert.equal(createReport({ home: page() }, 'hotel'), null);
});

test('franchise mentions stay excluded but a contact restriction on any page takes precedence', () => {
  const home = page({ inbox: email + ' <a href="/franchise">Franchising</a>' });
  for (const [contact, expected] of [
    [undefined, 'franchise'],
    [contactPage('Do not email us'), 'restricted'],
    [contactPage('No solicitations.'), 'restricted'],
    [contactPage('Our business directory'), 'restricted'],
  ]) {
    const reasons = [];
    assert.equal(createReport({ home, contact }, 'landscaping', reason => reasons.push(reason)), null);
    assert.deepEqual(reasons, [expected]);
  }
});

test('requires one defensible improvement and never interprets unparsed JSON-LD as absent', () => {
  assert.equal(report({ head: description + ld }), null);
  assert.equal(report({ head: description + '<script type="application/ld+json">{bad}</script>' }), null);
  const draft = report({ head: description });
  assert.equal(draft.findings.length, 1);
  assert.match(draft.findings[0].evidence, /JSON-LD/);
  assert.match(draft.findings[0].evidence, /Other markup/);
  assert.doesNotMatch(draft.body, /rank|cited|recommended by|guarantee/i);
});

test('supports local painters and home improvement contractors, including an organization name in JSON-LD', () => {
  const options = { area: 'Forsyth County, Georgia', owner: 'owner-operated', title: 'Home',
    head: description + ld, meta: '', service: 'painting' };
  const painting = createReport({ home: page(options) }, 'painting');
  assert.equal(painting.name, 'Quillpine');
  assert.match(painting.findings[0].fix, /painting and Forsyth County, GA/);
  const home = page({ ...options, service: 'home remodeling', header: 'noindex, follow' });
  const improvement = createReport({ home }, 'home improvement');
  assert.match(improvement.findings[0].evidence, /X-Robots-Tag/);
  assert.equal(createReport({ home }, 'painting'), null);
});

test('does not save private page data, third-party organization metadata or unsafe names', () => {
  const draft = report({
    title: 'Home | Quillpine',
    meta: '<meta property="og:site_name" content="Quillpine &lt;img src=x&gt;">',
    head: '<script type="application/ld+json">{"@type":"Organization","name":"Sponsor","url":"https://other.example"}</script>',
    inbox: 'Sponsor and personal@quillpine.example. ' + email,
  });
  assert.equal(draft.name, 'Quillpine');
  assert.doesNotMatch(JSON.stringify(draft), /personal@|Sponsor|<img/);
});

const aboutPage = html => ({ html, url: 'https://quillpine.example/about/', capturedAt });

test('visible trade evidence on About or Contact can establish a fit without changing homepage findings', () => {
  const home = page({ service: 'outdoor projects', owner: 'established', area: 'North Georgia', inbox: '' });
  for (const [trade, service] of [
    ['landscaping', 'Landscape / Design'],
    ['landscaping', 'lawn maintenance'],
    ['painting', 'residential painting'],
    ['home improvement', 'kitchen remodeling'],
  ]) {
    for (const source of ['about', 'contact']) {
      const about = aboutPage(`<p>Our locally owned team offers ${source === 'about' ? service : 'project estimates'}.</p>`);
      const contact = contactPage(`<p>Contact us for ${source === 'contact' ? service : 'quotes'} in Cumming, Georgia.</p><p>${email}</p>`);
      const draft = createReport({ home, contact, about }, trade);
      assert.equal(draft.contactUrl, contact.url);
      assert.equal(draft.website, home.url);
      assert.equal(draft.category, trade);
      assert.match(draft.findings[0].evidence, /homepage HTML/);
    }
  }
});

test('secondary pages cannot create a trade match from metadata or override contact restrictions', () => {
  const home = page({ service: 'outdoor projects' });
  const about = aboutPage('We offer landscape design and installation.');
  const hidden = contactPage('<title>Landscaping</title><p hidden>Lawn care</p><script>landscaping</script>');
  for (const [site, expected] of [
    [{ home, contact: hidden }, 'trade'],
    [{ home, about, contact: contactPage('No solicitation.') }, 'restricted'],
    [{ home, contact: contactPage('Lawn mowing'), about: aboutPage('Do not email us') }, 'restricted'],
    [{ home: { ...home, html: '<body>Welcome</body>' }, about: aboutPage('Do not contact us') }, 'restricted'],
    [{ home: page({ service: 'outdoor projects', area: 'Alpharetta, GA' }), about }, 'area'],
    [{ home: page({ service: 'outdoor projects', inbox: '' }), about }, 'inbox'],
  ]) {
    const reasons = [];
    assert.equal(createReport(site, 'landscaping', reason => reasons.push(reason)), null);
    assert.deepEqual(reasons, [expected]);
  }
});

const jsonLd = fields => '<script type="application/ld+json">' + JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [{ '@type': 'Organization', name: 'Quillpine', url: 'https://quillpine.example/', email, ...fields }],
}) + '</script>';

test('uses About page corroboration but checks opt-outs and provenance across every page', () => {
  const home = page({ title: 'Home', meta: '', owner: 'residential', area: 'North Georgia', inbox: '' });
  for (const claim of ['family business', 'family operated', 'owner/operated', 'small family company', 'local, independent company']) {
    const about = aboutPage(`<title>About | Quillpine</title>Our ${claim} serves Cumming, Georgia. ${email}`);
    const draft = createReport({ home, about }, 'landscaping');
    assert.equal(draft.name, 'Quillpine');
    assert.equal(draft.contactUrl, about.url);
    assert.equal(draft.email, email);
  }
  const reasons = [];
  const evaluate = about => createReport({ home: page(), about }, 'landscaping', r => reasons.push(r));
  assert.equal(evaluate(aboutPage('No solicitations.')), null);
  assert.equal(evaluate({ ...aboutPage(''), url: 'https://thirdparty.example/about/' }), null);
  assert.deepEqual(reasons, ['restricted', 'invalid']);
});

test('accepts only independently corroborated organization inboxes in public structured data', () => {
  const home = page({ inbox: '' });
  const about = aboutPage(jsonLd({}));
  const draft = createReport({ home, about }, 'landscaping');
  assert.equal(draft.email, email);
  assert.equal(draft.contactUrl, about.url);
  for (const overrides of [
    { '@type': 'Person' }, { '@type': ['Organization', 'Person'] }, { name: 'Other company' },
    { url: undefined }, { url: 'https://thirdparty.example/' }, { url: 'https://quillpine.example/page' },
    { email: 'linda@quillpine.example' }, { email: 'office@thirdparty.example' },
  ]) assert.equal(report({ head: jsonLd(overrides), inbox: '' }), null, JSON.stringify(overrides));
  assert.equal(report({ title: 'Home', heading: '', meta: '', head: jsonLd({}), inbox: '' }), null);
});

test('distinguishes missing service area from a homepage record with location data', () => {
  const draft = report({ head: description + jsonLd({}) });
  assert.match(draft.findings[0].evidence, /JSON-LD business record/);
  assert.match(draft.findings[0].fix, /areaServed/);
  assert.equal(report({ head: description + jsonLd({ areaServed: 'Cumming, GA' }) }), null);
  assert.equal(report({ head: description + jsonLd({ address: { addressLocality: 'Cumming' } }) }), null);
});
