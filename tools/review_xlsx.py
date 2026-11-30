#!/usr/bin/env python3
"""監修表（Excel）の書き出しと取り込み。

  python3 tools/review_xlsx.py export [出力.xlsx]   data/build/points-ja.json から監修表を作る
  python3 tools/review_xlsx.py import <監修表.xlsx>  記入された監修表を data/review/review.json に取り込む
                                                    （記入のある行だけを書き換える。記録を消すときは review.json を直す）

取り込んだあとは python3 tools/build.py を流して、統合データに反映する。
openpyxl を使う。入っていなければ PYTHONPATH に openpyxl のあるフォルダを足して実行する
（このパソコンでは .build/jesc4-check/pylib）。
"""
import json
import sys
from datetime import date, datetime
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "data/build/points-ja.json"
REVIEW = ROOT / "data/review/review.json"
DEFAULT_OUT = ROOT / "監修/経穴監修表.xlsx"
VIEWER = "https://lionemikosan-sketch.github.io/keiketsu-3d/#"   # このアプリ（GitHub Pages）。#LU7_L でその穴を開いた状態で始まる

FN = "Hiragino Sans"
ORANGE, ORANGE_LIGHT, ORANGE_PALE = "E8730C", "FCE4CC", "FFF5EB"
OK_FILL, NG_FILL = "E2EFDA", "F8CBAD"
STATUSES = ["未確認", "OK", "要修正"]

# 監修表の列。key は取り込みで使う名前。edit=True が監修者の記入欄
COLS = [
    ("no", "No", 5, False),
    ("code", "コード", 8, False),
    ("meridian", "経絡", 13, False),
    ("name", "穴名", 10, False),
    ("yomi", "よみ", 13, False),
    ("name_zh", "中国名（Acu361）", 11, False),
    ("tags", "要穴の分類", 22, False),
    ("location", "取り方（未照合）", 46, False),
    ("link", "3Dで見る", 11, False),
    ("coord", "位置", 9, True),
    ("namecls", "名前・分類", 10, True),
    ("torikata", "取り方", 9, True),
    ("note", "修正内容・メモ", 40, True),
    ("by", "監修者", 11, True),
    ("date", "日付", 12, True),
]
COL = {k: i + 1 for i, (k, *_ ) in enumerate(COLS)}
HEAD = {h: k for k, h, *_ in COLS}


def font(**kw):
    return Font(name=FN, size=kw.pop("size", 10), **kw)


THIN = Side(style="thin", color="D9D9D9")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP = Alignment(wrap_text=True, vertical="top")
CENTER = Alignment(horizontal="center", vertical="top", wrap_text=True)


def sheet_table(wb, title, cols, rows, caption, num_col):
    """見出しつきの読むだけの表。rows が空なら「まだありません」"""
    ws = wb.create_sheet(title)
    ws.cell(1, 1, caption).font = font(color="666666")
    for j, (h, w) in enumerate(cols, start=1):
        c = ws.cell(2, j, h)
        c.font = font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="7F7F7F")
        c.alignment = CENTER
        c.border = BORDER
        ws.column_dimensions[c.column_letter].width = w
    if not rows:
        ws.cell(3, 1, "まだありません").font = font(color="666666")
    for i, row in enumerate(rows, start=3):
        for j, v in enumerate(row, start=1):
            c = ws.cell(i, j, v)
            c.font = font()
            c.border = BORDER
            c.alignment = CENTER if num_col and j == num_col else WRAP
    ws.freeze_panes = "A3"
    if rows:
        ws.auto_filter.ref = f"A2:{ws.cell(2, len(cols)).column_letter}{len(rows) + 2}"
    return ws


def export(out):
    data = json.loads(BUILD.read_text(encoding="utf-8"))
    _rv = json.loads(REVIEW.read_text(encoding="utf-8"))
    review = dict(_rv["points"])
    review["__terms__"] = _rv.get("terms", {})
    mer = {m["id"]: m for m in data["meridians"]}
    pts = data["points"]
    n = len(pts)
    last = n + 1

    wb = Workbook()
    wb.calculation.fullCalcOnLoad = True

    # ---------------- 使い方
    ws = wb.active
    ws.title = "使い方"
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 16
    ws.column_dimensions["B"].width = 90
    r = 1
    ws.cell(r, 1, "経穴監修表（東洋医学3Dアトラス）").font = font(size=16, bold=True, color=ORANGE)
    r += 1
    ws.cell(r, 1, f"データ作成日 {data['built']}　／　位置の出典 Acu361 {data['source']['version']}（WHO 2008 の361穴）").font = font(color="666666")
    r += 2
    steps = [
        ("目的", "3Dアトラスに載せる361穴の、位置・名前と分類・取り方の文を、鍼灸師の先生に確かめていただくための表です。"
                 "アプリの経穴の位置はAIで決めず、Acu361（7人の鍼灸師の合議で決めた公開データ）を使い、この表の監修結果で直します。"),
        ("1. 位置を見る", "「監修表」の「3Dで見る」をクリックすると、経穴3Dアトラスでその穴の位置が開きます（左右がある穴は左側）。"
                         "回転・拡大して、教科書の取穴部位と合っているかを見てください。"),
        ("2. 選ぶ", "オレンジ色の列（位置・名前と分類・取り方）を、それぞれ「OK」か「要修正」から選びます。まだ見ていないものは「未確認」のままにします。"),
        ("3. 書く", "「要修正」にしたときは「修正内容・メモ」に、正しい場所や名前と、根拠（教科書の書名とページなど）を書いてください。"
                   "位置は「〜の下方1寸、もう少し外側」のような言葉で構いません。灰色の列（穴名や取り方の文）は直接書き換えず、メモに書いてください。"),
        ("4. 名前と日付", "「監修者」にお名前、「日付」に確かめた日を入れます。"),
        ("5. 返す", "記入したファイルをそのまま返してください。取り込むと、アプリのデータに監修結果が入ります。位置の修正は、のちの段階で3D画面から行います。"),
    ]
    for k, v in steps:
        a = ws.cell(r, 1, k)
        a.font = font(bold=True)
        a.alignment = WRAP
        b = ws.cell(r, 2, v)
        b.font = font()
        b.alignment = WRAP
        ws.row_dimensions[r].height = 15 * (1 + len(v) // 52)
        r += 1
    r += 1
    ws.cell(r, 1, "選ぶ値の意味").font = font(size=12, bold=True)
    r += 1
    for k, v, fill in [("未確認", "まだ見ていない（はじめはすべてこれ）", None),
                       ("OK", "教科書と合っている。このまま使ってよい", OK_FILL),
                       ("要修正", "直す必要がある。「修正内容・メモ」に内容を書く", NG_FILL)]:
        a = ws.cell(r, 1, k)
        a.font = font(bold=True)
        a.border = BORDER
        a.alignment = CENTER
        if fill:
            a.fill = PatternFill("solid", fgColor=fill)
        ws.cell(r, 2, v).font = font()
        r += 1
    r += 1
    ws.cell(r, 1, "記入の例").font = font(size=12, bold=True)
    r += 1
    ex_head = ["コード", "穴名", "位置", "名前・分類", "取り方", "修正内容・メモ", "監修者", "日付"]
    ex_row = ["LU7", "列欠", "要修正", "OK", "OK", "もう少し橈骨茎状突起の上寄り（新版 経絡経穴概論 p.○○）", "山田 太郎", "2026-12-01"]
    ws.cell(r, 2, "（この例は取り込まれません）").font = font(color="666666")
    r += 1
    ws.cell(r, 1, "見出し").font = font(bold=True)
    ws.cell(r, 2, "　｜　".join(ex_head)).font = font()
    r += 1
    ws.cell(r, 1, "記入").font = font(bold=True)
    ws.cell(r, 2, "　｜　".join(ex_row)).font = font()
    ws.cell(r, 2).alignment = WRAP
    r += 2
    ws.cell(r, 1, "注意").font = font(size=12, bold=True)
    r += 1
    for v in ["「取り方」の文は、以前に経穴暗唱アプリ用に標準部位を要約したもので、まだ教科書と照らし合わせていません。",
              "Acu361 の位置は WHO 2008 の基準で決めたものです。日本の教科書と解釈が違う穴があるかもしれません。",
              "位置・経脈のデータは CC BY-SA 4.0 です（「出典」シート）。監修で直した位置も同じ条件で公開します。"]:
        c = ws.cell(r, 2, "・" + v)
        c.font = font()
        c.alignment = WRAP
        ws.row_dimensions[r].height = 30
        r += 1

    # ---------------- 監修表
    sh = wb.create_sheet("監修表")
    for k, h, w, edit in COLS:
        c = sh.cell(1, COL[k], h)
        c.font = font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor=ORANGE if edit else "7F7F7F")
        c.alignment = CENTER
        c.border = BORDER
        sh.column_dimensions[c.column_letter].width = w
    sh.row_dimensions[1].height = 22
    edit_fill = PatternFill("solid", fgColor=ORANGE_PALE)
    for i, p in enumerate(pts, start=2):
        rv = review.get(p["code"], {})
        site = p["sites"][0]["id"]
        vals = {
            "no": i - 1, "code": p["code"], "meridian": mer[p["meridian"]]["name"],
            "name": p["name"], "yomi": p["yomi"], "name_zh": p["name_zh"],
            "tags": "、".join(t["label"] for t in p["tags"]),
            "location": p["location"], "link": "3Dで見る",
            "coord": rv.get("coord", "未確認"), "namecls": rv.get("name", "未確認"), "torikata": rv.get("torikata", "未確認"),
            "note": rv.get("note"), "by": rv.get("by"),
            "date": datetime.strptime(rv["date"], "%Y-%m-%d") if rv.get("date") else None,
        }
        for k, h, w, edit in COLS:
            c = sh.cell(i, COL[k], vals[k])
            c.font = font()
            c.border = BORDER
            c.alignment = CENTER if k in ("no", "code", "coord", "namecls", "torikata", "link", "date") else WRAP
            if edit:
                c.fill = edit_fill
        lk = sh.cell(i, COL["link"])
        lk.hyperlink = VIEWER + site
        lk.font = font(color="0563C1", underline="single")
        sh.cell(i, COL["date"]).number_format = "yyyy-mm-dd"
    dv = DataValidation(type="list", formula1='"' + ",".join(STATUSES) + '"', allow_blank=False,
                        showErrorMessage=True, errorTitle="選べる値", error="未確認・OK・要修正 から選んでください")
    sh.add_data_validation(dv)
    for k in ("coord", "namecls", "torikata"):
        L = sh.cell(1, COL[k]).column_letter
        dv.add(f"{L}2:{L}{last}")
        sh.conditional_formatting.add(f"{L}2:{L}{last}", FormulaRule(formula=[f'{L}2="OK"'], fill=PatternFill("solid", fgColor=OK_FILL)))
        sh.conditional_formatting.add(f"{L}2:{L}{last}", FormulaRule(formula=[f'{L}2="要修正"'], fill=PatternFill("solid", fgColor=NG_FILL), font=Font(name=FN, bold=True, color="C00000")))
    dd = DataValidation(type="date", operator="greaterThan", formula1="DATE(2026,1,1)", allow_blank=True,
                        showErrorMessage=True, errorTitle="日付", error="日付を 2026-12-01 のように入れてください")
    sh.add_data_validation(dd)
    dd.add(f"{sh.cell(1, COL['date']).column_letter}2:{sh.cell(1, COL['date']).column_letter}{last}")
    sh.freeze_panes = sh.cell(2, COL["yomi"])
    sh.auto_filter.ref = f"A1:{sh.cell(1, len(COLS)).column_letter}{last}"

    # ---------------- 進み具合（数式で数える）
    pr = wb.create_sheet("進み具合")
    pr.column_dimensions["A"].width = 16
    for L in "BCDEFGH":
        pr.column_dimensions[L].width = 11
    pr.cell(1, 1, "監修の進み具合（監修表の記入から自動で数えます）").font = font(size=12, bold=True)
    head = ["経絡", "穴数"] + [f"{h}{s}" for h in ("位置", "名前分類", "取り方") for s in ("OK", "要修正")]
    for j, h in enumerate(head, start=1):
        c = pr.cell(3, j, h)
        c.font = font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor=ORANGE)
        c.alignment = CENTER
        c.border = BORDER
    pr.column_dimensions["A"].width = 18
    mcol = sh.cell(1, COL["meridian"]).column_letter
    rng = lambda k: f"監修表!${sh.cell(1, COL[k]).column_letter}$2:${sh.cell(1, COL[k]).column_letter}${last}"
    r0 = 4
    for j, m in enumerate(data["meridians"]):
        rr = r0 + j
        pr.cell(rr, 1, m["name"]).font = font()
        pr.cell(rr, 2, f'=COUNTIF({rng("meridian")},$A{rr})')
        col = 3
        for k in ("coord", "namecls", "torikata"):
            for s in ("OK", "要修正"):
                pr.cell(rr, col, f'=COUNTIFS({rng("meridian")},$A{rr},{rng(k)},"{s}")')
                col += 1
        for jj in range(1, 9):
            pr.cell(rr, jj).border = BORDER
            if jj > 1:
                pr.cell(rr, jj).font = font()
                pr.cell(rr, jj).alignment = CENTER
    tr = r0 + len(data["meridians"])
    pr.cell(tr, 1, "合計").font = font(bold=True)
    for jj in range(2, 9):
        L = pr.cell(3, jj).column_letter
        c = pr.cell(tr, jj, f"=SUM({L}{r0}:{L}{tr - 1})")
        c.font = font(bold=True)
        c.alignment = CENTER
        c.border = BORDER
    pr.cell(tr, 1).border = BORDER
    pr.cell(tr + 2, 1, "位置を見終えた割合").font = font(bold=True)
    c = pr.cell(tr + 2, 2, f"=IF(B{tr}=0,0,(C{tr}+D{tr})/B{tr})")
    c.number_format = "0%"
    c.font = font(bold=True, color=ORANGE)
    pr.freeze_panes = "B4"

    # ---------------- 要穴の一覧
    yk = wb.create_sheet("要穴の一覧")
    for j, (h, w) in enumerate([("分類", 18), ("経絡", 16), ("穴名", 10), ("コード", 8), ("要穴としての名前", 26)], start=1):
        c = yk.cell(1, j, h)
        c.font = font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="7F7F7F")
        c.alignment = CENTER
        yk.column_dimensions[c.column_letter].width = w
    cat_order = {c["id"]: i for i, c in enumerate(data["categories"])}
    cat_label = {c["id"]: (c.get("group", "") + "・" if c.get("group") else "") + c["label"] for c in data["categories"]}
    rows = [(cat_order[t["cat"]], i, cat_label[t["cat"]], mer[p["meridian"]]["name"], p["name"], p["code"], t["label"])
            for i, p in enumerate(pts) for t in p["tags"]]
    for rr, row in enumerate(sorted(rows), start=2):
        for j, v in enumerate(row[2:], start=1):
            c = yk.cell(rr, j, v)
            c.font = font()
            c.border = BORDER
    yk.freeze_panes = "A2"
    yk.auto_filter.ref = f"A1:E{len(rows) + 1}"

    # ---------------- 位置の修正（監修で直した位置。データに入っているもの）
    pos_rows = []
    for p in pts:
        for st in p["sites"]:
            if st["src"] == "acu361":
                continue
            d = sum((a - b) ** 2 for a, b in zip(st["pos"], st["original_pos"])) ** 0.5
            pos_rows.append([mer[p["meridian"]]["name"], p["name"], p["code"], {"L": "左", "R": "右", "M": "正中"}[st["side"]],
                             round(d, 1), "反対側の鏡像" if "鏡像" in st["src"] else "直接", st.get("by", ""), st.get("date", ""), st.get("reason", "")])
    sheet_table(wb, "位置の修正", [("経絡", 16), ("穴名", 10), ("コード", 8), ("側", 6), ("Acu361 からの距離 mm", 12), ("直し方", 12),
                                   ("監修者", 12), ("日付", 12), ("理由", 40)], pos_rows,
                "監修で直した位置（取り込み済みのもの）。Acu361 の位置からの距離つき。", 5)

    # ---------------- 履歴（取り込みで変わった中身）
    hist_path = ROOT / "data/review/history.json"
    hist = json.loads(hist_path.read_text(encoding="utf-8"))["changes"] if hist_path.exists() else []
    by_code = {p["code"]: p for p in pts}
    hrows = []
    for h in reversed(hist):
        code = h.get("code") or h["id"].rsplit("_", 1)[0]
        nm = by_code[code]["name"] if code in by_code else ""
        fmt = lambda v: "" if not v else (", ".join(f"{x:.1f}" for x in v) if isinstance(v, list) else "・".join(f"{k}:{x}" for k, x in v.items()))
        hrows.append([h["time"].replace("T", " "), h.get("by") or "", h["kind"], nm, h.get("id") or code,
                      fmt(h.get("before")) or ("Acu361 の位置" if h["kind"] == "位置" else ""),
                      fmt(h.get("after")) or ("Acu361 の位置" if h["kind"] == "位置" else ""), h.get("reason") or h.get("note") or "", h["file"]])
    sheet_table(wb, "履歴", [("取り込んだ日時", 18), ("監修者", 12), ("種類", 10), ("穴名", 10), ("点", 9), ("前", 26), ("後", 26), ("理由・メモ", 30), ("ファイル", 30)],
                hrows, "取り込みで変わった中身（新しい順）。位置は x, y, z（mm）。", None)

    # ---------------- 骨度と解剖名（監修待ちの用語。修正案・メモを書いてもらう）
    rul = json.loads((ROOT / "data/ja/rulers.json").read_text(encoding="utf-8"))
    anat = json.loads((ROOT / "data/ja/anatomy.json").read_text(encoding="utf-8"))
    lmsrc_p = ROOT / "data/build/landmarks.json"
    lmsrc = json.loads(lmsrc_p.read_text(encoding="utf-8"))["landmarks"] if lmsrc_p.exists() else {}
    terms_rv = review.get("__terms__", {})
    lmname = {k: v["name"] for k, v in rul["landmarks"].items()}
    term_rows = []
    for r in rul["rulers"]:
        nm = r.get("label") or (f"両{lmname[r['from']]}間" if r["sides"] == "LR" else f"{lmname[r['from']]}〜{lmname[r['to']]}")
        term_rows.append(("骨度", r["id"], f"{nm}　{r['cun']}寸", f"{rul['regions'][r['region']]}。まっすぐ結ぶ"))
    for k, v in rul["landmarks"].items():
        srcs = sorted({val for key, val in lmsrc.items() if key.rsplit("_", 1)[0] == k})
        term_rows.append(("骨度の目印", k, v["name"], v["how"] + ("（" + "／".join(srcs) + "）" if srcs else "")))
    for kind, label in (("bone", "骨"), ("muscle", "筋")):
        for en, ja in anat[kind].items():
            term_rows.append((label, en, ja, ""))
    tw = wb.create_sheet("骨度と解剖名")
    tw.cell(1, 1, "骨度の物差し・その端の目印の決め方・筋肉と骨の日本語名（すべて監修待ち）。直した方がよいものは「修正案」と「メモ」に書いてください。").font = font(color="666666")
    tcols = [("種類", 10), ("項目", 34), ("日本語（案）", 30), ("決め方・説明", 50), ("修正案", 26), ("メモ", 30)]
    for j, (h, w) in enumerate(tcols, start=1):
        c = tw.cell(2, j, h)
        c.font = font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor=ORANGE if j >= 5 else "7F7F7F")
        c.alignment = CENTER
        c.border = BORDER
        tw.column_dimensions[c.column_letter].width = w
    for i, (kind, key, ja, how) in enumerate(term_rows, start=3):
        prev = terms_rv.get(key, {})
        for j, v in enumerate((kind, key, ja, how, prev.get("suggest"), prev.get("note")), start=1):
            c = tw.cell(i, j, v)
            c.font = font()
            c.border = BORDER
            c.alignment = WRAP
            if j >= 5:
                c.fill = PatternFill("solid", fgColor=ORANGE_PALE)
    tw.freeze_panes = "C3"
    tw.auto_filter.ref = f"A2:F{len(term_rows) + 2}"

    # ---------------- 出典
    sr = wb.create_sheet("出典")
    sr.column_dimensions["A"].width = 110
    lines = ["出典とライセンス", "",
             "経穴の位置・経脈の線・人体モデル：Acu361 " + data["source"]["version"] + "（" + data["source"]["repository"] + "、doi:" + data["source"]["doi"] + "）CC BY-SA 4.0",
             "人体モデルの元：", *["　" + a for a in data["attribution"][1:]], "",
             "穴名の並びと361穴：WHO Standard Acupuncture Point Locations in the Western Pacific Region (2008)",
             "日本語の穴名・読み・要穴の分類・取り方の文：経穴暗唱アプリ（自作）から写したもの", "",
             "位置・経脈のデータを改変したもの（監修で直した位置を含む）は、CC BY-SA 4.0 で公開し、上の出典を表示します。"]
    for i, v in enumerate(lines, start=1):
        c = sr.cell(i, 1, v)
        c.font = font(size=12 if i == 1 else 10, bold=(i == 1))
        c.alignment = WRAP

    # 開いたときは「使い方」。2枚が同時に選ばれた状態（グループ）にしない
    for s in wb.worksheets:
        s.sheet_view.tabSelected = s.title == "使い方"
    wb.active = 0
    out.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out)
    print(f"書き出した: {out}（{n} 穴、要穴 {len(rows)} 件）")


def _text(v):
    if v is None:
        return ""
    if isinstance(v, (datetime, date)):
        return v.strftime("%Y-%m-%d")
    return str(v).strip()


def do_import(path):
    data = json.loads(BUILD.read_text(encoding="utf-8"))
    by_code = {p["code"]: p for p in data["points"]}
    old = json.loads(REVIEW.read_text(encoding="utf-8"))
    wb = load_workbook(path, data_only=True)
    if "監修表" not in wb.sheetnames:
        sys.exit("「監修表」シートがない")
    sh = wb["監修表"]
    head = {}
    for c in sh[1]:
        k = HEAD.get(_text(c.value))
        if k:
            head[k] = c.column
    need = {"code", "coord", "namecls", "torikata", "note", "by", "date"}
    if need - set(head):
        sys.exit("見出しが見つからない: " + "、".join(h for k, h, *_ in COLS if k in need - set(head)))
    errors, touched, got, seen = [], [], {}, set()
    for row in range(2, sh.max_row + 1):
        val = lambda k: _text(sh.cell(row, head[k]).value) if k in head else ""
        code = val("code")
        if not code:
            continue
        if code not in by_code:
            errors.append(f"{row}行目: 知らないコード {code}")
            continue
        if code in seen:
            errors.append(f"{row}行目: {code} が2回ある")
            continue
        seen.add(code)
        p = by_code[code]
        rec = {"coord": val("coord") or "未確認", "name": val("namecls") or "未確認", "torikata": val("torikata") or "未確認"}
        for k, v in rec.items():
            if v not in STATUSES:
                errors.append(f"{row}行目 {code} {p['name']}: 「{v}」は選べる値でない（未確認・OK・要修正）")
        if "要修正" in rec.values() and not val("note"):
            errors.append(f"{row}行目 {code} {p['name']}: 要修正なのに修正内容・メモが空")
        for k in ("note", "by", "date"):
            if val(k):
                rec[k] = val(k)
        # 灰色の列が直接書き換えられていたら知らせる（データには入れない。メモとして扱う）
        for k, ref in (("name", p["name"]), ("location", p["location"])):
            if k in head and val(k) and val(k) != ref:
                touched.append(f"{code} {p['name']} の「{dict((a, b) for a, b, *_ in COLS)[k]}」が書き換えられている: {val(k)}")
        if any(rec[k] != "未確認" for k in ("coord", "name", "torikata")) or rec.get("note"):
            got[code] = rec
    missing = set(by_code) - seen
    if missing:
        errors.append(f"表にない穴が {len(missing)} ある（行を消した？）: {'、'.join(sorted(missing)[:10])}")
    for t in touched:
        print("WARN", t)
    if errors:
        for e in errors:
            print("FAIL", e)
        sys.exit(f"取り込みを止めた（{len(errors)} 件）。review.json は変えていない。")
    # 足し合わせる：記入のある行だけを書き換え、記入のない行はこれまでの記録（アプリの監修モードから取り込んだものなど）を残す
    merged = dict(old["points"])
    changed = 0
    for c, rec in got.items():
        newrec = {**merged.get(c, {}), **rec}
        if newrec != merged.get(c):
            changed += 1
        merged[c] = newrec
    kept = len([c for c in old["points"] if c not in got])
    old["points"] = dict(sorted(merged.items(), key=lambda kv: list(by_code).index(kv[0])))
    # 骨度と解剖名のシート：修正案・メモのある行を review.json の terms に入れる（足し合わせ）
    nterms = 0
    if "骨度と解剖名" in wb.sheetnames:
        tw = wb["骨度と解剖名"]
        terms = dict(old.get("terms", {}))
        for row in tw.iter_rows(min_row=3, values_only=True):
            kind, key, ja, _, sug, note = (list(row) + [None] * 6)[:6]
            if not key or not (sug or note):
                continue
            rec = {"kind": kind, "current": ja}
            if sug:
                rec["suggest"] = _text(sug)
            if note:
                rec["note"] = _text(note)
            if terms.get(key) != rec:
                nterms += 1
            terms[key] = rec
        old["terms"] = terms
    old["imported_from"] = Path(path).name
    old["imported"] = date.today().isoformat()
    REVIEW.write_text(json.dumps(old, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    cnt = lambda k, s: sum(1 for r in got.values() if r[k] == s)
    print(f"取り込んだ: 記入のある穴 {len(got)}（前回から変わった {changed}）。記入のない行は、これまでの記録 {kept} 件をそのまま残した")
    print(f"  位置 OK {cnt('coord', 'OK')}・要修正 {cnt('coord', '要修正')}／名前・分類 OK {cnt('name', 'OK')}・要修正 {cnt('name', '要修正')}／取り方 OK {cnt('torikata', 'OK')}・要修正 {cnt('torikata', '要修正')}")
    if nterms:
        print(f"  骨度と解剖名の修正案・メモ {nterms} 件（data/review/review.json の terms。data/ja/ の表に反映するかを確かめてから直す）")
    print("次に python3 tools/build.py を流して、統合データに反映する。")


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "export":
        export(Path(sys.argv[2]) if len(sys.argv) > 2 else DEFAULT_OUT)
    elif len(sys.argv) >= 3 and sys.argv[1] == "import":
        do_import(sys.argv[2])
    else:
        sys.exit(__doc__)
