// 監修モード（先生用）
// - 8桁の番号で入る（番号はソースに置かず、ハッシュだけ）。番号は 監修/監修モードの番号.txt
// - 位置の判定（未確認・OK・要修正）とメモ、皮膚をタップして位置を直す（反対側は左右対称に）
// - 直した内容はこの端末に下書きとして保存し、「書き出す」でファイルにする
//   → tools/import_review.py で data/review/ に取り込み → npm run build で反映
// 監修モードでもデータそのものは書き換えない。取り込みとビルドの検査を通ったものだけが反映される。

const PIN_HASH = '116uflt3w8g';
const STATUSES = ['未確認', 'OK', '要修正'];
const KEY = 'acu3d-drafts';
const SIDE = { L: '左', R: '右', M: '正中' };

function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const today = () => new Date().toLocaleDateString('sv-SE');
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mirror = (p) => [Math.round(-p[0] * 100) / 100, p[1], p[2]];
const otherSide = (id) => (id.endsWith('_L') ? id.slice(0, -1) + 'R' : id.endsWith('_R') ? id.slice(0, -1) + 'L' : null);

export function createAdmin({ viewer, atlas, mer, onChange, select, closeSheet }) {
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const d = Object.assign({ edits: {}, reviews: {}, by: '' }, load());
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { alert('この端末に保存できませんでした（プライベートブラウズでは保存できません）。書き出してから閉じてください。'); } };
  const byCode = new Map(atlas.points.map((p) => [p.code, p]));
  const siteOf = (id) => viewer.sites[viewer.siteById.get(id)];
  let active = false;
  // 名前がないときは入り直してもらう（記録に監修者の名前を必ず付けるため）
  try { active = sessionStorage.getItem('acu3d-admin') === '1' && !!d.by; } catch { /* なし */ }
  let place = null;   // 位置を直している途中 { siteId, cand, mirror, reason }

  // 下書きの位置（反対側の鏡像を含む）
  function draftMap() {
    const m = new Map();
    for (const [id, e] of Object.entries(d.edits)) m.set(id, e.pos);
    for (const [id, e] of Object.entries(d.edits)) {
      const o = otherSide(id);
      if (e.mirror && o && !d.edits[o]) m.set(o, mirror(e.pos));
    }
    return m;
  }
  function apply() { viewer.setEditMode(active, active ? draftMap() : new Map()); document.body.classList.toggle('admin', active); updateBadge(); onChange(); }

  // ---------------------------------------------------------------- 入る・出る
  const overlay = document.createElement('div');
  overlay.className = 'adm-modal';
  overlay.hidden = true;
  document.body.appendChild(overlay);
  function login() {
    overlay.innerHTML = `
      <form class="card">
        <h2>監修モード</h2>
        <p>鍼灸師の先生が、経穴の位置と取り方を確かめるための画面です。直した内容はこの端末に下書きとして保存され、「書き出す」でファイルにして送っていただきます。</p>
        <label>お名前<input name="by" autocomplete="name" value="${esc(d.by)}" required></label>
        <label>番号（8桁）<input name="pin" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{8}" maxlength="8" required></label>
        <p class="err" hidden>番号がちがいます</p>
        <div class="btns"><button type="button" class="ghost" data-x>やめる</button><button type="submit" class="primary">入る</button></div>
      </form>`;
    overlay.hidden = false;
    const f = overlay.querySelector('form');
    f.by.focus();
    overlay.querySelector('[data-x]').onclick = () => { overlay.hidden = true; };
    f.onsubmit = (e) => {
      e.preventDefault();
      if (cyrb53('acu3d-kanshu:' + f.pin.value, 23) !== PIN_HASH) { f.querySelector('.err').hidden = false; f.pin.value = ''; f.pin.focus(); return; }
      d.by = f.by.value.trim(); save();
      active = true;
      try { sessionStorage.setItem('acu3d-admin', '1'); } catch { /* なし */ }
      overlay.hidden = true;
      viewer.loadLayer('skin').then(apply);
    };
  }
  function logout() {
    active = false;
    try { sessionStorage.removeItem('acu3d-admin'); } catch { /* なし */ }
    stopPlace();
    panel.hidden = true;
    apply();
  }

  // ---------------------------------------------------------------- 上の帯の印と一覧
  const badge = document.createElement('button');
  badge.className = 'adm-badge';
  badge.hidden = true;
  document.querySelector('.top h1').after(badge);
  badge.onclick = () => openPanel();
  function counts() {
    const r = Object.values(d.reviews);
    return { edits: Object.keys(d.edits).length, ok: r.filter((x) => x.coord === 'OK').length, ng: r.filter((x) => x.coord === '要修正').length, notes: r.filter((x) => x.note).length };
  }
  function recordedCodes() {
    return new Set([...Object.keys(d.edits).map((id) => id.replace(/_[LRM]$/, '')), ...Object.keys(d.reviews)]);
  }
  function updateBadge() {
    badge.hidden = !active;
    badge.innerHTML = `監修<b>${recordedCodes().size || ''}</b>`;
  }
  const panel = document.createElement('div');
  panel.className = 'adm-modal';
  panel.hidden = true;
  document.body.appendChild(panel);
  function openPanel() {
    const c = counts();
    const codes = [...recordedCodes()];
    const order = new Map(atlas.points.map((p, i) => [p.code, i]));
    codes.sort((a, b) => order.get(a) - order.get(b));
    const rows = codes.map((code) => {
      const p = byCode.get(code);
      const r = d.reviews[code] || {};
      const eds = Object.entries(d.edits).filter(([id]) => id.startsWith(code + '_'));
      return `<li><button data-go="${code}">
        <span class="mdot" style="--c:${mer[p.m].color}"></span>
        <span class="r-name">${esc(p.name)}<small>${code}</small></span>
        <span class="r-sub">${r.coord && r.coord !== '未確認' ? `位置 ${r.coord}` : ''}${eds.map(([id, e]) => `　位置を修正（${SIDE[id.slice(-1)]}${e.mirror && otherSide(id) ? '・左右とも' : ''}）`).join('')}${r.note ? '　メモ：' + esc(r.note) : ''}</span>
      </button></li>`;
    }).join('');
    panel.innerHTML = `
      <div class="card">
        <button class="x" data-x aria-label="閉じる">×</button>
        <h2>監修の記録</h2>
        <p class="who">監修者：<b>${esc(d.by)}</b>　この端末に下書きとして保存しています</p>
        <div class="stats"><span>位置の修正 <b>${c.edits}</b></span><span>OK <b>${c.ok}</b></span><span>要修正 <b>${c.ng}</b></span><span>メモ <b>${c.notes}</b></span></div>
        <ul class="adm-list">${rows || '<li class="hint">まだ記録はありません。経穴を選ぶと、カードの下に監修の欄が出ます。</li>'}</ul>
        <p class="hint">書き出したファイルを送ってください。取り込むと、アプリのデータに反映されます（取り込むまでは、この端末の監修モードの中だけで見えます）。</p>
        <div class="btns">
          <button class="primary" data-export ${codes.length ? '' : 'disabled'}>書き出す</button>
          <button class="ghost" data-clear ${codes.length ? '' : 'disabled'}>下書きを消す</button>
          <button class="ghost" data-logout>監修モードを終える</button>
        </div>
      </div>`;
    panel.hidden = false;
    panel.querySelector('[data-x]').onclick = () => { panel.hidden = true; };
    panel.onclick = (e) => {
      if (e.target === panel) { panel.hidden = true; return; }
      const go = e.target.closest('[data-go]');
      if (go) { panel.hidden = true; const p = byCode.get(go.dataset.go); const ed = Object.keys(d.edits).find((id) => id.startsWith(p.code + '_')); select(ed || viewer.facingSite(p)); }
    };
    panel.querySelector('[data-export]').onclick = exportFile;
    panel.querySelector('[data-clear]').onclick = () => {
      if (!confirm('この端末の下書き（位置の修正・判定・メモ）をすべて消します。書き出していないものは戻せません。消しますか？')) return;
      d.edits = {}; d.reviews = {}; save(); apply(); openPanel();
    };
    panel.querySelector('[data-logout]').onclick = logout;
  }

  async function exportFile() {
    const now = new Date();
    const stamp = now.toLocaleString('sv-SE').replace(/[-: ]/g, '').slice(0, 12);
    const body = {
      format: 'acu3d-review', version: 1, exported: now.toISOString(), by: d.by, data_built: atlas.built,
      edits: Object.entries(d.edits).map(([id, e]) => ({ id, ...e })),
      reviews: d.reviews,
    };
    const name = `監修_${stamp.slice(0, 8)}_${stamp.slice(8)}_${(d.by || '先生').replace(/[\\/:*?"<>|\s]/g, '')}.json`;
    const blob = new Blob([JSON.stringify(body, null, 1)], { type: 'application/json' });
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: '経穴3Dアトラス 監修の記録' }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------------------------------------------------------------- 解説カードの監修の欄
  function sectionHtml(p, siteId) {
    if (!active) return '';
    const r = d.reviews[p.code] || {};
    const s = siteOf(siteId);
    const e = d.edits[siteId];
    const mirrored = !e && otherSide(siteId) && d.edits[otherSide(siteId)]?.mirror;
    const cur = viewer.sitePos(siteId);
    const moved = dist(cur, s.q);
    const posText = e ? `下書き：元の位置から <b>${moved.toFixed(1)} mm</b> 動かしました${e.mirror && otherSide(siteId) ? '（反対側も左右対称に）' : ''}。経脈の線は、取り込んだあとに引き直します`
      : mirrored ? `下書き：反対側を直したので、こちらも左右対称に動きます（${moved.toFixed(1)} mm）`
        : s.o ? `監修で直した位置です（Acu361 から ${dist(s.q, s.o).toFixed(1)} mm）` : 'Acu361 の位置のままです';
    return `
      <section class="adm">
        <h3>監修 <span>${esc(d.by)}</span></h3>
        <div class="adm-row"><span>位置</span><div class="lr">${STATUSES.map((v) => `<button data-adm="coord" data-v="${v}" class="${(r.coord || '未確認') === v ? 'on' : ''}">${v}</button>`).join('')}</div></div>
        <p class="adm-pos">${posText}</p>
        <div class="adm-btns">
          <button data-adm="place" class="primary">位置を直す</button>
          ${e || mirrored ? `<button data-adm="revert" class="ghost">元に戻す</button>` : ''}
          ${!e && !mirrored && s.o ? `<button data-adm="acu" class="ghost">Acu361 の位置に戻す</button>` : ''}
        </div>
        <label class="adm-note">メモ（根拠・気になる点。取り方の文の直しもここへ）
          <textarea data-adm="note" rows="3" placeholder="例：新版 経絡経穴概論 p.○○ では、もう少し外側">${esc(r.note || '')}</textarea>
        </label>
      </section>`;
  }

  function setReview(code, patch) {
    const r = { coord: '未確認', ...(d.reviews[code] || {}), ...patch, by: d.by, date: today() };
    if (r.coord === '未確認' && !r.note) delete d.reviews[code]; else d.reviews[code] = r;
    save(); updateBadge();
  }

  function handle(btn, current) {
    const code = current.point.code, siteId = current.siteId;
    const a = btn.dataset.adm;
    if (a === 'coord') { setReview(code, { coord: btn.dataset.v }); onChange(); }
    else if (a === 'place') { if (!d.by) { login(); return; } startPlace(siteId); }
    else if (a === 'acu') {
      if (!d.by) { login(); return; }
      const s = siteOf(siteId);
      d.edits[siteId] = { pos: s.o.slice(), mirror: s.side !== 'M', base_pos: s.o, by: d.by, date: today(), reason: 'Acu361 の位置に戻す' };
      const o = otherSide(siteId);
      if (o && d.edits[o]) delete d.edits[o];
      save(); apply();
    }
    else if (a === 'revert') {
      const o = otherSide(siteId);
      if (d.edits[siteId]) delete d.edits[siteId];
      else if (o && d.edits[o]) delete d.edits[o];
      save(); apply();
    }
  }
  function onInput(el, current) {
    if (el.dataset.adm === 'note') setReview(current.point.code, { note: el.value.trim() });
  }

  // ---------------------------------------------------------------- 位置を直す
  const bar = document.createElement('div');
  bar.className = 'placebar';
  bar.hidden = true;
  document.body.appendChild(bar);
  function startPlace(siteId) {
    const s = siteOf(siteId);
    const e = d.edits[siteId];
    place = { siteId, cand: viewer.sitePos(siteId).slice(), mirror: e ? e.mirror !== false : s.side !== 'M', reason: e?.reason || '' };
    viewer.placeMode = true;
    viewer.onSurface = (pos) => { if (pos) { place.cand = pos; renderBar(); } };
    document.body.classList.add('placing');
    renderBar();
  }
  function stopPlace() {
    place = null;
    viewer.placeMode = false;
    viewer.onSurface = null;
    viewer.setMarkers(null, null);
    bar.hidden = true;
    document.body.classList.remove('placing');
  }
  function renderBar() {
    const s = siteOf(place.siteId);
    const p = s.point;
    viewer.setMarkers(place.cand, s.q);
    const dd = dist(place.cand, s.q);
    bar.innerHTML = `
      <div class="pb-head"><b>${esc(p.name)}（${SIDE[s.side]}）の位置を直す</b><span>皮膚をタップして選び、矢印で 1 mm ずつ動かせます</span></div>
      <div class="pb-row">
        <div class="pad">
          <button data-n="0,1" aria-label="上へ">▲</button>
          <button data-n="-1,0" aria-label="左へ">◀</button><button data-n="1,0" aria-label="右へ">▶</button>
          <button data-n="0,-1" aria-label="下へ">▼</button>
        </div>
        <div class="pb-info">
          <p>元の位置（灰色）から <b>${dd.toFixed(1)} mm</b></p>
          ${s.side !== 'M' ? `<label class="chk"><input type="checkbox" data-mirror ${place.mirror ? 'checked' : ''}> 反対側も左右対称に</label>` : ''}
          <input class="reason" placeholder="直した理由（任意）" value="${esc(place.reason)}">
        </div>
      </div>
      <div class="btns"><button class="ghost" data-cancel>やめる</button><button class="primary" data-ok ${dd < 0.05 ? 'disabled' : ''}>この位置にする</button></div>`;
    bar.hidden = false;
  }
  bar.addEventListener('click', (e) => {
    if (!place) return;
    const n = e.target.closest('[data-n]');
    if (n) { const [dx, dy] = n.dataset.n.split(',').map(Number); place.cand = viewer.nudge(place.cand, dx, dy); renderBar(); return; }
    if (e.target.closest('[data-cancel]')) { const id = place.siteId; stopPlace(); select(id, { fly: false }); return; }
    if (e.target.closest('[data-ok]')) {
      const s = siteOf(place.siteId);
      const o = otherSide(place.siteId);
      d.edits[place.siteId] = { pos: place.cand, mirror: !!(place.mirror && o), base_pos: s.o || s.q, by: d.by, date: today(), reason: place.reason };
      // 左右対称にするときは、反対側の別の修正は消す（鏡像で置き換わる）
      if (place.mirror && o && d.edits[o]) delete d.edits[o];
      save();
      const id = place.siteId;
      stopPlace();
      apply();
      select(id, { fly: false });
    }
  });
  bar.addEventListener('change', (e) => { if (place && e.target.matches('[data-mirror]')) place.mirror = e.target.checked; });
  bar.addEventListener('input', (e) => { if (place && e.target.matches('.reason')) place.reason = e.target.value; });

  if (active) viewer.loadLayer('skin').then(apply);
  return { get active() { return active; }, get placing() { return !!place; }, login, sectionHtml, handle, onInput, openPanel };
}
