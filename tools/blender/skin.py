"""
主角皮膚與妝容（全部程序化自製；只讀 MakeHuman CC0 的 UV 遮罩定位嘴唇、耳、指甲）。

流程（與商業遊戲角色貼圖同一套路）：
  1. 光柵化：在身體 UV（MakeHuman 預設 UV）逐像素求三角形與重心座標 → 靜止姿勢下的 3D 位置、法線。
  2. 繪製（2× 超取樣後縮小）：
     膚色（血色、黑色素的低頻變化 + 細斑）、髮際線與頭皮髮色、柳葉眉（眉粉 + 逐根毛流）、
     眼線（外眼角微垂）、桃花眼影、臥蠶提亮、腮紅、咬唇漸層、花鈿（五瓣梅）、淚痣、指節與指尖血色、指甲。
  3. 高度圖：雙眼皮摺線、臥蠶、唇紋、指節紋、指甲邊、皮膚細紋 →
     高模（細分兩級 + 凹凸）用 Cycles 烘焙成低模切線空間法線；再連同眼球、衣領、外袍烘焙 AO。
輸出 2048²：albedo（sRGB）、normal、arm（R=AO、G=粗糙度、B=金屬度）。

臉部特徵用「圓柱展開座標」(s, z)：s = R0·atan2(x, −(y − YC))。正面附近 s ≈ x，臉側不會被正投影壓扁。
Blender 座標：+x = 角色左側、−y = 前、z = 上。左右對稱的特徵以 |s| 計算，再加少量不對稱雜訊。
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import bpy
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

import kit
import mhdata
from fabric import dilate, fbm3, smoothstep, vnoise3

SIZE = 2048
SS = 2                 # 繪製超取樣倍數
HSCALE = 0.001         # 高度圖編碼：存 0.5 + h / HSCALE（h 單位公尺）；凹凸節點距離同值
YC = -0.02             # 頭部圓柱軸（y）
R0 = 0.10              # 圓柱展開半徑：正臉 s ≈ x

MASKS = mhdata.MH / 'textures'


def lin(srgb: tuple[float, float, float]) -> np.ndarray:
    """0..255 的 sRGB → 線性"""
    c = np.asarray(srgb, np.float64) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


# 顏色（線性）
SKIN = lin((224, 186, 166))          # 白皙偏暖的膚底
HEMO = np.array([0.04, 0.95, 0.78])  # 血色吸收（吃掉綠、藍 → 偏紅）
MELA = np.array([0.55, 0.80, 1.15])  # 黑色素吸收（整體變暗、偏黃）
HAIR = lin((24, 18, 16))             # 髮色（頭皮、髮際）
BROW = lin((34, 22, 16))             # 眉毛：暖深棕黑
BROW_POWDER = lin((54, 38, 30))      # 眉粉：柔暖深棕（設定圖眉色深，遊戲距離要讀到眉形）
LINER = lin((18, 12, 12))            # 眼線：細緻深墨棕
SHADOW_TINT = np.array([0.97, 0.70, 0.68])   # 桃花眼影（乘色）
BLUSH_TINT = np.array([1.0, 0.56, 0.58])     # 腮紅：玫瑰粉柔乘色（細節清單第 019 項約 #E49A93，唔係杏色）
LIP_IN = lin((136, 18, 26))          # 咬唇：深珊瑚緋紅（內深暈染）
LIP_MID = lin((196, 58, 56))         # 中段：明潤珊瑚紅
LIP_OUT = lin((216, 108, 104))       # 唇緣：淺柔珊瑚粉（形成清晰內深外淺漸變）
HUADIAN = lin((176, 26, 30))         # 花鈿：朱紅
HUADIAN_ON = False                   # 設定圖細節清單第 021 項：額頭冇花鈿，所以唔畫（保留函數方便日後其他角色用）
GOLD = lin((214, 160, 70))
NAIL = lin((236, 186, 178))
MOUTH_IN = lin((96, 20, 26))
WET = lin((196, 120, 116))           # 眼瞼內緣（淚線、結膜）


# ───────────────────────── 光柵化 ─────────────────────────

@dataclass
class Texels:
    """UV 島內每個像素：影像座標與靜止姿勢下的表面屬性"""
    size: int
    iy: np.ndarray       # (N,)
    ix: np.ndarray
    P: np.ndarray        # (N, 3) 位置
    N: np.ndarray        # (N, 3) 法線
    vert: np.ndarray     # (N,) 最近的頂點（取骨骼權重用）

    def image(self, vals: np.ndarray, fill: float | np.ndarray = 0.0) -> np.ndarray:
        shape = (self.size, self.size) + vals.shape[1:]
        out = np.empty(shape, np.float32)
        out[...] = fill
        out[self.iy, self.ix] = vals
        return out

    @property
    def mask(self) -> np.ndarray:
        m = np.zeros((self.size, self.size), bool)
        m[self.iy, self.ix] = True
        return m


def rasterize(obj: bpy.types.Object, size: int) -> Texels:
    """
    逐三角形在 UV 空間掃描像素中心，求重心座標後內插頂點位置與法線。
    UV (u, v) → 影像 (列 = (1 − v)·size − 0.5, 行 = u·size − 0.5)，第 0 列在上。
    """
    me = obj.data
    me.calc_loop_triangles()
    T = len(me.loop_triangles)
    tv = np.empty(T * 3, np.int64)
    tl = np.empty(T * 3, np.int64)
    me.loop_triangles.foreach_get('vertices', tv)
    me.loop_triangles.foreach_get('loops', tl)
    tv, tl = tv.reshape(T, 3), tl.reshape(T, 3)
    uv = np.empty(len(me.loops) * 2, np.float64)
    me.uv_layers.active.data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    V = np.array([v.co for v in me.vertices], np.float64)
    Nv = np.array([v.normal for v in me.vertices], np.float64)

    tri = -np.ones((size, size), np.int32)
    bary = np.zeros((size, size, 3), np.float32)
    px = np.stack([uv[tl][..., 0] * size - 0.5, (1 - uv[tl][..., 1]) * size - 0.5], -1)  # (T, 3, 2) = (x, y)
    for t in range(T):
        (ax, ay), (bx, by), (cx, cy) = px[t]
        x0, x1 = max(int(math.ceil(min(ax, bx, cx))), 0), min(int(math.floor(max(ax, bx, cx))), size - 1)
        y0, y1 = max(int(math.ceil(min(ay, by, cy))), 0), min(int(math.floor(max(ay, by, cy))), size - 1)
        if x1 < x0 or y1 < y0:
            continue
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(den) < 1e-12:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        l0 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / den
        l1 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / den
        l2 = 1 - l0 - l1
        inside = (l0 >= -1e-6) & (l1 >= -1e-6) & (l2 >= -1e-6)
        if not inside.any():
            continue
        yy, xx = ys[inside], xs[inside]
        tri[yy, xx] = t
        bary[yy, xx] = np.stack([l0[inside], l1[inside], l2[inside]], -1)
    iy, ix = np.nonzero(tri >= 0)
    t = tri[iy, ix]
    b = bary[iy, ix].astype(np.float64)
    P = (V[tv[t]] * b[..., None]).sum(1)
    N = (Nv[tv[t]] * b[..., None]).sum(1)
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
    vert = tv[t, np.argmax(b, axis=1)]
    return Texels(size, iy, ix, P, N, vert)


def mpfb_mask(name: str, tx: Texels) -> np.ndarray:
    """MakeHuman CC0 的 UV 遮罩（與身體 UV 同一配置），取樣到每個像素"""
    im = Image.open(MASKS / f'mpfb_{name}.jpg').convert('L').resize((tx.size, tx.size), Image.BILINEAR)
    return np.asarray(im, np.float64)[tx.iy, tx.ix] / 255


# ───────────────────────── 臉部定位 ─────────────────────────

def cyl(P: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """圓柱展開座標 (s, z)"""
    return R0 * np.arctan2(P[..., 0], -(P[..., 1] - YC)), P[..., 2]


def lash_grid(base: mhdata.BaseMesh, verts: np.ndarray, group: str, body: bpy.types.Object) -> np.ndarray:
    """
    MakeHuman 睫毛輔助網格是 R×C 的四邊形格（上睫 5×13、下睫 5×12），根部一排貼着眼瞼緣。
    由拓撲還原格子：找出四條邊界；兩條長邊中離皮膚近的是根部；再逐層向外（BFS）排出各列。
    回傳 (R, C, 3)：列 0 = 根部，行 0 = 內眼角。
    """
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    faces = [base.faces[f] for f in base.group_faces(group)]
    edges: dict[tuple[int, int], int] = {}
    adj: dict[int, set[int]] = {}
    valence: dict[int, int] = {}
    for f in faces:
        for i in range(4):
            a, b = f[i], f[(i + 1) % 4]
            k = (min(a, b), max(a, b))
            edges[k] = edges.get(k, 0) + 1
            adj.setdefault(a, set()).add(b)
            adj.setdefault(b, set()).add(a)
            valence[a] = valence.get(a, 0) + 1
    border: dict[int, list[int]] = {}
    for (a, b), n in edges.items():
        if n == 1:
            border.setdefault(a, []).append(b)
            border.setdefault(b, []).append(a)
    corners = [v for v, n in valence.items() if n == 1]
    sides: list[list[int]] = []
    done: set[tuple[int, int]] = set()
    for c in corners:
        for nb in border[c]:
            if (c, nb) in done:
                continue
            path = [c, nb]
            while path[-1] not in corners:
                nxt = [x for x in border[path[-1]] if x != path[-2]]
                path.append(nxt[0])
            done.add((path[-1], path[-2]))
            sides.append(path)
    tree = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    long_len = max(len(s) for s in sides)
    longs = [s for s in sides if len(s) == long_len]

    def dist(s: list[int]) -> float:
        return float(np.mean([tree.find_nearest(Vector(verts[v]))[3] for v in s]))
    root = min(longs, key=dist)
    if abs(verts[root[0], 0]) > abs(verts[root[-1], 0]):
        root = root[::-1]
    rows = [root]
    used = set(root)
    while len(used) < len(adj):
        nxt = []
        for v in rows[-1]:
            cand = [x for x in adj[v] if x not in used]
            if not cand:
                break
            nxt.append(cand[0])
        if len(nxt) != len(root):
            break
        rows.append(nxt)
        used.update(nxt)
    return verts[np.array(rows)]


@dataclass
class EyeMarks:
    """一側眼睛的 (s, z) 標記：上下睫根線（內→外，加密）、內外眼角、上緣最高點"""
    upper: np.ndarray    # (K, 2)
    lower: np.ndarray
    inner: np.ndarray    # (2,)
    outer: np.ndarray
    top: float


def densify(pts: np.ndarray, n: int) -> np.ndarray:
    """折線按弧長重取樣（Catmull-Rom 平滑）"""
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    t = np.concatenate([[0], np.cumsum(seg)])
    tt = np.linspace(0, t[-1], n)
    out = np.stack([np.interp(tt, t, pts[:, k]) for k in range(pts.shape[1])], -1)
    # 三點平滑兩次，去掉折角
    for _ in range(2):
        out[1:-1] = 0.25 * out[:-2] + 0.5 * out[1:-1] + 0.25 * out[2:]
    return out


def eye_marks(base: mhdata.BaseMesh, verts: np.ndarray, body: bpy.types.Object) -> dict[str, EyeMarks]:
    out = {}
    for side in ('l', 'r'):
        up = lash_grid(base, verts, f'helper-{side}-eyelashes-2', body)[0]
        lo = lash_grid(base, verts, f'helper-{side}-eyelashes-1', body)[0]
        su, zu = cyl(up)
        sl, zl = cyl(lo)
        U = densify(np.stack([np.abs(su), zu], -1), 64)
        L = densify(np.stack([np.abs(sl), zl], -1), 64)
        # 內插要求 s 遞增（眼角處折線可能微微回彎）
        U, L = U[np.argsort(U[:, 0], kind='stable')], L[np.argsort(L[:, 0], kind='stable')]
        inner = (U[0] + L[0]) / 2
        outer = (U[-1] + L[-1]) / 2
        out[side] = EyeMarks(U, L, inner, outer, float(U[:, 1].max()))
    return out


# ───────────────────────── 臉部畫布（逐根眉毛、眼線、花鈿） ─────────────────────────

CS0, CS1, CZ0, CZ1 = -0.08, 0.08, 1.44, 1.62
CRES = 0.00005  # 0.05 mm／像素


class Canvas:
    """(s, z) 平面上的高解析度灰階圖層；畫完後依貼圖像素大小模糊再取樣（不鋸齒）"""

    def __init__(self) -> None:
        self.w = int(round((CS1 - CS0) / CRES))
        self.h = int(round((CZ1 - CZ0) / CRES))
        self.img = Image.new('L', (self.w, self.h), 0)
        self.draw = ImageDraw.Draw(self.img)

    def px(self, s: float, z: float) -> tuple[float, float]:
        return (s - CS0) / CRES, (CZ1 - z) / CRES

    def sample(self, s: np.ndarray, z: np.ndarray, blur_px: float) -> np.ndarray:
        a = np.asarray(self.img, np.float32) / 255
        if blur_px > 0:
            a = ndimage.gaussian_filter(a, blur_px)
        r = (CZ1 - z) / CRES
        c = (s - CS0) / CRES
        return ndimage.map_coordinates(a, [r, c], order=1, mode='constant', cval=0.0)


def brow_curve(e: EyeMarks) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """平直柳葉眉中線：貼近眼眶、眉頭柔和、外 1/3 輕微弓起，眉尾細尖自然斜向下收（細節清單第 010、012 項）"""
    s_in, s_out = e.inner[0], e.outer[0]
    head = (s_in - 0.0008, e.top + 0.0068)
    peak = (s_in + 0.68 * (s_out - s_in) + 0.0020, e.top + 0.0092)
    tail = (s_out + 0.0115, e.top + 0.0078)   # 低過眉峰約 1.4 mm：眉尾向下收，唔上揚
    t = np.linspace(0, 1, 200)
    # 過三點的二次 Bézier（以 peak 為 t=0.66 的通過點反求控制點）
    tp = 0.66
    P0, P2, Pp = np.array(head), np.array(tail), np.array(peak)
    P1 = (Pp - (1 - tp) ** 2 * P0 - tp ** 2 * P2) / (2 * tp * (1 - tp))
    C = (1 - t)[:, None] ** 2 * P0 + 2 * ((1 - t) * t)[:, None] * P1 + (t ** 2)[:, None] * P2
    # 半寬：眉頭漸進柔收避免硬塊感，中段自然飽滿、眉尾收細成尖
    half = 0.00034 + 0.00262 * (1 - t ** 1.55) ** 0.85 * smoothstep(-0.04, 0.26, t)
    return t, C, half


def paint_brows(cv_hair: Canvas, cv_powder: Canvas, marks: dict[str, EyeMarks], rng: np.random.Generator) -> None:
    for side, sign in (('l', 1.0), ('r', -1.0)):
        t, C, half = brow_curve(marks[side])
        tang = np.gradient(C, axis=0)
        tang /= np.linalg.norm(tang, axis=1, keepdims=True)
        nrm = np.stack([-tang[:, 1], tang[:, 0]], -1)          # 指向上方
        # 眉粉：沿中線的實心形狀，眉頭柔和淡入、中後段飽滿
        upper = C + nrm * half[:, None]
        lower = C - nrm * half[:, None]
        poly = np.vstack([upper, lower[::-1]])
        cv_powder.draw.polygon([cv_powder.px(sign * s, z) for s, z in poly], fill=255)
        # 毛流：下半往上斜、上半往下斜（在中線交會成人字紋）；眉頭斜向自然過渡，不生硬直豎
        n = 1650
        dens = half / half.sum()
        idx = rng.choice(len(t), n, p=dens)
        for i in idx:
            ti = t[i]
            off = rng.uniform(-1, 1) * half[i] * 0.95
            root = C[i] + nrm[i] * off
            ang_t = math.atan2(tang[i, 1], tang[i, 0])
            if ti < 0.16:
                ang = ang_t + math.radians(32) * (1 - ti / 0.16) + rng.normal(0, 0.10)
            else:
                lean = -0.42 * (off / (half[i] + 1e-9))       # 上半向下、下半向上
                ang = ang_t + 0.24 * (1 - ti) + lean * 0.50 + rng.normal(0, 0.08)
            length = rng.uniform(0.0021, 0.0040) * (0.65 if ti < 0.14 else (0.75 if ti > 0.8 else 1.0))
            bend = rng.normal(0, 0.18)
            pts = [root]
            for k in range(1, 5):
                a = ang + bend * k / 4 * 0.5
                pts.append(pts[-1] + length / 4 * np.array([math.cos(a), math.sin(a)]))
            val = int(rng.uniform(100, 165) if ti < 0.18 else rng.uniform(195, 245))
            for k in range(4):
                w = max(1, int(round(3.0 - 0.5 * k)))
                p0, p1 = pts[k], pts[k + 1]
                cv_hair.draw.line([cv_hair.px(sign * p0[0], p0[1]), cv_hair.px(sign * p1[0], p1[1])], fill=val, width=w)


def paint_liner(cv: Canvas, cv_low: Canvas, marks: dict[str, EyeMarks]) -> None:
    """上眼線貼緊睫根：內眼角 0.8 mm → 外側 2.2 mm（設定圖上睫線濃黑清晰，遊戲距離都要睇到），眼尾微揚 12° 收尖 4.5 mm；
    下眼線只畫外側 40%、極淡"""
    for side, sign in (('l', 1.0), ('r', -1.0)):
        e = marks[side]
        U = e.upper
        t = np.linspace(0, 1, len(U))
        w = 0.0008 + 0.0014 * t ** 1.1
        tang = np.gradient(U, axis=0)
        tang /= np.linalg.norm(tang, axis=1, keepdims=True)
        nrm = np.stack([-tang[:, 1], tang[:, 0]], -1)
        top = U + nrm * w[:, None]
        bot = U - nrm * 0.0005
        # 眼尾：沿上緣末端切線微微上揚 12°，長 4.5 mm，收成細尖（呼應設定圖眼尾微挑）
        d = tang[-1]
        a = math.atan2(d[1], d[0]) + math.radians(12)
        tip = U[-1] + 0.0045 * np.array([math.cos(a), math.sin(a)])
        poly = np.vstack([bot, [tip], top[::-1]])
        cv.draw.polygon([cv.px(sign * s, z) for s, z in poly], fill=255)
        L = e.lower
        k0 = int(len(L) * 0.6)
        seg = L[k0:]
        tl = np.linspace(0, 1, len(seg))
        tang = np.gradient(seg, axis=0)
        tang /= np.linalg.norm(tang, axis=1, keepdims=True)
        nrm = np.stack([-tang[:, 1], tang[:, 0]], -1)
        wl = 0.00065 * np.sin(np.pi * np.clip(tl * 0.9 + 0.1, 0, 1)) ** 0.7
        poly = np.vstack([seg + nrm * 0.0001, (seg - nrm * wl[:, None])[::-1]])
        cv_low.draw.polygon([cv_low.px(sign * s, z) for s, z in poly], fill=255)


def paint_huadian(cv: Canvas, cv_gold: Canvas, marks: dict[str, EyeMarks]) -> tuple[float, float]:
    """眉心花鈿：五瓣梅（一瓣朝上），花心一點金（維持原本額心高度，不隨眼睛放大或眉位移動）"""
    zb = float(np.mean([brow_curve(m)[1][0, 1] for m in marks.values()]))
    cz = zb + 0.0072
    for k in range(5):
        a = math.pi / 2 + k * 2 * math.pi / 5
        cs, czp = 0.00165 * math.cos(a), cz + 0.00165 * math.sin(a)
        # 每瓣：沿徑向略長的橢圓，近花心處收窄
        pts = []
        for j in range(40):
            b = j / 40 * 2 * math.pi
            r_rad = 0.00125 * (1 + 0.12 * math.cos(b))
            r_tan = 0.00108 * (0.82 + 0.18 * math.cos(b))
            lx, ly = r_rad * math.cos(b), r_tan * math.sin(b)
            pts.append((cs + lx * math.cos(a) - ly * math.sin(a), czp + lx * math.sin(a) + ly * math.cos(a)))
        cv.draw.polygon([cv.px(s, z) for s, z in pts], fill=255)
    r = 0.00055
    x0, y0 = cv_gold.px(-r, cz + r)
    x1, y1 = cv_gold.px(r, cz - r)
    cv_gold.draw.ellipse([x0, y0, x1, y1], fill=255)
    return 0.0, cz


# ───────────────────────── 繪製 ─────────────────────────

@dataclass
class SkinMaps:
    albedo: np.ndarray   # (N, 3)
    rough: np.ndarray    # (N,)
    metal: np.ndarray
    height: np.ndarray   # (N,) 公尺


def bone_points(arm: bpy.types.Object) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    return {b.name: (np.array(b.head_local), np.array(b.tail_local)) for b in arm.data.bones}


def hairline_z(theta: np.ndarray) -> np.ndarray:
    """髮際線高度（公尺）對繞頭角 θ（0 = 正前，±π = 後）：額頭圓弧、太陽穴內收、鬢角下延、耳後、後頸"""
    a = np.abs(theta)
    kx = np.array([0.0, 0.30, 0.55, 0.85, 1.12, 1.30, 1.55, 1.85, 2.3, 2.8, math.pi])
    kz = np.array([1.600, 1.596, 1.583, 1.566, 1.548, 1.528, 1.538, 1.528, 1.490, 1.462, 1.455])
    return np.interp(a, kx, kz)


def paint(tx: Texels, base: mhdata.BaseMesh, verts: np.ndarray, body: bpy.types.Object, arm: bpy.types.Object,
          seed: int = 11) -> SkinMaps:
    rng = np.random.default_rng(seed)
    P, Nn = tx.P, tx.N
    n = len(P)
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    s, zz = cyl(P)
    theta = s / R0
    ax = np.abs(s)
    head = z > 1.40
    marks = eye_marks(base, verts, body)
    eL = marks['l']

    # ── 膚色：血色與黑色素 ──
    hemo = 0.06 + 0.05 * fbm3(x * 9, y * 9, z * 9, 4, seed + 1)
    mela = 0.03 * fbm3(x * 5, y * 5, z * 5, 3, seed + 2)
    face_front = head & (np.abs(theta) < 1.2)

    def blob(cs: float, cz: float, rs: float, rz: float) -> np.ndarray:
        return np.exp(-(((ax - cs) / rs) ** 2 + ((zz - cz) / rz) ** 2)) * face_front

    ez = float(eL.inner[1] + eL.outer[1]) / 2
    hemo += 0.18 * blob(0.031, ez - 0.023, 0.023, 0.016)             # 兩頰（與蘋果肌腮紅自然呼應）
    nose_tip = P[np.argmin(np.where(head, y, 9))]
    dn = np.linalg.norm(P - nose_tip, axis=1)
    hemo += 0.14 * np.exp(-(dn / 0.010) ** 2)                        # 鼻頭
    hemo += 0.08 * blob(0.0, ez - 0.088, 0.016, 0.012)               # 下巴
    ears = mpfb_mask('ears', tx)
    hemo += 0.22 * ears
    mela += 0.025 * blob(0.0, ez + 0.05, 0.035, 0.02)                # 額頭略黃
    hemo -= 0.08 * blob(0.024, ez - 0.009, 0.016, 0.007)             # 眼下提亮消除陰影溝
    # 手：指節、指尖血色，掌心偏粉
    bones = bone_points(arm)
    fingers = {k: v for k, v in bones.items() if k.startswith(('index', 'middle', 'ring', 'pinky', 'thumb'))}
    hand = np.nonzero(np.minimum(*(np.linalg.norm(P - bones[f'hand_{sd}'][0], axis=1) for sd in 'lr')) < 0.14)[0]
    Ph = P[hand]
    for name, (h, tl) in fingers.items():
        d = np.linalg.norm(Ph - h, axis=1)
        hemo[hand] += 0.16 * np.exp(-(d / 0.006) ** 2)
        if name.endswith(('_03_l', '_03_r')):
            d = np.linalg.norm(Ph - tl, axis=1)
            hemo[hand] += 0.25 * np.exp(-(d / 0.009) ** 2)
    hemo = np.clip(hemo, 0, None)
    col = SKIN * np.exp(-hemo[:, None] * HEMO) * np.exp(-mela[:, None] * MELA)
    # 細斑：極低振幅高頻雜訊，避免塑膠感
    col *= (1 + 0.025 * fbm3(x * 900, y * 900, z * 900, 2, seed + 3))[:, None]

    rough = 0.56 + 0.04 * fbm3(x * 60, y * 60, z * 60, 3, seed + 4)
    tzone = blob(0.0, ez + 0.035, 0.018, 0.03) + 0.8 * np.exp(-(dn / 0.016) ** 2)
    rough -= 0.10 * np.clip(tzone, 0, 1)
    metal = np.zeros(n)
    height = 0.000012 * fbm3(x * 2500, y * 2500, z * 2500, 2, seed + 5)   # 皮膚細紋

    # ── 頭皮與髮際（髮片下的頭皮先上髮色，縫隙才不會露白） ──
    hz = hairline_z(theta) + 0.0012 * vnoise3(theta * 40, z * 0, np.zeros(n), seed + 6)
    fine = 0.5 + 0.5 * vnoise3(theta * 260, (z - hz) * 60, np.zeros(n), seed + 7)  # 沿髮流的細絲
    above = z - hz
    a_scalp = smoothstep(-0.001, 0.007, above) * (0.55 + 0.45 * smoothstep(0.003, 0.012, above) + 0.3 * fine)
    a_scalp = np.clip(a_scalp, 0, 0.97) * head
    ear_zone = smoothstep(0.3, 0.6, ears)
    a_scalp *= 1 - ear_zone
    col = col * (1 - a_scalp[:, None]) + HAIR * a_scalp[:, None]
    rough = rough * (1 - a_scalp) + 0.62 * a_scalp

    # ── 眼周：眼影、臥蠶、內緣濕潤 ──
    inface = face_front & (ax < 0.075)
    for e, half_side in ((marks['l'], s >= 0), (marks['r'], s < 0)):
        side_m = inface & half_side
        s_in, s_out = e.inner[0], e.outer[0]
        tt = (ax - s_in) / (s_out - s_in)
        zu = np.interp(ax, e.upper[:, 0], e.upper[:, 1], left=np.nan, right=np.nan)
        # 眼尾外延：沿最後一段斜率外推
        slope = (e.upper[-1, 1] - e.upper[-6, 1]) / (e.upper[-1, 0] - e.upper[-6, 0])
        zu = np.where(ax > s_out, e.upper[-1, 1] + (ax - s_out) * (slope - 0.25), zu)
        zu = np.where(ax < s_in, e.inner[1], zu)
        dz = zz - zu
        amp = (0.25 + 0.45 * smoothstep(0.0, 1.0, tt)) * (1 - smoothstep(1.05, 1.45, tt)) * smoothstep(-0.25, 0.1, tt)
        a_sh = amp * np.exp(-np.clip(dz, 0, None) / 0.0042) * smoothstep(-0.0012, 0.0002, dz) * side_m
        zl = np.interp(ax, e.lower[:, 0], e.lower[:, 1], left=np.nan, right=np.nan)
        zl = np.nan_to_num(zl, nan=e.lower[-1, 1])
        dl = zl - zz
        a_low = 0.05 * smoothstep(0.60, 1.0, tt) * (1 - smoothstep(1.0, 1.20, tt)) * np.exp(-np.clip(dl, 0, None) / 0.0015) \
            * smoothstep(-0.0008, 0.0002, dl) * side_m
        a_sh = np.clip(a_sh + a_low, 0, 0.85)
        col *= (1 - a_sh[:, None]) + SHADOW_TINT * a_sh[:, None]
        # 下眼瞼平滑柔亮（不加高度隆起，避免頂光下法線投出連續眼袋深溝）
        band = np.exp(-((dl - 0.0020) / 0.0013) ** 2) * smoothstep(0.08, 0.28, tt) * (1 - smoothstep(0.75, 0.96, tt)) * side_m
        col = col * (1 + 0.035 * band[:, None]) + 0.008 * band[:, None]
        # 雙眼皮摺線：幼而淡嘅開扇型自然摺線（由內眼角 1.8 mm 漸闊至 3.6 mm，眼尾自然收淡，左右對稱無分叉）
        crease = 0.0018 + 0.0018 * smoothstep(0.05, 0.82, tt)
        mask_c = smoothstep(0.06, 0.25, tt) * (1 - smoothstep(0.86, 1.04, tt)) * side_m
        g = np.exp(-((dz - crease) / 0.00048) ** 2) * mask_c
        height -= 0.00014 * g
        col *= (1 - 0.10 * g)[:, None]
    # 眼瞼內緣（面向眼球的皮膚）：濕潤、粉紅
    eyes = [verts[base.group_verts(f'helper-{sd}-eye')].mean(0) for sd in ('l', 'r')]
    for ec in eyes:
        to_eye = ec - P
        dist = np.linalg.norm(to_eye, axis=1)
        facing = (Nn * to_eye).sum(1) / (dist + 1e-9)
        a_wet = smoothstep(0.2, 0.6, facing) * (1 - smoothstep(0.016, 0.020, dist))
        col = col * (1 - a_wet[:, None]) + WET * a_wet[:, None]
        rough = rough * (1 - a_wet) + 0.15 * a_wet

    # ── 腮紅：內上移約 3.5 mm 至蘋果肌中心，暖調且大範圍柔焦與面中自然融合（避免孤立冷粉霧斑） ──
    a_bl = (0.58 * blob(0.0325, ez - 0.0245, 0.023, 0.014)
            + 0.14 * blob(0.018, ez - 0.024, 0.022, 0.014)
            + 0.09 * np.exp(-(dn / 0.009) ** 2))
    col *= (1 - a_bl[:, None]) + BLUSH_TINT * a_bl[:, None]

    # ── 唇：MakeHuman 唇遮罩銳化定形；咬唇漸層由 UV 中縫（上下唇相接處）往外淡出 ──
    lips = mpfb_mask('lips', tx)
    inside = mpfb_mask('inside-mouth', tx)
    sel = lips > 0.02
    L = np.zeros(n)
    t_in = np.ones(n)
    if sel.any():
        Limg = tx.image(lips[:, None])[..., 0]
        Limg = ndimage.gaussian_filter(Limg, 0.7 * SS)
        L = smoothstep(0.38, 0.56, Limg[tx.iy, tx.ix])
        # 每一列（UV 的 v，即沿嘴寬方向）中，唇遮罩內最深（y 最大）的像素 = 上下唇相接的中縫
        idx = np.nonzero(sel)[0]
        order = np.lexsort((tx.ix[idx], tx.iy[idx]))
        idx = idx[order]
        ry, rx = tx.iy[idx], tx.ix[idx]
        _, start = np.unique(ry, return_index=True)
        end = np.append(start[1:], len(ry))
        t_sel = np.ones(len(idx))
        # 只在唇中段（遮罩 > 0.5 的範圍內 25%–75%）找：嘴中央的下唇外緣（頦唇溝）比唇縫還深
        rowinfo = []
        for a, b in zip(start, end):
            seg = slice(a, b)
            cols = rx[seg]
            inner = lips[idx[seg]] > 0.5
            if inner.sum() < 3:
                rowinfo.append(None)
                continue
            c_lo, c_hi = cols[inner].min(), cols[inner].max()
            mid = inner & (cols >= c_lo + 0.25 * (c_hi - c_lo)) & (cols <= c_hi - 0.25 * (c_hi - c_lo))
            yy = np.where(mid, y[idx[seg]], -9)
            rowinfo.append([float(cols[int(np.argmax(yy))]), c_lo, c_hi])
        c0s = np.array([r[0] if r else np.nan for r in rowinfo])
        ok = ~np.isnan(c0s)
        c0s[ok] = ndimage.median_filter(c0s[ok], 7, mode='nearest')
        for (a, b), r, c0 in zip(zip(start, end), rowinfo, c0s):
            if r is None:
                continue
            d = rx[a:b] - c0
            t_sel[a:b] = np.where(d < 0, -d / max(c0 - r[1], 1), d / max(r[2] - c0, 1))
        t_in[idx] = np.clip(t_sel, 0, 1.5)
    t_in = t_in + 0.08 * fbm3(x * 600, y * 600, z * 600, 2, seed + 8)
    # 咬唇內深外淺明顯暈染（內唇縫深珊瑚紅 → 中段紅珊瑚 → 外唇緣柔和淡粉），避免均勻平塗
    lc = np.where((t_in < 0.45)[:, None],
                  LIP_IN + (LIP_MID - LIP_IN) * smoothstep(0.05, 0.45, t_in)[:, None],
                  LIP_MID + (LIP_OUT - LIP_MID) * smoothstep(0.45, 0.95, t_in)[:, None])
    # 唇緣清晰定形（保留上唇 M 形唇峰邊界），低至中自然柔潤光澤
    a_lip = L * (0.98 - 0.16 * smoothstep(0.82, 1.05, t_in))
    col = col * (1 - a_lip[:, None]) + lc * a_lip[:, None]
    rough = rough * (1 - L) + (0.35 + 0.12 * smoothstep(0.2, 1.0, t_in)) * L
    # 唇峰 M 形邊線＋中央唇珠立體感（法線高度微隆＋柔和提亮）
    lip_mid_z = float(zz[sel].mean()) if sel.any() else ez - 0.065
    cupid_ridge = np.exp(-((t_in - 0.86) / 0.14) ** 2) * smoothstep(lip_mid_z + 0.001, lip_mid_z + 0.004, zz) * (1 - smoothstep(0.008, 0.015, ax)) * L
    lip_bead = np.exp(-((ax / 0.0042) ** 2)) * np.exp(-(((t_in - 0.30) / 0.24) ** 2)) * smoothstep(lip_mid_z - 0.001, lip_mid_z + 0.002, zz) * L
    height += 0.00022 * cupid_ridge + 0.00024 * lip_bead
    col = col * (1 + 0.035 * cupid_ridge[:, None]) + 0.010 * cupid_ridge[:, None]
    # 唇紋：垂直於唇縫的細紋（UV 中縫兩側的列方向 = 唇的寬度方向）
    lipline = np.abs(np.sin(np.pi * (ax / 0.0011 + 0.6 * vnoise3(ax * 300, zz * 900, np.zeros(n), seed + 9))))
    height -= 0.00005 * (1 - lipline) ** 3 * L
    col = col * (1 - inside[:, None]) + MOUTH_IN * inside[:, None]
    rough = rough * (1 - inside) + 0.42 * inside

    # ── 畫布：眉、眼線、花鈿、淚痣 ──
    cv_hair, cv_powder, cv_liner, cv_low, cv_hd, cv_gold = (Canvas() for _ in range(6))
    paint_brows(cv_hair, cv_powder, marks, rng)
    paint_liner(cv_liner, cv_low, marks)
    hd_z = paint_huadian(cv_hd, cv_gold, marks)[1] if HUADIAN_ON else float('nan')
    blur = 0.00008 / CRES                     # 約為超取樣後貼圖像素的一半大小
    m_face = face_front & (zz > CZ0) & (zz < CZ1) & (np.abs(s) < CS1)
    f_idx = np.nonzero(m_face)[0]
    fs, fz = s[f_idx], zz[f_idx]

    def put(cv: Canvas, b: float = blur) -> np.ndarray:
        out = np.zeros(n)
        out[f_idx] = cv.sample(fs, fz, b)
        return out
    hair_a = put(cv_hair, blur + 1.2)
    powder_a = put(cv_powder, blur + 12)      # 眉粉邊緣更柔和暈開，去除生硬邊界
    head_fade = np.ones(n)
    for e in marks.values():
        tb = (ax - e.inner[0]) / (e.outer[0] - e.inner[0])
        head_fade = np.minimum(head_fade, 0.10 + 0.90 * smoothstep(-0.08, 0.32, tb))
    a_brow = 1 - (1 - 0.72 * powder_a * head_fade) * (1 - 0.90 * hair_a * (0.35 + 0.65 * head_fade))
    col = col * (1 - a_brow[:, None]) + (BROW * hair_a[:, None] + BROW_POWDER * (1 - hair_a[:, None])) * a_brow[:, None]
    rough = rough * (1 - hair_a) + 0.72 * hair_a
    height += 0.00004 * hair_a
    a_liner = 0.98 * put(cv_liner)
    a_low = 0.05 * put(cv_low, blur + 3)
    col = col * (1 - a_liner[:, None]) + LINER * a_liner[:, None]
    col = col * (1 - a_low[:, None]) + LINER * a_low[:, None]
    a_hd = put(cv_hd)
    a_gold = put(cv_gold)
    col = col * (1 - a_hd[:, None]) + HUADIAN * a_hd[:, None]
    col = col * (1 - a_gold[:, None]) + GOLD * a_gold[:, None]
    rough = rough * (1 - a_hd) + 0.35 * a_hd
    rough = rough * (1 - a_gold) + 0.3 * a_gold
    metal = np.maximum(metal, 0.85 * a_gold)
    height += 0.00003 * np.maximum(a_hd, a_gold)

    # ── 指甲：MakeHuman 指甲遮罩 → 甲面略亮、光滑、微隆起，邊緣一圈細凹 ──
    nails = np.maximum(mpfb_mask('fingernails', tx), mpfb_mask('toenails', tx))
    a_n = smoothstep(0.25, 0.6, nails)
    col = col * (1 - a_n[:, None]) + NAIL * a_n[:, None]
    rough = rough * (1 - a_n) + 0.22 * a_n
    height += 0.00018 * a_n - 0.00008 * np.exp(-((nails - 0.3) / 0.1) ** 2)

    # 指節紋：手指關節處，沿骨方向的幾道細紋
    for name, (h, tl) in fingers.items():
        if name.endswith(('_01_l', '_01_r')):
            continue
        axis = tl - h
        ln = np.linalg.norm(axis)
        if ln < 1e-6:
            continue
        axis /= ln
        rel = Ph - h
        along = rel @ axis
        radial = np.linalg.norm(rel - along[:, None] * axis, axis=1)
        near = np.exp(-(along / 0.0022) ** 2) * (1 - smoothstep(0.008, 0.012, radial))
        height[hand] -= 0.00006 * near * (0.5 + 0.5 * np.cos(2 * np.pi * along / 0.0008))

    print(f'    花鈿 z={hd_z:.4f}；眼角 內 {eL.inner.round(4)} 外 {eL.outer.round(4)}')
    return SkinMaps(np.clip(col, 0, 1), np.clip(rough, 0.05, 1), np.clip(metal, 0, 1), height)


# ───────────────────────── 烘焙 ─────────────────────────

def bake_image(lo: bpy.types.Object, hi: bpy.types.Object | None, kind: str, size: int, margin: int,
               extrusion: float = 0.002, max_ray: float = 0.004) -> np.ndarray:
    scn = bpy.context.scene
    img = bpy.data.images.new(f'{lo.name}_{kind}', size, size, alpha=True, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    mat = lo.active_material
    nt = mat.node_tree
    node = nt.nodes.new('ShaderNodeTexImage')
    node.image = img
    nt.nodes.active = node
    bpy.ops.object.select_all(action='DESELECT')
    lo.select_set(True)
    if hi is not None:
        hi.select_set(True)
    bpy.context.view_layer.objects.active = lo
    bk = scn.render.bake
    bk.use_selected_to_active = hi is not None
    bk.cage_extrusion = extrusion
    bk.max_ray_distance = max_ray
    bk.normal_space = 'TANGENT'
    bk.margin = margin
    bk.margin_type = 'EXTEND'
    bk.target = 'IMAGE_TEXTURES'
    bpy.ops.object.bake(type=kind)
    out = kit.image_to_array(img)
    nt.nodes.remove(node)
    bpy.data.images.remove(img)
    return out


def bake_normal_ao(lo: bpy.types.Object, height: np.ndarray, occluders: list[bpy.types.Object],
                   size: int, ao_dist: float = 0.06) -> tuple[np.ndarray, np.ndarray]:
    """高模（細分兩級 + 高度圖凹凸）→ 低模切線空間法線；低模 + 遮蔽物 → AO"""
    scn = bpy.context.scene
    hs = height.shape[0]
    himg = bpy.data.images.new(f'{lo.name}_height', hs, hs, alpha=False, float_buffer=True)
    himg.colorspace_settings.name = 'Non-Color'
    rgba = np.ones((hs, hs, 4), np.float32)
    rgba[:, :, :3] = np.flipud(0.5 + height / HSCALE)[:, :, None]
    himg.pixels.foreach_set(rgba.ravel())
    hi = lo.copy()
    hi.data = lo.data.copy()
    hi.name = lo.name + 'High'
    hi.modifiers.clear()
    bpy.context.collection.objects.link(hi)
    sub = hi.modifiers.new('subd', 'SUBSURF')
    sub.levels = sub.render_levels = 2
    sub.uv_smooth = 'PRESERVE_BOUNDARIES'
    mat = bpy.data.materials.new(lo.name + 'HighMat')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes['Principled BSDF']
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = himg
    tex.interpolation = 'Cubic'
    tex.extension = 'EXTEND'
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Distance'].default_value = HSCALE
    nt.links.new(tex.outputs['Color'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    hi.data.materials.clear()
    hi.data.materials.append(mat)
    # 低模在靜止姿勢烘焙：暫時拿掉骨架修改器的影響（骨架在靜止姿勢，結果相同；保險起見仍顯式停用）
    mods = [m for m in lo.modifiers if m.show_render]
    for m in mods:
        m.show_render = False
    scn.cycles.samples = 8
    nrm = bake_image(lo, hi, 'NORMAL', size, margin=16)[:, :, :3]
    bpy.data.objects.remove(hi)
    bpy.data.materials.remove(mat)
    bpy.data.images.remove(himg)
    print('    法線烘焙完成')
    hidden = []
    for o in scn.objects:
        if o.type == 'MESH' and o is not lo and o not in occluders and not o.hide_render:
            o.hide_render = True
            hidden.append(o)
    if scn.world is None:
        scn.world = bpy.data.worlds.new('World')
    scn.world.light_settings.distance = ao_dist
    scn.cycles.samples = 128
    ao = bake_image(lo, None, 'AO', size, margin=16)[:, :, 0]
    for o in hidden:
        o.hide_render = False
    for m in mods:
        m.show_render = True
    print('    AO 烘焙完成')
    return nrm, ao


def downsample(a: np.ndarray, k: int) -> np.ndarray:
    if k == 1:
        return a
    h, w = a.shape[:2]
    return a.reshape(h // k, k, w // k, k, *a.shape[2:]).mean((1, 3))


def texture_skin(body: bpy.types.Object, arm: bpy.types.Object, base: mhdata.BaseMesh, verts: np.ndarray,
                 occluders: list[bpy.types.Object], out: Path) -> dict[str, Path]:
    import time
    t0 = time.time()
    tx = rasterize(body, SIZE * SS)
    print(f'    光柵化 {len(tx.P)} 像素 {time.time() - t0:.0f}s')
    maps = paint(tx, base, verts, body, arm)
    print(f'    繪製完成 {time.time() - t0:.0f}s')
    mask = tx.mask
    alb = dilate(tx.image(maps.albedo, SKIN), mask)
    rough = dilate(tx.image(maps.rough[:, None], 0.56)[..., 0], mask)
    metal = dilate(tx.image(maps.metal[:, None], 0.0)[..., 0], mask)
    height = dilate(tx.image(maps.height[:, None], 0.0)[..., 0], mask)
    alb, rough, metal = (downsample(a, SS) for a in (alb, rough, metal))
    height = downsample(ndimage.gaussian_filter(height, 0.6 * SS), SS)
    nrm, ao = bake_normal_ao(body, height, occluders, SIZE)
    m2 = downsample(mask.astype(np.float32), SS) > 0.25
    nrm = dilate(nrm, m2)
    ao = dilate(ao, m2)
    out.mkdir(parents=True, exist_ok=True)
    paths = {k: out / f'skin_{k}.png' for k in ('albedo', 'normal', 'arm')}
    kit.save_png(alb, paths['albedo'], srgb=True)
    kit.save_png(nrm, paths['normal'])
    kit.save_png(np.stack([np.clip(ao, 0, 1), rough, metal], -1), paths['arm'])
    print(f'    皮膚貼圖完成 {time.time() - t0:.0f}s')
    return paths
