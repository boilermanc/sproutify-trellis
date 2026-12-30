import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRAND_SITES } from '../supabase/functions/autopilot-discovery/domains.ts';
import { voiceFor } from '../supabase/functions/autopilot-discovery/voice.ts';

const brands = Object.keys(BRAND_SITES);
const paired = new Set(['atlurbanfarms', 'rekkrd', 'rejoice']);

test('Each discovery brand has a compact guide for its actual channels and graphic', () => {
  for (const brand of brands) {
    const guide = voiceFor(brand);
    assert.ok(Buffer.byteLength(guide, 'utf8') <= 800, brand + ' exceeds the prompt allowance');
    assert.match(guide, /Facebook/);
    assert.match(guide, /headline/i);
    assert.equal(guide.includes('Instagram'), paired.has(brand), brand);
    assert.doesNotMatch(guide, /https?:|[\r\n]|\b(?:master your|unlock your|tag a friend)\b/i);
  }
});

test('Voice selection keeps the seven editorial viewpoints separate', () => {
  const anchors = {
    atlurbanfarms: /seedling|gardener/i,
    rekkrd: /pressing|record bins/i,
    rejoice: /scripture|prayer/i,
    frontageiq: /parcel|land buyer/i,
    '247-morning-brief': /Roswell|Alpharetta/,
    'sweetwater-technology': /small business|handoff/i,
    pera: /storyteller|family voice/i,
  };
  for (const brand of brands) {
    const matches = Object.keys(anchors).filter(key => anchors[key].test(voiceFor(brand)));
    assert.deepEqual(matches, [brand], brand);
  }
});

test('Unrecognized slugs cannot inherit another voice, including the distinct Pera Home brand', () => {
  for (const slug of ['pera-home', 'pera_home', 'Pera', '', 'constructor', '__proto__', 'toString']) {
    assert.throws(() => voiceFor(slug), /Unknown editorial brand/);
  }
});
