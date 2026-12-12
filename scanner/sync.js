'use strict';
/* Puts a detected pattern on the user's chart.
   The scanner never touches the app's own drawings document (users/{uid}/data/dr), because the app rewrites that whole document
   every time you draw. Instead it drops a small "delivery" document in users/{uid}/scanner/{alertId}. The chart app picks it up,
   adds the shapes to your normal drawings (so you can move, recolour or delete them like any other drawing), and removes the delivery.
   Deleting one scanner drawing in the app deletes the whole pattern (all its lines and zones together). */

const BLUE = '#2962ff', GOLD = '#f0b90b', GREEN = '#089981', RED = '#f23645';

const lineAt = (l, t) => l.p1 + (l.p2 - l.p1) * (t - l.t1) / ((l.t2 - l.t1) || 1);

/* The shapes of one pattern, in the format the chart app stores (see index.html: k 'tl' = trend line, 'rect' = box). */
function toDrawings({ id, tf, gran, cand, label }) {
  const name = (label || cand.pattern).toUpperCase() + ' ' + tf;
  const tEnd = cand.endTime + gran * 6, base = { src: 'scanner', grp: id, lw: 2 };
  const d = [];
  d.push({ ...base, k: 'tl', col: BLUE, text: name,
    a: { t: cand.upper.t1, p: cand.upper.p1 }, b: { t: tEnd, p: lineAt(cand.upper, tEnd) } });
  d.push({ ...base, k: 'tl', col: BLUE,
    a: { t: cand.lower.t1, p: cand.lower.p1 }, b: { t: tEnd, p: lineAt(cand.lower, tEnd) } });
  d.push({ ...base, k: 'tl', col: GOLD, lw: 1.5, text: 'IMPULSE',
    a: { t: cand.pole.startTime, p: cand.pole.startPrice }, b: { t: cand.pole.endTime, p: cand.pole.endPrice } });
  const lv = cand.levels, tz = tEnd + gran * 14;       // target and stop zones, starting where the pattern ends
  if (lv && [lv.entry, lv.stop, lv.target].every(Number.isFinite)) {
    d.push({ ...base, k: 'rect', col: GREEN, lw: 1, text: 'TARGET', a: { t: tEnd, p: lv.entry }, b: { t: tz, p: lv.target } });
    d.push({ ...base, k: 'rect', col: RED, lw: 1, text: 'STOP', a: { t: tEnd, p: lv.entry }, b: { t: tz, p: lv.stop } });
  }
  return d;
}

class Sync {
  constructor(store, cfg, log) {
    this.store = store; this.cfg = cfg; this.log = log; this.uids = null; this.uidsAt = 0;
    const named = cfg.APP_UID.length + cfg.APP_EMAIL.length > 0;
    this.on = !!(cfg.SYNC_DRAWINGS && store && store.kind === 'firestore' && named);
    this.why = !cfg.SYNC_DRAWINGS ? 'SYNC_DRAWINGS=0' : !(store && store.kind === 'firestore') ? 'no FIREBASE_SERVICE_ACCOUNT' : !named ? 'set APP_EMAIL to your sign-in email' : '';
  }
  /* only the accounts you named, never "everyone who signed up" */
  async targets() {
    if (this.uids && Date.now() - this.uidsAt < 600e3) return this.uids;
    const out = new Set(this.cfg.APP_UID);
    for (const email of this.cfg.APP_EMAIL) {
      try { out.add((await this.store.admin.auth().getUserByEmail(email)).uid); }
      catch (e) { this.log(`chart sync: no account found for ${email} (sign in to the app once with that email)`); }
    }
    this.uids = [...out]; this.uidsAt = Date.now(); return this.uids;
  }
  /* send one pattern to the chart(s). Never throws: a sync problem must not stop the Telegram alert. */
  async push({ id, symbol, tf, gran, cand, label }) {
    if (!this.on) return 0;
    try {
      const items = toDrawings({ id, tf, gran, cand, label }), at = Date.now();
      const uids = await this.targets();
      await Promise.all(uids.map(uid => this.store.db.collection('users').doc(uid).collection('scanner').doc(id).set({ id, sym: symbol, tf, items: JSON.stringify(items), at })));
      this.log(`chart sync: ${symbol} ${tf} ${cand.pattern} sent to ${uids.length} account(s)`);
      return uids.length;
    } catch (e) { this.log('chart sync failed: ' + e.message); return 0; }
  }
}
module.exports = { Sync, toDrawings };
