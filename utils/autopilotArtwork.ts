import { CARD_SIZE, CARD_TEXT_SCALE } from './cardRenderer';

type ArtworkCard = {
  logoText: string;
  eyebrow: string;
  statement: string;
  palette: { bg1: string; bg2: string; text: string; muted: string; accent: string };
};

const { width, height } = CARD_SIZE;
const photoHeight = 912;
const inset = 62;
const column = width - inset * 2;
const sans = '"Segoe UI", Arial, sans-serif';
const serif = 'Georgia, "Times New Roman", serif';

function luminance(color: string) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Invalid artwork color.');
  const [r, g, b] = [1, 3, 5].map(start => {
    const value = parseInt(color.slice(start, start + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b;
}

// Try every whole-word break at one reference size. A slightly smaller,
// balanced pair of lines reads better than leaving one short word alone.
function headline(ctx: CanvasRenderingContext2D, text: string, face: string) {
  const words = text.split(/\s+/);
  ctx.font = '700 100px ' + face;
  let lines: string[] = [];
  let size = 0;
  let best = -Infinity;
  function consider(parts: string[]) {
    const lengths = parts.map(part => ctx.measureText(part).width);
    const widest = Math.max(...lengths);
    const px = Math.floor(Math.min(148, 246 / parts.length, (column - 8) * 100 / widest));
    const weakBreak = parts.slice(0, -1).some(s => /\b(a|an|the|of|to|your|and|in|for)$/i.test(s));
    const score = px - 20 * (1 - Math.min(...lengths) / widest) - (weakBreak ? 10 : 0);
    if (px >= 46 && score > best) {
      best = score;
      lines = parts;
      size = px;
    }
  }
  consider([text]);
  for (let i = 1; i < words.length; i++) {
    const first = words.slice(0, i).join(' ');
    consider([first, words.slice(i).join(' ')]);
    for (let j = i + 1; j < words.length; j++) {
      consider([first, words.slice(i, j).join(' '), words.slice(j).join(' ')]);
    }
  }
  if (!lines.length) throw new Error('Headline will not fit the artwork.');
  ctx.font = '700 ' + size + 'px ' + face;
  const metrics = lines.map(line => ctx.measureText(line));
  const ascent = metrics[0].actualBoundingBoxAscent ?? size * .76;
  const descent = metrics[lines.length - 1].actualBoundingBoxDescent ?? size * .22;
  const step = size * 1.055;
  const top = photoHeight + (1220 - photoHeight - ascent - descent - step * (lines.length - 1)) / 2;
  lines.forEach((line, i) => {
    if (metrics[i].width > column) throw new Error('Headline exceeds the artwork width.');
    ctx.fillText(line, inset, Math.round(top + ascent + i * step));
  });
}

// The caller loads and verifies the exact approved image before drawing.
// A missing photo or failed draw must not produce a reviewable text-only card.
export function drawAutopilotArtwork(
  ctx: CanvasRenderingContext2D,
  card: ArtworkCard,
  image: HTMLImageElement,
): void {
  if (!image?.complete || ![image.naturalWidth, image.naturalHeight].every(n => Number.isInteger(n) && n > 0)) {
    throw new Error('Artwork image is unavailable.');
  }
  const { logoText, eyebrow, statement, palette } = card;
  if (![logoText, eyebrow, statement].every(text => text.trim() && text.length <= 120)) {
    throw new Error('Invalid artwork text.');
  }
  const paper = luminance(palette.bg1);
  const contrast = (color: string) => {
    const ink = luminance(color);
    return (Math.max(paper, ink) + .05) / (Math.min(paper, ink) + .05);
  };
  const ink = contrast(palette.text) >= 4.5 ? palette.text : paper >= .18 ? '#000000' : '#ffffff';
  const face = ['Rekkrd', 'Frontage IQ', 'Sweetwater Technology'].includes(logoText) ? sans : serif;
  ctx.save();
  try {
    ctx.fillStyle = palette.bg1;
    ctx.fillRect(0, 0, width, height);
    const { naturalWidth: w, naturalHeight: h } = image;
    const scale = Math.max(width / w, photoHeight / h);
    const sw = width / scale, sh = photoHeight / scale;
    ctx.drawImage(image, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, width, photoHeight);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = ink;
    headline(ctx, statement.trim(), face);

    ctx.fillStyle = palette.bg2;
    ctx.fillRect(inset, 1220, column, 3);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(inset, 1218, 98, 7);

    const label = eyebrow.toUpperCase();
    const labelSize = Math.ceil(width * CARD_TEXT_SCALE.eyebrow);
    ctx.font = '600 ' + labelSize + 'px ' + sans;
    const available = column - ctx.measureText(label).width - 38;
    let brandSize = 48;
    ctx.font = '700 ' + brandSize + 'px ' + face;
    while (ctx.measureText(logoText).width > available) {
      if (--brandSize < width * CARD_TEXT_SCALE.logo) throw new Error('Artwork labels will not fit.');
      ctx.font = '700 ' + brandSize + 'px ' + face;
    }
    ctx.fillStyle = ink;
    ctx.fillText(logoText, inset, 1301);
    ctx.font = '600 ' + labelSize + 'px ' + sans;
    ctx.textAlign = 'right';
    ctx.fillStyle = contrast(palette.muted) >= 4.5 ? palette.muted : ink;
    ctx.fillText(label, width - inset, 1298);
  } finally {
    ctx.restore();
  }
}
