#!/usr/bin/env python3
"""経穴データの統合と検査。

  python3 tools/build.py            検査して data/build/points-ja.json を作る
  python3 tools/build.py --check    検査だけ（ファイルは書かない）

入力（どれも原本。build/ の出力は直さない）
  data/acu361/          Acu361 1.0.1 の配布物そのまま（位置・経脈の線・皮膚）
  data/ja/names.json    日本語の穴名と読み
  data/ja/classes.json  要穴の分類
  data/ja/torikata.json 取り方・おもな効果
  data/review/overrides.json  監修で直した位置
  data/review/review.json     監修の記録（監修表 Excel から取り込む）

検査で FAIL が1つでもあれば、出力を書かずに終了コード1で止まる。WARN は止めない。
numpy を使う（皮膚の上にあるかの検査）。
"""
import hashlib
import json
import sys
from datetime import date
from pathlib import Path

import numpy as np

from lines import apply_routes, regenerate
from meshlib import Mesh, read_glb

ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "data"
CHECK_ONLY = "--check" in sys.argv

# 簡体字（Acu361 の name_zh）→ 日本の字体。2026-11-30 に361穴すべての組を目で確かめて固定した。
# 名前が違うと検査で止まる。Acu361 が更新されて新しい組が出たら、確かめてからここに足す。
ZH2JA = dict(zip(
    "仓仆兑兔俞处劳厌厉营孙宫昆仑带归库强后复悬户扬攒荣极机缺步历气泽渊溪涌满沟浆泺渎犊玑环哑窗窍窦筑丝经结络维纲缩听脉脑肾肠临舍华盖藏冲丰贞宾车辄辅边乡厘钟长门间关阙陷阴阳际隐云灵顶颊头颔囟颅颧风飞养鬓鱼鸠龈",
    "倉僕兌兎兪処労厭厲営孫宮崑崙帯帰庫強後復懸戸揚攅栄極機欠歩歴気沢淵渓湧満溝漿濼瀆犢璣環瘂窓竅竇築糸経結絡維綱縮聴脈脳腎腸臨舎華蓋蔵衝豊貞賓車輒輔辺郷釐鍾長門間関闕陥陰陽際隠雲霊頂頬頭頷顖顱顴風飛養鬢魚鳩齦",
))
# 字の置き換えでは合わない、日本と中国で名前そのものが違う穴
NAME_ALIAS = {"LI19": ("口禾髎", "禾髎"), "TE22": ("耳和髎", "和髎")}

# 分類ごとの件数（教科書の要穴表どおり）
CLASS_COUNT = {"sei": 12, "ei": 12, "yu": 12, "kei": 12, "go": 12, "gen": 12, "raku": 15, "geki": 16,
               "bo": 12, "haiyu": 12, "hachie": 8, "hachimyaku": 8, "gego": 6, "siso": 4}
TWELVE = ["LU", "LI", "ST", "SP", "HT", "SI", "BL", "KI", "PC", "TE", "GB", "LR"]
SIDE_JA = {"L": "左", "R": "右", "M": "正中"}

ON_SKIN_MM = 0.5      # 位置は皮膚からこの距離以内
MIDLINE_MM = 2.0      # 正中の穴は x がこの範囲
MIRROR_MM = 0.05      # 左右の鏡像のずれ

fails, warns = [], []
def FAIL(msg): fails.append(msg)
def WARN(msg): warns.append(msg)
def load(p): return json.loads((D / p).read_text(encoding="utf-8"))


# ---------------------------------------------------------------- 入力
src = load("acu361/SOURCE.json")
manifest = load("acu361/manifest.json")
acu = load("acu361/points.json")
mer_lines = load("acu361/meridians.json")
names = load("ja/names.json")
classes = load("ja/classes.json")
tori = load("ja/torikata.json")
overrides = load("review/overrides.json")
review = load("review/review.json")

# 1. 写した Acu361 のファイルが配布物と同じか
for f in manifest["files"]:
    local = D / "acu361" / f["path"].removeprefix("data/")
    if not local.exists():
        continue
    if hashlib.sha256(local.read_bytes()).hexdigest() != f["sha256"]:
        FAIL(f"Acu361 のファイルが配布物と違う（書き換えられている）: {local.relative_to(ROOT)}")
if acu["version"] != src["version"]:
    FAIL(f"Acu361 の版が SOURCE.json と違う: {acu['version']} / {src['version']}")

# 2. 数
pts = acu["points"]
by_id = {p["id"]: p for p in pts}
codes = {}
for p in pts:
    codes.setdefault(p["code"], []).append(p)
if len(codes) != 361 or len(pts) != 670:
    FAIL(f"穴の数が違う: コード {len(codes)}（361のはず）、点 {len(pts)}（670のはず）")
for m in names["meridians"]:
    n_acu = sum(1 for c in codes if codes[c][0]["meridian"] == m["id"])
    if n_acu != m["count"]:
        FAIL(f"{m['name']} の穴数が違う: 日本語 {m['count']}、Acu361 {n_acu}")

# 3. 日本語名と Acu361 の名前の対応
ja = {p["code"]: p for p in names["points"]}
if set(ja) != set(codes):
    FAIL(f"コードの組が違う: 日本語だけ {sorted(set(ja) - set(codes))}、Acu361だけ {sorted(set(codes) - set(ja))}")
seen_names = {}
for c, p in ja.items():
    if p["name"] in seen_names:
        FAIL(f"同じ穴名が2つ: {p['name']}（{seen_names[p['name']]} と {c}）")
    seen_names[p["name"]] = c
    if c not in codes:
        continue
    zh = codes[c][0]["name_zh"]
    if c in NAME_ALIAS:
        ok = NAME_ALIAS[c] == (zh, p["name"])
    else:
        ok = "".join(ZH2JA.get(ch, ch) for ch in zh) == p["name"]
    if not ok:
        FAIL(f"{c} の名前が対応しない: 日本語「{p['name']}」、Acu361「{zh}」（番号のずれか、新しい字体の組）")
    if not p.get("yomi"):
        FAIL(f"{c} {p['name']} の読みがない")

# 4. 要穴の分類
cats = {c["id"]: c for c in classes["categories"]}
tags = {c: [] for c in codes}
for cid, need in CLASS_COUNT.items():
    mem = classes["members"].get(cid, [])
    if len(mem) != need:
        FAIL(f"{cats[cid]['label']} の数が {len(mem)}（{need} のはず）")
    cs = [m["code"] for m in mem]
    if len(set(cs)) != len(cs):
        FAIL(f"{cats[cid]['label']} に同じ穴が2回")
    for m in mem:
        if m["code"] not in codes:
            FAIL(f"{cats[cid]['label']} のコードがない: {m['code']}")
            continue
        label = cats[cid]["label"]
        if "gogyo" in m:
            label = label[0] + m["gogyo"] + "穴"
        for key in ("note", "organ", "kind", "vessel", "area"):
            if m.get(key):
                label += f"（{m[key]}）"
        tags[m["code"]].append({"cat": cid, "label": label})
    if cid in ("sei", "ei", "yu", "kei", "go", "gen"):
        mers = sorted(c.rstrip("0123456789") for c in cs)
        if mers != sorted(TWELVE):
            FAIL(f"{cats[cid]['label']} が十二経に1つずつになっていない: {mers}")
for m in classes["members"].get("haiyu", []):
    if not m["code"].startswith("BL"):
        FAIL(f"背部兪穴が膀胱経にない: {m['code']}")

# 5. 取り方
for c in codes:
    t = tori["points"].get(c)
    if not t or not t.get("location"):
        FAIL(f"{c} の取り方がない")

# 5b. 骨度の物差し（端の目印の決め方）
rul_ja = load("ja/rulers.json")
acu_lm = load("acu361/rulers.json")["landmarks"]
_b = (D / "acu361/body/bone.glb").read_bytes()
_jl = int.from_bytes(_b[12:16], "little")
bone_nodes = {n["name"] for n in json.loads(_b[20:20 + _jl])["nodes"]}
for lid, lm in rul_ja["landmarks"].items():
    rule = lm["rule"]
    t = rule.get("type")
    if t == "acu361":
        if rule["id"] not in acu_lm and f"{rule['id']}_L" not in acu_lm:
            FAIL(f"骨度の目印 {lid}: Acu361 に {rule['id']} がない")
    elif t == "point":
        if rule["code"] not in codes:
            FAIL(f"骨度の目印 {lid}: 経穴 {rule['code']} がない")
    elif t == "mid":
        if any(c not in codes for c in rule["codes"]):
            FAIL(f"骨度の目印 {lid}: 経穴 {rule['codes']} がない")
    elif t == "bone":
        if not any(n == rule["node"] or n.startswith(rule["node"] + ".") or (rule["node"].endswith(" of") and n.startswith(rule["node"])) for n in bone_nodes):
            FAIL(f"骨度の目印 {lid}: 骨 {rule['node']} がない")
    else:
        FAIL(f"骨度の目印 {lid}: 決め方「{t}」は使えない")
for r in rul_ja["rulers"]:
    for k in ("from", "to"):
        if r[k] not in rul_ja["landmarks"]:
            FAIL(f"骨度 {r['id']}: 目印 {r[k]} がない")
    if r["region"] not in rul_ja["regions"] or r["sides"] not in ("M", "LR", "each"):
        FAIL(f"骨度 {r['id']}: region か sides が正しくない")

# 5c. 筋肉・骨の日本語名（モデルにある名前がすべてあるか）
import re as _re
anat = load("ja/anatomy.json")
for layer in ("bone", "muscle"):
    b = (D / f"acu361/body/{layer}.glb").read_bytes()
    jl = int.from_bytes(b[12:16], "little")
    model = {_re.sub(r"\.(l|r)$", "", n["name"]) for n in json.loads(b[20:20 + jl])["nodes"]}
    miss = sorted(model - set(anat[layer]))
    if miss:
        FAIL(f"{layer} の日本語名がない: {miss[:5]}{' ほか' if len(miss) > 5 else ''}（{len(miss)} 件）")

# 6. 監修の記録
statuses = set(review["statuses"])
for c, r in review["points"].items():
    if c not in codes:
        FAIL(f"監修の記録に知らないコード: {c}")
    for k in ("coord", "name", "torikata"):
        if r.get(k, "未確認") not in statuses:
            FAIL(f"監修の記録 {c} の {k} が「{r.get(k)}」（{'・'.join(review['statuses'])} のどれか）")


# ---------------------------------------------------------------- 皮膚
skin = Mesh(*read_glb(D / "acu361/body/skin.glb"))

def skin_distance(p):
    c = skin.closest_point(p)
    return float("inf") if c is None else c[0]


# ---------------------------------------------------------------- 監修の位置の上書き
final = {i: {"pos": list(p["pos"]), "src": "acu361"} for i, p in by_id.items()}
edited = {}
for e in overrides["edits"]:
    i = e.get("id")
    if i not in by_id:
        FAIL(f"位置の修正: 知らない ID {i}")
        continue
    if i in edited:
        FAIL(f"位置の修正: {i} が2回")
        continue
    pos = e.get("pos")
    if not (isinstance(pos, list) and len(pos) == 3):
        FAIL(f"位置の修正 {i}: pos が [x, y, z] でない")
        continue
    if e.get("base_pos") and np.linalg.norm(np.subtract(e["base_pos"], by_id[i]["pos"])) > 0.01:
        WARN(f"位置の修正 {i}: 直したあとに Acu361 の元の位置が変わっている。修正がまだ正しいか確かめる")
    edited[i] = e
for i, e in edited.items():
    final[i] = {"pos": [round(float(v), 2) for v in e["pos"]], "src": "監修", "by": e.get("by"), "date": e.get("date"), "reason": e.get("reason")}
for i, e in edited.items():
    side = by_id[i]["side"]
    if e.get("mirror", True) and side in "LR":
        other = i[:-1] + ("R" if side == "L" else "L")
        if other not in edited:
            x, y, z = final[i]["pos"]
            final[other] = {**final[i], "pos": [round(-x, 2), y, z], "src": "監修（反対側の鏡像）"}

for i, f in final.items():
    p = by_id[i]
    d = skin_distance(f["pos"])
    if d > ON_SKIN_MM:
        far = "40 mm 以上" if d == float("inf") else f"{d:.2f} mm"
        FAIL(f"{i} {ja[p['code']]['name']}（{SIDE_JA[p['side']]}）が皮膚から {far} 離れている")
    if p["side"] == "M" and abs(f["pos"][0]) > MIDLINE_MM:
        FAIL(f"{i} {ja[p['code']]['name']} は正中の穴なのに x = {f['pos'][0]:.2f} mm")
    if p["side"] == "L":
        r = final[i[:-1] + "R"]["pos"]
        if np.linalg.norm(np.subtract(f["pos"], [-r[0], r[1], r[2]])) > MIRROR_MM:
            WARN(f"{p['code']} {ja[p['code']]['name']} の左右が対称でない（片側だけ直した）")

# 直した穴を通る経脈の線を、皮膚の上で引き直す（tools/lines.py）
changed = {i for i, f in final.items() if np.linalg.norm(np.subtract(f["pos"], by_id[i]["pos"])) > 0.005}
new_lines, regenerated = regenerate(mer_lines, {i: p["pos"] for i, p in by_id.items()}, {i: f["pos"] for i, f in final.items()}, changed, skin)
# 線の通り道の直し（data/ja/line_routes.json。教科書の流注の順に合わせるなど）
routes = load("ja/line_routes.json")["routes"]
for r in routes:
    if r["meridian"] not in new_lines["meridians"]:
        FAIL(f"線の通り道の直し: 経脈 {r['meridian']} がない")
    for sg in r.get("segments", []):
        for c in sg["codes"]:
            if not c.startswith("wp:") and c not in codes:
                FAIL(f"線の通り道の直し {r['meridian']} {sg['id']}: 穴 {c} がない")
            if c.startswith("wp:") and c[3:] not in r.get("waypoints", {}):
                FAIL(f"線の通り道の直し {r['meridian']} {sg['id']}: 通過点 {c} の位置がない")
new_lines, rerouted = apply_routes(new_lines, routes, {i: f["pos"] for i, f in final.items()}, skin)
regenerated = regenerated + rerouted
for r in regenerated:
    seg = next(s for s in new_lines["meridians"][r["meridian"]]["lines"][r["side"]] if s["id"] == r["segment"])
    # 引き直した区間だけを調べる（直していない区間は Acu361 の線のまま）
    span = []
    for iv in r.get("intervals", []):
        a = iv.split("→")[0]
        if a in seg["codes"]:
            i = seg["codes"].index(a)
            span += seg["points"][seg["knots"][i]:seg["knots"][i + 1] + 1]
    hs = [skin_distance(q) for q in (span or seg["points"])[::3]]
    # 点線（体の内側を通る流れ）は、わきの下などで腕の皮膚に触れることがあるので、離れすぎていないかだけを見る
    if (max(hs) > 2.5 or min(hs) < 0.3) and not (seg.get("dash") and max(hs) <= 5):
        FAIL(f"引き直した経脈の線 {r['meridian']} {r['side']} {r['segment']} が皮膚から {min(hs):.1f}〜{max(hs):.1f} mm（1.2 mm のはず）")


# ---------------------------------------------------------------- 出力
print(f"Acu361 {src['version']}（{src['commit'][:7]}）、穴 {len(codes)}、点 {len(pts)}、位置の修正 {len(edited)}、監修の記録 {len(review['points'])}")
for w in warns:
    print("WARN", w)
for f in fails:
    print("FAIL", f)
if fails:
    print(f"検査 NG（FAIL {len(fails)}）。出力は書いていない。")
    sys.exit(1)
print(f"検査 OK（WARN {len(warns)}）")
if CHECK_ONLY:
    sys.exit(0)

meridian_ja = {m["id"]: m for m in names["meridians"]}
out_points = []
for c in [p["code"] for p in names["points"]]:
    a0 = codes[c][0]
    r = review["points"].get(c, {})
    t = tori["points"][c]
    sites = []
    for p in sorted(codes[c], key=lambda p: "LRM".index(p["side"])):
        f = final[p["id"]]
        s = {"id": p["id"], "side": p["side"], "pos": f["pos"], "src": f["src"]}
        if f["src"] == "acu361":
            s["nearest_bone"] = p["nearest_bone"]
            s["bone_distance_mm"] = p["bone_distance_mm"]
        else:
            s["original_pos"] = p["pos"]
            for k in ("by", "date", "reason"):
                if f.get(k):
                    s[k] = f[k]
        sites.append(s)
    out_points.append({
        "code": c, "meridian": a0["meridian"], "index": a0["index"],
        "name": ja[c]["name"], "yomi": ja[c]["yomi"],
        "name_zh": a0["name_zh"], "pinyin": a0["name_pinyin"],
        "tags": tags[c],
        "location": t["location"], "effect": t.get("effect", ""),
        "review": {"coord": r.get("coord", "未確認"), "name": r.get("name", "未確認"), "torikata": r.get("torikata", "未確認"),
                   **{k: r[k] for k in ("note", "by", "date") if r.get(k)}},
        "sites": sites,
    })

out = {
    "dataset": "東洋医学3Dアトラス 経穴データ",
    "built": date.today().isoformat(),
    "license": "CC-BY-SA-4.0",
    "attribution": [
        "Acu361 (Zhang, Reese, He, Zhu, 2026, doi:10.5281/zenodo.24448101) - CC-BY-SA 4.0",
        "Z-Anatomy - The libre 3D atlas of anatomy - CC-BY-SA 4.0",
        "BodyParts3D - The Database Center for Life Science - CC-BY-SA 2.1 Japan",
    ],
    "source": src,
    "frame": acu["frame"],
    "meridians": names["meridians"],
    "categories": classes["categories"],
    "points": out_points,
    "regenerated_meridian_segments": regenerated,
}
dest = D / "build/points-ja.json"
dest.parent.mkdir(parents=True, exist_ok=True)
dest.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"書き出した: {dest.relative_to(ROOT)}（{dest.stat().st_size // 1024} KB）")
new_lines["note"] = "Acu361 の meridians.json に、監修で直した穴の前後の区間を引き直したもの（tools/lines.py）。引き直した区間は regenerated に一覧"
new_lines["regenerated"] = regenerated
ml = D / "build/meridians.json"
ml.write_text(json.dumps(new_lines, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"書き出した: {ml.relative_to(ROOT)}（引き直した区間 {len(regenerated)}）")
