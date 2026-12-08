"""
R4b-1：腰間與領口配飾（交領、腰封、結、長帶、玉佩流蘇）——獨立模組，尚未接入角色。

座標慣例：Z 向上、公尺、−y = 角色正面、+x = 角色左邊（與 skirt.py 相同）。
所有配飾由 `under`（中衣、內裙、身體等物件）的實際表面量出位置，並保證離它們至少
`min_gap`（預設 3 mm）；腰封與外層領片另外預留 `gauze_gap`（預設 12 mm）給日後的半透明外紗。

公開函數：
  build_collar()    交領（內層中衣領＋後頸立領＋外層右衽兩片領片，皆雙金滾邊）
  build_sash()      高腰朱紅腰封（前中下彎、柔和橫褶、上下緣有厚度）
  build_bow()       腰結（兩個立體布耳＋結心）＋兩條尖尾長帶（回傳骨鏈用中線點列與每點寬度）
  build_jade()      紅繩、金扣、白玉璧、金帽、米白絲流蘇（回傳掛點、璧中心、流蘇中線）
  merge_trim()      合併成單一網格 HeroTrim（單一材質、UV 指向圖集）
  build_atlas()     程序化圖集 2048×1024（albedo／normal／arm），有雜湊鍵快取

圖集分區（像素，x0, y0, x1, y1；y 由圖上方起算）見 REG；各分區的像素密度見下方 *_PX_PER_M。
"""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
CACHE_DIR = ROOT / 'assets-src' / 'dev' / 'cache'

# ───────────────────────── 圖集分區與顏色 ─────────────────────────
ATLAS_W, ATLAS_H = 2048, 1024
ATLAS_VERSION = 5
REG = {
    'sash': (0, 0, 2048, 208),            # 腰封：u = 沿腰一圈（前中在 0.5），v = 闊
    'rib_main': (0, 208, 2048, 336),      # 主長帶：尖端在 RIB_END_X，向左是帶頭
    'rib_sub': (0, 336, 2048, 464),       # 副長帶
    'collar1': (0, 464, 2048, 592),       # 內層中衣領／後頸立領（闊 COL_W1）
    'collar2': (0, 592, 2048, 720),       # 外層兩片領片（闊 COL_W2）
    'jade': (0, 720, 300, 1024),          # 白玉
    'gold': (300, 720, 600, 1024),        # 金屬（金扣、金帽）
    'rope': (600, 720, 900, 1024),        # 紅繩
    'silk': (900, 720, 1024, 1024),       # 流蘇頭絲線纏結
    'tassel': (1024, 720, 2048, 1024),    # 流蘇絲線：u = 第幾條絲，v = 由頂到尾
}
SASH_PX_PER_M = 2400.0
RIB_PX_PER_M = 2600.0
RIB_END_X = 1990.0                        # 長帶尖端在分區內的 x 像素
COL_PX_PER_M = 4000.0
COL_W1, COL_W2 = 0.027, 0.021             # 內層領邊闊、外層領片闊（m）
RIB_W = 0.040                             # 長帶闊
TIP_LEN = 0.050                           # 帶尾斜尖長度

RED = (185, 62, 48)
RED_DARK = (126, 32, 22)
GOLD = (212, 170, 90)
GOLD_HI = (238, 208, 132)
GOLD_LO = (150, 110, 50)
WHITE = (242, 240, 236)
JADE = (205, 220, 208)
SILK = (236, 226, 206)
ROPE = (168, 48, 34)

# ───────────────────────── 幾何參數（m） ─────────────────────────
MIN_GAP = 0.003          # 配飾離 under 的最小間距
GAUZE_GAP = 0.012        # 預留給外紗的厚度（只用於腰封與外層領片、玉佩吊在外紗之外）
SASH_Z_LO, SASH_Z_HI = 1.142, 1.227       # 側腰處腰封下緣、上緣（闊 8.5 cm）
SASH_DIP = 0.010         # 前中下彎量
SASH_T = 0.006           # 腰封厚度
SASH_N = 64              # 腰封圓周分段
KNOT_X, KNOT_Z = 0.035, 1.130
JADE_Z = 1.040
ARM_BONES = ('upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky')


class _Mesh:
    """頂點／面累積器：每片曲面各自獨立頂點（硬邊、各自 UV），單一網格輸出"""

    def __init__(self) -> None:
        self.P: list[np.ndarray] = []
        self.UV: list[np.ndarray] = []
        self.F: list[list[int]] = []
        self.smooth: list[bool] = []
        self.n = 0
        self.ranges: dict[str, tuple[int, int]] = {}

    def mark(self, name: str, start: int) -> None:
        """記錄 [start, 目前) 的頂點範圍，供量測用"""
        self.ranges[name] = (start, self.n)

    def add(self, P, UV, faces: list[list[int]], smooth: bool = True) -> int:
        P = np.asarray(P, float).reshape(-1, 3)
        UV = np.asarray(UV, float).reshape(-1, 2)
        base = self.n
        self.P.append(P)
        self.UV.append(UV)
        self.F += [[base + int(i) for i in f] for f in faces]
        self.smooth += [smooth] * len(faces)
        self.n += len(P)
        return base

    def grid(self, P, UV, hint=None, closed: bool = False, smooth: bool = True, sign: float = 1.0) -> int:
        """
        (nr, nc, 3) 網格 → 四邊形面。法線方向：
          closed=True：以有號體積判斷，sign=+1 法線朝外、sign=−1 朝內（環狀或封閉曲面）；
          否則：與 hint 同向（hint 為三維向量，或與 P 同形狀的逐點向量）。
        """
        P = np.asarray(P, float)
        nr, nc = P.shape[:2]
        faces = [[r * nc + c, (r + 1) * nc + c, (r + 1) * nc + c + 1, r * nc + c + 1]
                 for r in range(nr - 1) for c in range(nc - 1)]
        flat = P.reshape(-1, 3)
        if closed:
            cen = flat.mean(0)
            vol = 0.0
            for f in faces:
                a, b, c, d = (flat[i] - cen for i in f)
                vol += float(np.dot(a, np.cross(b, c)) + np.dot(a, np.cross(c, d)))
            flip = vol * sign < 0
        else:
            dr = P[1:, :-1] - P[:-1, :-1]
            dc = P[:-1, 1:] - P[:-1, :-1]
            cr = np.cross(dr, dc)
            h = np.asarray(hint, float)
            score = float((cr * h[:-1, :-1]).sum()) if h.ndim == 3 else float(np.dot(cr.sum((0, 1)), h))
            flip = score < 0
        if flip:
            faces = [[f[0], f[3], f[2], f[1]] for f in faces]
        return self.add(flat, np.asarray(UV, float).reshape(-1, 2), faces, smooth)

    def poly(self, P, UV, hint, smooth: bool = False) -> int:
        """單一多邊形蓋面；法線與 hint 同向（Newell 法）"""
        P = np.asarray(P, float)
        nrm = np.zeros(3)
        for i in range(len(P)):
            a, b = P[i], P[(i + 1) % len(P)]
            nrm += np.cross(a, b)
        idx = list(range(len(P)))
        if float(np.dot(nrm, np.asarray(hint, float))) < 0:
            idx = idx[::-1]
        return self.add(P, UV, [idx], smooth)

    def to_object(self, name: str) -> bpy.types.Object:
        P = np.vstack(self.P)
        UV = np.vstack(self.UV)
        me = bpy.data.meshes.new(name)
        me.from_pydata(P.tolist(), [], self.F)
        me.update()
        layer = me.uv_layers.new(name='UVMap')
        flat = np.zeros((len(me.loops), 2), np.float32)
        for p in me.polygons:
            for k, li in enumerate(p.loop_indices):
                flat[li] = UV[p.vertices[k]]
        layer.data.foreach_set('uv', flat.ravel())
        for p, s in zip(me.polygons, self.smooth):
            p.use_smooth = s
        obj = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(obj)
        return obj


# ───────────────────────── 工具：平滑、UV、BVH 上下文 ─────────────────────────

def _smoothstep(a: float, b: float, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def _smooth_max(r: np.ndarray, it: int) -> np.ndarray:
    """只往外取的圓周平滑：結果永不小於原值（保證不縮進 under）"""
    r = np.asarray(r, float).copy()
    for _ in range(it):
        r = np.maximum(r, (np.roll(r, 1) + 2 * r + np.roll(r, -1)) / 4)
    return r


def _uv(region: str, px, py) -> np.ndarray:
    """分區內像素座標 (px, py)（py 向下）→ 圖集 UV（v 向上）。px、py 可為陣列"""
    x0, y0, _x1, _y1 = REG[region]
    px, py = np.broadcast_arrays(np.asarray(px, float), np.asarray(py, float))
    return np.stack([(x0 + px) / ATLAS_W, 1.0 - (y0 + py) / ATLAS_H], -1)


class _Ctx:
    """把 under 物件合成一棵 BVH，提供：由前向後射線、由內向外疊層射線、最近距離、推出"""

    def __init__(self, under: list[bpy.types.Object], exclude_arms: bool = False) -> None:
        P_all, F_all, off = [], [], 0
        for o in under:
            me = o.data
            co = np.empty(len(me.vertices) * 3, np.float32)
            me.vertices.foreach_get('co', co)
            co = co.reshape(-1, 3).astype(np.float64)
            M = np.array(o.matrix_world)
            co = co @ M[:3, :3].T + M[:3, 3]
            me.calc_loop_triangles()
            tri = np.empty(len(me.loop_triangles) * 3, np.int32)
            me.loop_triangles.foreach_get('vertices', tri)
            tri = tri.reshape(-1, 3)
            if exclude_arms and len(o.vertex_groups):
                names = {g.index: g.name for g in o.vertex_groups}
                arm_v = np.zeros(len(me.vertices), dtype=bool)
                for v in me.vertices:
                    if sum(g.weight for g in v.groups if names[g.group].startswith(ARM_BONES)) >= 0.35:
                        arm_v[v.index] = True
                if arm_v.any():
                    tri = tri[~arm_v[tri].any(axis=1)]
            if len(tri):
                P_all.append(co)
                F_all.append(tri + off)
                off += len(co)
        self.P = np.vstack(P_all)
        self.F = np.vstack(F_all)
        self.tree = BVHTree.FromPolygons([tuple(p) for p in self.P.tolist()],
                                         [tuple(t) for t in self.F.tolist()])

    def front(self, x: float, z: float):
        """沿 +y 由前向後打射線 → (y, 面法線) 或 None（最外前表面）"""
        loc, nrm, _i, _d = self.tree.ray_cast(Vector((x, -1.5, z)), Vector((0.0, 1.0, 0.0)), 4.0)
        if loc is None:
            return None
        return float(loc.y), np.array(nrm)

    def back(self, x: float, z: float):
        loc, nrm, _i, _d = self.tree.ray_cast(Vector((x, 1.5, z)), Vector((0.0, -1.0, 0.0)), 4.0)
        if loc is None:
            return None
        return float(loc.y), np.array(nrm)

    def axis_y(self, z: float, x: float = 0.0) -> float:
        """高度 z 的前後表面中點 y（當作由內向外射線的軸心）"""
        f, b = self.front(x, z), self.back(x, z)
        if f is None or b is None:
            raise RuntimeError(f'under 在 z={z:.3f} 量不到前後表面')
        return 0.5 * (f[0] + b[0])

    def stack(self, o, d, max_gap: float = 0.03, far: float = 1.5):
        """
        由內向外沿射線穿過薄殼層（皮膚→中衣→內裙…，層距 ≤ max_gap），回傳最外層的距離。
        max_gap = 0 時只取第一層。手臂等離軀幹較遠的物件因間距大而被排除。
        """
        o = np.asarray(o, float)
        d = np.asarray(d, float)
        loc, _n, _i, dist = self.tree.ray_cast(Vector(o), Vector(d), far)
        if loc is None:
            return None
        best = float(dist)
        if max_gap <= 0:
            return best
        for _ in range(6):
            org = o + d * (best + 1e-4)
            loc, _n, _i, dist = self.tree.ray_cast(Vector(org), Vector(d), max_gap)
            if loc is None:
                break
            best += 1e-4 + float(dist)
        return best

    def dist(self, P: np.ndarray) -> np.ndarray:
        """每點到 under 表面的最近距離 (n,)"""
        out = np.zeros(len(P))
        for i, p in enumerate(np.asarray(P, float).reshape(-1, 3)):
            _loc, _n, _i, d = self.tree.find_nearest(Vector(p))
            out[i] = d if d is not None else 1e9
        return out

    def push_out(self, P: np.ndarray, target, passes: int = 2) -> np.ndarray:
        """離 under 不足 target（或在它裡面）的點，沿最近點法線推出到剛好 target"""
        P = np.asarray(P, float).reshape(-1, 3).copy()
        tgt = np.broadcast_to(np.asarray(target, float), (len(P),))
        for _ in range(passes):
            for i in range(len(P)):
                loc, nrm, _j, d = self.tree.find_nearest(Vector(P[i]))
                if loc is None:
                    continue
                inside = (Vector(P[i]) - loc).dot(nrm) < 0
                if inside or d < tgt[i] - 1e-5:
                    P[i] = np.array(loc) + np.array(nrm) * tgt[i]
        return P


def _ring_radius(ctx: _Ctx, cy: float, zs, th: np.ndarray, max_gap: float, cx: float = 0.0) -> np.ndarray:
    """
    由軸心 (cx, cy) 向外，各方位角 th（0 = 正前方 −y，+π/2 = 角色左 +x）、各高度取最外層半徑，
    再對所有高度取最大 → (len(th),)。打不中的方位用相鄰值補。
    """
    out = np.zeros(len(th))
    for i, t in enumerate(th):
        d = (math.sin(t), -math.cos(t), 0.0)
        for z in zs:
            r = ctx.stack((cx, cy, float(z)), d, max_gap)
            if r is not None and r > out[i]:
                out[i] = r
    ok = out > 1e-4
    if not ok.all():
        if not ok.any():
            raise RuntimeError('環形半徑全部量不到：under 與腰封高度不符')
        out = np.interp(np.arange(len(th)), np.nonzero(ok)[0], out[ok])
    return out


# ───────────────────────── 腰封 ─────────────────────────

def _pt(r, t, z, cy: float) -> np.ndarray:
    """極座標 → 三維點；t = 0 為正前方（−y），+π/2 為角色左（+x）。r、t、z 可廣播"""
    r, t, z = np.broadcast_arrays(np.asarray(r, float), np.asarray(t, float), np.asarray(z, float))
    return np.stack([r * np.sin(t), cy - r * np.cos(t), z], -1)


def build_sash(under: list[bpy.types.Object], *, z_lo: float = SASH_Z_LO, z_hi: float = SASH_Z_HI,
               dip: float = SASH_DIP, gauze_gap: float = GAUZE_GAP,
               min_gap: float = MIN_GAP) -> tuple[bpy.types.Object, dict]:
    """
    高腰朱紅腰封：環腰一圈的閉合厚帶（闊 z_hi − z_lo ≈ 8.5 cm、厚 6 mm），前中向下彎 dip（約 1 cm）。
    位置全由 under 實測：由腰軸向外逐方位射線，穿過皮膚→中衣→內裙取最外層，各高度取最大，
    只往外平滑，再外推 min_gap + gauze_gap（+2 mm 餘量）；最後以最近點檢查把不足的頂點推出。
    UV：u = 沿腰弧長（前中在 0.5，接縫在後中）、v = 闊（上下緣各一道金邊）。
    回傳 (物件, meta)；meta 含 cy、方位角、內外半徑、上下緣 z，以及 outer_front_y(x) 用的陣列。
    """
    ctx = _Ctx(under, exclude_arms=True)
    n = SASH_N
    th = np.arange(n + 1) * 2 * math.pi / n - math.pi
    cy = ctx.axis_y(0.5 * (z_lo + z_hi))
    dipf = np.exp(-(th / 0.85) ** 2)
    z_top, z_bot = z_hi - dip * dipf, z_lo - dip * dipf
    frac = np.linspace(0.0, 1.0, 6)[:, None]
    Z = z_top[None, :] + (z_bot - z_top)[None, :] * frac
    # 逐列逐方位量軀幹（不含手臂）最外層半徑，讓腰封順腰身收束而不浮空成圓筒
    R0 = np.zeros((6, n))
    for k in range(6):
        row_r = np.zeros(n)
        for i in range(n):
            d = (math.sin(th[i]), -math.cos(th[i]), 0.0)
            zq = float(Z[k, i])
            vals = [r for zz in (zq - 0.005, zq, zq + 0.005)
                    if (r := ctx.stack((0.0, cy, zz), d, 0.03)) is not None]
            row_r[i] = max(vals) if vals else 0.0
        ok = row_r > 1e-4
        if not ok.all():
            row_r = np.interp(np.arange(n), np.nonzero(ok)[0], row_r[ok])
        R0[k] = _smooth_max(row_r, 4)
    # 垂直輕度向外平滑（消除局部凹陷但保留收腰錐度）
    for _ in range(2):
        up = np.vstack([R0[:1], R0[:-1]])
        dn = np.vstack([R0[1:], R0[-1:]])
        R0 = np.maximum(R0, (up + 2 * R0 + dn) / 4)
    R0 = np.concatenate([R0, R0[:, :1]], axis=1)
    gap = min_gap + gauze_gap
    R_in = R0 + gap + 0.0015
    Ro = R_in + SASH_T
    inset = np.array([0.0015, 0, 0, 0, 0, 0.0015])[:, None]
    pleat = 0.0009 * np.sin(2 * math.pi * 3.5 * frac) * np.sin(math.pi * frac)
    R_out = Ro + 0.0010 * np.sin(math.pi * frac) + pleat - inset
    P_out = _pt(R_out, th[None, :], Z, cy)
    P_ib, P_it = _pt(R_in[5], th, z_bot, cy), _pt(R_in[0], th, z_top, cy)
    # 安全推出：內面至少 gap，外面至少 gap + 3 mm
    flat = np.vstack([P_ib, P_it, P_out.reshape(-1, 3)])
    tgt = np.concatenate([np.full(2 * (n + 1), gap), np.full(6 * (n + 1), gap + 0.003)])
    flat = ctx.push_out(flat, tgt)
    P_ib, P_it = flat[:n + 1], flat[n + 1:2 * (n + 1)]
    P_out = flat[2 * (n + 1):].reshape(6, n + 1, 3)
    # 弧長 → u
    mid = P_out[2]
    s = np.concatenate([[0.0], np.cumsum(np.hypot(np.diff(mid[:, 0]), np.diff(mid[:, 1])))])
    u = 0.5 + (s - s[n // 2]) / s[-1]
    px = u * ATLAS_W
    mb = _Mesh()
    py = (2.0 + frac * (SASH_PX_PER_M * (z_hi - z_lo)))[:, :]
    mb.grid(P_out, _uv('sash', px[None, :], py), closed=True)
    mb.grid(np.stack([P_out[5], P_ib]), _uv('sash', px[None, :], np.full((2, 1), 205.0)), hint=(0, 0, -1))
    mb.grid(np.stack([P_it, P_out[0]]), _uv('sash', px[None, :], np.full((2, 1), 3.0)), hint=(0, 0, 1))
    mb.grid(np.stack([P_ib, P_it]), _uv('sash', np.full((2, n + 1), 30.0), np.full((2, 1), 104.0)),
            closed=True, sign=-1.0)
    mb.mark('sash', 0)
    obj = mb.to_object('Sash')
    xo = P_out[2, :, 0]
    r_in, ro = R_in.mean(0), Ro.mean(0)
    meta = {
        'cy': cy, 'th': th, 'r_in': r_in, 'ro': ro, 'z_top': z_top, 'z_bot': z_bot, 'u': u,
        'circumference': float(s[-1]), 'gap': gap, 'ranges': mb.ranges,
        'front_x': xo.copy(), 'front_y': P_out[2, :, 1].copy(), 'front_z_top': z_top.copy(),
        'min_dist': float(ctx.dist(np.vstack([P_ib, P_it, P_out.reshape(-1, 3)])).min()),
    }
    return obj, meta


def _sash_front_y(meta: dict, x: float) -> float:
    """腰封外表面（中段）在 x 處的前方 y（只取前半圈，x 單調）"""
    th, xs, ys = meta['th'], meta['front_x'], meta['front_y']
    m = np.abs(th) < 1.2
    order = np.argsort(xs[m])
    return float(np.interp(x, xs[m][order], ys[m][order]))


def _sash_top_z(meta: dict | None, x: float) -> float:
    """腰封上緣在 x 處的 z（只取前半圈）；沒有腰封資料時回傳側腰預設值"""
    if meta is None:
        return SASH_Z_HI
    m = np.abs(meta['th']) < 1.2
    xs, zt = meta['front_x'][m], meta['front_z_top'][m]
    order = np.argsort(xs)
    return float(np.interp(x, xs[order], zt[order]))


# ───────────────────────── 領片：薄殼條帶 ─────────────────────────

def _blur_len(a: np.ndarray, it: int = 2) -> np.ndarray:
    """只沿第 0 軸（條帶長度方向）做 [1 2 1]/4 平滑，保持寬度方向不縮水"""
    extra = [(0, 0)] * (a.ndim - 1)
    for _ in range(it):
        p = np.pad(a, [(1, 1)] + extra, mode='edge')
        a = (p[:-2] + 2 * p[1:-1] + p[2:]) / 4
    return a


def _blur2(a: np.ndarray, it: int = 2) -> np.ndarray:
    """沿前兩軸做 [1 2 1]/4 平滑（邊界複製），其餘軸原樣"""
    extra = [(0, 0)] * (a.ndim - 2)
    for _ in range(it):
        p = np.pad(a, [(1, 1), (0, 0)] + extra, mode='edge')
        a = (p[:-2] + 2 * p[1:-1] + p[2:]) / 4
        p = np.pad(a, [(0, 0), (1, 1)] + extra, mode='edge')
        a = (p[:, :-2] + 2 * p[:, 1:-1] + p[:, 2:]) / 4
    return a


def _strip_shell(mb: _Mesh, Ptop: np.ndarray, Pbot: np.ndarray, uv_top: np.ndarray,
                 uv_rim0: np.ndarray, uv_rim1: np.ndarray, uv_in) -> None:
    """
    閉合薄殼條帶：頂面（nl×nw）、底面（只取兩側邊）、兩側滾邊、兩端蓋。
    Ptop／Pbot 同形狀 (nl, nw, 3)，Ptop − Pbot 為朝外厚度方向；uv_rim0／1 為每列一個 UV（金邊像素）。
    """
    nl, nw = Ptop.shape[:2]
    up = Ptop - Pbot
    mb.grid(Ptop, uv_top, hint=up)
    cols = [0, nw - 1]
    mb.grid(Pbot[:, cols], np.broadcast_to(np.asarray(uv_in, float), (nl, 2, 2)), hint=-up[:, cols])
    for c, uvr in ((0, uv_rim0), (nw - 1, uv_rim1)):
        side = Ptop[:, c] - Ptop[:, 1 if c == 0 else nw - 2]
        P = np.stack([Ptop[:, c], Pbot[:, c]], axis=1)
        mb.grid(P, np.stack([uvr, uvr], 1), hint=np.stack([side, side], axis=1))
    for r, step in ((0, 1), (nl - 1, -1)):
        loop = np.vstack([Ptop[r], Pbot[r][::-1]])
        out = (Ptop[r] - Ptop[r + step]).mean(0)
        mb.poly(loop, np.tile(uv_rim0[r], (2 * nw, 1)), hint=out)


def _chest_strip(ctx: _Ctx, E: np.ndarray, wdir: np.ndarray, W: float, nw: int,
                 gaps: np.ndarray, T: float, y_ref: float = -0.05) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    胸前領片：E (m,2) 為 (x,z) 前視圖上的邊線，沿 wdir（前視圖單位向量）向外延伸闊 W。
    每點由前向後射線落在 under 最外表面；若在頸側超出正面投影，則投影回 under 最近表面。
    沿（平滑後的）法線外推 gaps[i]；頂面再外推 T。回傳 Ptop、Pbot (m, nw, 3) 與沿 E 的弧長 s (m,)。
    """
    m = len(E)
    ts = np.linspace(0.0, W, nw)
    hit = np.zeros((m, nw, 3))
    nrm = np.zeros((m, nw, 3))
    for i in range(m):
        for j, t in enumerate(ts):
            x, z = float(E[i, 0] + wdir[0] * t), float(E[i, 1] + wdir[1] * t)
            h = ctx.front(x, z)
            if h is not None:
                p = np.array([x, h[0], z])
                n = h[1] / max(float(np.linalg.norm(h[1])), 1e-9)
                if n[1] > 0:
                    n = -n
            else:
                # 頸側邊緣超出正面投影時，投影到頸／肩最近表面
                yq = float(hit[i, j - 1, 1]) if j > 0 else (float(hit[i - 1, j, 1]) if i > 0 else y_ref)
                loc, fn, _k, _d = ctx.tree.find_nearest(Vector((x, yq, z)))
                if loc is None:
                    raise RuntimeError(f'領片點 (x={x:.3f}, z={z:.3f}) 找不到 under')
                p = np.array(loc)
                n = np.array(fn)
                n = n / max(float(np.linalg.norm(n)), 1e-9)
                if n[0] * x + n[1] * (p[1] - y_ref) < 0:
                    n = -n
            hit[i, j] = p
            nrm[i, j] = n
    hit[:, :, 1] = np.minimum(hit[:, :, 1], _blur_len(hit[:, :, 1], 5))
    hit = _blur_len(hit, 2)
    nrm = _unit(_blur_len(nrm, 4))
    Pbot = hit + nrm * gaps[:, None, None]
    Pbot = ctx.push_out(Pbot.reshape(-1, 3), np.repeat(gaps, nw)).reshape(m, nw, 3)
    # 只沿長度方向平滑，消除中衣 V 口邊緣階梯而不壓縮領寬
    Pbot = _blur_len(Pbot, 2)
    Pbot = ctx.push_out(Pbot.reshape(-1, 3), np.repeat(gaps, nw), passes=1).reshape(m, nw, 3)
    Ptop = Pbot + nrm * T
    s = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(E, axis=0), axis=1))])
    return Ptop, Pbot, s


def _line_cross(a0, a1, b0, b1) -> tuple[float, float]:
    """兩條直線（各以兩點給出）在前視圖 (x, z) 的交點"""
    a0, a1, b0, b1 = (np.asarray(v, float) for v in (a0, a1, b0, b1))
    da, db = a1 - a0, b1 - b0
    den = da[0] * db[1] - da[1] * db[0]
    t = ((b0[0] - a0[0]) * db[1] - (b0[1] - a0[1]) * db[0]) / den
    p = a0 + da * t
    return float(p[0]), float(p[1])


def _collar_uv(region: str, s: np.ndarray, W: float, nw: int):
    """條帶的 UV：u 沿邊線弧長、v 橫跨；回傳 (頂面 UV, 兩側滾邊各列 UV)。t = 0 的邊是外露自由邊"""
    t = np.linspace(0.0, W, nw)
    px = s[:, None] * COL_PX_PER_M + 40.0
    py = 64.0 + (t[None, :] - 0.5 * W) * COL_PX_PER_M
    uv_top = _uv(region, px + 0 * py, py + 0 * px)
    r0 = _uv(region, s * COL_PX_PER_M + 40.0, np.full(len(s), 64.0 - 0.5 * W * COL_PX_PER_M + 6.0))
    r1 = _uv(region, s * COL_PX_PER_M + 40.0, np.full(len(s), 64.0 + 0.5 * W * COL_PX_PER_M - 6.0))
    return uv_top, r0, r1


# ───────────────────────── 交領 ─────────────────────────

NECK_Z_TOP = 1.406         # 後頸立領上緣（企起約 2.6 cm，貼頸不撞下巴、不勒喉）
COLLAR_T = 0.002           # 領片厚度


def build_collar(under: list[bpy.types.Object], sash_meta: dict | None = None, *,
                 gauze_gap: float = GAUZE_GAP, min_gap: float = MIN_GAP) -> tuple[bpy.types.Object, dict]:
    """
    交領（右衽）：素白領片、每條兩道金滾邊（各 3 mm，另在自由邊內側 2.5 mm 處加一條細金線）。
      · 後頸立領：環後頸與頸側約 250°，高 COL_W1（2.7 cm），貼頸間距 3–6 mm，前頸自然敞開；
      · 內層中衣領（兩條，闊 2.7 cm，左片在上），V 領底約 z 1.395，離中衣／身體 3.5–6.5 mm；
      · 外層兩片領片（闊 2.1 cm）：A 片由角色左頸（+x）斜落到腰封上緣 x ≈ −0.05（在上、連續）；
        B 片由角色右頸（−x）落到與 A 片交匯點（z ≈ 1.35）後伸入 A 片下面；
        外層離 under ≥ min_gap + gauze_gap（預留外紗），近頸端漸降到貼頸。
    回傳 (物件, meta)：meta 含交匯點、各邊線、領片闊度、離頸距離、頂點範圍。
    """
    ctx = _Ctx(under, exclude_arms=True)
    mb = _Mesh()
    T = COLLAR_T
    meta: dict = {'ranges': {}}
    # ── 後頸立領 ──
    yn = ctx.axis_y(1.392)
    zr = np.array([NECK_Z_TOP, NECK_Z_TOP - 0.5 * COL_W1, NECK_Z_TOP - COL_W1])
    th0 = 0.92
    m_n = 24
    th_n = np.linspace(th0, 2 * math.pi - th0, m_n + 1)
    rr = np.zeros((m_n + 1, 3))
    for i, t in enumerate(th_n):
        for j, z in enumerate(zr):
            r = ctx.stack((0.0, yn, float(z)), (math.sin(t), -math.cos(t), 0.0), 0.0)
            if r is None:
                raise RuntimeError('後頸立領量不到頸表面')
            rr[i, j] = r
    rr = np.maximum(rr, _blur2(rr))
    r_in = rr + 0.0044
    Pbot = _pt(r_in, th_n[:, None], zr[None, :], yn)
    Pbot = ctx.push_out(Pbot.reshape(-1, 3), min_gap + 0.0005).reshape(m_n + 1, 3, 3)
    radial = _unit(np.stack([Pbot[..., 0], Pbot[..., 1] - yn, np.zeros_like(Pbot[..., 2])], -1))
    Ptop = Pbot + radial * T
    s = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(Pbot[:, 1], axis=0), axis=1))])
    uv_t, r0, r1 = _collar_uv('collar1', s, COL_W1, 3)
    a = mb.n
    _strip_shell(mb, Ptop, Pbot, uv_t, r0, r1, _uv('collar1', 20.0, 64.0))
    mb.mark('neck', a)
    meta['ranges']['neck'] = mb.ranges['neck']
    meta['neck_dist'] = float(ctx.dist(Pbot.reshape(-1, 3)).min())
    meta['neck_h'] = float(Ptop[..., 2].max() - Ptop[..., 2].min())
    meta['neck_gap_mean'] = float(np.mean(ctx.dist(Pbot[:, 1])))
    # ── 內層中衣領兩條（左片 L 在上，最內 V 領底 z ≈ 1.396，對稱貼頸根）──
    l1 = {
        'L': (np.array([0.042, 1.410]), np.array([-0.012, 1.391]), np.array([0.48, -0.877]), 0.0072),
        'R': (np.array([-0.042, 1.410]), np.array([0.012, 1.391]), np.array([-0.48, -0.877]), 0.0040),
    }
    for key, (p0, p1, wd, gp) in l1.items():
        E = p0 + (p1 - p0) * np.linspace(0, 1, 10)[:, None]
        Pt, Pb, s = _chest_strip(ctx, E, _unit(wd), COL_W1, 4, np.full(10, gp), T, y_ref=yn)
        uv_t, r0, r1 = _collar_uv('collar1', s, COL_W1, 4)
        a = mb.n
        _strip_shell(mb, Pt, Pb, uv_t, r0, r1, _uv('collar1', 20.0, 64.0))
        mb.mark('L1' + key, a)
        meta['ranges']['L1' + key] = mb.ranges['L1' + key]
    meta['cross_L1'] = _line_cross(*(l1['L'][:2]), *(l1['R'][:2]))
    # ── 外層兩片領片 A（右衽上片，左頸根斜落經正中 (0, 1.350) 至腰封上緣）、B（下片）──
    z_end = _sash_top_z(sash_meta, -0.052) - 0.005
    pa0, pmid, pa1 = np.array([0.044, 1.412]), np.array([0.0, 1.350]), np.array([-0.052, z_end])
    pb0 = np.array([-0.044, 1.412])
    pb1 = pb0 + 1.30 * (pmid - pb0)
    # A 片用單一平滑曲線（左頸根 → 正中交匯點 (0, 1.350) → 腰封上緣 x=-0.052），自然無折角
    t_a = np.linspace(0.0, 1.0, 22)
    # 求控制點 pc 使二次貝塞爾在 t=0.35 精確經過 pmid = (0, 1.350)
    tc = 0.35
    pc = (pmid - (1 - tc) ** 2 * pa0 - tc ** 2 * pa1) / (2 * tc * (1 - tc))
    EA = (1 - t_a)[:, None] ** 2 * pa0 + 2 * (t_a * (1 - t_a))[:, None] * pc + t_a[:, None] ** 2 * pa1
    EB = pb0 + (pb1 - pb0) * np.linspace(0.0, 1.0, 14)[:, None]
    full = min_gap + gauze_gap
    w2_proj = 0.0145  # 胸頸斜面投影後實測 3D 寬度約 2.0 cm（目標 1.8–2.2 cm）
    for key, E, p0, p1, wd, gfull in (('A', EA, pa0, pa1, _unit(np.array([0.85, -0.52])), full + 0.0038),
                                      ('B', EB, pb0, pb1, _unit(np.array([-0.85, -0.52])), full)):
        sd = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(E, axis=0), axis=1))])
        gaps = 0.0095 + (gfull - 0.0095) * _smoothstep(0.0, 0.045, sd)
        Pt, Pb, s = _chest_strip(ctx, E, wd, w2_proj, 4, gaps, T, y_ref=yn)
        uv_t, r0, r1 = _collar_uv('collar2', s, COL_W2, 4)
        a = mb.n
        _strip_shell(mb, Pt, Pb, uv_t, r0, r1, _uv('collar2', 20.0, 64.0))
        mb.mark(key, a)
        meta['ranges'][key] = mb.ranges[key]
        meta['width_' + key] = float(np.linalg.norm(Pt[:, -1] - Pt[:, 0], axis=1).mean())
        meta['edge_' + key] = (p0, p1)
    meta['cross_AB'] = (float(pmid[0]), float(pmid[1]))
    meta['A_end_x'] = float(pa1[0])
    meta['A_end_z'] = float(pa1[1])
    obj = mb.to_object('Collar')
    return obj, meta


# ───────────────────────── 腰結＋兩條長帶 ─────────────────────────

RIB_T = 0.002              # 長帶厚度（閉合殼）
RIB_Z_START = 1.140        # 長帶頂端（藏在結下面）


def _surf_y(ctx: _Ctx, z: float, x_lo: float, x_hi: float, nx: int = 7) -> float:
    """高度 z、x 範圍內 under 最前（最外）表面的 y：取區間內最前者，長帶因此不會陷進褶峰"""
    ys = [h[0] for h in (ctx.front(float(x), float(z)) for x in np.linspace(x_lo, x_hi, nx)) if h is not None]
    if not ys:
        raise RuntimeError(f'z={z:.3f} 在 x∈[{x_lo:.3f},{x_hi:.3f}] 打不中 under')
    return min(ys)


def _ellipsoid(cx: float, cy: float, cz: float, a: float, b: float, c: float, nu: int = 12, nv: int = 6) -> np.ndarray:
    v = np.linspace(0.0, math.pi, nv + 1)[:, None]
    u = np.linspace(0.0, 2 * math.pi, nu + 1)[None, :]
    return np.stack([cx + a * np.sin(v) * np.cos(u), cy + b * np.sin(v) * np.sin(u),
                     cz + c * np.cos(v) + 0 * u], -1)


def _pillow(o: np.ndarray, ax: np.ndarray, A: float, B: float, H: float, dent: float,
            nrho: int = 3, nphi: int = 14) -> np.ndarray:
    """布耳：橢圓枕形（長軸沿 ax，在 x–z 平面），朝 −y 隆起 H，沿長軸中線凹陷 dent 做出折痕"""
    rho = np.linspace(0.0, 1.0, nrho + 1)[:, None]
    phi = np.linspace(0.0, 2 * math.pi, nphi + 1)[None, :]
    p, q = A * rho * np.cos(phi), B * rho * np.sin(phi)
    bd = np.array([-ax[1], ax[0]])
    x = o[0] + p * ax[0] + q * bd[0]
    z = o[2] + p * ax[1] + q * bd[1]
    c = H * (1 - rho ** 2) ** 0.7 - dent * np.exp(-(q / 0.0028) ** 2) * (1 - rho ** 2)
    return np.stack([x, o[1] - c, z], -1)


def _ribbon(mb: _Mesh, ctx: _Ctx, key: str, z_tip: float, x_end: float, sway_phase: float,
            o_base: float, o_top: float) -> dict:
    """
    一條尖尾長帶（閉合殼，厚 RIB_T）：中線隨內裙最前表面起伏，離表面 o_base（中面），
    頂端（藏在結後面）漸升到 o_top。回傳該條的 meta（中線點列 pts、每點寬度 width 等）。
    """
    n_body = int((RIB_Z_START - z_tip - TIP_LEN) / 0.024) + 2
    zb = np.linspace(RIB_Z_START, z_tip + TIP_LEN, n_body)
    z = np.concatenate([zb, z_tip + TIP_LEN * np.array([2 / 3, 1 / 3, 0.0])])
    w = np.maximum(RIB_W * np.clip((z - z_tip) / TIP_LEN, 0.0, 1.0), 0.0006)
    ys = np.array([_surf_y(ctx, float(zz), 0.0, 0.09) for zz in z])
    ys = np.minimum(ys, _blur2(ys[:, None], 3)[:, 0])
    ease = _smoothstep(1.13, 1.0, z)
    xc = KNOT_X + (x_end - KNOT_X) * ease + 0.004 * np.sin(2 * math.pi * (1.14 - z) / 0.5 + sway_phase) * ease
    ramp = 1.0 - _smoothstep(0.0, 0.09, RIB_Z_START - z)
    off = o_base + (o_top - o_base) * ramp
    C = np.stack([xc, ys - off, z], -1)
    Tg = _unit(np.gradient(C, axis=0))
    X = np.array([1.0, 0.0, 0.0])
    Wd = _unit(X - (Tg @ X)[:, None] * Tg)
    N = _unit(np.cross(Tg, Wd))
    t = (np.linspace(0, 1, 4)[None, :] - 0.5) * w[:, None]
    Pb = C[:, None, :] + Wd[:, None, :] * t[..., None] - N[:, None, :] * (RIB_T / 2)
    Pb = ctx.push_out(Pb.reshape(-1, 3), 0.0065).reshape(Pb.shape)
    Pt = Pb + N[:, None, :] * RIB_T
    s = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))])
    reg = 'rib_' + key
    px = RIB_END_X - (s[-1] - s) * RIB_PX_PER_M
    py = 64.0 + t * RIB_PX_PER_M
    uv_top = _uv(reg, px[:, None] + 0 * py, py)
    r0 = _uv(reg, px, 64.0 - 0.5 * w * RIB_PX_PER_M + 5.0)
    r1 = _uv(reg, px, 64.0 + 0.5 * w * RIB_PX_PER_M - 5.0)
    a = mb.n
    _strip_shell(mb, Pt, Pb, uv_top, r0, r1, _uv(reg, 60.0, 64.0))
    mb.mark(key, a)
    return {'pts': C, 'width': w, 's': s, 'length': float(s[-1]), 'z_tip': float(C[-1, 2]),
            'x_tip': float(C[-1, 0]), 'y_surf': ys, 'normal': N, 'offset': off}


def build_bow(under: list[bpy.types.Object], sash_meta: dict | None = None, *, skirt_gap: float = 0.0075,
              z_tip_main: float = 0.475, z_tip_sub: float = 0.685, gauze_gap: float = GAUZE_GAP,
              min_gap: float = MIN_GAP) -> tuple[bpy.types.Object, dict]:
    """
    腰結（兩個立體布耳＋結心，中心 x +0.035、z 1.13，貼在腰封前面）加兩條由結垂落的長帶：
      主帶（外側、長，闊 4 cm，尾端斜尖，最低點 z_tip_main）、副帶（內側、短，最低點 z_tip_sub）。
      兩帶在 x 方向錯開約 3 cm，闊度重疊處以 4.5 mm 的深度差分層（兩層各厚 2 mm，淨空 2.5 mm，不互穿）。
      帶背離內裙表面（含褶峰）≥ skirt_gap（預設 7.5 mm）。
    meta['main']／['sub']：pts（中線點列 (n,3)，由上而下）、width（每點寬度）、length、z_tip…，
    供 R4b-2 做骨鏈；meta['knot']：中心、掛繩點 hook。
    """
    ctx = _Ctx(under)
    mb = _Mesh()
    if sash_meta is not None:
        y_kb = _sash_front_y(sash_meta, KNOT_X)
    else:
        y_kb = _surf_y(ctx, KNOT_Z, 0.03, 0.04) - (min_gap + gauze_gap + 0.002 + SASH_T)
    # ── 結：飽滿結心＋左右微垂立體緞帶蝴蝶耳（總闊約 6.8 cm、總高約 3.9 cm）──
    a = mb.n
    yc = y_kb - 0.0105
    u_c = np.linspace(30.0, 260.0, 13)[None, :]
    v_c = np.linspace(26.0, 182.0, 7)[:, None]
    uv_c = _uv('sash', u_c + 0 * v_c, v_c + 0 * u_c)
    mb.grid(_ellipsoid(KNOT_X, yc, KNOT_Z, 0.0120, 0.0100, 0.0155), uv_c, closed=True)
    for sg in (-1.0, 1.0):
        ang = math.radians(-22.0)
        ax = np.array([sg * math.cos(ang), math.sin(ang)])
        o = np.array([KNOT_X + sg * 0.0195, y_kb, KNOT_Z - 0.002])
        P = _pillow(o, ax, 0.0170, 0.0190, 0.0110, 0.0050)
        eu = np.linspace(30.0, 240.0, P.shape[1])[None, :]
        ev = np.linspace(24.0, 184.0, P.shape[0])[:, None]
        uv_e = _uv('sash', eu + 0 * ev, ev + 0 * eu)
        mb.grid(P, uv_e, hint=(0, -1, 0))
        ring = P[-1, :-1].copy()
        ring[:, 1] = y_kb
        mb.poly(ring, np.broadcast_to(uv_c[3, 3], (len(ring), 2)), hint=(0, 1, 0))
    mb.mark('knot', a)
    # ── 兩條長帶 ──
    d_kb = _surf_y(ctx, RIB_Z_START, 0.02, 0.05) - y_kb
    d_kb = max(d_kb, 0.017)
    o_top_main = d_kb - 0.0012
    base_sub = skirt_gap + RIB_T / 2
    base_main = base_sub + 0.0056
    sub = _ribbon(mb, ctx, 'sub', z_tip_sub, 0.0225, 2.4, base_sub, o_top_main - 0.0056)
    main = _ribbon(mb, ctx, 'main', z_tip_main, 0.0555, 0.6, base_main, o_top_main)
    obj = mb.to_object('Bow')
    P_all = np.vstack(mb.P)
    meta = {
        'ranges': dict(mb.ranges), 'main': main, 'sub': sub, 'y_kb': y_kb,
        'knot': {'center': (KNOT_X, yc, KNOT_Z), 'hook': (KNOT_X, yc + 0.0005, KNOT_Z - 0.0135 + 0.001)},
        'min_dist': float(ctx.dist(P_all[mb.ranges['sub'][0]:]).min()),
    }
    return obj, meta


# ───────────────────────── 玉佩流蘇 ─────────────────────────

JADE_OFF = 0.0245          # 玉佩、流蘇中面離內裙最前表面（在兩條長帶前面）
JADE_R_OUT, JADE_R_IN, JADE_T = 0.016, 0.0055, 0.0055
TASSEL_Z0, TASSEL_Z1 = 0.972, 0.868        # 流蘇絲線頂、最長絲尾
TASSEL_N = 22


def _const_uv(region: str, shape: tuple, px: float = 150.0, py: float = 150.0) -> np.ndarray:
    return np.broadcast_to(_uv(region, px, py), tuple(shape) + (2,))


def _lathe(prof: list[tuple[float, float]], cx: float, cy, n: int = 12) -> np.ndarray:
    """繞垂直軸旋轉：prof 為 (半徑, z) 由上而下；cy 可為每個剖面點各自的軸心 y → (m, n+1, 3)"""
    pr = np.asarray(prof, float)
    a = np.linspace(0.0, 2 * math.pi, n + 1)[None, :]
    cyv = np.broadcast_to(np.asarray(cy, float), (len(pr),))[:, None]
    return np.stack([cx + pr[:, :1] * np.cos(a), cyv + pr[:, :1] * np.sin(a), pr[:, 1:2] + 0 * a], -1)


def _lathe_obj(mb: _Mesh, prof: list[tuple[float, float]], cx: float, cy, region: str,
               n: int = 12, cap_top: bool = True, cap_bot: bool = True) -> None:
    P = _lathe(prof, cx, cy, n)
    mb.grid(P, _const_uv(region, P.shape[:2]), closed=True)
    if cap_top:
        mb.poly(P[0, :-1], _const_uv(region, (n,)), hint=(0, 0, 1))
    if cap_bot:
        mb.poly(P[-1, :-1], _const_uv(region, (n,)), hint=(0, 0, -1))


def _tassel_uv(k: int, t: np.ndarray) -> np.ndarray:
    """第 k 條絲線（共 TASSEL_N 條）的 UV：u 在該條的窄帶內、v 由頂到尾"""
    u0 = k / TASSEL_N * 1024.0
    u1 = (k + 1) / TASSEL_N * 1024.0
    py = 4.0 + t * 296.0
    return np.stack([_uv('tassel', np.full_like(py, u0 + 0.15 * (u1 - u0)), py),
                     _uv('tassel', np.full_like(py, u0 + 0.85 * (u1 - u0)), py)], 1)


def build_jade(under: list[bpy.types.Object], bow_meta: dict | None = None, *,
               x: float = KNOT_X, z_center: float = JADE_Z) -> tuple[bpy.types.Object, dict]:
    """
    玉佩：結下紅繩（φ 2.8 mm）→ 小金扣 → 白玉璧（外徑 3.2 cm、孔 1.1 cm、厚 5.5 mm、有倒角，
    璧面朝前）→ 倒鐘形金帽 → 米白絲流蘇（22 條 2.2 mm 寬絲線成束散開，約 1.45 cm 寬、長約 13 cm）。
    整串沿內裙最前表面起伏、離表面 JADE_OFF（在兩條長帶前面，不互穿）。
    meta：hook（繩頂掛點）、jade_center（璧中心）、tassel_line（流蘇中線，由上而下）、各件頂點範圍。
    """
    ctx = _Ctx(under)
    mb = _Mesh()
    zs = np.linspace(0.85, 1.125, 14)
    ys = np.array([_surf_y(ctx, float(z), 0.0, 0.09) for z in zs])
    ys = np.minimum(ys, _blur2(ys[:, None], 3)[:, 0]) - JADE_OFF

    def yj(z):
        return np.interp(z, zs, ys)

    hook = np.array(bow_meta['knot']['hook']) if bow_meta else np.array([x, float(yj(1.115)), 1.1175])
    # ── 紅繩 ──
    z_c = np.linspace(1.1190, 1.0840, 4)
    y_c = hook[1] + (float(yj(1.084)) - hook[1]) * _smoothstep(1.119, 1.084, z_c)
    ang = np.linspace(0.0, 2 * math.pi, 7)[None, :]
    rc = 0.0014
    P = np.stack([x + rc * np.cos(ang) + 0 * z_c[:, None], y_c[:, None] + rc * np.sin(ang),
                  z_c[:, None] + 0 * ang], -1)
    a = mb.n
    mb.grid(P, _const_uv('rope', P.shape[:2]), closed=True)
    mb.mark('cord', a)
    # ── 小金扣＋連接細桿 ──
    a = mb.n
    yb = float(yj(1.074))
    _lathe_obj(mb, [(0.0016, 1.0870), (0.0045, 1.0840), (0.0068, 1.0780), (0.0070, 1.0715), (0.0050, 1.0650),
                    (0.0030, 1.0612)], x, yb, 'gold', 12)
    _lathe_obj(mb, [(0.0013, 1.0615), (0.0013, 1.0553)], x, float(yj(1.057)), 'gold', 6, False, False)
    mb.mark('button', a)
    # ── 白玉璧（軸沿 y，璧面朝前）──
    a = mb.n
    yjd = float(yj(z_center))
    b, h = 0.0009, JADE_T / 2
    ro, ri = JADE_R_OUT, JADE_R_IN
    prof = [(ro - b, h), (ro, h - b), (ro, -h + b), (ro - b, -h), (ri + b, -h), (ri, -h + b), (ri, h - b),
            (ri + b, h), (ro - b, h)]
    al = np.linspace(0.0, 2 * math.pi, 25)[None, :]
    pr = np.asarray(prof)
    P = np.stack([x + pr[:, :1] * np.cos(al), yjd - pr[:, 1:2] + 0 * al, z_center + pr[:, :1] * np.sin(al)], -1)
    # 玉璧正面圓形展開 UV，令環面呈現陰刻四向如意玉紋
    jpx = 150.0 + (pr[:, :1] / ro) * 130.0 * np.cos(al)
    jpy = 152.0 - (pr[:, :1] / ro) * 130.0 * np.sin(al)
    mb.grid(P, _uv('jade', jpx, jpy), closed=True)
    mb.mark('jade', a)
    # ── 金帽（倒鐘形）、流蘇頭絲線纏結 ──
    a = mb.n
    _lathe_obj(mb, [(0.0030, 1.0238), (0.0036, 1.0212), (0.0055, 1.0150), (0.0066, 1.0070), (0.0062, 1.0000),
                    (0.0048, 0.9968)], x, float(yj(1.0)), 'gold', 12)
    mb.mark('cap', a)
    a = mb.n
    _lathe_obj(mb, [(0.0030, 0.9972), (0.0048, 0.9920), (0.0050, 0.9850), (0.0034, 0.9800), (0.0030, 0.9775),
                    (0.0046, 0.9740), (0.0040, 0.9690)], x, float(yj(0.98)), 'silk', 10)
    mb.mark('bulb', a)
    # ── 流蘇絲線 ──
    a = mb.n
    tt = np.array([0.0, 0.22, 0.5, 0.78, 1.0])
    line = np.stack([np.full(5, x), yj(TASSEL_Z0 + (TASSEL_Z1 - TASSEL_Z0) * tt),
                     TASSEL_Z0 + (TASSEL_Z1 - TASSEL_Z0) * tt], -1)
    for k in range(TASSEL_N):
        phi = 2 * math.pi * k / TASSEL_N + 0.35 * math.sin(k * 1.7)
        mix = 0.5 + 0.5 * math.sin(k * 2.399)
        z_end = TASSEL_Z1 + 0.014 * mix
        r_end = 0.0072 * (0.62 + 0.38 * (0.5 + 0.5 * math.sin(k * 1.3 + 0.8)))
        zz = TASSEL_Z0 + (z_end - TASSEL_Z0) * tt
        rho = 0.0030 + (r_end - 0.0030) * tt ** 1.15
        rho = rho + 0.0007 * np.sin(2 * math.pi * 1.7 * tt + k)
        cxk, cyk = x + rho * np.cos(phi), yj(zz) + rho * np.sin(phi)
        tau = np.array([-math.sin(phi), math.cos(phi)]) * 0.0011
        P = np.stack([np.stack([cxk - tau[0], cxk + tau[0]], 1), np.stack([cyk - tau[1], cyk + tau[1]], 1),
                      np.stack([zz, zz], 1)], -1)
        mb.grid(P, _tassel_uv(k, tt), hint=(math.cos(phi), math.sin(phi), 0.0))
    mb.mark('tassel', a)
    obj = mb.to_object('Jade')
    meta = {
        'ranges': dict(mb.ranges), 'hook': tuple(hook), 'jade_center': (x, yjd, z_center), 'tassel_line': line,
        'tassel_z_min': float(np.vstack(mb.P)[mb.ranges['tassel'][0]:, 2].min()),
        'min_dist': float(ctx.dist(np.vstack(mb.P)).min()),
    }
    return obj, meta


# ───────────────────────── 合併成 HeroTrim ─────────────────────────

def merge_trim(parts: list[bpy.types.Object], material: bpy.types.Material | None = None,
               name: str = 'HeroTrim', keep: bool = False) -> bpy.types.Object:
    """
    把交領、腰封、結＋長帶、玉佩流蘇合併成單一網格 `HeroTrim`：單一材質、單一 UV（指向 build_atlas 的圖集）。
    直接合併頂點、面與每個 loop 的 UV（不用 bpy.ops.join，不依賴選取狀態）；
    keep=False 時移除原來的零件物件。回傳新物件。
    """
    P_all: list[np.ndarray] = []
    F_all: list[list[int]] = []
    UV_all: list[np.ndarray] = []
    smooth: list[bool] = []
    off = 0
    for o in parts:
        me = o.data
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', co)
        M = np.array(o.matrix_world)
        P_all.append(co.reshape(-1, 3).astype(np.float64) @ M[:3, :3].T + M[:3, 3])
        uv = np.zeros(len(me.loops) * 2, np.float32)
        me.uv_layers[0].data.foreach_get('uv', uv)
        uv = uv.reshape(-1, 2)
        for p in me.polygons:
            F_all.append([off + int(v) for v in p.vertices])
            UV_all.append(uv[list(p.loop_indices)])
            smooth.append(bool(p.use_smooth))
        off += len(me.vertices)
    me = bpy.data.meshes.new(name)
    me.from_pydata(np.vstack(P_all).tolist(), [], F_all)
    me.update()
    layer = me.uv_layers.new(name='UVMap')
    layer.data.foreach_set('uv', np.vstack(UV_all).astype(np.float32).ravel())
    for p, s in zip(me.polygons, smooth):
        p.use_smooth = s
    if material is not None:
        me.materials.append(material)
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    if not keep:
        for o in parts:
            old = o.data
            bpy.data.objects.remove(o, do_unlink=True)
            if old.users == 0:
                bpy.data.meshes.remove(old)
    return obj


def tri_count(obj: bpy.types.Object) -> int:
    """網格三角形數（多邊形按 n − 2 計）"""
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def make_trim_material(albedo: Path, normal: Path, arm: Path, name: str = 'HeroTrimMat') -> bpy.types.Material:
    """
    預覽用的圖集材質：Principled BSDF；albedo（sRGB）、normal（Non-Color，OpenGL 綠向上）、
    arm（Non-Color：R = AO、G = roughness、B = metallic）。雙面。遊戲內由 build-models.mjs 按同一份圖組材質。
    """
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')

    def tex(path: Path, colorspace: str):
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(str(path))
        n.image.colorspace_settings.name = colorspace
        n.interpolation = 'Linear'
        return n

    ta, tn, tr = tex(albedo, 'sRGB'), tex(normal, 'Non-Color'), tex(arm, 'Non-Color')
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nm.inputs['Strength'].default_value = 0.85
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    mix_ao = nt.nodes.new('ShaderNodeMix')
    mix_ao.data_type = 'RGBA'
    mix_ao.blend_type = 'MULTIPLY'
    mix_ao.inputs['Factor'].default_value = 0.65
    nt.links.new(ta.outputs['Color'], mix_ao.inputs['A'])
    nt.links.new(sep.outputs['Red'], mix_ao.inputs['B'])
    nt.links.new(mix_ao.outputs['Result'], bsdf.inputs['Base Color'])
    nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(tr.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    if 'Specular IOR Level' in bsdf.inputs:
        bsdf.inputs['Specular IOR Level'].default_value = 0.25
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    m.use_backface_culling = False
    return m


# ───────────────────────── 程序化圖集：金雲紋筆刷 ─────────────────────────
# <<ATLAS-BEGIN>>（雜湊鍵取這個區段的原始碼）

def _resample(pts: np.ndarray, w: np.ndarray, step: float) -> tuple[np.ndarray, np.ndarray]:
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    s = np.concatenate([[0.0], np.cumsum(seg)])
    n = max(2, int(s[-1] / max(step, 0.3)) + 2)
    q = np.linspace(0.0, s[-1], n)
    return (np.stack([np.interp(q, s, pts[:, 0]), np.interp(q, s, pts[:, 1])], 1), np.interp(q, s, w))


def _stroke(d: ImageDraw.ImageDraw, pts: np.ndarray, w: np.ndarray) -> None:
    """沿點列畫變寬度圓刷（pts 單位像素，w = 直徑像素）：自然收尖的連續筆畫"""
    pts, w = _resample(pts, w, 0.35 * float(max(w.min(), 1.0)))
    for (x, y), r in zip(pts, 0.5 * w):
        d.ellipse([x - r, y - r, x + r, y + r], fill=255)


def _spiral(c, r0: float, r1: float, a0: float, turns: float, sgn: float, n: int = 90) -> np.ndarray:
    t = np.linspace(0.0, 1.0, n)
    r = r0 * (r1 / r0) ** t
    a = a0 + sgn * 2 * math.pi * turns * t
    return np.stack([c[0] + r * np.cos(a), c[1] + r * np.sin(a)], -1)


def _bez(p0, p1, p2, p3, n: int = 60) -> np.ndarray:
    t = np.linspace(0.0, 1.0, n)[:, None]
    p0, p1, p2, p3 = (np.asarray(p, float) for p in (p0, p1, p2, p3))
    return (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3


def _cloud_parts() -> list[tuple[np.ndarray, np.ndarray]]:
    """
    一朵飽滿國風如意祥雲（單位座標，y 向下）：
      主大渦（逆時針、厚實漸細）＋ 內側雙重疊雲耳 ＋ 柔長 S 形飄逸雲尾再收捲成尾渦 ＋ 伴生小雲芽。
    全部是連續流暢、粗細漸變的曲線，不是圓點或規則幾何。
    """
    head = _spiral((0.0, 0.0), 0.46, 0.055, math.pi / 2, 1.75, -1.0, 100)
    wh = np.linspace(0.16, 0.055, len(head))
    # 內襯細金邊（沿外半圈形成雙層雲頭立體感）
    rim = _spiral((0.02, -0.02), 0.58, 0.22, math.pi * 0.65, 0.82, -1.0, 70)
    wr = np.sin(np.linspace(0.05, 0.95, len(rim)) * math.pi) * 0.095 + 0.03
    # S 形雲尾拖出並收成反卷小渦
    tail = _bez((0.0, 0.44), (-0.36, 0.46), (-0.64, 0.08), (-1.18, 0.22), 70)
    wt = np.linspace(0.15, 0.055, len(tail))
    curl = _spiral((-1.18, 0.06), 0.16, 0.035, math.pi / 2, 1.35, 1.0, 70)
    wc = np.linspace(0.065, 0.038, len(curl))
    # 雲背二葉捲耳（橫向舒展）
    lobe1 = _spiral((-0.52, -0.18), 0.23, 0.04, 0.35, 1.35, -1.0, 70)
    lobe2 = _spiral((-0.18, -0.44), 0.19, 0.035, 1.25, 1.25, -1.0, 65)
    # 尾下附捲雲芽
    twig = _bez((-0.46, 0.34), (-0.72, 0.56), (-0.94, 0.52), (-1.04, 0.38), 45)
    return [(head, wh), (rim, wr), (tail, wt), (curl, wc),
            (lobe1, np.linspace(0.10, 0.045, 70)), (lobe2, np.linspace(0.09, 0.042, 65)),
            (twig, np.linspace(0.07, 0.035, 45))]


def _draw_cloud(d: ImageDraw.ImageDraw, cx: float, cy: float, S: float, flip: float = 1.0,
                rot: float = 0.0, k: float = 1.0) -> None:
    """在 (cx, cy) 畫一朵祥雲；S = 單位長度像素，flip = −1 鏡像，rot = 旋轉（弧度），k = 筆畫粗細倍率"""
    cs, sn = math.cos(rot), math.sin(rot)
    for pts, w in _cloud_parts():
        p = pts * np.array([flip, 1.0]) * S
        q = np.stack([cs * p[:, 0] - sn * p[:, 1], sn * p[:, 0] + cs * p[:, 1]], 1) + np.array([cx, cy])
        _stroke(d, q, np.maximum(w * S * k, 1.2))


def _draw_vine(d: ImageDraw.ImageDraw, x0: float, x1: float, yc: float, amp: float, wl: float, wpx: float,
               ph: float = 0.0) -> None:
    """起伏的細卷枝：兩端收尖的正弦曲線"""
    x = np.linspace(x0, x1, max(8, int(abs(x1 - x0) / 3)))
    y = yc + amp * np.sin(2 * math.pi * (x - x0) / wl + ph)
    t = np.linspace(0.0, 1.0, len(x))
    _stroke(d, np.stack([x, y], 1), wpx * np.sin(math.pi * t) ** 0.6 + 1.2)


def _draw_chain(d: ImageDraw.ImageDraw, x0: float, x1: float, yc: float, S: float, rot: float = 0.0,
                alt: float = 0.0, spacing: float = 1.75) -> None:
    """沿 x0→x1 連續排列祥雲（左右交替翻轉），中間以起伏細枝相連：連續捲雲紋樣"""
    step = spacing * S
    n = max(1, int(abs(x1 - x0) / step))
    xs = np.linspace(x0, x1, n + 1)
    _draw_vine(d, min(x0, x1), max(x0, x1), yc, 0.22 * S, 2.6 * S, 0.07 * S)
    for i, xx in enumerate(xs):
        sgn = 1.0 if i % 2 == 0 else -1.0
        _draw_cloud(d, float(xx), yc + alt * sgn, S, flip=sgn, rot=rot)


# ───────────────────────── 程序化圖集：各分區繪製 ─────────────────────────

class _SS:
    """超取樣繪圖代理：座標乘 ss 後畫到放大的遮罩上（只提供 ellipse）"""

    def __init__(self, d: ImageDraw.ImageDraw, ss: int) -> None:
        self.d, self.ss = d, ss

    def ellipse(self, box, fill) -> None:
        self.d.ellipse([v * self.ss for v in box], fill=fill)


def _mask(w: int, h: int, painter, ss: int = 2) -> np.ndarray:
    """painter(d) 在 (w, h) 像素座標下畫筆畫；回傳抗鋸齒遮罩 (h, w) 0..1"""
    img = Image.new('L', (w * ss, h * ss), 0)
    painter(_SS(ImageDraw.Draw(img), ss))
    return np.asarray(img.resize((w, h), Image.LANCZOS), np.float32) / 255.0


def _band(h: int, y0: float, y1: float) -> np.ndarray:
    """水平帶 [y0, y1)（像素座標）的逐列覆蓋率 (h, 1)"""
    y = np.arange(h, dtype=np.float32)[:, None]
    return np.clip(np.minimum(y + 1.0, y1) - np.maximum(y, y0), 0.0, 1.0)


def _rgb(c: tuple[int, int, int]) -> np.ndarray:
    return np.array(c, np.float32) / 255.0


def _gold_layer(m: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """金線遮罩 → (金色 albedo (h,w,3), 浮雕高度 (h,w))：斜光立體感，平坦處恰為 GOLD"""
    from scipy import ndimage
    hs = ndimage.gaussian_filter(m, 1.5)
    gy, gx = np.gradient(hs)
    light = np.clip(0.60 - 3.4 * (gx * 0.55 + gy * 0.83), 0.0, 1.0)[..., None]
    g, lo, hi = _rgb(GOLD), _rgb(GOLD_LO), _rgb(GOLD_HI)
    col = g + (hi - g) * np.maximum(light - 0.6, 0.0) / 0.4 + (lo - g) * np.maximum(0.6 - light, 0.0) / 0.6
    return col, hs * 3.2


def _noise(h: int, w: int, sigma: float, seed: int) -> np.ndarray:
    from scipy import ndimage
    rng = np.random.default_rng(seed)
    n = ndimage.gaussian_filter(rng.standard_normal((h, w)).astype(np.float32), sigma)
    return n / max(float(n.std()), 1e-6)


def _apply_gold(P: dict, mg: np.ndarray) -> None:
    """把金線遮罩 mg 疊到分區陣列 P（alb, hgt, rgh, met, ao）：金色、浮雕、粗糙 0.30、金屬 0.85、周圍微陰影"""
    from scipy import ndimage
    col, hh = _gold_layer(mg)
    halo = np.clip(ndimage.gaussian_filter(mg, 2.2) - mg, 0.0, 1.0)[..., None]
    P['alb'] = P['alb'] * (1 - 0.30 * halo)
    m3 = mg[..., None]
    P['alb'] = P['alb'] * (1 - m3) + col * m3
    P['hgt'] = P['hgt'] + hh
    P['rgh'] = P['rgh'] * (1 - mg) + 0.30 * mg
    P['met'] = P['met'] * (1 - mg) + 0.85 * mg


def _new_region(w: int, h: int, color: tuple[int, int, int], rough: float) -> dict:
    return {'alb': np.tile(_rgb(color), (h, w, 1)), 'hgt': np.zeros((h, w), np.float32),
            'rgh': np.full((h, w), rough, np.float32), 'met': np.zeros((h, w), np.float32),
            'ao': np.ones((h, w), np.float32)}


def _paint_sash() -> dict:
    """腰封（2048×208）：朱紅緞面＋3–4 道橫褶＋上下雙金邊＋前中對稱大祥雲＋兩側連續捲雲"""
    w, h = 2048, 208
    P = _new_region(w, h, RED, 0.55)
    u = np.arange(w, dtype=np.float32) / w
    ph = 0.55 * np.sin(2 * math.pi * u * 2.3 + 1.0) + 0.35 * np.sin(2 * math.pi * u * 5.1 + 0.4) \
        + 0.2 * np.sin(2 * math.pi * u * 9.3)
    fv = (np.arange(h, dtype=np.float32)[:, None] - 2.0) / 204.0
    wave = np.sin(2 * math.pi * (3.6 * fv + 0.25 * ph[None, :]))
    trough = 0.5 - 0.5 * wave
    weave = _noise(h, w, 0.8, 7)
    P['alb'] = (_rgb(RED) + (_rgb(RED_DARK) - _rgb(RED)) * (0.55 * trough)[..., None]) * (1 + 0.025 * weave)[..., None]
    P['hgt'] = 2.4 * wave + 0.25 * weave
    P['ao'] = 1.0 - 0.28 * trough
    cy = 104.0

    def painter(d) -> None:
        # 正中對稱大型如意祥雲（寬約 11 cm，中央頂拱連接左右大渦，兩側接舒展捲雲枝蔓）
        arch = _bez((1024 - 64, cy - 22), (1024 - 22, cy - 66), (1024 + 22, cy - 66), (1024 + 64, cy - 22), 70)
        _stroke(d, arch, np.sin(np.linspace(0.05, 0.95, 70) * math.pi) * 9.0 + 4.5)
        for sg in (-1.0, 1.0):
            _draw_cloud(d, 1024 + sg * 48, cy + 4, 72.0, flip=sg, rot=sg * 0.08, k=1.05)
            _draw_cloud(d, 1024 + sg * 155, cy - 8, 56.0, flip=-sg, rot=-sg * 0.12, k=0.95)
            _draw_chain(d, 1024 + sg * 245, 1024 + sg * 620, cy, 44.0, alt=12.0, spacing=2.35)
            _draw_chain(d, 1024 + sg * 660, 1024 + sg * 920, cy, 34.0, alt=9.0, spacing=2.45)

    mg = _mask(w, h, painter)
    ppm = SASH_PX_PER_M
    for y0, y1 in ((2.0, 2.0 + 0.0030 * ppm), (2.0 + 0.0052 * ppm, 2.0 + 0.0058 * ppm),
                   (206.0 - 0.0030 * ppm, 206.0), (206.0 - 0.0058 * ppm, 206.0 - 0.0052 * ppm)):
        mg = np.maximum(mg, np.broadcast_to(_band(h, y0, y1), (h, w)))
    _apply_gold(P, mg)
    return P


def _paint_ribbon(clouds: list[tuple[float, float, float]],
                  chain: tuple[float, float, float] | None = None) -> dict:
    """
    長帶（2048×128，尖端在 RIB_END_X，帶中線在第 64 行）：朱紅、沿外形的雙金邊（含斜尖尾邊）、
    近尖端一朵大祥雲 (d, S, rot)，其上一串小祥雲連續捲枝 chain = (d0, d1, S)；d = 離尖端距離（m）。
    """
    from scipy import ndimage
    w, h = 2048, 128
    P = _new_region(w, h, RED, 0.55)
    ppm = RIB_PX_PER_M
    X = np.arange(w, dtype=np.float32)[None, :]
    Y = np.arange(h, dtype=np.float32)[:, None]
    d = (RIB_END_X - X) / ppm
    t = np.abs(Y + 0.5 - 64.0) / ppm
    hw = 0.5 * RIB_W * np.clip(d / TIP_LEN, 0.0, 1.0)
    slope = np.where(d < TIP_LEN, 0.5 * RIB_W / TIP_LEN, 0.0)
    de = (hw - t) / np.sqrt(1.0 + slope ** 2)
    inside = (de > 0) & (d > 0)
    weave = _noise(h, w, 0.8, 11)
    fold = np.sin(2 * math.pi * (d * 5.0 + 0.3 * np.sin(Y / 20.0)))
    shade = np.clip(t / (0.5 * RIB_W), 0, 1) ** 2
    P['alb'] = (_rgb(RED) + (_rgb(RED_DARK) - _rgb(RED)) * (0.10 * shade + 0.20 * (0.5 - 0.5 * fold))[..., None]) \
        * (1 + 0.025 * weave)[..., None]
    P['hgt'] = 1.2 * fold + 0.2 * weave
    P['ao'] = 1.0 - 0.15 * (0.5 - 0.5 * fold)

    def painter(dr) -> None:
        # 下段（近尖尾約 15 cm）飽滿連貫縱向大祥雲，填滿兩側金邊之間
        if clouds:
            xs_c = [RIB_END_X - dd * ppm for dd, _S, _rot in clouds]
            _draw_vine(dr, min(xs_c) - 24.0, max(xs_c) + 18.0, 64.0, 16.0, 190.0, 6.5, ph=0.6)
        for i, (dd, S, rot) in enumerate(clouds):
            sgn = 1.0 if i % 2 == 0 else -1.0
            _draw_cloud(dr, RIB_END_X - dd * ppm, 64.0 + sgn * 4.0, S, flip=sgn, rot=rot, k=1.08)
        if chain is not None:
            _draw_chain(dr, RIB_END_X - chain[0] * ppm, RIB_END_X - chain[1] * ppm, 64.0, chain[2],
                        rot=0.0, alt=6.0, spacing=2.7)

    mg = _mask(w, h, painter)
    ed = de * ppm
    line = lambda a, b: np.clip(ed - a + 0.5, 0, 1) * np.clip(b - ed + 0.5, 0, 1)  # noqa: E731
    border = np.maximum(line(0.0, 0.0030 * ppm), line(0.0048 * ppm, 0.0058 * ppm)) * inside
    mg = np.maximum(mg * ndimage.binary_erosion(inside, iterations=int(0.0042 * ppm)), border)
    _apply_gold(P, mg.astype(np.float32))
    return P


def _paint_collar(W: float) -> dict:
    """領片（2048×128，自由邊在第 64 − W/2·ppm 行）：素白絲，兩側各一道 3 mm 金滾邊，自由邊內側另有細金線"""
    w, h = 2048, 128
    P = _new_region(w, h, WHITE, 0.62)
    ppm = COL_PX_PER_M
    weave = _noise(h, w, 0.7, 23)
    P['alb'] = np.tile(_rgb(WHITE), (h, w, 1)) * (1 + 0.012 * weave)[..., None]
    P['hgt'] = 0.35 * weave
    y0, y1 = 64.0 - 0.5 * W * ppm, 64.0 + 0.5 * W * ppm
    mg = np.zeros((h, w), np.float32)
    for a, b in ((y0, y0 + 0.0030 * ppm), (y0 + 0.0055 * ppm, y0 + 0.0063 * ppm), (y1 - 0.0030 * ppm, y1)):
        mg = np.maximum(mg, np.broadcast_to(_band(h, a, b), (h, w)))
    _apply_gold(P, mg)
    return P


def _paint_swatches() -> dict:
    """玉、金屬、紅繩、流蘇頭絲線、流蘇絲線等小色塊（各自一個分區）"""
    out: dict = {}
    # 白玉：淡青白，低頻雲絮＋環面淺浮雕四向如意紋，粗糙 0.25（光澤）
    w, h = 300, 304
    P = _new_region(w, h, JADE, 0.25)
    cl = _noise(h, w, 18.0, 31)
    yy_j, xx_j = np.mgrid[0:h, 0:w].astype(np.float32)
    rj = np.hypot(xx_j - 150.0, yy_j - 152.0) / 130.0
    aj = np.arctan2(yy_j - 152.0, xx_j - 150.0)
    ring_m = np.exp(-((rj - 0.67) / 0.14) ** 2)
    carve = ring_m * (0.5 + 0.5 * np.cos(4.0 * aj + 2.2 * np.sin(8.0 * aj)))
    P['alb'] = np.tile(_rgb(JADE), (h, w, 1)) * (1 + 0.03 * cl - 0.06 * carve)[..., None] \
        + np.array([-0.01, 0.004, -0.004], np.float32) * np.clip(cl, 0, 3)[..., None]
    P['hgt'] = 0.75 * carve
    out['jade'] = P
    # 金屬：古銅香檳金，微刻點紋（交錯小凹點），金屬度 0.85、粗糙 0.30
    P = _new_region(w, h, GOLD, 0.30)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cell = 9.0
    gx = (xx + (np.floor(yy / cell) % 2) * cell / 2) % cell - cell / 2
    gy = yy % cell - cell / 2
    dots = np.clip(1.0 - np.hypot(gx, gy) / 2.2, 0, 1)
    P['alb'] = np.tile(_rgb(GOLD), (h, w, 1)) * (1 - 0.18 * dots)[..., None]
    P['hgt'] = -1.2 * dots
    P['rgh'][:] = 0.30
    P['met'][:] = 0.85
    out['gold'] = P
    # 紅繩：細斜紋編織
    P = _new_region(w, h, ROPE, 0.50)
    tw = np.sin((xx + yy) * 0.9)
    P['alb'] = np.tile(_rgb(ROPE), (h, w, 1)) * (1 + 0.10 * tw)[..., None]
    P['hgt'] = 0.9 * tw
    out['rope'] = P
    # 流蘇頭：絲線纏結（橫向細紋）
    w2 = 124
    P = _new_region(w2, h, SILK, 0.45)
    yy2 = np.mgrid[0:h, 0:w2][0].astype(np.float32)
    wr = np.sin(yy2 * 1.3)
    P['alb'] = np.tile(_rgb(SILK), (h, w2, 1)) * (1 + 0.05 * wr)[..., None]
    P['hgt'] = 0.8 * wr
    out['silk'] = P
    # 流蘇絲線：每條一個窄帶，沿長度的細縱紋與色澤略有差異
    w3 = 1024
    P = _new_region(w3, h, SILK, 0.45)
    xs = np.arange(w3, dtype=np.float32)[None, :]
    ys = np.arange(h, dtype=np.float32)[:, None]
    k = np.floor(xs / (w3 / TASSEL_N))
    per = 0.04 * np.sin(k * 2.1 + 0.5)
    fr = (xs / (w3 / TASSEL_N)) % 1.0
    sheen = 0.06 * np.sin(math.pi * fr)
    fine = 0.03 * _noise(h, w3, 0.9, 41)
    grad = 0.06 * (1.0 - ys / h)
    P['alb'] = np.tile(_rgb(SILK), (h, w3, 1)) * (1 + per + sheen + fine - grad)[..., None]
    P['hgt'] = 0.5 * np.sin(fr * math.pi * 2 * 3)
    P['ao'] = 1.0 - 0.10 * (1.0 - ys / h) * np.ones((1, w3), np.float32)
    out['tassel'] = P
    return out


def _atlas_arrays() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """畫好整張圖集 → (albedo sRGB 0..1 (H,W,3), normal (H,W,3)，arm (H,W,3)：R=AO、G=roughness、B=metallic)"""
    from scipy import ndimage
    H, W = ATLAS_H, ATLAS_W
    alb = np.zeros((H, W, 3), np.float32)
    hgt = np.zeros((H, W), np.float32)
    rgh = np.zeros((H, W), np.float32)
    met = np.zeros((H, W), np.float32)
    ao = np.ones((H, W), np.float32)
    regions = {
        'sash': _paint_sash(),
        'rib_main': _paint_ribbon([(0.088, 60.0, 0.14), (0.145, 58.0, -0.16), (0.205, 50.0, 0.12)], None),
        'rib_sub': _paint_ribbon([(0.085, 58.0, -0.14), (0.140, 56.0, 0.16), (0.195, 48.0, -0.10)], None),
        'collar1': _paint_collar(COL_W1),
        'collar2': _paint_collar(COL_W2),
    }
    regions.update(_paint_swatches())
    for name, P in regions.items():
        x0, y0, x1, y1 = REG[name]
        if P['alb'].shape[:2] != (y1 - y0, x1 - x0):
            raise RuntimeError(f'圖集分區 {name} 尺寸不符：{P["alb"].shape} vs {(y1 - y0, x1 - x0)}')
        alb[y0:y1, x0:x1] = P['alb']
        hgt[y0:y1, x0:x1] = P['hgt']
        rgh[y0:y1, x0:x1] = P['rgh']
        met[y0:y1, x0:x1] = P['met']
        ao[y0:y1, x0:x1] = P['ao']
    gy, gx = np.gradient(ndimage.gaussian_filter(hgt, 0.6))
    n = np.stack([-gx, gy, np.ones_like(gx)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    arm = np.stack([ao, rgh, met], -1)
    return alb, n * 0.5 + 0.5, arm

# <<ATLAS-END>>


def atlas_key() -> str:
    """圖集雜湊鍵：版本、分區、尺寸、顏色與全部繪製函數的原始碼——任何一項改動鍵就變，快取自動失效"""
    import inspect
    fns = (_resample, _stroke, _spiral, _bez, _cloud_parts, _draw_cloud, _draw_vine, _draw_chain, _SS, _mask,
           _band, _gold_layer, _noise, _apply_gold, _new_region, _paint_sash, _paint_ribbon, _paint_collar,
           _paint_swatches, _atlas_arrays)
    src = ''.join(inspect.getsource(f) for f in fns)
    meta = json.dumps({'v': ATLAS_VERSION, 'size': [ATLAS_W, ATLAS_H], 'reg': REG,
                       'ppm': [SASH_PX_PER_M, RIB_PX_PER_M, RIB_END_X, COL_PX_PER_M],
                       'w': [COL_W1, COL_W2, RIB_W, TIP_LEN, TASSEL_N],
                       'col': [RED, RED_DARK, GOLD, GOLD_HI, GOLD_LO, WHITE, JADE, SILK, ROPE]}, sort_keys=True)
    return hashlib.sha1((meta + src).encode('utf-8')).hexdigest()[:12]


def build_atlas(cache_dir: Path | None = None, force: bool = False) -> dict:
    """
    程序化圖集 2048×1024（純 numpy／PIL）：albedo（sRGB）、normal（OpenGL，綠向上）、arm（R=AO、G=roughness、B=metallic）。
    分區：腰封與長帶（朱紅底、金雲紋）、交領（白底金邊）、玉與金屬、流蘇（見 REG）。
    金色 metallic 0.85、roughness 0.30；玉 roughness 0.25。
    快取：檔名含雜湊鍵（見 atlas_key），鍵相同就直接讀 PNG；舊鍵檔案會被清掉。
    回傳 dict：key、cached、size、paths（三張 PNG）、albedo／normal／arm（uint8 陣列）。
    """
    cache_dir = Path(cache_dir) if cache_dir else CACHE_DIR
    cache_dir.mkdir(parents=True, exist_ok=True)
    key = atlas_key()
    paths = {k: cache_dir / f'accents_atlas_{key}_{k}.png' for k in ('albedo', 'normal', 'arm')}
    cached = (not force) and all(p.exists() for p in paths.values())
    if cached:
        arrs = {k: np.asarray(Image.open(p).convert('RGB')) for k, p in paths.items()}
    else:
        for old in cache_dir.glob('accents_atlas_*.png'):
            old.unlink()
        a, n, r = _atlas_arrays()
        arrs = {}
        for k, v in (('albedo', a), ('normal', n), ('arm', r)):
            arrs[k] = (np.clip(v, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
            Image.fromarray(arrs[k]).save(paths[k])
    h, w = arrs['albedo'].shape[:2]
    return {'key': key, 'cached': cached, 'size': (w, h), 'paths': paths, **arrs}
