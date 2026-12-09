#!/usr/bin/env node
// src/ から docs/ に、アプリの本体を書き出す。
//   docs/app.js      src/main.js と three.js をまとめて圧縮したもの
//   docs/style.css   src/style.css
//   docs/index.html  src/index.html（?v= に版を入れる）
//   docs/manifest.webmanifest、docs/sw.js（オフラインで開けるようにする）
// 先に tools/build_app.py で docs/body と docs/data を作っておくこと。
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'docs');

await build({
  entryPoints: [path.join(SRC, 'main.js')], bundle: true, minify: true, format: 'esm',
  target: ['es2020', 'safari15'], outfile: path.join(OUT, 'app.js'), legalComments: 'eof', logLevel: 'warning',
});
fs.copyFileSync(path.join(SRC, 'style.css'), path.join(OUT, 'style.css'));

const SHELL = ['index.html', 'app.js', 'style.css', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'data/atlas.json', 'body/skin.glb', 'body/garment.glb', 'body/eyes.glb'];
const LAZY = ['body/muscle.glb', 'body/bone.glb', 'data/anatomy.json', 'data/muscles.json'];
const h = createHash('sha256');
for (const f of ['app.js', 'style.css', 'data/atlas.json', ...SHELL.filter((f) => f.startsWith('body/')), ...LAZY]) {
  const p = path.join(OUT, f);
  if (!fs.existsSync(p)) { console.error(`docs/${f} がない。先に tools/build_app.py を流す`); process.exit(1); }
  h.update(fs.readFileSync(p));
}
h.update(fs.readFileSync(path.join(SRC, 'index.html')));
const V = h.digest('hex').slice(0, 10);

fs.writeFileSync(path.join(OUT, 'index.html'), fs.readFileSync(path.join(SRC, 'index.html'), 'utf8').replaceAll('__V__', V));
fs.writeFileSync(path.join(OUT, 'manifest.webmanifest'), JSON.stringify({
  name: '経穴3Dアトラス', short_name: '経穴3D', start_url: './', scope: './', display: 'standalone', orientation: 'any',
  background_color: '#FFF5EB', theme_color: '#F26A1B', lang: 'ja',
  icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
}, null, 1) + '\n');

// 版の番号つきの URL で保存する。新しい版のファイルは URL が変わるので、必ずネットから取り直す
const VERSIONED = (f) => (f === 'index.html' ? './' : ['manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'].includes(f) ? f : `${f}?v=${V}`);
fs.writeFileSync(path.join(OUT, 'sw.js'), `// 自動で作るファイル（tools/bundle.mjs）。直接直さない
const V = 'acu3d-${V}';
const SHELL = ${JSON.stringify(SHELL.map(VERSIONED))};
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
`);
const kb = (f) => Math.round(fs.statSync(path.join(OUT, f)).size / 1024);
console.log(`docs/ に書き出した（版 ${V}）: app.js ${kb('app.js')} KB、atlas.json ${kb('data/atlas.json')} KB、最初に読む人体 ${kb('body/skin.glb') + kb('body/garment.glb')} KB`);
