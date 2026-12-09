// 経穴3Dアトラス（スマホ・iPad専用）の画面
import { Viewer } from './viewer.js';
import { buildIndex, search } from './search.js';
import { createAdmin } from './admin.js';
import { auth, startAuth } from './auth.js';
import { createZukan, muscleFactsHtml } from './zukan.js';
import { createQuiz } from './quiz.js';
import { createMenu, showInstallGuide, maybeSuggestInstall } from './menu.js';

// 入口（招待コード・アカウント）は、人体モデルの読み込みと同時に始める
const authReady = startAuth();

const $ = (s, el = document) => el.querySelector(s);
// この版の番号（index.html が app.js?v=… で読む）。データにも付けて、端末に残った古いデータを使わないようにする
export const VER = new URL(import.meta.url).searchParams.get('v') || 'dev';
const vurl = (u) => `${u}?v=${VER}`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SIDE = { L: '左', R: '右', M: '正中' };
// 寸を教科書の書き方に（12 → 1尺2寸、8.5 → 8寸5分）
const shaku = (c) => {
  const s = Math.floor(c / 10), sun = Math.floor(c % 10), bu = Math.round((c % 1) * 10);
  return `${s ? s + '尺' : ''}${sun ? sun + '寸' : ''}${bu ? bu + '分' : ''}` || '0寸';
};
const LAYER_NAME = { skin: '皮膚', muscle: '筋肉', bone: '骨格', garment: '皮膚' };
const store = {
  get(k, d) { try { const v = localStorage.getItem('acu3d-' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('acu3d-' + k, JSON.stringify(v)); } catch { /* 保存できなくても動く */ } },
};

async function main() {
  const atlas = await fetch(vurl('data/atlas.json')).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  const mer = Object.fromEntries(atlas.meridians.map((m) => [m.id, m]));
  const byCode = new Map(atlas.points.map((p) => [p.code, p]));
  const merPoints = {};
  for (const p of atlas.points) (merPoints[p.m] ||= []).push(p);
  const index = buildIndex(atlas);
  let zukan = null, quiz = null;   // 筋肉ずかん・クイズ（下で作る）

  // ---------------------------------------------------------------- 読み込み表示
  const loading = $('#loading'), bar = $('#loading .bar i'), busy = $('#busy');
  const prog = {};
  const viewer = new Viewer($('#view'), atlas, {
    version: VER,
    onSelect: (id, why) => {
      if (quiz?.active) { quiz.onTap(id, id && viewer.sites[viewer.siteById.get(id)]); return; }
      if (id) selectSite(id, { fly: true }); else closeSheet();
    },
    onProgress: (id, f) => {
      prog[id] = f;
      if (!loading.hidden) {
        const a = ((prog.skin || 0) * 220 + (prog.garment || 0) * 236) / 456;
        bar.style.width = `${Math.round(Math.max(0, a) * 100)}%`;
        if (prog.skin === 1 && prog.garment === 1) { loading.classList.add('done'); setTimeout(() => { loading.hidden = true; }, 400); }
        if (f < 0) $('#loading p').textContent = '人体モデルを読み込めませんでした。通信を確かめて、開き直してください。';
      }
      if (id === 'muscle' || id === 'bone') {
        busy.hidden = f === 1;
        busy.textContent = f < 0 ? `${LAYER_NAME[id]}を読み込めませんでした` : `${LAYER_NAME[id]}を読み込み中 ${Math.round(f * 100)}%`;
      }
    },
    onCamera: () => drawLabels(),
  });
  viewer.setLayerMode('skin');

  // ---------------------------------------------------------------- 層・経脈・名前
  const layerBtns = [...document.querySelectorAll('#layers button')];
  const ghostBtn = $('#tog-ghost'), namesBtn = $('#tog-names'), linesBtn = $('#tog-lines');
  let showNames = store.get('names', true);
  function setLayer(l) {
    layerBtns.forEach((b) => b.classList.toggle('on', b.dataset.l === l));
    ghostBtn.hidden = l === 'skin';
    if (l !== 'skin' && !prog[l === 'muscle' ? 'muscle' : 'bone']) { busy.hidden = false; busy.textContent = `${LAYER_NAME[l]}を読み込み中`; }
    viewer.setLayerMode(l);
    store.set('layer', l);
    // 層を変えたら、筋肉・骨の名前のカードと光らせた部位を消す（起動直後はまだカードがないこともある）
    const ab = document.querySelector('#anat');
    if (ab && !ab.hidden) { ab.hidden = true; viewer.highlight(null); }
  }
  layerBtns.forEach((b) => b.addEventListener('click', () => setLayer(b.dataset.l)));
  ghostBtn.addEventListener('click', () => {
    const on = !ghostBtn.classList.contains('on');
    ghostBtn.classList.toggle('on', on);
    viewer.setGhostSkin(on);
    store.set('ghost', on);
  });
  namesBtn.classList.toggle('on', showNames);
  namesBtn.addEventListener('click', () => { showNames = !showNames; namesBtn.classList.toggle('on', showNames); store.set('names', showNames); drawLabels(); });
  linesBtn.addEventListener('click', () => {
    const on = !linesBtn.classList.contains('on');
    linesBtn.classList.toggle('on', on);
    viewer.setShowLines(on);
  });
  if (store.get('ghost', false)) { ghostBtn.classList.add('on'); viewer.setGhostSkin(true); }
  setLayer(store.get('layer', 'skin'));

  // ---------------------------------------------------------------- 経脈と要穴でしぼる
  const chips = $('#chips');
  const modeBtns = [...document.querySelectorAll('#chip-mode button')];
  const SHU = ['sei', 'ei', 'yu', 'kei', 'go'];
  // 五兪穴をまとめて見るときの色（井・滎・兪・経・合）
  const SHU_COLOR = { sei: '#8E44AD', ei: '#E5402B', yu: '#E59E12', kei: '#1F9E63', go: '#3D6FD6' };
  const catDef = Object.fromEntries(atlas.categories.map((c) => [c.id, c]));
  const CAT_CHIPS = [{ id: 'goyu', label: '五兪穴' }, ...atlas.categories];
  const catLabel = (id) => (id === 'goyu' ? '五兪穴' : catDef[id].label);
  let chipMode = 'mer';
  let category = null;   // 'gen'、'goyu' など
  let rulerRegion = null; // 骨度：null＝出さない、'all'、'head' など
  const RUL_CHIPS = [{ id: 'all', label: 'すべて' }, ...Object.entries(atlas.ruler_regions || {}).map(([id, label]) => ({ id, label }))];
  // コード → その分類での呼び名（井木穴、募穴（肺）など）
  function catTagOf(p, id) {
    const t = p.tags.find(([c]) => (id === 'goyu' ? SHU.includes(c) : c === id));
    return t ? t[1] : '';
  }
  function renderChips() {
    modeBtns.forEach((b) => b.classList.toggle('on', b.dataset.mode === chipMode));
    if (chipMode === 'mer') {
      const f = viewer.filter;
      chips.innerHTML = `<button class="chip ${f ? '' : 'on'}" data-m="">すべて</button>` + atlas.meridians.map((m) =>
        `<button class="chip ${f === m.id ? 'on' : ''}" data-m="${m.id}" style="--c:${m.color}"><i></i>${esc(m.short)}</button>`).join('');
    } else if (chipMode === 'rul') {
      chips.innerHTML = `<button class="chip ${rulerRegion ? '' : 'on'}" data-rul="">出さない</button>` + RUL_CHIPS.map((c) =>
        `<button class="chip rul ${rulerRegion === c.id ? 'on' : ''}" data-rul="${c.id}">${esc(c.label)}</button>`).join('');
    } else {
      chips.innerHTML = `<button class="chip ${category ? '' : 'on'}" data-cat="">しぼらない</button>` + CAT_CHIPS.map((c) =>
        `<button class="chip cat ${category === c.id ? 'on' : ''} ${SHU.includes(c.id) ? 'shu' : ''}" data-cat="${c.id}">${esc(c.label)}</button>`).join('');
    }
    // scrollIntoView はページごと動くことがあるので、横の位置だけを合わせる
    const on = chips.querySelector('.chip.on');
    if (on) chips.scrollLeft = on.offsetLeft - chips.offsetLeft - (chips.clientWidth - on.offsetWidth) / 2;
  }
  function renderTitle() {
    const parts = [viewer.filter && mer[viewer.filter].name, category && catLabel(category),
      rulerRegion && `骨度：${rulerRegion === 'all' ? 'すべて' : atlas.ruler_regions[rulerRegion]}`].filter(Boolean);
    $('#mer-name').textContent = parts.join('・');
    $('#mer-name').hidden = !parts.length;
    // 五兪穴をまとめて見るときだけ凡例
    $('#legend').hidden = category !== 'goyu';
    // 経脈ボタンに印（要穴を見ているあいだも、しぼっている経脈が分かるように）
    modeBtns[0].classList.toggle('dot', !!viewer.filter && chipMode !== 'mer');
    modeBtns[1].classList.toggle('dot', !!category && chipMode !== 'cat');
    modeBtns[2].classList.toggle('dot', !!rulerRegion && chipMode !== 'rul');
  }
  function setFilter(m, { fit = true } = {}) {
    viewer.setFilter(m || null);
    if (chipMode === 'mer') renderChips();
    renderTitle();
    if (fit && !sheetOpen()) {
      if (category) viewer.setView(viewer.bestSideFor(catCodes(category)));
      else if (m) viewer.setView(viewer.camera.position.z >= 0 ? 'front' : 'back');
    }
    drawLabels();
  }
  function catCodes(id) {
    return new Set(atlas.points.filter((p) => catTagOf(p, id)).map((p) => p.code));
  }
  function setCategory(id, { fit = true } = {}) {
    category = id || null;
    if (!category) viewer.setCategory(null);
    else {
      const codes = catCodes(category);
      let colors = null;
      if (category === 'goyu') {
        colors = new Map();
        for (const p of atlas.points) { const t = p.tags.find(([c]) => SHU.includes(c)); if (t) colors.set(p.code, SHU_COLOR[t[0]]); }
      }
      viewer.setCategory({ codes, colors });
      if (fit && !sheetOpen()) viewer.setView(viewer.bestSideFor(codes));
    }
    if (chipMode === 'cat') renderChips();
    renderTitle();
    store.set('cat', category);
    drawLabels();
  }
  function setRuler(region, { fit = true } = {}) {
    rulerRegion = region || null;
    viewer.setRulerRegion(rulerRegion);
    if (fit && rulerRegion && !sheetOpen()) viewer.frameRulers(rulerRegion);
    if (chipMode === 'rul') renderChips();
    renderTitle();
    drawLabels();
  }
  modeBtns.forEach((b) => b.addEventListener('click', () => { chipMode = b.dataset.mode; renderChips(); renderTitle(); }));
  chips.addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    if ('m' in c.dataset) setFilter(c.dataset.m);
    else if ('rul' in c.dataset) setRuler(c.dataset.rul);
    else setCategory(c.dataset.cat);
  });
  $('#legend').innerHTML = SHU.map((id) => `<span style="--c:${SHU_COLOR[id]}"><i></i>${esc(catDef[id].label.replace('穴', ''))}</span>`).join('');

  // ---------------------------------------------------------------- 視点
  document.querySelectorAll('#views button').forEach((b) => b.addEventListener('click', () => viewer.setView(b.dataset.v)));

  // ---------------------------------------------------------------- 名前のラベル
  const labelBox = $('#labels');
  const pool = [];
  function drawLabels() {
    const W = viewer.width, H = viewer.height;
    const items = [];
    const sel = viewer.selected;
    // クイズ中は名前を出さない（答えたあとは選んだ点だけ）
    const lm = quiz ? quiz.labelMode : 'all';
    if (lm === 'none') { pool.forEach((d) => { d.hidden = true; }); return; }
    viewer.sites.forEach((s, i) => {
      const st = viewer.state[i];
      if (st === 3 || st === 2) return;
      const isSel = s.id === sel;
      if (lm === 'sel' && !isSel) return;
      // 要穴でしぼっているときは、その穴の名前をいつも出す
      if (!isSel && !showNames && !category) return;
      // 見えている点にだけ名前を出す。体の裏を向いた穴は、見えている点を調べ直す前でもすぐ外す
      if (!viewer.isFacing(s)) return;
      if (viewer.visibleIds && !viewer.visibleIds.has(i)) return;
      const px = viewer.pointPx(s);
      // 全身が見えているときは、経脈か要穴でしぼったときだけ名前を出す
      if (!isSel && viewer.filter == null && !category && px < 9) return;
      const q = viewer.project(s);
      if (q.z > 1 || q.x < -40 || q.x > W + 40 || q.y < -20 || q.y > H + 20) return;
      const dc = Math.hypot(q.x - W / 2, q.y - H / 2);
      items.push({ s, q, pri: isSel ? -1e9 : dc, sel: isSel, r: Math.max(px, 7) / 2 });
    });
    items.sort((a, b) => a.pri - b.pri);
    const placed = [];
    const shown = [];
    // 骨度の物差しの名前（先に置く）
    for (const it of viewer.rulerItems) {
      if (!it.shown || lm !== 'all') continue;
      const q = viewer.project({ p: it.mid.toArray() });
      if (q.z > 1 || q.x < -60 || q.x > W + 60 || q.y < -20 || q.y > H + 20) continue;
      const name = shaku(it.r.cun), sub = it.r.short;
      const w = Math.max(name.length * 13, sub.length * 10) + 14, h = 34;
      // ラベルは線に重ねず、線の横（横向きの物差しは上）にずらす
      const qa = viewer.project({ p: it.inst.a }), qb = viewer.project({ p: it.inst.b });
      let nx = -(qb.y - qa.y), ny = qb.x - qa.x;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl; ny /= nl;
      if (Math.abs(ny) > Math.abs(nx) ? ny > 0 : nx < 0) { nx = -nx; ny = -ny; }
      const off = Math.abs(nx) > Math.abs(ny) ? w / 2 + 8 : h / 2 + 8;
      // 片側に置けなければ（画面の外・ほかのラベルと重なる）、反対側に置く
      let spot = null;
      for (const k of [1, -1]) {
        const x = q.x + k * nx * off - w / 2, y = q.y + k * ny * off - h / 2;
        const box = [x, y, x + w, y + h];
        const inside = x >= 2 && x + w <= W - 2 && y >= 2 && y + h <= H - 2;
        if (inside && !placed.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) { spot = { x, y, box }; break; }
      }
      if (!spot) continue;
      placed.push(spot.box);
      shown.push({ ruler: true, x: spot.x, y: spot.y, name, sub, sel: false, s: null });
    }
    for (const it of items) {
      const name = it.s.point.name;
      // 分類の名前と同じなら出さない（井木穴・募穴（肺）のように増える情報があるときだけ）
      const tag = category ? catTagOf(it.s.point, category) : '';
      const sub = tag && tag !== catLabel(category) ? tag : '';
      const w = Math.max(name.length * (it.sel ? 17 : 13), sub.length * 10) + 14, h = (it.sel ? 28 : 21) + (sub ? 13 : 0);
      const x = it.q.x - w / 2, y = it.q.y - it.r - h - 3;
      const box = [x, y, x + w, y + h];
      if (!it.sel && placed.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
      placed.push(box);
      shown.push({ ...it, x, y, name, sub });
      if (shown.length >= 45) break;
    }
    while (pool.length < shown.length) { const d = document.createElement('div'); d.className = 'lbl'; labelBox.appendChild(d); pool.push(d); }
    pool.forEach((d, k) => {
      const it = shown[k];
      if (!it) { d.hidden = true; return; }
      d.hidden = false;
      const key = it.name + '|' + it.sub + '|' + it.sel + '|' + !!it.ruler;
      if (d._key !== key) {
        d._key = key;
        d.innerHTML = esc(it.name) + (it.sub ? `<small>${esc(it.sub)}</small>` : '');
        d.classList.toggle('sel', it.sel);
        d.classList.toggle('rlbl', !!it.ruler);
      }
      if (it.ruler) { d.style.transform = `translate(${Math.round(it.x)}px,${Math.round(it.y)}px)`; return; }
      if (d._c !== it.s.point.code + category) {
        d._c = it.s.point.code + category;
        const shu = category === 'goyu' && it.s.point.tags.find(([c]) => SHU.includes(c));
        const c = shu ? SHU_COLOR[shu[0]] : mer[it.s.point.m].color;
        d.style.setProperty('--c', c);
      }
      d.style.transform = `translate(${Math.round(it.x)}px,${Math.round(it.y)}px)`;
    });
  }

  // ---------------------------------------------------------------- 解説カード
  const sheet = $('#sheet');
  const sheetOpen = () => !sheet.hidden;
  let current = null;   // { point, siteId }
  let admin = null;     // 監修モード（下で作る）
  function selectSite(siteId, { fly = true } = {}) {
    const s = viewer.sites[viewer.siteById.get(siteId)];
    if (!s) return;
    const p = s.point;
    if (viewer.filter && viewer.filter !== p.m) setFilter(null, { fit: false });
    current = { point: p, siteId };
    if (!anatBox.hidden) closeAnat();
    viewer.select(siteId, { fly });
    renderSheet();
    history.replaceState(null, '', '#' + siteId);
  }
  function selectPoint(p, { fly = true } = {}) { selectSite(viewer.facingSite(p), { fly }); }
  function closeSheet() {
    sheet.hidden = true;
    document.body.classList.remove('has-sheet');
    current = null;
    viewer.select(null);
    history.replaceState(null, '', location.pathname + location.search);
    drawLabels();
  }
  function renderSheet() {
    const { point: p, siteId } = current;
    const m = mer[p.m];
    const list = merPoints[p.m];
    const k = list.indexOf(p);
    const prev = list[k - 1], next = list[k + 1];
    const site = p.sites.find((s) => s.id === siteId);
    const rvText = (v) => (v === 'OK' ? '<b class="ok">監修済み</b>' : v === '要修正' ? '<b class="ng">修正予定</b>' : '<b>未確認</b>');
    sheet.innerHTML = `
      <button class="grip" data-act="grip" aria-label="カードをたたむ・ひろげる"></button>
      <div class="sh-head">
        <span class="mdot" style="--c:${m.color}"></span>
        <div class="sh-name"><h2>${esc(p.name)}</h2><span class="yomi">${esc(p.yomi)}</span></div>
        <button class="x" data-act="close" aria-label="閉じる">×</button>
      </div>
      <div class="sh-sub">${esc(m.name)}　第${p.i}穴　<span class="code">${p.code}</span></div>
      <div class="sh-nav">
        <button data-act="prev" ${prev ? '' : 'disabled'}>‹ ${prev ? esc(prev.name) : ''}</button>
        ${p.sites.length > 1 ? `<div class="lr">${p.sites.map((s) => `<button data-act="site" data-id="${s.id}" class="${s.id === siteId ? 'on' : ''}">${SIDE[s.side]}</button>`).join('')}</div>` : '<div class="lr"><span>正中</span></div>'}
        <button data-act="next" ${next ? '' : 'disabled'}>${next ? esc(next.name) : ''} ›</button>
      </div>
      ${p.tags.length ? `<div class="tags">${p.tags.map(([c, t]) => `<button data-act="cat" data-cat="${c}" class="${category === c || (category === 'goyu' && SHU.includes(c)) ? 'on' : ''}">${esc(t)}</button>`).join('')}</div>` : ''}
      <div class="sh-body">
        <h3>部位 ${p.rv.torikata === 'OK' ? '' : `<em class="pending">${atlas.location_status === '教科書と照合済み' ? '教科書と照合済み・監修待ち' : '教科書と照合中'}</em>`}</h3>
        <p>${esc(p.loc)}</p>
        ${p.alt ? `<p class="alt"><b>別説</b>${esc(p.alt)}</p>` : ''}
        ${p.eff ? `<h3>おもな効果</h3><p>${esc(p.eff)}</p>` : ''}
        <p class="rv">位置：Acu361（WHO 2008）${site?.edited ? (site.auto ? '・教科書と照合して修正' : '・監修で修正済み') : ''}　位置の監修 ${rvText(p.rv.coord)}</p>
        ${admin ? admin.sectionHtml(p, siteId) : ''}
      </div>`;
    sheet.hidden = false;
    sheet.classList.toggle('mini', store.get('mini', false));
    document.body.classList.add('has-sheet');
    sheet.scrollTop = 0;
    drawLabels();
  }
  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !current) return;
    if (b.dataset.adm) { admin.handle(b, current); return; }
    const list = merPoints[current.point.m];
    const k = list.indexOf(current.point);
    const side = current.siteId.slice(-1);
    const pickSide = (p) => (p.sites.find((s) => s.side === side) || p.sites[0]).id;
    if (b.dataset.act === 'grip') { setMini(!sheet.classList.contains('mini')); return; }
    if (b.dataset.act === 'close') closeSheet();
    else if (b.dataset.act === 'prev' && list[k - 1]) selectSite(pickSide(list[k - 1]));
    else if (b.dataset.act === 'next' && list[k + 1]) selectSite(pickSide(list[k + 1]));
    else if (b.dataset.act === 'site') selectSite(b.dataset.id);
    else if (b.dataset.act === 'cat') {
      // 分類の名前をタップすると、その要穴を全身で見る
      const id = category === b.dataset.cat ? null : b.dataset.cat;
      chipMode = 'cat';
      setCategory(id, { fit: false });
      renderSheet();
    }
  });

  // ---------------------------------------------------------------- 筋肉・骨の名前
  const anatBox = $('#anat');
  let anatNames = null;
  const LAYER_JA = { muscle: '筋肉', bone: '骨' };
  // 人体モデルは僧帽筋の上と下の部品の英語名が入れ違っている（首の側の部品が Ascending）。画面に出す名前を直す
  const EN_FIX = {
    'Ascending part of trapezius muscle': 'Descending part of trapezius muscle',
    'Descending part of trapezius muscle': 'Ascending part of trapezius muscle',
  };
  async function showAnat(an) {
    if (!sheet.hidden) closeSheet();
    if (!anatNames) {
      try { anatNames = await fetch(vurl('data/anatomy.json')).then((r) => r.json()); } catch { anatNames = { bone: {}, muscle: {} }; }
    }
    const base = an.name.replace(/\.(l|r)$/, '');
    const side = /\.l$/.test(an.name) ? '左' : /\.r$/.test(an.name) ? '右' : '';
    const ja = anatNames[an.layer]?.[base];
    // 筋肉ずかんにある筋なら、起始・停止・支配神経・作用も出す
    if (an.layer === 'muscle') await zukan.ensure().catch(() => {});
    const zm = an.layer === 'muscle' ? zukan.byEnglish(base) : null;
    anatBox.innerHTML = `
      <div class="an-head">
        <span class="an-kind">${LAYER_JA[an.layer] || ''}</span>
        <h2>${esc(ja || base)}</h2>${side ? `<span class="an-side">${side}</span>` : ''}
        <button class="x" aria-label="閉じる">×</button>
      </div>
      <p class="an-en">${esc(EN_FIX[base] || base)}</p>
      ${zm ? `${zm.name !== (ja || '').replace(/（.*?）/g, '') ? `<p class="an-of">${esc(zm.name)}の一部</p>` : ''}${muscleFactsHtml(zm)}<button class="ghost an-zukan" data-zukan="${zm.id}">筋肉ずかんで見る ›</button>` : ''}
      ${ja ? `<p class="an-note">日本語名は監修待ちです（英語名は Z-Anatomy）</p>` : ''}`;
    anatBox.hidden = false;
  }
  function closeAnat() { anatBox.hidden = true; viewer.highlight(null); }
  anatBox.addEventListener('click', (e) => {
    if (e.target.closest('.x')) closeAnat();
    const z = e.target.closest('[data-zukan]');
    if (z) zukan.open(z.dataset.zukan);
  });
  viewer.onAnatomy = showAnat;

  // カードのつまみ：タップでたたむ・ひろげる。下に滑らせるとたたむ、上に滑らせるとひろげる
  function setMini(on) { sheet.classList.toggle('mini', on); store.set('mini', on); drawLabels(); }
  let gripY = null;
  sheet.addEventListener('pointerdown', (e) => { if (e.target.closest('.grip')) gripY = e.clientY; });
  sheet.addEventListener('pointerup', (e) => {
    if (gripY == null) return;
    const dy = e.clientY - gripY;
    gripY = null;
    if (dy > 30) { setMini(true); e.preventDefault(); } else if (dy < -30) { setMini(false); e.preventDefault(); }
  });

  sheet.addEventListener('input', (e) => { if (e.target.dataset.adm && current) admin.onInput(e.target, current); });

  // ---------------------------------------------------------------- 監修モード
  admin = createAdmin({
    viewer, atlas, mer,
    onChange: () => { if (current && !sheet.hidden) { const y = sheet.scrollTop; renderSheet(); sheet.scrollTop = y; } drawLabels(); },
    select: (id, o) => selectSite(id, o),
    closeSheet,
  });
  $('#adm-entry').addEventListener('click', () => { $('#about').hidden = true; if (admin.active) admin.openPanel(); else admin.login(); });

  // ---------------------------------------------------------------- 検索
  const sbox = $('#search'), sinput = $('#search input'), results = $('#results');
  function openSearch() {
    sbox.hidden = false;
    sinput.value = '';
    renderResults();
    // iPhone ではタップの処理の中ですぐ選ばないとキーボードが出ない
    sinput.focus();
  }
  function closeSearch() { sbox.hidden = true; sinput.blur(); }
  function renderResults() {
    const q = sinput.value.trim();
    if (!q) {
      results.innerHTML = `<li class="hint">穴名・よみ・コードで探せます。<br>例：「ごうこく」「足三里」「LU7」「肺経」「原穴」</li>`;
      return;
    }
    const r = search(index, q);
    results.innerHTML = r.length ? r.map((p) => `
      <li><button data-code="${p.code}">
        <span class="mdot" style="--c:${mer[p.m].color}"></span>
        <span class="r-name">${esc(p.name)}<small>${esc(p.yomi)}</small></span>
        <span class="r-sub">${esc(mer[p.m].short)} ${p.code}${p.tags.length ? '・' + esc(p.tags[0][1]) : ''}</span>
      </button></li>`).join('') : `<li class="hint">「${esc(q)}」に当たる穴はありません</li>`;
  }
  sinput.addEventListener('input', renderResults);
  sinput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const b = results.querySelector('button'); if (b) b.click(); }
    if (e.key === 'Escape') closeSearch();
  });
  results.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-code]');
    if (!b) return;
    closeSearch();
    selectPoint(byCode.get(b.dataset.code));
  });
  $('#btn-search').addEventListener('click', openSearch);
  $('#search .close').addEventListener('click', closeSearch);

  // ---------------------------------------------------------------- 使い方・出典
  const about = $('#about');
  // ---------------------------------------------------------------- 筋肉ずかん・クイズ・メニュー
  const loadMuscles = (() => { let p = null; return () => (p ||= fetch(vurl('data/muscles.json')).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).catch((e) => { p = null; throw e; })); })();
  // 筋を3Dで光らせて寄る（左右とも光らせ、左側に寄る）
  async function showMuscle(m, { focus = true, card = false, lift = false } = {}) {
    if (layerBtns.find((b) => b.classList.contains('on'))?.dataset.l !== 'muscle') setLayer('muscle');
    await viewer.loadLayer('muscle');
    await viewer.loadLayer('bone').catch(() => {});
    const meshes = viewer.meshesNamed('muscle', m.en || []);
    viewer.highlight(meshes, { isolate: true });
    // スマホでは下にカードが出るので、筋を画面の上側へ
    if (focus) viewer.frameMeshes(meshes, { lift: (card || lift) && viewer.width < 760 ? 0.2 : 0 });
    if (card && meshes[0]) {
      const left = meshes.find((o) => /\.l$/.test(o.userData.zname)) || meshes[0];
      await showAnat({ layer: 'muscle', name: left.userData.zname, object: null });
    }
  }
  zukan = createZukan({ load: loadMuscles, show3D: (m) => { closeSheet(); showMuscle(m, { card: true }); } });
  // クイズ中の画面の切り替え（終わったら元にもどす）
  let saved = null;
  quiz = createQuiz({
    atlas, loadMuscles,
    ui: {
      enter() {
        saved = { layer: store.get('layer', 'skin'), filter: viewer.filter, category, names: showNames };
        document.body.classList.add('quizzing');
        if (!sheet.hidden) closeSheet();
        if (!anatBox.hidden) closeAnat();
        viewer.onAnatomy = null;
        setCategory(null, { fit: false });
      },
      leave() {
        document.body.classList.remove('quizzing');
        viewer.setAcuHidden(false);
        viewer.highlight(null);
        viewer.select(null);
        viewer.onAnatomy = showAnat;
        if (saved) { setLayer(saved.layer); setFilter(saved.filter, { fit: false }); if (saved.category) setCategory(saved.category, { fit: false }); }
        viewer.setView('front');
        drawLabels();
      },
      setLayer, setFilter: (m) => setFilter(m, { fit: false }),
      hideAcu: (on) => viewer.setAcuHidden(on),
      clear() { viewer.select(null); viewer.highlight(null); drawLabels(); },
      viewSideFor(p) { viewer.setView(viewer.bestSideFor(new Set([p.code]))); },
      showPoint(p) { viewer.select(viewer.facingSite(p), { fly: true }); drawLabels(); },
      showMuscle: (m, o) => showMuscle(m, { ...o, lift: true }),
    },
  });
  const ICON = {
    zukan: '<svg viewBox="0 0 24 24"><path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 20a3 3 0 0 1 0-6h10" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    quiz: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.5v.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17" r="1.2" fill="currentColor"/></svg>',
    home: '<svg viewBox="0 0 24 24"><rect x="6" y="2.5" width="12" height="19" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8v6M9 11h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 10.5v6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="7.4" r="1.4" fill="currentColor"/></svg>',
  };
  authReady.then((user) => {
    const menu = createMenu({
      user,
      onLogout: () => auth.logout(),
      items: [
        { icon: ICON.zukan, label: '筋肉ずかん', sub: '起始・停止・支配神経・作用', run: () => zukan.open() },
        { icon: ICON.quiz, label: 'クイズ', sub: '経穴・筋肉', run: () => quiz.open() },
        { icon: ICON.home, label: 'ホーム画面に追加', run: showInstallGuide },
        { icon: ICON.info, label: '使い方と出典', run: () => { about.hidden = false; } },
      ],
    });
    $('#btn-menu').addEventListener('click', () => menu.open());
    setTimeout(maybeSuggestInstall, 1500);
  });
  about.addEventListener('click', (e) => { if (e.target === about || e.target.closest('.close')) about.hidden = true; });
  $('#about .src').textContent = `位置のデータ：${atlas.source.dataset} ${atlas.source.version}（doi:${atlas.source.doi}）　データ作成 ${atlas.built}`;
  $('#about .attr').innerHTML = atlas.attribution.map((a) => `<li>${esc(a)}</li>`).join('');

  renderChips();
  const savedCat = store.get('cat', null);
  if (savedCat && (catDef[savedCat] || savedCat === 'goyu')) setCategory(savedCat, { fit: false });

  // ---------------------------------------------------------------- リンク（#LU7、#LU7_L）で開く
  function openHash() {
    const h = decodeURIComponent(location.hash.slice(1)).toUpperCase();
    if (!h) return;
    if (viewer.siteById.has(h)) selectSite(h);
    else if (byCode.has(h)) selectPoint(byCode.get(h));
  }
  window.addEventListener('hashchange', openHash);
  viewer.loadLayer('skin').then(() => setTimeout(openHash, 100), () => {});

  // はじめて開いたときだけ、操作のヒントを出す（触るか 7 秒で消える）
  if (!store.get('hinted', false)) {
    const hint = $('#hint');
    hint.hidden = false;
    const hide = () => { hint.hidden = true; store.set('hinted', true); };
    setTimeout(hide, 7000);
    $('#view').addEventListener('pointerdown', hide, { once: true });
  }

  // iOS でピンチがページの拡大にならないように
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
}

main().catch((err) => {
  console.error(err);
  const p = document.querySelector('#loading p');
  if (p) p.textContent = 'データを読み込めませんでした。通信を確かめて、開き直してください。';
});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
