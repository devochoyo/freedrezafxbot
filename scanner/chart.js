'use strict';
/* Draws the chart with the pattern marked on it and returns a PNG (no browser needed). */
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { lineAt } = require('./patterns');

const FONT_DIR = path.dirname(require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'));
const FONTS = ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf'].map(f => path.join(FONT_DIR, f));

const W = 1000, H = 720, ML = 14, MR = 92, MT = 86, MB = 40;
const UP = '#26a69a', DN = '#f6465d', BLUE = '#2962ff', GOLD = '#f0b90b';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function fmtTime(t) {
  const d = new Date(t * 1000), p = n => String(n).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/*
  opt = { candles, cand, symbol, tf, gran (seconds), digits,
          breakout: { time, price, dir } | null, label: 'BEAR FLAG' }
*/
function renderSvg(opt) {
  const { candles: c, cand, symbol, tf, gran, digits = 5 } = opt;
  const n = c.length, last = c[n - 1];
  const idxOf = t => { let lo = 0, hi = n - 1, r = 0; while (lo <= hi) { const m = (lo + hi) >> 1; if (c[m].time <= t) { r = m; lo = m + 1; } else hi = m - 1; } return r; };
  const from = Math.max(0, idxOf(cand.pole.startTime) - 14);
  const extra = 16, slots = (n - from) + extra;
  const pw = W - ML - MR, ph = H - MT - MB, step = pw / slots;
  const fx = i => ML + (i - from + 0.5) * step;
  const fidx = t => t <= last.time ? idxOf(t) : (n - 1) + (t - last.time) / gran;
  const X = t => fx(fidx(t));

  const lv = cand.levels;
  let lo = Infinity, hi = -Infinity;
  for (let i = from; i < n; i++) { lo = Math.min(lo, c[i].low); hi = Math.max(hi, c[i].high); }
  if (!opt.breakout) { lo = Math.min(lo, lv.stop, lv.target); hi = Math.max(hi, lv.stop, lv.target); }
  const pad = (hi - lo) * 0.07; lo -= pad; hi += pad;
  const Y = p => MT + (hi - p) / (hi - lo) * ph;
  const f = p => p.toFixed(digits);

  const o = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans">`);
  o.push(`<rect width="${W}" height="${H}" fill="#131722"/>`);

  // grid + price axis
  for (let k = 0; k <= 7; k++) {
    const p = lo + (hi - lo) * k / 7, y = Y(p);
    o.push(`<line x1="${ML}" x2="${W - MR}" y1="${y}" y2="${y}" stroke="#1e2330" stroke-width="1"/>`);
    o.push(`<text x="${W - MR + 8}" y="${y + 4}" fill="#8f94a3" font-size="13">${f(p)}</text>`);
  }
  // time axis
  for (let k = 0; k < 5; k++) {
    const i = from + Math.round((n - 1 - from) * k / 4), x = fx(i);
    o.push(`<line x1="${x}" x2="${x}" y1="${MT}" y2="${H - MB}" stroke="#1a1f2b" stroke-width="1"/>`);
    o.push(`<text x="${x}" y="${H - 14}" fill="#8f94a3" font-size="12" text-anchor="${x < 70 ? 'start' : 'middle'}">${fmtTime(c[i].time)}</text>`);
  }

  // pattern fill (between the two lines)
  const tEnd = cand.endTime + gran * 6;
  const poly = [[cand.startTime, lineAt(cand.upper, cand.startTime)], [tEnd, lineAt(cand.upper, tEnd)], [tEnd, lineAt(cand.lower, tEnd)], [cand.startTime, lineAt(cand.lower, cand.startTime)]];
  o.push(`<polygon points="${poly.map(([t, p]) => X(t).toFixed(1) + ',' + Y(p).toFixed(1)).join(' ')}" fill="${BLUE}" fill-opacity="0.10"/>`);

  // candles
  const bw = Math.max(1.2, step * 0.62);
  for (let i = from; i < n; i++) {
    const k = c[i], x = fx(i), up = k.close >= k.open, col = up ? UP : DN;
    const yo = Y(k.open), yc = Y(k.close);
    o.push(`<line x1="${x}" x2="${x}" y1="${Y(k.high)}" y2="${Y(k.low)}" stroke="${col}" stroke-width="1.2"/>`);
    o.push(`<rect x="${x - bw / 2}" y="${Math.min(yo, yc)}" width="${bw}" height="${Math.max(1, Math.abs(yc - yo))}" fill="${col}"/>`);
  }

  // pole
  const px1 = X(cand.pole.startTime), py1 = Y(cand.pole.startPrice), px2 = X(cand.pole.endTime), py2 = Y(cand.pole.endPrice);
  o.push(`<line x1="${px1}" y1="${py1}" x2="${px2}" y2="${py2}" stroke="${GOLD}" stroke-width="2" stroke-dasharray="7 5"/>`);
  o.push(`<text x="${(px1 + px2) / 2 - 10}" y="${(py1 + py2) / 2 + (cand.dir > 0 ? 18 : -10)}" fill="${GOLD}" font-size="12" font-weight="bold" text-anchor="end">IMPULSE</text>`);

  // pattern lines
  for (const ln of [cand.upper, cand.lower]) {
    o.push(`<line x1="${X(cand.startTime)}" y1="${Y(lineAt(ln, cand.startTime))}" x2="${X(tEnd)}" y2="${Y(lineAt(ln, tEnd))}" stroke="${BLUE}" stroke-width="2.6" stroke-linecap="round"/>`);
  }

  // entry / stop / target zones (as in the pattern reference sheet)
  const zx = fx(n - 1) + step * 2, zw = step * (extra - 5);
  if (!opt.breakout) {
    const yE = Y(lv.entry), yS = Y(lv.stop), yT = Y(lv.target);
    o.push(`<rect x="${zx}" y="${Math.min(yE, yT)}" width="${zw}" height="${Math.abs(yT - yE)}" fill="#089981" fill-opacity="0.18"/>`);
    o.push(`<rect x="${zx}" y="${Math.min(yE, yS)}" width="${zw}" height="${Math.abs(yS - yE)}" fill="#f23645" fill-opacity="0.18"/>`);
    o.push(`<line x1="${zx}" x2="${zx + zw}" y1="${yE}" y2="${yE}" stroke="#d1d4dc" stroke-width="1.6"/>`);
    o.push(`<line x1="${zx}" x2="${zx + zw}" y1="${yT}" y2="${yT}" stroke="#089981" stroke-width="1.6"/>`);
    o.push(`<line x1="${zx}" x2="${zx + zw}" y1="${yS}" y2="${yS}" stroke="#f23645" stroke-width="1.6"/>`);
    const tag = (y, txt, col) => o.push(`<text x="${zx + 4}" y="${y + (y < yE ? -5 : 13)}" fill="${col}" font-size="11" font-weight="bold">${txt}</text>`);
    tag(yE, 'ENTRY', '#d1d4dc'); tag(yT, 'TARGET', '#2ebd85'); tag(yS, 'STOP', '#f6465d');
  }

  // breakout marker
  if (opt.breakout) {
    const b = opt.breakout, bx = X(b.time), by = Y(b.price), up = b.dir > 0, col = up ? UP : DN;
    const tip = up ? `${bx},${by - 22} ${bx - 9},${by - 6} ${bx + 9},${by - 6}` : `${bx},${by + 22} ${bx - 9},${by + 6} ${bx + 9},${by + 6}`;
    const ry = up ? by - 52 : by + 28, rx = Math.min(Math.max(bx - 52, ML + 2), W - MR - 108);
    o.push(`<polygon points="${tip}" fill="${col}"/>`);
    o.push(`<rect x="${rx}" y="${ry}" width="104" height="24" rx="5" fill="${col}"/>`);
    o.push(`<text x="${rx + 52}" y="${ry + 17}" fill="#fff" font-size="13" font-weight="bold" text-anchor="middle">BREAKOUT ${up ? '↑' : '↓'}</text>`);
  }

  // label on the pattern
  const label = (opt.label || cand.pattern).toUpperCase();
  const lw = label.length * 10.2 + 26, lx = Math.min(Math.max(X(cand.startTime), ML + 4), W - MR - lw - 4);
  const topY = Math.min(Y(lineAt(cand.upper, cand.startTime)), Y(lineAt(cand.upper, cand.endTime)));
  const ly = Math.max(MT + 6, topY - 40);
  o.push(`<rect x="${lx}" y="${ly}" width="${lw}" height="28" rx="6" fill="${BLUE}"/>`);
  o.push(`<text x="${lx + lw / 2}" y="${ly + 19}" fill="#fff" font-size="15" font-weight="bold" text-anchor="middle">${esc(label)}</text>`);

  // last price tag
  const yl = Y(last.close);
  o.push(`<line x1="${ML}" x2="${W - MR}" y1="${yl}" y2="${yl}" stroke="${last.close >= last.open ? UP : DN}" stroke-width="1" stroke-dasharray="3 4"/>`);
  o.push(`<rect x="${W - MR + 2}" y="${yl - 11}" width="${MR - 4}" height="22" rx="3" fill="${last.close >= last.open ? UP : DN}"/>`);
  o.push(`<text x="${W - MR + 8}" y="${yl + 5}" fill="#fff" font-size="13" font-weight="bold">${f(last.close)}</text>`);

  // header + watermark
  o.push(`<text x="${ML + 4}" y="34" fill="#d1d4dc" font-size="24" font-weight="bold">${esc(symbol)}  ·  ${esc(tf)}</text>`);
  const sub = opt.breakout ? 'Breakout ' + (opt.breakout.dir > 0 ? 'above' : 'below') + ' the pattern' : 'Pattern forming';
  o.push(`<text x="${ML + 4}" y="60" fill="#8f94a3" font-size="14">${esc(cand.pattern)}  ·  ${sub}  ·  Deriv</text>`);
  o.push(`<text x="${ML + 4}" y="${H - 48}" fill="#089981" font-size="20" font-weight="bold" fill-opacity="0.9">Dreza Fx</text>`);
  o.push('</svg>');
  return o.join('\n');
}

function renderPng(opt) {
  const svg = renderSvg(opt);
  const r = new Resvg(svg, { fitTo: { mode: 'width', value: W }, font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'DejaVu Sans' } });
  return r.render().asPng();
}

module.exports = { renderSvg, renderPng };
