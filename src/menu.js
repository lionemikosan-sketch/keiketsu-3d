// 左上のメニュー（アカウント・筋肉ずかん・クイズ・ホーム画面に追加・使い方）と、ホーム画面に追加する案内
import { esc, ls, standalone } from './util.js';

// Android の Chrome などは、ホーム画面に追加する窓をアプリから出せる（iPhone はできない）
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });

const ua = navigator.userAgent;
const isAndroid = /Android/.test(ua);
// iPad は Mac のふりをするので、タッチできる Mac を iPad とみなす
const isIOS = /iPhone|iPad|iPod/.test(ua) || (!isAndroid && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const inApp = /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(ua);

export function createMenu({ user, items, onLogout }) {
  const drawer = document.createElement('div');
  drawer.className = 'drawer';
  drawer.hidden = true;
  drawer.innerHTML = `
    <nav class="dr-card" aria-label="メニュー">
      <div class="dr-user"><i>${esc([...(user?.name || '？')][0])}</i><div><b>${esc(user?.name || '')}</b><small>この端末のアカウント</small></div></div>
      <ul>${items.map((it, k) => `<li><button data-k="${k}"><span class="dr-ic">${it.icon}</span>${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</button></li>`).join('')}</ul>
      <button class="dr-logout">ログアウト</button>
    </nav>`;
  document.body.appendChild(drawer);
  drawer.addEventListener('click', (e) => {
    if (e.target === drawer) { close(); return; }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('dr-logout')) { if (confirm('ログアウトしますか？')) onLogout(); return; }
    close();
    items[+b.dataset.k].run();
  });
  function open() { drawer.hidden = false; requestAnimationFrame(() => drawer.classList.add('in')); }
  function close() { drawer.classList.remove('in'); setTimeout(() => { drawer.hidden = true; }, 200); }
  return { open, close };
}

// ホーム画面に追加する案内
export function showInstallGuide() {
  const box = document.createElement('div');
  box.className = 'adm-modal';
  let body;
  if (standalone()) {
    body = '<p>いまは<b>ホーム画面のアイコンから</b>開いています。追加はできています。</p>';
  } else if (inApp) {
    body = `<p>LINE などのアプリの中のブラウザでは、ホーム画面に追加できません。</p>
      <ol class="steps"><li>右上（または右下）の <b>…</b> や共有のボタンを押す</li><li><b>「Safariで開く」</b>（Androidは<b>「ブラウザで開く」</b>）を選ぶ</li><li>開いたページで、もう一度この案内を見る</li></ol>`;
  } else if (isIOS) {
    body = `<ol class="steps">
        <li>画面の下（iPadは右上）の <b>共有ボタン</b> <span class="share-ic" aria-hidden="true"></span> を押す</li>
        <li>下へ動かして <b>「ホーム画面に追加」</b> を押す</li>
        <li>右上の <b>「追加」</b> を押す</li></ol>
      <p class="note">Safari で開いてください（Chrome などでも、最新のiPhoneなら共有ボタンから追加できます）。</p>`;
  } else if (installEvent) {
    body = '<p>下のボタンを押すと、ホーム画面にアイコンを追加します。</p><button class="primary wide" data-install>ホーム画面に追加</button>';
  } else if (isAndroid) {
    body = `<ol class="steps"><li>Chrome の右上の <b>︙</b> を押す</li><li><b>「ホーム画面に追加」</b>（または「アプリをインストール」）を押す</li><li><b>「追加」</b>を押す</li></ol>`;
  } else {
    body = '<p>スマホやiPadで、このページを開いてから使ってください。パソコンでは、Chrome や Edge のアドレス欄の右にあるインストールのボタンでも追加できます。</p>';
  }
  box.innerHTML = `<div class="card">
      <button class="x" aria-label="閉じる">×</button>
      <h2>ホーム画面に追加</h2>
      ${body}
      <p class="note">ホーム画面のアイコンから開くと、アプリのように全画面で使えます。<b>iPhone・iPadでは、アイコンから開いたときに、招待コードとアカウントをもう一度作る</b>必要があります（Safari とアイコンでは保存場所が別になるため）。</p>
    </div>`;
  document.body.appendChild(box);
  box.addEventListener('click', async (e) => {
    if (e.target === box || e.target.closest('.x')) { box.remove(); return; }
    if (e.target.closest('[data-install]') && installEvent) {
      installEvent.prompt();
      await installEvent.userChoice.catch(() => {});
      installEvent = null;
      box.remove();
    }
  });
}

// ログインしたあと1回だけ、ホーム画面に追加できることを知らせる
export function maybeSuggestInstall() {
  if (standalone() || ls.get('acu3d-install-hint', false)) return;
  ls.set('acu3d-install-hint', true);
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = '<span>ホーム画面に追加すると、アプリのように使えます</span><button data-go>やり方</button><button class="x" aria-label="閉じる">×</button>';
  document.body.appendChild(t);
  const bye = () => { t.classList.add('bye'); setTimeout(() => t.remove(), 300); };
  t.querySelector('[data-go]').onclick = () => { bye(); showInstallGuide(); };
  t.querySelector('.x').onclick = bye;
  setTimeout(bye, 12000);
}
