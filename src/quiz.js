// クイズ：経穴（3Dで場所あて・この点は？・何経？・要穴）と筋肉（起始・停止・支配神経・作用・逆引き・3Dでこの筋は？）
// 成績はアカウントごとにこの端末へ保存する（auth.load / auth.save）
import { esc, shuffle, pickOne } from './util.js';
import { MUSCLE_FIELDS, muscleFactsHtml } from './zukan.js';
import { auth } from './auth.js';

const FIELD = Object.fromEntries(MUSCLE_FIELDS);
const PT_MODES = [
  ['tap', '場所あて', '名前を見て、3Dの体で点をタップ', true],
  ['name', 'この点は？', '光っている点の名前を選ぶ', true],
  ['mer', '何経？', '経穴の名前から経脈を選ぶ'],
  ['cat', '要穴', '原穴・絡穴・募穴・五兪穴などを選ぶ'],
];
const MU_MODES = [
  ['nerve', '支配神経', '筋の名前から支配神経を選ぶ'],
  ['origin', '起始', '筋の名前から起始を選ぶ'],
  ['insertion', '停止', '筋の名前から停止を選ぶ'],
  ['action', '作用', '筋の名前から作用を選ぶ'],
  ['mix', 'まぜる', '起始・停止・支配神経・作用をまぜて出す'],
  ['rev', '逆引き', '支配神経・起始・停止から筋を選ぶ'],
  ['3d', 'この筋は？', '3Dで光っている筋の名前を選ぶ', true],
];
// 経脈ごとに1つずつある要穴（質問は「肺経の原穴は？」）
const PER_MER = ['sei', 'ei', 'yu', 'kei', 'go', 'gen', 'raku', 'geki'];
// 名前に臓腑や奇経が付く要穴（質問は「募穴（肺）は？」）
const LABELED = ['bo', 'gego', 'hachie', 'hachimyaku', 'siso', 'raku', 'geki'];

export function createQuiz({ atlas, loadMuscles, ui }) {
  const mer = Object.fromEntries(atlas.meridians.map((m) => [m.id, m]));
  const catLabel = Object.fromEntries(atlas.categories.map((c) => [c.id, c.label]));
  let muscles = null;
  const opt = Object.assign({ kind: 'pt', ptMode: 'tap', muMode: 'nerve', ptRange: '', muRange: '', order: 'rand', count: 10 }, auth.load('quiz-opt', {}));
  let run = null;   // 出題中 { items, k, ok, wrong[], answered, kind, mode }
  let labelMode = 'all';   // 'all'：ふつう、'none'：名前を出さない、'sel'：選んだ点だけ

  // ---------------------------------------------------------------- 画面
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.id = 'quiz';
  panel.hidden = true;
  panel.innerHTML = `<div class="p-bar"><span></span><h2>クイズ</h2><button class="p-close">閉じる</button></div><div class="p-body"></div>`;
  document.body.appendChild(panel);
  const pbody = panel.querySelector('.p-body');
  const card = document.createElement('section');
  card.className = 'qcard';
  card.hidden = true;
  card.setAttribute('aria-live', 'polite');
  document.body.appendChild(card);

  const rec = () => Object.assign({ history: [], wrong: {} }, auth.load('quiz', {}));
  const saveRec = (r) => auth.save('quiz', r);
  const saveOpt = () => auth.save('quiz-opt', opt);

  function renderSetup() {
    const modes = opt.kind === 'pt' ? PT_MODES : MU_MODES;
    const mode = opt.kind === 'pt' ? opt.ptMode : opt.muMode;
    const ranges = opt.kind === 'pt'
      ? [['', 'すべて'], ...atlas.meridians.map((m) => [m.id, m.short])]
      : [['', 'すべて'], ...(muscles?.regions || ['体幹', '上肢', '下肢', '頭頸部']).map((r) => [r, r])];
    const range = opt.kind === 'pt' ? opt.ptRange : opt.muRange;
    const r = rec();
    const nWrong = Object.keys(r.wrong).filter((k) => k.startsWith(opt.kind === 'pt' ? 'pt:' : 'mu:')).length;
    pbody.innerHTML = `
      <div class="q-setup">
        <div class="q-kind">${[['pt', '経穴クイズ'], ['mu', '筋肉クイズ']].map(([k, t]) => `<button data-kind="${k}" class="${opt.kind === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <h3>問題の種類</h3>
        <div class="q-modes">${modes.map(([id, t, d, is3d]) => `<button data-mode="${id}" class="${mode === id ? 'on' : ''}"><b>${t}${is3d ? '<i>3D</i>' : ''}</b><small>${d}</small></button>`).join('')}</div>
        <h3>${opt.kind === 'pt' ? '経脈' : '部位'}</h3>
        <div class="q-chips">${ranges.map(([id, t]) => `<button data-range="${id}" class="${range === id ? 'on' : ''}">${esc(t)}</button>`).join('')}</div>
        <h3>出し方</h3>
        <div class="q-chips">
          <button data-order="rand" class="${opt.order === 'rand' ? 'on' : ''}">ランダム</button>
          <button data-order="wrong" class="${opt.order === 'wrong' ? 'on' : ''}" ${nWrong ? '' : 'disabled'}>まちがえた問題から（${nWrong}）</button>
        </div>
        <h3>問題数</h3>
        <div class="q-chips">${[10, 20].map((n) => `<button data-count="${n}" class="${opt.count === n ? 'on' : ''}">${n}問</button>`).join('')}</div>
        <button class="primary wide q-start">はじめる</button>
        <h3>${esc(auth.user?.name || '')} さんの成績</h3>
        ${historyHtml(r)}
      </div>`;
  }

  function historyHtml(r) {
    if (!r.history.length) return '<p class="q-empty">まだありません。</p>';
    const name = (h) => (h.kind === 'pt' ? PT_MODES : MU_MODES).find(([id]) => id === h.mode)?.[1] || h.mode;
    return `<ul class="q-hist">${r.history.slice(0, 12).map((h) => `<li><span>${esc(h.date)}</span><span>${h.kind === 'pt' ? '経穴' : '筋肉'}・${esc(name(h))}${h.range ? `（${esc(h.range)}）` : ''}</span><b>${h.ok}/${h.n}</b></li>`).join('')}</ul>`;
  }

  panel.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.classList.contains('p-close')) { panel.hidden = true; return; }
    if (b.dataset.kind) { opt.kind = b.dataset.kind; if (opt.kind === 'mu') muscles ||= await loadMuscles(); }
    else if (b.dataset.mode) opt[opt.kind === 'pt' ? 'ptMode' : 'muMode'] = b.dataset.mode;
    else if ('range' in b.dataset) opt[opt.kind === 'pt' ? 'ptRange' : 'muRange'] = b.dataset.range;
    else if (b.dataset.order) opt.order = b.dataset.order;
    else if (b.dataset.count) opt.count = +b.dataset.count;
    else if (b.classList.contains('q-start')) { saveOpt(); start(); return; }
    saveOpt();
    renderSetup();
  });

  async function open() {
    if (opt.kind === 'mu') muscles ||= await loadMuscles();
    renderSetup();
    panel.hidden = false;
  }

  // ---------------------------------------------------------------- 問題を作る
  // まちがいの記録のキー
  const keyOf = (q) => q.key;

  function pointPool() { return atlas.points.filter((p) => !opt.ptRange || p.m === opt.ptRange); }
  function musclePool() { return muscles.muscles.filter((m) => !opt.muRange || m.region === opt.muRange); }

  // 近いもの（同じ筋群、同じ部位）から順に並べた候補
  function tiers(m, pool) {
    const g = [], r = [], o = [];
    for (const x of shuffle(pool)) { if (x === m) continue; (x.group === m.group ? g : x.region === m.region ? r : o).push(x); }
    return [...g, ...r, ...o];
  }
  // 正解と重ならない選択肢を、候補の並び順に n 個（同じ文字列や、片方がもう片方を含むものは外す）
  function distinct(cands, n, val, correct) {
    const out = [], seen = new Set([correct]);
    const split = (v) => /は.+、/.test(v);
    // 1回目：「浅頭は〜、深頭は〜」のような分けた書き方は、正解も同じ形のときだけ（形で答えがわかってしまうため）
    // 2回目：足りなければ形は問わない
    for (const strict of [true, false]) {
      for (const c of cands) {
        if (out.length >= n) return out;
        const v = val(c);
        if (!v || seen.has(v) || v.includes(correct) || correct.includes(v)) continue;
        if (strict && split(v) !== split(correct)) continue;
        seen.add(v); out.push(c);
      }
    }
    return out;
  }

  function makePoint(mode, p) {
    const m = mer[p.m];
    if (mode === 'tap') return { key: `pt:tap:${p.code}`, kind: 'tap', p, text: `<b>${esc(p.name)}</b><small>${esc(p.yomi)}・${esc(m.short)}</small>はどこ？`, hint: '3Dの体で点をタップ（回す・拡大もできます）' };
    if (mode === 'name') {
      const same = atlas.points.filter((x) => x.m === p.m && x !== p).sort((a, b) => Math.abs(a.i - p.i) - Math.abs(b.i - p.i));
      const ds = shuffle(same.slice(0, 6)).slice(0, 3);
      if (ds.length < 3) ds.push(...shuffle(atlas.points.filter((x) => x !== p && !ds.includes(x))).slice(0, 3 - ds.length));
      return { key: `pt:name:${p.code}`, kind: 'choice', p, show: p, text: '光っている点は？', hint: `${m.name}`, choices: shuffle([p, ...ds]).map((x) => ({ t: x.name, s: x.yomi, ok: x === p })) };
    }
    if (mode === 'mer') {
      const ds = shuffle(atlas.meridians.filter((x) => x.id !== p.m)).slice(0, 3);
      return { key: `pt:mer:${p.code}`, kind: 'choice', p, text: `<b>${esc(p.name)}</b><small>${esc(p.yomi)}</small>は何経？`, choices: shuffle([m, ...ds]).map((x) => ({ t: x.name, ok: x === m })) };
    }
    return null;
  }

  // 要穴の問題を全部作る（範囲の経脈でしぼる）
  function catItems() {
    const out = [];
    for (const p of atlas.points) {
      for (const [c, label] of p.tags) {
        if (opt.ptRange && p.m !== opt.ptRange) continue;
        const plain = label === catLabel[c] || /^(井|滎|兪|経|合)[木火土金水]穴$/.test(label);
        if (PER_MER.includes(c) && plain) {
          const m = mer[p.m];
          let ds = shuffle(atlas.points.filter((x) => x.m === p.m && x !== p && !x.tags.some(([cc]) => cc === c)));
          // ほかの要穴を先に（まぎらわしいものを選択肢に）
          ds = [...ds.filter((x) => x.tags.length), ...ds.filter((x) => !x.tags.length)].slice(0, 3);
          if (ds.length < 3) continue;
          out.push({ key: `pt:cat:${c}:${p.m}`, kind: 'choice', p, text: `<b>${esc(m.short)}</b>の<b>${esc(catLabel[c])}</b>は？`, choices: shuffle([p, ...ds]).map((x) => ({ t: x.name, s: x.yomi, ok: x === p })), note: label !== catLabel[c] ? label : '' });
        } else if (LABELED.includes(c) && !plain) {
          const others = atlas.points.filter((x) => x !== p && x.tags.some(([cc]) => cc === c));
          const ds = shuffle(others).slice(0, 3);
          if (ds.length < 3) ds.push(...shuffle(atlas.points.filter((x) => x !== p && !ds.includes(x) && x.tags.length)).slice(0, 3 - ds.length));
          out.push({ key: `pt:cat:${label}`, kind: 'choice', p, text: `<b>${esc(label)}</b>は？`, choices: shuffle([p, ...ds]).map((x) => ({ t: x.name, s: x.yomi, ok: x === p })) });
        }
      }
    }
    return out;
  }

  function makeMuscle(mode, m) {
    const pool = muscles.muscles;
    if (mode === '3d') {
      const ds = distinct(tiers(m, pool.filter((x) => x.en?.length)), 3, (x) => x.name, m.name);
      return { key: `mu:3d:${m.id}`, kind: 'choice', m, show3d: m, text: '光っている筋は？', hint: '3Dで回して形を見てください', choices: shuffle([m, ...ds]).map((x) => ({ t: x.name, ok: x === m })) };
    }
    if (mode === 'rev') {
      const f = pickOne(['nerve', 'origin', 'insertion']);
      const ds = distinct(tiers(m, pool), 3, (x) => x[f], m[f]);
      return { key: `mu:rev:${f}:${m.id}`, kind: 'choice', m, text: `${FIELD[f]}が<b>「${esc(m[f])}」</b>の筋は？`, choices: shuffle([m, ...ds]).map((x) => ({ t: x.name, ok: x === m })) };
    }
    const f = mode === 'mix' ? pickOne(['origin', 'insertion', 'nerve', 'action']) : mode;
    const ds = distinct(tiers(m, pool), 3, (x) => x[f], m[f]);
    return { key: `mu:${f}:${m.id}`, kind: 'choice', m, text: `<b>${esc(m.name)}</b>の<b>${FIELD[f]}</b>は？`, choices: shuffle([m, ...ds]).map((x) => ({ t: x[f], ok: x === m })) };
  }

  function buildItems() {
    const n = opt.count;
    const wrong = rec().wrong;
    let items = [];
    if (opt.kind === 'pt') {
      if (opt.ptMode === 'cat') items = catItems();
      else items = pointPool().map((p) => makePoint(opt.ptMode, p));
    } else {
      let pool = musclePool();
      if (opt.muMode === '3d') pool = pool.filter((m) => m.en?.length);
      items = pool.map((m) => makeMuscle(opt.muMode, m));
    }
    items = shuffle(items.filter(Boolean));
    if (opt.order === 'wrong') {
      // まちがえた回数の多い順。足りなければ、まちがえた問題と同じものだけで終わる
      const w = (q) => wrongCount(wrong, q);
      items = items.filter((q) => w(q) > 0).sort((a, b) => w(b) - w(a));
    }
    return items.slice(0, n);
  }
  // まちがいの記録は問題の種類まで含むキーで持つ。「まぜる」で出した問題も、同じ筋・同じ項目なら同じキー
  function wrongCount(wrong, q) {
    if (opt.kind === 'mu' && opt.muMode === 'mix') return Object.entries(wrong).filter(([k]) => k.startsWith('mu:') && k.endsWith(':' + q.m.id) && !k.startsWith('mu:rev') && !k.startsWith('mu:3d')).reduce((s, [, v]) => s + v, 0);
    if (opt.kind === 'mu' && opt.muMode === 'rev') return Object.entries(wrong).filter(([k]) => k.startsWith('mu:rev:') && k.endsWith(':' + q.m.id)).reduce((s, [, v]) => s + v, 0);
    return wrong[keyOf(q)] || 0;
  }

  // ---------------------------------------------------------------- 出題
  function start(items) {
    items ||= buildItems();
    if (!items.length) { alert(opt.order === 'wrong' ? 'まちがえた問題はありません。' : '出せる問題がありません。範囲を広げてください。'); return; }
    panel.hidden = true;
    run = { items, k: 0, ok: 0, wrongs: [], kind: opt.kind, mode: opt.kind === 'pt' ? opt.ptMode : opt.muMode, range: opt.kind === 'pt' ? (opt.ptRange ? mer[opt.ptRange].short : '') : opt.muRange };
    ui.enter();
    if (run.kind === 'pt') { ui.setLayer('skin'); ui.setFilter(opt.ptRange || null); }
    ui.hideAcu(run.kind === 'mu');
    ask();
  }

  async function ask() {
    const q = run.items[run.k];
    run.answered = false;
    labelMode = 'none';
    ui.clear();
    if (q.kind === 'tap') ui.viewSideFor(q.p);
    if (q.show) ui.showPoint(q.show, false);
    if (q.show3d) await ui.showMuscle(q.show3d, { focus: true });
    renderCard();
  }

  function renderCard(result) {
    const q = run.items[run.k];
    const head = `<div class="q-head"><span class="q-prog">${run.k + 1} / ${run.items.length}</span><span class="q-score">正解 ${run.ok}</span><button class="x" data-q="quit" aria-label="クイズをやめる">×</button></div>`;
    let html = `<p class="q-text">${q.text}</p>${q.hint && !result ? `<p class="q-hint">${esc(q.hint)}</p>` : ''}`;
    if (q.kind === 'choice') {
      html += `<div class="q-choices">${q.choices.map((c, i) => {
        const cls = result ? (c.ok ? 'ok' : result.pick === i ? 'ng' : 'dim') : '';
        return `<button data-c="${i}" class="${cls}" ${result ? 'disabled' : ''}>${esc(c.t)}${c.s ? `<small>${esc(c.s)}</small>` : ''}</button>`;
      }).join('')}</div>`;
    } else if (!result) {
      html += `<div class="q-tapbar"><button class="ghost" data-q="giveup">わからない（答えを見る）</button></div>`;
    }
    if (result) {
      html += `<div class="q-result ${result.ok ? 'ok' : 'ng'}"><b>${result.ok ? '正解！' : result.giveup ? '答え' : 'ざんねん'}</b>${result.msg ? `<span>${result.msg}</span>` : ''}</div>`;
      html += explain(q);
      html += `<div class="btns">${q.m && !q.show3d && q.m.en?.length ? '<button class="ghost" data-q="see3d">3Dで見る</button>' : ''}<button class="primary" data-q="next">${run.k + 1 < run.items.length ? '次へ' : '結果を見る'}</button></div>`;
    }
    card.innerHTML = head + html;
    card.hidden = false;
    card.scrollTop = 0;
  }

  function explain(q) {
    if (q.p) {
      const p = q.p;
      return `<div class="q-explain"><p><b>${esc(p.name)}</b>（${esc(p.yomi)}）${esc(mer[p.m].short)} ${p.code}${q.note ? `・${esc(q.note)}` : ''}</p><p>${esc(p.loc)}</p></div>`;
    }
    const m = q.m;
    return `<div class="q-explain"><p><b>${esc(m.name)}</b>（${esc(m.yomi)}）${esc(m.region)}・${esc(m.group)}</p>${muscleFactsHtml(m)}</div>`;
  }

  function answer(ok, extra = {}) {
    if (run.answered) return;
    run.answered = true;
    const q = run.items[run.k];
    if (ok) run.ok++; else run.wrongs.push(q);
    // 記録：まちがえたら数を足す。正解したら1つ減らす
    const r = rec();
    const k = keyOf(q);
    if (ok) { if (r.wrong[k]) { r.wrong[k]--; if (!r.wrong[k]) delete r.wrong[k]; } } else r.wrong[k] = (r.wrong[k] || 0) + 1;
    saveRec(r);
    // 答えの点を見せる
    if (q.p) { labelMode = 'sel'; ui.showPoint(q.p, true); }
    renderCard({ ok, ...extra });
  }

  card.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || !run) return;
    const q = run.items[run.k];
    if (b.dataset.c != null) { const i = +b.dataset.c; answer(q.choices[i].ok, { pick: i }); return; }
    const a = b.dataset.q;
    if (a === 'quit') { if (run.answered || confirm('クイズをやめますか？（ここまでの記録は残ります）')) finish(true); return; }
    if (a === 'giveup') { answer(false, { giveup: true }); return; }
    if (a === 'see3d') { ui.showMuscle(q.m, { focus: true }); return; }
    if (a === 'next') { run.k++; if (run.k < run.items.length) ask(); else finish(false); return; }
    if (a === 'again') { const items = run.again === 'wrong' ? run.wrongs : null; start(items ? shuffle(items) : null); return; }
    if (a === 'retry') { start(shuffle(run.lastWrongs)); return; }
    if (a === 'setup') { close(); open(); return; }
    if (a === 'close') { close(); }
  });

  // 3Dの点をタップしたとき（場所あてのときだけ使う）。使ったら true
  function onTap(siteId, site) {
    if (!run) return false;
    const q = run.items[run.k];
    if (q.kind !== 'tap' || run.answered) return true;   // クイズ中は点の説明カードを開かない
    if (!site) return true;
    const ok = site.point.code === q.p.code;
    const msg = ok ? '' : `タップしたのは「${esc(site.point.name)}」（${esc(mer[site.point.m].short)}）`;
    answer(ok, { msg });
    return true;
  }

  function finish(quit) {
    // 最後まで答えたときは run.k が問題数まで進んでいる
    const done = quit ? run.k + (run.answered ? 1 : 0) : run.items.length;
    if (done > 0) {
      const r = rec();
      r.history.unshift({ date: new Date().toLocaleDateString('sv-SE'), kind: run.kind, mode: run.mode, range: run.range, n: done, ok: run.ok });
      r.history = r.history.slice(0, 50);
      saveRec(r);
    }
    if (quit) { close(); return; }
    const pct = Math.round(run.ok / run.items.length * 100);
    run.lastWrongs = run.wrongs.slice();
    card.innerHTML = `
      <div class="q-head"><span class="q-prog">結果</span><span class="q-score"></span><button class="x" data-q="close" aria-label="閉じる">×</button></div>
      <div class="q-final"><b>${run.ok}</b> / ${run.items.length} 問 正解<small>${pct}%</small></div>
      ${run.wrongs.length ? `<h4>まちがえた問題</h4><ul class="q-wrongs">${run.wrongs.map((q) => `<li>${q.text.replace(/<small>.*?<\/small>/g, '')} → <b>${esc(q.kind === 'tap' ? q.p.name : q.choices.find((c) => c.ok).t)}</b></li>`).join('')}</ul>` : '<p class="q-perfect">全問正解です！</p>'}
      <div class="btns">${run.wrongs.length ? '<button class="ghost" data-q="retry">まちがえた問題だけ</button>' : ''}<button class="ghost" data-q="setup">種類を変える</button><button class="primary" data-q="again">もう一度</button></div>`;
    labelMode = 'all';
    ui.clear();
  }

  function close() {
    run = null;
    card.hidden = true;
    labelMode = 'all';
    ui.leave();
  }

  return {
    open, onTap,
    get active() { return !!run; },
    get labelMode() { return run ? labelMode : 'all'; },
  };
}
