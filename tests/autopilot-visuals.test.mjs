import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { artworkFor, loadArtwork } from '../services/autopilot/artwork.ts';
import { imageDigests } from '../services/autopilot/imageDigests.ts';
import { walkthroughPreview } from '../services/autopilot/frontage.ts';
import { catalogue, demos, thirdEdition } from '../supabase/functions/autopilot-discovery/catalogue.ts';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import { REVIEW_BRANDS } from '../services/autopilot/review.ts';
import { BRANDS } from '../services/autopilot/types.ts';
import { backupDraft } from '../supabase/functions/autopilot-discovery/backup.ts';

const launch = '2026-12-30';
const next = '2026-12-31';
const read = file => readFileSync(new URL('../public/autopilot/' + file, import.meta.url));

function subject(brand, question, statement = '', channel = 'facebook', suffix = '1000aabbccdd0123') {
  const topicId = 'topic_' + brand + '_fresh_' + suffix;
  const caption = channel === 'facebook' ? 'A question for discussion.' : 'Look at the picture.';
  return { brand, question, topicId, caption, channel,
    card: { id: topicId + '_' + channel, logoText: REVIEW_BRANDS[brand], statement, caption } };
}

function assertDay(day, rows) {
  assert.deepEqual(Object.keys(rows).sort(), Object.keys(REVIEW_BRANDS).sort());
  let count = 0;
  for (const [brand, [question, statement, expected, suffix]] of Object.entries(rows)) {
    const facebook = artworkFor(subject(brand, question, statement, 'facebook', suffix), day);
    assert.equal(facebook?.file, brand + '/' + expected + '.webp', brand);
    count++;
    if (BRANDS.includes(brand)) {
      const instagram = artworkFor(subject(brand, question, statement, 'instagram', suffix), day);
      assert.deepEqual(instagram, facebook);
      count++;
    }
  }
  assert.equal(count, 10);
}

test('All ten December 30 discovery cards receive their own subject, shared across paired channels', () => {
  assertDay(launch, {
    '247-morning-brief': ['Is your evening commute clear of delays near the city center?',
      'Check Your Route Before Leaving', 'commute', 'e215dee68cdcefd8'],
    atlurbanfarms: ['How can you determine if your garden bed receives enough consistent light?',
      'Master Your Garden Light', 'seedlings', 'd6eaa1dc05d51b27'],
    frontageiq: ['How do you evaluate potential access and utility constraints before purchasing a parcel?',
      'Unlock Your Land Potential', 'terrain', '17319dcd1ce67bea'],
    pera: ['How did your favorite childhood game change when you played with different friends?',
      'Unlock Hidden Family Lore', 'marbles', '696b96efc75f78d7'],
    rejoice: ['How can silence become a place of deep rest before the coming year ends?',
      'Finding Stillness at Twilight', 'dawn', '53cacc21841f84ae'],
    rekkrd: ['How do you organize your shelves to spark fresh listening habits?',
      'Refresh Your Listening Routine', 'shelf', 'e501bc82e0445350'],
    'sweetwater-technology': ['Is your current intake process losing potential leads before they ever reach your inbox?',
      'Master Your Lead Flow', 'intake', '36e3c99cb91f1182'],
  });
});

test('The December 31 editorial alternatives pair each platform with the right subject', () => {
  const expected = {
    atlurbanfarms: 'seedlings', rekkrd: 'needle', rejoice: 'prayer', frontageiq: 'estimate',
    '247-morning-brief': 'meeting', 'sweetwater-technology': 'measure', pera: 'dance',
  };
  const rows = {};
  for (const [brand, file] of Object.entries(expected)) {
    const { question, headline } = backupDraft(brand, next);
    rows[brand] = [question, headline, file];
  }
  assertDay(next, rows);
});

test('New subject matches take priority from December 31 without changing earlier cards', () => {
  const cases = {
    atlurbanfarms: ['What should you check before transplanting a seedling?', 'transplant', 'seedlings'],
    rekkrd: ['What detail can you hear on headphones?', 'headphones', 'needle'],
    rejoice: ['Who joins you for morning prayer at the table?', 'table', 'dawn'],
    frontageiq: ['Which parcel boundaries need a survey?', 'boundary', 'terrain'],
    '247-morning-brief': ['What forecast should you check before your commute?', 'weather', 'commute'],
    'sweetwater-technology': ['Which leads need a callback after a missed call?', 'phone', 'intake'],
    pera: ['Which family recipe takes you back to the kitchen?', 'kitchen', 'photo'],
  };
  const rows = {};
  for (const [brand, [question, current, original]] of Object.entries(cases)) {
    const row = subject(brand, question);
    assert.equal(artworkFor(row, launch)?.file, brand + '/' + original + '.webp');
    assert.equal(artworkFor(row, '2027-01-01')?.file, brand + '/' + current + '.webp');
    rows[brand] = [question, '', current];
  }
  assertDay(next, rows);
});

test('An unmatched subject stays a type card and new imagery respects the edition cutoff', () => {
  for (const brand of Object.keys(REVIEW_BRANDS)) {
    assert.equal(artworkFor(subject(brand, 'Where should you begin?'), next), null);
  }
  assert.equal(artworkFor(subject('rekkrd', 'Which headphones?'), launch), null);
  assert.equal(artworkFor(subject('sweetwater-technology', 'Can you read a phone photo?'), next)?.file,
    'sweetwater-technology/measure.webp');
});

test('Earlier cards, mismatched identities and unrelated topics receive no substitute', () => {
  const row = subject('pera', 'Who taught you to dance?');
  const library = { ...row, topicId: 'topic_pera_dance' };
  assert.equal(artworkFor(row, '2026-12-29'), null);
  assert.equal(artworkFor(row, '12/31/2026'), null);
  assert.equal(artworkFor(row, '2027-02-30'), null);
  assert.equal(artworkFor(library, launch), null);
  assert.equal(artworkFor(library, next)?.file, 'pera/dance.webp');
  for (const wrong of [
    subject('unknown', row.question), subject('__proto__', row.question), subject('pera-home', row.question),
    { ...row, card: { ...row.card, logoText: 'Pera Home' } },
    { ...row, topicId: 'topic_rekkrd_fresh_1000aabbccdd0123' },
    subject('pera', 'Which seedling needs more light?'),
    subject('247-morning-brief', 'What should travel with a local update this evening?'),
  ]) assert.equal(artworkFor(wrong, next), null);
});

test('Phase 5 pins the judged artwork on both channels and never borrows another gallery', () => {
  for (const channel of ['facebook', 'instagram']) {
    const row = subject('rejoice', 'Which morning detail?', 'At dawn', channel);
    assert.equal(artworkFor(row, next)?.file, 'rejoice/dawn.webp');
    row.card.creativeDirectionId = 'agency:table';
    assert.equal(artworkFor(row, next)?.file, 'rejoice/table.webp');
    assert.equal(artworkFor(row, launch), null);
    for (const art of ['type', 'kitchen', '../pera/kitchen', 'unknown']) {
      row.card.creativeDirectionId = 'agency:' + art;
      assert.equal(artworkFor(row, next), null);
    }
  }
});

test('Only a catalogued subject can select a local file, even with an injected URL', () => {
  const row = subject('rekkrd', 'Which track would you replay?');
  const external = 'https://invalid.example/pera/dance.webp';
  const forged = { ...row, question: row.question + ' ' + external, source: { url: external },
    card: { ...row.card, backgroundImage: external } };
  assert.deepEqual(artworkFor(forged, launch), artworkFor(row, launch));
  assert.equal(artworkFor(forged, launch)?.file, 'rekkrd/needle.webp');
});

test('Every shipped image has the expected credit, SHA-256, WebP structure and usable dimensions', () => {
  const subjects = {
    atlurbanfarms: { greenhouse: 'greenhouse', seedlings: 'seedlings', transplant: 'garden trowel' },
    rekkrd: { needle: 'needle', shelf: 'shelf', headphones: 'receiver' },
    rejoice: { dawn: 'dawn', prayer: 'prayer', table: 'gathering' },
    frontageiq: { estimate: 'estimate', terrain: 'parcel', boundary: 'property line' },
    '247-morning-brief': { meeting: 'meeting', commute: 'commute', weather: 'rain boots' },
    'sweetwater-technology': { measure: 'tape', intake: 'inbox', notes: 'notes', phone: 'voicemail' },
    pera: { dance: 'dance', marbles: 'marbles', photo: 'photo', kitchen: 'baking' },
  };
  const verified = [];
  for (const [brand, items] of Object.entries(subjects)) {
    for (const [id, headline] of Object.entries(items)) {
      const file = brand + '/' + id + '.webp';
      const art = artworkFor(subject(brand, 'Where to begin?', headline), next);
      assert.equal(art?.file, file);
      assert.equal(art.brand, brand);
      assert.ok(art.description.trim().length > 15);
      const photo = ['atlurbanfarms/greenhouse.webp', 'atlurbanfarms/seedlings.webp'].includes(file);
      assert.equal(art.kind, photo ? 'Brand photo' : 'AI illustration');
      assert.equal(art.credit, photo ? 'ATL Urban Farms gallery'
        : id === 'dawn' ? 'Rejoice opening artwork' : 'Trellis original illustration');
      const bytes = read(file);
      assert.ok(bytes.length <= 2_000_000);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), art.digest, file);
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
      assert.equal(bytes.readUInt32LE(4) + 8, bytes.length);
      assert.equal(bytes.toString('ascii', 8, 16), 'WEBPVP8 ');
      assert.equal(bytes.toString('hex', 23, 26), '9d012a');
      const width = bytes.readUInt16LE(26) & 0x3fff, height = bytes.readUInt16LE(28) & 0x3fff;
      assert.ok(width >= 480 && height >= 250 && width <= 4096 && height <= 4096, file);
      if (!photo && id !== 'dawn') assert.ok(width >= 1080 && height >= 900, file);
      verified.push(file);
    }
  }
  for (const [brand, assets] of Object.entries(catalogue)) {
    const edition = assets.filter(([, , , from]) => from === thirdEdition);
    assert.ok(edition.length >= 2, brand);
    for (const [id, description] of edition) {
      const file = brand + '/' + id + '.webp';
      const demo = demos.find(d => d.brand === brand && d.id === id);
      const row = subject(brand, 'What do you notice first?');
      row.card.creativeDirectionId = 'agency:' + id;
      if (demo) {
        assert.equal(artworkFor(row, thirdEdition), null, 'Missing feature evidence');
        row.source = sourcePack().find(r => r.brand === brand && r.source.title === demo.title).source;
        const wrong = { ...row.source, path: row.source.path + '0' };
        assert.equal(artworkFor({ ...row, source: wrong }, thirdEdition), null);
        assert.equal(artworkFor({ ...row, source: { ...row.source, title: 'Unrelated' } }, thirdEdition), null);
      }
      assert.equal(artworkFor(row, next), null);
      const art = artworkFor(row, thirdEdition);
      assert.equal(art?.file, file);
      assert.equal(art.description, description);
      assert.equal(art.kind, demo ? (brand === 'pera' ? 'AI concept' : 'App demo')
        : brand === 'atlurbanfarms' ? 'Brand photo' : 'AI illustration');
      assert.ok(art.credit.includes(demo ? (brand === 'pera' ? 'in development' : 'sample data')
        : brand === 'atlurbanfarms' ? 'About' : 'original'));
      const data = read(file);
      assert.ok(data.length <= 2_000_000);
      assert.equal(createHash('sha256').update(data).digest('hex'), art.digest, file);
      assert.equal(data.toString('ascii', 0, 4), 'RIFF');
      assert.equal(data.readUInt32LE(4) + 8, data.length);
      assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8 ');
      assert.equal(data.toString('hex', 23, 26), '9d012a');
      assert.equal(data.readUInt16LE(26), 1080);
      assert.equal(data.readUInt16LE(28), 912);
      verified.push(file);
    }
  }
  const screens = new Set();
  for (let n = 0; n < 104; n++) {
    const day = new Date(Date.parse('2027-01-11') + n * 604800000).toISOString().slice(0, 10);
    const art = artworkFor(walkthroughPreview(day).item, day);
    assert.equal(art.kind, 'App demo');
    assert.match(art.credit, /FrontageIQ · Site details/);
    assert.match(art.file, /^frontageiq\/land-[0-9]{6}\.webp$/);
    assert.ok(!screens.has(art.file));
    screens.add(art.file);
    const data = read(art.file);
    assert.equal(createHash('sha256').update(data).digest('hex'), art.digest);
    assert.ok(data.length <= 2_000_000);
    assert.equal(data.toString('ascii', 0, 4), 'RIFF');
    assert.equal(data.readUInt32LE(4) + 8, data.length);
    assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8 ');
    assert.equal(data.readUInt16LE(26), 1080);
    assert.equal(data.readUInt16LE(28), 912);
    verified.push(art.file);
  }
  assert.equal(screens.size, 104);
  // The earlier release's three calculator illustrations are immutable.
  // None can substitute for an individual parcel's Site details panel.
  for (const id of ['walk-costs', 'walk-lots', 'walk-purchase']) {
    const file = 'frontageiq/' + id + '.webp';
    assert.equal(createHash('sha256').update(read(file)).digest('hex'), imageDigests[file]);
    assert.ok(!screens.has(file));
    verified.push(file);
  }
  assert.deepEqual(verified.sort(), Object.keys(imageDigests).sort());
  assert.equal(new Set(Object.values(imageDigests)).size, verified.length);
});

const visual = () => artworkFor(subject('rekkrd', 'Where is the needle?'), launch);
const webp = bytes => new Response(bytes, { headers: { 'content-type': 'image/webp' } });

test('Loader rejects unrecognized paths, changed fingerprints and brand substitution before fetch', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch'); });
  const art = visual();
  for (const override of [
    { file: 'https://invalid.example/needle.webp' }, { file: '../rekkrd/needle.webp' },
    { file: 'rekkrd/needle.webp?source=other' }, { brand: 'pera' }, { brand: 'constructor' },
    { digest: '0'.repeat(64) }, { file: 'pera/dance.webp', digest: imageDigests['pera/dance.webp'] },
  ]) await assert.rejects(loadArtwork({ ...art, ...override }, new AbortController().signal), /Unrecognized artwork/);
  assert.equal(request.mock.callCount(), 0);
});

test('HTTP, network, type, size and byte failures never produce a decodable image', async t => {
  const art = visual();
  const changed = read(art.file);
  changed[changed.length - 3] ^= 1;
  const create = t.mock.method(URL, 'createObjectURL');
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const load = () => loadArtwork(art, new AbortController().signal);
  await assert.rejects(load(), /offline/);
  for (const [response, reason] of [
    [new Response(null, { status: 404 }), /unavailable/],
    [new Response(read(art.file), { headers: { 'content-type': 'image/png' } }), /unavailable/],
    [webp(new Uint8Array(2_000_001)), /size/],
    [webp(changed), /changed/],
    [webp(read('rekkrd/shelf.webp')), /changed/],
  ]) {
    request.mock.mockImplementationOnce(async () => response);
    await assert.rejects(load(), reason);
  }
  assert.equal(create.mock.callCount(), 0);
});

test('Only decoded, unaltered same-origin artwork resolves, and all blob URLs are released', async t => {
  const art = visual();
  const prior = globalThis.Image;
  t.after(() => { if (prior === undefined) delete globalThis.Image; else globalThis.Image = prior; });
  const revoke = t.mock.method(URL, 'revokeObjectURL');
  const request = t.mock.method(globalThis, 'fetch', async () => webp(read(art.file)));
  const start = Promise.withResolvers(), finish = Promise.withResolvers();
  let decode = () => { start.resolve(); return finish.promise; };
  globalThis.Image = class { async decode() { await decode(); } };
  const controller = new AbortController();
  const result = loadArtwork(art, controller.signal);
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(url, '/autopilot/rekkrd/needle.webp');
  assert.equal(options.signal, controller.signal);
  assert.equal(options.credentials, 'omit');
  assert.equal(options.mode, 'same-origin');
  assert.equal(options.redirect, 'error');
  await start.promise;
  assert.equal(revoke.mock.callCount(), 0);
  finish.resolve();
  const image = await result;
  assert.match(image.src, /^blob:/);
  assert.equal(revoke.mock.calls[0].arguments[0], image.src);
  decode = async () => { throw new Error('Bad WebP'); };
  await assert.rejects(loadArtwork(art, controller.signal), /Bad WebP/);
  decode = async () => controller.abort();
  await assert.rejects(loadArtwork(art, controller.signal), { name: 'AbortError' });
  await assert.rejects(loadArtwork(art, controller.signal), { name: 'AbortError' });
  assert.equal(revoke.mock.callCount(), 3);
});
