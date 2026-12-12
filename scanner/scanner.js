'use strict';
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const cfg = require('./config');
const { Deriv } = require('./deriv');
const { detect, structure, currentTrend, lineAt } = require('./patterns');
const { renderPng } = require('./chart');
const { caption, breakoutCaption } = require('./notify');
const { sendPhoto } = require('./telegram');
const { makeStore } = require('./store');
const { Sync } = require('./sync');

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GR = cfg.TF_SECONDS;

const deriv = new Deriv({ appId: cfg.DERIV_APP_ID, url: cfg.DERIV_WS });
const store = makeStore(cfg, log);
const sync = new Sync(store, cfg, log);
log(sync.on ? 'chart sync: ON (patterns are also drawn on your chart app)' : 'chart sync: off (' + sync.why + ')');
const tg = { token: cfg.TELEGRAM_BOT_TOKEN, chatId: cfg.TELEGRAM_CHAT_ID };
const canSend = !!(tg.token && tg.chatId) && !cfg.DRY_RUN;
if (!canSend) log(cfg.DRY_RUN ? 'DRY_RUN is on: nothing is sent, images are saved to ./out' : 'Telegram credentials missing: nothing is sent, images are saved to ./out');

const status = { started: Date.now(), cycles: 0, lastCycle: null, lastCycleMs: 0, sent: 0, breakouts: 0, errors: 0, lastError: '' };

/* ---------- symbols ---------- */
const codeOf = s => /^(R_|1HZ|BOOM|CRASH|JD|stpRNG|RD)/.test(s) ? s : s === 'BTCUSD' ? 'cryBTCUSD' : 'frx' + s;
const isCrypto = s => s === 'BTCUSD';
const isSynthetic = s => /^(R_|1HZ|BOOM|CRASH|JD|stpRNG|RD)/.test(s);
const digitsOf = s => isSynthetic(s) ? 3 : s.endsWith('JPY') ? 3 : (s === 'XAUUSD' || s === 'BTCUSD') ? 2 : 5;
function marketClosed(s, now = new Date()) {                       // forex and gold: Friday 21:00 UTC to Sunday 22:00 UTC
  if (isCrypto(s) || isSynthetic(s)) return false;
  const d = now.getUTCDay(), h = now.getUTCHours() + now.getUTCMinutes() / 60;
  return d === 6 || (d === 5 && h >= 21) || (d === 0 && h < 22);
}

/* ---------- candles, remembered for one cycle so the same request is not repeated ---------- */
let memo = new Map();
async function candles(sym, tf, count) {
  const key = `${sym}|${tf}|${count}`;
  if (memo.has(key)) return memo.get(key);
  await sleep(250);                                                   // be gentle with Deriv's rate limit
  const p = deriv.candles(codeOf(sym), GR[tf], count);
  memo.set(key, p);
  try { return await p; } catch (e) { memo.delete(key); throw e; }
}

/* ---------- a cleaner view on a lower timeframe ---------- */
async function refine(sym, tf, cand) {
  if (cand.score >= cfg.CLEAR_SCORE) return { tf, cand, from: tf, c: null };
  let best = { tf, cand, from: tf, c: null };
  for (const ltf of cfg.LOWER[tf] || []) {
    if (!GR[ltf]) continue;
    const need = Math.min(1500, Math.ceil((Date.now() / 1000 - cand.pole.startTime) / GR[ltf]) + 160);
    let lc; try { lc = await candles(sym, ltf, need); } catch (e) { continue; }
    const hit = detect(lc).filter(x => x.bias === cand.bias && x.pole.endTime >= cand.pole.startTime && x.pole.endTime <= cand.endTime)[0];
    if (hit && hit.score >= best.cand.score + 0.04) best = { tf: ltf, cand: hit, from: tf, c: lc };
  }
  return best;
}

/* ---------- send (or save when Telegram is not set up) ---------- */
async function deliver(png, text, name) {
  if (canSend) return sendPhoto(tg, png, text);
  fs.mkdirSync(path.join(__dirname, '..', 'out'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, '..', 'out', name + '.png'), png);
  log('[not sent]\n' + text);
}

async function scanSymbol(sym) {
  const digits = digitsOf(sym);
  for (const tf of cfg.TFS) {
    let c; try { c = await candles(sym, tf, 600); } catch (e) { throw new Error(`${sym} ${tf}: ${e.message}`); }
    const cand = detect(c).filter(x => x.state === 'forming' && x.score >= cfg.MIN_SCORE * 0.85)[0];
    if (!cand) continue;

    // STRUCTURE comes from the bigger timeframe; a pattern must continue it (market structure is not the same as trend)
    const htf = cfg.HTF[tf] || tf;
    const hc = await candles(sym, htf, 400);
    const struct = structure(hc);
    const aligned = struct.state === cand.bias || (struct.state === 'ranging' && cand.score >= 0.75);
    if (!aligned) { log(`skip ${sym} ${tf} ${cand.pattern}: ${htf} structure is ${struct.state}`); continue; }

    const fin = await refine(sym, tf, cand);
    const useC = fin.c || c, finalTf = fin.tf, fc = fin.cand;
    if (fc.score < cfg.MIN_SCORE) continue;

    const id = crypto.createHash('sha1').update(`${sym}|${finalTf}|${fc.pattern}|${fc.pole.endTime}`).digest('hex').slice(0, 20);
    if (await store.get(id)) continue;                                              // this exact setup was already sent
    if (await store.recent(sym, fc.bias, Date.now() - cfg.COOLDOWN_HOURS * 3600e3)) continue;   // same pair and direction, too soon

    const trend = currentTrend(useC, fc);
    const png = renderPng({ candles: useC, cand: fc, symbol: sym, tf: finalTf, gran: GR[finalTf], digits });
    const text = caption({ symbol: sym, tf: finalTf, cand: fc, struct, trend, htf, from: fin.from, digits });

    await store.create({ id, symbol: sym, tf: finalTf, pattern: fc.pattern, bias: fc.bias, state: 'active', createdAt: Date.now(), structure: struct.state, htf, cand: fc });
    try { await deliver(png, text, `${sym}_${finalTf}_${fc.pattern.replace(/ /g, '')}`); status.sent++; log(`ALERT ${sym} ${finalTf} ${fc.pattern} (score ${fc.score})`); }
    catch (e) { await store.remove(id); throw e; }                                  // not delivered: forget it so the next cycle retries
    await sync.push({ id, symbol: sym, tf: finalTf, gran: GR[finalTf], cand: fc });  // also draw it on the chart app
  }
}

/* ---------- breakouts of patterns that were already sent ---------- */
async function watchBreakouts() {
  let list; try { list = await store.active(); } catch (e) { log('store read failed: ' + e.message); return; }
  for (const al of list) {
    try {
      if (Date.now() - al.createdAt > cfg.ALERT_LIFETIME_HOURS * 3600e3) { await store.update(al.id, { state: 'expired' }); continue; }
      const cand = al.cand, g = GR[al.tf]; if (!g) continue;
      const c = await candles(al.symbol, al.tf, 600);
      const from = al.checkedTime || cand.endTime;
      let hit = null;
      for (const k of c) {
        if (k.time <= from) continue;
        const U = lineAt(cand.upper, k.time), D = lineAt(cand.lower, k.time);
        if (U <= D) { hit = { expired: true }; break; }                              // the lines crossed: the pattern ran out
        if (k.close > U + 0.1 * cand.atr) { hit = { dir: 1, k }; break; }
        if (k.close < D - 0.1 * cand.atr) { hit = { dir: -1, k }; break; }
      }
      if (!hit) { if (c.length) await store.update(al.id, { checkedTime: c[c.length - 1].time }); continue; }
      if (hit.expired) { await store.update(al.id, { state: 'expired' }); continue; }

      const digits = digitsOf(al.symbol), htf = cfg.HTF[al.tf] || al.tf;
      const png = renderPng({ candles: c, cand, symbol: al.symbol, tf: al.tf, gran: g, digits, breakout: { time: hit.k.time, price: hit.k.close, dir: hit.dir } });
      await deliver(png, breakoutCaption({ symbol: al.symbol, tf: al.tf, cand, struct: { state: al.structure }, dir: hit.dir, price: hit.k.close, digits }), `${al.symbol}_${al.tf}_breakout`);
      await store.update(al.id, { state: 'breakout', breakoutAt: hit.k.time, breakoutDir: hit.dir, breakoutPrice: hit.k.close });
      status.breakouts++; log(`BREAKOUT ${al.symbol} ${al.tf} ${cand.pattern} ${hit.dir > 0 ? 'up' : 'down'}`);
    } catch (e) { status.errors++; status.lastError = e.message; log('breakout check failed: ' + e.message); }
  }
}

async function cycle() {
  const t0 = Date.now(); memo = new Map();
  for (const sym of cfg.SYMBOLS) {
    if (marketClosed(sym)) continue;
    try { await scanSymbol(sym); } catch (e) { status.errors++; status.lastError = e.message; log('scan failed: ' + e.message); }
  }
  await watchBreakouts();
  status.cycles++; status.lastCycle = new Date().toISOString(); status.lastCycleMs = Date.now() - t0;
  log(`cycle done in ${Math.round(status.lastCycleMs / 1000)}s`);
}

/* a labelled sample on the latest candles, only to prove the chart sync works (see /test-sync in server.js) */
async function testSync(sym, tf) {
  if (!GR[tf]) throw new Error('unknown timeframe ' + tf);
  const c = await deriv.candles(codeOf(sym), GR[tf], 80), n = c.length;
  if (n < 50) throw new Error('not enough candles');
  const w = c.slice(-30), hi = Math.max(...w.map(k => k.high)), lo = Math.min(...w.map(k => k.low)), mid = (hi + lo) / 2, r = hi - lo;
  const cand = { pattern: 'Test sample', dir: 1, startTime: w[0].time, endTime: c[n - 1].time,
    upper: { t1: w[0].time, p1: hi, t2: c[n - 1].time, p2: hi }, lower: { t1: w[0].time, p1: lo, t2: c[n - 1].time, p2: lo },
    pole: { startTime: c[n - 50].time, startPrice: c[n - 50].close, endTime: w[0].time, endPrice: w[0].close },
    levels: { entry: mid, stop: lo - r * 0.2, target: hi + r } };
  return sync.push({ id: 'test-' + Date.now(), symbol: sym, tf, gran: GR[tf], cand, label: 'TEST' });
}

let running = false;
function start() {
  const tick = async () => { if (running) return; running = true; try { await cycle(); } catch (e) { log('cycle error: ' + e.message); } running = false; };
  setTimeout(tick, 3000);
  setInterval(tick, cfg.INTERVAL_MIN * 60e3);
  log(`scanner started: ${cfg.SYMBOLS.length} symbols x [${cfg.TFS.join(', ')}] every ${cfg.INTERVAL_MIN} min`);
}
module.exports = { start, status, canSend, tg, cycle, store, sync, testSync };
