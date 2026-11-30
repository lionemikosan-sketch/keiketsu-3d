#!/usr/bin/env python3
"""アプリのアイコン（docs/icon-180/192/512.png）を作る。オレンジの角丸に、白い人の形と経穴の点。"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "docs"
OR, OR_D, WHITE = (242, 106, 27), (212, 82, 10), (255, 255, 255)


def icon(size, maskable_pad=0.0):
    S = 1024
    im = Image.new("RGBA", (S, S), OR + (255,))
    d = ImageDraw.Draw(im)
    # 上から下へ少し濃く
    for y in range(S):
        t = y / S
        d.line([(0, y), (S, y)], fill=tuple(int(a + (b - a) * t * 0.6) for a, b in zip(OR, OR_D)))
    k = 1 - maskable_pad
    cx = S / 2
    def P(x, y): return (cx + (x - cx) * k, S / 2 + (y - S / 2) * k)
    def ell(x0, y0, x1, y1, fill):
        a, b = P(x0, y0), P(x1, y1)
        d.ellipse([a, b], fill=fill)
    def rr(x0, y0, x1, y1, r, fill):
        a, b = P(x0, y0), P(x1, y1)
        d.rounded_rectangle([a, b], radius=r * k, fill=fill)
    # 人の形（頭・胴・腕・脚）
    ell(432, 150, 592, 310, WHITE)
    rr(380, 330, 644, 640, 90, WHITE)
    rr(300, 350, 372, 640, 36, WHITE)
    rr(652, 350, 724, 640, 36, WHITE)
    rr(400, 600, 500, 900, 46, WHITE)
    rr(524, 600, 624, 900, 46, WHITE)
    # 経脈の線と経穴の点
    pts = [(512, 380), (512, 450), (512, 520), (512, 590)]
    a, b = P(512, 360), P(512, 610)
    d.line([a, b], fill=OR, width=int(18 * k))
    for x, y in pts:
        ell(x - 30, y - 30, x + 30, y + 30, OR)
        ell(x - 13, y - 13, x + 13, y + 13, WHITE)
    for x, y in [(336, 500), (688, 500), (450, 760), (574, 760)]:
        ell(x - 22, y - 22, x + 22, y + 22, OR)
    return im.resize((size, size), Image.LANCZOS).convert("RGB")


icon(180).save(OUT / "icon-180.png")
icon(192).save(OUT / "icon-192.png")
icon(512, 0.18).save(OUT / "icon-512.png")
print("アイコンを書き出した")
