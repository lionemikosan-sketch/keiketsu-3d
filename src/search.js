// 経穴の検索：漢字・ひらがな・カタカナ・コード（LU7）・経絡名
const VARIANT = { 俞: '兪', 腧: '兪', 溪: '渓', 谿: '渓', 衝: '衝', 冲: '衝', 髎: '髎', 窌: '髎', 缺: '欠', 歴: '歴', 气: '気', 氣: '気', 關: '関', 关: '関', 門: '門', 门: '門', 陰: '陰', 阴: '陰', 陽: '陽', 阳: '陽' };

export function norm(s) {
  return (s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/./g, (c) => VARIANT[c] || c)
    .replace(/[\s・,，、。()（）\-ー_]/g, '');
}

export function buildIndex(atlas) {
  const mer = Object.fromEntries(atlas.meridians.map((m) => [m.id, m]));
  return atlas.points.map((p, order) => ({
    p, order,
    name: norm(p.name),
    yomi: norm(p.yomi),
    yomiNoNo: norm(p.yomi).replace(/の/g, ''),
    code: p.code.toLowerCase(),
    mer: [norm(mer[p.m].name), norm(mer[p.m].short), norm(mer[p.m].yomi)],
    tags: p.tags.map(([, l]) => norm(l)),
  }));
}

export function search(index, q, limit = 60) {
  const s = norm(q);
  if (!s) return [];
  const sNoNo = s.replace(/の/g, '');
  const out = [];
  for (const it of index) {
    let sc = 0;
    if (it.code === s) sc = 120;
    else if (it.name === s) sc = 110;
    else if (it.name.startsWith(s)) sc = 90;
    else if (it.yomi.startsWith(s) || (sNoNo && it.yomiNoNo.startsWith(sNoNo))) sc = 85;
    else if (/^[a-z]+\d*$/.test(s) && it.code.startsWith(s)) sc = 70;
    else if (it.name.includes(s)) sc = 60;
    else if (it.yomi.includes(s) || (sNoNo.length > 1 && it.yomiNoNo.includes(sNoNo))) sc = 50;
    else if (it.mer.some((m) => m === s || (s.length > 1 && m.startsWith(s)))) sc = 30;
    else if (s.length > 1 && it.tags.some((t) => t.includes(s))) sc = 25;
    if (sc) out.push({ sc, it });
  }
  out.sort((a, b) => b.sc - a.sc || a.it.order - b.it.order);
  return out.slice(0, limit).map((r) => r.it.p);
}
