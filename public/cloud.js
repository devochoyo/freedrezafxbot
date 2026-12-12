// DrezaFx cloud: Firebase sign-in plus saving your data in Firestore so every device sees the same thing.
// You do not need to edit this file. Your settings go in config.js.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendPasswordResetEmail, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  getRedirectResult, signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, onSnapshot, setDoc, deleteDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./config.js";

const configured = !!firebaseConfig.apiKey && !/PASTE/i.test(firebaseConfig.apiKey);

// The app talks to this object. It is filled in below once Firebase is set up.
const cloud = { configured, uid: "", email: "", data: {}, lastError: null, onStatus: null };

if (configured) {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);

  // Firestore keeps a copy on the device, so the app opens offline and saves sync when the internet returns
  let db;
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      experimentalAutoDetectLongPolling: true
    });
  } catch (e) {
    db = getFirestore(app);
  }

  // ----- sign in -----
  cloud.signIn = (email, pass) => signInWithEmailAndPassword(auth, email, pass);
  cloud.register = (email, pass) => createUserWithEmailAndPassword(auth, email, pass);
  cloud.reset = (email) => sendPasswordResetEmail(auth, email);
  cloud.google = async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      // some phones and in-app browsers block popups: use the full page redirect instead
      if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
        await signInWithRedirect(auth, provider);
        return;
      }
      throw e;
    }
  };
  cloud.redirectDone = getRedirectResult(auth).catch((e) => { cloud.lastError = e; });

  cloud.onAuth = (callback) =>
    onAuthStateChanged(auth, (user) => {
      cloud.uid = user ? user.uid : "";
      cloud.email = user ? user.email || "" : "";
      if (user) listen();
      callback(user);
    });

  // ----- saving -----
  // Four small documents per user:  users/{uid}/data/s (settings), dr (drawings), tr (trade log), pt (paper trade)
  // Each one holds a single text field "json".
  const NAMES = ["s", "dr", "tr", "pt"];   // pt = paper trade
  const REQ = ["s", "dr", "tr"];            // the main app only waits for these
  const state = {};            // what we know about each document
  NAMES.forEach((n) => (state[n] = { loaded: false, json: null }));
  const waiting = {};          // changes made on this device that are not saved yet
  let saveTimer = 0;
  let handlers = null;
  let listeningFor = "";

  const status = (text) => { if (cloud.onStatus) cloud.onStatus(text); };
  const ref = (n) => doc(db, "users", cloud.uid, "data", n);

  // Watch the three documents. Fires once with what is saved, then again whenever another device changes it.
  function listen() {
    if (listeningFor === cloud.uid) return;
    listeningFor = cloud.uid;
    watchInbox();
    NAMES.forEach((n) => {
      onSnapshot(ref(n), (snap) => {
        if (snap.metadata.hasPendingWrites) return;                  // that is just our own save coming back
        if (!snap.exists() && snap.metadata.fromCache) return;       // nothing stored on this device yet: wait for the server
        const first = !state[n].loaded;
        state[n].loaded = true;
        const json = snap.exists() ? snap.data().json : null;
        if (first) {
          state[n].json = json;
          if (json != null) {
            delete waiting[n];                                       // first look at the cloud: the cloud copy wins
            try { cloud.data[n] = JSON.parse(json); } catch (e) { return; }
            if (handlers && handlers[n]) handlers[n](cloud.data[n]);
          }
          if (Object.keys(waiting).length) { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 300); }
          return;
        }
        if (json == null || json === state[n].json) return;          // nothing new
        state[n].json = json;
        if (n in waiting) return;                                    // this device has newer unsaved edits: they will be saved next
        try { cloud.data[n] = JSON.parse(json); } catch (e) { return; }
        if (handlers && handlers[n]) handlers[n](cloud.data[n]);
      }, () => status("Cloud sync problem. Check your Firestore rules."));
    });
  }

  // ----- pattern scanner deliveries -----
  // The scanner server drops each detected pattern in users/{uid}/scanner/{id}. The app registers one function with cloud.inbox();
  // it receives the waiting deliveries (parsed), adds them to the drawings and returns true. We then delete them from the inbox.
  let inboxFn = null, inboxQueue = {}, inboxBusy = false;
  cloud.inbox = (fn) => { inboxFn = fn; drainInbox(); };
  function watchInbox() {
    onSnapshot(collection(db, "users", cloud.uid, "scanner"), (snap) => {
      snap.docChanges().forEach((ch) => {
        if (ch.type === "removed") { delete inboxQueue[ch.doc.id]; return; }
        const x = ch.doc.data();
        let items; try { items = JSON.parse(x.items); } catch (e) { items = null; }
        if (x.sym && Array.isArray(items)) inboxQueue[ch.doc.id] = { id: x.id || ch.doc.id, sym: x.sym, tf: x.tf, at: x.at, items };
        else deleteDoc(ch.doc.ref).catch(() => {});      // unreadable delivery: drop it
      });
      drainInbox();
    }, () => {});                                          // no permission / offline: the scanner sync is optional, stay quiet
  }
  async function drainInbox() {
    const ids = Object.keys(inboxQueue);
    if (!inboxFn || inboxBusy || !ids.length) return;
    inboxBusy = true;
    try {
      const batch = ids.map((k) => inboxQueue[k]);
      if (inboxFn(batch) === true) {
        await cloud.flush();                                // the drawings are saved first, then the deliveries are removed
        await Promise.all(ids.map((k) => { delete inboxQueue[k]; return deleteDoc(doc(db, "users", cloud.uid, "scanner", k)).catch(() => {}); }));
      }
    } finally { inboxBusy = false; if (Object.keys(inboxQueue).length) setTimeout(drainInbox, 1000); }
  }

  // Waits (up to 6 seconds) until the saved data has arrived, so the app opens with it
  cloud.load = (extra) => new Promise((resolve) => {
    const start = Date.now();
    (function check() {
      if (REQ.concat(extra || []).every((n) => state[n].loaded) || Date.now() - start > 6000) resolve(cloud.data);
      else setTimeout(check, 100);
    })();
  });

  // The app gives us a function per document, called when another device changes it
  cloud.listen = (h) => { handlers = h; };

  // Called every time something changes. Saves after a short pause, and only if it really changed.
  cloud.save = (n, obj) => {
    const json = JSON.stringify(obj);
    if (json === state[n].json) { delete waiting[n]; return; }
    waiting[n] = json;
    status("Saving…");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 700);
  };

  async function flush() {
    clearTimeout(saveTimer);
    const ready = Object.keys(waiting).filter((n) => state[n].loaded);
    if (Object.keys(waiting).length > ready.length) saveTimer = setTimeout(flush, 2000);   // some documents have not arrived yet
    let failed = false;
    await Promise.all(ready.map(async (n) => {
      const json = waiting[n];
      const before = state[n].json;
      delete waiting[n];
      state[n].json = json;
      try {
        await setDoc(ref(n), { json, at: Date.now() });
      } catch (e) {
        failed = true;
        state[n].json = before;
        if (!(n in waiting)) waiting[n] = json;                    // keep the change and try again later
        status("Not saved (" + (e.code || "error") + "). Will retry.");
      }
    }));
    if (failed) { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 15000); }
    else if (!Object.keys(waiting).length) status("Synced");
  }

  // Save right now (used before signing out or reloading), but never wait more than 4 seconds
  cloud.flush = () => Promise.race([flush(), new Promise((r) => setTimeout(r, 4000))]);

  cloud.out = () => signOut(auth);
}

export default cloud;
