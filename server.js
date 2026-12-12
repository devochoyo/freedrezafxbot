'use strict';
/* One server for everything. Render runs `node server.js`.
   - serves your chart app (the ./public folder)
   - builds /config.js from environment variables, so no Firebase value lives in GitHub
   - runs the pattern scanner in the background (Telegram alerts + drawings on your chart)
   - /health tells you if everything is connected */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const cfg = require('./scanner/config');
const sc = require('./scanner/scanner');
const { sendMessage } = require('./scanner/telegram');

const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

/* Firebase web settings: paste the config block from Firebase into ONE variable, FIREBASE_WEB_CONFIG (keys are public identifiers, not secrets) */
const KEYS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];
function configJs() {
  const raw = process.env.FIREBASE_WEB_CONFIG || '', c = {};
  for (const k of KEYS) { const m = raw.match(new RegExp('["\']?' + k + '["\']?\\s*:\\s*["\']([^"\']+)["\']')); c[k] = m ? m[1] : ''; }
  return c.apiKey && c.projectId ? 'export const firebaseConfig = ' + JSON.stringify(c, null, 2) + ';\n' : null;   // null = use the placeholder file (cloud sync off)
}

/* admin links: constant-time comparison, and disabled entirely when ADMIN_KEY is not set */
function isAdmin(u, req) {
  const k = String(req.headers['x-admin-key'] || u.searchParams.get('key') || '');
  const a = crypto.createHash('sha256').update(k).digest(), b = crypto.createHash('sha256').update(cfg.ADMIN_KEY).digest();
  return !!cfg.ADMIN_KEY && crypto.timingSafeEqual(a, b);
}

function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
    const ext = path.extname(file).toLowerCase();
    const h = { 'content-type': MIME[ext] || 'application/octet-stream', 'content-length': st.size,
      'cache-control': /\.(html|js|webmanifest)$/.test(ext) ? 'no-cache' : 'public, max-age=86400' };
    if (path.basename(file) === 'sw.js') h['service-worker-allowed'] = '/';
    res.writeHead(200, h);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let p; try { p = decodeURIComponent(u.pathname); } catch (e) { res.writeHead(400); return res.end('bad request'); }

  if (p === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, telegram: sc.canSend, store: sc.store.kind, chartSync: sc.sync.on, chartSyncOff: sc.sync.on ? undefined : sc.sync.why, firebaseWeb: !!configJs(), ...sc.status }));   // no secrets in here
  }
  if (p === '/test-telegram' && isAdmin(u, req)) {
    try {
      if (!sc.canSend) { res.writeHead(400); return res.end('Telegram is not configured'); }
      await sendMessage(sc.tg, '✅ Your pattern scanner is connected to Telegram.');
      res.writeHead(200); return res.end('sent');
    } catch (e) { res.writeHead(500); return res.end('failed: ' + e.message); }
  }
  /* sends a clearly labelled sample pattern to your chart, to prove the sync works before a real one appears */
  if (p === '/test-sync' && isAdmin(u, req)) {
    try {
      if (!sc.sync.on) { res.writeHead(400); return res.end('Chart sync is off: ' + sc.sync.why + ''); }
      const n = await sc.testSync(u.searchParams.get('symbol') || 'EURUSD', u.searchParams.get('tf') || '30m');
      res.writeHead(200); return res.end(`sample sent to ${n} account(s). Open ${u.searchParams.get('symbol') || 'EURUSD'} on your chart.`);
    } catch (e) { res.writeHead(500); return res.end('failed: ' + e.message); }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end('method not allowed'); }
  if (p === '/config.js') {
    const js = configJs();
    if (js) { res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-cache' }); return res.end(js); }
  }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('forbidden'); }    // never leave ./public
  serveFile(req, res, file);
}).listen(cfg.PORT, () => console.log('server on port ' + cfg.PORT));

sc.start();
process.on('unhandledRejection', e => console.log('unhandled: ' + (e && e.message)));