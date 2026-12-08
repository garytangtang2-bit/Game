"""
R4d-1：白色繡花高幫布靴（雲頭履弧度、千層底、正面中縫、淺金梅花卷草刺繡）。

獨立模組，不修改既有檔案；由身體腳部頂點與骨架（foot_l/r、ball_l/r、calf_l/r）定位，
生成單一合併網格 `Boots`（左右鏡像）、分離鞋面／鞋底 UV、純 numpy／PIL 程序化貼圖
（1024×512，albedo／normal／arm，雜湊快取於 assets-src/dev/cache/）與靴口 metadata。

座標慣例：Z 向上、公尺、−y = 角色正面、+x = 角色左邊、腳底 z = 0。
"""
from __future__ import annotations

import hashlib
import inspect
import json
import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image, ImageDraw
from scipy import ndimage

import kit

ROOT = Path(__file__).resolve().parents[2]
CACHE_DIR = ROOT / 'assets-src' / 'dev' / 'cache'

# ───────────────────────── 尺寸與外觀常數 ─────────────────────────
TEX_W, TEX_H = 1024, 512
TEX_VERSION = 1

# 顏色（sRGB 0..255）
UPPER_RGB = (236, 231, 222)       # 鞋面象牙米白緞 #ECE7DE
UPPER_SHADE = (206, 199, 186)     # 鞋面陰影 #CEC7BA
SOLE_RGB = (221, 214, 202)        # 千層底米白 #DDD6CA
GOLD_RGB = (216, 196, 150)        # 淺金刺繡 #D8C496
GOLD_DARK = (176, 148, 96)        # 花心／枝脈深金

# 幾何目標（m）
SOLE_H = 0.0135                   # 千層底厚 1.35 cm（目標 1.2–1.5 cm）
SOLE_LIP = 0.0024                 # 鞋底包邊外突 2.4 mm（目標 2–3 mm）
TOE_LIFT = 0.0062                 # 鞋尖離地微翹 6.2 mm（目標 0.5–1.0 cm）
COLLAR_Z = 0.106                  # 靴口高度 10.6 cm（目標 0.10–0.11 m）
MIN_CLEARANCE = 0.0026            # 離腳部皮膚最小淨空（目標 ≥ 2 mm）

# 單隻網格分段（一對總計 ≤ 3,000 三角形）
N_CIRC = 32                       # 鞋幫一圈分段（非均勻加密前中縫，偶數對稱）
N_PROF = 15                       # 鞋幫高度分段（從鞋底上緣到靴口，加密鞋頭與腳背曲面）


def _circ_angles() -> np.ndarray:
    """
    產生 [−π, +π] 一圈 N_CIRC+1 個角度（0 = 前中縫，±π = 後跟中縫），
    在前中縫 θ=0 附近加密取樣以刻出立體中縫凸線。
    """
    half = N_CIRC // 2
    t = np.linspace(0.0, 1.0, half + 1)
    # 微微朝 0 加密：前中縫相鄰角距約 5.5°，後側約 14°
    pos = math.pi * (0.45 * t + 0.55 * (t ** 1.45))
    return np.concatenate([-pos[::-1][:-1], pos])


def _sole_rocker(ly: np.ndarray, y_rock0: float, y_toe: float) -> np.ndarray:
    """鞋尖微翹高度（m）：由大趾前緣 y_rock0 向前平順翹起，於鞋尖 y_toe 達 TOE_LIFT。"""
    t = kit.smoothstep(y_rock0, y_toe, ly)
    return TOE_LIFT * (t ** 1.95)


def _eval_curve(s: np.ndarray, knots: list[tuple[float, float]]) -> np.ndarray:
    """以三次單調內插（PCHIP）取樣輪廓曲線。"""
    from scipy.interpolate import PchipInterpolator
    ks = np.asarray(knots, dtype=np.float64)
    return PchipInterpolator(ks[:, 0], ks[:, 1])(s)


# ───────────────────────── 骨架與腳部量度 ─────────────────────────

def measure_foot(body: bpy.types.Object, arm: bpy.types.Object, side: str) -> dict:
    """量度指定側（'l' 或 'r'）的腳部骨頭與皮膚頂點範圍，回傳定位、偏轉角與包絡資料。"""
    sign = 1.0 if side == 'l' else -1.0
    bones = arm.data.bones
    foot_b = bones[f'foot_{side}']
    ball_b = bones[f'ball_{side}']
    calf_b = bones[f'calf_{side}']

    me = body.data
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', co)
    P = co.reshape(-1, 3).astype(np.float64)
    # 篩選該側且高度在靴口上方略多一點的腳部頂點
    mask = (P[:, 0] * sign > 0.002) & (P[:, 2] <= COLLAR_Z + 0.03)
    Pf = P[mask]

    # 計算腳掌縱軸（後跟中心 → 前掌中心）之偏轉角 yaw（繞 Z 軸，左腳向外偏為正）
    fh = np.asarray(foot_b.head_local, dtype=np.float64)
    bh = np.asarray(ball_b.head_local, dtype=np.float64)
    bt = np.asarray(ball_b.tail_local, dtype=np.float64)
    # 以低於 z=0.055 的腳掌頂點求腳部參考中心與前後軸
    low = Pf[Pf[:, 2] <= 0.055]
    ankle = Pf[(Pf[:, 2] >= 0.080) & (Pf[:, 2] <= 0.112)]
    cx_foot = float(0.5 * (low[:, 0].min() + low[:, 0].max()))
    cx_ankle = float(0.5 * (ankle[:, 0].min() + ankle[:, 0].max())) if len(ankle) else float(fh[0])
    # 腳軸角度：由腳踝中心指向前掌球心
    v_fwd = np.array([bh[0] - fh[0], bh[1] - fh[1]], dtype=np.float64)
    yaw = math.atan2(v_fwd[0], -v_fwd[1])  # 0 表示嚴格朝 −y

    # 轉至腳部局部座標（原點 = (cx_ankle, fh[1])，−v 向前、+u 向外側）
    ca, sa = math.cos(yaw), math.sin(yaw)
    dx = Pf[:, 0] - cx_ankle
    dy = Pf[:, 1] - fh[1]
    lx = (dx * ca + dy * sa) * sign       # +lx = 腳外側（小趾側），−lx = 腳內側（大趾側）
    ly = -dx * sa + dy * ca               # −ly = 向前（鞋尖方向），+ly = 向後（後跟方向）
    Ploc = np.column_stack([lx, ly, Pf[:, 2]])

    return {
        'side': side, 'sign': sign, 'yaw': yaw,
        'origin_xy': np.array([cx_ankle, fh[1]], dtype=np.float64),
        'cx_foot': cx_foot, 'cx_ankle': cx_ankle,
        'foot_head': fh, 'foot_tail': np.asarray(foot_b.tail_local, dtype=np.float64),
        'ball_head': bh, 'ball_tail': bt,
        'calf_head': np.asarray(calf_b.head_local, dtype=np.float64),
        'calf_tail': np.asarray(calf_b.tail_local, dtype=np.float64),
        'verts': Pf, 'local': Ploc,
        'xmin': float(Pf[:, 0].min()), 'xmax': float(Pf[:, 0].max()),
        'ymin': float(Pf[:, 1].min()), 'ymax': float(Pf[:, 1].max()),
        'zmin': float(Pf[:, 2].min()), 'zmax': float(Pf[:, 2].max()),
        'lxmin': float(Ploc[:, 0].min()), 'lxmax': float(Ploc[:, 0].max()),
        'lymin': float(Ploc[:, 1].min()), 'lymax': float(Ploc[:, 1].max()),
    }


def _local_to_world(foot: dict, Ploc: np.ndarray) -> np.ndarray:
    """腳部局部座標 (lx, ly, z)（+lx 向外側，−ly 向前）→ 世界座標 (x, y, z)。"""
    ca, sa = math.cos(foot['yaw']), math.sin(foot['yaw'])
    ox, oy = float(foot['origin_xy'][0]), float(foot['origin_xy'][1])
    u = Ploc[..., 0] * foot['sign']
    v = Ploc[..., 1]
    wx = ox + u * ca - v * sa
    wy = oy + u * sa + v * ca
    return np.stack([wx, wy, Ploc[..., 2]], axis=-1)


def _build_last(foot: dict) -> tuple[np.ndarray, np.ndarray, list[list[int]], dict]:
    """
    建單隻布靴的鞋楦幫身網格（局部座標 → 世界座標）：
      - 雲頭履圓潤微翹鞋頭（高約 4.5 cm）＋斜上腳背＋垂直後跟＋微鬆靴筒
      - 正面正中（θ = 0）立體中縫凸線，由鞋尖延伸至靴口
      - 靴口頂端向內折邊收口，避免單層紙片邊緣
    回傳 `(P_world, UV, faces, info)`；UV 尚未放入最終圖集，先存幫身正規化 (u, v)。
    """
    Pl = foot['local']
    ankle = Pl[(Pl[:, 2] >= 0.085) & (Pl[:, 2] <= 0.115)]
    y_toe = float(foot['lymin']) - 0.0095
    y_heel = float(foot['lymax']) + 0.0036
    # 微翹起點緊貼大趾前端下緣（皮膚在此已離地），確保鞋底永不碰腳趾底
    low_toe = Pl[Pl[:, 2] < 0.0055]
    y_rock0 = min(float(foot['lymin']) + 0.0010,
                  (float(low_toe[:, 1].min()) - 0.0020) if len(low_toe) else float(foot['lymin']))
    y_ank_f = float(ankle[:, 1].min()) - 0.0085 if len(ankle) else y_heel - 0.072
    y_ank_b = y_heel - 0.0015
    lx_mid = 0.5 * (float(foot['lxmin']) + float(foot['lxmax']))
    lx_ank = 0.5 * (float(ankle[:, 0].min()) + float(ankle[:, 0].max())) if len(ankle) else 0.0
    rx_ball = 0.5 * (float(foot['lxmax']) - float(foot['lxmin'])) + 0.0026
    rx_heel = max(0.0305, 0.5 * (float(ankle[:, 0].max()) - float(ankle[:, 0].min())) + 0.0058)
    rx_ank = max(0.0315, 0.5 * (float(ankle[:, 0].max()) - float(ankle[:, 0].min())) + 0.0072)

    th = _circ_angles()                         # (N_CIRC+1,)  −π → 0 → +π
    s_grid = np.linspace(0.0, 1.0, N_PROF + 1)  # 0 = 鞋底上緣，1 = 靴口
    z_toe_w = SOLE_H + TOE_LIFT

    # 正面（θ=0）與後跟（θ=±π）側影輪廓曲線（對齊 side.png：飽滿圓潤雲頭＋柔和微凹腳背斜上＋垂直後跟）
    ly_f = _eval_curve(s_grid, [
        (0.00, y_toe), (0.06, y_toe - 0.0025), (0.14, y_toe + 0.0055),
        (0.24, y_toe + 0.0260), (0.45, 0.44 * y_toe + 0.56 * y_ank_f),
        (0.72, 0.16 * y_toe + 0.84 * y_ank_f), (0.92, y_ank_f - 0.0020), (1.00, y_ank_f),
    ])
    z_f = _eval_curve(s_grid, [
        (0.00, z_toe_w), (0.06, z_toe_w + 0.0100), (0.14, 0.0415),
        (0.24, 0.0470), (0.45, 0.0595), (0.72, 0.0835), (0.92, 0.1005), (1.00, COLLAR_Z),
    ])
    ly_b = _eval_curve(s_grid, [
        (0.00, y_heel), (0.18, y_heel + 0.0036), (0.45, y_heel + 0.0008),
        (0.76, y_heel - 0.0012), (1.00, y_ank_b),
    ])
    z_b = _eval_curve(s_grid, [
        (0.00, SOLE_H), (0.18, 0.0320), (0.45, 0.0580), (0.76, 0.0850), (1.00, COLLAR_Z),
    ])

    nr = N_PROF + 2   # 最後一列為靴口內折收邊
    nc = N_CIRC + 1
    Ploc = np.zeros((nr, nc, 3), dtype=np.float64)
    c_th = np.cos(th)
    s_th = np.sin(th)
    w_front = 0.5 * (1.0 + c_th)                # 1 = 正前，0 = 正後

    for r in range(N_PROF + 1):
        s = float(s_grid[r])
        ym = 0.5 * (ly_f[r] + ly_b[r])
        p_f = 2.28 - 0.28 * kit.smoothstep(0.16, 0.72, s)
        p_b = 2.08 - 0.08 * s
        ly_row = np.where(
            c_th >= 0.0,
            ym + (ly_f[r] - ym) * (np.maximum(c_th, 0.0) ** (2.0 / p_f)),
            ym + (ly_b[r] - ym) * (np.maximum(-c_th, 0.0) ** (2.0 / p_b)),
        )
        # 關鍵剪影：下段鞋頭與後跟飽滿圓潤，中段（s 0.16→0.58）平順收進直立靴筒，避免正面呈梯形喇叭
        t_shaft = kit.smoothstep(0.16, 0.58, s)
        w_ball = np.exp(-(((c_th - 0.28) / 0.54) ** 2))
        rx_low = rx_heel + (rx_ball - rx_heel) * np.clip(0.86 * w_ball + 0.18 * w_front, 0.0, 1.0)
        # 鞋頭飽滿圓鼓（s≈0.12 處微鼓，正面呈柔潤圓包感）
        bulge = 1.0 + 0.032 * np.sin(math.pi * kit.smoothstep(0.0, 0.28, s)) * (w_front ** 0.65)
        rx_s = (rx_low * (1.0 - t_shaft) + rx_ank * t_shaft) * bulge
        crease = 0.00055 * np.sin(s * 24.0 + 0.7 * c_th) * kit.smoothstep(0.62, 0.94, s)
        lip_tuck = -0.0008 * kit.smoothstep(0.93, 1.0, s)
        p_x = np.where(c_th >= 0.0, p_f, p_b)
        lx_c = lx_ank + (lx_mid - lx_ank) * (1.0 - t_shaft) * (w_front ** 0.8)
        lx_row = lx_c + np.sign(s_th) * (np.abs(s_th) ** (2.0 / p_x)) * (rx_s + crease + lip_tuck)

        if r == 0:
            z_row = SOLE_H + _sole_rocker(ly_row, y_rock0, y_toe)
        else:
            z_row = z_b[r] + (z_f[r] - z_b[r]) * (w_front ** 1.15)

        # 正面中縫凸線（θ=0）：清晰立體車縫脊線（約 2.6 mm），兩側微凹形成緞面摺影
        seam_env = kit.smoothstep(0.01, 0.07, s) * (1.0 - 0.25 * kit.smoothstep(0.92, 1.0, s))
        ridge = (0.0027 * np.exp(-((th / 0.10) ** 2))
                 - 0.0006 * np.exp(-(((np.abs(th) - 0.18) / 0.075) ** 2))) * seam_env
        ly_row -= ridge * (0.80 - 0.20 * s)
        z_row += ridge * (0.45 + 0.30 * kit.smoothstep(0.12, 0.55, s) * (1.0 - kit.smoothstep(0.78, 1.0, s)))

        Ploc[r, :, 0] = lx_row
        Ploc[r, :, 1] = ly_row
        Ploc[r, :, 2] = z_row

    # 最後一列：靴口向內折 4 mm、下沉 5.5 mm 收邊（厚度感）
    top = Ploc[N_PROF]
    cx_t, cy_t = float(top[:, 0].mean()), float(top[:, 1].mean())
    Ploc[N_PROF + 1, :, 0] = cx_t + (top[:, 0] - cx_t) * 0.88
    Ploc[N_PROF + 1, :, 1] = cy_t + (top[:, 1] - cy_t) * 0.88
    Ploc[N_PROF + 1, :, 2] = top[:, 2] - 0.0055

    # 先於局部座標依真實皮膚頂點做徑向外包絡，確保大趾、小趾、後跟與腳眼全部包住 ≥ 2.5 mm
    Ploc = _skin_radial_push(Ploc, Pl, th, gap=0.0044)
    # 確認底圈微翹高度不會高過皮膚底面
    Ploc[0, :, 2] = np.maximum(SOLE_H + _sole_rocker(Ploc[0, :, 1], y_rock0, y_toe), SOLE_H)

    P_world = _local_to_world(foot, Ploc)
    faces = [[r * nc + c, r * nc + c + 1, (r + 1) * nc + c + 1, (r + 1) * nc + c]
             for r in range(nr - 1) for c in range(nc - 1)]
    info = {
        'y_toe': y_toe, 'y_heel': y_heel, 'y_rock0': y_rock0,
        'th': th, 'nr': nr, 'nc': nc, 'Ploc': Ploc,
    }
    return P_world, faces, info


def _skin_radial_push(Ploc: np.ndarray, skin_loc: np.ndarray, th: np.ndarray,
                      gap: float = 0.0036) -> np.ndarray:
    """
    在正規化橢圓座標內，將每個皮膚頂點精準投影到包夾它的兩條經線段 [c, c+1]，
    計入弦長內縮補償（1/cos(Δθ/2)）只向外推並平滑，確保不漏任何腳趾或腳側點且不拉寬鞋身。
    """
    Q = Ploc.copy()
    nr, nc = Q.shape[:2]
    for r in range(nr - 1):
        ring = Q[r]
        cx = float(0.5 * (ring[:, 0].min() + ring[:, 0].max()))
        cy = float(0.5 * (ring[:, 1].min() + ring[:, 1].max()))
        sx = max(0.5 * float(ring[:, 0].max() - ring[:, 0].min()), 0.025)
        sy = max(0.5 * float(ring[:, 1].max() - ring[:, 1].min()), 0.025)
        z_lo = 0.0005 if r == 0 else float(Q[max(0, r - 1), :, 2].min()) - 0.004
        z_hi = (SOLE_H + 0.010) if r == 0 else float(Q[min(nr - 2, r + 1), :, 2].max()) + 0.004
        sub = skin_loc[(skin_loc[:, 2] >= z_lo) & (skin_loc[:, 2] <= z_hi)]
        if not len(sub):
            continue
        ux_r, uy_r = (ring[:, 0] - cx) / sx, (ring[:, 1] - cy) / sy
        ang_r = np.arctan2(ux_r, -uy_r)
        # 首尾對應 −π 與 +π，確保嚴格遞增以便 searchsorted 精準定位
        ang_r[0], ang_r[-1] = -math.pi, math.pi
        rad_r = np.hypot(ux_r, uy_r)

        dx_s, dy_s = sub[:, 0] - cx, sub[:, 1] - cy
        d_s = np.maximum(np.hypot(dx_s, dy_s), 1e-6)
        ux_s = (dx_s + gap * dx_s / d_s) / sx
        uy_s = (dy_s + gap * dy_s / d_s) / sy
        ang_s = np.arctan2(ux_s, -uy_s)
        rad_s = np.hypot(ux_s, uy_s)

        need = rad_r.copy()
        idx = np.clip(np.searchsorted(ang_r, ang_s) - 1, 0, nc - 2)
        for k in range(len(sub)):
            c0 = int(idx[k])
            c1 = c0 + 1
            dth = max(float(ang_r[c1] - ang_r[c0]), 1e-4)
            sec = 1.0 / max(math.cos(0.5 * dth), 0.85)
            req = float(rad_s[k]) * sec
            if req > need[c0]:
                need[c0] = req
            if req > need[c1]:
                need[c1] = req
        need[0] = need[-1] = max(need[0], need[-1])
        raw_need = need.copy()
        for _ in range(2):
            sm = need.copy()
            sm[1:-1] = 0.25 * need[:-2] + 0.5 * need[1:-1] + 0.25 * need[2:]
            sm[0] = sm[-1] = 0.25 * need[-2] + 0.5 * need[0] + 0.25 * need[1]
            need = np.maximum(raw_need, sm)
        scale = need / np.maximum(rad_r, 1e-6)
        Q[r, :, 0] = cx + (ring[:, 0] - cx) * scale
        Q[r, :, 1] = cy + (ring[:, 1] - cy) * scale
    return Q


def _ensure_clearance(P_grid: np.ndarray, body_tree: BVHTree, foot: dict,
                      gap: float = 0.0038) -> np.ndarray:
    """確保幫身網格（含靴口內折）離身體皮膚至少 gap（公尺），只向外平滑推開。"""
    Q = P_grid.copy()
    nr, nc = Q.shape[:2]
    push = np.zeros((nr, nc, 3), dtype=np.float64)
    for r in range(nr - 1):
        for c in range(nc):
            q = Q[r, c]
            loc, nrm, _idx, d = body_tree.find_nearest(Vector(q))
            if loc is None:
                continue
            v = q - np.asarray(loc, dtype=np.float64)
            nv = np.asarray(nrm, dtype=np.float64)
            signed = float(np.dot(v, nv))
            if signed < gap:
                dir_v = nv if (signed < 1e-5 or d < 1e-5) else (v / d)
                push[r, c] = dir_v * (gap - signed)
    for _ in range(2):
        mag = np.linalg.norm(push, axis=-1, keepdims=True)
        sm = push.copy()
        sm[:, 1:-1] = 0.25 * push[:, :-2] + 0.5 * push[:, 1:-1] + 0.25 * push[:, 2:]
        sm[1:-1, :] = 0.25 * sm[:-2, :] + 0.5 * sm[1:-1, :] + 0.25 * sm[2:, :]
        push = np.where(np.linalg.norm(sm, axis=-1, keepdims=True) > mag, sm, push)
    push[:, -1] = push[:, 0]
    push[nr - 2, :, 2] = 0.0
    Q += push
    # 靴口內折收邊列：只內縮 2.8 mm，並對齊皮膚確保離腳踝 ≥ 2.6 mm
    top = Q[nr - 2]
    cx_t, cy_t = float(top[:, 0].mean()), float(top[:, 1].mean())
    d_xy = top[:, :2] - np.array([cx_t, cy_t])
    r_xy = np.maximum(np.linalg.norm(d_xy, axis=1, keepdims=True), 1e-6)
    Q[nr - 1, :, :2] = top[:, :2] - d_xy / r_xy * 0.0028
    Q[nr - 1, :, 2] = top[:, 2] - 0.0045
    for c in range(nc):
        q = Q[nr - 1, c]
        loc, nrm, _idx, d = body_tree.find_nearest(Vector(q))
        if loc is not None:
            v = q - np.asarray(loc, dtype=np.float64)
            nv = np.asarray(nrm, dtype=np.float64)
            signed = float(np.dot(v, nv))
            if signed < 0.0028:
                dir_v = nv if (signed < 1e-5 or d < 1e-5) else (v / d)
                Q[nr - 1, c, :2] += dir_v[:2] * (0.0028 - signed)
    Q[nr - 1, -1] = Q[nr - 1, 0]
    return Q


def _build_sole(foot: dict, base_ring: np.ndarray, info: dict) -> tuple[np.ndarray, list[list[int]]]:
    """
    建單隻布靴的平底千層底網格：
      - 底面平貼 z = 0，鞋尖順應微翹曲線離地 TOE_LIFT
      - 四周包邊比鞋面外突 SOLE_LIP（2.8 mm），底緣微倒角 1.4 mm 呈現厚實千層底質感
    """
    nc = len(base_ring)
    # 計算底圈每點在 XY 平面的向外單位法線
    tang = np.zeros((nc, 2), dtype=np.float64)
    tang[1:-1] = base_ring[2:, :2] - base_ring[:-2, :2]
    tang[0] = base_ring[1, :2] - base_ring[-2, :2]
    tang[-1] = tang[0]
    nrm2 = np.column_stack([tang[:, 1], -tang[:, 0]])
    nrm2 /= np.maximum(np.linalg.norm(nrm2, axis=1, keepdims=True), 1e-12)
    cen = base_ring[:-1, :2].mean(axis=0)
    if float(np.sum((base_ring[:-1, :2] - cen) * nrm2[:-1])) < 0.0:
        nrm2 = -nrm2
    out3 = np.column_stack([nrm2, np.zeros(nc)])

    # 由實際底圈反算局部 y，微翹從大趾最前端（lymin）才開始起翹，確保鞋底底面離所有腳趾底 ≥ 2.5 mm
    ca, sa = math.cos(foot['yaw']), math.sin(foot['yaw'])
    ox, oy = float(foot['origin_xy'][0]), float(foot['origin_xy'][1])
    ly_base = -(base_ring[:, 0] - ox) * sa + (base_ring[:, 1] - oy) * ca
    y_rock_safe = float(foot['lymin']) - 0.0032
    y_toe_act = float(ly_base[N_CIRC // 2])
    z_bot = _sole_rocker(ly_base, y_rock_safe, y_toe_act)
    z_top = np.maximum(base_ring[:, 2], z_bot + SOLE_H)

    rings = np.zeros((4, nc, 3), dtype=np.float64)
    rings[0] = np.column_stack([base_ring[:, :2], z_top])                              # 上縫線（貼合鞋幫底圈）
    rings[1] = base_ring + out3 * SOLE_LIP
    rings[1, :, 2] = z_top - 0.0012                                                    # 包邊上沿（圓滑外突）
    rings[2] = base_ring + out3 * (SOLE_LIP * 0.96)
    rings[2, :, 2] = z_bot + 0.0024                                                    # 包邊下沿（柔圓收底）
    rings[3] = base_ring + out3 * (SOLE_LIP * 0.35)
    rings[3, :, 2] = z_bot                                                             # 著地底緣（z = 0）

    faces = [[r * nc + c, r * nc + c + 1, (r + 1) * nc + c + 1, (r + 1) * nc + c]
             for r in range(3) for c in range(nc - 1)]
    # 封閉鞋底底面：沿前後對稱配對四邊形帶（法線朝下，與側壁朝外法線一致）
    half = N_CIRC // 2
    b0 = 3 * nc
    for k in range(half - 1):
        i0, i1 = b0 + k, b0 + k + 1
        j0, j1 = b0 + N_CIRC - k, b0 + N_CIRC - (k + 1)
        if k == 0:
            faces.append([i0, j1, i1])
        else:
            faces.append([i0, j0, j1, i1])
    # 鞋尖最後一個三角形封口
    faces.append([b0 + half - 1, b0 + half + 1, b0 + half])
    return rings.reshape(-1, 3), faces


def _fix_winding(P: np.ndarray, faces: list[list[int]], center: np.ndarray) -> list[list[int]]:
    """以相對中心點的有號體積確保面法線朝外。"""
    vol = 0.0
    for f in faces:
        a = P[f[0]] - center
        for k in range(1, len(f) - 1):
            b, c = P[f[k]] - center, P[f[k + 1]] - center
            vol += float(np.dot(a, np.cross(b, c)))
    if vol < 0.0:
        return [f[::-1] for f in faces]
    return faces


def _upper_uvs(P_grid: np.ndarray) -> np.ndarray:
    """
    幫身 UV（位於圖集上半區 u∈[0.02,0.98], v∈[0.28,0.98]）：
      - u = 0.50 嚴格對準正面中縫，左半 [0.02,0.50] 內側、右半 [0.50,0.98] 外側；
      - 按實際 3D 弧長分配 u 與 v，確保側面與鞋頭刺繡近乎 1:1 等比、不拉扯變形。
    """
    nr, nc = P_grid.shape[:2]
    half = N_CIRC // 2
    # u：取下中段（r=2）左右各自沿環弧長正規化，對稱展開於 u=0.50 兩側
    ring = P_grid[2]
    d_left = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(ring[half::-1], axis=0), axis=1))]
    d_right = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(ring[half:], axis=0), axis=1))]
    u_col = np.zeros(nc, dtype=np.float64)
    u_col[:half + 1] = 0.50 - 0.48 * (d_left[::-1] / max(float(d_left[-1]), 1e-6))
    u_col[half:] = 0.50 + 0.48 * (d_right / max(float(d_right[-1]), 1e-6))

    # v：每條經線由鞋底上緣（r=0）到靴口（r=N_PROF）混合真實弧長與高度，消除鞋頭壓扁
    uv = np.zeros((nr, nc, 2), dtype=np.float64)
    for c in range(nc):
        col = P_grid[:N_PROF + 1, c]
        arc = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(col, axis=0), axis=1))]
        t_arc = arc / max(float(arc[-1]), 1e-6)
        z0 = float(col[0, 2])
        t_z = np.clip((col[:, 2] - z0) / max(COLLAR_Z - z0, 1e-6), 0.0, 1.0)
        t_v = 0.55 * t_arc + 0.45 * t_z
        uv[:N_PROF + 1, c, 0] = u_col[c]
        uv[:N_PROF + 1, c, 1] = 0.28 + 0.68 * t_v
        # 靴口內折列對應靴口素白頂邊（v=0.98）
        uv[N_PROF + 1, c, 0] = u_col[c]
        uv[N_PROF + 1, c, 1] = 0.98
    return uv.reshape(-1, 2)


def _sole_uvs(P_sole: np.ndarray, nc: int) -> np.ndarray:
    """
    鞋底 UV（位於圖集下半區 v∈[0.02,0.24]，與鞋面島完全分離）：
      - 側壁 4 圈展開在 u∈[0.02,0.72], v∈[0.03,0.22]（上緣 v=0.22、底緣 v=0.03）；
      - 底面使用同圈邊界，側壁著地紋理與千層底層紋平順過渡。
    """
    R = P_sole.reshape(4, nc, 3)
    d = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(R[1], axis=0), axis=1))]
    u_col = 0.02 + 0.70 * (d / max(float(d[-1]), 1e-6))
    v_rows = np.array([0.22, 0.19, 0.06, 0.03], dtype=np.float64)
    uv = np.zeros((4, nc, 2), dtype=np.float64)
    for r in range(4):
        uv[r, :, 0] = u_col
        uv[r, :, 1] = v_rows[r]
    return uv.reshape(-1, 2)


# ───────────────────────── 程序化貼圖（1024×512） ─────────────────────────

def _sample_spline(pts: list[tuple[float, float]], n: int = 24) -> list[tuple[float, float]]:
    """以 Catmull-Rom 樣條將控制點內插為平滑曲線點列。"""
    P = np.asarray(pts, dtype=np.float64)
    if len(P) < 2:
        return [tuple(p) for p in P]
    P_pad = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out: list[tuple[float, float]] = []
    segs = len(P) - 1
    per = max(3, n // segs)
    for i in range(segs):
        p0, p1, p2, p3 = P_pad[i], P_pad[i + 1], P_pad[i + 2], P_pad[i + 3]
        ts = np.linspace(0.0, 1.0, per, endpoint=(i == segs - 1))
        for t in ts:
            t2, t3 = t * t, t * t * t
            q = 0.5 * ((2 * p1) + (-p0 + p2) * t
                       + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                       + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
            out.append((float(q[0]), float(q[1])))
    return out


def _draw_tapered_vine(draw: ImageDraw.ImageDraw, pts: list[tuple[float, float]],
                       w0: float, w1: float, val: int = 245) -> None:
    """在灰階畫布畫出一條平滑漸細枝蔓，端點圓潤無斷裂。"""
    sp = _sample_spline(pts, max(16, len(pts) * 8))
    n = len(sp)
    for k in range(n - 1):
        t = k / max(1, n - 2)
        w = max(1.2, w0 + (w1 - w0) * t)
        draw.line([sp[k], sp[k + 1]], fill=val, width=int(round(w)))
        r = 0.5 * w
        x, y = sp[k + 1]
        draw.ellipse([x - r, y - r, x + r, y + r], fill=val)


def _draw_plum(d_pet: ImageDraw.ImageDraw, d_ctr: ImageDraw.ImageDraw,
               cx: float, cy: float, radius: float, rot: float, bud: bool = False) -> None:
    """畫一朵五瓣梅花（或花苞）：5 枚飽滿圓瓣＋微暗花心＋細蕊點。"""
    if bud:
        r = radius * 0.52
        d_pet.ellipse([cx - r, cy - r, cx + r, cy + r], fill=240)
        d_ctr.ellipse([cx - r * 0.45, cy - r * 0.45, cx + r * 0.45, cy + r * 0.45], fill=180)
        return
    rp = radius * 0.44
    off = radius * 0.54
    for k in range(5):
        a = rot + k * 2.0 * math.pi / 5.0
        px, py = cx + math.cos(a) * off, cy + math.sin(a) * off
        d_pet.ellipse([px - rp, py - rp, px + rp, py + rp], fill=255)
    rc = radius * 0.25
    d_ctr.ellipse([cx - rc, cy - rc, cx + rc, cy + rc], fill=255)
    # 5 根放射細花蕊
    for k in range(5):
        a = rot + (k + 0.5) * 2.0 * math.pi / 5.0
        ex, ey = cx + math.cos(a) * radius * 0.42, cy + math.sin(a) * radius * 0.42
        d_ctr.line([(cx, cy), (ex, ey)], fill=190, width=max(1, int(radius * 0.08)))


def _draw_leaf(draw: ImageDraw.ImageDraw, cx: float, cy: float, ang: float,
               length: float, width: float, val: int = 235) -> None:
    """畫一枚纖細卷草葉／尖瓣（用於枝蔓旁點綴，令刺繡飽滿靈動）。"""
    ca, sa = math.cos(ang), math.sin(ang)
    nx, ny = -sa, ca
    pts = [
        (cx, cy),
        (cx + ca * length * 0.42 + nx * width, cy + sa * length * 0.42 + ny * width),
        (cx + ca * length, cy + sa * length),
        (cx + ca * length * 0.42 - nx * width, cy + sa * length * 0.42 - ny * width),
    ]
    draw.polygon(pts, fill=val)


def _draw_scroll(draw: ImageDraw.ImageDraw, cx: float, cy: float, r0: float,
                 a0: float, turns: float, w0: float, val: int = 245) -> None:
    """畫一段傳統卷草螺捲（由外向內漸細旋捲），令枝蔓柔美靈動而非直線。"""
    n = 20
    pts = []
    for k in range(n):
        t = k / (n - 1)
        a = a0 + t * turns * 2.0 * math.pi
        r = r0 * (1.0 - 0.72 * t)
        pts.append((cx + math.cos(a) * r, cy + math.sin(a) * r))
    for k in range(n - 1):
        t = k / (n - 2)
        w = max(1.2, w0 * (1.0 - 0.60 * t))
        draw.line([pts[k], pts[k + 1]], fill=val, width=int(round(w)))
        rr = 0.5 * w
        x, y = pts[k + 1]
        draw.ellipse([x - rr, y - rr, x + rr, y + rr], fill=val)


def _paint_embroidery_masks() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    以 2 倍超取樣繪製豐富對稱刺繡遮罩（1024×512）：
      回傳 `(vine_m, petal_m, center_m)`（值域 0..1），左右以正面中縫 x=512 鏡像對稱。
    """
    ss = 2
    Wc, Hc = TEX_W * ss, TEX_H * ss
    im_v = Image.new('L', (Wc, Hc), 0)
    im_p = Image.new('L', (Wc, Hc), 0)
    im_c = Image.new('L', (Wc, Hc), 0)
    dv, dp, dc = ImageDraw.Draw(im_v), ImageDraw.Draw(im_p), ImageDraw.Draw(im_c)

    # 右半（外側 x ∈ [512, 1004]）波浪 S 形枝蔓與卷草（座標 1× 像素）
    vines_r = [
        # 1) 側面波浪 S 形主梅枝（柔美起伏，唔係直線，對齊 side.png）
        ([(534, 326), (576, 304), (620, 314), (668, 282), (718, 266), (766, 232),
          (816, 212), (866, 174), (904, 134), (924, 92)], 5.6, 2.2),
        # 2) 側面卷草迴旋分枝（中前／中下／後上）
        ([(614, 310), (656, 332), (706, 322), (748, 294)], 4.2, 1.8),
        ([(674, 278), (696, 238), (734, 212), (764, 206)], 4.0, 1.8),
        ([(766, 234), (804, 250), (836, 280), (826, 304)], 3.8, 1.7),
        ([(828, 204), (846, 162), (874, 138)], 3.4, 1.5),
        # 3) 正面鞋尖豐盈雲紋梅枝（飽滿對稱覆蓋鞋頭圓弧，對齊 front.png）
        ([(512, 262), (542, 250), (578, 268), (612, 298), (604, 330)], 5.4, 2.2),
        ([(512, 284), (548, 292), (586, 318), (572, 344)], 4.8, 2.0),
        ([(514, 304), (544, 324), (566, 346)], 4.0, 1.8),
        ([(528, 266), (558, 284), (584, 286)], 3.6, 1.6),
        # 4) 正面腳背兩側斜上花枝（豐滿葉芽與小梅花，對齊 front.png z 0.05–0.085）
        ([(528, 236), (554, 202), (578, 162), (586, 118), (576, 90)], 4.8, 2.0),
        ([(554, 202), (588, 188), (618, 164)], 3.8, 1.7),
        ([(572, 166), (550, 140), (542, 114)], 3.2, 1.5),
        # 5) 後跟與背面對稱展開蝴蝶花扇（豐滿覆蓋後幫，對齊 back.png 與 side.png 後跟）
        ([(1004, 216), (972, 192), (940, 164), (912, 146)], 5.2, 2.2),
        ([(1004, 226), (968, 234), (932, 256), (906, 246)], 5.0, 2.0),
        ([(1004, 236), (972, 268), (946, 306), (924, 320)], 4.6, 1.9),
        ([(974, 200), (946, 208), (920, 224)], 3.8, 1.6),
        ([(972, 256), (944, 276), (918, 294)], 3.6, 1.6),
    ]
    scrolls_r = [
        (594, 324, 15, 0.2, 0.95, 3.4), (696, 316, 16, 1.4, -0.95, 3.2),
        (742, 202, 15, 2.2, 0.90, 3.0), (824, 292, 16, -0.5, -0.95, 3.2),
        (874, 134, 14, 1.8, 0.90, 2.8), (566, 336, 13, 0.8, 0.85, 3.0),
        (612, 162, 13, 2.5, -0.85, 2.8), (916, 152, 14, -1.2, 0.90, 3.0),
        (922, 312, 14, 1.2, -0.90, 3.0),
    ]
    plums_r = [
        (512, 272, 16.5, 0.2, False), (558, 282, 15.5, 0.7, False),
        (596, 318, 13.5, 1.2, False), (540, 322, 12.5, 0.4, False),
        (648, 290, 17.5, 0.4, False), (734, 248, 18.5, 1.0, False),
        (808, 214, 16.5, 0.5, False), (882, 154, 15.0, 1.3, False),
        (706, 318, 14.0, 0.8, False), (714, 218, 13.5, 0.3, False),
        (574, 174, 14.5, 0.6, False), (608, 178, 12.5, 1.1, False),
        (560, 128, 12.0, 0.2, False), (960, 186, 16.0, 0.7, False),
        (946, 258, 15.5, 1.2, False), (918, 224, 13.5, 0.4, False),
        (962, 294, 13.0, 0.9, False),
        # 花苞
        (536, 246, 9.5, 0.2, True), (582, 94, 9.5, 0.5, True),
        (680, 252, 10.5, 0.1, True), (788, 266, 10.5, 0.8, True),
        (842, 286, 10.0, 0.3, True), (852, 142, 10.0, 0.6, True),
        (920, 96, 10.0, 0.2, True), (912, 148, 10.0, 0.9, True),
        (928, 318, 10.0, 0.4, True),
    ]
    leaves_r = [
        (548, 262, -0.4, 20, 5.2), (588, 288, 0.6, 19, 4.8), (622, 304, -0.8, 20, 5.0),
        (686, 274, 0.5, 22, 5.4), (712, 260, -1.0, 20, 5.0), (772, 232, 0.4, 22, 5.4),
        (792, 222, -1.1, 20, 5.0), (852, 184, 0.3, 20, 5.0), (870, 168, -1.2, 19, 4.8),
        (672, 326, -0.4, 18, 4.6), (744, 298, 0.5, 18, 4.6), (552, 202, -0.9, 18, 4.6),
        (582, 142, -0.5, 18, 4.6), (976, 194, -2.2, 20, 5.2), (972, 244, 2.3, 20, 5.2),
        (956, 286, 2.0, 18, 4.8), (940, 220, 2.7, 18, 4.8),
    ]

    for mirror in (False, True):
        mx = (lambda x: (TEX_W - x) * ss) if mirror else (lambda x: x * ss)
        for pts, w0, w1 in vines_r:
            _draw_tapered_vine(dv, [(mx(x), y * ss) for x, y in pts], w0 * ss, w1 * ss)
        for cx, cy, r0, a0, turns, w0 in scrolls_r:
            a2 = (math.pi - a0) if mirror else a0
            _draw_scroll(dv, mx(cx), cy * ss, r0 * ss, a2, -turns if mirror else turns, w0 * ss)
        for x, y, r, rot, bud in plums_r:
            if mirror and abs(x - 512) < 1.0:
                continue
            _draw_plum(dp, dc, mx(x), y * ss, r * ss, -rot if mirror else rot, bud=bud)
        for x, y, ang, ln, wd in leaves_r:
            _draw_leaf(dv, mx(x), y * ss, (math.pi - ang) if mirror else ang, ln * ss, wd * ss)

    def down(im: Image.Image) -> np.ndarray:
        return np.asarray(im.resize((TEX_W, TEX_H), Image.LANCZOS), dtype=np.float32) / 255.0

    return down(im_v), down(im_p), down(im_c)


def _render_texture_arrays() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """合成 1024×512 的 albedo（sRGB 0..1）、normal（OpenGL 切線空間）、arm（R=AO, G=粗糙, B=金屬）。"""
    H, W = TEX_H, TEX_W
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    c_up = np.array(UPPER_RGB, dtype=np.float32) / 255.0
    c_sh = np.array(UPPER_SHADE, dtype=np.float32) / 255.0
    c_so = np.array(SOLE_RGB, dtype=np.float32) / 255.0
    c_go = np.array(GOLD_RGB, dtype=np.float32) / 255.0
    c_gd = np.array(GOLD_DARK, dtype=np.float32) / 255.0

    # 1) 基底色與微織紋（上半 y < 378 為鞋面緞布，下半為千層底）
    is_sole = yy >= 378.0
    weave = (0.5 * np.sin(xx * 1.45) + 0.5 * np.sin(yy * 1.85)) * 0.012
    # 輕微布紋雜訊（固定種子）
    rng = np.random.default_rng(42)
    grain = ndimage.gaussian_filter(rng.normal(0.0, 0.008, (H, W)).astype(np.float32), 1.2)

    alb = np.broadcast_to(c_up, (H, W, 3)).copy()
    alb[is_sole] = c_so
    alb = np.clip(alb * (1.0 + weave + grain)[..., None], 0.0, 1.0)
    hgt = (0.06 * weave + 0.08 * grain).astype(np.float32)
    ao = np.full((H, W), 0.96, dtype=np.float32)
    rgh = np.where(is_sole, 0.78, 0.60).astype(np.float32)
    met = np.zeros((H, W), dtype=np.float32)

    # 2) 鞋面結構細節：正面中縫（x=512）、後跟縫（x=20,1004）、鞋底接縫、側面後幫弧線、靴口微褶
    dx_mid = np.abs(xx - 512.0)
    seam_ridge = np.exp(-((dx_mid / 3.2) ** 2)) * (~is_sole)
    seam_groove = np.exp(-(((dx_mid - 5.2) / 2.2) ** 2)) * (~is_sole)
    back_seam = (np.exp(-(((xx - 20.0) / 3.0) ** 2)) + np.exp(-(((xx - 1004.0) / 3.0) ** 2))) * (~is_sole)
    welt_ao = np.exp(-(((yy - 368.0) / 7.5) ** 2)) * (~is_sole)
    # 側面後幫結構弧縫（對應 side.png 後跟斜弧線，左右鏡像）
    dx_abs = np.abs(xx - 512.0)
    q_y = 370.0 - 215.0 * np.clip((dx_abs - 315.0) / 165.0, 0.0, 1.0) ** 0.78
    q_seam = np.exp(-(((yy - q_y) / 2.4) ** 2)) * (dx_abs >= 312.0) * (dx_abs <= 485.0) * (~is_sole)
    # 靴口上段柔和橫褶（y ∈ [28, 100]）
    cuff_fold = np.sin((yy - 25.0) * 0.24) * np.exp(-(((yy - 60.0) / 34.0) ** 2)) * (~is_sole)

    hgt += 0.72 * seam_ridge - 0.34 * seam_groove + 0.28 * back_seam + 0.32 * q_seam + 0.22 * cuff_fold
    shade_m = np.clip(0.52 * seam_groove + 0.28 * back_seam + 0.44 * welt_ao + 0.32 * q_seam
                      + 0.16 * np.maximum(-cuff_fold, 0.0), 0.0, 0.72)
    alb = alb * (1.0 - shade_m[..., None]) + c_sh * shade_m[..., None]
    ao -= 0.18 * seam_groove + 0.20 * welt_ao + 0.14 * q_seam + 0.08 * back_seam

    # 3) 千層底橫向層紋（y ∈ [395, 496]）與著地壓暗
    sole_layers = np.sin((yy - 398.0) * 0.48) * is_sole
    sole_top = np.exp(-(((yy - 399.0) / 4.2) ** 2)) * is_sole
    sole_bot = np.exp(-(((yy - 494.0) / 6.5) ** 2)) * is_sole
    hgt += 0.24 * sole_layers - 0.34 * sole_top
    alb = alb * (1.0 - 0.06 * np.maximum(-sole_layers, 0.0) - 0.20 * sole_top - 0.22 * sole_bot)[..., None]
    ao -= (0.16 * sole_top + 0.20 * sole_bot)

    # 4) 淺金梅花與卷草刺繡（#D8C496＋深金花心＋絲線微浮凸）
    vine_m, petal_m, ctr_m = _paint_embroidery_masks()
    emb = np.clip(np.maximum(vine_m, petal_m), 0.0, 1.0) * (~is_sole)
    ctr = np.clip(ctr_m, 0.0, 1.0) * (~is_sole)
    stitch = 0.05 * np.sin((xx + yy) * 1.6)
    emb_col = np.clip(c_go * (1.0 + stitch[..., None]), 0.0, 1.0)
    emb_col = emb_col * (1.0 - 0.78 * ctr[..., None]) + c_gd * (0.78 * ctr[..., None])
    # 刺繡外緣微壓緞面底色，營造細膩絲線立體邊影
    emb_halo = np.clip(ndimage.gaussian_filter(emb, 2.5) - emb, 0.0, 1.0) * (~is_sole)
    alb = alb * (1.0 - 0.24 * emb_halo[..., None]) + c_sh * (0.24 * emb_halo[..., None])
    alb = alb * (1.0 - emb[..., None]) + emb_col * emb[..., None]
    emb_h = ndimage.gaussian_filter(0.85 * petal_m + 0.72 * vine_m - 0.45 * ctr_m, 0.85) * (~is_sole)
    hgt += emb_h + 0.07 * emb * np.sin((xx - yy) * 1.9)
    ao -= 0.18 * emb_halo + 0.10 * ctr
    rgh = rgh * (1.0 - emb) + 0.38 * emb
    met = met * (1.0 - emb) + 0.30 * emb

    # 5) 高度圖轉切線空間法線（OpenGL：+X 右、+Y 上）
    gy, gx = np.gradient(ndimage.gaussian_filter(hgt, 0.65))
    n = np.stack([-gx * 1.65, gy * 1.65, np.ones_like(gx)], axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    nrm = np.clip(n * 0.5 + 0.5, 0.0, 1.0)
    arm = np.stack([np.clip(ao, 0.35, 1.0), np.clip(rgh, 0.25, 0.95), np.clip(met, 0.0, 1.0)], axis=-1)
    return np.clip(alb, 0.0, 1.0), nrm, arm


def texture_key() -> str:
    """貼圖雜湊鍵：版本、顏色、尺寸與繪圖函數原始碼，任何改動皆自動失效重繪。"""
    fns = (_sample_spline, _draw_tapered_vine, _draw_plum, _draw_leaf, _draw_scroll,
           _paint_embroidery_masks, _render_texture_arrays)
    src = ''.join(inspect.getsource(f) for f in fns)
    cfg = json.dumps({'v': TEX_VERSION, 'sz': [TEX_W, TEX_H],
                      'c': [UPPER_RGB, UPPER_SHADE, SOLE_RGB, GOLD_RGB, GOLD_DARK]}, sort_keys=True)
    return hashlib.sha1((cfg + src).encode('utf-8')).hexdigest()[:12]


def build_textures(cache_dir: Path | None = None, force: bool = False) -> dict:
    """
    純 numpy／PIL 生成 1024×512 白色繡花布靴貼圖（albedo／normal／arm），
    快取於 `assets-src/dev/cache/`（雜湊鍵防陳舊）；回傳 paths、key、cached 與陣列。
    """
    cache_dir = Path(cache_dir) if cache_dir else CACHE_DIR
    cache_dir.mkdir(parents=True, exist_ok=True)
    key = texture_key()
    paths = {k: cache_dir / f'shoes_{key}_{k}.png' for k in ('albedo', 'normal', 'arm')}
    cached = (not force) and all(p.exists() for p in paths.values())
    if cached:
        arrs = {k: np.asarray(Image.open(p).convert('RGB')) for k, p in paths.items()}
    else:
        for old in cache_dir.glob('shoes_*.png'):
            old.unlink()
        a, n, r = _render_texture_arrays()
        arrs = {}
        for k, v in (('albedo', a), ('normal', n), ('arm', r)):
            arrs[k] = (np.clip(v, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
            Image.fromarray(arrs[k]).save(paths[k])
    return {'key': key, 'cached': cached, 'size': (TEX_W, TEX_H), 'paths': paths, **arrs}


def make_boots_material(tex: dict, name: str = 'Boots') -> bpy.types.Material:
    """建立布靴 Principled BSDF 材質（albedo sRGB、normal 切線空間、arm R=AO/G=粗糙/B=金屬＋微緞光）。"""
    old = bpy.data.materials.get(name)
    if old is not None:
        bpy.data.materials.remove(old)
    m = bpy.data.materials.new(name)
    m.use_backface_culling = True
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']

    def load_img(key: str, srgb: bool) -> bpy.types.Node:
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(str(tex['paths'][key]), check_existing=True)
        n.image.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
        return n

    alb = load_img('albedo', True)
    arm_n = load_img('arm', False)
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(arm_n.outputs['Color'], sep.inputs['Color'])
    # 直接連 Base Color 確保 glTF 匯出相容；同時接 glTF Occlusion 輸出 AO
    nt.links.new(alb.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    grp = bpy.data.node_groups.get('glTF Material Output')
    if grp is None:
        grp = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        grp.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    go = nt.nodes.new('ShaderNodeGroup')
    go.node_tree = grp
    nt.links.new(sep.outputs['Red'], go.inputs['Occlusion'])

    nrm_n = load_img('normal', False)
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nm.inputs['Strength'].default_value = 0.85
    nt.links.new(nrm_n.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    if 'Sheen Weight' in bsdf.inputs:
        bsdf.inputs['Sheen Weight'].default_value = 0.14
        bsdf.inputs['Sheen Roughness'].default_value = 0.45
    return m


def build_shoes(body: bpy.types.Object, arm: bpy.types.Object) -> tuple[bpy.types.Object, dict]:
    """
    建立一對白色繡花高幫布靴（單一網格 `Boots`，左右鏡像），
    完全包住腳部皮膚（≥ 2 mm），腳底平貼 z = 0，並回傳 `(obj, meta)`。
    """
    dg = bpy.context.evaluated_depsgraph_get()
    body_tree = BVHTree.FromObject(body, dg)
    all_P, all_UV, all_F = [], [], []
    offset = 0
    per_side: dict[str, dict] = {}
    # 先建左靴，再嚴格 X 鏡像生成右靴（並翻轉面繞序），保證左右 100% 幾何與刺繡鏡像
    foot_l = measure_foot(body, arm, 'l')
    foot_r = measure_foot(body, arm, 'r')
    Pu_l_grid, fu_raw, info_l = _build_last(foot_l)
    Pu_l_grid = _ensure_clearance(Pu_l_grid, body_tree, foot_l, gap=0.0046)
    Pu_l = Pu_l_grid.reshape(-1, 3)
    UVu = _upper_uvs(Pu_l_grid)
    cen_l = Pu_l.mean(axis=0)
    fu_l = _fix_winding(Pu_l, fu_raw, cen_l)
    Ps_l, fs_raw = _build_sole(foot_l, Pu_l_grid[0], info_l)
    UVs = _sole_uvs(Ps_l, info_l['nc'])
    fs_l = _fix_winding(Ps_l, fs_raw, cen_l)

    Pu_r_grid = Pu_l_grid.copy()
    Pu_r_grid[:, :, 0] *= -1.0
    Pu_r = Pu_r_grid.reshape(-1, 3)
    Ps_r = Ps_l.copy()
    Ps_r[:, 0] *= -1.0
    fu_r = [f[::-1] for f in fu_l]
    fs_r = [f[::-1] for f in fs_l]

    for side, foot, Pu_g, Pu, Ps, fu, fs in (
        ('l', foot_l, Pu_l_grid, Pu_l, Ps_l, fu_l, fs_l),
        ('r', foot_r, Pu_r_grid, Pu_r, Ps_r, fu_r, fs_r),
    ):
        u0, u1 = offset, offset + len(Pu)
        s0, s1 = u1, u1 + len(Ps)
        all_P.extend([Pu, Ps])
        all_UV.extend([UVu, UVs])
        all_F.extend([[i + u0 for i in f] for f in fu])
        all_F.extend([[i + s0 for i in f] for f in fs])
        offset = s1
        collar_pts = Pu_g[N_PROF, :-1].copy()
        cc = collar_pts.mean(axis=0)
        P_all = np.vstack([Pu, Ps])
        per_side[side] = {
            'upper_range': (u0, u1), 'sole_range': (s0, s1),
            'collar_points': collar_pts, 'collar_z': float(collar_pts[:, 2].mean()),
            'collar_center': cc, 'collar_radius': float(np.hypot(collar_pts[:, 0] - cc[0], collar_pts[:, 1] - cc[1]).mean()),
            'foot_center_x': float(foot['cx_foot']),
            'center_x': float(0.5 * (P_all[:, 0].min() + P_all[:, 0].max())),
            'length': float(P_all[:, 1].max() - P_all[:, 1].min()),
            'width': float(P_all[:, 0].max() - P_all[:, 0].min()),
            'toe_lift': float(Ps[3 * info_l['nc'] + N_CIRC // 2, 2]),
            'sole_thickness': float(SOLE_H),
        }
    P = np.vstack(all_P)
    UV = np.vstack(all_UV)
    obj = kit.mesh_object('Boots', P.tolist(), all_F)
    me = obj.data
    me.uv_layers.new(name='UVMap')
    lu = np.array([UV[lp.vertex_index] for lp in me.loops], dtype=np.float32)
    me.uv_layers[0].data.foreach_set('uv', lu.ravel())
    kit.shade_smooth(obj)
    tex = build_textures()
    mat = make_boots_material(tex)
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    meta = {
        'sides': per_side,
        'length': 0.5 * (per_side['l']['length'] + per_side['r']['length']),
        'width': 0.5 * (per_side['l']['width'] + per_side['r']['width']),
        'collar_z': 0.5 * (per_side['l']['collar_z'] + per_side['r']['collar_z']),
        'sole_thickness': float(SOLE_H),
        'toe_lift': 0.5 * (per_side['l']['toe_lift'] + per_side['r']['toe_lift']),
        'textures': tex,
    }
    return obj, meta
