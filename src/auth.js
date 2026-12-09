// はじめの入口：招待コード → アカウント（名前と4桁のログイン番号）
// - すべてこの端末の中だけに保存する（サーバーは使わない）。ほかの端末には引き継がれない
// - 招待コードはソースに置かず、ハッシュだけを持つ。コードは 監修/招待コード.txt
// - ログイン番号もハッシュにして保存する。番号を忘れたら、そのアカウントを消して作り直す
import { cyrb53, esc, ls } from './util.js';

const INVITE_HASH = '1mlma9g3vev';
const K = { invite: 'acu3d-invite', accounts: 'acu3d-accounts', session: 'acu3d-session' };
const inviteHash = (code) => cyrb53('acu3d-invite:' + code, 41);
const pinHash = (id, pin) => cyrb53(`acu3d-pin:${id}:${pin}`, 7);
const LOGO = '<div class="logo" aria-hidden="true"><span></span></div>';

let current = null;
const accounts = () => ls.get(K.accounts, []);
const saveAccounts = (a) => ls.set(K.accounts, a);

export const auth = {
  get user() { return current; },
  // アカウントごとの保存（クイズの成績など）
  load(key, d) { return current ? ls.get(`acu3d-u-${current.id}-${key}`, d) : d; },
  save(key, v) { if (current) ls.set(`acu3d-u-${current.id}-${key}`, v); },
  logout() { ls.del(K.session); current = null; location.reload(); },
};

// 入口を出して、ログインが済んだら resolve する
export function startAuth() {
  const invited = ls.get(K.invite, '') === INVITE_HASH;
  const sid = ls.get(K.session, null);
  const acc = sid && accounts().find((a) => a.id === sid);
  if (invited && acc) { current = acc; return Promise.resolve(acc); }

  const gate = document.createElement('div');
  gate.className = 'gate';
  gate.innerHTML = `<div class="gate-card" role="dialog" aria-modal="true"></div>`;
  document.body.appendChild(gate);
  const card = gate.querySelector('.gate-card');
  let failures = 0, lockUntil = 0;

  return new Promise((resolve) => {
    const done = (a) => {
      current = a;
      ls.set(K.session, a.id);
      gate.classList.add('bye');
      setTimeout(() => gate.remove(), 300);
      resolve(a);
    };
    const focus = (sel) => setTimeout(() => card.querySelector(sel)?.focus(), 50);
    const digits = (el, n) => el.addEventListener('input', () => { el.value = el.value.replace(/\D/g, '').slice(0, n); });

    function invite() {
      card.innerHTML = `${LOGO}<h1>経穴3Dアトラス</h1>
        <form>
          <p>はじめに、配られた<b>招待コード（8桁）</b>を入れてください。</p>
          <label>招待コード<input name="code" type="password" inputmode="numeric" autocomplete="off" maxlength="8" required></label>
          <p class="err" hidden>招待コードがちがいます</p>
          <button class="primary wide" type="submit">次へ</button>
        </form>`;
      const f = card.querySelector('form');
      digits(f.code, 8);
      f.onsubmit = (e) => {
        e.preventDefault();
        if (inviteHash(f.code.value) !== INVITE_HASH) { f.querySelector('.err').hidden = false; f.code.value = ''; f.code.focus(); return; }
        ls.set(K.invite, INVITE_HASH);
        choose();
      };
      focus('input');
    }

    function choose() {
      const list = accounts();
      if (!list.length) { create(true); return; }
      card.innerHTML = `${LOGO}<h1>だれが使いますか？</h1>
        <ul class="acc-list">${list.map((a) => `<li><button data-id="${a.id}"><i>${esc([...a.name][0] || '？')}</i><span>${esc(a.name)}</span></button></li>`).join('')}</ul>
        <button class="ghost wide" data-new>＋ 新しいアカウントを作る</button>`;
      card.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => pin(list.find((a) => a.id === b.dataset.id)); });
      card.querySelector('[data-new]').onclick = () => create(false);
    }

    function create(first) {
      card.innerHTML = `${LOGO}<h1>アカウントを作る</h1>
        <form>
          <p>${first ? 'この端末で使う' : '新しい'}アカウントの名前と、<b>4桁のログイン番号</b>を決めてください。名前と番号は、この端末の中だけに保存します。</p>
          <label>アカウント名<input name="name" maxlength="16" autocomplete="nickname" required></label>
          <label>ログイン番号（4桁）<input name="pin" type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" required></label>
          <label>もう一度（確かめ）<input name="pin2" type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" required></label>
          <p class="err" hidden></p>
          <div class="btns">${first ? '' : '<button type="button" class="ghost" data-back>もどる</button>'}<button class="primary" type="submit">作る</button></div>
        </form>`;
      const f = card.querySelector('form');
      digits(f.pin, 4); digits(f.pin2, 4);
      const err = (t) => { const e = f.querySelector('.err'); e.textContent = t; e.hidden = false; };
      card.querySelector('[data-back]')?.addEventListener('click', choose);
      f.onsubmit = (e) => {
        e.preventDefault();
        const name = f.name.value.trim();
        if (!name) { err('名前を入れてください'); return; }
        if (accounts().some((a) => a.name === name)) { err('同じ名前のアカウントがもうあります'); return; }
        if (!/^\d{4}$/.test(f.pin.value)) { err('ログイン番号は数字4桁です'); return; }
        if (f.pin.value !== f.pin2.value) { err('2回の番号がちがいます'); f.pin2.value = ''; f.pin2.focus(); return; }
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const a = { id, name, pin: pinHash(id, f.pin.value), created: new Date().toISOString().slice(0, 10) };
        if (!saveAccounts([...accounts(), a])) { err('この端末に保存できませんでした（プライベートブラウズでは保存できません）'); return; }
        done(a);
      };
      focus('input');
    }

    function pin(a) {
      card.innerHTML = `${LOGO}<h1>${esc(a.name)} さん</h1>
        <form>
          <label>ログイン番号（4桁）<input name="pin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="4" required></label>
          <p class="err" hidden></p>
          <button class="primary wide" type="submit">ログイン</button>
          <div class="links"><button type="button" data-back>別のアカウント</button><button type="button" data-forgot>番号を忘れたとき</button></div>
        </form>`;
      const f = card.querySelector('form');
      digits(f.pin, 4);
      const err = (t) => { const e = f.querySelector('.err'); e.textContent = t; e.hidden = false; };
      const check = () => {
        if (Date.now() < lockUntil) { err(`まちがいが続いたので、${Math.ceil((lockUntil - Date.now()) / 1000)}秒待ってください`); return; }
        if (pinHash(a.id, f.pin.value) === a.pin) { failures = 0; done(a); return; }
        failures++;
        if (failures >= 5) { lockUntil = Date.now() + 30000; failures = 0; }
        err('番号がちがいます'); f.pin.value = ''; f.pin.focus();
      };
      // 4桁そろったらすぐ確かめる
      f.pin.addEventListener('input', () => { if (f.pin.value.length === 4) check(); });
      f.onsubmit = (e) => { e.preventDefault(); check(); };
      card.querySelector('[data-back]').onclick = choose;
      card.querySelector('[data-forgot]').onclick = () => forgot(a);
      focus('input');
    }

    function forgot(a) {
      card.innerHTML = `${LOGO}<h1>番号を忘れたとき</h1>
        <p>ログイン番号はこの端末の中にしかなく、あとから見ることはできません。<b>「${esc(a.name)}」のアカウントを消して作り直してください</b>。クイズの成績も消えます。</p>
        <div class="btns"><button class="ghost" data-back>もどる</button><button class="danger" data-del>アカウントを消す</button></div>`;
      card.querySelector('[data-back]').onclick = () => pin(a);
      card.querySelector('[data-del]').onclick = () => {
        saveAccounts(accounts().filter((x) => x.id !== a.id));
        try { Object.keys(localStorage).filter((k) => k.startsWith(`acu3d-u-${a.id}-`)).forEach((k) => localStorage.removeItem(k)); } catch { /* なし */ }
        choose();
      };
    }

    if (!invited) invite(); else choose();
  });
}
