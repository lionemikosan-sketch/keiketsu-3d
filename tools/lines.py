"""直した穴を通る経脈の線を、皮膚の上で引き直す。

Acu361 の線は、教科書の流注図の通り道に沿って引かれている。その通り道を生かすため、一から引き直さずに
元の線を動かす：直した穴の前後の区間だけ、区間の両端（穴）の動きを道のりに応じて混ぜて各点をずらし、
皮膚に戻して、皮膚の外側へ 1.2 mm 浮かせ、約 4 mm ごとに取り直す。穴が動いていなければ元の線と同じになる。
ほかの区間は Acu361 の線をそのまま使う。
"""
import numpy as np

from meshlib import resample

STEP, LIFT = 4.0, 1.2


def _entry_pos(entry, side, pos, skin):
    """codes の1項目（LU7、ST12、mid:GB10:GB19）の皮膚の上の位置"""
    if entry.startswith("mid:"):
        _, a, b = entry.split(":")
        mid = (np.array(pos[f"{a}_{side}"], float) + np.array(pos[f"{b}_{side}"], float)) / 2
        return skin.closest_point(mid)[1]
    sid = f"{entry}_{side}" if f"{entry}_{side}" in pos else f"{entry}_M"
    return np.array(pos[sid], float)


def _moved(entry, ch):
    if entry.startswith("mid:"):
        _, a, b = entry.split(":")
        return a in ch or b in ch
    return entry in ch


def bend(skin, piece, d0, d1):
    """区間の点 piece を、始点が d0、終点が d1 だけ動いたとして動かし、皮膚の上（1.2 mm 外側）に戻す。
    両端も元の線の点を動かして決めるので、穴が動いていない端は元の線と同じ所に残る"""
    piece = np.asarray(piece, float)
    seg = np.linalg.norm(np.diff(piece, axis=0), axis=1)
    t = np.concatenate([[0], np.cumsum(seg)])
    t = t / t[-1] if t[-1] > 0 else np.linspace(0, 1, len(piece))
    moved = piece + (1 - t)[:, None] * d0 + t[:, None] * d1
    lo, hi = moved.min(0) - 40, moved.max(0) + 40
    idx = np.nonzero(np.all((skin.cen > lo) & (skin.cen < hi), axis=1))[0]
    on_skin = []
    for q in moved:
        c = skin.closest_point(q, r=30, idx=idx)
        on_skin.append(c[1] if c is not None else q)
    out = resample(np.array(on_skin), STEP)
    res = []
    for k, q in enumerate(out):
        if 0 < k < len(out) - 1:
            c = skin.closest_point(q, r=30, idx=idx)
            if c is not None:
                q = c[1]
        res.append(q + skin.smooth_normal(q, idx=idx) * LIFT)
    return np.array(res)


def regenerate(meridians, pos_old, pos_new, changed_ids, skin):
    """meridians: Acu361 の meridians.json の中身（pos_old の位置で引かれた線）。pos_new: 点の ID → 最終の位置。
    changed_ids: 位置が変わった点の ID。戻り値: (新しい meridians, 作り直した区間の一覧)"""
    ch_by_side = {}
    for sid in changed_ids:
        code, side = sid.rsplit("_", 1)
        ch_by_side.setdefault(side, set()).add(code)
    out = {**meridians, "meridians": {}}
    report = []
    for mid, m in meridians["meridians"].items():
        lines = {}
        for side, segs in m["lines"].items():
            ch = ch_by_side.get(side, set()) | ch_by_side.get("M", set())
            new_segs = []
            for s in segs:
                moved = [_moved(e, ch) for e in s["codes"]]
                if not any(moved):
                    new_segs.append(s)
                    continue
                n = len(s["codes"])
                P0 = [_entry_pos(e, side, pos_old, skin) for e in s["codes"]]
                P1 = [_entry_pos(e, side, pos_new, skin) for e in s["codes"]]
                old = np.array(s["points"], float)
                knots = s["knots"]
                samples, new_knots, changed_iv = [], [], []
                for i in range(n - 1):
                    new_knots.append(len(samples))
                    piece = old[knots[i]:knots[i + 1] + 1]
                    if moved[i] or moved[i + 1]:
                        piece = bend(skin, piece, P1[i] - P0[i], P1[i + 1] - P0[i + 1])
                        changed_iv.append(f"{s['codes'][i]}→{s['codes'][i + 1]}")
                    samples.extend(piece[:-1].tolist())
                    if i == n - 2:
                        samples.append(piece[-1].tolist())
                new_knots.append(len(samples) - 1)
                new_segs.append({**s, "knots": new_knots, "points": [[round(v, 2) for v in p] for p in samples]})
                report.append({"meridian": mid, "side": side, "segment": s["id"], "intervals": changed_iv})
            lines[side] = new_segs
        out["meridians"][mid] = {**m, "lines": lines}
    return out, report


def surface_chord(skin, a, b, max_abs_x=None, side_sign=0):
    """皮膚の上の点 a から b へ、まっすぐ結んだ線を皮膚に戻して 1.2 mm 浮かせた線（短い区間用）。
    max_abs_x を渡すと、正中から その mm 以内の皮膚（体幹）だけに戻す（腕に飛ばないように）"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    n = max(2, int(np.linalg.norm(b - a) / 2.0) + 1)
    lo, hi = np.minimum(a, b) - 40, np.maximum(a, b) + 40
    sel = np.all((skin.cen > lo) & (skin.cen < hi), axis=1)
    if max_abs_x:
        sel &= np.abs(skin.cen[:, 0]) < max_abs_x
    if side_sign:   # その側（左は +x、右は −x）の皮膚だけ（股で反対側に乗らないように）
        sel &= skin.cen[:, 0] * side_sign > 2
    idx = np.nonzero(sel)[0]
    pts = []
    for t in np.linspace(0, 1, n):
        q = a + (b - a) * t
        c = skin.closest_point(q, r=60, idx=idx)
        pts.append(c[1] if c is not None else q)
    pts = np.array(pts)
    # なめらかにして皮膚に戻す
    for _ in range(8):
        inner = 0.5 * pts[1:-1] + 0.25 * (pts[:-2] + pts[2:])
        for k in range(len(inner)):
            c = skin.closest_point(inner[k], r=60, idx=idx)
            if c is not None:
                inner[k] = c[1]
        pts[1:-1] = inner
    pts = resample(pts, STEP)
    return np.array([q + skin.smooth_normal(q, idx=idx) * LIFT for q in pts])


def _pieces(segs):
    """区間の中の、隣り合う穴の組 → その間の線（逆向きも引ける）"""
    out = {}
    for s in segs:
        P = np.array(s["points"], float)
        for i in range(len(s["codes"]) - 1):
            piece = P[s["knots"][i]:s["knots"][i + 1] + 1]
            out[(s["codes"][i], s["codes"][i + 1])] = piece
            out[(s["codes"][i + 1], s["codes"][i])] = piece[::-1]
    return out


def apply_routes(meridians, routes, pos, skin):
    """data/ja/line_routes.json の直しを当てる。
    replace：区間（replace）を segments の区間に置き換える。各区間の隣り合う穴の組の線は、
      pairs に template（"A>B"）があれば元の A→B の線を両端の動きに合わせてずらす、
      元の線に同じ組があればそれを使う、どちらもなければ皮膚の上をまっすぐ結ぶ（chord）。
      wp:名前 は waypoints の通過点（左側の位置。右側は左右対称）。dash：体の内側を通る流れ（点線で描く）。
    remove_segment：区間を消す。"""
    report = []
    # 元の線（どの直しも当てる前）の穴の組。前の直しで区間が置き換わっても、元の線を使えるように
    orig = {(mid, side): _pieces(segs) for mid, mm in meridians["meridians"].items() for side, segs in mm["lines"].items()}
    for r in routes:
        m = meridians["meridians"][r["meridian"]]
        for side, segs in m["lines"].items():
            old = {**orig[(r["meridian"], side)], **_pieces(segs)}
            def P(e):
                if e.startswith("wp:"):
                    w = np.array(r["waypoints"][e[3:]], float)
                    if side == "R":
                        w[0] = -w[0]
                    return skin.closest_point(w, r=80)[1]
                return _entry_pos(e, side, pos, skin)
            if r.get("remove_segment"):
                segs[:] = [s for s in segs if s["id"] != r["remove_segment"]]
            if not r.get("replace"):
                continue
            k = next((i for i, s in enumerate(segs) if s["id"] == r["replace"]), None)
            if k is None:
                continue
            new_segs = []
            for ns in r["segments"]:
                codes = ns["codes"]
                pts, knots, made = [], [], []
                for i in range(len(codes) - 1):
                    a, b = codes[i], codes[i + 1]
                    pair = ns.get("pairs", {}).get(f"{a}>{b}", {})
                    if pair.get("template"):
                        ta, tb = pair["template"].split(">")
                        piece = bend(skin, old[(ta, tb)], P(a) - P(ta), P(b) - P(tb))
                        made.append(f"{a}→{b}")
                    elif (a, b) in old and not pair.get("chord"):
                        piece = old[(a, b)]
                    else:
                        sign = (1 if side == "L" else -1) if (pair.get("same_side") or ns.get("same_side")) else 0
                        piece = surface_chord(skin, P(a), P(b), pair.get("max_abs_x"), sign)
                        made.append(f"{a}→{b}")
                    knots.append(len(pts))
                    pts.extend(np.asarray(piece)[:-1].tolist())
                    if i == len(codes) - 2:
                        pts.append(np.asarray(piece)[-1].tolist())
                knots.append(len(pts) - 1)
                seg = {"id": ns["id"], "codes": codes, "via": [c for c in codes if not c.startswith(r["meridian"])],
                       "knots": knots, "points": [[round(v, 2) for v in p] for p in pts]}
                if ns.get("dash"):
                    seg["dash"] = True
                new_segs.append(seg)
                report.append({"meridian": r["meridian"], "side": side, "segment": ns["id"], "intervals": made, "route": True})
            segs[k:k + 1] = new_segs
    return meridians, report
