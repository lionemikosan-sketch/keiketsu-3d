#!/usr/bin/env python3
"""アプリの監修モードで書き出したファイル（監修_YYYYMMDD_HHMM_名前.json）を取り込む。

  python3 tools/import_review.py 監修_20261201_1530_山田.json [ほかのファイル ...]

- 位置の修正（edits）→ data/review/overrides.json。同じ点の修正は新しいもので置き換える。
  左右対称にした修正は、反対側の別の修正を消す（鏡像で置き換わるため）
- 位置の判定とメモ（reviews）→ data/review/review.json。名前・分類と取り方の判定（Excel から）はそのまま残す。
  メモは、前のメモと違えば「／」でつなぐ
- 位置を Acu361 の位置（0.01 mm 以内）に戻した修正は、修正そのものを消す
- 別の先生の修正を置き換えたときは知らせる
- 取り込みの記録 → data/review/imports.json、変わった中身（前と後）→ data/review/history.json
取り込んだあとに tools/build.py の検査を流し、通らなければ取り込む前に戻して止まる。
そのあと npm run build でアプリに反映する。
"""
import json
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
R = ROOT / "data/review"
FILES = {k: R / f"{k}.json" for k in ("overrides", "review", "imports", "history")}
STATUSES = {"未確認", "OK", "要修正"}


def load(p, default):
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def dump(p, obj):
    p.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def main(paths):
    if not paths:
        sys.exit(__doc__)
    points = json.loads((ROOT / "data/build/points-ja.json").read_text(encoding="utf-8"))["points"]
    site_ids = {s["id"] for p in points for s in p["sites"]}
    codes = {p["code"]: p for p in points}
    ov = load(FILES["overrides"], {"edits": []})
    rv = load(FILES["review"], {"statuses": sorted(STATUSES), "points": {}})
    log = load(FILES["imports"], {"note": "監修ファイルの取り込みの記録", "imports": []})
    hist = load(FILES["history"], {"note": "監修で変わった中身の履歴（前と後）。古いものから順に追記する", "changes": []})
    acu = {p["id"]: p["pos"] for p in json.loads((ROOT / "data/acu361/points.json").read_text(encoding="utf-8"))["points"]}
    when = datetime.now().isoformat(timespec="seconds")
    notices = []
    backup = {k: p.read_text(encoding="utf-8") for k, p in FILES.items() if p.exists()}

    edits = {e["id"]: e for e in ov["edits"]}
    for path in paths:
        src = json.loads(Path(path).read_text(encoding="utf-8"))
        if src.get("format") != "acu3d-review":
            sys.exit(f"{path}: 監修モードで書き出したファイルではない")
        ne = nr = 0
        for e in src.get("edits", []):
            i = e.get("id")
            if i not in site_ids:
                sys.exit(f"{path}: 知らない点 {i}")
            if not (isinstance(e.get("pos"), list) and len(e["pos"]) == 3):
                sys.exit(f"{path}: {i} の位置が [x, y, z] でない")
            rec = {k: e[k] for k in ("id", "pos", "mirror", "base_pos", "by", "date", "reason") if k in e and e[k] not in (None, "")}
            rec["by"] = rec.get("by") or src.get("by")
            other = i[:-1] + ("R" if i.endswith("_L") else "L") if i[-2:] in ("_L", "_R") else None
            before = edits.get(i)
            if before and before.get("by") and before.get("by") != rec["by"]:
                notices.append(f"{i}: {before['by']} さんの修正（{before.get('date', '')}）を {rec['by']} さんの修正で置き換えた")
            back = sum((a - b) ** 2 for a, b in zip(e["pos"], acu[i])) ** 0.5 < 0.01
            if back:
                edits.pop(i, None)   # Acu361 の位置に戻す
            else:
                edits[i] = rec
            hist["changes"].append({"time": when, "file": Path(path).name, "by": rec["by"], "kind": "位置", "id": i,
                                    "before": before["pos"] if before else None, "after": None if back else rec["pos"],
                                    "mirror": bool(e.get("mirror")), "reason": rec.get("reason")})
            if e.get("mirror") and other in edits:
                hist["changes"].append({"time": when, "file": Path(path).name, "by": rec["by"], "kind": "位置", "id": other,
                                        "before": edits[other]["pos"], "after": None, "note": f"{i} の左右対称に置き換え"})
                del edits[other]
            ne += 1
        for code, r in (src.get("reviews") or {}).items():
            if code not in codes:
                sys.exit(f"{path}: 知らないコード {code}")
            if r.get("coord", "未確認") not in STATUSES:
                sys.exit(f"{path}: {code} の判定「{r.get('coord')}」は使えない")
            cur = rv["points"].get(code, {})
            new = {**cur, "coord": r.get("coord", cur.get("coord", "未確認"))}
            note_old, note_new = cur.get("note", ""), (r.get("note") or "").strip()
            if note_new and note_new not in note_old:
                new["note"] = note_new if not note_old or note_old in note_new else f"{note_old} ／ {note_new}"
            new["by"] = r.get("by") or src.get("by") or cur.get("by")
            new["date"] = r.get("date") or cur.get("date")
            new = {k: v for k, v in new.items() if v}
            if new != cur:
                hist["changes"].append({"time": when, "file": Path(path).name, "by": new.get("by"), "kind": "判定・メモ", "code": code,
                                        "before": {k: cur.get(k) for k in ("coord", "note") if cur.get(k)},
                                        "after": {k: new.get(k) for k in ("coord", "note") if new.get(k)}})
            rv["points"][code] = new
            nr += 1
        log["imports"].append({"file": Path(path).name, "by": src.get("by"), "exported": src.get("exported"),
                               "imported": datetime.now().isoformat(timespec="seconds"), "edits": ne, "reviews": nr})
        print(f"{Path(path).name}: 位置の修正 {ne}、判定・メモ {nr}（監修者 {src.get('by')}）")

    order = {s["id"]: k for k, s in enumerate(s for p in points for s in p["sites"])}
    ov["edits"] = sorted(edits.values(), key=lambda e: order[e["id"]])
    corder = {c: k for k, c in enumerate(codes)}
    rv["points"] = dict(sorted(rv["points"].items(), key=lambda kv: corder[kv[0]]))
    dump(FILES["overrides"], ov)
    dump(FILES["review"], rv)
    dump(FILES["imports"], log)
    dump(FILES["history"], hist)
    for n in notices:
        print("お知らせ", n)

    res = subprocess.run([sys.executable, str(ROOT / "tools/build.py"), "--check"], capture_output=True, text=True)
    print(res.stdout.rstrip())
    if res.returncode != 0:
        for k, p in FILES.items():
            if k in backup:
                p.write_text(backup[k], encoding="utf-8")
            elif p.exists():
                p.unlink()
        sys.exit("検査が通らなかったので、取り込む前に戻した。上の FAIL を見て、監修した先生に確かめる。")
    print(f"取り込んだ。位置の修正は合計 {len(ov['edits'])}、監修の記録は {len(rv['points'])}。npm run build でアプリに反映する。")


if __name__ == "__main__":
    main(sys.argv[1:])
