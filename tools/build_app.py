#!/usr/bin/env python3
"""アプリ（docs/）が読むファイルを作る。先に tools/build.py を流しておくこと。

  python3 tools/build_app.py           モデルの圧縮とデータの書き出し
  python3 tools/build_app.py --data    データだけ（モデルは作り直さない）

作るもの
  docs/body/{skin,muscle,bone,garment}.glb  gltfpack（meshopt）で圧縮した人体モデル
  docs/data/atlas.json                      経穴・経脈・分類をアプリ用にまとめたもの

表示のための処理（data/ の座標は変えない）
  - 経穴ごとに、皮膚の外向きの向き（法線）を付ける。選んだときにカメラを正面から向けるため
  - 下着（data/display/garment.glb）の下になる経穴と経脈の線は、下着の表面に持ち上げる
"""
import json
import re
import subprocess
import sys
from datetime import date
from pathlib import Path

import numpy as np

from landmarks import Landmarks
from meshlib import Mesh, read_glb, read_glb_full, read_glb_nodes, write_glb

ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "data"
OUT = ROOT / "docs"
DATA_ONLY = "--data" in sys.argv
AUTO_BY = "経絡テキスト制作時の照合"

# 経脈の色。Acu361 の表示（MIT）と同じ。並んで走る経脈ほど違う色で、色覚の違いでも見分けやすいよう選ばれている
COLORS = {"LU": "#d9648a", "LI": "#a63c8c", "ST": "#8b5a2e", "SP": "#b5880f", "HT": "#d2453b", "SI": "#3d8fd6",
          "BL": "#1f5e55", "KI": "#2c4fa8", "PC": "#3f4e5e", "TE": "#e57a2e", "GB": "#6e4bb3", "LR": "#1e9aa0",
          "GV": "#3e9a5e", "CV": "#7a8b2a"}
LAYERS = {"skin": D / "acu361/body/skin.glb", "muscle": D / "acu361/body/muscle.glb",
          "bone": D / "acu361/body/bone.glb", "garment": D / "display/garment.glb", "eyes": D / "display/eyes.glb"}
GLTFPACK = ROOT / "node_modules/gltfpack/cli.js"
FLAGS = ["-cc", "-ce", "ext", "-vp", "16", "-kn", "-ke"]


def patch_skin_holes(src, dst, min_y=1640):
    """表示用の皮膚：頭のてっぺん近くの穴（Acu361 の皮膚にもともとある）をふさぐ。
    穴のふちの輪に、まわりの頭の丸み（2次の曲面に当てはめる）に沿った輪と中心の点を足して、外向きの三角形でつなぐ"""
    from collections import defaultdict
    V, N, F, name, asset = read_glb_full(src)
    V = V.astype(float)
    cnt = defaultdict(int)
    for a, b, c in F:
        for e in ((a, b), (b, c), (c, a)):
            cnt[tuple(sorted((int(e[0]), int(e[1]))))] += 1
    # ふちの辺は向きつきで持つ（輪をたどるため）
    nxt = {}
    for a, b, c in F:
        for u, v in ((a, b), (b, c), (c, a)):
            if cnt[tuple(sorted((int(u), int(v))))] == 1:
                nxt[int(v)] = int(u)   # 穴のまわりを逆向きにたどる
    loops, seen = [], set()
    for s0 in list(nxt):
        if s0 in seen:
            continue
        loop, u = [], s0
        while u not in seen and u in nxt:
            seen.add(u)
            loop.append(u)
            u = nxt[u]
        if u == s0 and len(loop) >= 3:
            loops.append(loop)
    newV, newN, newF = [V], [N.astype(float)], [F.astype(np.int64)]
    base = len(V)
    filled = []
    for loop in loops:
        P = V[loop]
        if P[:, 1].mean() < min_y:
            continue
        c = P.mean(0)
        # 穴のまわり 50 mm の皮膚を、ふちの法線の向きを高さとする2次の曲面に当てはめる（頭の丸み）
        nb = N[loop].astype(float).mean(0)
        nb /= np.linalg.norm(nb)
        e1 = np.cross(nb, [0, 0, 1.0] if abs(nb[2]) < 0.9 else [1.0, 0, 0])
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(nb, e1)
        near = V[np.linalg.norm(V - c, axis=1) < 50] - c
        x, y, h = near @ e1, near @ e2, near @ nb
        A = np.c_[np.ones_like(x), x, y, x * x, x * y, y * y]
        k, *_ = np.linalg.lstsq(A, h, rcond=None)

        def surf(q):
            d = q - c
            u, v = d @ e1, d @ e2
            hh = k @ [1, u, v, u * u, u * v, v * v]
            g = np.array([k[1] + 2 * k[3] * u + k[4] * v, k[2] + k[4] * u + 2 * k[5] * v])
            nn = nb - g[0] * e1 - g[1] * e2
            return c + u * e1 + v * e2 + hh * nb, nn / np.linalg.norm(nn)
        rings = [loop]
        for t in (0.5,):
            ring = []
            for q in P:
                pt, nn = surf(q * (1 - t) + c * t)
                ring.append(base)
                newV.append(pt[None]); newN.append(nn[None]); base += 1
            rings.append(ring)
        cid = base
        pc, nc = surf(c)
        newV.append(pc[None]); newN.append(nc[None]); base += 1
        allV = np.vstack(newV)
        n = len(loop)
        tris = []
        for r0, r1 in zip(rings[:-1], rings[1:]):
            for k_ in range(n):
                a, b = r0[k_], r0[(k_ + 1) % n]
                a2, b2 = r1[k_], r1[(k_ + 1) % n]
                tris += [[a, b, b2], [a, b2, a2]]
        last = rings[-1]
        tris += [[last[k_], last[(k_ + 1) % n], cid] for k_ in range(n)]
        tris = np.array(tris)
        # 三角形の向きを外向き（ふちの法線の向き）にそろえる
        fn = np.cross(allV[tris[:, 1]] - allV[tris[:, 0]], allV[tris[:, 2]] - allV[tris[:, 0]])
        flip = fn @ nb < 0
        tris[flip] = tris[flip][:, [0, 2, 1]]
        newF.append(tris)
        filled.append((len(loop), c.round(1).tolist()))
    write_glb(dst, name, np.vstack(newV), np.vstack(newN), np.vstack(newF), asset)
    return filled


def pack():
    if not GLTFPACK.exists():
        sys.exit("gltfpack がない。npm install を先に流す")
    (OUT / "body").mkdir(parents=True, exist_ok=True)
    sizes = {}
    for k, src in LAYERS.items():
        dst = OUT / "body" / f"{k}.glb"
        if k == "skin":
            # 表示用の皮膚は、頭の穴をふさいだものを使う（データの皮膚は変えない）
            tmp = D / "build/skin_display.glb"
            filled = patch_skin_holes(src, tmp)
            print(f"  皮膚の穴をふさいだ: {filled}")
            src = tmp
        subprocess.run(["node", str(GLTFPACK), "-i", str(src), "-o", str(dst), *FLAGS], check=True, capture_output=True)
        sizes[k] = dst.stat().st_size
        print(f"  {k}: {src.stat().st_size // 1024} KB → {sizes[k] // 1024} KB")
    return sizes


def main():
    built = json.loads((D / "build/points-ja.json").read_text(encoding="utf-8"))
    lines_src = json.loads((D / "build/meridians.json").read_text(encoding="utf-8"))   # 監修で直した穴の前後は引き直し済み
    sizes = None if DATA_ONLY else pack()
    if sizes is None and (OUT / "data/atlas.json").exists():
        sizes = json.loads((OUT / "data/atlas.json").read_text(encoding="utf-8")).get("body_bytes")

    skin = Mesh(*read_glb(LAYERS["skin"]))
    gar = Mesh(*read_glb(LAYERS["garment"]))
    REACH, OUT_MM = 30.0, 0.9

    def under_garment(p):
        if np.any(p < gar.lo - 2) or np.any(p > gar.hi + 2):
            return False
        c = skin.closest(p)
        return c is not None and c[0] <= 4.0

    def lift_dir(p, midline):
        """持ち上げる向き：皮膚の向き（まわり 10 mm の平均）。正中の穴・線は左右の成分を除く（殿裂・会陰の溝で左右に振れないように）"""
        n = skin.smooth_normal(p, r=10.0).copy()
        if midline:
            n[0] = 0.0
            if np.linalg.norm(n) < 0.2:
                n = np.array([0.0, -1.0, 0.0])
        return n / np.linalg.norm(n)

    def lift(p, n=None, midline=False):
        """下着の下にある点を、n の向きに下着の外側の面まで出す。下着の外なら None"""
        if not under_garment(p):
            return None
        if n is None:
            n = lift_dir(p, midline)
        o, d = p - n * 0.5, n
        hs = gar.hits(o, d, REACH)
        if not len(hs) and abs(p[0]) < 40 and p[1] < 800:   # 会陰の溝では法線が横を向くので、下向きに当てる
            o, d = p, np.array([0.0, -1.0, 0.0])
            hs = gar.hits(o, d, REACH)
        if not len(hs):
            return None
        return o + d * (hs.max() + OUT_MM)

    tori_src = json.loads((D / "ja/torikata.json").read_text(encoding="utf-8"))
    tori_alt = {c: v["alt"] for c, v in tori_src["points"].items() if v.get("alt")}
    r1 = lambda a: [round(float(x), 1) for x in a]
    r3 = lambda a: [round(float(x), 3) for x in a]
    points, lifted = [], 0
    for p in built["points"]:
        sites = []
        for s in p["sites"]:
            pos = np.array(s["pos"], float)
            q = lift(pos, midline=s["side"] == "M")
            if q is not None:
                lifted += 1
            site = {"id": s["id"], "side": s["side"], "p": r1(q if q is not None else pos), "n": r3(skin.smooth_normal(pos))}
            # データの位置（皮膚の上、0.01 mm）。監修モードではこちらを出し、修正の base_pos にも使う
            site["q"] = [round(float(x), 2) for x in pos]
            if s["src"] != "acu361":
                site["o"] = s["original_pos"]                       # 監修で直す前の Acu361 の位置
            if s["src"] != "acu361":
                site["edited"] = True
                if s.get("by") == AUTO_BY:
                    site["auto"] = True                             # 先生の監修ではなく、資料と3Dモデルの照合で直した点
            sites.append(site)
        rv = p["review"]
        points.append({
            "code": p["code"], "m": p["meridian"], "i": p["index"], "name": p["name"], "yomi": p["yomi"],
            "tags": [[t["cat"], t["label"]] for t in p["tags"]],
            "loc": p["location"], "alt": tori_alt.get(p["code"], ""), "eff": p["effect"],
            "rv": {"coord": rv["coord"], "torikata": rv["torikata"]},
            "sites": sites,
        })

    lines, nlift = {}, 0
    for mid, m in lines_src["meridians"].items():
        segs = []
        for side, ss in m["lines"].items():
            for s in ss:
                P = np.array(s["points"], float)
                under = np.array([under_garment(q) for q in P])
                out_pts = P.copy()
                if under.any():
                    # 持ち上げる向きを、線に沿って前後 6 点で平均する（1点ずつの向きのぶれでジグザグにならないように）
                    idx = np.nonzero(under)[0]
                    N = np.zeros_like(P)
                    for k in idx:
                        N[k] = lift_dir(P[k], side == "M")
                    done = np.zeros(len(P), bool)
                    for k in idx:
                        lo_, hi_ = max(0, k - 6), min(len(P), k + 7)
                        w = [j for j in range(lo_, hi_) if under[j]]
                        d = N[w].mean(0)
                        # 正中の線は左右の成分を除く。左右のある線は、正中を越えて反対側の下着に当たらないようにする
                        if side == "M" or (side == "L" and d[0] < 0) or (side == "R" and d[0] > 0):
                            d[0] = 0.0
                        if np.linalg.norm(d) < 1e-6:
                            continue
                        l = lift(P[k], d / np.linalg.norm(d))
                        if l is not None:
                            out_pts[k] = l
                            done[k] = True
                    # 督脈・任脈は下着の上では正中を通す（元の線は外陰部の横を回るが、下着で覆うので回り込まない）
                    if side == "M":
                        for k in idx:
                            lo_, hi_ = max(0, k - 6), min(len(P), k + 7)
                            d = N[[j for j in range(lo_, hi_) if under[j]]].mean(0)
                            d[0] = 0.0
                            d /= np.linalg.norm(d)
                            q = out_pts[k].copy()
                            q[0] = 0.0
                            o = q - d * 30
                            hs = gar.hits(o, d, 60)
                            if len(hs):
                                out_pts[k] = o + d * (hs.max() + OUT_MM)
                                done[k] = True
                    # 下着に当たらなかった点（下着の内側に隠れて線が途切れる）は、前後の持ち上げた点のあいだを結ぶ
                    ok = np.nonzero(done)[0]
                    for k in idx:
                        if not done[k] and len(ok) and ok.min() < k < ok.max():
                            a_, b_ = ok[ok < k].max(), ok[ok > k].min()
                            t = (k - a_) / (b_ - a_)
                            out_pts[k] = out_pts[a_] * (1 - t) + out_pts[b_] * t
                            done[k] = True
                    # 持ち上げた区間を軽くなめらかにする（区間の両端はそのまま）
                    for _ in range(3):
                        sm = out_pts.copy()
                        for k in np.nonzero(done)[0]:
                            if 0 < k < len(P) - 1 and done[k - 1] and done[k + 1]:
                                sm[k] = 0.5 * out_pts[k] + 0.25 * (out_pts[k - 1] + out_pts[k + 1])
                        out_pts = sm
                    nlift += int(done.sum())
                flat = []
                for q in out_pts:
                    flat += r1(q)
                seg_out = {"side": side, "id": s["id"], "codes": s["codes"], "xyz": flat}
                if s.get("dash"):
                    seg_out["dash"] = True   # 体の内側を通る流れ（点線）
                segs.append(seg_out)
        lines[mid] = segs

    # 骨度の物差し：骨指標（体表の目印）から骨指標までをまっすぐ結ぶ。端の決め方は data/ja/rulers.json（tools/landmarks.py）
    rul_ja = json.loads((D / "ja/rulers.json").read_text(encoding="utf-8"))
    acu_lm = json.loads((D / "acu361/rulers.json").read_text(encoding="utf-8"))["landmarks"]
    final_pos = {s["id"]: s["pos"] for p in built["points"] for s in p["sites"]}
    LM = Landmarks(rul_ja["landmarks"], read_glb_nodes(D / "acu361/body/bone.glb"), skin, final_pos, acu_lm)
    lm_name = {k: v["name"] for k, v in rul_ja["landmarks"].items()}
    rulers, lm_report = [], {}
    for r in rul_ja["rulers"]:
        pairs = {"M": [("M", "M", "M")], "LR": [("M", "L", "R")], "each": [("L", "L", "L"), ("R", "R", "R")]}[r["sides"]]
        inst = []
        for side, sa, sb in pairs:
            a, src_a = LM.get(r["from"], sa)
            b, src_b = LM.get(r["to"], sb)
            lm_report[f"{r['from']}_{sa}"] = src_a
            lm_report[f"{r['to']}_{sb}"] = src_b
            inst.append({"side": side, "a": r1(a), "b": r1(b), "na": r3(skin.smooth_normal(a)), "nb": r3(skin.smooth_normal(b)),
                         "mm": round(float(np.linalg.norm(a - b)), 1)})
        name = r.get("label") or (f"両{lm_name[r['from']]}間" if r["sides"] == "LR" else f"{lm_name[r['from']]}〜{lm_name[r['to']]}")
        short = re.sub(r"（[^）]*）", "", name)   # 画面のラベル用（括弧の中を省く）
        rulers.append({"id": r["id"], "name": name, "short": short, "region": r["region"], "cun": r["cun"], "inst": inst})
    (D / "build").mkdir(exist_ok=True)
    (D / "build/landmarks.json").write_text(json.dumps({"note": "骨度の物差しの端（目印）をどこから求めたか。監修用", "landmarks": lm_report,
                                                        "bone_points": {f"{k[0]}_{k[1]}": v for k, v in LM.info.items()}},
                                                       ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    out = {
        "title": "経穴3Dアトラス",
        "built": date.today().isoformat(),
        "frame": "mm、+x=体の左、+y=上、+z=前（Acu361 / Z-Anatomy と同じ）",
        "license": built["license"],
        "attribution": built["attribution"] + ["Acu361 explorer (garment model, meridian colours) - MIT"],
        "source": {k: built["source"][k] for k in ("dataset", "version", "repository", "doi")},
        "body_bytes": sizes,
        "meridians": [{**{k: m[k] for k in ("id", "name", "yomi", "short")}, "color": COLORS[m["id"]]} for m in built["meridians"]],
        "categories": built["categories"],
        "points": points,
        "lines": lines,
        "regenerated_lines": built["regenerated_meridian_segments"],
        "ruler_regions": rul_ja["regions"],
        "location_status": tori_src.get("status", ""),
        "rulers": rulers,
    }
    (OUT / "data").mkdir(parents=True, exist_ok=True)
    # 筋肉・骨の日本語名（筋肉・骨をタップしたときに読む）
    anat = json.loads((D / "ja/anatomy.json").read_text(encoding="utf-8"))
    (OUT / "data/anatomy.json").write_text(json.dumps({"status": anat["status"], "bone": anat["bone"], "muscle": anat["muscle"]},
                                                      ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    # 筋肉図鑑（クイズにも使う）。人体モデルの筋（英語名）とつなぐ：モデルの日本語名か、そのかっこ書きを除いた名前が match にあればその筋
    mus = json.loads((D / "ja/muscles.json").read_text(encoding="utf-8"))
    en_of = {}
    for en, ja in anat["muscle"].items():
        for key in (ja, re.sub(r"（.*?）", "", ja)):
            hit = next((m for m in mus["muscles"] if key in m["match"]), None)
            if hit:
                en_of.setdefault(hit["id"], []).append(en)
                break
    mlist = []
    for m in mus["muscles"]:
        o = {k: v for k, v in m.items() if k != "match"}
        if en_of.get(m["id"]):
            o["en"] = sorted(en_of[m["id"]])
        mlist.append(o)
    (OUT / "data/muscles.json").write_text(json.dumps({"status": mus["status"], "regions": mus["regions"], "muscles": mlist},
                                                      ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"書き出した: docs/data/muscles.json（筋 {len(mlist)}、3D とつながった筋 {len(en_of)}）")
    dest = OUT / "data/atlas.json"
    dest.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"書き出した: {dest.relative_to(ROOT)}（{dest.stat().st_size // 1024} KB）。下着の表面に出した点 {lifted}、線の点 {nlift}")


if __name__ == "__main__":
    main()
