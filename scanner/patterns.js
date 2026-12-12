'use strict';
/*
  Pattern engine. Pure functions, no network, no secrets.

  Candle = { time (seconds), open, high, low, close }

  How a pattern is found (the "impulse first" rule):
    1. Find swing pivots with a zig-zag whose size is based on ATR.
    2. A POLE is a sharp, fast leg between two pivots (>= POLE_MIN_ATR * ATR, in <= 45 bars).
    3. After the pole, price must CONSOLIDATE (7 to 70 bars) without taking out the pole's end.
    4. Two trend lines are fitted to the swing highs and swing lows of that consolidation.
    5. The slopes of the two lines decide the name (flag, pennant, wedge, triangle, rectangle).
    6. A score from 0 to 1 says how clean the pattern is (touches, fit, pole strength, depth).
  Only CONTINUATION patterns are reported: they must follow the direction of the pole.
*/

const POLE_MIN_ATR = 4;
const MAX_POLE_BARS = 45;

function atr(c, n = 14, end = c.length - 1) {
  let s = 0, k = 0;
  for (let i = Math.max(1, end - n + 1); i <= end; i++) {
    s += Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
    k++;
  }
  return k ? s / k : 0;
}

/* swing pivots. thr = minimum reversal size in price. The last pivot is the live extreme (open:true). */
function zigzag(c, thr) {
  const n = c.length, piv = [];
  if (n < 3 || !(thr > 0)) return piv;
  let hiI = 0, loI = 0, dir = 0, extI = 0, extP = 0, start = n;
  for (let i = 1; i < n; i++) {
    if (c[i].high > c[hiI].high) hiI = i;
    if (c[i].low < c[loI].low) loI = i;
    if (c[hiI].high - c[loI].low >= thr) {
      if (hiI > loI) { piv.push({ i: loI, price: c[loI].low, type: 'L' }); dir = 1; extI = hiI; extP = c[hiI].high; }
      else { piv.push({ i: hiI, price: c[hiI].high, type: 'H' }); dir = -1; extI = loI; extP = c[loI].low; }
      start = i + 1;
      break;
    }
  }
  if (!dir) return piv;
  for (let i = start; i < n; i++) {
    if (dir === 1) {
      if (c[i].high > extP) { extP = c[i].high; extI = i; }
      else if (extP - c[i].low >= thr) { piv.push({ i: extI, price: extP, type: 'H' }); dir = -1; extP = c[i].low; extI = i; }
    } else {
      if (c[i].low < extP) { extP = c[i].low; extI = i; }
      else if (c[i].high - extP >= thr) { piv.push({ i: extI, price: extP, type: 'L' }); dir = 1; extP = c[i].high; extI = i; }
    }
  }
  piv.push({ i: extI, price: extP, type: dir === 1 ? 'H' : 'L', open: true });
  return piv;
}

/* small swing highs / lows (fractals) inside [from, to] */
function fractals(c, from, to, k = 2) {
  const H = [], L = [];
  for (let i = Math.max(from, k); i <= Math.min(to, c.length - 1 - k); i++) {
    let hi = true, lo = true;
    for (let j = 1; j <= k; j++) {
      if (!(c[i].high > c[i - j].high && c[i].high >= c[i + j].high)) hi = false;
      if (!(c[i].low < c[i - j].low && c[i].low <= c[i + j].low)) lo = false;
    }
    if (hi) H.push(i);
    if (lo) L.push(i);
  }
  return { H, L };
}

function leastSquares(pts) {
  const n = pts.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  pts.forEach(p => { sx += p.i; sy += p.p; sxx += p.i * p.i; sxy += p.i * p.p; });
  const d = n * sxx - sx * sx;
  const m = d ? (n * sxy - sx * sy) / d : 0;
  return { m, b: (sy - m * sx) / n };
}

/* best line through swing points; candles may not poke far past it (side +1 = resistance, -1 = support) */
function bestLine(pts, c, from, to, side, tol) {
  let best = null;
  for (let x = 0; x < pts.length; x++) {
    for (let y = x + 1; y < pts.length; y++) {
      const p1 = pts[x], p2 = pts[y];
      if (p2.i - p1.i < 3) continue;
      const m = (p2.p - p1.p) / (p2.i - p1.i), b = p1.p - m * p1.i;
      const on = pts.filter(q => Math.abs(q.p - (m * q.i + b)) <= tol);
      let viol = 0;
      for (let i = from; i <= to; i++) {
        const v = side > 0 ? c[i].high - (m * i + b) : (m * i + b) - c[i].low;
        if (v > tol * 1.4) viol++;
      }
      const sc = on.length * 2 - viol * 0.6;
      if (!best || sc > best.sc) best = { m, b, on, viol, sc };
    }
  }
  if (!best || best.on.length < 2) return null;
  const f = leastSquares(best.on);
  let resid = 0;
  best.on.forEach(q => { resid += Math.abs(q.p - (f.m * q.i + f.b)); });
  let viol = 0;
  for (let i = from; i <= to; i++) {
    const v = side > 0 ? c[i].high - (f.m * i + f.b) : (f.m * i + f.b) - c[i].low;
    if (v > tol * 1.4) viol++;
  }
  return { m: f.m, b: f.b, touches: best.on.length, resid: resid / best.on.length, viol };
}

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

/* turn a consolidation (lines + slopes) into a pattern name, or null */
function classify(dir, du, dl, r, W, gs, L, Hm) {
  const f = 0.2 * Hm;
  const uF = Math.abs(du) <= f, uD = du < -f, uU = du > f;
  const lF = Math.abs(dl) <= f, lD = dl < -f, lU = dl > f;
  const conv = r < 0.72, par = r >= 0.72 && r <= 1.35;
  if (dir > 0) {
    if (uD && lD && par) return { name: 'Bull Flag', limit: 0.62 };
    if (uD && lD && conv) return { name: 'Falling Wedge', limit: 0.8 };
    if (uD && lU && conv) return (W <= 22 && gs <= 0.6 * L) ? { name: 'Bullish Pennant', limit: 0.62 } : (W >= 10 ? { name: 'Symmetrical Triangle', limit: 0.7 } : null);
    if (uF && lU && conv) return { name: 'Ascending Triangle', limit: 0.7 };
    if (uF && lF && par) return { name: 'Bullish Rectangle', limit: 0.7 };
  } else {
    if (uU && lU && par) return { name: 'Bear Flag', limit: 0.62 };
    if (uU && lU && conv) return { name: 'Rising Wedge', limit: 0.8 };
    if (uD && lU && conv) return (W <= 22 && gs <= 0.6 * L) ? { name: 'Bearish Pennant', limit: 0.62 } : (W >= 10 ? { name: 'Symmetrical Triangle', limit: 0.7 } : null);
    if (uD && lF && conv) return { name: 'Descending Triangle', limit: 0.7 };
    if (uF && lF && par) return { name: 'Bearish Rectangle', limit: 0.7 };
  }
  return null;
}

/*
  Look for continuation patterns that are forming at the END of the candle list.
  Pass CLOSED candles only. Returns candidates, best first.
*/
function detect(c, opt = {}) {
  const n = c.length, out = [];
  if (n < 80) return out;
  const a = atr(c, 14);
  if (!(a > 0)) return out;
  const tol = 0.35 * a;
  // poles are searched at several swing sizes, so a small flag can sit after a big impulse (and the reverse)
  const legs = new Map();
  for (const mult of [1.5, 3, 5, 8]) {
    const pz = zigzag(c, mult * a);
    for (let k = pz.length - 1; k >= 1 && pz[k].i >= n - 1 - 70; k--) {      // every leg that ends inside the allowed window
      const key = pz[k - 1].i + '-' + pz[k].i;
      if (!legs.has(key)) legs.set(key, [pz[k - 1], pz[k]]);
    }
  }

  for (const [s, e] of legs.values()) {
    const dir = e.price > s.price ? 1 : -1;
    const L = Math.abs(e.price - s.price), B = e.i - s.i, W = n - 1 - e.i;
    if (L < POLE_MIN_ATR * a || B > MAX_POLE_BARS || B < 2 || L / B < 0.22 * a) continue;
    if (W < 7 || W > 70) continue;

    // the pole must be an IMPULSE: a clean push (net move is a big share of the bars' ranges, most bars close its way)
    let pr = 0, withDir = 0;
    for (let i = s.i + 1; i <= e.i; i++) { pr += c[i].high - c[i].low; if ((c[i].close - c[i].open) * dir > 0) withDir++; }
    const eff = pr > 0 ? L / pr : 0, dirFrac = withDir / B;
    if (eff < 0.42 || dirFrac < 0.6) continue;

    // the pole's end must still be the extreme of the consolidation
    let mx = -Infinity, mn = Infinity;
    for (let i = e.i + 1; i < n; i++) { mx = Math.max(mx, c[i].high); mn = Math.min(mn, c[i].low); }
    if (dir > 0 ? mx > e.price + 0.5 * a : mn < e.price - 0.5 * a) continue;
    const depth = dir > 0 ? (e.price - mn) / L : (mx - e.price) / L;

    const fr = fractals(c, e.i, n - 1, 2);
    const ups = fr.H.map(i => ({ i, p: c[i].high })), dns = fr.L.map(i => ({ i, p: c[i].low }));
    if (dir > 0 && (!ups.length || ups[0].i !== e.i)) ups.unshift({ i: e.i, p: e.price });
    if (dir < 0 && (!dns.length || dns[0].i !== e.i)) dns.unshift({ i: e.i, p: e.price });
    if (ups.length < 2 || dns.length < 2) continue;

    const U = bestLine(ups, c, e.i, n - 1, +1, tol), D = bestLine(dns, c, e.i, n - 1, -1, tol);
    if (!U || !D) continue;
    const at = (ln, i) => ln.m * i + ln.b;
    const gs = at(U, e.i) - at(D, e.i), ge = at(U, n - 1) - at(D, n - 1);
    if (!(gs > 0) || !(ge > 0.08 * gs)) continue;
    const Hm = (gs + ge) / 2;
    if (Hm < 0.8 * a || Hm > 0.75 * L) continue;
    const r = ge / gs;
    if (r > 1.35) continue;                                   // widening = not a continuation pattern

    const kind = classify(dir, U.m * W, D.m * W, r, W, gs, L, Hm);
    if (!kind || depth > kind.limit) continue;
    const maxViol = Math.max(1, Math.round(0.12 * W));
    if (U.viol > maxViol || D.viol > maxViol) continue;

    const close = c[n - 1].close, ue = at(U, n - 1), de = at(D, n - 1);
    let state = 'forming';
    if (close > ue + 0.1 * a) state = 'breakout-up';
    else if (close < de - 0.1 * a) state = 'breakout-down';
    if (state !== 'forming' && !opt.keepBroken) continue;

    const touches = U.touches + D.touches;
    const score = clamp(
      0.25 * (0.5 * clamp(L / (6 * a)) + 0.5 * clamp(eff / 0.7)) +
      0.30 * clamp(touches / 8) +
      0.25 * (1 - clamp(((U.resid + D.resid) / 2) / tol)) +
      0.10 * (1 - clamp(depth / kind.limit)) +
      0.10 * (W >= 8 && W <= 40 ? 1 : 0.5) -
      0.10 * clamp((U.viol + D.viol) / (2 * maxViol)));

    const bias = dir > 0 ? 'bullish' : 'bearish';
    const entry = dir > 0 ? ue : de;
    const stop = dir > 0 ? de - 0.2 * a : ue + 0.2 * a;
    const move = /Flag|Pennant|Wedge/.test(kind.name) ? L : gs;
    const target = dir > 0 ? entry + move : entry - move;

    out.push({
      pattern: kind.name, bias, dir, state, score: +score.toFixed(3), atr: a,
      pole: { startTime: c[s.i].time, startPrice: s.price, endTime: c[e.i].time, endPrice: e.price, size: L },
      startTime: c[e.i].time, endTime: c[n - 1].time,
      upper: { t1: c[e.i].time, p1: at(U, e.i), t2: c[n - 1].time, p2: ue },
      lower: { t1: c[e.i].time, p1: at(D, e.i), t2: c[n - 1].time, p2: de },
      levels: { entry, stop, target },
      stats: { bars: W, touches, depth: +depth.toFixed(2), height: Hm, poleEff: +eff.toFixed(2) }
    });
  }
  // the same setup can be reached from more than one pole size: keep the best of each
  const best = new Map();
  out.forEach(o => { const key = o.pattern + '|' + o.startTime; if (!best.has(key) || o.score > best.get(key).score) best.set(key, o); });
  return [...best.values()].sort((x, y) => y.score - x.score);
}

/* ---------- market structure (swing structure, NOT the same thing as trend) ---------- */
function structureOf(piv) {
  const H = piv.filter(p => p.type === 'H'), L = piv.filter(p => p.type === 'L');
  if (H.length < 2 || L.length < 2) return 'ranging';
  const hh = H[H.length - 1].price > H[H.length - 2].price, hl = L[L.length - 1].price > L[L.length - 2].price;
  if (hh && hl) return 'bullish';
  if (!hh && !hl) return 'bearish';
  return 'ranging';
}

/* structure + the last change of character (CHoCH) on a (higher) timeframe */
function structure(c) {
  const a = atr(c, 14);
  if (!(a > 0) || c.length < 60) return { state: 'ranging', choch: null };
  const piv = zigzag(c, 1.8 * a);
  const state = structureOf(piv);
  let prev = null, choch = null;
  for (let m = 4; m <= piv.length; m++) {
    const pre = piv.slice(0, m), s = structureOf(pre);
    if (s === 'ranging') continue;
    if (prev && s !== prev) {
      const arr = pre.filter(p => p.type === (s === 'bearish' ? 'L' : 'H'));
      const broken = arr.length >= 2 ? arr[arr.length - 2] : null;
      choch = { dir: s, level: broken ? broken.price : null, time: c[pre[pre.length - 1].i].time };
    }
    prev = s;
  }
  return { state, choch };
}

/* direction of price during the consolidation, i.e. what price is doing right now */
function currentTrend(c, cand) {
  const n = c.length, from = c.findIndex(x => x.time >= cand.startTime);
  if (from < 0 || n - from < 4) return 'sideways';
  const pts = []; for (let i = from; i < n; i++) pts.push({ i, p: c[i].close });
  const drift = leastSquares(pts).m * (n - 1 - from) / cand.atr;
  return drift > 0.6 ? 'bullish' : drift < -0.6 ? 'bearish' : 'sideways';
}

/* where is the pattern's boundary at a given time? (used to watch for breakouts later) */
function lineAt(ln, t) { return ln.p1 + (ln.p2 - ln.p1) * (t - ln.t1) / ((ln.t2 - ln.t1) || 1); }

module.exports = { atr, zigzag, fractals, detect, structure, currentTrend, lineAt };
