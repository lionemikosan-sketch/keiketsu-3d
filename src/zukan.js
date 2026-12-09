// 筋肉図鑑：部位・群ごとの一覧 → 1つの筋の起始・停止・支配神経・作用。3D の筋とつなぐ
import { esc } from './util.js';

const FIELDS = [['origin', '起始'], ['insertion', '停止'], ['nerve', '支配神経'], ['action', '作用']];
export const MUSCLE_FIELDS = FIELDS;
const kana = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

// 筋の説明（図鑑と、3D で筋をタップしたときのカードの両方で使う）
export function muscleFactsHtml(m) {
  return `<dl class="facts">${FIELDS.map(([k, label]) => `<div><dt>${label}</dt><dd>${esc(m[k])}</dd></div>`).join('')}</dl>`;
}

export function createZukan({ load, show3D }) {
  const box = document.createElement('div');
  box.className = 'panel';
  box.id = 'zukan';
  box.hidden = true;
  box.innerHTML = `
    <div class="p-bar"><button class="p-back" aria-label="もどる" hidden>‹</button><h2>筋肉ずかん</h2><button class="p-close">閉じる</button></div>
    <div class="p-body"></div>`;
  document.body.appendChild(box);
  const body = box.querySelector('.p-body'), back = box.querySelector('.p-back');
  let data = null, region = '', query = '', scrollY = 0, listOrder = [];

  async function ensure() { data ||= await load(); return data; }

  function filtered() {
    const q = kana(query.trim());
    return data.muscles.filter((m) => (!region || m.region === region) &&
      (!q || m.name.includes(q) || m.yomi.includes(q) || (m.sub || '').includes(q) || m.group.includes(q) ||
        FIELDS.some(([k]) => m[k].includes(q))));
  }

  function renderList() {
    back.hidden = true;
    const ms = filtered();
    listOrder = ms;
    const groups = [];
    for (const m of ms) { const g = groups.at(-1); if (g && g.name === m.group && g.region === m.region) g.items.push(m); else groups.push({ name: m.group, region: m.region, items: [m] }); }
    body.innerHTML = `
      <div class="z-tools">
        <input type="search" class="z-q" placeholder="筋の名前・よみ・神経（例：腋窩神経）" value="${esc(query)}" enterkeyhint="search" autocomplete="off">
        <div class="z-regions">${['', ...data.regions].map((r) => `<button data-r="${r}" class="${region === r ? 'on' : ''}">${r || 'すべて'}</button>`).join('')}</div>
      </div>
      ${groups.length ? groups.map((g) => `
        <h3 class="z-group">${esc(g.name)}<small>${esc(g.region)}</small></h3>
        <ul class="z-list">${g.items.map((m) => `<li><button data-id="${m.id}">
          <span class="z-name">${esc(m.name)}<small>${esc(m.yomi)}</small></span>
          ${m.sub ? `<span class="z-sub">${esc(m.sub)}</span>` : ''}
          ${m.en?.length ? '<span class="z-3d">3D</span>' : ''}</button></li>`).join('')}</ul>`).join('')
        : `<p class="z-none">「${esc(query)}」に当たる筋はありません</p>`}
      <p class="z-foot">${esc(data.muscles.length)}筋。授業資料「解剖学まとめ」の表を、教科書（東洋療法学校協会編『解剖学』）の表で確かめて直しています。内容は監修待ちです。</p>`;
    const q = body.querySelector('.z-q');
    q.addEventListener('input', () => { query = q.value; const pos = q.selectionStart; renderList(); const q2 = body.querySelector('.z-q'); q2.focus(); q2.setSelectionRange(pos, pos); });
  }

  function renderDetail(m) {
    back.hidden = false;
    const k = listOrder.indexOf(m);
    const prev = listOrder[k - 1], next = listOrder[k + 1];
    body.innerHTML = `
      <article class="z-detail">
        <p class="z-crumb">${esc(m.region)} › ${esc(m.group)}${m.sub ? ` › ${esc(m.sub)}` : ''}</p>
        <h2>${esc(m.name)}<small>${esc(m.yomi)}</small></h2>
        ${muscleFactsHtml(m)}
        ${m.en?.length ? `<button class="primary wide" data-3d="${m.id}">3Dで見る</button>` : '<p class="z-note">この筋は人体モデルにありません</p>'}
        <div class="z-nav">
          <button data-id="${prev ? prev.id : ''}" ${prev ? '' : 'disabled'}>‹ ${prev ? esc(prev.name) : ''}</button>
          <button data-id="${next ? next.id : ''}" ${next ? '' : 'disabled'}>${next ? esc(next.name) : ''} ›</button>
        </div>
        <div class="z-src">
          <p>教科書：${m.tb === '本文' ? '本文' : esc(m.tb)}${m.src === '補足' ? '（授業資料の表にない筋。教科書から書き足した）' : ''}</p>
          ${m.fix ? `<p><b>授業資料から直した所</b>　${esc(m.fix)}</p>` : ''}
        </div>
      </article>`;
    body.scrollTop = 0;
  }

  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('p-close')) { close(); return; }
    if (b.classList.contains('p-back')) { renderList(); body.scrollTop = scrollY; return; }
    if ('r' in b.dataset) { region = b.dataset.r; renderList(); return; }
    if (b.dataset['3d']) { const m = data.muscles.find((x) => x.id === b.dataset['3d']); close(); show3D(m); return; }
    if (b.dataset.id) {
      if (back.hidden) scrollY = body.scrollTop;
      renderDetail(data.muscles.find((x) => x.id === b.dataset.id));
    }
  });

  async function open(id) {
    await ensure();
    box.hidden = false;
    if (!listOrder.length) listOrder = filtered();
    const m = id && data.muscles.find((x) => x.id === id);
    if (m) { if (!listOrder.includes(m)) { region = ''; query = ''; listOrder = filtered(); } renderDetail(m); } else renderList();
  }
  function close() { box.hidden = true; }

  return {
    open, close, ensure,
    get isOpen() { return !box.hidden; },
    // 人体モデルの英語名（左右の .l .r を除いたもの）から筋を探す
    byEnglish(base) { return data?.muscles.find((m) => m.en?.includes(base)) || null; },
  };
}
