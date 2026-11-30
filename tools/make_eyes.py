#!/usr/bin/env python3
"""眼球のモデル（data/display/eyes.glb）を作る。最初に一度だけ使う。

  python3 tools/make_eyes.py <Acu361 の data/body/nerve.glb>

皮膚のモデルは目の所がくぼみになっていて怖く見えるので、表示用に眼球を重ねる。
Acu361 の神経・感覚器の層（Z-Anatomy、もとは BodyParts3D。CC BY-SA 4.0）から、強膜（白目）・虹彩・水晶体だけを取り出す。
座標はそのまま（Acu361 と同じ mm、+x＝体の左、+y＝上、+z＝前）。
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np

PARTS = ["Sclera.l", "Sclera.r", "Iris.l", "Iris.r", "Lens.l", "Lens.r"]
OUT = Path(__file__).resolve().parent.parent / "data/display/eyes.glb"


def read_parts(path, names):
    b = Path(path).read_bytes()
    jl = struct.unpack_from("<I", b, 12)[0]
    j = json.loads(b[20:20 + jl])
    binary = b[20 + jl + 8:]

    def acc(i, dt, n):
        a = j["accessors"][i]
        v = j["bufferViews"][a["bufferView"]]
        off = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(binary, dtype=dt, count=a["count"] * n, offset=off).reshape(-1, n)

    out = {}
    for nd in j["nodes"]:
        if nd.get("name") in names:
            pr = j["meshes"][nd["mesh"]]["primitives"][0]
            out[nd["name"]] = (acc(pr["attributes"]["POSITION"], np.float32, 3).copy(),
                               acc(pr["indices"], np.uint32, 1).reshape(-1).copy())
    return out, j["asset"].get("copyright", "")


def write_glb(path, parts, copyright_):
    """位置と三角形だけの GLB（法線はアプリで計算する）"""
    bin_ = bytearray()
    views, accs, meshes, nodes = [], [], [], []
    for name, (V, F) in parts.items():
        V = V.astype(np.float32)
        F = F.astype(np.uint32)
        for arr, target in ((V, 34962), (F, 34963)):
            while len(bin_) % 4:
                bin_.append(0)
            views.append({"buffer": 0, "byteOffset": len(bin_), "byteLength": arr.nbytes, "target": target})
            bin_ += arr.tobytes()
        accs.append({"bufferView": len(views) - 2, "componentType": 5126, "count": len(V), "type": "VEC3",
                     "min": V.min(0).tolist(), "max": V.max(0).tolist()})
        accs.append({"bufferView": len(views) - 1, "componentType": 5125, "count": len(F), "type": "SCALAR"})
        meshes.append({"name": name, "primitives": [{"attributes": {"POSITION": len(accs) - 2}, "indices": len(accs) - 1, "mode": 4}]})
        nodes.append({"name": name, "mesh": len(meshes) - 1})
    while len(bin_) % 4:
        bin_.append(0)
    gltf = {"asset": {"version": "2.0", "generator": "acu3d make_eyes.py", "copyright": copyright_},
            "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": meshes,
            "accessors": accs, "bufferViews": views, "buffers": [{"byteLength": len(bin_)}]}
    js = json.dumps(gltf, ensure_ascii=False).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    body = struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(bin_), b"BIN\0") + bytes(bin_)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    parts, cr = read_parts(sys.argv[1], PARTS)
    missing = [n for n in PARTS if n not in parts]
    if missing:
        sys.exit(f"見つからない: {missing}")
    write_glb(OUT, parts, cr)
    for n, (V, F) in parts.items():
        print(n, len(V), "頂点", len(F) // 3, "三角形", "中心", V.mean(0).round(1))
    print(f"書き出した: {OUT}（{OUT.stat().st_size // 1024} KB）")
