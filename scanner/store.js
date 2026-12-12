'use strict';
/* Remembers every alert so one setup is never sent twice, and so breakouts can be matched to the pattern.
   Uses Firestore (firebase-admin, secret service account from the environment). Falls back to a local JSON file. */
const fs = require('fs'), path = require('path');
const clean = o => JSON.parse(JSON.stringify(o));      // Firestore rejects `undefined`

function parseAccount(cfg) {
  const raw = cfg.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    const txt = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const j = JSON.parse(txt); if (j.private_key) j.private_key = j.private_key.replace(/\\n/g, '\n'); return j;
  }
  if (cfg.FIREBASE_PROJECT_ID && cfg.FIREBASE_CLIENT_EMAIL && cfg.FIREBASE_PRIVATE_KEY)
    return { project_id: cfg.FIREBASE_PROJECT_ID, client_email: cfg.FIREBASE_CLIENT_EMAIL, private_key: cfg.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n') };
  return null;
}

class FirestoreStore {
  constructor(sa, collection) {
    const admin = require('firebase-admin');
    if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(sa) });
    this.admin = admin; this.db = admin.firestore();
    this.col = this.db.collection(collection); this.kind = 'firestore';
  }
  async get(id) { const d = await this.col.doc(id).get(); return d.exists ? d.data() : null; }
  async recent(symbol, bias, since) { const q = await this.col.where('symbol', '==', symbol).where('bias', '==', bias).get(); return q.docs.some(d => d.data().createdAt >= since); }
  async create(a) { await this.col.doc(a.id).set(clean(a)); }
  async update(id, patch) { await this.col.doc(id).update(clean(patch)); }
  async remove(id) { await this.col.doc(id).delete(); }
  async active() { const q = await this.col.where('state', '==', 'active').get(); return q.docs.map(d => d.data()); }
}

class FileStore {
  constructor(file) { this.file = file; this.kind = 'file'; try { this.db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { this.db = {}; } }
  _save() { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.db)); }
  async get(id) { return this.db[id] || null; }
  async recent(symbol, bias, since) { return Object.values(this.db).some(a => a.symbol === symbol && a.bias === bias && a.createdAt >= since); }
  async create(a) { this.db[a.id] = clean(a); this._save(); }
  async update(id, patch) { if (this.db[id]) { Object.assign(this.db[id], clean(patch)); this._save(); } }
  async remove(id) { delete this.db[id]; this._save(); }
  async active() { return Object.values(this.db).filter(a => a.state === 'active'); }
}

function makeStore(cfg, log) {
  const sa = parseAccount(cfg);
  if (sa) { try { const s = new FirestoreStore(sa, cfg.ALERTS_COLLECTION); log('store: Firestore'); return s; } catch (e) { log('store: Firestore failed (' + e.message + '), using local file'); } }
  else log('store: no Firebase credentials set, using a local file (lost when the server restarts: set FIREBASE_SERVICE_ACCOUNT)');
  return new FileStore(path.join(__dirname, '..', 'data', 'alerts.json'));
}
module.exports = { makeStore };
