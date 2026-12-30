import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import { sourcePack } from '../scripts/autopilot/seed.ts';
import { backupOptions } from '../supabase/functions/autopilot-discovery/backup.ts';

let server, draw;
before(async () => {
  server = await createServer({
    configFile: false, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true },
  });
  draw = (await server.ssrLoadModule('/utils/autopilotArtwork.ts')).drawAutopilotArtwork;
});
after(() => server?.close());

const pack = sourcePack();
const photo = { complete: true, naturalWidth: 1600, naturalHeight: 1000 };
const sample = pack.find(row => row.brand === 'sweetwater-technology').card;

function canvas() {
  return {
    text: [], images: [], fills: [], depth: 0,
    save() { this.depth++; },
    restore() { this.depth--; },
    drawImage(...args) { this.images.push(args); },
    fillRect(...args) { this.fills.push([this.fillStyle, ...args]); },
    measureText(text) {
      const px = Number(/(\d+)px/.exec(this.font)[1]);
      const width = [...text].reduce((w, c) =>
        w + px * (/[il .,'?]/.test(c) ? .29 : /[MW]/.test(c) ? .93 : /[A-Z]/.test(c) ? .69 : .55), 0);
      return { width, px, actualBoundingBoxAscent: px * .78, actualBoundingBoxDescent: px * .22 };
    },
    fillText(value, x, y) {
      const { width, px } = this.measureText(value);
      const left = this.textAlign === 'right' ? x - width : x;
      this.text.push({ value, left, right: left + width, top: y - px * .78, bottom: y + px * .22,
        color: this.fillStyle, px });
    },
  };
}

test('portrait, square and landscape images cover the photo area without distortion', () => {
  for (const [w, h] of [[1080, 1350], [1024, 1024], [1600, 900]]) {
    const ctx = canvas();
    const image = { ...photo, naturalWidth: w, naturalHeight: h };
    draw(ctx, sample, image);
    assert.equal(ctx.depth, 0);
    assert.deepEqual(ctx.fills[0], [sample.palette.bg1, 0, 0, 1080, 1350]);
    assert.equal(ctx.images.length, 1);
    const [source, x, y, sw, sh, dx, dy, dw, dh] = ctx.images[0];
    assert.equal(source, image);
    assert.deepEqual([dx, dy, dw], [0, 0, 1080]);
    assert.ok(dh / 1350 >= .65 && dh / 1350 <= .68);
    assert.ok(Math.abs(sw / sh - dw / dh) < 1e-6);
    assert.ok(Math.abs(x * 2 + sw - w) < 1e-6 && Math.abs(y * 2 + sh - h) < 1e-6);
    assert.ok(Math.abs(x) < 1e-6 || Math.abs(y) < 1e-6);
  }
});

function verifyLayout(card) {
  const ctx = canvas();
  draw(ctx, card, photo);
  const title = ctx.text.slice(0, -2);
  const [brand, label] = ctx.text.slice(-2);
  assert.equal(title.map(t => t.value).join(' '), card.statement);
  assert.ok(title.length >= 1 && title.length <= 3);
  assert.equal(brand.value, card.logoText);
  assert.equal(label.value, card.eyebrow.toUpperCase());
  assert.ok(brand.right + 30 <= label.left, card.logoText);
  for (const t of ctx.text) {
    assert.ok(t.left >= 40 && t.right <= 1040 && t.top > ctx.images[0][8] && t.bottom < 1330, t.value);
    assert.ok(t.px >= 32);
  }
  for (const [i, line] of title.entries()) {
    assert.ok(line.bottom < 1218 && line.px >= 56);
    if (i) assert.ok(line.top > title[i - 1].bottom);
  }
  return ctx;
}

test('the full library and the editorial alternatives fit each brand without clipping', () => {
  for (const row of pack) {
    verifyLayout(row.card);
    if (row.position === 1) {
      for (const draft of backupOptions(row.brand, '2026-12-31')) {
        verifyLayout({ ...row.card, statement: draft.headline });
      }
    }
  }
});

test('a long brand and 56-character headline fit even when palette text is unreadable', () => {
  const statement = 'Which simple detail could get lost between two meetings?';
  assert.equal(statement.length, 56);
  for (const bg1 of ['#ffffff', '#000000']) {
    const palette = { ...sample.palette, bg1, text: bg1, muted: bg1 };
    const ctx = verifyLayout({ ...sample, statement, eyebrow: 'Website walkthrough', palette });
    assert.ok(ctx.text.every(t => t.color === (bg1 === '#ffffff' ? '#000000' : '#ffffff')));
  }
});

test('a broken image or canvas error cannot silently become a reviewable fallback', () => {
  for (const image of [null, { ...photo, complete: false }, { ...photo, naturalWidth: 0 },
    { ...photo, naturalHeight: NaN }, { complete: true, width: 400, height: 500 }]) {
    const ctx = canvas();
    assert.throws(() => draw(ctx, sample, image), /image is unavailable/);
    assert.equal(ctx.text.length + ctx.images.length + ctx.fills.length, 0);
  }
  const ctx = canvas();
  ctx.drawImage = () => { throw new Error('failed decode'); };
  assert.throws(() => draw(ctx, sample, photo), /failed decode/);
  assert.equal(ctx.depth, 0);
  assert.equal(ctx.text.length, 0);
});
