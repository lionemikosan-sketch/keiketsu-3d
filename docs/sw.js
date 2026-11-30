// 自動で作るファイル（tools/bundle.mjs）。直接直さない
const V = 'acu3d-be5f4cb27c';
const SHELL = ["./","app.js","style.css","manifest.webmanifest","icon-180.png","icon-192.png","icon-512.png","data/atlas.json","body/skin.glb","body/garment.glb"];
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
  // そのほかは保存したものを先に使う（筋肉・骨は初めて開いたときに保存する）
  e.respondWith(caches.match(r, { ignoreSearch: true }).then((hit) => hit || fetch(r).then((res) => {
    if (res.ok) { const c = res.clone(); caches.open(V).then((k) => k.put(r, c)); }
    return res;
  })));
});
