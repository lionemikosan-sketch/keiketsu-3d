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
