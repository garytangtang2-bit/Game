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

import attire  # noqa: E402
import eyes as eyemod  # noqa: E402
import fabric  # noqa: E402
import garment  # noqa: E402
import hair  # noqa: E402
import kit  # noqa: E402
import mhdata  # noqa: E402
import rigging  # noqa: E402
import skin  # noqa: E402
import trims  # noqa: E402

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
    ('head/head-oval', 0.62), ('head/head-invertedtriangular', 0.10),
    ('head/head-scale-horiz-decr', 0.14),
    ('chin/chin-triangle', 0.10), ('chin/chin-width-decr', 0.48), ('chin/chin-bones-decr', 0.46),
    ('chin/chin-height-decr', 0.45),
    ('cheek/{s}-cheek-bones-decr', 0.18), ('cheek/{s}-cheek-volume-incr', 0.22),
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
    ('neck/neck-scale-horiz-decr', 0.2), ('neck/measure-neck-height-incr', 0.25),
]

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


def soften_nose_tip(vb: np.ndarray, body_v: np.ndarray) -> None:
    """
    柔化側面鼻尖：MakeHuman 鼻樑拉高後鼻尖最前頂點易呈尖三角，
    將最前尖端微收 1.4 mm、同時把鼻尖上下 4 mm 處微推飽滿 0.7 mm，令側面鼻尖圓潤細巧。
    """
    P = vb[body_v]
    roi = (P[:, 2] > 1.46) & (P[:, 2] < 1.52) & (np.abs(P[:, 0]) < 0.025)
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
    enlarge_eyes(base, vb, body_v)
    soften_nose_tip(vb, body_v)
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


# ───────────────────────── 外袍（布料模擬，結果快取） ─────────────────────────

ROBE = garment.RobeSpec()


def robe_key() -> str:
    """快取鍵 = 模擬相關程式碼 + 尺寸 + 身形參數；任何一項改動都會重跑模擬"""
    src = ''.join(inspect.getsource(f) for f in (
        garment.build_robe, garment.robe_segments, garment.triangulate, garment.catmull, garment.cloth_modifier,
        garment.pin_to_arms, garment.tpose_keys, garment.relax, garment.push_out, garment.simulate, garment.cinch_waist))
    return hashlib.sha1((src + repr(ROBE) + repr(BODY) + repr(FACE) + repr(STATURE)).encode()).hexdigest()[:12]


def robe(body: bpy.types.Object, arm: bpy.types.Object) -> garment.SimResult:
    path = OUT / 'cache' / f'robe_{robe_key()}.npz'
    if path.exists():
        print(f'  外袍：讀快取 {path.name}')
        return garment.load_result(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    print('  外袍：布料模擬')
    res = garment.build_robe(body, arm, ROBE)
    garment.save_result(res, path)
    return res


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
                pb.keyframe_insert('rotation_quaternion', frame=f - f0, group=b)
                if b == 'pelvis':
                    pb.location = loc
                    pb.keyframe_insert('location', frame=f - f0, group=b)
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


def render_poses(arm: bpy.types.Object, meshes: list[bpy.types.Object], shots: list[tuple[str, int]], path: Path) -> None:
    """Workbench 快速渲染幾個動畫格（正面＋側面），檢查權重與轉接"""
    # 無頭環境沒有 GPU（Workbench/EEVEE 需要 EGL），用 Cycles CPU 低取樣
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = 12
    scn.cycles.use_denoising = False
    scn.render.resolution_x = 360
    scn.render.resolution_y = 560
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.35, 0.37, 0.4, 1)
    scn.world = world
    sun = kit.link(bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')))
    sun.data.energy = 3.0
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 2.1
    scn.camera = cam
    from PIL import Image
    tiles = []
    for act_name, frame in shots:
        arm.animation_data.action = bpy.data.actions[act_name] if act_name else None
        if arm.animation_data.action and arm.animation_data.action.slots:
            arm.animation_data.action_slot = arm.animation_data.action.slots[0]
        scn.frame_set(frame)
        for view, (loc, rot) in enumerate((((0, -4, 0.85), (math.pi / 2, 0, 0)), ((4, 0, 0.85), (math.pi / 2, 0, math.pi / 2)))):
            cam.location = loc
            cam.rotation_euler = rot
            p = str(OUT / f'_pose_{len(tiles)}.png')
            scn.render.filepath = p
            bpy.ops.render.render(write_still=True)
            tiles.append(Image.open(p).convert('RGB'))
    W = Image.new('RGB', (360 * len(tiles), 560), (40, 40, 40))
    for i, t in enumerate(tiles):
        W.paste(t, (i * 360, 0))
    W.save(path)
    for i in range(len(tiles)):
        (OUT / f'_pose_{i}.png').unlink()
    arm.animation_data.action = None


# ───────────────────────── 組裝 ─────────────────────────

# 暫用的材質底色（線性）；正式貼圖在後續步驟烘焙
COLORS = {
    'Skin': (0.80, 0.60, 0.50), 'Eye': (0.9, 0.9, 0.9), 'Robe': (0.78, 0.80, 0.82), 'Collar': (0.05, 0.09, 0.2),
    'Sash': (0.42, 0.05, 0.04), 'Trousers': (0.55, 0.56, 0.55), 'Boots': (0.04, 0.035, 0.03),
    'Hairpin': (0.84, 0.88, 0.83), 'HairRibbon': hair.RIBBON_LINEAR,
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


def robe_textures(rb: bpy.types.Object, occluders: list[bpy.types.Object]) -> dict[str, Path]:
    """外袍貼圖（繪製 + 高模烘焙）；快取鍵 = 外袍形狀 + fabric.py 原始碼"""
    key = hashlib.sha1((robe_key() + inspect.getsource(fabric)).encode()).hexdigest()[:12]
    d = OUT / 'tex' / key
    paths = {k: d / f'robe_{k}.png' for k in ('albedo', 'normal', 'arm')}
    if all(p.exists() for p in paths.values()):
        print(f'  外袍貼圖：讀快取 {key}')
        fabric.normalize_uv(rb)
        return paths
    t0 = time.time()
    print('  外袍貼圖：繪製水墨、刺繡、緣邊；高模烘焙法線與 AO')
    out = fabric.texture_robe(rb, ROBE, occluders, d)
    print(f'  外袍貼圖完成 {time.time() - t0:.0f}s')
    return out


def trim_textures(sash: bpy.types.Object) -> dict[str, dict[str, Path]]:
    """交領、腰封貼圖；腰封以實際周長換算，菱格才不會被拉長"""
    P = np.array([v.co for v in sash.data.vertices])
    mid = P[np.abs(P[:, 2] - np.median(P[:, 2])) < 0.004]
    cy = float(mid[:, 1].mean())
    ang = np.arctan2(mid[:, 0], -(mid[:, 1] - cy))
    ring = mid[np.argsort(ang)]
    circ = float(np.linalg.norm(np.diff(np.vstack([ring, ring[:1]]), axis=0), axis=1).sum())
    key = hashlib.sha1((inspect.getsource(trims) + f'{circ:.3f}').encode()).hexdigest()[:12]
    d = OUT / 'tex' / f'trims_{key}'
    names = {'Collar': 'collar', 'Sash': 'sash'}
    paths = {n: {k: d / f'{f}_{k}.png' for k in ('albedo', 'normal', 'arm')} for n, f in names.items()}
    if all(p.exists() for t in paths.values() for p in t.values()):
        return paths
    print(f'  交領、腰封貼圖（腰圍 {circ:.3f} m）')
    return trims.build(d, circ)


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
                  occluders: list[bpy.types.Object]) -> tuple[dict[str, Path], dict[str, Path], Path]:
    """皮膚（含妝容）、眼球、睫毛貼圖；快取鍵 = 身形 + 外袍（AO）+ skin.py／eyes.py 原始碼"""
    src = (inspect.getsource(skin) + inspect.getsource(eyemod) + inspect.getsource(close_lips)
           + inspect.getsource(enlarge_eyes) + inspect.getsource(soften_nose_tip) + repr(EYE_SHAPE))
    key = hashlib.sha1((robe_key() + src).encode()).hexdigest()[:12]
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
    res = robe(body, arm)
    rb = res.obj
    for p in rb.data.polygons:
        p.use_smooth = True
    surf = garment.Surface(rb)
    collar = attire.collar(surf, ROBE)
    sash = attire.sash(rb)
    trousers, tr_idx = attire.trousers(body)
    boots = attire.boots(body)
    print('  衣飾：交領、腰封、褲、靴')
    tex = robe_textures(rb, [body, collar, sash])

    bw = rigging.body_weights(body)
    chains = rigging.add_chains(arm, rb, res.pattern)
    W_robe = rigging.robe_weights(rb, res.pattern, res.panel, body, bw, arm, chains)
    rigging.apply(rb, W_robe)
    P_robe = np.array([v.co for v in rb.data.vertices])
    pts = lambda o: np.array([v.co for v in o.data.vertices])  # noqa: E731
    rigging.apply(collar, rigging.nearest_weights(P_robe, W_robe, pts(collar)))
    rigging.apply(sash, rigging.transfer(pts(sash), body, bw))
    rigging.apply(trousers, [bw[i] for i in tr_idx])
    rigging.apply(boots, rigging.transfer(pts(boots), body, bw))
    garments = [rb, collar, sash, trousers, boots]
    for o in garments:
        rigging.bind(o, arm)
    # 頭髮彈簧鏈與權重（不納入 cull_body，不干擾臉部貼圖快取）
    hair_chains = rigging.add_hair_chains(arm, hair_objs)
    rigging.apply_hair_weights(hair_objs, hair_chains)
    all_chains = {**chains, **hair_chains}
    n = cull_body(body, garments)
    print(f'  權重完成；鏈骨 {sum(len(c["bones"]) for c in all_chains.values())} 根（含頭髮 {sum(len(c["bones"]) for c in hair_chains.values())} 根）；刪去被遮住的身體面 {n} 個')
    for o, m in ((body, 'Skin'), (rb, 'Robe'), (collar, 'Collar'), (sash, 'Sash'), (trousers, 'Trousers'), (boots, 'Boots'),
                 *((e, 'Eye') for e in eyes)):
        o.name = m if m != 'Eye' else o.name
        material(o, m)
    textured_material(rb, 'Robe', tex, sheen=0.35)
    for o, (name, t) in zip((collar, sash), trim_textures(sash).items()):
        textured_material(o, name, t, sheen=0.3 if name == 'Collar' else 0.15)
    sk, ey, lash = face_textures(body, arm, info, eyes, [collar, rb, sash])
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
    return arm, [body, *eyes, lashes, *garments, *hair_list], rigging.spring_config(all_chains, arm)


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
    print(f'  三角形合計 {tris}')
    render_poses(arm, meshes, [('', 0), ('idle', 20), ('run', 8), ('swordAttack', 14), ('roll', 10)], OUT / 'hero_poses.png')
    print(f'完成 {time.time() - t0:.1f}s')


if __name__ == '__main__':
    main()
