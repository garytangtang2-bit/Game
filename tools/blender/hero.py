"""
主角（M2）：由 MakeHuman CC0 資料在 Blender 中建出身體、骨架、權重，並把 Quaternius 通用動畫庫（CC0）轉接上去。

階段一（本檔）：
  1. 基礎網格 + 宏參數（成年女性、東亞、偏纖細）+ 臉部目標（甜美型：圓臉、大眼、小鼻、豐唇、窄下巴）
  2. 骨架：MakeHuman game_engine 骨架定義（骨名與 UE／UAL 相同），關節位置取自變形後的關節方塊
  3. 權重：MakeHuman game_engine 權重表
  4. 動畫轉接：UAL 的靜止姿勢是 T 字、MakeHuman 是 A 字。每根骨頭先把本身的靜止方向轉到與來源一致（擺盪對齊），
     再套用來源在世界空間相對靜止姿勢的旋轉差；骨盆位移按腿長比例縮放
  5. 匯出 assets-src/blender/hero/hero_body.glb（網格 + 骨架 + 動畫），並渲染幾個姿勢驗收

用法：~/venvs/blender/bin/python tools/blender/hero.py
"""
from __future__ import annotations

import hashlib
import inspect
import json
import math
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Quaternion, Vector  # noqa: E402

import accents  # noqa: E402
import attire  # noqa: E402
import eyes as eyemod  # noqa: E402
import fabric  # noqa: E402
import gauze  # noqa: E402
import hair  # noqa: E402
import kit  # noqa: E402
import mhdata  # noqa: E402
import pibo  # noqa: E402
import rigging  # noqa: E402
import skin  # noqa: E402
import skirt  # noqa: E402

UAL = kit.ROOT / 'assets-src' / 'ual' / 'UAL1_Standard.glb'
OUT = kit.OUT / 'hero'

# ───────────────────────── 外形參數 ─────────────────────────

# 宏參數：25 歲成年女性、東亞、略纖細。height 由 STATURE 反求（二分法），不手調
BODY = dict(gender=0.0, age=0.5, muscle=0.42, weight=0.4, proportions=0.85, height=0.5, cupsize=0.5, firmness=0.6,
            race={'asian': 1.0})
STATURE = 1.63  # 目標身高（公尺）

# 臉部：飽滿柔潤鵝蛋小臉、順滑無凹影面頰、細巧微圓鼻、精緻小嘴清晰唇峰合嘴內收（第三輪微調）。
# (目標, 權重)；含 {s} 者左右各套一次。
FACE: list[tuple[str, float]] = [
    # 頭部比例：設定圖係細頭（髮頂→下巴約 17 cm、鼻尖高度臉輪廓闊約 10 cm）。以下權重由 dev/face_fit.py
    # 擬合設定圖正面五官高度（眼 1.539、鼻尖 1.513、唇 1.490、下巴 1.459）、瞳距 53.6 mm、
    # 耳前臉輪廓剪影闊（z 1.513／1.497／1.480／1.466 = 99.6／93／86／66 mm）同耳闊得出；下顎再由 round_jaw 補圓
    ('head/head-oval', 0.62), ('head/head-round', 0.19),
    ('head/head-scale-vert-decr', 0.93), ('head/head-scale-horiz-decr', 1.29), ('head/head-scale-depth-decr', 0.92),
    ('eyes/{s}-eye-trans-out', 0.85),
    ('chin/chin-triangle', 0.09), ('chin/chin-width-decr', 0.10), ('chin/chin-bones-decr', 0.20),
    ('chin/chin-height-decr', 0.26),
    ('cheek/{s}-cheek-bones-decr', 0.39), ('cheek/{s}-cheek-volume-incr', 0.22),
    ('ears/{s}-ear-wing-decr', 0.575), ('ears/{s}-ear-scale-decr', 0.95),
    ('nose/nose-scale-horiz-decr', 0.46), ('nose/nose-scale-vert-decr', 0.24), ('nose/nose-scale-depth-incr', 0.50),
    ('nose/nose-greek-incr', 0.10), ('nose/nose-point-up', 0.04), ('nose/nose-volume-decr', 0.26),
    ('nose/nose-hump-decr', 0.20), ('nose/nose-point-width-incr', 0.20), ('nose/nose-flaring-decr', 0.44),
    ('nose/nose-nostrils-width-decr', 0.48), ('nose/nose-width1-decr', 0.20), ('nose/nose-width2-decr', 0.30),
    ('nose/nose-width3-decr', 0.38),
    ('mouth/mouth-scale-horiz-decr', 0.64), ('mouth/mouth-scale-vert-decr', 0.61),
    ('mouth/mouth-upperlip-height-decr', 0.14), ('mouth/mouth-lowerlip-height-decr', 0.30),
    ('mouth/mouth-upperlip-volume-decr', 0.14), ('mouth/mouth-lowerlip-volume-decr', 0.18),
    ('mouth/mouth-trans-backward', 0.52), ('mouth/mouth-scale-depth-decr', 0.40),
    ('mouth/mouth-cupidsbow-incr', 0.65), ('mouth/mouth-angles-up', 0.20),
    ('eyebrows/eyebrows-trans-down', 0.38), ('eyebrows/eyebrows-angle-up', 0.22),
    ('neck/neck-scale-horiz-decr', 0.45), ('neck/measure-neck-height-incr', 0.62),
]
# 放大眼區嘅影響半徑跟頭部橫向縮放（head-scale-horiz-decr 1.29 ≈ 0.763 倍）一齊收細，唔會拉到臉頰
# 眼裂橫向再拉長（sx 1.25、sz 1.08）：正面投影量得眼裂 24×11.6 mm（設定圖約 26.5×12）；再大會受眼球直徑限制
EYE_REGION = dict(r_core=0.0126, r_outer=0.0275, sx=1.25, sz=1.08)

# 眼形細修：修長杏眼（上眼瞼微壓遮住虹膜頂約 15%、下眼瞼平順無眼袋、外眼角略上揚，移除內眥摺避免分叉痕）。
# 只動眼周頂點、碰不到外袍，所以不計入外袍模擬的快取鍵（改這裡不必重跑布料）。
EYE_SHAPE: list[tuple[str, float]] = [
    ('eyes/{s}-eye-scale-incr', 1.00), ('eyes/{s}-eye-height2-incr', 0.56), ('eyes/{s}-eye-height1-incr', 0.72),
    ('eyes/{s}-eye-corner2-up', 0.32), ('eyes/{s}-eye-bag-decr', 0.60), ('eyes/{s}-eye-eyefold-concave', 0.12),
]

# 要轉接的動畫（UAL 名稱 → 遊戲內名稱）
ANIMS = {
    'Idle_Loop': 'idle', 'Walk_Loop': 'walk', 'Jog_Fwd_Loop': 'run', 'Sprint_Loop': 'sprint', 'Roll': 'roll',
    'Sword_Idle': 'swordIdle', 'Sword_Attack': 'swordAttack', 'Hit_Chest': 'hitChest', 'Hit_Head': 'hitHead',
    'Death01': 'death', 'Jump_Start': 'jumpStart', 'Jump_Loop': 'jumpLoop', 'Jump_Land': 'jumpLand',
    'Punch_Jab': 'punchJab', 'Punch_Cross': 'punchCross',
    'Spell_Simple_Enter': 'castEnter', 'Spell_Simple_Idle_Loop': 'castIdle', 'Spell_Simple_Shoot': 'castShoot', 'Spell_Simple_Exit': 'castExit',
    'Idle_Talking_Loop': 'talk',
}

# MakeHuman → UAL 骨名
RENAME = {'Root': 'root', 'head': 'Head'}


def face_targets() -> list[tuple[str, float]]:
    out = []
    for path, w in FACE + EYE_SHAPE:
        if '{s}' in path:
            out += [(path.format(s='l'), w), (path.format(s='r'), w)]
        else:
            out.append((path, w))
    return out


def close_lips(base: mhdata.BaseMesh, vb: np.ndarray, body_v: np.ndarray) -> None:
    """
    MakeHuman 基礎網格在靜止姿勢下雙唇微張（約 2–3 mm 唇縫，正面會露出黑口腔）。
    以 MakeHuman CC0 唇／口腔 UV 遮罩定位唇縫中線，將上下唇內緣平滑收合至輕觸，保留唇峰與嘴角自然輪廓。
    """
    from PIL import Image

    vuv = np.zeros((len(vb), 2), dtype=np.float64)
    for fi in base.group_faces('body'):
        for vi, ti in zip(base.faces[fi], base.face_uvs[fi]):
            if ti >= 0:
                vuv[vi] = base.uvs[ti]

    def sample_mask(name: str) -> np.ndarray:
        im = np.asarray(Image.open(mhdata.MH / 'textures' / f'mpfb_{name}.jpg').convert('L'), np.float64) / 255.0
        h, w = im.shape
        u = np.clip((vuv[body_v, 0] * w).astype(int), 0, w - 1)
        v = np.clip(((1.0 - vuv[body_v, 1]) * h).astype(int), 0, h - 1)
        return im[v, u]

    lips = sample_mask('lips')
    inside = sample_mask('inside-mouth')
    P = vb[body_v]
    lip_m = (lips > 0.45) & (P[:, 2] > 1.35)
    in_m = (inside > 0.25) & (P[:, 2] > 1.35)
    if not lip_m.any() or not in_m.any():
        return

    L = P[lip_m]
    hw = float(np.abs(L[:, 0]).max())
    y_front = float(L[:, 1].min())
    # 嘴角處上下唇本已相接：取外側 20% 的平均高度作為嘴角 z_corner
    corners = L[np.abs(L[:, 0]) >= 0.80 * hw]
    z_corner = float(corners[:, 2].mean()) if len(corners) else float(L[:, 2].mean())
    # 唇中央：排除最上唇峰與最下唇底（避開頦唇溝），在中段找向內凹入（y 最大）的唇縫中心高度 z_center
    mid_L = L[np.abs(L[:, 0]) < 0.006]
    z_lo, z_hi = float(mid_L[:, 2].min()), float(mid_L[:, 2].max())
    H_lip = z_hi - z_lo
    band = mid_L[(mid_L[:, 2] > z_lo + 0.25 * H_lip) & (mid_L[:, 2] < z_hi - 0.20 * H_lip)]
    deep = band[band[:, 1] >= np.percentile(band[:, 1], 70)] if len(band) else mid_L
    z_center = float(deep[:, 2].mean())

    def z_mid(xs: np.ndarray) -> np.ndarray:
        return z_center + (z_corner - z_center) * np.clip(xs / max(hw, 1e-4), -1.0, 1.0) ** 2

    # 依唇縫中線把嘴唇周邊（含口腔入口）平滑拉向中線合攏，水平以 cos 衰減至嘴角為 0
    zm = z_mid(P[:, 0])
    dz = P[:, 2] - zm
    # 量測中央（|x|<6mm）最靠前可見唇面的上下緣間隙
    vis = lip_m & (inside < 0.25) & (np.abs(P[:, 0]) < 0.006) & (P[:, 1] < y_front + 0.008)
    vis_dz = dz[vis]
    gap_u = float(vis_dz[vis_dz > 0].min()) if (vis_dz > 0).any() else 0.0015
    gap_l = float((-vis_dz[vis_dz < 0]).min()) if (vis_dz < 0).any() else 0.0015

    roi = (P[:, 2] > 1.35) & (np.abs(P[:, 0]) < hw * 1.15) & (np.abs(dz) < 0.018) & (P[:, 1] < y_front + 0.028)
    if not roi.any():
        return
    u = np.clip(np.abs(P[roi, 0]) / max(hw, 1e-4), 0.0, 1.0)
    wx = np.cos(0.5 * math.pi * u) ** 0.75
    wz = np.exp(-((dz[roi] / 0.0075) ** 2))
    shift_u = min(gap_u + 0.0028, 0.0055)
    shift_l = min(gap_l + 0.0028, 0.0055)
    z_new = P[roi, 2].copy()
    is_up = dz[roi] > 0
    z_new[is_up] = np.maximum(z_new[is_up] - shift_u * wx[is_up] * wz[is_up], zm[roi][is_up] - 0.0004)
    z_new[~is_up] = np.minimum(z_new[~is_up] + shift_l * wx[~is_up] * wz[~is_up], zm[roi][~is_up] + 0.0004)
    vb[body_v[roi], 2] = z_new
    print(f'  合嘴：z_center={z_center:.4f} z_corner={z_corner:.4f} gap=({gap_u*1000:.2f}, {gap_l*1000:.2f})mm shift=({shift_u*1000:.2f}, {shift_l*1000:.2f})mm')


def enlarge_eyes(base: mhdata.BaseMesh, vb: np.ndarray, body_v: np.ndarray,
                 sx: float = 1.15, sy: float = 1.12, sz: float = 1.06, s_ball: float = 1.15,
                 dx_out: float = 0.0014, r_core: float = 0.0165, r_outer: float = 0.036) -> None:
    """
    眼區非等比修長放大：橫向拉長（sx=1.15）並略向外偏（dx_out=1.4 mm），
    避免內眼角往鼻樑方向擠壓產生分叉摺痕；縱向僅微放（sz=1.02），
    避免下眼瞼向下擠出眼袋溝，同時讓放大後的眼球（s_ball=1.12）上緣自然被上眼瞼遮住約 12–18%。
    睫毛輔助幾何套用與眼瞼完全一致的變換，確保眼球無縫、睫毛貼合。
    """
    centers = {s: vb[base.group_verts(f'helper-{s}-eye')].mean(0).copy() for s in ('l', 'r')}
    scale_vec = np.array([sx - 1.0, sy - 1.0, sz - 1.0], dtype=np.float64)
    for side, sign in (('l', 1.0), ('r', -1.0)):
        c = centers[side]
        rel = vb[body_v] - c
        d = np.linalg.norm(rel, axis=1)
        t = np.clip((d - r_core) / max(r_outer - r_core, 1e-6), 0.0, 1.0)
        w = np.cos(0.5 * math.pi * t) ** 1.5
        # 鼻樑中線保護：|x|<=2 mm 為 0，|x|>=10 mm 為 1
        xm = np.clip((vb[body_v, 0] * sign - 0.002) / 0.008, 0.0, 1.0)
        w *= xm * xm * (3.0 - 2.0 * xm)
        # 外眼角微微向上拉長（只作用於眼球中心外側）
        outer = np.clip((rel[:, 0] * sign) / 0.015, 0.0, 1.0)
        disp = rel * scale_vec[None, :]
        disp[:, 0] += dx_out * sign
        disp[:, 2] += 0.0009 * outer
        vb[body_v] += disp * w[:, None]

        # 眼球：以新中心等比放大（球體維持正圓），中心微抬 0.5 mm 令虹膜頂自然被上眼瞼遮住約 15%
        eye_v = base.group_verts(f'helper-{side}-eye')
        c_new = c + np.array([dx_out * sign, 0.0, 0.0005])
        vb[eye_v] = c_new + (vb[eye_v] - c) * s_ball

        # 上下睫毛輔助幾何：套用與眼瞼緣一致的變換，確保根部緊貼眼瞼
        lash_v = np.unique(np.concatenate([
            base.group_verts(f'helper-{side}-eyelashes-1'),
            base.group_verts(f'helper-{side}-eyelashes-2'),
        ]))
        rel_l = vb[lash_v] - c
        outer_l = np.clip((rel_l[:, 0] * sign) / 0.015, 0.0, 1.0)
        disp_l = rel_l * scale_vec[None, :]
        disp_l[:, 0] += dx_out * sign
        disp_l[:, 2] += 0.0009 * outer_l
        vb[lash_v] += disp_l


def soften_nose_tip(vb: np.ndarray, body_v: np.ndarray, eye_z: float) -> None:
    """
    柔化側面鼻尖：MakeHuman 鼻樑拉高後鼻尖最前頂點易呈尖三角，
    將最前尖端微收 1.4 mm、同時把鼻尖上下 4 mm 處微推飽滿 0.7 mm，令側面鼻尖圓潤細巧。
    """
    P = vb[body_v]
    # 搜尋範圍跟眼高（鼻尖約喺眼下 2.6–3.5 cm），頭部比例改咗都搵得啱
    roi = (P[:, 2] > eye_z - 0.065) & (P[:, 2] < eye_z - 0.005) & (np.abs(P[:, 0]) < 0.025)
    if not roi.any():
        return
    idx_roi = np.nonzero(roi)[0]
    tip = P[idx_roi[int(np.argmin(P[idx_roi, 1]))]].copy()
    rel = P - tip
    d = np.linalg.norm(rel, axis=1)
    # 尖端核心（r≈4.2 mm）略後收 1.1 mm，上下圓弧環（dz≈±4.2 mm）略前推 0.9 mm，形成柔和圓角
    apex = np.exp(-((d / 0.0042) ** 2))
    shoulder = np.exp(-(((np.abs(rel[:, 2]) - 0.0042) / 0.0028) ** 2)) * np.exp(-((rel[:, 0] / 0.0065) ** 2)) * np.exp(-((np.clip(rel[:, 1], 0, None) / 0.008) ** 2))
    vb[body_v, 1] += 0.0011 * apex - 0.0009 * shoulder


def round_jaw(vb: np.ndarray, body_v: np.ndarray, eye_z: float, eye_y: float, amp: float = 0.0040) -> None:
    """
    下顎圓潤：設定圖下半臉係圓潤鵝蛋形（唇下約 1 cm 臉闊 86 mm、下巴上 0.7 cm 約 66 mm），
    MakeHuman 縮細頭之後下顎收得太尖（77／60 mm），而且冇只闊下顎唔闊顴骨嘅目標。
    做法：喺唇同下巴之間嘅高度帶（中心 = 眼下 6.3 cm，上收 8 mm、下收 12 mm 高斯），
    只推「接近該高度臉輪廓」嘅頂點（|x| / 半闊 0.35→0.85 平滑過渡）向外，最多每邊 amp；
    嘴唇、下巴尖（|x| 細）唔郁；耳前後漸收（眼球中心後 5→8 cm）。
    """
    P = vb[body_v]
    zc = eye_z - 0.063
    dz = P[:, 2] - zc
    f = np.exp(-0.5 * (dz / np.where(dz < 0, 0.012, 0.008)) ** 2)
    fy = 1.0 - np.clip((P[:, 1] - (eye_y + 0.05)) / 0.03, 0.0, 1.0)
    band = (f > 0.02) & (fy > 0.0)
    if not band.any():
        return
    # 每 1.5 mm 高度一格，量前半臉嘅半闊
    zb = np.floor(P[band, 2] / 0.0015).astype(np.int64)
    ax = np.abs(P[band, 0])
    hw = {int(k): float(ax[zb == k].max()) for k in np.unique(zb)}
    h = np.array([hw[int(k)] for k in zb])
    g = kit.smoothstep(0.35, 0.85, ax / np.maximum(h, 1e-4))
    idx = body_v[np.nonzero(band)[0]]
    vb[idx, 0] += amp * f[band] * fy[band] * g * np.sign(P[band, 0])


# ───────────────────────── 身體 ─────────────────────────

def build_body() -> tuple[bpy.types.Object, bpy.types.Object, dict]:
    base = mhdata.load_base()
    body_v = base.group_verts('body')

    def shape(h: float) -> tuple[np.ndarray, list[tuple[str, float]]]:
        t = mhdata.macro_weights({**BODY, 'height': h}) + face_targets()
        v = mhdata.to_blender(mhdata.apply_targets(base.verts, t))
        return v, t

    # 身高參數與實際身高單調，二分法求出 STATURE 對應的參數
    lo, hi = 0.0, 1.0
    for _ in range(18):
        mid = (lo + hi) / 2
        v, _t = shape(mid)
        if np.ptp(v[body_v, 2]) < STATURE:
            lo = mid
        else:
            hi = mid
    vb, targets = shape((lo + hi) / 2)
    vb[:, 2] -= vb[body_v, 2].min()  # 腳底 = 0
    close_lips(base, vb, body_v)
    enlarge_eyes(base, vb, body_v, **EYE_REGION)
    ec = np.mean([vb[base.group_verts(f'helper-{s}-eye')].mean(0) for s in ('l', 'r')], axis=0)
    soften_nose_tip(vb, body_v, float(ec[2]))
    round_jaw(vb, body_v, float(ec[2]), float(ec[1]))
    print(f'  變形目標 {len(targets)} 個；height 參數 {(lo + hi) / 2:.3f}；身高 {vb[body_v, 2].max():.3f} m')

    # 網格（只取 body 群組；頂點重新編號）
    fidx = base.group_faces('body')
    remap = -np.ones(len(vb), dtype=np.int64)
    remap[body_v] = np.arange(len(body_v))
    me = bpy.data.meshes.new('Body')
    me.from_pydata(vb[body_v].tolist(), [], [[int(remap[i]) for i in base.faces[f]] for f in fidx])
    uv = me.uv_layers.new(name='UVMap')
    uvs = [base.uvs[t] for f in fidx for t in base.face_uvs[f]]
    uv.data.foreach_set('uv', np.asarray(uvs, dtype=np.float32).ravel())
    me.update()
    for p in me.polygons:
        p.use_smooth = True
    body = kit.link(bpy.data.objects.new('Body', me))

    # 骨架
    bones = mhdata.load_rig('game_engine', base, vb)
    arm_data = bpy.data.armatures.new('HeroRig')
    arm = kit.link(bpy.data.objects.new('HeroRig', arm_data))
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    eb = {}
    for b in bones:
        e = arm_data.edit_bones.new(RENAME.get(b.name, b.name))
        e.head = Vector(b.head)
        e.tail = Vector(b.tail) if np.linalg.norm(b.tail - b.head) > 1e-4 else Vector(b.head) + Vector((0, 0, 0.05))
        e.roll = b.roll
        eb[b.name] = e
    for b in bones:
        if b.parent:
            eb[b.name].parent = eb[b.parent]
    bpy.ops.object.mode_set(mode='OBJECT')

    # 權重（全域頂點索引 → body 網格索引）；每頂點保留最大 4 個、正規化
    W = mhdata.load_weights('game_engine')
    infl: dict[int, list[tuple[float, str]]] = {}
    for bname, lst in W.items():
        for vi, w in lst:
            li = int(remap[vi])
            if li >= 0 and w > 1e-4:
                infl.setdefault(li, []).append((w, RENAME.get(bname, bname)))
    vgs = {}
    for li, lst in infl.items():
        lst.sort(reverse=True)
        lst = lst[:4]
        s = sum(w for w, _ in lst)
        for w, bn in lst:
            if bn not in vgs:
                vgs[bn] = body.vertex_groups.new(name=bn)
            vgs[bn].add([li], w / s, 'REPLACE')
    body.parent = arm
    mod = body.modifiers.new('rig', 'ARMATURE')
    mod.object = arm

    info = {'eyes': [], 'verts': vb, 'base': base}
    for side in ('l', 'r'):
        vi = base.group_verts(f'helper-{side}-eye')
        c = vb[vi].mean(0)
        r = float(np.linalg.norm(vb[vi] - c, axis=1).mean())
        info['eyes'].append((side, c, r))
    return body, arm, info


def build_eyes(arm: bpy.types.Object, info: dict) -> list[bpy.types.Object]:
    """眼球：位置與大小取自基礎網格的眼球輔助幾何，綁在頭骨（網格與 UV 見 eyes.py）"""
    return [eyemod.eyeball(arm, side, c, r) for side, c, r in info['eyes']]


# ───────────────────────── 動畫轉接 ─────────────────────────

def hierarchy(arm: bpy.types.Object) -> list[str]:
    order = []

    def walk(b):
        order.append(b.name)
        for c in b.children:
            walk(c)
    for b in arm.data.bones:
        if b.parent is None:
            walk(b)
    return order


#: 轉接時不做擺盪對齊的骨頭（只套用世界空間旋轉差）
NO_SWING = {'pelvis'}

#: 站立類動畫的雙腳平均位置（相對盆骨平均位置；x 側向、y 前後（−y 向前），公尺）。
#: UAL 原本雙腳前後左右各闊開約 35–38 cm（相距約 52 cm），但長裙下襬只有約 50 × 39 cm，企定時對腳會穿出裙；
#: 設定圖係併腳企（雙腳相距約 11 cm），所以用雙骨 IK 收窄，保留原本嘅盆骨擺動、膝頭方向同腳掌角度。
_NARROW = {'l': (0.07, -0.02), 'r': (-0.07, 0.03)}
STANCE: dict[str, dict[str, tuple[float, float]]] = {
    name: _NARROW for name in ('idle', 'talk', 'castIdle', 'castEnter', 'castExit', 'castShoot')
}
#: 持劍待機保留少少架勢（相距約 30 cm），但仍然收喺裙襬入面
STANCE['swordIdle'] = {'l': (0.11, -0.09), 'r': (-0.11, 0.10)}


def _leg_ik(W: dict[str, Matrix], side: str, target: Vector, Mt: dict[str, Matrix],
            desc: list[str]) -> None:
    """
    雙骨 IK：將 thigh→calf→foot 拉到 target（腳眼位置），直接改世界矩陣 W。
    - 膝頭留喺原本動畫膝頭所在嘅平面（保持原本屈膝方向）；冇屈膝時向前（−y）。
    - 大腿、小腿用最小旋轉轉向新方向，保留原本扭轉；腳掌保持原本世界角度（照舊平貼地面）。
    - 腳掌以下嘅子骨（ball 等）跟住腳眼平移。
    """
    th, ca, ft = f'thigh_{side}', f'calf_{side}', f'foot_{side}'
    H = W[th].translation.copy()
    off1 = (Mt[th].inverted() @ Mt[ca]).translation
    off2 = (Mt[ca].inverted() @ Mt[ft]).translation
    L1, L2 = off1.length, off2.length
    R1, R2, R3 = W[th].to_3x3(), W[ca].to_3x3(), W[ft].to_3x3()
    K0, F0 = W[ca].translation.copy(), W[ft].translation.copy()
    v = target - H
    d = min(max(v.length, abs(L1 - L2) + 1e-4), (L1 + L2) * 0.9995)
    u = v.normalized()
    a = (L1 * L1 - L2 * L2 + d * d) / (2.0 * d)
    h = math.sqrt(max(L1 * L1 - a * a, 0.0))
    pole = K0 - H
    pole -= u * pole.dot(u)
    if pole.length < 1e-5:
        fwd = Vector((0.0, -1.0, 0.0))
        pole = fwd - u * fwd.dot(u)
    pole.normalize()
    K = H + u * a + pole * h
    T = H + u * d
    D1 = (R1 @ off1).rotation_difference(K - H).to_matrix()
    R2a = D1 @ R2
    D2 = (R2a @ off2).rotation_difference(T - K).to_matrix()
    W[th] = Matrix.Translation(H) @ (D1 @ R1).to_4x4()
    W[ca] = Matrix.Translation(K) @ (D2 @ R2a).to_4x4()
    shift = T - F0
    W[ft] = Matrix.Translation(T) @ R3.to_4x4()
    for b in desc:
        W[b] = Matrix.Translation(W[b].translation + shift) @ W[b].to_3x3().to_4x4()


def narrow_stance(frames: list[dict[str, Matrix]], stance: dict[str, tuple[float, float]],
                  Mt: dict[str, Matrix], parents: dict[str, str | None]) -> tuple[float, float]:
    """
    將一段站立動畫嘅雙腳平均位置移到 stance（相對盆骨平均位置），逐格保留原本嘅細微腳部移動。
    回傳（原本雙腳平均距離, 新距離），用嚟印出驗收。
    """
    def descendants(root: str) -> list[str]:
        out, todo = [], [root]
        while todo:
            p = todo.pop()
            kids = [b for b, q in parents.items() if q == p]
            out += kids
            todo += kids
        return out

    pel = sum((W['pelvis'].translation for W in frames), Vector()) / len(frames)
    before: dict[str, Vector] = {}
    for s in ('l', 'r'):
        before[s] = sum((W[f'foot_{s}'].translation for W in frames), Vector()) / len(frames)
    for s in ('l', 'r'):
        dx, dy = stance[s]
        want = Vector((pel.x + dx, pel.y + dy, before[s].z))
        delta = want - before[s]
        desc = descendants(f'foot_{s}')
        for W in frames:
            _leg_ik(W, s, W[f'foot_{s}'].translation + delta, Mt, desc)
    after = {s: sum((W[f'foot_{s}'].translation for W in frames), Vector()) / len(frames) for s in ('l', 'r')}
    return (before['l'] - before['r']).xy.length, (after['l'] - after['r']).xy.length


def retarget(tgt: bpy.types.Object) -> None:
    bpy.ops.import_scene.gltf(filepath=str(UAL))
    src = next(o for o in bpy.context.scene.objects if o.type == 'ARMATURE' and o != tgt)
    for o in list(bpy.context.scene.objects):
        if o.type == 'MESH' and o.parent == src:
            bpy.data.objects.remove(o)
    scn = bpy.context.scene
    scn.render.fps = 24
    names = [b for b in hierarchy(tgt) if b in src.data.bones]
    tb = tgt.data.bones
    sb = src.data.bones
    Mt = {b: tb[b].matrix_local.copy() for b in names}
    Ms = {b: (src.matrix_world @ sb[b].matrix_local) for b in names}
    # 擺盪對齊：把目標骨的靜止方向（骨 Y 軸）轉到來源骨的靜止方向
    # 盆骨例外：它的骨方向只是綁骨慣例（MPFB 向上偏後、UAL 向上偏前，相差 47°），
    # 不代表姿勢；若照樣對齊，整個臀部與掛在盆骨上的裙擺都會前傾 47°。
    R_aligned = {}
    for b in names:
        yt = Mt[b].to_3x3().col[1].normalized()
        ys = Ms[b].to_3x3().col[1].normalized()
        A = Quaternion() if b in NO_SWING else yt.rotation_difference(ys)
        R_aligned[b] = A.to_matrix() @ Mt[b].to_3x3()
    Rs_rest_inv = {b: Ms[b].to_3x3().inverted() for b in names}
    hip_ratio = Mt['pelvis'].translation.z / Ms['pelvis'].translation.z
    print(f'  轉接：{len(names)} 根骨，腿長比 {hip_ratio:.3f}')
    parents = {b: (tb[b].parent.name if tb[b].parent else None) for b in names}
    rest_local = {b: (Mt[parents[b]].inverted() @ Mt[b] if parents[b] else Mt[b]) for b in names}

    tgt.animation_data_create()
    for sname, gname in ANIMS.items():
        act_s = bpy.data.actions.get(sname)
        if act_s is None:
            print(f'  ！找不到動畫 {sname}')
            continue
        src.animation_data.action = act_s
        if act_s.slots:
            src.animation_data.action_slot = act_s.slots[0]
        f0, f1 = int(act_s.frame_range[0]), int(act_s.frame_range[1])
        act_t = bpy.data.actions.new(gname)
        tgt.animation_data.action = act_t
        prev: dict[str, Quaternion] = {}
        frames: list[dict[str, Matrix]] = []
        for f in range(f0, f1 + 1):
            scn.frame_set(f)
            W: dict[str, Matrix] = {}
            for b in names:
                Rs = (src.matrix_world @ src.pose.bones[b].matrix).to_3x3()
                R = Rs @ Rs_rest_inv[b] @ R_aligned[b]
                p = parents[b]
                if b == 'pelvis':
                    ps = (src.matrix_world @ src.pose.bones[b].matrix).translation
                    pos = Mt[b].translation + (ps - Ms[b].translation) * hip_ratio
                elif p is None:
                    W[b] = Mt[b].copy()
                    continue
                else:
                    pos = W[p] @ (Mt[p].inverted() @ Mt[b]).translation
                W[b] = Matrix.Translation(pos) @ R.to_4x4()
            frames.append(W)
        # 站立類動畫：雙腳收窄到裙襬入面（見 STANCE）
        if gname in STANCE:
            d0, d1 = narrow_stance(frames, STANCE[gname], Mt, parents)
            print(f'    {gname}：雙腳距離 {d0:.3f} → {d1:.3f} m')
        for k, W in enumerate(frames):
            for b in names:
                p = parents[b]
                basis = rest_local[b].inverted() @ ((W[p].inverted() @ W[b]) if p else W[b])
                loc, q, _ = basis.decompose()
                if b in prev and prev[b].dot(q) < 0:
                    q.negate()
                prev[b] = q
                pb = tgt.pose.bones[b]
                pb.rotation_mode = 'QUATERNION'
                pb.rotation_quaternion = q
                pb.keyframe_insert('rotation_quaternion', frame=k, group=b)
                if b == 'pelvis':
                    pb.location = loc
                    pb.keyframe_insert('location', frame=k, group=b)
        act_t.use_fake_user = True
        print(f'    {sname} → {gname}：{f1 - f0 + 1} 格')
    tgt.animation_data.action = None
    # 來源動畫不匯出（只留轉接後的）
    for a in list(bpy.data.actions):
        if a.name not in ANIMS.values():
            bpy.data.actions.remove(a)
    for pb in tgt.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    bpy.data.objects.remove(src)


def stride_speed(arm: bpy.types.Object, act_name: str) -> float:
    """
    原地循環動畫的「等效前進速度」：著地那隻腳（較低者）的腳掌往後滑的速度中位數。
    遊戲以實際移動速度 ÷ 這個值當播放倍率，腳步就不會滑。
    """
    act = bpy.data.actions[act_name]
    arm.animation_data.action = act
    if act.slots:
        arm.animation_data.action_slot = act.slots[0]
    f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
    fps = bpy.context.scene.render.fps
    pos = []
    for f in range(f0, f1 + 1):
        bpy.context.scene.frame_set(f)
        pos.append([np.array(arm.matrix_world @ arm.pose.bones[f'ball_{s}'].head) for s in ('l', 'r')])
    pos = np.array(pos)  # (frames, 2, 3)
    zmin = pos[:, :, 2].min()
    v = []
    for k in range(len(pos) - 1):
        for s in range(2):
            if pos[k, s, 2] < zmin + 0.015 and pos[k + 1, s, 2] < zmin + 0.015:
                v.append((pos[k + 1, s, 1] - pos[k, s, 1]) * fps)  # 著地腳往 +y（後方）移動
    arm.animation_data.action = None
    return float(np.median(v)) if v else 0.0


# ───────────────────────── 匯出與驗收 ─────────────────────────

def export(arm: bpy.types.Object, meshes: list[bpy.types.Object], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format='GLB', use_selection=True,
        export_skins=True, export_animations=True, export_animation_mode='ACTIONS',
        export_force_sampling=True, export_frame_step=1, export_anim_slide_to_zero=True,
        export_materials='EXPORT', export_yup=True, export_tangents=False, export_morph=False,
    )


def render_poses(arm: bpy.types.Object, meshes: list[bpy.types.Object],
                 shots: list[tuple[str, int, str]], path: Path, extra_copy: Path | None = None) -> None:
    """Cycles CPU 快速渲染多姿勢多視角拼圖（正／側／背），檢查權重、穿模與長髮覆蓋外紗"""
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = 16
    scn.cycles.use_denoising = False
    scn.cycles.max_bounces = 6
    scn.cycles.transparent_max_bounces = 24
    tw, th = 320, 520
    scn.render.resolution_x = tw
    scn.render.resolution_y = th
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.42, 0.44, 0.48, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    scn.world = world
    sun = kit.link(bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')))
    sun.data.energy = 2.6
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    fill = kit.link(bpy.data.objects.new('fill', bpy.data.lights.new('fill', 'SUN')))
    fill.data.energy = 1.2
    fill.rotation_euler = (math.radians(55), 0, math.radians(-145))
    cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 2.0
    scn.camera = cam
    views = {
        'front': ((0.0, -4.0, 0.88), (math.pi / 2, 0.0, 0.0)),
        'side': ((4.0, 0.0, 0.88), (math.pi / 2, 0.0, math.pi / 2)),
        'back': ((0.0, 4.0, 0.88), (math.pi / 2, 0.0, math.pi)),
    }
    from PIL import Image
    tiles = []
    for act_name, frame, vname in shots:
        arm.animation_data.action = bpy.data.actions[act_name] if act_name else None
        if arm.animation_data.action and arm.animation_data.action.slots:
            arm.animation_data.action_slot = arm.animation_data.action.slots[0]
        if not act_name:
            for pb in arm.pose.bones:
                pb.rotation_quaternion = (1, 0, 0, 0)
                pb.location = (0, 0, 0)
        scn.frame_set(frame)
        loc, rot = views[vname]
        cam.location = loc
        cam.rotation_euler = rot
        p = str(OUT / f'_pose_{len(tiles)}.png')
        scn.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tiles.append(Image.open(p).convert('RGB'))
    cols = 6
    rows = max(1, (len(tiles) + cols - 1) // cols)
    W = Image.new('RGB', (tw * cols, th * rows), (40, 40, 40))
    for i, t in enumerate(tiles):
        W.paste(t, ((i % cols) * tw, (i // cols) * th))
    path.parent.mkdir(parents=True, exist_ok=True)
    W.save(path)
    if extra_copy is not None:
        extra_copy.parent.mkdir(parents=True, exist_ok=True)
        W.save(extra_copy)
    for i in range(len(tiles)):
        (OUT / f'_pose_{i}.png').unlink()
    arm.animation_data.action = None


# ───────────────────────── 組裝 ─────────────────────────

# 材質底色（線性）；大部分網格會再套用正式程序化貼圖
COLORS = {
    'Skin': (0.80, 0.60, 0.50), 'Eye': (0.9, 0.9, 0.9), 'InnerSkirt': (0.86, 0.81, 0.77),
    'Gauze': (0.92, 0.90, 0.87),
    'Boots': (0.84, 0.80, 0.73), 'Hairpin': (0.84, 0.88, 0.83), 'HairRibbon': hair.RIBBON_LINEAR,
}


def material(obj: bpy.types.Object, name: str, rough: float = 0.7, sheen: float = 0.0,
             double_sided: bool | None = None, sheen_tint: tuple[float, float, float, float] | None = None) -> None:
    m = bpy.data.materials.get(name)
    if m is None:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        bsdf = m.node_tree.nodes['Principled BSDF']
        bsdf.inputs['Base Color'].default_value = (*COLORS[name], 1)
        bsdf.inputs['Roughness'].default_value = rough
        if sheen > 0:
            bsdf.inputs['Sheen Weight'].default_value = sheen
            bsdf.inputs['Sheen Roughness'].default_value = 0.42
            if sheen_tint is not None and 'Sheen Tint' in bsdf.inputs:
                bsdf.inputs['Sheen Tint'].default_value = sheen_tint
        # 封閉的網格單面即可（背面永遠被正面擋住，雙面只是白畫）；布片與髮帶維持雙面
        if double_sided is None:
            m.use_backface_culling = name in ('Skin', 'Eye', 'Boots', 'Hairpin')
        else:
            m.use_backface_culling = not double_sided
    obj.data.materials.clear()
    obj.data.materials.append(m)
    for p in obj.data.polygons:
        p.use_smooth = True


def hair_textures() -> dict[str, Path]:
    """頭髮程序化髮絲圖集；快取鍵 = hair.py 原始碼雜湊"""
    key = hashlib.sha1(inspect.getsource(hair).encode()).hexdigest()[:12]
    d = OUT / 'tex' / f'hair_{key}'
    paths = {k: d / f'hair_{k}.png' for k in ('albedo', 'normal', 'flow', 'arm')}
    if all(p.exists() for p in paths.values()):
        print(f'  頭髮貼圖：讀快取 {key}')
        return paths
    t0 = time.time()
    print('  頭髮貼圖：程序化繪製髮絲圖集')
    out = hair.hair_textures(d)
    print(f'  頭髮貼圖完成 {time.time() - t0:.1f}s')
    return out


def inner_textures(shape: skirt.SkirtShape) -> dict[str, Path]:
    """內裙＋襯裙邊＋中衣＋白長褲程序化貼圖（2048×1024），有快取"""
    src = (inspect.getsource(fabric.texture_inner_skirt) + inspect.getsource(fabric._soft_mountain_profile)
           + f'{shape.z_top:.4f}:{skirt.HEM_Z:.4f}:{skirt.PETTI_Z:.4f}:{skirt.PLEATS}')
    key = hashlib.sha1(src.encode()).hexdigest()[:12]
    d = OUT / 'tex' / f'inner_{key}'
    paths = {k: d / f'inner_{k}.png' for k in ('albedo', 'normal', 'arm')}
    if all(p.exists() for p in paths.values()):
        print(f'  內裙貼圖：讀快取 {key}')
        return paths
    t0 = time.time()
    print('  內裙貼圖：程序化繪製暖月白絲、32 道直褶、三層水墨遠山與淡青襯邊')
    out = fabric.texture_inner_skirt(shape, d)
    print(f'  內裙貼圖完成 {time.time() - t0:.1f}s')
    return out


def gauze_textures(gauze_res: gauze.GauzeResult, spr: gauze.GauzeSpec) -> dict[str, Path]:
    """外紗（上身廣袖＋3 層斜尖紗擺）程序化貼圖（2048×1024 RGBA），有快取"""
    src = (inspect.getsource(fabric.texture_gauze) + inspect.getsource(fabric._layer_uv_axes)
           + str(gauze_res.meta.get('key', '')) + repr(spr))
    key = hashlib.sha1(src.encode()).hexdigest()[:12]
    d = OUT / 'tex' / f'gauze_{key}'
    paths = {k: d / f'gauze_{k}.png' for k in ('albedo', 'normal', 'arm')}
    if all(p.exists() for p in paths.values()):
        print(f'  外紗貼圖：讀快取 {key}')
        return paths
    t0 = time.time()
    print('  外紗貼圖：程序化繪製半透明白紗漸變與 4.8 mm 幼金滾邊')
    out = fabric.texture_gauze(gauze_res, spr, d)
    print(f'  外紗貼圖完成 {time.time() - t0:.1f}s')
    return out


def boots_textures() -> dict[str, Path]:
    """象牙米白布靴（#ECE7DE 鞋面 + #DDD6CA 鞋底）程序化貼圖，有快取"""
    key = hashlib.sha1(inspect.getsource(fabric.texture_boots).encode()).hexdigest()[:12]
    d = OUT / 'tex' / f'boots_{key}'
    paths = {k: d / f'boots_{k}.png' for k in ('albedo', 'arm')}
    if all(p.exists() for p in paths.values()):
        return paths
    return fabric.texture_boots(d)


def _gltf_output_group() -> bpy.types.NodeTree:
    """glTF 匯出器認得的自訂節點群組：接上 Occlusion 才會輸出 AO 貼圖"""
    grp = bpy.data.node_groups.get('glTF Material Output')
    if grp is None:
        grp = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        grp.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    return grp


def textured_material(obj: bpy.types.Object | list[bpy.types.Object], name: str, tex: dict[str, Path], sheen: float = 0.0,
                      double_sided: bool = True, alpha: bool = False) -> None:
    """
    albedo（sRGB）、normal（可省）、arm（R=AO、G=粗糙、B=金屬，可省）→ Principled。
    布片雙面（袍內裏在遊戲端另外上色）；封閉網格（皮膚、眼球）單面。alpha=True 時 albedo 的 A 接透明度（睫毛、髮片）。
    """
    objs = obj if isinstance(obj, list) else [obj]
    for o in objs:
        o.data.materials.clear()
    old = bpy.data.materials.get(name)
    if old is not None:
        bpy.data.materials.remove(old)
    m = bpy.data.materials.new(name)
    m.use_backface_culling = not double_sided
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']

    def img(key: str, color: bool) -> bpy.types.Node:
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(str(tex[key]), check_existing=True)
        n.image.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
        return n
    alb = img('albedo', True)
    nt.links.new(alb.outputs['Color'], bsdf.inputs['Base Color'])
    if alpha:
        nt.links.new(alb.outputs['Alpha'], bsdf.inputs['Alpha'])
        m.surface_render_method = 'BLENDED'
    if 'normal' in tex:
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(img('normal', False).outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    if 'arm' in tex:
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(img('arm', False).outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
        go = nt.nodes.new('ShaderNodeGroup')
        go.node_tree = _gltf_output_group()
        nt.links.new(sep.outputs['Red'], go.inputs['Occlusion'])
    else:
        bsdf.inputs['Roughness'].default_value = 0.6
    if sheen > 0:
        bsdf.inputs['Sheen Weight'].default_value = sheen
        bsdf.inputs['Sheen Roughness'].default_value = 0.45
    for o in objs:
        o.data.materials.clear()
        o.data.materials.append(m)
        for p in o.data.polygons:
            p.use_smooth = True


def face_textures(body: bpy.types.Object, arm: bpy.types.Object, info: dict, eyes: list[bpy.types.Object],
                  occluders: list[bpy.types.Object], outfit_key: str) -> tuple[dict[str, Path], dict[str, Path], Path]:
    """皮膚（含妝容）、眼球、睫毛貼圖；快取鍵 = 身形 + 新衣物（AO）+ skin.py／eyes.py 原始碼"""
    src = (inspect.getsource(skin) + inspect.getsource(eyemod) + inspect.getsource(close_lips)
           + inspect.getsource(enlarge_eyes) + inspect.getsource(soften_nose_tip) + repr(EYE_SHAPE)
           # 眉、眼線位置由臉部幾何（頭部比例、眼區放大、下顎）決定，改咗都要重畫
           + repr(FACE) + repr(EYE_REGION) + inspect.getsource(round_jaw))
    key = hashlib.sha1((outfit_key + src).encode()).hexdigest()[:12]
    d = OUT / 'tex' / f'face_{key}'
    sk = {k: d / f'skin_{k}.png' for k in ('albedo', 'normal', 'arm')}
    ey = {'albedo': d / 'eye_albedo.png', 'arm': d / 'eye_arm.png'}
    lash = d / 'lash_albedo.png'
    if all(p.exists() for p in [*sk.values(), *ey.values(), lash]):
        print(f'  臉部貼圖：讀快取 {key}')
        return sk, ey, lash
    t0 = time.time()
    print('  皮膚：光柵化、繪製膚色與妝容、高模烘焙法線與 AO')
    sk = skin.texture_skin(body, arm, info['base'], info['verts'], [*eyes, *occluders], d)
    print('  眼球：虹膜／鞏膜繪製、AO')
    ey = eyemod.eye_textures(eyes, [body], d)
    lash = eyemod.lash_texture(d)
    print(f'  臉部貼圖完成 {time.time() - t0:.0f}s')
    return sk, ey, lash


# 衣服遮住就刪掉的身體面（減少穿模與無用像素）；頭、頸、手臂、手一律保留
KEEP_BONES = ('Head', 'neck_01', 'upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky')


def cull_body(body: bpy.types.Object, covers: list[bpy.types.Object]) -> int:
    import bmesh
    from mathutils.bvhtree import BVHTree
    dg = bpy.context.evaluated_depsgraph_get()
    verts, tris = [], []
    for o in covers:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        off = len(verts)
        verts += [tuple(o.matrix_world @ v.co) for v in me.vertices]
        tris += [tuple(i + off for i in lt.vertices) for lt in me.loop_triangles]
        ev.to_mesh_clear()
    tree = BVHTree.FromPolygons(verts, tris)
    names = {g.index: g.name for g in body.vertex_groups}
    covered = []
    for v in body.data.vertices:
        keep = sum(g.weight for g in v.groups if names[g.group].startswith(KEEP_BONES))
        hit = tree.ray_cast(v.co + v.normal * 0.001, v.normal, 0.15)[0]
        covered.append(keep < 0.3 and hit is not None)
    bm = bmesh.new()
    bm.from_mesh(body.data)
    dead = [f for f in bm.faces if all(covered[v.index] for v in f.verts)]
    bmesh.ops.delete(bm, geom=dead, context='FACES_ONLY')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(body.data)
    bm.free()
    return len(dead)


def _join_objects(primary: bpy.types.Object, others: list[bpy.types.Object], name: str) -> bpy.types.Object:
    """將多個已完成權重與 UV 的物件合併成單一物件（保留各頂點群組），並統一 material_index 為 0"""
    bpy.ops.object.select_all(action='DESELECT')
    primary.select_set(True)
    for o in others:
        o.select_set(True)
    bpy.context.view_layer.objects.active = primary
    bpy.ops.object.join()
    primary.name = name
    for p in primary.data.polygons:
        p.material_index = 0
        p.use_smooth = True
    return primary


def _gauze_torso_proxy(gz: bpy.types.Object, gauze_res: gauze.GauzeResult) -> bpy.types.Object:
    """
    外紗量度代理：外紗上身軀幹（排除 |px| ≥ 0.25 嘅垂落廣袖）＋ 3 層紗擺。
    accents.py 嘅 _Ctx 只可以靠頂點群排除手臂，但呢個時候外紗未有權重；
    如果直接用成件外紗，A 字姿勢下腋底嘅廣袖會將腰封上緣同交領頂出去。
    """
    fl = gauze_res.face_layer
    pat = gauze_res.pattern
    keep = [list(p.vertices) for fi, p in enumerate(gz.data.polygons)
            if int(fl[fi]) != 0 or max(abs(float(pat[v, 0])) for v in p.vertices) < 0.25]
    me = bpy.data.meshes.new('_GauzeTorsoProxy')
    me.from_pydata([tuple(v.co) for v in gz.data.vertices], [], keep)
    me.update()
    return kit.link(bpy.data.objects.new('_GauzeTorsoProxy', me))


def build_trim(body: bpy.types.Object, bodice: bpy.types.Object, inner_sk: bpy.types.Object,
               gz: bpy.types.Object, gauze_res: gauze.GauzeResult) -> dict[str, bpy.types.Object]:
    """
    R4b：交領、腰封、結＋兩條長帶、玉佩流蘇（accents.py，按設定圖實測位置）。
    under = 身體、中衣、內裙、外紗（去廣袖代理），外紗已係真實表面，所以 gauze_gap = 0（只留 3 mm 最小間距）。
    回傳四件零件（未合併）：權重要逐件計好先合併成 HeroTrim。
    """
    proxy = _gauze_torso_proxy(gz, gauze_res)
    under = [body, bodice, inner_sk, proxy]
    sash, sash_meta = accents.build_sash(under, gauze_gap=0.0)
    collar, _ = accents.build_collar(under, sash_meta, gauze_gap=0.0)
    bow, bow_meta = accents.build_bow(under, sash_meta, gauze_gap=0.0)
    jade, _ = accents.build_jade(under, bow_meta)
    me = proxy.data
    bpy.data.objects.remove(proxy)
    bpy.data.meshes.remove(me)
    # 交領貼喺外紗上身之上：再確保離真實外紗 ≥ 3 mm（防被半透明紗遮灰）
    gauze._push_out_near(collar, gz, 0.003, reach=0.04)
    return {'collar': collar, 'sash': sash, 'bow': bow, 'jade': jade}


def hanging_weights(P: np.ndarray, body: bpy.types.Object, bw: rigging.Weights, sk_P: np.ndarray,
                    W_sk: rigging.Weights, z_top: float) -> rigging.Weights:
    """
    長帶、玉佩流蘇嘅權重：結附近跟軀幹，向下逐漸改跟最近嘅內裙點（用內裙同一組裙鏈）。
    咁長帶會同裙一齊擺，永遠留喺裙面外面，唔會因為各自嘅彈簧而互相穿插。
    """
    base = rigging.transfer(P, body, bw)
    skw = rigging.nearest_weights(sk_P, W_sk, P)
    return [rigging.mix(base[i], skw[i], float(kit.smoothstep(z_top + 0.02, z_top - 0.10, float(p[2]))))
            for i, p in enumerate(P)]


def _clothing_torso_tree(objs: list[bpy.types.Object], x_lim: float = 0.22):
    """建立衣物軀幹／肩／腰／裙（不含外伸廣袖 |x|>x_lim）的 BVHTree，供頭髮防穿模使用"""
    from mathutils.bvhtree import BVHTree
    verts, tris = [], []
    for o in objs:
        me = o.data
        me.calc_loop_triangles()
        off = len(verts)
        P = [tuple(o.matrix_world @ v.co) for v in me.vertices]
        verts.extend(P)
        for lt in me.loop_triangles:
            vs = lt.vertices[:]
            cx = (P[vs[0]][0] + P[vs[1]][0] + P[vs[2]][0]) / 3.0
            if abs(cx) <= x_lim:
                tris.append((vs[0] + off, vs[1] + off, vs[2] + off))
    return BVHTree.FromPolygons(verts, tris)


def push_hair_outside_clothing(hair_objs: dict[str, bpy.types.Object],
                               clothes: list[bpy.types.Object],
                               gz: bpy.types.Object,
                               shape: skirt.SkirtShape) -> dict[str, float]:
    """
    R4a-2（1b）：在建立頭髮彈簧鏈與權重之前，將後髮（part_back）、鬢髮（part_sidelocks）、
    紅髮帶尾（part_tail_l/r）平滑推出外紗、交領、腰封外面（靜止目標 ≥ 12–16 mm，確保動作下 ≥ 8 mm）。
    不修改 hair.py；回傳各部位離外紗的最小 3D 距離（公尺）。
    """
    tree_all = _clothing_torso_tree(clothes, x_lim=0.22)
    tree_gz = _clothing_torso_tree([gz], x_lim=0.22)
    cy = float(shape.center(1.20))

    def ray_back_y(x: float, z: float) -> float | None:
        ys = []
        for dx in (-0.012, 0.0, 0.012):
            hit = tree_all.ray_cast(Vector((x + dx, 0.65, z)), Vector((0.0, -1.0, 0.0)), 0.90)[0]
            if hit is not None:
                ys.append(float(hit.y))
        return max(ys) if ys else None

    def ray_front_y(x: float, z: float) -> float | None:
        ys = []
        for dx in (-0.010, 0.0, 0.010):
            hit = tree_all.ray_cast(Vector((x + dx, -0.65, z)), Vector((0.0, 1.0, 0.0)), 0.90)[0]
            if hit is not None:
                ys.append(float(hit.y))
        return min(ys) if ys else None

    def smooth_outward(me: bpy.types.Mesh, start: int, end: int, axis_sign: float, iters: int = 3) -> None:
        """只往外推的鄰點平滑（axis_sign=+1 只增 y；-1 只減 y），消除腰封上緣階梯感"""
        nbr: dict[int, set[int]] = {i: set() for i in range(start, end)}
        for p in me.polygons:
            vs = [v for v in p.vertices if start <= v < end]
            for a in vs:
                for b in vs:
                    if a != b:
                        nbr[a].add(b)
        for _ in range(iters):
            new_y = {}
            for i in range(start, end):
                if not nbr[i]:
                    continue
                avg_y = sum(me.vertices[j].co.y for j in nbr[i]) / len(nbr[i])
                cur_y = me.vertices[i].co.y
                if (avg_y - cur_y) * axis_sign > 0.0:
                    new_y[i] = cur_y + 0.45 * (avg_y - cur_y)
            for i, yv in new_y.items():
                me.vertices[i].co.y = yv

    # 1) 後髮（part_back）：全部推到外紗／交領／腰封後方至少 15 mm
    hair_obj = hair_objs['hair']
    me_h = hair_obj.data
    sb, eb_i = int(hair_obj['part_back'][0]), int(hair_obj['part_back'][1])
    for i in range(sb, eb_i):
        co = me_h.vertices[i].co
        ramp = float(kit.smoothstep(1.48, 1.40, co.z))
        if ramp <= 0.0:
            continue
        yb = ray_back_y(co.x, co.z)
        if yb is not None:
            target_y = yb + 0.016
            if co.y < target_y:
                co.y = co.y + (target_y - co.y) * ramp
        # 額外 3D 最近點保護（肩胛與頸側斜坡）
        loc, _n, _idx, d = tree_all.find_nearest(co, 0.04)
        if loc is not None and d < 0.014:
            dir_v = Vector((co.x * 0.35, max(co.y - cy, 0.02), 0.0))
            if dir_v.length > 1e-6:
                dir_v.normalize()
                co += dir_v * ((0.014 - d) * ramp)
    smooth_outward(me_h, sb, eb_i, +1.0, iters=3)

    # 2) 鬢髮（part_sidelocks）：推到交領與外紗前胸前方至少 14 mm
    ss, es = int(hair_obj['part_sidelocks'][0]), int(hair_obj['part_sidelocks'][1])
    for i in range(ss, es):
        co = me_h.vertices[i].co
        ramp = float(kit.smoothstep(1.48, 1.39, co.z))
        if ramp <= 0.0:
            continue
        yf = ray_front_y(co.x, co.z)
        if yf is not None:
            target_y = yf - 0.015
            if co.y > target_y:
                co.y = co.y + (target_y - co.y) * ramp
        loc, _n, _idx, d = tree_all.find_nearest(co, 0.04)
        if loc is not None and d < 0.013:
            dir_v = Vector((co.x * 0.4, min(co.y - cy, -0.02), 0.0))
            if dir_v.length > 1e-6:
                dir_v.normalize()
                co += dir_v * ((0.013 - d) * ramp)
    smooth_outward(me_h, ss, es, -1.0, iters=2)
    me_h.update()

    # 3) 紅髮帶長尾（part_tail_l / part_tail_r）：推到後髮與外紗後方（比外紗至少 +20 mm、比後髮 +4 mm）
    rib_obj = hair_objs['ribbon']
    me_r = rib_obj.data
    V_back = np.array([me_h.vertices[i].co for i in range(sb, eb_i)], dtype=np.float64)
    for pkey in ('part_tail_l', 'part_tail_r'):
        st, et = int(rib_obj[pkey][0]), int(rib_obj[pkey][1])
        for i in range(st, et):
            co = me_r.vertices[i].co
            ramp = float(kit.smoothstep(1.53, 1.45, co.z))
            if ramp <= 0.0:
                continue
            target_y = co.y
            yb = ray_back_y(co.x, co.z)
            if yb is not None:
                target_y = max(target_y, yb + 0.020)
            if len(V_back):
                near_h = V_back[(np.abs(V_back[:, 0] - co.x) < 0.025) & (np.abs(V_back[:, 2] - co.z) < 0.025)]
                if len(near_h):
                    target_y = max(target_y, float(near_h[:, 1].max()) + 0.004)
            if co.y < target_y:
                co.y = co.y + (target_y - co.y) * ramp
        smooth_outward(me_r, st, et, +1.0, iters=2)
    me_r.update()

    # 統計各部位（z < 1.42，與衣物重疊高度段）離外紗的最小距離
    def min_dist_to_gz(obj: bpy.types.Object, start: int, end: int) -> float:
        dmin = 9.0
        for i in range(start, end):
            co = obj.data.vertices[i].co
            if co.z > 1.42:
                continue
            loc, _n, _idx, d = tree_gz.find_nearest(co)
            if loc is not None and d < dmin:
                dmin = float(d)
        return dmin

    dists = {
        'part_back': min_dist_to_gz(hair_obj, sb, eb_i),
        'part_sidelocks': min_dist_to_gz(hair_obj, ss, es),
        'part_tail_l': min_dist_to_gz(rib_obj, int(rib_obj['part_tail_l'][0]), int(rib_obj['part_tail_l'][1])),
        'part_tail_r': min_dist_to_gz(rib_obj, int(rib_obj['part_tail_r'][0]), int(rib_obj['part_tail_r'][1])),
    }
    print('  頭髮推出衣物完成（離外紗最小距離，z ≤ 1.42）：'
          + '、'.join(f'{k} {v * 1000:.1f}mm' for k, v in dists.items()))
    return dists


def assemble() -> tuple[bpy.types.Object, list[bpy.types.Object], dict]:
    body, arm, info = build_body()
    hair_objs = hair.build_hair(body, arm, info)
    hair_list = [hair_objs['scalp'], hair_objs['hair'], hair_objs['hairpin'], hair_objs['ribbon']]
    hair_tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in hair_list)
    Vh = np.array([v.co for v in hair_objs['hair'].data.vertices])
    Vr = np.array([v.co for v in hair_objs['ribbon'].data.vertices])
    sb, eb_i = hair_objs['hair']['part_back']
    ss, es = hair_objs['hair']['part_sidelocks']
    stl, etl = hair_objs['ribbon']['part_tail_l']
    str_, etr = hair_objs['ribbon']['part_tail_r']
    print(f'  頭髮：頭皮、髮片、玉簪、紅髮帶（{hair_tris} tris；'
          f'後髮底 {Vh[sb:eb_i, 2].min():.3f}m、鬢髮底 {Vh[ss:es, 2].min():.3f}m、'
          f'髮帶尾 {Vr[stl:etl, 2].min():.3f}/{Vr[str_:etr, 2].min():.3f}m）')
    eyes = build_eyes(arm, info)
    lashes = eyemod.lash_cards(arm, info['base'], info['verts'], body)

    # ── R4a-2：新內裙（內裙＋襯邊＋中衣＋白長褲）＋新外紗（上身廣袖＋3 層波浪紗擺）──
    shape = skirt.SkirtShape.from_body(body)
    inner_sk = skirt.build_inner_skirt(body, shape)
    bodice, _bod_idx = skirt.build_under_bodice(body, shape)
    shorts, _sh_idx = skirt.build_undershorts(body, shape)
    gauze_res = gauze.build_gauze(body, arm, shape, [(bodice, 0.006), (inner_sk, 0.007)])
    gz = gauze_res.obj
    for p in gz.data.polygons:
        p.use_smooth = True

    spr = gauze.resolve(gauze.GauzeSpec(), shape.smoothed())
    # R4b：交領、腰封、結＋長帶、玉佩流蘇（accents.py），權重計好之後先合併成 HeroTrim
    trim_parts = build_trim(body, bodice, inner_sk, gz, gauze_res)
    boots = attire.boots(body)
    fabric.layout_boots_uv(boots)
    print('  衣飾：內裙、中衣、白長褲、外紗、交領、腰封、結＋長帶、玉佩流蘇、象牙白靴')

    # 貼圖 UV 規整與程序化貼圖（有快取）
    fabric.layout_inner_uvs(inner_sk, bodice, shorts, shape)
    fabric.layout_gauze_uvs(gauze_res)
    inner_tex = inner_textures(shape)
    gauze_tex = gauze_textures(gauze_res, spr)
    boots_tex = boots_textures()

    # ── 骨骼鏈與權重（InnerSkirt 合併前先各自寫好權重）──
    bw = rigging.body_weights(body)
    outfit_chains = rigging.add_outfit_chains(arm, shape, gauze_res)
    pts = lambda o: np.array([v.co for v in o.data.vertices], dtype=np.float64)  # noqa: E731
    W_sk = rigging.inner_skirt_weights(inner_sk, shape, body, bw, outfit_chains)
    rigging.apply(inner_sk, W_sk)
    sk_P = pts(inner_sk)
    rigging.apply(bodice, rigging.transfer(pts(bodice), body, bw))
    rigging.apply(shorts, rigging.transfer(pts(shorts), body, bw))
    inner_skirt = _join_objects(inner_sk, [bodice, shorts], 'InnerSkirt')

    W_gauze = rigging.gauze_weights(gauze_res, shape, body, bw, arm, outfit_chains)
    rigging.apply(gz, W_gauze)
    # HeroTrim：交領跟外紗、腰封跟軀幹、長帶同玉佩由軀幹漸變到跟內裙；按 merge_trim 合併次序串接權重
    tp = trim_parts
    W_trim = (rigging.nearest_weights(pts(gz), W_gauze, pts(tp['collar']))
              + rigging.transfer(pts(tp['sash']), body, bw)
              + hanging_weights(pts(tp['bow']), body, bw, sk_P, W_sk, float(shape.z_top))
              + hanging_weights(pts(tp['jade']), body, bw, sk_P, W_sk, float(shape.z_top)))
    trim = accents.merge_trim([tp['collar'], tp['sash'], tp['bow'], tp['jade']], name='HeroTrim')
    assert len(trim.data.vertices) == len(W_trim), 'HeroTrim 頂點數同權重數唔一致'
    rigging.apply(trim, W_trim)
    rigging.apply(boots, rigging.transfer(pts(boots), body, bw))

    garments = [inner_skirt, gz, trim, boots]
    for o in garments:
        rigging.bind(o, arm)

    # 1b：先將後髮、鬢髮、紅髮帶尾推到外紗／交領／腰封外面，再建頭髮彈簧鏈與權重
    push_hair_outside_clothing(hair_objs, [gz, trim, inner_skirt], gz, shape)
    hair_chains = rigging.add_hair_chains(arm, hair_objs)
    rigging.apply_hair_weights(hair_objs, hair_chains)
    # R4c-2：披帛（pibo.py）喺頭髮推出衣物之後先建，背後 U 字以最終後髮表面為準；繞臂段跟上臂、垂落段同 U 字用彈簧鏈
    pibo_obj, pibo_meta = pibo.build_pibo(body, arm, [body, inner_skirt, gz, trim], hair=[hair_objs['hair']],
                                          build_tex=False)
    pibo_chains = rigging.add_pibo_chains(arm, pibo_meta)
    rigging.apply(pibo_obj, rigging.pibo_weights(pibo_obj, pibo_meta, pibo_chains, body, bw))
    rigging.bind(pibo_obj, arm)
    print(f"  披帛：{pibo_meta['tri_count']} 三角形；鏈骨 {sum(len(c['bones']) for c in pibo_chains.values())} 根")
    all_chains = {**outfit_chains, **hair_chains, **pibo_chains}

    # cull_body：只用不透明衣物作遮擋物（外紗半透明不可遮擋；頭、頸、手臂、手一律保留）
    n = cull_body(body, [inner_skirt, trim, boots])
    n_new = sum(len(c['bones']) for c in outfit_chains.values())
    n_hair = sum(len(c['bones']) for c in hair_chains.values())
    print(f'  權重完成；鏈骨 {n_new + n_hair} 根（新衣物 {n_new} 根：裙/紗尖/袖；頭髮 {n_hair} 根）；刪去被遮住的身體面 {n} 個')

    # ── 材質 ──
    for o, m in ((body, 'Skin'), (inner_skirt, 'InnerSkirt'), (gz, 'Gauze'),
                 (boots, 'Boots'), *((e, 'Eye') for e in eyes)):
        o.name = m if m != 'Eye' else o.name
        material(o, m)
    textured_material(inner_skirt, 'InnerSkirt', inner_tex, sheen=0.25, double_sided=True, alpha=False)
    textured_material(gz, 'Gauze', gauze_tex, sheen=0.15, double_sided=True, alpha=True)
    textured_material(boots, 'Boots', boots_tex, sheen=0.12, double_sided=False, alpha=False)
    pibo_tex, _pibo_key = pibo.pibo_textures()
    textured_material(pibo_obj, 'Pibo', pibo_tex, sheen=0.3, double_sided=True, alpha=True)
    atlas = accents.build_atlas()
    textured_material(trim, 'HeroTrim', {k: atlas['paths'][k] for k in ('albedo', 'normal', 'arm')},
                      sheen=0.2, double_sided=True)
    # 臉／頸皮膚貼圖嘅 AO 受衣領遮擋影響：快取鍵加入 accents.py 原始碼，換領就會重焗
    trim_key = hashlib.sha1(inspect.getsource(accents).encode()).hexdigest()[:8]
    sk, ey, lash = face_textures(body, arm, info, eyes, [trim, inner_skirt],
                                 f"{gauze_res.meta.get('key', '')}|trim:{trim_key}")
    textured_material(body, 'Skin', sk, double_sided=False)
    textured_material(eyes, 'Eye', ey, double_sided=False)
    textured_material(lashes, 'Lash', {'albedo': lash}, alpha=True)
    # 頭髮材質：髮片（albedo 連 alpha、normal、arm，雙面）、頭皮（深棕黑不透明）、白玉簪、朱紅絲綢髮帶
    htex = hair_textures()
    textured_material(hair_objs['hair'], 'Hair', {'albedo': htex['albedo'], 'normal': htex['normal'], 'arm': htex['arm']},
                      double_sided=True, alpha=True)
    textured_material(hair_objs['scalp'], 'HairScalp', {'albedo': htex['albedo']}, double_sided=True, alpha=False)
    bpy.data.materials['HairScalp'].node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.72
    material(hair_objs['hairpin'], 'Hairpin', rough=0.20, double_sided=False)
    material(hair_objs['ribbon'], 'HairRibbon', rough=0.42, sheen=0.25, double_sided=True,
             sheen_tint=(0.85, 0.24, 0.16, 1.0))
    return arm, [body, *eyes, lashes, *garments, pibo_obj, *hair_list], rigging.spring_config(all_chains, arm)


def main() -> None:
    t0 = time.time()
    kit.reset_scene()
    print('主角：身體、衣飾、骨架、動畫')
    arm, meshes, springs = assemble()
    retarget(arm)
    OUT.mkdir(parents=True, exist_ok=True)
    export(arm, meshes, OUT / 'hero.glb')
    springs['locomotion'] = {k: round(stride_speed(arm, k), 3) for k in ('walk', 'run', 'sprint')}
    print(f"  步態速度 {springs['locomotion']}")
    (kit.ROOT / 'src' / 'data' / 'heroRig.json').write_text(json.dumps(springs, ensure_ascii=False, indent=1), encoding='utf-8')
    tris = sum(sum(len(p.vertices) - 2 for p in m.data.polygons) for m in meshes)
    per_mesh = ', '.join(f'{m.name}:{sum(len(p.vertices) - 2 for p in m.data.polygons)}' for m in meshes)
    print(f'  三角形合計 {tris}（{per_mesh}）')
    shots = [
        ('', 0, 'front'), ('', 0, 'side'), ('', 0, 'back'),
        ('idle', 20, 'front'), ('idle', 20, 'side'), ('idle', 20, 'back'),
        ('run', 8, 'front'), ('run', 8, 'side'), ('run', 8, 'back'),
        ('swordAttack', 14, 'front'), ('swordAttack', 14, 'side'), ('roll', 10, 'side'),
    ]
    render_poses(arm, meshes, shots, OUT / 'hero_poses.png',
                 extra_copy=kit.ROOT / 'assets-src' / 'dev' / 'shots' / 'hero_poses.png')
    print(f'完成 {time.time() - t0:.1f}s')


if __name__ == '__main__':
    main()
