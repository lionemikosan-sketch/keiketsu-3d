// いくつかの画面で使う小さな道具

// 番号や招待コードをそのままソースに置かないためのハッシュ（cyrb53）。
// 暗号としての強さはない：公開ページのソースは誰でも読めるので、8桁や4桁は総当たりで分かってしまう。
// 「知らない人がうっかり入れない」ための鍵で、秘密を守る鍵ではない。
export function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// この端末の保存場所（localStorage）。保存できない端末（プライベートブラウズなど）でも動くようにする
export const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* なし */ } },
};

export function shuffle(a) {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
  return b;
}
export const pickOne = (a) => a[Math.floor(Math.random() * a.length)];

// ホーム画面のアイコンから開いているか
export const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
