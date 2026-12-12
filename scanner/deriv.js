'use strict';
const WebSocket = require('ws');

/* Deriv sometimes returns a bogus first candle whose time is off the grid (it creeps with the clock while the market is closed).
   Real candles all sit on the same grid as the newest one, so anything off that grid is dropped. */
function onGrid(a, g) {
  if (!a.length || !g) return a;
  const ph = a[a.length - 1].time % g;
  return a.filter(x => x.time % g === ph);
}

class Deriv {
  constructor({ appId = '1089', url = '' } = {}) {
    this.eps = [url, 'wss://api.derivws.com/trading/v1/options/ws/public', `wss://ws.derivws.com/websockets/v3?app_id=${appId}`].filter(Boolean);
    this.ep = 0; this.ws = null; this.pend = new Map(); this.rid = 1; this.opening = null;
  }
  _open() {
    if (this.ws && this.ws.readyState === 1) return Promise.resolve();
    if (this.opening) return this.opening;
    const url = this.eps[this.ep % this.eps.length];
    this.opening = new Promise((res, rej) => {
      const ws = new WebSocket(url); let done = false;
      const fail = msg => { if (done) return; done = true; clearTimeout(to); this.ep++; this.opening = null; try { ws.terminate(); } catch (e) {} rej(new Error(msg + ' ' + url)); };
      const to = setTimeout(() => fail('connect timeout'), 9000);
      ws.on('open', () => { done = true; clearTimeout(to); this.ws = ws; this.opening = null; res(); });
      ws.on('message', d => {
        let m; try { m = JSON.parse(d); } catch (e) { return; }
        const p = this.pend.get(m.req_id); if (!p) return;
        this.pend.delete(m.req_id); clearTimeout(p.t);
        m.error ? p.rej(new Error(m.error.message || m.error.code)) : p.res(m);
      });
      ws.on('close', () => { if (this.ws === ws) this.ws = null; for (const p of this.pend.values()) { clearTimeout(p.t); p.rej(new Error('connection closed')); } this.pend.clear(); fail('closed'); });
      ws.on('error', () => fail('connect error'));
    });
    return this.opening;
  }
  async send(msg, timeout = 20000) {
    await this._open();
    return new Promise((res, rej) => {
      const id = this.rid++, t = setTimeout(() => { this.pend.delete(id); rej(new Error('request timeout')); }, timeout);
      this.pend.set(id, { res, rej, t });
      this.ws.send(JSON.stringify({ ...msg, req_id: id }));
    });
  }
  /* CLOSED candles only, oldest first */
  async candles(code, gran, count = 500) {
    const r = await this.send({ ticks_history: code, style: 'candles', granularity: gran, end: 'latest', count });
    let c = (r.candles || []).map(x => ({ time: x.epoch, open: +x.open, high: +x.high, low: +x.low, close: +x.close }))
      .filter(x => [x.open, x.high, x.low, x.close].every(Number.isFinite)).sort((a, b) => a.time - b.time);
    c = onGrid(c, gran).filter((x, i, a) => !i || x.time !== a[i - 1].time);
    if (c.length && c[c.length - 1].time + gran > Date.now() / 1000) c.pop();       // the candle still forming
    return c;
  }
  close() { try { this.ws && this.ws.close(); } catch (e) {} }
}
module.exports = { Deriv, onGrid };
