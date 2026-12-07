"""
江南木雕構件：牛腿（腰簷挑簷檁下的雕花托木）與雀替（店面額枋下、柱兩側的雕花托木）。

流程（每件）：
  1. 以 shapely 組合輪廓（主體 + 卷鼻圓 − 缺口），圓角化
  2. 以距離場畫浮雕高度圖：邊框、卷草莖、渦卷、葉片、裂紋、崩角（單位公尺）
  3. 高模：輪廓擠出 → 倒角 → 體素重網格 → 兩面依高度圖向內刻（底面凹 12mm）
  4. 低模：簡化輪廓擠出（約 150–250 三角形），兩面共用 UV（左右對稱），側面沿周長展開分行排列
  5. Cycles 烘焙 高模 → 低模：切線空間法線、AO（含柱、樑、檁遮擋）、底色、粗糙度
  6. 輸出 glb + 三張貼圖，由 tools/assets/build-models.mjs 組成材質、轉 KTX2

座標：x = 構件伸出方向（牛腿：離柱向外；雀替：沿額枋離柱），z 向上，y = 厚度方向（兩面對稱）。
用法：~/venvs/blender/bin/python tools/blender/ornaments.py [corbel|queti] [--preview]
"""
from __future__ import annotations

import math
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from scipy import ndimage  # noqa: E402
from shapely.geometry import Point, Polygon  # noqa: E402
from shapely.geometry.polygon import orient  # noqa: E402
from shapely.ops import unary_union  # noqa: E402

import carving  # noqa: E402
import kit  # noqa: E402

PREVIEW = '--preview' in sys.argv
PPM = 2000  # 高度圖解析度（像素／公尺）：0.5mm
DEPTH = 0.012  # 浮雕底面深度
TEX = 1024

# 柱、樑用的木色（House.ts：woodDark 材質色 × COL_TINT × 貼圖平均，線性）約 (0.030, 0.014, 0.0065)
C_DARK = (0.020, 0.0092, 0.0045)
C_LIGHT = (0.034, 0.016, 0.0078)
C_DUST = (0.060, 0.050, 0.040)
C_RAW = (0.105, 0.064, 0.036)


# ───────────────────────── 幾何小工具 ─────────────────────────

def bezier(p0, p1, p2, p3, n: int = 64) -> np.ndarray:
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2, p3 = (np.asarray(p, dtype=float) for p in (p0, p1, p2, p3))
    return (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3


def offset_curve(pts: np.ndarray, d: float) -> np.ndarray:
    """沿折線左側（行進方向的左手邊）平移 d"""
    tan = np.gradient(pts, axis=0)
    tan /= np.linalg.norm(tan, axis=1, keepdims=True)
    nrm = np.stack([-tan[:, 1], tan[:, 0]], 1)
    return pts + nrm * d


def at(pts: np.ndarray, t: float) -> tuple[np.ndarray, np.ndarray]:
    """折線上參數 t（0..1，依點序）的位置與單位切線"""
    i = min(len(pts) - 2, int(t * (len(pts) - 1)))
    d = pts[i + 1] - pts[i]
    return pts[i] + d * (t * (len(pts) - 1) - i), d / np.linalg.norm(d)


def soften(g, r: float):
    """圓角化：先外擴再內縮（凹角變圓）、再內縮再外擴（凸角變圓）"""
    g = g.buffer(r, quad_segs=24).buffer(-r, quad_segs=24)
    return g.buffer(-r, quad_segs=24).buffer(r, quad_segs=24)


def outline_array(poly: Polygon, tol: float) -> np.ndarray:
    p = orient(poly.simplify(tol, preserve_topology=True), 1.0)
    return np.asarray(p.exterior.coords)[:-1]


# ───────────────────────── 浮雕高度圖 ─────────────────────────

class Relief:
    """
    高度 1 = 原木面（與低模面齊平），0 = 刻地（凹 DEPTH）。
    邊框（保留的原木帶）以內為雕刻場地，交給 carving.Carving 放卷草。
    """

    def __init__(self, poly: Polygon, seed: int, frame: float, groove_at: float, field_cut=None):
        x0, z0, x1, z1 = poly.bounds
        pad = 0.01
        self.x0, self.z0, self.w, self.h = x0 - pad, z0 - pad, x1 - x0 + 2 * pad, z1 - z0 + 2 * pad
        W, H = int(round(self.w * PPM)), int(round(self.h * PPM))
        self.poly = poly
        self.rng = np.random.default_rng(seed)
        self.inside = carving.rasterize(np.asarray(poly.exterior.coords), self.x0, self.z0, self.h, PPM, W, H)
        self.dist = ndimage.distance_transform_edt(self.inside) / PPM
        self.Zg = np.repeat((self.z0 + self.h - (np.arange(H) + 0.5) / PPM)[:, None], W, 1)
        self.frame_h = kit.smoothstep(frame + 0.0035, frame, self.dist)
        self.groove = np.exp(-((self.dist - groove_at) / 0.0014) ** 2) * 0.4
        field = self.dist > frame + 0.0035
        if field_cut is not None:
            field &= ~field_cut(self)
        self.c = carving.Carving(self.x0, self.z0, self.w, self.h, PPM, field, seed)

    def finish(self, cracks: int, chips: int, grain_axis: int) -> np.ndarray:
        """grain_axis：0 = 木紋沿 x（雀替），1 = 沿 z（牛腿）"""
        rng = self.rng
        c = self.c
        c.ground_texture(0.03)
        h = np.maximum(c.height, self.frame_h)
        # 原木面上的木紋細微起伏（順紋長條）
        sig = (1.2, 14) if grain_axis == 0 else (14, 1.2)
        grain = ndimage.gaussian_filter(rng.standard_normal(h.shape), sig)
        grain /= np.abs(grain).max()
        h -= np.clip(h, 0, 1) ** 2 * 0.03 * grain
        h -= self.groove
        X, Z = c.X, c.Z
        # 乾裂：順紋細縫，只在原木面（邊框、莖葉頂面）
        for _ in range(cracks):
            cx = rng.uniform(*self.poly.bounds[0::2])
            cz = rng.uniform(*self.poly.bounds[1::2])
            if not self.poly.contains(Point(cx, cz)):
                continue
            L = rng.uniform(0.05, 0.14)
            ang = (0.0 if grain_axis == 0 else math.pi / 2) + rng.uniform(-0.12, 0.12)
            ts = np.linspace(-0.5, 0.5, 24)
            pts = np.stack([cx + math.cos(ang) * L * ts, cz + math.sin(ang) * L * ts], 1)
            pts += rng.normal(0, 0.0008, pts.shape)
            seg = np.full(h.shape, np.inf, dtype=np.float32)
            for a, b in zip(pts[:-1], pts[1:]):
                d = b - a
                t = np.clip(((X - a[0]) * d[0] + (Z - a[1]) * d[1]) / (d @ d), 0, 1)
                seg = np.minimum(seg, np.hypot(X - a[0] - d[0] * t, Z - a[1] - d[1] * t))
            along = np.clip(1 - np.abs(((X - cx) * math.cos(ang) + (Z - cz) * math.sin(ang)) / (L / 2)), 0, 1)
            w = 0.0004 + 0.0006 * along
            h -= np.exp(-(seg / w) ** 2) * 0.45 * (along > 0) * np.clip(h, 0, 1) ** 2
        # 崩角：邊框外緣、卷草頂面的小缺口
        ring = np.argwhere((self.dist > 0.0015) & (self.dist < 0.0035))
        for _ in range(chips):
            r, cc = ring[rng.integers(len(ring))]
            rad = rng.uniform(0.003, 0.007)
            dd = np.hypot(X - X[r, cc], Z - Z[r, cc])
            h -= np.clip(1 - dd / rad, 0, 1) ** 0.7 * 0.5
        h = ndimage.gaussian_filter(np.clip(h, 0, 1.05), 0.7)
        return np.where(self.inside, h, 1.0)


# ───────────────────────── 牛腿 ─────────────────────────

def corbel_shape() -> tuple[Polygon, dict]:
    """
    牛腿輪廓：背靠柱（x=0）、頂托挑簷檁（z=0.6）、正面為外凸弧線，下端收成卷鼻，頂端前角再一個小卷。
    """
    curve = bezier((0.205, 0.145), (0.36, 0.17), (0.56, 0.33), (0.535, 0.53), 80)
    body = Polygon([(0.0, 0.02), (0.09, 0.02), *curve.tolist(), (0.565, 0.545), (0.565, 0.6), (0.0, 0.6)])
    nose = Point(0.135, 0.085).buffer(0.08, quad_segs=48)
    cap = Point(0.515, 0.468).buffer(0.056, quad_segs=48)
    g = unary_union([body, nose, cap])
    g = g.difference(Point(0.243, 0.152).buffer(0.024, quad_segs=32))
    g = g.difference(Point(0.586, 0.392).buffer(0.03, quad_segs=32))
    g = soften(g, 0.004)
    return g, {'curve': curve}


def corbel_relief(poly: Polygon, info: dict) -> tuple[np.ndarray, Relief]:
    # 頂板（托檁的平板，z > 0.503）不雕，只留一道分隔線
    R = Relief(poly, 11, 0.016, 0.0095, field_cut=lambda r: r.Zg > 0.503)
    c = R.c
    c.blade(np.array([[0.016, 0.511], [0.53, 0.511]]), np.array([0.0045, 0.0045]), 1.0)
    # 主莖：沿正面弧線內側；下端回捲成卷鼻大渦，上端捲進前角小卷
    stem = offset_curve(info['curve'], 0.045)[5:-16]
    widths = np.linspace(0.011, 0.008, len(stem))
    sid = c.blade(stem, widths, 1.0)
    c.tendril(stem[0], stem[0] - stem[1], (0.135, 0.085), 0.052, 1.3, widths[0], 0.004, 1.0, 0.0024, sid, 1)
    c.tendril(stem[-1], stem[-1] - stem[-2], (0.505, 0.455), 0.03, 1.1, widths[-1], 0.0035, 1.0, 0.0024, sid, -1)
    # 分枝全部長向內側（左手邊）
    vine_branches(c, stem, widths, sid, [0.1, 0.42, 0.75], [1, 1, 1], 0.24, 0.0026)
    c.fill_gaps(0.0135, 0.0024, 0.007)
    return R.finish(cracks=4, chips=6, grain_axis=1), R


# ───────────────────────── 雀替 ─────────────────────────

def queti_shape() -> tuple[Polygon, dict]:
    """
    雀替輪廓：上緣貼額枋底（z=0）、背貼柱（x=0），下緣由柱腳一路上揚到尖端，
    沿下緣三個漸小的卷雲垂珠，尖端微微下勾。
    """
    curve = bezier((0.0, -0.36), (0.16, -0.36), (0.36, -0.2), (0.6, -0.065), 90)
    body = Polygon([(0.0, 0.0), *curve.tolist(), (0.63, -0.045), (0.64, 0.0)])
    parts = [body, Point(0.045, -0.335).buffer(0.045, quad_segs=48), Point(0.615, -0.05).buffer(0.024, quad_segs=32)]
    bumps = []
    for t, r in ((0.3, 0.052), (0.55, 0.042), (0.77, 0.032)):
        p, tan = at(curve, t)
        n = np.array([-tan[1], tan[0]])
        cc = p + n * (r * 0.45)
        parts.append(Point(*cc).buffer(r, quad_segs=48))
        bumps.append((cc, r))
    g = unary_union(parts)
    for t, r in ((0.43, 0.017), (0.665, 0.014), (0.86, 0.012)):
        p, tan = at(curve, t)
        n = np.array([-tan[1], tan[0]])
        g = g.difference(Point(*(p - n * r * 0.35)).buffer(r, quad_segs=32))
    g = soften(g, 0.003)
    return g, {'curve': curve, 'bumps': bumps}


def queti_relief(poly: Polygon, info: dict) -> tuple[np.ndarray, Relief]:
    R = Relief(poly, 23, 0.013, 0.0075)
    c = R.c
    curve = info['curve']
    # 主莖：在下緣內側，離下緣的距離由柱側 0.085 漸減到尖端 0.03
    n = len(curve)
    tt = np.linspace(0, 1, n)[:, None]
    tan = np.gradient(curve, axis=0)
    tan /= np.linalg.norm(tan, axis=1, keepdims=True)
    nrm = np.stack([-tan[:, 1], tan[:, 0]], 1)
    stem = (curve + nrm * (0.09 * (1 - tt) + 0.03 * tt))[14:-12]
    widths = np.linspace(0.0095, 0.006, len(stem))
    sid = c.blade(stem, widths, 1.0)
    # 根部：往柱與額枋的角落回捲成大渦；柱腳圓內一個小渦；尖端細捲
    c.tendril(stem[0], stem[0] - stem[1], (0.1, -0.15), 0.075, 1.35, widths[0], 0.0035, 1.0, 0.0024, sid, -1)
    c.tendril(stem[-1], stem[-1] - stem[-2], (0.6, -0.04), 0.014, 1.0, widths[-1], 0.0028, 1.0, 0.002, sid, 1)
    # 分枝：上側（大片地）為主，下側（垂珠內）小渦
    vine_branches(c, stem, widths, sid, [0.18, 0.5, 0.8], [1, 1, 1], 0.2, 0.0024)
    vine_branches(c, stem, widths, sid, [0.33, 0.62], [-1, -1], 0.09, 0.0022, leaves=False)
    c.fill_gaps(0.0125, 0.0022, 0.006)
    return R.finish(cracks=3, chips=5, grain_axis=0), R


def vine_branches(c: carving.Carving, stem: np.ndarray, widths: np.ndarray, sid: int, ts: list[float], sides: list[int],
                  length: float, gap: float, leaves: bool = True) -> None:
    """主莖上指定位置長出分枝渦（side：+1 左、−1 右），每枝外凸側長兩片反捲的大葉"""
    rng = c.rng
    for t, side in zip(ts, sides):
        p, tan, i = carving.tangent_at(stem, t)
        base = math.atan2(tan[1], tan[0])
        nrm = np.array([-tan[1], tan[0]]) * side
        w = float(widths[i])
        heading = base + side * rng.uniform(0.45, 0.7)
        L = length * rng.uniform(0.9, 1.1)
        res = c.scroll(p + nrm * w * 0.5, heading, L, side, w * 0.9, w * 0.4, 0.97, gap, skip=8, tries=8, parent=sid)
        if res is None or not leaves:
            continue
        br, bid = res
        for tl, lf in ((0.16, 0.62), (0.42, 0.5)):
            q, qt, _ = carving.tangent_at(br, tl)
            qn = np.array([-qt[1], qt[0]]) * -side
            hq = math.atan2(qt[1], qt[0]) - side * rng.uniform(0.6, 0.9)
            c.leaf(q + qn * w * 0.3, hq, L * lf, -side, w * 2.0, 0.92, gap, skip=6, parent=bid)


# ───────────────────────── 低模 ─────────────────────────

def lowpoly(name: str, outline: np.ndarray, T: float, pad: float = 6 / TEX) -> tuple[bpy.types.Object, dict]:
    """
    擠出低模並排 UV：兩面共用左上角一塊（依 xz 投影），側面沿周長切段、分行排在下方。
    回傳物件與版面資訊（cap 區的投影參數，供除錯預覽用）。
    """
    n = len(outline)
    x0, z0 = outline.min(0)
    x1, z1 = outline.max(0)
    w, h = x1 - x0, z1 - z0
    seg = np.linalg.norm(np.roll(outline, -1, 0) - outline, axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])

    def chunks(D: float) -> list[tuple[int, int]]:
        cap = (1 - 2 * pad) / D
        out = []
        s = 0
        for i in range(n):
            if cum[i + 1] - cum[s] > cap and i > s:
                out.append((s, i))
                s = i
        out.append((s, n))
        return out

    # 找最大的貼圖密度 D（UV／公尺）使所有區塊放得下
    lo_d, hi_d = 0.1, 10.0
    for _ in range(40):
        D = (lo_d + hi_d) / 2
        rows = len(chunks(D))
        need = pad + h * D + pad + rows * (T * D + pad)
        if need <= 1 and w * D + 2 * pad <= 1:
            lo_d = D
        else:
            hi_d = D
    D = lo_d
    ch = chunks(D)

    hT = T / 2
    verts = [(x, -hT, z) for x, z in outline] + [(x, hT, z) for x, z in outline]
    faces: list[tuple[int, ...]] = []
    uvs: list[tuple[float, float]] = []

    def cap_uv(k: int) -> tuple[float, float]:
        x, z = outline[k]
        return (pad + (x - x0) * D, 1 - pad - (z1 - z) * D)

    # 繞向與 kit.extrude_outline 相同（法線朝外）
    for a, b, c in kit.triangulate(outline):
        faces.append((a, b, c))  # 前面（−y）
        uvs += [cap_uv(a), cap_uv(b), cap_uv(c)]
        faces.append((a + n, c + n, b + n))  # 背面（+y）
        uvs += [cap_uv(a), cap_uv(c), cap_uv(b)]
    v_top = 1 - pad - h * D - pad
    for r, (s, e) in enumerate(ch):
        vb = v_top - (r + 1) * (T * D + pad)
        for i in range(s, e):
            j = (i + 1) % n
            u0 = pad + (cum[i] - cum[s]) * D
            u1 = pad + (cum[i + 1] - cum[s]) * D
            # 側面四邊形 (i, i+n, j+n, j)：法線朝外（輪廓逆時針）；前緣 v 在上、後緣在下
            faces.append((i, i + n, j + n, j))
            uvs += [(u0, vb + T * D), (u0, vb), (u1, vb), (u1, vb + T * D)]

    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    uv = me.uv_layers.new(name='UVMap')
    uv.data.foreach_set('uv', np.asarray(uvs, dtype=np.float32).ravel())
    me.update()
    # 銳邊：面與側面交界；側面上轉角 > 35° 的豎邊
    sharp = np.zeros(len(me.edges), dtype=bool)
    ek = {tuple(sorted(e.vertices)): e.index for e in me.edges}
    for i in range(n):
        j = (i + 1) % n
        sharp[ek[tuple(sorted((i, j)))]] = True
        sharp[ek[tuple(sorted((i + n, j + n)))]] = True
        d0 = outline[i] - outline[i - 1]
        d1 = outline[j] - outline[i]
        cosang = (d0 @ d1) / (np.linalg.norm(d0) * np.linalg.norm(d1))
        if cosang < math.cos(math.radians(35)):
            sharp[ek[tuple(sorted((i, i + n)))]] = True
    attr = me.attributes.get('sharp_edge') or me.attributes.new('sharp_edge', 'BOOLEAN', 'EDGE')
    attr.data.foreach_set('value', sharp)
    for p in me.polygons:
        p.use_smooth = True
    obj = kit.link(bpy.data.objects.new(name, me))
    print(f'  低模：{n} 輪廓點、{sum(len(f) - 2 for f in faces)} 三角形、貼圖密度 {D * TEX:.0f} px/m、側面 {len(ch)} 行')
    return obj, {'D': D, 'x0': x0, 'z1': z1, 'pad': pad}


# ───────────────────────── 高模 ─────────────────────────

def highpoly(name: str, outline: np.ndarray, T: float, relief: np.ndarray, cv: Relief) -> bpy.types.Object:
    obj = kit.extrude_outline(name, outline, T)
    bv = obj.modifiers.new('bevel', 'BEVEL')
    bv.width = 0.004
    bv.segments = 4
    bv.limit_method = 'ANGLE'
    bv.angle_limit = math.radians(30)
    kit.apply_modifiers(obj)
    kit.voxel_remesh(obj, 0.0012)
    me = obj.data
    nv = len(me.vertices)
    co = np.empty(nv * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    nr = np.empty(nv * 3)
    me.vertices.foreach_get('normal', nr)
    nr = nr.reshape(-1, 3)
    # 高度圖雙線性取樣（第 0 列 = z 最大）
    fx = (co[:, 0] - cv.x0) * PPM - 0.5
    fz = (cv.z0 + cv.h - co[:, 2]) * PPM - 0.5
    hgt = ndimage.map_coordinates(relief, [fz, fx], order=1, mode='nearest')
    # 只刻兩個大面：依法線 y 分量淡入（倒角圓邊上不刻，避免邊緣破面）
    wgt = kit.smoothstep(0.75, 0.95, np.abs(nr[:, 1]))
    co[:, 1] -= np.sign(co[:, 1]) * DEPTH * (1 - np.clip(hgt, 0, 1)) * wgt
    me.vertices.foreach_set('co', co.ravel())
    me.update()
    kit.shade_smooth(obj)
    print(f'  高模：{len(me.polygons)} 面')
    return obj


def occluder_box(name: str, x0, x1, y0, y1, z0, z1) -> bpy.types.Object:
    v = [(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return kit.mesh_object(name, v, f)


def occluder_cyl_y(name: str, x, z, r, y0, y1, seg: int = 24) -> bpy.types.Object:
    v, f = [], []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        v += [(x + r * math.cos(a), y0, z + r * math.sin(a)), (x + r * math.cos(a), y1, z + r * math.sin(a))]
    for i in range(seg):
        j = (i + 1) % seg
        f.append((2 * i, 2 * j, 2 * j + 1, 2 * i + 1))
    return kit.mesh_object(name, v, f)


# ───────────────────────── 主程式 ─────────────────────────

ASSETS = {
    # T：厚度；grain：木紋方向；occluders：AO 用的周邊構件（柱、樑、檁）
    'corbel': dict(shape=corbel_shape, relief=corbel_relief, T=0.12, grain='Z',
                   occluders=lambda: [occluder_box('col', -0.3, -0.001, -0.4, 0.4, -0.8, 0.9),
                                      occluder_cyl_y('purlin', 0.46, 0.6 + 0.065, 0.065, -1.0, 1.0)]),
    'queti': dict(shape=queti_shape, relief=queti_relief, T=0.08, grain='X',
                  occluders=lambda: [occluder_box('col', -0.3, -0.001, -0.4, 0.4, -1.2, 0.5),
                                     occluder_box('lintel', -0.3, 1.2, -0.1, 0.1, 0.001, 0.3)]),
}


def build(name: str) -> None:
    spec = ASSETS[name]
    t0 = time.time()
    print(f'{name}（{kit.env_info()}）')
    kit.reset_scene()
    poly, info = spec['shape']()
    relief, cv = spec['relief'](poly, info)
    out = kit.OUT / name
    out.mkdir(parents=True, exist_ok=True)
    kit.save_png(np.clip(relief, 0, 1), out / f'{name}_height_preview.png')
    if PREVIEW:
        print('  只輸出高度圖預覽')
        return
    T = spec['T']
    hi = highpoly(f'{name}_hi', outline_array(poly, 0.0004), T, relief, cv)
    lo, _ = lowpoly(name, outline_array(poly, 0.0009), T)
    for o in spec['occluders']():
        o.select_set(False)
    hi.data.materials.append(kit.carved_wood_material(f'{name}_wood', C_DARK, C_LIGHT, C_DUST, C_RAW, spec['grain']))
    lo.data.materials.append(bpy.data.materials.new(f'{name}_bake'))
    # 世界：AO 烘焙距離
    world = bpy.data.worlds.new('w')
    bpy.context.scene.world = world
    world.light_settings.distance = 0.25
    t1 = time.time()
    normal = kit.bake(lo, hi, 'NORMAL', TEX, extrusion=0.012, samples=8)
    # AO：低模本身不可遮擋（它把高模包在裡面）
    for attr in ('visible_camera', 'visible_diffuse', 'visible_glossy', 'visible_transmission', 'visible_volume_scatter', 'visible_shadow'):
        setattr(lo, attr, False)
    ao = kit.bake(lo, hi, 'AO', TEX, extrusion=0.012, samples=96)
    color = kit.bake(lo, hi, 'DIFFUSE', TEX, extrusion=0.012, non_color=False, samples=48)
    rough = kit.bake(lo, hi, 'ROUGHNESS', TEX, extrusion=0.012, samples=8)
    print(f'  烘焙 {time.time() - t1:.1f}s')
    a = ndimage.gaussian_filter(ao[:, :, 0], 0.7)
    arm = np.stack([a, rough[:, :, 0], np.zeros_like(a)], 2)
    kit.write_outputs(name, color, normal, arm)
    kit.export_glb(lo, out / f'{name}.glb')
    render_check(lo, hi, out, name)
    print(f'  完成 {time.time() - t0:.1f}s')


def render_check(lo: bpy.types.Object, hi: bpy.types.Object, out: Path, name: str) -> None:
    """
    驗收：把烘好的三張貼圖接回低模，與高模並排以斜射陽光渲染（左：低模＋貼圖，右：高模）。
    兩者看起來一致即代表法線方向、UV、AO 都正確。
    """
    mat = bpy.data.materials.new(f'{name}_check')
    N = kit.Nodes(mat)
    o = N.node('ShaderNodeOutputMaterial')
    b = N.node('ShaderNodeBsdfPrincipled')
    imgs = {}
    for k in ('albedo', 'normal', 'arm'):
        im = bpy.data.images.load(str(out / f'{name}_{k}.png'))
        if k != 'albedo':
            im.colorspace_settings.name = 'Non-Color'
        imgs[k] = N.node('ShaderNodeTexImage', image=im)
    sep = N.node('ShaderNodeSeparateColor', {'Color': imgs['arm'].outputs['Color']})
    nm = N.node('ShaderNodeNormalMap', {'Color': imgs['normal'].outputs['Color']})
    # AO 只乘在底色上（近似遊戲中只影響環境光）
    N.link(N.mix(1.0, imgs['albedo'].outputs['Color'], N.mix(sep.outputs['Red'], (0, 0, 0), (1, 1, 1)), 'MULTIPLY'), b.inputs['Base Color'])
    N.link(sep.outputs['Green'], b.inputs['Roughness'])
    N.link(nm.outputs['Normal'], b.inputs['Normal'])
    N.link(b.outputs['BSDF'], o.inputs['Surface'])
    lo.data.materials.clear()
    lo.data.materials.append(mat)
    for attr in ('visible_camera', 'visible_diffuse', 'visible_glossy', 'visible_transmission', 'visible_volume_scatter', 'visible_shadow'):
        setattr(lo, attr, True)
    for ob in list(bpy.context.scene.objects):
        if ob not in (lo, hi):
            bpy.data.objects.remove(ob)
    x0, z0 = np.min([v.co[0] for v in lo.data.vertices]), np.min([v.co[2] for v in lo.data.vertices])
    x1, z1 = np.max([v.co[0] for v in lo.data.vertices]), np.max([v.co[2] for v in lo.data.vertices])
    w = x1 - x0
    hi.location.x = w * 1.15
    scn = bpy.context.scene
    cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = w * 2.35
    cam.location = (x0 + w * 1.07, -2.0, (z0 + z1) / 2)
    cam.rotation_euler = (math.pi / 2, 0, 0)
    scn.camera = cam
    sun = kit.link(bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')))
    sun.data.energy = 6.0
    sun.rotation_euler = (math.radians(60), math.radians(-35), math.radians(-30))
    scn.world.use_nodes = True
    bg = scn.world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.35, 0.38, 0.45, 1)
    bg.inputs['Strength'].default_value = 0.6
    hi.data.materials.clear()
    hi.data.materials.append(bpy.data.materials[f'{name}_wood'])
    scn.render.resolution_x = 1400
    scn.render.resolution_y = int(1400 * (z1 - z0 + 0.06) / (w * 2.35))
    scn.cycles.samples = 24
    scn.view_settings.view_transform = 'Standard'
    scn.view_settings.exposure = 2.2
    scn.render.filepath = str(out / f'{name}_check.png')
    bpy.ops.render.render(write_still=True)
    print(f'  驗收渲染：{scn.render.filepath}')


if __name__ == '__main__':
    names = [a for a in sys.argv[1:] if not a.startswith('--')] or list(ASSETS)
    for nm in names:
        build(nm)
