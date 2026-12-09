// 自動で作るファイル（tools/bundle.mjs）。直接直さない
const V = 'acu3d-d2abd30fa6';
const SHELL = ["./","app.js?v=d2abd30fa6","style.css?v=d2abd30fa6","manifest.webmanifest","icon-180.png","icon-192.png","icon-512.png","data/atlas.json?v=d2abd30fa6","body/skin.glb?v=d2abd30fa6","body/garment.glb?v=d2abd30fa6","body/eyes.glb?v=d2abd30fa6"];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  if (r.mode === 'navigate') {
    // ページはネットを先に見て、つながらないときは保存したものを出す
    e.respondWith(fetch(r).then((res) => { const c = res.clone(); caches.open(V).then((k) => k.put('./', c)); return res; })
      .catch(() => caches.match('./')));
    return;
  }
  // そのほかは、同じ URL（版の番号まで同じ）で保存したものを先に使う。なければネットから取って保存する
  e.respondWith(caches.match(r).then((hit) => hit || fetch(r).then((res) => {
    if (res.ok) { const c = res.clone(); caches.open(V).then((k) => k.put(r, c)); }
    return res;
  })));
});
