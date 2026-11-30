#!/usr/bin/env node
// 経穴暗唱アプリ（output/keiketsu-app）から、日本語の穴名・読み・要穴の分類・取り方を
// data/ja/ の JSON に写す。最初に一度だけ使う。写したあとは data/ja/ の JSON が原本になる。
//
//   node tools/import_from_keiketsu_app.mjs <keiketsu-app のフォルダ> [--force]
//
// 経穴暗唱アプリの並び（流注の順）と Acu361 の番号（WHO 2008）は経絡ごとに一致することを確かめてある。
// ここでは「経絡＋番号」で WHO のコード（LU7 など）を付ける。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const OUT = path.join(ROOT, 'data/ja');
const app = process.argv[2];
const force = process.argv.includes('--force');
if (!app) { console.error('使い方: node tools/import_from_keiketsu_app.mjs <keiketsu-app のフォルダ> [--force]'); process.exit(1); }
for (const f of ['names.json', 'classes.json', 'torikata.json']) {
  if (fs.existsSync(path.join(OUT, f)) && !force) {
    console.error(`data/ja/${f} はもうある。原本を上書きしないため止めた（上書きするなら --force）。`); process.exit(1);
  }
}

// ---- 穴名と読み（index.html の RAW）
const html = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
const rawSrc = html.match(/const RAW = (\[[\s\S]*?\n\]);/)[1];
const RAW = Function(`"use strict";return ${rawSrc};`)();
const meridians = [];
const points = [];
const byName = new Map();
for (const [id, name, yomi, short, element, pts] of RAW) {
  const list = pts.split(/\s+/).filter(Boolean).map((s) => s.split(':'));
  meridians.push({ id, name, yomi, short, element, count: list.length });
  list.forEach(([n, y], i) => {
    const code = `${id}${i + 1}`;
    points.push({ code, meridian: id, index: i + 1, name: n, yomi: y });
    if (byName.has(n)) throw new Error(`同じ穴名が2つある: ${n}`);
    byName.set(n, code);
  });
}

// ---- 要穴の分類（gacha.js の先頭にある表）
const gacha = fs.readFileSync(path.join(app, 'gacha.js'), 'utf8');
const tblSrc = gacha.slice(gacha.indexOf('const L=s=>'), gacha.indexOf('const par='));
const T = Function(`"use strict";${tblSrc};return {YIN,SHU,GOGYO,GEN,RAKU,GEKI,BO,YU,HACHIE,HACHIMYAKU,GEGO,SISO};`)();
const code = (n) => { const c = byName.get(n); if (!c) throw new Error(`穴名が見つからない: ${n}`); return c; };
const categories = [
  { id: 'sei', label: '井穴', group: '五兪穴' },
  { id: 'ei', label: '滎穴', group: '五兪穴' },
  { id: 'yu', label: '兪穴', group: '五兪穴' },
  { id: 'kei', label: '経穴', group: '五兪穴' },
  { id: 'go', label: '合穴', group: '五兪穴' },
  { id: 'gen', label: '原穴' },
  { id: 'raku', label: '絡穴' },
  { id: 'geki', label: '郄穴' },
  { id: 'bo', label: '募穴' },
  { id: 'haiyu', label: '背部兪穴' },
  { id: 'hachie', label: '八会穴' },
  { id: 'hachimyaku', label: '八脈交会穴' },
  { id: 'gego', label: '下合穴' },
  { id: 'siso', label: '四総穴' },
];
const members = {};
const shuIds = ['sei', 'ei', 'yu', 'kei', 'go'];
Object.keys(T.SHU).forEach((k, j) => {
  members[shuIds[j]] = T.SHU[k].map((n) => {
    const c = code(n); const m = c.replace(/\d+$/, '');
    return { code: c, gogyo: T.GOGYO[T.YIN.has(m) ? 'yin' : 'yang'][j] };
  });
});
const withNote = (obj, key) => Object.entries(obj).map(([n, v]) => (v ? { code: code(n), [key]: v } : { code: code(n) }));
members.gen = T.GEN.map((n) => ({ code: code(n) }));
members.raku = withNote(T.RAKU, 'note');
members.geki = withNote(T.GEKI, 'note');
members.bo = withNote(T.BO, 'organ');
members.haiyu = T.YU.map((n) => ({ code: code(n) }));
members.hachie = withNote(T.HACHIE, 'kind');
members.hachimyaku = withNote(T.HACHIMYAKU, 'vessel');
members.gego = withNote(T.GEGO, 'organ');
members.siso = withNote(T.SISO, 'area');

// ---- 取り方（tsubo-info.js の TSUBO_INFO。[取り方, おもな効果]）
const info = fs.readFileSync(path.join(app, 'tsubo-info.js'), 'utf8');
const TSUBO_INFO = Function(`"use strict";${info};return TSUBO_INFO;`)();
const torikata = {};
for (const m of meridians) {
  const arr = TSUBO_INFO[m.id];
  if (!arr || arr.length !== m.count) throw new Error(`取り方の数が合わない: ${m.id}`);
  arr.forEach(([loc, eff], i) => { torikata[`${m.id}${i + 1}`] = { location: loc, effect: eff }; });
}

const stamp = { imported_from: 'output/keiketsu-app（経穴暗唱アプリ）', imported: new Date().toLocaleDateString('sv-SE') };
fs.mkdirSync(OUT, { recursive: true });
const write = (f, obj) => fs.writeFileSync(path.join(OUT, f), JSON.stringify(obj, null, 1) + '\n');
write('names.json', {
  ...stamp,
  note: '日本語の穴名と読み。経絡＋番号（WHO 2008）で Acu361 のコードと結ぶ。直すときはこのファイルを直す。',
  meridians, points,
});
write('classes.json', {
  ...stamp,
  note: '要穴の分類。members の code は WHO のコード。直すときはこのファイルを直す。',
  categories, members,
});
write('torikata.json', {
  ...stamp,
  status: '未照合',
  note: '取り方（取穴部位）とおもな効果。経穴暗唱アプリ用に WHO/新版経絡経穴概論の標準部位を要約した文で、教科書との照合はまだ。監修の結果は data/review/review.json に入る。',
  points: torikata,
});
console.log(`書き出した: 経絡 ${meridians.length}、穴 ${points.length}、分類 ${categories.length}（${Object.values(members).reduce((a, b) => a + b.length, 0)} 件）、取り方 ${Object.keys(torikata).length}`);
