"""人体モデル（GLB）を読み、皮膚の上の計算をするための共通の部品。numpy を使う。"""
import json
import struct

import numpy as np


def read_glb(path):
    """すべてのノードを1つにまとめた (V, F)。ノードの変換はない前提（Acu361 の GLB の約束）"""
    b = path.read_bytes()
    jl = struct.unpack_from("<I", b, 12)[0]
    j = json.loads(b[20:20 + jl])
    binary = b[20 + jl + 8:]

    def acc(i, dt, n):
        a = j["accessors"][i]
        v = j["bufferViews"][a["bufferView"]]
        off = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(binary, dtype=dt, count=a["count"] * n, offset=off).reshape(-1, n)

    Vs, Fs, base = [], [], 0
    for nd in j["nodes"]:
        if "mesh" not in nd:
            continue
        assert not any(k in nd for k in ("matrix", "translation", "rotation", "scale")), "ノードに変換がある"
        pr = j["meshes"][nd["mesh"]]["primitives"][0]
        V = acc(pr["attributes"]["POSITION"], np.float32, 3).astype(float)
        F = acc(pr["indices"], np.uint32, 1).reshape(-1, 3).astype(np.int64)
        Vs.append(V)
        Fs.append(F + base)
        base += len(V)
    return np.vstack(Vs), np.vstack(Fs)


def read_glb_nodes(path):
    """ノードの名前 → 頂点（N×3）。骨指標を骨のモデルから求めるときに使う"""
    b = path.read_bytes()
    jl = struct.unpack_from("<I", b, 12)[0]
    j = json.loads(b[20:20 + jl])
    binary = b[20 + jl + 8:]
    out = {}
    for nd in j["nodes"]:
        if "mesh" not in nd:
            continue
        a = j["accessors"][j["meshes"][nd["mesh"]]["primitives"][0]["attributes"]["POSITION"]]
        v = j["bufferViews"][a["bufferView"]]
        off = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        out[nd["name"]] = np.frombuffer(binary, dtype=np.float32, count=a["count"] * 3, offset=off).reshape(-1, 3).astype(float)
    return out


def read_glb_full(path):
    """1つ目のノードの (V, N, F, asset)。皮膚のように 1 ノードのモデル用"""
    b = path.read_bytes()
    jl = struct.unpack_from("<I", b, 12)[0]
    j = json.loads(b[20:20 + jl])
    binary = b[20 + jl + 8:]

    def acc(i, dt, n):
        a = j["accessors"][i]
        v = j["bufferViews"][a["bufferView"]]
        off = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(binary, dtype=dt, count=a["count"] * n, offset=off).reshape(-1, n).copy()

    nd = j["nodes"][0]
    pr = j["meshes"][nd["mesh"]]["primitives"][0]
    V = acc(pr["attributes"]["POSITION"], np.float32, 3)
    N = acc(pr["attributes"]["NORMAL"], np.float32, 3) if "NORMAL" in pr["attributes"] else None
    F = acc(pr["indices"], np.uint32, 1).reshape(-1, 3)
    return V, N, F, nd.get("name", "Skin"), j.get("asset", {})


def write_glb(path, name, V, N, F, asset):
    """1 ノードの GLB（位置・法線・三角形）"""
    V, F = np.asarray(V, np.float32), np.asarray(F, np.uint32).reshape(-1)
    arrays = [(V, 34962), (np.asarray(N, np.float32), 34962), (F, 34963)]
    bin_, views = bytearray(), []
    for arr, target in arrays:
        while len(bin_) % 4:
            bin_.append(0)
        views.append({"buffer": 0, "byteOffset": len(bin_), "byteLength": arr.nbytes, "target": target})
        bin_ += arr.tobytes()
    while len(bin_) % 4:
        bin_.append(0)
    accs = [{"bufferView": 0, "componentType": 5126, "count": len(V), "type": "VEC3", "min": V.min(0).tolist(), "max": V.max(0).tolist()},
            {"bufferView": 1, "componentType": 5126, "count": len(V), "type": "VEC3"},
            {"bufferView": 2, "componentType": 5125, "count": len(F), "type": "SCALAR"}]
    gltf = {"asset": {**asset, "version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"name": name, "mesh": 0}],
            "meshes": [{"name": name, "primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2, "mode": 4}]}],
            "accessors": accs, "bufferViews": views, "buffers": [{"byteLength": len(bin_)}]}
    js = json.dumps(gltf, ensure_ascii=False).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    body = struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(bin_), b"BIN\0") + bytes(bin_)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body)


class Mesh:
    def __init__(self, V, F):
        self.V, self.F = V, F
        self.A, self.B, self.C = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
        self.cen = (self.A + self.B + self.C) / 3
        n = np.cross(self.B - self.A, self.C - self.A)
        self.area2 = np.linalg.norm(n, axis=1)
        self.n = n / np.maximum(self.area2[:, None], 1e-12)
        self.lo, self.hi = V.min(0), V.max(0)

    def near(self, p, r):
        return np.nonzero(np.linalg.norm(self.cen - p, axis=1) < r)[0]

    def closest_point(self, p, r=40.0, idx=None):
        """いちばん近い皮膚の上の点 (距離, 点, 面の番号)。r 以内に面がなければ None"""
        p = np.asarray(p, float)
        m = self.near(p, r) if idx is None else idx[np.linalg.norm(self.cen[idx] - p, axis=1) < r]
        if not len(m):
            return None
        a, b, c = self.A[m], self.B[m], self.C[m]
        ab, ac, ap = b - a, c - a, p - a
        d1, d2 = (ab * ap).sum(1), (ac * ap).sum(1)
        bp = p - b
        d3, d4 = (ab * bp).sum(1), (ac * bp).sum(1)
        cp = p - c
        d5, d6 = (ab * cp).sum(1), (ac * cp).sum(1)
        vc = d1 * d4 - d3 * d2
        vb = d5 * d2 - d1 * d6
        va = d3 * d6 - d5 * d4
        # 三角形の上でいちばん近い点（Ericson の方法）
        q = np.empty_like(a)
        den = np.maximum(va + vb + vc, 1e-18)
        v = vb / den
        w = vc / den
        q[:] = a + ab * v[:, None] + ac * w[:, None]
        r1 = (d1 <= 0) & (d2 <= 0); q[r1] = a[r1]
        r2 = (d3 >= 0) & (d4 <= d3); q[r2] = b[r2]
        r3 = (d6 >= 0) & (d5 <= d6); q[r3] = c[r3]
        r4 = (vc <= 0) & (d1 >= 0) & (d3 <= 0) & ~(r1 | r2)
        t = d1 / np.where(d1 - d3 == 0, 1, d1 - d3); q[r4] = a[r4] + ab[r4] * t[r4, None]
        r5 = (vb <= 0) & (d2 >= 0) & (d6 <= 0) & ~(r1 | r3)
        t = d2 / np.where(d2 - d6 == 0, 1, d2 - d6); q[r5] = a[r5] + ac[r5] * t[r5, None]
        r6 = (va <= 0) & ((d4 - d3) >= 0) & ((d5 - d6) >= 0) & ~(r2 | r3)
        t = (d4 - d3) / np.where((d4 - d3) + (d5 - d6) == 0, 1, (d4 - d3) + (d5 - d6)); q[r6] = b[r6] + (c[r6] - b[r6]) * t[r6, None]
        dist = np.linalg.norm(q - p, axis=1)
        k = int(np.argmin(dist))
        return float(dist[k]), q[k], int(m[k])

    def closest(self, p, r=40.0):
        """いちばん近い三角形の (距離, 面の法線)。r 以内になければ None"""
        c = self.closest_point(p, r)
        return None if c is None else (c[0], self.n[c[2]])

    def smooth_normal(self, p, r=6.0, idx=None):
        """p のまわり r mm の面の法線を面積で重み付けして平均（向きのぶれを抑える）"""
        p = np.asarray(p, float)
        m = self.near(p, r) if idx is None else idx[np.linalg.norm(self.cen[idx] - p, axis=1) < r]
        near = self.closest_point(p, idx=idx)
        if near is None:
            return np.array([0.0, 0.0, 1.0])
        nn = self.n[near[2]]
        if len(m) < 3:
            return nn
        nv = (self.n[m] * self.area2[m, None]).sum(0)
        if nv @ nn < 0:   # 指の間などで反対向きの面を拾ったときは近い面に合わせる
            return nn
        return nv / np.linalg.norm(nv)

    def hits(self, o, d, reach):
        """o から d の向きの半直線が当たる距離（reach 以内）の一覧"""
        e1, e2 = self.B - self.A, self.C - self.A
        pv = np.cross(d, e2)
        det = (e1 * pv).sum(1)
        ok = np.abs(det) > 1e-9
        inv = np.where(ok, 1 / np.where(ok, det, 1), 0)
        tv = o - self.A
        u = (tv * pv).sum(1) * inv
        qv = np.cross(tv, e1)
        v = (qv @ d) * inv
        t = (e2 * qv).sum(1) * inv
        h = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 0) & (t < reach)
        return t[h]


def resample(poly, step):
    """折れ線を step mm ごとの点に取り直す（両端は残す）"""
    poly = np.asarray(poly, float)
    seg = np.linalg.norm(np.diff(poly, axis=0), axis=1)
    L = np.concatenate([[0], np.cumsum(seg)])
    if L[-1] < 1e-9:
        return poly[[0, -1]]
    n = max(1, int(round(L[-1] / step)))
    t = np.linspace(0, L[-1], n + 1)
    return np.stack([np.interp(t, L, poly[:, k]) for k in range(3)], axis=1)
