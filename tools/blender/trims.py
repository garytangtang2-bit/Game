"""
交領、腰封的可平鋪貼圖（純 numpy + PIL 程序化繪製，不依賴外部素材）。

  交領 —— 深靛緞底，兩道金線鑲邊，中間一條淺藍絲線繡的卷草（波狀主莖 + 互生捲葉）。
  腰封 —— 緋紅織錦：上下深靛緣各一道金線；中間金線菱格，格內柿蒂紋小花（四瓣），交點綴小圓珠。

刺繡與織紋是「浮在布面上的線」，用高度圖表示，再直接換算成切線空間法線
（平鋪紋樣沒有對應的高模，業界做法同樣是由高度圖生成，例如 Substance Designer）。
UV 約定：
  交領 u：沿領長，每 1 單位 = 0.25 m（重複）；v：0.25–0.75 = 領寬 5.2 cm（t = 0 襟邊、1 內側）
  腰封 u：繞腰一圈 0–1；v：0–1 = 帶高（attire.sash 以實際高度線性分配）
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

import kit

BAND = np.array([0.030, 0.050, 0.112])
GOLD = np.array([0.60, 0.40, 0.11])
SILK_BLUE = np.array([0.26, 0.38, 0.52])
SASH_RED = np.array([0.40, 0.028, 0.034])
PETAL = np.array([0.80, 0.42, 0.40])


@dataclass
class Trim:
    albedo: np.ndarray
    height: np.ndarray   # 公尺
    rough: np.ndarray
    metal: np.ndarray


def smoothstep(a, b, x):
    return kit.smoothstep(a, b, x)


def _draw_tiled(w: int, h: int, ss: int, paint) -> np.ndarray:
    """以 ss 倍超取樣、水平三份拼接作畫（左右可無縫平鋪），回傳 0..1 覆蓋"""
    img = Image.new('L', (w * ss * 3, h * ss), 0)
    d = ImageDraw.Draw(img)
    for k in range(3):
        paint(d, (k - 1) * w * ss + w * ss, ss)
    img = img.crop((w * ss, 0, 2 * w * ss, h * ss)).resize((w, h), Image.LANCZOS)
    return np.asarray(img, np.float64) / 255.0


def height_to_normal(hgt: np.ndarray, du: float, dv: float) -> np.ndarray:
    """高度（公尺）→ 切線空間法線（+X = u 增加、+Y = v 增加 = 圖往上）；du、dv 為每像素公尺數，左右環繞"""
    dx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) / (2 * du)
    dy_rows = np.vstack([hgt[1:2] - hgt[0:1], (hgt[2:] - hgt[:-2]) / 2, hgt[-1:] - hgt[-2:-1]]) / dv
    dy = -dy_rows   # 列往下 = v 減少
    n = np.stack([-dx, -dy, np.ones_like(hgt)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


# ───────────────────────── 交領 ─────────────────────────

def collar(w: int = 1024, h: int = 512, seed: int = 3) -> tuple[Trim, float, float]:
    rng = np.random.default_rng(seed)
    U = 0.25            # 每單位 u 的長度
    V = 0.052 / 0.5     # 每單位 v 的長度
    v = 1 - (np.arange(h) + 0.5) / h
    t = np.repeat(((v - 0.25) / 0.5)[:, None], w, 1)   # 0 = 襟邊、1 = 內側
    half_line = 0.0008 / 0.052   # 金線半寬（t 單位）

    def line_t(t0):
        return smoothstep(half_line + 0.012, half_line - 0.012, np.abs(t - t0))
    gold = np.maximum(line_t(0.17), line_t(0.83))

    # 卷草：每 0.25 m 五個波，波峰處長出捲葉（隨機量先抽好：三份拼接要一模一樣才無縫）
    waves = 5
    jitter = rng.normal(0, 0.15, waves * 2)

    def paint_vine(d: ImageDraw.ImageDraw, x0: float, ss: int) -> None:
        def to_px(uu, tt):
            return (x0 + uu * w * ss, (1 - (0.25 + tt * 0.5)) * h * ss)
        n = 400
        pts = [to_px(i / n, 0.5 + 0.13 * math.sin(2 * math.pi * waves * i / n)) for i in range(n + 1)]
        d.line(pts, fill=255, width=int(0.0011 / U * w * ss))
        for k in range(waves * 2):
            u0 = (k + 0.5) / (waves * 2)
            up = 1 if k % 2 == 0 else -1
            tc = 0.5 + 0.13 * up
            # 捲葉：由主莖往外的一段漸彎曲線，末端打一個小渦
            a = math.pi / 2 * up + jitter[k]
            p = np.array([u0 * U, tc * 0.052])
            curl = []
            ang = a
            for s in range(40):
                curl.append(p.copy())
                ang -= up * (0.02 + 0.006 * s)
                p = p + 0.00045 * np.array([math.cos(ang) * 1.6, math.sin(ang)])
            px = [to_px(q[0] / U, q[1] / 0.052) for q in curl]
            d.line(px, fill=255, width=max(1, int(0.0008 / U * w * ss)))
            # 葉片：兩片小橢圓
            for side in (-1, 1):
                cx, cy = to_px(u0 + side * 0.018, tc - up * 0.05)
                rx, ry = 0.0035 / U * w * ss, 0.0012 / 0.104 * h * ss
                d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=255)

    vine = _draw_tiled(w, h, 3, paint_vine) * ((t > 0.24) & (t < 0.76))
    albedo = np.broadcast_to(BAND, (h, w, 3)).copy()
    sheen_var = 0.94 + 0.06 * np.sin(2 * math.pi * (np.arange(w)[None, :] / w * 60 + t * 3))   # 緞面經線的明暗
    albedo *= sheen_var[:, :, None]
    albedo = albedo * (1 - vine[:, :, None]) + SILK_BLUE * vine[:, :, None]
    albedo = albedo * (1 - gold[:, :, None]) + GOLD * gold[:, :, None]
    # 襟邊捲邊略深
    edge = smoothstep(0.05, 0.0, t) + smoothstep(0.95, 1.0, t)
    albedo *= (1 - 0.35 * edge)[:, :, None]
    stitch = 0.5 + 0.5 * np.sin(2 * math.pi * np.arange(w)[None, :] / w * U / 0.0018)
    hgt = gold * (0.00035 + 0.0001 * stitch) + vine * 0.00028 + 0.0004 * np.exp(-(t / 0.03) ** 2)
    rough = 0.36 + 0.06 * vine - 0.04 * gold
    rough = rough * (1 - gold) + 0.32 * gold
    return Trim(albedo, hgt, rough, 0.88 * gold), U / w, V / h


# ───────────────────────── 腰封 ─────────────────────────

def sash(w: int = 2048, h: int = 256, circumference: float = 0.95, height: float = 0.130) -> tuple[Trim, float, float]:
    du, dv = circumference / w, height / h
    x = (np.arange(w)[None, :] + 0.5) * du
    y = (1 - (np.arange(h)[:, None] + 0.5) / h) * height   # 由下緣往上（公尺）
    xx = np.broadcast_to(x, (h, w))
    yy = np.broadcast_to(y, (h, w))
    border = 0.011
    field = (yy > border) & (yy < height - border)
    # 菱格：繞腰整數個（無縫），菱形寬約 4 cm、高約 3.6 cm
    n_cols = int(round(circumference / 0.04))
    cw = circumference / n_cols
    fh = height - 2 * border
    n_rows = 3
    ch = fh / n_rows
    fx = (xx / cw) % 1.0
    fy = ((yy - border) / ch) % 1.0
    # 到菱形邊的距離：菱形 |px|/a + |py|/b = 1（a、b 為半寬、半高），以梯度長度換算成公尺
    a_, b_ = cw / 2, ch / 2
    f = np.abs((fx - 0.5) * cw) / a_ + np.abs((fy - 0.5) * ch) / b_ - 1
    dmd = np.abs(f) / math.hypot(1 / a_, 1 / b_)
    lattice = smoothstep(0.0011, 0.0005, dmd) * field
    # 菱心柿蒂紋：四瓣（上下左右），中心一點
    px = (fx - 0.5) * cw
    py = (fy - 0.5) * ch
    r = np.hypot(px, py)
    ang = np.arctan2(py, px)
    petal_r = 0.0068 * (0.55 + 0.45 * np.abs(np.cos(2 * ang)) ** 0.6)
    flower = smoothstep(petal_r + 0.0005, petal_r - 0.0005, r) * smoothstep(0.0012, 0.0018, r) * field
    dot = smoothstep(0.0014, 0.0009, r) * field
    # 菱格交點的小圓珠
    jx = ((xx / cw + 0.5) % 1.0 - 0.5) * cw
    jy = (((yy - border) / ch + 0.5) % 1.0 - 0.5) * ch
    bead = smoothstep(0.0022, 0.0016, np.hypot(jx, jy)) * field
    gold = np.clip(lattice + dot + bead, 0, 1)
    # 上下緣：深靛帶 + 一道金線
    band = 1 - field.astype(np.float64)
    bl = np.minimum(np.abs(yy - border * 0.5), np.abs(yy - (height - border * 0.5)))
    gold = np.maximum(gold, smoothstep(0.0009, 0.0004, bl))
    albedo = np.broadcast_to(SASH_RED, (h, w, 3)).copy()
    # 織錦地紋：斜紋（每 1.2 mm 一道）的明暗
    twill = 0.92 + 0.08 * np.sin(2 * math.pi * (xx + yy) / 0.0012)
    albedo *= twill[:, :, None]
    albedo = albedo * (1 - band[:, :, None]) + BAND * band[:, :, None]
    albedo = albedo * (1 - flower[:, :, None]) + PETAL * flower[:, :, None]
    albedo = albedo * (1 - gold[:, :, None]) + GOLD * gold[:, :, None]
    hgt = 0.00025 * gold + 0.0002 * flower + 0.00003 * twill + 0.0002 * band
    rough = 0.48 - 0.06 * band
    rough = rough * (1 - flower) + 0.42 * flower
    rough = rough * (1 - gold) + 0.32 * gold
    return Trim(albedo, hgt, rough, 0.88 * gold), du, dv


# ───────────────────────── 輸出 ─────────────────────────

def save(name: str, trim: Trim, du: float, dv: float, out: Path) -> dict[str, Path]:
    paths = {k: out / f'{name}_{k}.png' for k in ('albedo', 'normal', 'arm')}
    kit.save_png(trim.albedo, paths['albedo'], srgb=True)
    kit.save_png(height_to_normal(trim.height, du, dv), paths['normal'])
    # AO：凹處（刺繡之間的布面）略暗
    hn = (trim.height - trim.height.min()) / (np.ptp(trim.height) + 1e-9)
    ao = 0.85 + 0.15 * hn
    kit.save_png(np.stack([ao, trim.rough, trim.metal], -1), paths['arm'])
    return paths


def build(out: Path, sash_circumference: float) -> dict[str, dict[str, Path]]:
    c, cdu, cdv = collar()
    s, sdu, sdv = sash(circumference=sash_circumference)
    return {'Collar': save('collar', c, cdu, cdv, out), 'Sash': save('sash', s, sdu, sdv, out)}
