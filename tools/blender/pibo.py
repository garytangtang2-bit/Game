"""
披帛（長披巾）獨立程序化生成模組（R4c-1，未接入角色）。

功能：
  1. 依骨架手臂實際位置（upperarm_l/r、lowerarm_l/r，支援靜止姿勢與擺臂姿勢）
     動態計算一條連續披帛的三維中心路徑：
     右尾＋垂落 → 右繞臂 → 背後 U 字 → 左繞臂 → 左垂落＋尾。
  2. 生成帶截面弧度、收束斜褶、S 形扭轉與尾端波浪的單片連續網格（≤ 3,000 tris），
     UV 定義為 u 沿布帶長度、v 沿布帶闊度。
  3. 對內層衣物（under：中衣、內裙、外紗）與背後長髮（hair）進行平滑防穿插推出。
  4. 純 numpy／PIL 程序化生成淡灰青綠半透明雪紡貼圖（albedo 含 alpha、normal），含雜湊快取。
  5. 回傳物件（名為 Pibo）與完整 metadata（五段中線／寬度／扭轉角、R4c-2 彈簧鏈建議點）。

座標慣例：Z 向上、單位公尺、臉向 −y、角色左 = +x、背 = +y。
"""
from __future__ import annotations

import hashlib
import inspect
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Sequence

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image

import kit

CACHE_DIR = kit.OUT / 'hero' / 'cache'

# ───────────────────────── 顏色與材質常數 ─────────────────────────

# 主色：低飽和淡灰青綠（薄荷豆青）sRGB (158, 182, 172) #9EB6AC
BASE_SRGB = np.array([154.0, 180.0, 169.0], dtype=np.float32) / 255.0
# 卷邊略深同色（約 #78948A，絕無金邊、刺繡或印紋）
HEM_SRGB = np.array([120.0, 148.0, 138.0], dtype=np.float32) / 255.0
# 單層半透明範圍 0.45–0.60
ALPHA_BASE = 0.54
ALPHA_HEM = 0.595
ROUGHNESS_BASE = 0.55

TEX_W = 1024  # u 方向（沿布帶長度）
TEX_H = 512   # v 方向（沿布帶闊度）

# 網格解析度：N_COLS=9（8 段橫向四邊形）× 172 縱向段 = 2,752 tris ≤ 3,000
N_COLS = 9
MAX_TRIS = 3000

# 避讓安全距離（公尺）
UNDER_CLEARANCE = 0.010   # 目標 ≥ 8 mm，留 2 mm 餘量
HAIR_CLEARANCE = 0.018    # 目標 ≥ 15 mm，留 3 mm 餘量


@dataclass(frozen=True)
class PiboSpec:
    """披帛外形與取樣參數（所有手臂相關錨點仍由骨頭即時推算）"""
    n_hang: int = 50       # 單側垂落＋尾段點數
    n_wrap: int = 24       # 單側繞臂段點數
    n_back: int = 34       # 背後 U 字段點數
    n_cols: int = N_COLS   # 橫向頂點數（奇數，中央對稱）
    u_bottom_z: float = 0.955    # 背後 U 底布帶下緣目標 z
    u_band_h: float = 0.074      # 背後 U 底中段展開高度（含雙褶實測約 8 cm）
    wrap_width: float = 0.074    # 繞臂段收窄寬度（目標 6–9 cm）
    hang_width: float = 0.102    # 垂落中段展開寬度（目標 8–12 cm）
    tail_width: float = 0.042    # 尾端收窄寬度（目標 4–6 cm）
    tip_z_r: float = 0.214       # 角色右尾最低 z（目標 0.19–0.23）
    tip_z_l: float = 0.216       # 角色左尾最低 z（目標 0.19–0.23）
    tip_x_r: float = -0.308      # 角色右尾外飄 x（目標 |Δx| 0.30–0.32）
    tip_x_l: float = 0.268       # 角色左尾外飄 x（目標 |Δx| 0.24–0.29）
    under_gap: float = UNDER_CLEARANCE
    hair_gap: float = HAIR_CLEARANCE


# ───────────────────────── 內部工具（骨架佔位，逐段補完） ─────────────────────────

def _eval_bone_endpoints(arm: bpy.types.Object, name: str) -> tuple[np.ndarray, np.ndarray]:
    """讀取骨架在目前姿勢（含靜止或擺臂）下某根骨頭的世界空間 (head, tail)。"""
    mw = arm.matrix_world
    if arm.pose and name in arm.pose.bones:
        pb = arm.pose.bones[name]
        return np.array(mw @ pb.head, dtype=np.float64), np.array(mw @ pb.tail, dtype=np.float64)
    b = arm.data.bones[name]
    return np.array(mw @ b.head_local, dtype=np.float64), np.array(mw @ b.tail_local, dtype=np.float64)


def _build_bvh(objs: Sequence[bpy.types.Object]) -> BVHTree | None:
    """將多個物件（套用目前姿勢後的求值網格）合併成單一世界空間 BVHTree。"""
    dg = bpy.context.evaluated_depsgraph_get()
    verts: list[tuple[float, float, float]] = []
    tris: list[tuple[int, int, int]] = []
    for o in objs:
        if o is None or o.type != 'MESH':
            continue
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        off = len(verts)
        mw = o.matrix_world
        verts.extend(tuple(mw @ v.co) for v in me.vertices)
        tris.extend((lt.vertices[0] + off, lt.vertices[1] + off, lt.vertices[2] + off)
                    for lt in me.loop_triangles)
        ev.to_mesh_clear()
    if not tris:
        return None
    return BVHTree.FromPolygons(verts, tris)


def _catmull_chain(ctrl: np.ndarray, n_out: int) -> np.ndarray:
    """以向心 Catmull-Rom 樣條將控制點平滑取樣為等弧長分佈的 n_out 個三維點。"""
    pts = np.asarray(ctrl, dtype=np.float64)
    if len(pts) < 2:
        return np.repeat(pts[:1], n_out, axis=0)
    # 端點外推虛擬控制點，保持首尾切線自然
    p_ext = np.vstack([2 * pts[0] - pts[1], pts, 2 * pts[-1] - pts[-2]])
    dense: list[np.ndarray] = []
    sub = 16
    for i in range(1, len(p_ext) - 2):
        p0, p1, p2, p3 = p_ext[i - 1], p_ext[i], p_ext[i + 1], p_ext[i + 2]
        t = np.linspace(0.0, 1.0, sub, endpoint=(i == len(p_ext) - 3))[:, None]
        t2, t3 = t * t, t * t * t
        seg = 0.5 * (
            (2.0 * p1)
            + (-p0 + p2) * t
            + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
            + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
        )
        dense.append(seg)
    curve = np.vstack(dense)
    ds = np.linalg.norm(np.diff(curve, axis=0), axis=1)
    s = np.r_[0.0, np.cumsum(ds)]
    s_uni = np.linspace(0.0, s[-1], n_out)
    return np.column_stack([np.interp(s_uni, s, curve[:, k]) for k in range(3)])


def _probe_radius(tree: BVHTree | None, origin: np.ndarray, direction: np.ndarray,
                  max_r: float = 0.20, default_r: float = 0.055) -> float:
    """由外向內射線量度 origin 沿 direction 方向到 under 表面的最外距離。"""
    if tree is None:
        return default_r
    d = direction / (np.linalg.norm(direction) + 1e-9)
    start = Vector(origin + d * max_r)
    hit = tree.ray_cast(start, Vector(-d), max_r)[0]
    if hit is None:
        return default_r
    r = float((np.array(hit, dtype=np.float64) - origin).dot(d))
    return float(np.clip(r, 0.032, max_r - 0.01))


def _probe_back_y(tree: BVHTree | None, x: float, z: float, default_y: float) -> float:
    """量度指定 (x, z) 處物件表面最靠後（最大 +y）的座標。"""
    if tree is None:
        return default_y
    ys = []
    for dx in (-0.018, 0.0, 0.018):
        for dz in (-0.018, 0.0, 0.018):
            hit = tree.ray_cast(Vector((x + dx, 0.65, z + dz)), Vector((0.0, -1.0, 0.0)), 0.90)[0]
            if hit is not None:
                ys.append(float(hit.y))
    return max(ys) if ys else default_y


def _arm_anchors(arm: bpy.types.Object, under_tree: BVHTree | None,
                 sp: PiboSpec) -> dict[str, dict[str, Any]]:
    """
    由 upperarm_l/r、lowerarm_l/r 實際世界座標計算左右兩側繞臂關鍵點，不寫死世界座標。
    錨點取於上臂中下段（t ≈ 0.42–0.52），在 37° 姿勢下自然落於 z ≈ 1.15–1.24、|Δx| ≈ 0.20–0.24，
    背後 U 字兩端橫跨約 46–50 cm。
    """
    out: dict[str, dict[str, Any]] = {}
    gap = sp.under_gap + 0.004
    for side, sgn in (('r', -1.0), ('l', 1.0)):
        sh, el = _eval_bone_endpoints(arm, f'upperarm_{side}')
        _, wr = _eval_bone_endpoints(arm, f'lowerarm_{side}')
        u_vec = el - sh
        u_len = float(np.linalg.norm(u_vec))
        u_axis = u_vec / max(u_len, 1e-6)
        fwd = np.array([0.0, -1.0, 0.0])
        fwd = fwd - fwd.dot(u_axis) * u_axis
        fwd /= max(float(np.linalg.norm(fwd)), 1e-6)
        out_up = np.cross(fwd, u_axis) * sgn
        out_up /= max(float(np.linalg.norm(out_up)), 1e-6)
        back = -fwd

        # 沿上臂中下段量度廣袖包絡半徑（z 落於 1.15–1.25、|x| 落於 0.20–0.24）
        p_back_b = sh + 0.42 * u_vec
        p_top_b = sh + 0.46 * u_vec
        p_front_b = sh + 0.51 * u_vec

        d_bo = 0.12 * out_up + 0.993 * back
        d_bo /= np.linalg.norm(d_bo)
        d_top = 0.82 * out_up + 0.57 * np.array([0.0, 0.0, 1.0])
        d_top /= np.linalg.norm(d_top)
        d_fo = 0.10 * out_up + 0.995 * fwd
        d_fo /= np.linalg.norm(d_fo)

        r_back = min(_probe_radius(under_tree, p_back_b, d_bo, max_r=0.14, default_r=0.056), 0.070)
        r_top = min(_probe_radius(under_tree, p_top_b, d_top, max_r=0.13, default_r=0.036), 0.040)
        r_front = min(_probe_radius(under_tree, p_front_b, d_fo, max_r=0.15, default_r=0.062), 0.075)

        p_arm_back = p_back_b + d_bo * (r_back + gap)
        p_arm_top = p_top_b + d_top * (r_top + gap)
        # 上臂前側由外上向內下斜繞，貼合設定圖正面斜繞輪廓（z ≈ 1.15–1.18、|x| ≈ 0.188）
        p_arm_front = p_front_b + d_fo * (r_front + gap) + np.array([-sgn * 0.040, -0.008, -0.025])
        # 繞臂後出口（位於上臂後方偏內側、廣袖後方，z ≈ 1.150，平順銜接垂落段）
        hx_top = float(sh[0] + sgn * 0.045)
        hz_top = float(el[2]) + 0.050
        hy_top = max(float(el[1]) + 0.102, _probe_back_y(under_tree, hx_top, hz_top, 0.080) + gap + 0.004)
        p_hang_top = np.array([hx_top, min(hy_top, 0.118), hz_top])

        out[side] = {
            'sgn': sgn, 'sh': sh, 'el': el, 'wr': wr, 'u_axis': u_axis,
            'fwd': fwd, 'out_up': out_up, 'u_len': u_len,
            'p_arm_back': p_arm_back, 'p_arm_top': p_arm_top,
            'p_arm_front': p_arm_front, 'p_hang_top': p_hang_top,
        }
    return out


def _sample_centerline(arm: bpy.types.Object, under_tree: BVHTree | None,
                       hair_tree: BVHTree | None, sp: PiboSpec) -> dict[str, Any]:
    """
    計算整條連續披帛的五段中線、寬度與扭轉角：
    右尾＋垂落 → 右繞臂 → 背後 U 字 → 左繞臂 → 左垂落＋尾。
    """
    anc = _arm_anchors(arm, under_tree, sp)
    ar, al = anc['r'], anc['l']

    # 背後 U 底（背中線 x=0）：順貼頭髮外側 >= 1.5 cm，不浮空過遠
    u_mid_z = sp.u_bottom_z + 0.5 * sp.u_band_h
    y_hair_mid = _probe_back_y(hair_tree, 0.0, u_mid_z, 0.140)
    y_under_mid = _probe_back_y(under_tree, 0.0, u_mid_z, 0.110)
    u_mid_y = max(y_hair_mid + sp.hair_gap + 0.004, y_under_mid + sp.under_gap + 0.012, 0.158)
    u_mid_y = min(u_mid_y, 0.178)

    def _u_side_pt(a: dict[str, Any], fx: float, fz: float) -> np.ndarray:
        x = float(a['p_arm_back'][0]) * fx
        z = u_mid_z + (float(a['p_arm_back'][2]) - u_mid_z) * fz
        yh = _probe_back_y(hair_tree, x, z, 0.105)
        yu = _probe_back_y(under_tree, x, z, 0.095)
        # 隨 fx 較快向肩臂後緣收攏，令側面視角下 U 字段順貼後髮與上臂、無浮空三角形空隙
        blend = fx ** 1.35
        y_base = u_mid_y * (1.0 - blend) + float(a['p_arm_back'][1]) * blend
        y = max(yh + sp.hair_gap + 0.002, yu + sp.under_gap + 0.006, y_base)
        return np.array([x, min(y, 0.178), z])

    # 順滑懸鏈線 U 字弧（中段上彎略收緊，貼合設定圖背面弧度）
    back_ctrl = np.array([
        ar['p_arm_back'],
        _u_side_pt(ar, 0.72, 0.58),
        _u_side_pt(ar, 0.38, 0.19),
        np.array([0.0, u_mid_y, u_mid_z]),
        _u_side_pt(al, 0.38, 0.19),
        _u_side_pt(al, 0.72, 0.58),
        al['p_arm_back'],
    ])

    def _hang_ctrl(side: str) -> np.ndarray:
        a = anc[side]
        sgn = a['sgn']
        tip_z = sp.tip_z_r if side == 'r' else sp.tip_z_l
        tip_x = sp.tip_x_r if side == 'r' else sp.tip_x_l
        p0 = a['p_hang_top']
        # 由上臂後內側平順垂落（z 0.6–1.0 時 |x| ≈ 0.19–0.21，y 順後飄至 +0.182 避開裙擺並在側面清晰可見）
        zs = [float(p0[2]), 1.00, 0.84, 0.67, 0.51, 0.36, tip_z + 0.014]
        out_bias = 0.022 if side == 'r' else -0.006
        xs = [
            float(p0[0]),
            sgn * 0.196,
            sgn * 0.198,
            sgn * 0.214,
            sgn * (0.252 + out_bias * 0.55),
            sgn * (0.286 + out_bias * 0.85),
            tip_x,
        ]
        ys = [
            float(p0[1]),
            0.118,
            0.136,
            0.154,
            0.170,
            0.180,
            0.184,
        ]
        return np.column_stack([xs, ys, zs])

    r_hang = _catmull_chain(_hang_ctrl('r')[::-1], sp.n_hang)
    r_wrap_ctrl = np.array([r_hang[-1], ar['p_arm_front'], ar['p_arm_top'], ar['p_arm_back']])
    r_wrap = _catmull_chain(r_wrap_ctrl, sp.n_wrap)
    back_u = _catmull_chain(back_ctrl, sp.n_back)
    l_wrap_ctrl = np.array([al['p_arm_back'], al['p_arm_top'], al['p_arm_front'], _hang_ctrl('l')[0]])
    l_wrap = _catmull_chain(l_wrap_ctrl, sp.n_wrap)
    l_hang = _catmull_chain(_hang_ctrl('l'), sp.n_hang)

    segs_pts = [
        ('right_hang', r_hang),
        ('right_wrap', r_wrap[1:]),
        ('back_u', back_u[1:]),
        ('left_wrap', l_wrap[1:]),
        ('left_hang', l_hang[1:]),
    ]
    rows_map: dict[str, tuple[int, int]] = {}
    parts = []
    cur = 0
    for name, arr in segs_pts:
        rows_map[name] = (cur, cur + len(arr))
        parts.append(arr)
        cur += len(arr)
    center = np.vstack(parts)
    n_tot = len(center)

    ds = np.linalg.norm(np.diff(center, axis=0), axis=1)
    s = np.r_[0.0, np.cumsum(ds)]
    u = s / max(s[-1], 1e-6)

    widths = np.zeros(n_tot, dtype=np.float64)
    twists = np.zeros(n_tot, dtype=np.float64)
    for name, (i0, i1) in rows_map.items():
        t = np.linspace(0.0, 1.0, i1 - i0)
        if name == 'right_hang':
            # 尾端柔收 4.5–5.5 cm，中段展開 9.5–10.5 cm
            w = sp.tail_width + (sp.hang_width - sp.tail_width) * kit.smoothstep(0.05, 0.34, t)
            w = w - (sp.hang_width - sp.wrap_width) * 0.58 * kit.smoothstep(0.80, 1.0, t)
            # 優雅 S 形扭轉集中於中下段（上段 z 0.7–1.0 保持正面可見寬面，下段流暢轉出窄腰與飄尾）
            lower_env = 1.0 - kit.smoothstep(0.55, 0.90, t)
            tw = 1.85 * np.sin(2.0 * math.pi * t + 0.45) * lower_env
        elif name == 'left_hang':
            tr = 1.0 - t
            w = sp.tail_width + (sp.hang_width - sp.tail_width) * kit.smoothstep(0.05, 0.34, tr)
            w = w - (sp.hang_width - sp.wrap_width) * 0.58 * kit.smoothstep(0.80, 1.0, tr)
            lower_env = 1.0 - kit.smoothstep(0.55, 0.90, tr)
            tw = -1.85 * np.sin(2.0 * math.pi * tr + 0.85) * lower_env
        elif name in ('right_wrap', 'left_wrap'):
            w = np.full_like(t, sp.wrap_width) - 0.006 * np.sin(math.pi * t)
            sgn = -1.0 if name == 'right_wrap' else 1.0
            tw = sgn * 0.20 * np.sin(math.pi * t)
        else:
            w = sp.wrap_width + (sp.u_band_h * 1.12 - sp.wrap_width) * np.sin(math.pi * t) ** 0.85
            tw = 0.06 * np.sin(2.0 * math.pi * t)
        widths[i0:i1] = w
        twists[i0:i1] = tw

    return {
        'center': center, 'u': u, 'widths': widths, 'twists': twists,
        'rows': rows_map, 'arm_anchors': anc,
    }


def _closest_on_seg(p: np.ndarray, a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ab = b - a
    t = float(np.clip(np.dot(p - a, ab) / max(float(np.dot(ab, ab)), 1e-9), 0.0, 1.0))
    return a + t * ab


def _smooth_vectors(V: np.ndarray, passes: int = 5) -> np.ndarray:
    out = V.copy()
    for _ in range(passes):
        nxt = out.copy()
        nxt[1:-1] = 0.25 * out[:-2] + 0.50 * out[1:-1] + 0.25 * out[2:]
        out = nxt
    nrm = np.linalg.norm(out, axis=1, keepdims=True)
    return out / np.maximum(nrm, 1e-8)


def _build_ribbon_surface(path: dict[str, Any], sp: PiboSpec) -> tuple[np.ndarray, list[list[int]], np.ndarray]:
    """
    依中線、寬度與扭轉角建立連續單片網格（含柔和斜尖尾端、背後雙褶垂感、繞臂收束斜褶、尾端波浪捲邊）。
    回傳 (verts (N, 3), faces, uvs (N, 2))；UV 的 u 沿布帶長度、v 沿闊度。
    """
    C = path['center']
    u_arr = path['u']
    W = path['widths']
    TW = path['twists']
    rows = path['rows']
    anc = path['arm_anchors']
    n_rows = len(C)
    n_cols = sp.n_cols

    # 切線 T
    T = np.gradient(C, axis=0)
    T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-8)

    # 每列基準外法線 N_ref：繞臂段垂直於上臂骨向外，背後 U 朝 +y，垂落段朝後微向外
    N_ref = np.zeros_like(C)
    for name, (i0, i1) in rows.items():
        if name == 'right_hang':
            N_ref[i0:i1] = np.array([-0.32, 0.94, 0.0])
        elif name == 'left_hang':
            N_ref[i0:i1] = np.array([0.32, 0.94, 0.0])
        elif name == 'back_u':
            N_ref[i0:i1] = np.array([0.0, 0.995, -0.09])
        else:
            side = 'r' if name == 'right_wrap' else 'l'
            sh, el = anc[side]['sh'], anc[side]['el']
            for i in range(i0, i1):
                q = _closest_on_seg(C[i], sh, el)
                d = C[i] - q
                N_ref[i] = d / max(float(np.linalg.norm(d)), 1e-6)
    N_ref = _smooth_vectors(N_ref, passes=6)

    # 正交化並套用扭轉角，保持連貫不翻轉
    B = np.zeros_like(C)
    N = np.zeros_like(C)
    for i in range(n_rows):
        t_v = T[i]
        nr = N_ref[i] - np.dot(N_ref[i], t_v) * t_v
        if np.linalg.norm(nr) < 1e-5:
            nr = N[i - 1] - np.dot(N[i - 1], t_v) * t_v if i > 0 else np.array([0.0, 1.0, 0.0])
        nr /= max(float(np.linalg.norm(nr)), 1e-8)
        b0 = np.cross(t_v, nr)
        b0 /= max(float(np.linalg.norm(b0)), 1e-8)
        if i > 0 and np.dot(b0, B[i - 1]) < 0.0:
            # 僅於非扭轉反相時修齊符號
            pass
        ct, st = math.cos(float(TW[i])), math.sin(float(TW[i]))
        B[i] = ct * b0 + st * nr
        N[i] = -st * b0 + ct * nr

    # 橫向取樣 v ∈ [0, 1]，對稱座標 vs ∈ [-1, +1]
    v_lin = np.linspace(0.0, 1.0, n_cols)
    vs = 2.0 * v_lin - 1.0
    P = np.zeros((n_rows, n_cols, 3), dtype=np.float64)
    UV = np.zeros((n_rows, n_cols, 2), dtype=np.float64)

    r_h0, r_h1 = rows['right_hang']
    r_w0, r_w1 = rows['right_wrap']
    b_0, b_1 = rows['back_u']
    l_w0, l_w1 = rows['left_wrap']
    l_h0, l_h1 = rows['left_hang']

    for i in range(n_rows):
        hw = 0.5 * W[i]
        c_i, b_i, n_i, t_i = C[i], B[i], N[i], T[i]
        # 區段專屬立體褶皺與尾端波浪
        n_off = np.zeros(n_cols, dtype=np.float64)
        t_off = np.zeros(n_cols, dtype=np.float64)
        if b_0 <= i < b_1:
            tb = (i - b_0) / max(b_1 - b_0 - 1, 1)
            env = math.sin(math.pi * tb)
            # 背後 U 段：柔和外拱＋兩道縱向薄紗軟摺（營造兩層疊影）
            n_off = (0.008 * (1.0 - vs * vs) + 0.0045 * np.cos(2.0 * math.pi * vs)) * env
        elif (r_w0 <= i < r_w1) or (l_w0 <= i < l_w1):
            tw_s = (i - (r_w0 if i < b_0 else l_w0)) / max(sp.n_wrap - 1, 1)
            env = math.sin(math.pi * tw_s)
            # 繞臂收束斜褶（3 道細斜褶）
            n_off = (0.0035 * (1.0 - vs * vs) + 0.0028 * np.sin(3.0 * math.pi * vs + 3.2 * tw_s)) * env
        else:
            # 垂落與尾端：中下段 2–3 個波浪捲邊 + 尾尖柔和斜裁
            if i < r_h1:
                # right_hang: i=0 是尾尖
                s_tip = (i - r_h0) / max(r_h1 - r_h0 - 1, 1)  # 0=尾尖, 1=肘部
                phase = 0.2
                t_sign = -1.0
            else:
                s_tip = (l_h1 - 1 - i) / max(l_h1 - l_h0 - 1, 1)  # 0=尾尖, 1=肘部
                phase = 1.4
                t_sign = 1.0
            ruffle = float(kit.smoothstep(0.75, 0.04, s_tip))
            # 兩側邊緣異相波浪（2–3 個飄逸捲邊）
            edge_w = np.abs(vs) ** 1.35
            w_l = np.sin(6.0 * math.pi * s_tip + phase)
            w_r = np.sin(6.0 * math.pi * s_tip + phase + 1.45)
            n_off = (0.015 * edge_w * np.where(vs < 0, w_l, w_r) + 0.005 * (1.0 - vs * vs)) * ruffle
            # 尾端柔和斜尖（靠末端約 18% 平滑斜切，避免方塊平頭，同時保持尾寬 4–6 cm）
            tip_k = float(kit.smoothstep(0.18, 0.0, s_tip))
            t_off = t_sign * (0.019 * vs + 0.014 * (1.0 - vs * vs)) * tip_k
            # 最尾端寬度再柔收（讓尾尖自然尖滑）
            hw *= 1.0 - 0.56 * (float(kit.smoothstep(0.10, 0.0, s_tip)) ** 1.5)

        for j in range(n_cols):
            P[i, j] = c_i + b_i * (vs[j] * hw) + n_i * n_off[j] + t_i * t_off[j]
            UV[i, j] = (float(u_arr[i]), float(v_lin[j]))

    faces: list[list[int]] = []
    for i in range(n_rows - 1):
        for j in range(n_cols - 1):
            a = i * n_cols + j
            b = a + 1
            faces.append([a, b, b + n_cols, a + n_cols])

    return P.reshape(-1, 3), faces, UV.reshape(-1, 2)


def _avoid_collisions(P: np.ndarray, path: dict[str, Any], under_tree: BVHTree | None,
                      hair_tree: BVHTree | None, sp: PiboSpec) -> np.ndarray:
    """
    將披帛網格平滑推出 under（全條 ≥ under_gap）與 hair（背後 U 段 ≥ hair_gap）外面，
    再以拉普拉斯柔和撫平局部推擠痕跡，確保最終淨空仍達標。
    """
    n_rows = len(path['center'])
    n_cols = sp.n_cols
    grid = P.reshape(n_rows, n_cols, 3).copy()
    anc = path['arm_anchors']
    rows = path['rows']
    b0, b1 = rows['back_u']
    rw0, rw1 = rows['right_wrap']
    lw0, lw1 = rows['left_wrap']

    def push_grid(it_n: int) -> None:
        for _ in range(it_n):
            for i in range(n_rows):
                in_back = b0 <= i < b1
                in_rw = rw0 <= i < rw1
                in_lw = lw0 <= i < lw1
                for j in range(n_cols):
                    pt = grid[i, j]
                    v_pt = Vector(pt)
                    # 1) 推出 under（身體、中衣、內裙、外紗）
                    if under_tree is not None:
                        loc, _nrm, _idx, d = under_tree.find_nearest(v_pt, 0.06)
                        if loc is not None and d < sp.under_gap:
                            delta = pt - np.array(loc, dtype=np.float64)
                            # 判斷點在內側或外側，一律朝外推
                            if in_rw or in_lw:
                                side = 'r' if in_rw else 'l'
                                q = _closest_on_seg(pt, anc[side]['sh'], anc[side]['el'])
                                out_d = pt - q
                            elif in_back:
                                out_d = np.array([pt[0] * 0.15, max(pt[1], 0.05), 0.0])
                            else:
                                # 垂落段：朝外斜後方推離裙擺與廣袖
                                sgn = -1.0 if pt[0] < 0 else 1.0
                                out_d = np.array([sgn * 0.55, 0.83, 0.0])
                            out_d /= max(float(np.linalg.norm(out_d)), 1e-6)
                            if float(np.dot(delta, out_d)) < 0.0:
                                # 點已穿入表面：沿 out_d 推至表面外 under_gap
                                grid[i, j] = np.array(loc, dtype=np.float64) + out_d * (sp.under_gap + 0.003)
                            else:
                                # 點已在表面外但間距不足：主要沿最近點法向推開，確保收斂到 ≥ under_gap
                                d_len = float(np.linalg.norm(delta))
                                push_d = (delta / d_len) if d_len > 1e-6 else out_d
                                if float(np.dot(push_d, out_d)) < 0.0:
                                    push_d = 0.7 * push_d + 0.3 * out_d
                                    push_d /= max(float(np.linalg.norm(push_d)), 1e-6)
                                grid[i, j] = pt + push_d * (sp.under_gap - d + 0.0018)
                    # 2) 背後 U 段推出頭髮（≥ hair_gap）
                    if in_back and hair_tree is not None:
                        v_pt2 = Vector(grid[i, j])
                        loc, _nrm, _idx, d = hair_tree.find_nearest(v_pt2, 0.06)
                        if loc is not None and d < sp.hair_gap:
                            out_h = np.array([grid[i, j, 0] * 0.12, 1.0, 0.0])
                            out_h /= np.linalg.norm(out_h)
                            if grid[i, j, 1] < float(loc.y):
                                grid[i, j] = np.array(loc, dtype=np.float64) + out_h * (sp.hair_gap + 0.002)
                            else:
                                grid[i, j] += out_h * (sp.hair_gap - d + 0.0015)

    push_grid(5)
    # 沿 u 方向做 2 次溫和平滑，消除局部推出折角，再做安全推出保證全條淨空 ≥ under_gap
    for _ in range(2):
        sm = grid.copy()
        sm[1:-1] = 0.25 * grid[:-2] + 0.50 * grid[1:-1] + 0.25 * grid[2:]
        grid = sm
    push_grid(6)
    return grid.reshape(-1, 3)


def _tex_cache_key(size: tuple[int, int]) -> str:
    h = hashlib.sha1()
    h.update(inspect.getsource(pibo_textures).encode())
    h.update(repr((BASE_SRGB.tolist(), HEM_SRGB.tolist(), ALPHA_BASE, ALPHA_HEM, size)).encode())
    return h.hexdigest()[:12]


def pibo_textures(out_dir: Path | None = None, size: tuple[int, int] = (TEX_W, TEX_H)) -> tuple[dict[str, Path], str]:
    """
    純 numpy／PIL 程序化生成披帛貼圖並依雜湊鍵快取：
      - albedo（RGBA sRGB）：淡灰青綠薄荷豆青 #9EB6AC、單層半透明 alpha 0.45–0.60、
        上下兩側約 2 mm 極細同色卷邊（絕無金邊、刺繡或印紋）。
      - normal（RGB 切線空間）：極細雪紡經緯紗織紋理＋微弱縱向絲摺起伏。
    回傳 (paths_dict, cache_key)。
    """
    w, h = int(size[0]), int(size[1])
    key = _tex_cache_key((w, h))
    base_dir = (Path(out_dir) if out_dir is not None else CACHE_DIR / f'pibo_tex_{key}')
    paths = {
        'albedo': base_dir / 'pibo_albedo.png',
        'normal': base_dir / 'pibo_normal.png',
    }
    if all(p.exists() for p in paths.values()):
        return paths, key

    base_dir.mkdir(parents=True, exist_ok=True)
    u = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]  # (1, W) 沿布帶長度
    v = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]  # (H, 1) 沿布帶闊度

    # 1) 極細平紋紗織（經線沿 u、緯線沿 v）
    warp = np.sin(2.0 * math.pi * 165.0 * v)          # 細密縱向絲線
    weft = np.sin(2.0 * math.pi * 340.0 * u)          # 細密橫向緯線
    weave_h = 0.55 * warp + 0.45 * weft + 0.25 * (warp * weft)
    # 微弱縱向絲綢流動波紋（提升薄紗空氣感，不形成明顯花紋）
    silk_flow = (
        0.55 * np.sin(2.0 * math.pi * (4.0 * u + 1.5 * v))
        + 0.45 * np.sin(2.0 * math.pi * (9.0 * u - 2.0 * v + 0.35))
    )

    # 2) 兩側極細同色卷邊（約 2 mm / 100 mm = 2% 帶寬；v < 0.024 或 v > 0.976）
    edge_d = np.minimum(v, 1.0 - v)
    hem_mask = 1.0 - kit.smoothstep(0.012, 0.026, edge_d)
    # 卷邊內側有一道極細車縫折線陰影
    stitch_line = np.exp(-(((edge_d - 0.022) / 0.004) ** 2))

    # 3) Albedo RGB：主色 #9EB6AC，卷邊略深同色 #809A90，無任何暖金色調
    rgb = np.broadcast_to(BASE_SRGB, (h, w, 3)).copy()
    hem_rgb = np.broadcast_to(HEM_SRGB, (h, w, 3))
    rgb = rgb * (1.0 - hem_mask[..., None]) + hem_rgb * hem_mask[..., None]
    # 疊加細微紗織與絲光亮度變化（±2.5% 內，保持色彩純淨）
    lum_mod = (1.0 + 0.014 * weave_h + 0.016 * silk_flow - 0.032 * stitch_line)[..., None]
    rgb = np.clip(rgb * lum_mod, 0.0, 1.0)

    # 4) Alpha：主體 0.48–0.54，卷邊略厚 0.57–0.595（全域嚴格落於 0.45–0.60）
    alpha = (
        ALPHA_BASE
        + 0.018 * weave_h
        + 0.014 * silk_flow
        + (ALPHA_HEM - ALPHA_BASE) * hem_mask
        + 0.015 * stitch_line
    )
    alpha = np.clip(alpha, 0.46, 0.595)

    rgba = np.concatenate([rgb, alpha[..., None]], axis=-1)
    Image.fromarray((rgba * 255.0 + 0.5).astype(np.uint8), 'RGBA').save(paths['albedo'])

    # 5) Normal map（切線空間 OpenGL：+X=右、+Y=上、+Z=外）
    height = 0.018 * weave_h + 0.024 * silk_flow + 0.045 * hem_mask - 0.020 * stitch_line
    dh_du = np.gradient(height, axis=1) * 4.5
    dh_dv = np.gradient(height, axis=0) * 4.5
    nx = np.clip(-dh_du, -0.65, 0.65)
    ny = np.clip(dh_dv, -0.65, 0.65)
    nz = np.sqrt(np.clip(1.0 - nx * nx - ny * ny, 0.15, 1.0))
    nrm = np.stack([0.5 + 0.5 * nx, 0.5 + 0.5 * ny, 0.5 + 0.5 * nz], axis=-1)
    Image.fromarray((np.clip(nrm, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8), 'RGB').save(paths['normal'])
    return paths, key


def make_pibo_material(tex_paths: dict[str, Path], name: str = 'Pibo') -> bpy.types.Material:
    """建立雙面半透明披帛 Principled BSDF 材質（含微細紗織法線與輕微絲光）。"""
    old = bpy.data.materials.get(name)
    if old is not None:
        bpy.data.materials.remove(old)
    mat = bpy.data.materials.new(name)
    mat.use_backface_culling = False
    mat.surface_render_method = 'BLENDED'
    N = kit.Nodes(mat)
    out = N.node('ShaderNodeOutputMaterial')
    bsdf = N.node('ShaderNodeBsdfPrincipled', {
        'Roughness': ROUGHNESS_BASE,
        'Metallic': 0.0,
        'Specular IOR Level': 0.16,
        'Sheen Weight': 0.18,
        'Sheen Roughness': 0.50,
        'Sheen Tint': (0.72, 0.86, 0.80, 1.0),
        'IOR': 1.42,
    })
    alb_img = bpy.data.images.load(str(tex_paths['albedo']), check_existing=True)
    alb_img.colorspace_settings.name = 'sRGB'
    alb_node = N.node('ShaderNodeTexImage', image=alb_img)
    nrm_img = bpy.data.images.load(str(tex_paths['normal']), check_existing=True)
    nrm_img.colorspace_settings.name = 'Non-Color'
    nrm_node = N.node('ShaderNodeTexImage', image=nrm_img)
    nrm_map = N.node('ShaderNodeNormalMap', {'Strength': 0.45, 'Color': nrm_node.outputs['Color']})

    N.link(alb_node.outputs['Color'], bsdf.inputs['Base Color'])
    N.link(alb_node.outputs['Alpha'], bsdf.inputs['Alpha'])
    N.link(nrm_map.outputs['Normal'], bsdf.inputs['Normal'])
    N.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def _sample_chain_pts(pts: np.ndarray, n_bones: int) -> list[list[float]]:
    """將中線點列依弧長等距重採樣成 n_bones + 1 個關節座標（供 R4c-2 彈簧骨鏈）。"""
    ds = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    s = np.r_[0.0, np.cumsum(ds)]
    s_q = np.linspace(0.0, s[-1], n_bones + 1)
    q = np.column_stack([np.interp(s_q, s, pts[:, k]) for k in range(3)])
    return [[round(float(v), 5) for v in row] for row in q]


def _build_metadata(grid: np.ndarray, path: dict[str, Any], tex_paths: dict[str, Path],
                    tex_key: str, tri_count: int) -> dict[str, Any]:
    """整理五段中線／寬度／扭轉角與 R4c-2 建議骨鏈點（pibo_r、pibo_l、pibo_back）。"""
    n_rows, n_cols, _ = grid.shape
    mid_c = grid[:, n_cols // 2, :]
    real_w = np.linalg.norm(grid[:, -1, :] - grid[:, 0, :], axis=1)
    u_arr = path['u']
    twists = path['twists']
    rows = path['rows']

    segments: dict[str, dict[str, Any]] = {}
    for name, (r0, r1) in rows.items():
        segments[name] = {
            'vert_rows': (int(r0), int(r1)),
            'u_range': (float(u_arr[r0]), float(u_arr[r1 - 1])),
            'centerline': mid_c[r0:r1].tolist(),
            'widths': real_w[r0:r1].tolist(),
            'twists': twists[r0:r1].tolist(),
        }

    # R4c-2 彈簧鏈建議關節點：方向一律為 根部 → 末端
    rh0, rh1 = rows['right_hang']
    lh0, lh1 = rows['left_hang']
    b0, b1 = rows['back_u']
    bone_chains = {
        'pibo_r': {
            'parent': 'upperarm_r',
            'points': _sample_chain_pts(mid_c[rh0:rh1][::-1], n_bones=6),
            'note': '右垂落段（由右繞臂後出口向下至右尾尖，6 節彈簧骨）',
        },
        'pibo_l': {
            'parent': 'upperarm_l',
            'points': _sample_chain_pts(mid_c[lh0:lh1], n_bones=6),
            'note': '左垂落段（由左繞臂後出口向下至左尾尖，6 節彈簧骨）',
        },
        'pibo_back': {
            'parent': 'spine_02',
            'points': _sample_chain_pts(mid_c[b0:b1], n_bones=5),
            'note': '背後 U 字段（由右臂後經 U 底至左臂後；R4c-2 建議兩端平滑混合至 upperarm_r/l，中段由 spine_02 彈簧垂擺）',
        },
    }
    return {
        'n_rows': int(n_rows),
        'n_cols': int(n_cols),
        'tri_count': int(tri_count),
        'segments': segments,
        'bone_chains': bone_chains,
        'tex_paths': tex_paths,
        'tex_key': tex_key,
        'arm_anchors': {
            k: {ak: (av.tolist() if isinstance(av, np.ndarray) else av) for ak, av in v.items()}
            for k, v in path['arm_anchors'].items()
        },
    }


def build_pibo(body: bpy.types.Object, arm: bpy.types.Object,
               under: Sequence[bpy.types.Object],
               hair: bpy.types.Object | Sequence[bpy.types.Object] | None = None,
               sp: PiboSpec | None = None,
               build_tex: bool = True) -> tuple[bpy.types.Object, dict[str, Any]]:
    """
    建立獨立披帛物件（名稱 'Pibo'）並回傳 (obj, meta)。

    參數：
      - body：主角身體物件（供量度參考）。
      - arm：主角骨架（沿手臂位置一律由 upperarm_l/r、lowerarm_l/r 即時推算）。
      - under：須避讓的內層物件序列（中衣、內裙、外紗等，全條最小距離 ≥ 8 mm）。
      - hair：頭髮物件或物件序列（用於將背後 U 字段推出髮面 ≥ 15 mm）。
      - sp：選用參數設定（預設 PiboSpec()）。
      - build_tex：是否同時生成並套用程序化貼圖與材質。
    """
    _ = body
    sp0 = sp or PiboSpec()
    under_list = [o for o in under if o is not None]
    hair_list = ([hair] if isinstance(hair, bpy.types.Object)
                 else [o for o in (hair or []) if o is not None])
    under_tree = _build_bvh(under_list)
    hair_tree = _build_bvh(hair_list)

    path = _sample_centerline(arm, under_tree, hair_tree, sp0)
    P_raw, faces, uvs = _build_ribbon_surface(path, sp0)
    P_clean = _avoid_collisions(P_raw, path, under_tree, hair_tree, sp0)

    me = bpy.data.meshes.new('Pibo')
    me.from_pydata(P_clean.tolist(), [], faces)
    uv_layer = me.uv_layers.new(name='UVMap')
    lu = np.array([uvs[lp.vertex_index] for lp in me.loops], dtype=np.float32)
    uv_layer.data.foreach_set('uv', lu.ravel())
    me.validate()
    me.update()
    for p in me.polygons:
        p.use_smooth = True
    obj = kit.link(bpy.data.objects.new('Pibo', me))

    tex_paths, tex_key = pibo_textures() if build_tex else ({}, '')
    if build_tex:
        mat = make_pibo_material(tex_paths, name='Pibo')
        obj.data.materials.append(mat)

    tri_cnt = sum(len(p.vertices) - 2 for p in me.polygons)
    grid = P_clean.reshape(len(path['center']), sp0.n_cols, 3)
    meta = _build_metadata(grid, path, tex_paths, tex_key, tri_cnt)
    return obj, meta
