const C='dzfx-v29',SHELL=['./','index.html','papertrade/index.html','cloud.js','currency-index.js','config.js','assets/manifest.webmanifest','assets/icon-192.png','assets/icon-512.png','assets/icon-maskable-512.png','assets/apple-touch-icon.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!=C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!='GET'||!/^https?:/.test(r.url))return;
 const own=u.origin==location.origin,lib=/(^|\.)(jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(u.hostname)||(u.hostname=='www.gstatic.com'&&u.pathname.startsWith('/firebasejs/'));
 if(!own&&!lib)return;   // Firebase sign-in and database traffic must never go through the cache
 if(own){   // your own files: newest version first (so updates show up straight away), saved copy when offline or slow
  const net=fetch(r).then(res=>{if(res.ok){const k=res.clone();caches.open(C).then(c=>c.put(r,k))}return res});
  e.respondWith(Promise.race([net,new Promise((_,no)=>setTimeout(no,4000))]).catch(()=>caches.match(r).then(h=>h||net)));return}
 e.respondWith(caches.match(r).then(h=>{const n=fetch(r).then(res=>{if(res.ok||res.type=='opaque')caches.open(C).then(c=>c.put(r,res.clone()));return res}).catch(()=>h);return h||n}))});
