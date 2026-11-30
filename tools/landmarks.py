"""骨度の物差しの端（骨指標・体表の目印）を求める。決め方は data/ja/rulers.json の landmarks。

- bone: Z-Anatomy の骨のモデルから決まった規則で点を選び、いちばん近い皮膚の点を端にする
- point: その目印にある経穴の点（左右があれば同じ側）
- mid: 2つの経穴の点の中点を、皮膚に戻した点
- acu361: Acu361 の rulers.json の目印
"""
import numpy as np

SIDE_SUFFIX = {"L": ".l", "R": ".r"}   # Z-Anatomy は +x が体の左


def _pick(V, how):
    if how == "top":
        return V[np.argmax(V[:, 1])]
    if how == "bottom":
        return V[np.argmin(V[:, 1])]
    if how in ("top_mid", "bottom_mid"):
        m = V[np.abs(V[:, 0]) < 4]
        return m[np.argmax(m[:, 1])] if how == "top_mid" else m[np.argmin(m[:, 1])]
    if how == "pubic_top":
        m = V[np.abs(V[:, 0]) < 20]
        return m[np.argmax(m[:, 1])]
    if how == "most_medial":
        return V[np.argmin(np.abs(V[:, 0]))]
    if how == "trochanter_top":
        m = V[V[:, 1] > V[:, 1].max() - 120]
        lat = m[np.abs(m[:, 0]) >= np.abs(m[:, 0]).max() - 35]
        return lat[np.argmax(lat[:, 1])]
    if how in ("medial_prominence", "lateral_prominence"):
        m = V[V[:, 1] < V[:, 1].min() + 40]
        k = np.argmin(np.abs(m[:, 0])) if how == "medial_prominence" else np.argmax(np.abs(m[:, 0]))
        return m[k]
    if how == "most_posterior":
        return V[np.argmin(V[:, 2])]
    if how == "toe_front":
        return V[np.argmax(V[:, 2])]
    raise ValueError(f"知らない pick: {how}")


class Landmarks:
    def __init__(self, defs, bones, skin, pos, acu_landmarks):
        """defs: rulers.json の landmarks。bones: ノード名 → 頂点。pos: 点の ID → 位置。acu_landmarks: Acu361 の目印"""
        self.defs, self.bones, self.skin, self.pos, self.acu = defs, bones, skin, pos, acu_landmarks
        self.info = {}

    def _site(self, code, side):
        for s in (side, "M"):
            if f"{code}_{s}" in self.pos:
                return np.array(self.pos[f"{code}_{s}"], float)
        raise KeyError(f"{code}_{side}")

    def get(self, lid, side):
        """目印 lid の、side（L・R・M）の皮膚の上の点と、どこから求めたか"""
        rule = self.defs[lid]["rule"]
        t = rule["type"]
        if t == "acu361":
            key = rule["id"] if rule["id"] in self.acu else f"{rule['id']}_{side}"
            p = np.array(self.acu[key]["pos"], float)
            src = f"Acu361 {key}"
        elif t == "point":
            p = self._site(rule["code"], side)
            src = f"{rule['code']}（{side}）"
        elif t == "mid":
            a, b = (self._site(c, side) for c in rule["codes"])
            p = self.skin.closest_point((a + b) / 2)[1]
            src = "・".join(rule["codes"]) + " の中点"
        elif t == "bone":
            # 正中の目印（恥骨結合・胸骨）は左右どちらの側の物差しでも同じ点。左右のある骨はその側の骨だけ
            midline = rule["pick"] in ("top_mid", "bottom_mid", "pubic_top")
            own = rule["node"] + SIDE_SUFFIX.get(side, "")
            names = [own] if not midline and own in self.bones else \
                [n for n in self.bones if n == rule["node"] or n.startswith(rule["node"] + ".")]
            if rule["node"] == "Distal phalanx of":   # 足の指の末節骨（その側のすべて）
                names = [n for n in self.bones if n.startswith("Distal phalanx of") and "of foot" in n and n.endswith(SIDE_SUFFIX.get(side, ""))]
            V = np.vstack([self.bones[n] for n in names])
            if rule["pick"] == "medial_at_level":
                y0 = self._site(rule["level_code"], "M")[1]
                band = V[np.abs(V[:, 1] - y0) < 8]
                bone_pt = band[np.argmin(np.abs(band[:, 0]))]
            else:
                bone_pt = _pick(V, rule["pick"])
            c = self.skin.closest_point(bone_pt, r=80)
            p = c[1]
            src = f"{'・'.join(names)} の {rule['pick']}（骨から皮膚まで {c[0]:.1f} mm）"
            self.info[(lid, side)] = {"bone_point": bone_pt.round(2).tolist(), "skin_depth_mm": round(c[0], 1)}
        else:
            raise ValueError(f"知らない目印の決め方: {t}")
        return p, src
