"""
外層半透明紗袍（R4a-1）：交領右衽上身＋由手肘起大幅垂落的闊袖（布料模擬），
腰封以下 3 層長短錯落、前中開襟、兩側較長斜尖的紗擺（參數化，由內裙曲面外擴）。

為什麼分兩種做法（坦白說明）：
  - 上身＋闊袖：真實紙樣（前後片、袖身一體）→ 約束 Delaunay 三角化 → T 字縫合 → 放下手臂 → 收腰釘住 → 靜置，
    流程與 garment.build_robe 相同，但紙樣、釘選、收腰目標都是紗袍專用版本（本檔自己寫，不改 garment.py）。
  - 3 層紗擺：三層同時做布料碰撞模擬又慢又容易互穿（層間淨空要求 ≥ 8 mm），
    所以改為「內裙曲面（skirt.SkirtShape）外擴 + 隨高度加大的外撐 + 同相位褶波」的參數化曲面，
    層間距離由數學保證；下襬是分段直線（斜尖），兩側尖端落在固定角度。
  - 右衽：上身前片是不對稱 V 領（與 garment.RobeSpec 相同的交領曲線），斜交的襟邊與金邊由 R4b 的交領構件沿
    前片表面貼上（attire.collar 的做法）；本檔不做雙層襟片。

快取：assets-src/blender/hero/cache/gauze_<hash>.npz
  hash = 本檔與 skirt.py 原始碼 + 布料相關 garment 函數原始碼 + 紙樣參數 + 身體網格（z < 1.40 的頂點，
  改臉部不會令快取失效）。

座標慣例與 skirt.py 相同。UV 單位 1 = 1 公尺：上身前片 (x, z)、後片 (x + 1.5, z)；
擺層 u = 3.2 + 1.2·(rank − 1) + 0.25·(θ − π)、v = z；R4a-2 做貼圖時自行 normalize。
"""
from __future__ import annotations

import hashlib
import inspect
import json
import math
import sys
import time
from dataclasses import dataclass, replace
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import attire
import garment
import kit
import skirt
from garment import Segment

CACHE = kit.OUT / 'hero' / 'cache'


# ───────────────────────── 參數 ─────────────────────────

@dataclass(frozen=True)
class LayerSpec:
    """一層紗擺。rank 1 = 最內最長、3 = 最外最短。高度皆為世界 z（公尺）"""
    name: str
    rank: int
    gap0: float        # 裙頭處離內裙外包絡（含褶峰）法線向外距離
    flare: float       # 下襬額外外撐量（到下襬逐漸展開）；確保加波浪後層間 3D 淨空 ≥ 8 mm
    amp: float         # 縱向波浪振幅（公尺，由腰下 0 漸增至下襬 amp；純向外推 0..2*amp）
    waves: int         # 圓周波浪數（8–12 個波）
    phase: float       # 波浪相位（弧度，每層錯開）
    hem_front: float   # 前襟邊處下襬高
    hem_tip: float     # 兩側燕尾尖角下襬高（最低點）
    hem_back: float    # 後中下襬高
    tip_deg: float     # 兩側尖角的角度（由正前方量起）
    open80: float      # z = 0.80 處前襟半開寬（開口寬 = 2 × open80）
    open50: float      # z = 0.50 處前襟半開寬（開口寬 = 2 × open50）


# 依 docs/concept/turnaround.png 放大量度（z = (1047 - y) * 0.00165）與細節清單 069–075 設定三層紗擺：
#   - 最長層（內）：前 0.38 / 側尖 0.255 / 後 0.32（高於內裙底 0.095 約 16 cm，完整展示下方青綠水墨遠山）
#   - 中層：前 0.62 / 側尖 0.470 / 後 0.52（對應正面斜尖 0.46–0.51、背面 0.50–0.52）
#   - 最外短層：前 0.88 / 側尖 0.740 / 後 0.76（對應正面高腰短擺 0.88–0.92、背面 0.73–0.75）
# 波浪：每層 9–11 個波，相位各錯開約 120°，下襬振幅 0.90–0.95 cm（純向外推，保證層間與內裙淨空皆 ≥ 8 mm）
LAYERS = (
    LayerSpec('long',  1, 0.0092, 0.010, 0.0086, 11, 0.35, 0.380, 0.255, 0.320,  94.0, 0.030, 0.095),
    LayerSpec('mid',   2, 0.0185, 0.025, 0.0090, 10, 2.45, 0.620, 0.470, 0.520,  96.0, 0.035, 0.105),
    LayerSpec('short', 3, 0.0278, 0.040, 0.0090,  9, 4.55, 0.880, 0.740, 0.760, 100.0, 0.040, 0.115),
)


@dataclass(frozen=True)
class GauzeSpec:
    """紙樣尺寸（T 字姿勢下的正面投影座標：X 左右、Z 高度），肩領由身體實測微調"""
    neck_x: float = 0.064
    neck_z: float = 1.385
    shoulder: tuple = ((0.10, 1.376), (0.15, 1.370), (0.22, 1.375))
    sleeve_top_z: float = 1.378
    cuff_x: float = 0.64             # 袖口位置（落於手腕處、露出手掌手指）
    cuff_drop: float = 0.56          # 開放袖口垂深（全開不收口，A 字下形成大片垂簾）
    sleeve_depth: float = 0.76       # 前臂中段袖底最深處 D（由袖頂量，A 字下袖底穩落 0.62–0.75）
    armpit: tuple = (0.23, 1.13)
    v_apex: tuple = (-0.012, 1.220)  # 交領交叉點（略偏穿者右方 = 右衽）
    waist_x: float = 0.0             # 0 = 由裙頭外包絡圈周長自動推算
    hem_z: float = 0.0               # 0 = 由身體前後中線路徑長自動推算
    slack: float = 0.02              # 上身長度鬆量
    band_h: float = 0.06             # 收腰釘住的帶高（腰封範圍內）
    h: float = 0.024                 # 三角化目標邊長（兼顧大廣袖面數 ≤ 12,000 與冷跑速度）
    thick: float = 0.010             # 與身體碰撞的外厚度
    layers: tuple = LAYERS


def resolve(sp: GauzeSpec, shape: skirt.SkirtShape) -> GauzeSpec:
    """把自動項（腰寬、下襬高、貼肩領高度）按身體實測填好"""
    ring = shape.ring(shape.z_top, sp.layers[0].gap0, 192, outer=True)
    perim = float(np.linalg.norm(np.roll(ring, -1, 0) - ring, axis=1).sum())
    waist_x = sp.waist_x or 1.03 * perim / 4          # 前後片各寬 2·waist_x，合起來 = 圈周長 × 1.03
    # 若有身體實測肩高，貼合真實頸根與斜肩，避免縫合後領肩浮起成護肩角
    neck_z = sp.neck_z
    shoulder = sp.shoulder
    if shape.shoulder_pts:
        sh_x = [p[0] for p in shape.shoulder_pts]
        sh_z = [p[1] for p in shape.shoulder_pts]
        nz = float(np.interp(sp.neck_x, sh_x, sh_z)) + 0.012
        neck_z = min(sp.neck_z, max(1.365, nz))
        shoulder = (
            (0.10, min(1.376, float(np.interp(0.10, sh_x, sh_z)) + 0.014)),
            (0.15, min(1.374, float(np.interp(0.15, sh_x, sh_z)) + 0.020)),
            (0.22, sp.sleeve_top_z),
        )
    lf, lb = shape.path_len(shape.z_top, 1.36)
    path = 0.5 * (lf + lb) + (sp.sleeve_top_z - 1.36) + sp.slack
    hem_z = sp.hem_z or (sp.sleeve_top_z - path)
    return replace(sp, neck_z=neck_z, shoulder=shoulder, waist_x=waist_x, hem_z=hem_z)


# ───────────────────────── 紙樣 ─────────────────────────

def gauze_segments(sp: GauzeSpec, front: bool) -> list[Segment]:
    """
    紗袍紙樣（長垂闊袖＋俐落交領 V 口）：
      - 袖口 cuff_L 整條完全敞開（深 cuff_drop ≈ 40 cm，絕不收口成泡泡袖）；
      - 袖底 bag_L 由腋下經上臂貼順過渡，自手肘起大幅垂落至前臂中段最深 D，順接完全開放的袖口下角；
      - 前領口拆成左右兩段獨立弧線在 v_apex 俐落交會，避免單段 Catmull-Rom 尖角過沖鋸齒。
    """
    top = sp.sleeve_top_z
    D = sp.sleeve_depth
    cd = sp.cuff_drop
    cx = sp.cuff_x
    ax, az = sp.armpit
    hx, hz = sp.waist_x, sp.hem_z
    side_mid = (hx + 0.4 * (ax - hx), hz + 0.5 * (az - hz))
    L = [
        Segment('top_L', [(sp.neck_x, sp.neck_z), *sp.shoulder, (cx, top)], True),
        Segment('cuff_L', [(cx, top), (cx, top - cd)], False),
        # 由全開袖口下角平滑加深至前臂中段最深處，再由手肘起大幅弧線收往腋下（似一大片長垂紗簾）
        Segment('bag_L', [
            (cx, top - cd),
            (cx - 0.06, top - (0.42 * cd + 0.58 * D)),
            (cx - 0.14, top - D),
            (cx - 0.22, top - 0.95 * D),
            (0.36, top - 0.74 * D),
            (0.30, 0.96),
            (0.26, 1.07),
            (ax, az),
        ], True),
        Segment('side_L', [(ax, az), side_mid, (hx, hz)], True),
    ]
    hem = Segment('hem', [(hx, hz), (-hx, hz)], False)
    R = [garment.mirror(s, s.name.replace('_L', '_R')) for s in reversed(L)]
    nx, nz = sp.neck_x, sp.neck_z
    if front:
        vx, vz = sp.v_apex
        # 拆成左右兩段乾淨平順弧線在 v_apex 相交，領口邊緣零鋸齒
        neck_segs = [
            Segment('neck_R', [
                (-nx, nz),
                (-nx * 0.72 + vx * 0.28, nz * 0.72 + vz * 0.28 - 0.008),
                (-nx * 0.34 + vx * 0.66, nz * 0.34 + vz * 0.66 - 0.005),
                (vx, vz),
            ], False),
            Segment('neck_L', [
                (vx, vz),
                (vx * 0.66 + nx * 0.34, vz * 0.66 + nz * 0.34 - 0.005),
                (vx * 0.28 + nx * 0.72, vz * 0.28 + nz * 0.72 - 0.008),
                (nx, nz),
            ], False),
        ]
    else:
        neck_segs = [
            Segment('neck', [(-nx, nz), (-nx * 0.5, nz - 0.012), (0, nz - 0.016), (nx * 0.5, nz - 0.012), (nx, nz)], False)
        ]
    return [*L, hem, *R, *neck_segs]


# ───────────────────────── 上身＋闊袖：布料模擬 ─────────────────────────

def _pin_to_arms_gauze(obj: bpy.types.Object, arm: bpy.types.Object) -> None:
    """
    紗袍專用 T→A 釘選（不改 garment.py，在此自寫版本）：
      - 解決 garment.pin_to_arms 兩個對長垂大廣袖不利的行為：
        1. 原版 best 上限 0.40 m，超過 40 cm 深的袖底會被錯分到 spine_03；此處放大袖區上限至 1.0 m；
        2. 原版不釘 hand 根部，全開袖口頂端會從手腕滑縮回手肘捲起；此處把 hand 根部前 35% 的袖頂也釘上，
           讓全開袖口穩穩跟隨手腕到位，袖底垂簾依然 100% 自由垂落。
    """
    scn = bpy.context.scene
    scn.frame_set(1)
    bones = {b.name: b for b in arm.data.bones}
    pose = {pb.name: pb.matrix.copy() for pb in arm.pose.bones}
    P = _read_pts(obj)
    n = len(P)
    owner = np.array(['spine_03'] * n, dtype=object)
    # 軀幹附近（|x| <= 0.23）保持 0.35 上限；袖區（|x| > 0.23）放大至 1.0 確保深達 62 cm 的袖底仍歸手臂骨
    best = np.where(np.abs(P[:, 0]) > 0.23, 1.0, 0.35)
    pin = np.zeros(n)
    for side in ('l', 'r'):
        for bn in (f'upperarm_{side}', f'lowerarm_{side}', f'hand_{side}'):
            M = pose[bn]
            a = np.array(M.translation)
            b = np.array(M @ Vector((0, bones[bn].length, 0)))
            d, t = garment._seg_dist(P, a, b)
            take = d < best
            owner[take] = bn
            best[take] = d[take]
            axis_z = a[2] + (b[2] - a[2]) * t
            if bn != f'hand_{side}':
                on_top = (d < 0.082) & (P[:, 2] > axis_z + 0.005)
                pin = np.maximum(pin, on_top * kit.smoothstep(0.082, 0.060, d))
            else:
                # 釘住手腕處（hand 根部 35%）的袖口上緣，杜絕袖口滑縮捲起
                on_wrist = (t < 0.38) & (d < 0.075) & (P[:, 2] > axis_z + 0.004)
                pin = np.maximum(pin, on_wrist * kit.smoothstep(0.075, 0.052, d))
    neck = kit.smoothstep(0.11, 0.075, np.abs(P[:, 0])) * kit.smoothstep(1.33, 1.37, P[:, 2])
    pin = np.maximum(pin, neck * 0.55)
    base = np.empty_like(P)
    for i in range(n):
        bn = owner[i]
        M = bones[bn].matrix_local @ pose[bn].inverted()
        base[i] = M @ Vector(P[i])
    for v, p in zip(obj.data.vertices, base):
        v.co = p
    obj.data.update()
    groups = {}
    for i in range(n):
        bn = owner[i]
        if bn not in groups:
            groups[bn] = obj.vertex_groups.new(name=bn)
        groups[bn].add([i], 1.0, 'REPLACE')
    vg = obj.vertex_groups.new(name='pin')
    for i in np.nonzero(pin > 0)[0]:
        vg.add([int(i)], float(pin[i]), 'REPLACE')
    md = obj.modifiers.new('rig', 'ARMATURE')
    md.object = arm
    print(f'    紗袖釘選點 {int((pin > 0).sum())} 個')


def _arm_top_pins(P: np.ndarray, arm: bpy.types.Object) -> np.ndarray:
    """A 字（綁定姿勢）下，貼在上臂／前臂／手腕根部上緣的袖頂頂點 → 釘選權重（不扯住下方闊袖垂簾）"""
    bones = arm.data.bones
    pin = np.zeros(len(P))
    for side in ('l', 'r'):
        for bn in (f'upperarm_{side}', f'lowerarm_{side}', f'hand_{side}'):
            b = bones[bn]
            a = np.array(b.head_local, dtype=np.float64)
            t = np.array(b.tail_local, dtype=np.float64)
            d, tt = garment._seg_dist(P, a, t)
            axis_z = a[2] + (t[2] - a[2]) * tt
            if bn != f'hand_{side}':
                on_top = (d < 0.078) & (P[:, 2] > axis_z + 0.008)
                pin = np.maximum(pin, on_top * kit.smoothstep(0.078, 0.056, d))
            else:
                on_wrist = (tt < 0.35) & (d < 0.072) & (P[:, 2] > axis_z + 0.005)
                pin = np.maximum(pin, on_wrist * kit.smoothstep(0.072, 0.050, d))
    return pin


def _push_out_near(obj: bpy.types.Object, other: bpy.types.Object, gap: float, reach: float = 0.03) -> int:
    """
    與 garment.push_out 同理，但只處理 other 表面 reach 以內的頂點。
    內層衣物（中衣、內裙）是有邊緣的開口殼：離它很遠的頂點（例如胸口上方）若也套用，
    最近點會落在殼的邊緣、法線是橫的，頂點會被誤拉到邊緣上。
    """
    tree = BVHTree.FromObject(other, bpy.context.evaluated_depsgraph_get())
    moved = 0
    for v in obj.data.vertices:
        loc, nrm, _i, _d = tree.find_nearest(v.co, reach)
        if loc is None:
            continue
        if (v.co - loc).dot(nrm) < gap:
            v.co = loc + nrm * gap
            moved += 1
    obj.data.update()
    return moved


def _read_pts(obj: bpy.types.Object) -> np.ndarray:
    me = obj.data
    a = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', a)
    return a.reshape(-1, 3).astype(np.float64)


def _read_attr(obj: bpy.types.Object, name: str) -> np.ndarray:
    me = obj.data
    a = np.zeros(len(me.vertices), np.float32)
    me.attributes[name].data.foreach_get('value', a)
    return a


def _cinch(obj: bpy.types.Object, body: bpy.types.Object, arm: bpy.types.Object, sp: GauzeSpec,
           shape: skirt.SkirtShape, f_pull: int = 30, f_end: int = 125) -> None:
    """
    第三段：收腰＋低摩擦垂落。
      - 身片下緣一帶（紙樣 pz ∈ [hem_z, hem_z + band_h]，不含袖）以形狀鍵逐格拉到
        「內裙外包絡（含直褶峰）+ 最內層紗擺間距」的圈上並釘住；
      - 只輕釘後頸一小段與袖頂上緣，不再把整個肩線釘死在半空，讓肩領自然貼服斜肩；
      - 身體碰撞摩擦降至 0.3、布料彎曲剛度極低，令全開闊袖自然下垂如簾。
    """
    n = len(obj.data.vertices)
    P = _read_pts(obj)
    px = _read_attr(obj, 'px')
    pz = _read_attr(obj, 'pz')
    pn = _read_attr(obj, 'panel')
    band = (pz <= sp.hem_z + sp.band_h + 1e-6) & (np.abs(px) < 0.26)
    z_t = shape.z_top + (pz - sp.hem_z)              # 紙樣高度 → 世界目標高度（線性，不縱向壓縮）
    cyv = shape.center(z_t)
    th = np.mod(np.arctan2(P[:, 0], -(P[:, 1] - cyv)), 2 * math.pi)
    gap = sp.layers[0].gap0
    T = shape.outer_point(z_t, th) + shape.normal_h(z_t, th) * gap
    # 形狀鍵：Basis = 現狀；cinch = 腰帶點移到目標（釘選目標隨形狀鍵動畫逐格收緊）
    obj.shape_key_add(name='Basis')
    sk = obj.shape_key_add(name='cinch')
    for i in np.nonzero(band)[0]:
        sk.data[int(i)].co = Vector(T[i])
    sk.value = 0.0
    sk.keyframe_insert('value', frame=1)
    sk.value = 1.0
    sk.keyframe_insert('value', frame=f_pull)
    pin = band.astype(np.float64)
    # 只釘後頸中心一小圈防整件衣向下滑，放開前肩讓它自然貼住肩膀弧線
    back_neck = ((pn > 0.5) & (pz > sp.neck_z - 0.032) & (np.abs(px) < 0.075)).astype(np.float64) * 0.85
    pin = np.maximum(pin, back_neck)
    pin = np.maximum(pin, _arm_top_pins(P, arm))
    vg = obj.vertex_groups.new(name='pin')
    for i in np.nonzero(pin > 0)[0]:
        vg.add([int(i)], float(pin[i]), 'REPLACE')
    body.collision.cloth_friction = 0.3
    cl = garment.cloth_modifier(obj, f_end, compression=1.0, bending=0.025, shear=1.5,
                                mass=0.025, air_damping=0.6, damping=1.8, friction=0.4, self_friction=0.6)
    cl.settings.vertex_group_mass = 'pin'
    cl.settings.pin_stiffness = 14.0
    out = garment.simulate(obj, f_end, '外紗第三段（收腰＋低摩擦垂落）')
    obj.shape_key_clear()
    garment.freeze(obj, out)
    obj.vertex_groups.clear()
    moved = np.linalg.norm(T[band] - P[band], axis=1)
    print(f'    收腰：{int(band.sum())} 點，平均移動 {moved.mean() * 100:.1f} cm，最大 {moved.max() * 100:.1f} cm；'
          f'釘選 {int((pin > 0).sum())} / {n} 點')


def _sim_upper(body: bpy.types.Object, arm: bpy.types.Object, sp: GauzeSpec, shape: skirt.SkirtShape,
               colliders: list[tuple[bpy.types.Object, float]]) -> dict:
    """上身＋長垂闊袖：三段模擬，回傳頂點、面、UV（每 loop）、紙樣座標、飾邊距離等陣列"""
    from scipy.spatial import cKDTree
    f_sew, f_on, f1_end = 30, 42, 55
    f_down0, f_down1, f2_end = 4, 60, 90
    fp = garment.triangulate('front', gauze_segments(sp, True), sp.h)
    bp = garment.triangulate('back', gauze_segments(sp, False), sp.h)
    nf = len(fp.verts)
    V2 = np.vstack([fp.verts, bp.verts])
    V3 = np.zeros((len(V2), 3))
    V3[:, 0] = V2[:, 0]
    V3[:, 2] = V2[:, 1]
    V3[:nf, 1] = -0.20
    V3[nf:, 1] = 0.16
    # 計算每個頂點到「袖口開口邊界」與「交領領口邊界」的 2D 紙樣距離（供預覽 4 mm 金邊使用）
    f_trim_idx = sorted(set(fp.seg_verts['cuff_L'] + fp.seg_verts['cuff_R']
                            + fp.seg_verts['neck_L'] + fp.seg_verts['neck_R']))
    b_trim_idx = sorted(set(bp.seg_verts['cuff_L'] + bp.seg_verts['cuff_R'] + bp.seg_verts['neck']))
    df_trim, _ = cKDTree(fp.verts[f_trim_idx]).query(fp.verts)
    db_trim, _ = cKDTree(bp.verts[b_trim_idx]).query(bp.verts)
    trim_d = np.concatenate([df_trim, db_trim]).astype(np.float32)

    # 外側法線：前片（x = X, z = Z）本來朝 −y；後片反轉才朝 +y
    faces = [[int(i) for i in t] for t in fp.tris] + [[int(i) for i in (t + nf)[::-1]] for t in bp.tris]
    pairs: list[tuple[int, int]] = []
    for sg in gauze_segments(sp, True):
        if sg.sewn:
            a, b = fp.seg_verts[sg.name], bp.seg_verts[sg.name]
            assert len(a) == len(b), (sg.name, len(a), len(b))
            pairs += [(i, j + nf) for i, j in zip(a, b)]
    me = bpy.data.meshes.new('GauzeUpper')
    me.from_pydata(V3.tolist(), pairs, faces)
    me.update()
    obj = kit.link(bpy.data.objects.new('GauzeUpper', me))
    for name, vals in (('px', V2[:, 0]), ('pz', V2[:, 1]),
                       ('panel', np.r_[np.zeros(nf), np.ones(len(bp.verts))]), ('trim_d', trim_d)):
        at = me.attributes.new(name, 'FLOAT', 'POINT')
        at.data.foreach_set('value', vals.astype(np.float32))
    uv = V2.copy()
    uv[nf:, 0] += 1.5
    me.uv_layers.new(name='UVMap')
    me.uv_layers[0].data.foreach_set('uv', np.array([uv[lp.vertex_index] for lp in me.loops], np.float32).ravel())
    print(f'    外紗上身紙樣：前片 {len(fp.verts)} 點、後片 {len(bp.verts)} 點、{len(faces)} 面；'
          f'腰寬 {sp.waist_x:.3f}、下襬紙樣高 {sp.hem_z:.3f}、領高 {sp.neck_z:.3f}')

    body.modifiers.new('collision', 'COLLISION')
    body.collision.thickness_outer = sp.thick
    body.collision.thickness_inner = 0.02
    body.collision.cloth_friction = 6.0
    body.collision.damping = 0.6

    # ── 第一段：T 字縫合（前 30 格無重力，縫好後開重力）──
    garment.tpose_keys(arm, 1, f1_end, f1_end + 1)
    cl = garment.cloth_modifier(obj, f1_end)
    s = cl.settings
    s.use_sewing_springs = True
    s.sewing_force_max = 6.0
    ew = s.effector_weights
    ew.gravity = 0.0
    ew.keyframe_insert('gravity', frame=1)
    ew.keyframe_insert('gravity', frame=f_sew)
    ew.gravity = 1.0
    ew.keyframe_insert('gravity', frame=f_on)
    P = garment.simulate(obj, f1_end, '外紗第一段（縫合）')
    garment.freeze(obj, P)

    # ── 焊接縫邊（縫合彈簧力有上限，放臂時會被扯開，所以縫好後把對應頂點真正合併）──
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    for e in [e for e in bm.edges if not e.link_faces]:
        bm.edges.remove(e)
    targetmap = {}
    for i, j in pairs:
        vi, vj = bm.verts[i], bm.verts[j]
        if vi is vj or vj in targetmap:
            continue
        vi.co = (vi.co + vj.co) / 2
        targetmap[vj] = vi
    bmesh.ops.weld_verts(bm, targetmap=targetmap)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    obj.vertex_groups.clear()

    # ── 第二段：手臂 T → A（低摩擦放臂＋手腕袖頂釘選，讓闊袖垂簾自然向下滑展不卡成泡泡袖）──
    arm.animation_data_clear()
    garment.tpose_keys(arm, 1, f_down0, f_down1)
    _pin_to_arms_gauze(obj, arm)
    body.collision.cloth_friction = 1.2
    cl = garment.cloth_modifier(obj, f2_end, compression=3.0, bending=0.06, shear=2.5,
                                mass=0.025, air_damping=1.0, damping=3.0, friction=1.2, self_friction=1.0)
    cl.settings.vertex_group_mass = 'pin'
    cl.settings.pin_stiffness = 6.0
    P = garment.simulate(obj, f2_end, '外紗第二段（放下手臂）')
    garment.freeze(obj, P)
    obj.vertex_groups.clear()
    arm.animation_data_clear()
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
    bpy.context.scene.frame_set(1)

    # ── 第三段：收腰＋低摩擦自然垂落（加入內裙低摩擦碰撞，防長垂闊袖內緣垂進內裙裡）──
    extra_col: list[bpy.types.Object] = []
    for o, _gap in colliders:
        if o.name == 'InnerSkirt':
            o.modifiers.new('collision', 'COLLISION')
            o.collision.thickness_outer = 0.008
            o.collision.thickness_inner = 0.02
            o.collision.cloth_friction = 0.3
            extra_col.append(o)
    _cinch(obj, body, arm, sp, shape)
    for o in extra_col:
        o.modifiers.remove(o.modifiers['collision'])
    body.modifiers.remove(body.modifiers['collision'])
    garment.relax(obj, iters=3, lam=0.4)
    garment.push_out(obj, body, 0.008)
    for o, gap in colliders:
        n_moved = _push_out_near(obj, o, gap)
        print(f'    推出 {o.name}：{n_moved} 點')

    me = obj.data
    Pf = _read_pts(obj)
    F = [list(p.vertices) for p in me.polygons]
    UV = np.zeros(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get('uv', UV)
    px, pz, pn, td = (_read_attr(obj, k) for k in ('px', 'pz', 'panel', 'trim_d'))
    mesh = obj.data
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(mesh)
    return {'P': Pf, 'F': F, 'UV': UV.reshape(-1, 2), 'pattern': np.stack([px, pz], 1),
            'panel': pn.astype(np.int8), 'trim_d': td.astype(np.float32)}


# ───────────────────────── 3 層紗擺（長片倒 V 開襟＋兩側燕尾斜尖） ─────────────────────────

def _build_layer(shape: skirt.SkirtShape, ls: LayerSpec, n_rows: int | None = None) -> dict:
    """
    一層長片紗擺（全部由腰封裙頭 z_top 開始垂落）：
      - 前中倒 V 開襟：在裙頭近前中線合攏（半開 6 mm），向下逐漸張開，精準通過 (z=0.80, open80) 與 (z=0.50, open50)；
      - 下襬線為斜弧＋兩側燕尾尖角（絕不水平）：前襟邊高 → 斜墜至兩側尖角最低 → 再斜回後中；
      - 基準面取自內裙含直褶外包絡 shape.outer_point() 再向外偏移，加上各層錯開相位的柔和縱向波浪
        （純向外推 0..2·amp，振幅由腰下 0 漸增至下襬 amp），保證層間與內裙 3D 淨空穩定 ≥ 8 mm；
      - 同步計算每個頂點到下襬與前襟邊界的最短 3D 弧長 trim_d（供預覽繪製 4 mm 細金邊）。
    """
    z_top = shape.z_top
    if n_rows is None:
        n_rows = {1: 16, 2: 14, 3: 12}.get(ls.rank, 14)

    def tt(z):
        return np.clip((z_top - z) / max(z_top - 0.12, 0.1), 0.0, 1.2)

    def off(z):
        return ls.gap0 + ls.flare * tt(z)

    def x_open_fn(z: float) -> float:
        """倒 V 開襟半寬：裙頭近中線 → z=0.80 精準 open80 → z=0.50 精準 open50 → 向下續張"""
        if z >= 0.80:
            t = np.clip((z_top - z) / max(z_top - 0.80, 1e-4), 0.0, 1.0)
            return float(0.006 + (ls.open80 - 0.006) * t)
        return float(ls.open80 + (ls.open50 - ls.open80) * (0.80 - z) / 0.30)

    # 預先建立「高度 z → 對應開襟半寬的前襟角 θ_open(z)」查表，確保任意高度皆精準對齊倒 V 線
    z_lut = np.linspace(0.15, z_top, 96)
    th_lut = np.zeros_like(z_lut)
    ths_probe = np.linspace(0.01, 1.48, 360)
    for i, zv in enumerate(z_lut):
        xo = x_open_fn(float(zv))
        pts = shape.outer_point(float(zv), ths_probe) + shape.normal_h(float(zv), ths_probe) * off(float(zv))
        ok = pts[:, 0] >= xo
        if not ok.any():
            th_lut[i] = 1.35
        else:
            k = max(int(np.argmax(ok)), 1)
            x0, x1 = pts[k - 1, 0], pts[k, 0]
            th_lut[i] = float(ths_probe[k - 1] + (ths_probe[k] - ths_probe[k - 1]) * (xo - x0) / max(x1 - x0, 1e-9))

    th_t = math.radians(ls.tip_deg)
    # 加細圓周取樣（半圈 34 欄、整圈 67 欄），令每道波浪約 6–7 段，下襬波浪起伏圓順不折角；
    # 並在左／右前襟邊（f=0.015）插入密邊帶，令 4–5 mm 金邊均勻銳利
    f_col = np.concatenate([[0.0, 0.015], np.linspace(0.055, 1.0, 17)])
    n1 = len(f_col)
    g_col = np.linspace(0.0, 1.0, 16)[1:]      # 尖角後 → 後中 (1)
    # 下襬高度（左半，由前襟邊 → 尖角 → 後中）：微凹斜弧突顯燕尾斜尖，後中自然柔順交會
    zh_front_side = ls.hem_front + (ls.hem_tip - ls.hem_front) * (0.78 * f_col + 0.22 * (f_col ** 1.6))
    zh_side_back = ls.hem_tip + (ls.hem_back - ls.hem_tip) * (0.68 * g_col + 0.32 * np.sin(0.5 * math.pi * g_col))
    zh_half = np.concatenate([zh_front_side, zh_side_back])
    # 鏡像組成整片（左前襟 → 左尖 → 後中 → 右尖 → 右前襟）
    zh = np.concatenate([zh_half, zh_half[-2::-1]])
    nc = len(zh)
    mid_c = len(zh_half) - 1                   # 後中欄索引

    # 在下襬最底插入一條近邊密帶（u=0.988），令 4–5 mm 金邊沿整條斜下襬均勻銳利
    u = np.concatenate([np.linspace(0.0, 0.96, n_rows - 1), [0.988, 1.0]])
    n_rows = len(u)
    Z = z_top + (zh[None, :] - z_top) * u[:, None]
    # 每個格點依自身高度查詢對應前襟角 θ_o(Z)，使整條前襟邊嚴格貼合倒 V 開襟曲線
    S = np.zeros_like(Z)
    th_o_mat = np.interp(Z, z_lut, th_lut)
    for r in range(n_rows):
        # 左半：前襟 → 左側尖角 → 後中
        s_front = th_o_mat[r, :n1] + (th_t - th_o_mat[r, :n1]) * f_col
        s_back = th_t + (math.pi - th_t) * g_col
        s_left = np.concatenate([s_front, s_back])
        # 右半：後中 → 右側尖角 → 右前襟（與左半嚴格對稱）
        S[r, :mid_c + 1] = s_left
        S[r, mid_c + 1:] = 2 * math.pi - s_left[-2::-1]

    # 柔和縱向波浪：由腰下（u=0）振幅 0 依 u² 漸增至下襬振幅 ls.amp，純向外推 (1 + sin) ∈ [0, 2·amp]；
    # 偶對稱 cos(M·(S - π) + phase) 保持左右大致對稱又帶自然微錯落（用 |S - π| 讓左右對稱且後中無接縫）
    env = (u[:, None] ** 2.0)
    wave_arg = ls.waves * np.abs(S - math.pi) + ls.phase
    ripple = ls.amp * env * (1.0 + np.cos(wave_arg))
    P3 = shape.outer_point(Z, S) + shape.normal_h(Z, S) * (off(Z) + ripple)[..., None]

    # 計算每個頂點到下襬（最後一列）與左右前襟邊（首尾欄）的最短 3D 弧長，用於預覽 4 mm 金色細邊
    d_hem = np.zeros((n_rows, nc), dtype=np.float64)
    for r in range(n_rows - 2, -1, -1):
        d_hem[r] = d_hem[r + 1] + np.linalg.norm(P3[r] - P3[r + 1], axis=1)
    d_left = np.zeros((n_rows, nc), dtype=np.float64)
    for c in range(1, nc):
        d_left[:, c] = d_left[:, c - 1] + np.linalg.norm(P3[:, c] - P3[:, c - 1], axis=1)
    d_right = np.zeros((n_rows, nc), dtype=np.float64)
    for c in range(nc - 2, -1, -1):
        d_right[:, c] = d_right[:, c + 1] + np.linalg.norm(P3[:, c] - P3[:, c + 1], axis=1)
    trim_d = np.minimum(d_hem, np.minimum(d_left, d_right)).reshape(-1).astype(np.float32)

    uv = np.stack([3.2 + 1.2 * (ls.rank - 1) + 0.25 * (S - math.pi), Z], -1).reshape(-1, 2)
    faces = []
    for r in range(n_rows - 1):
        for c in range(nc - 1):
            a = r * nc + c
            b = a + 1
            # (上左, 下左, 下右, 上右)：法線朝外
            faces.append([a, a + nc, b + nc, b])
    return {'P': P3.reshape(-1, 3), 'faces': faces, 'uv': uv, 'trim_d': trim_d,
            'nr': n_rows, 'nc': nc, 'tip_c': n1 - 1, 'th_o': float(np.interp(0.5, z_lut, th_lut)),
            'amp': ls.amp, 'waves': ls.waves, 'phase': ls.phase}


# ───────────────────────── 組裝、快取 ─────────────────────────

@dataclass
class GauzeResult:
    obj: bpy.types.Object
    face_layer: np.ndarray    # 每面所屬層：0 上身＋闊袖、1 最內長擺、2 中層、3 最外短層（面序即由內向外）
    vert_layer: np.ndarray    # 每頂點所屬層
    pattern: np.ndarray       # 上身頂點的紙樣座標 (x, z)；擺層為 (θ, z)
    panel: np.ndarray         # 上身：0 前片、1 後片；擺層：−1
    meta: dict                # 擺層頂點區間（start/nr/nc/tip_c）、模擬秒數、解析後的紙樣數字
    cached: bool


def gauze_key(body: bpy.types.Object, sp: GauzeSpec) -> str:
    """快取鍵：本檔與 skirt.py 原始碼 + 布料相關 garment 函數 + 紙樣參數 + 身體（z < 1.40，改臉不影響）"""
    fns = (garment.triangulate, garment.catmull, garment.cloth_modifier, garment.simulate, garment.freeze,
           garment.pin_to_arms, garment.tpose_keys, garment.relax, garment.push_out, garment._seg_dist,
           attire._vertex_normals, attire._smooth_field, attire._mesh, kit.smoothstep)
    h = hashlib.sha1()
    h.update(inspect.getsource(sys.modules[__name__]).encode())
    h.update(inspect.getsource(skirt).encode())
    h.update(''.join(inspect.getsource(f) for f in fns).encode())
    h.update(repr(sp).encode())
    P = skirt.body_verts(body)
    h.update(np.round(P[P[:, 2] < 1.40] * 1e4).astype(np.int32).tobytes())
    return h.hexdigest()[:12]


def _assemble(upper: dict, layers: list[dict], meta: dict) -> dict:
    """上身＋各層合成同一組陣列（面序：上身、最內層 → 最外層）"""
    P = [upper['P']]
    F = [list(f) for f in upper['F']]
    UVL = [upper['UV']]
    flayer = [0] * len(upper['F'])
    vlayer = [np.zeros(len(upper['P']), np.int8)]
    pattern = [upper['pattern']]
    panel = [upper['panel']]
    trim_d = [upper['trim_d']]
    off = len(upper['P'])
    meta['layers'] = []
    for k, ly in enumerate(layers, start=1):
        n = len(ly['P'])
        P.append(ly['P'])
        for f in ly['faces']:
            F.append([i + off for i in f])
            UVL.append(ly['uv'][f])
        flayer += [k] * len(ly['faces'])
        vlayer.append(np.full(n, k, np.int8))
        pattern.append(np.stack([np.zeros(n), ly['P'][:, 2]], 1))
        panel.append(np.full(n, -1, np.int8))
        trim_d.append(ly['trim_d'])
        meta['layers'].append({'start': off, 'nr': ly['nr'], 'nc': ly['nc'], 'tip_c': ly['tip_c'],
                               'th_o': ly['th_o'], 'amp': ly['amp'], 'waves': ly['waves'], 'phase': ly['phase']})
        off += n
    return {'P': np.vstack(P).astype(np.float32), 'F': F, 'UV': np.vstack(UVL).astype(np.float32),
            'flayer': np.asarray(flayer, np.int8), 'vlayer': np.concatenate(vlayer),
            'pattern': np.vstack(pattern).astype(np.float32), 'panel': np.concatenate(panel),
            'trim_d': np.concatenate(trim_d).astype(np.float32), 'meta': meta}


def _to_object(a: dict, name: str = 'Gauze') -> bpy.types.Object:
    me = bpy.data.meshes.new(name)
    me.from_pydata(a['P'].tolist(), [], a['F'])
    me.update()
    layer = me.uv_layers.new(name='UVMap')
    assert len(me.loops) == len(a['UV']), (len(me.loops), len(a['UV']))
    layer.data.foreach_set('uv', a['UV'].astype(np.float32).ravel())
    at = me.attributes.new('layer', 'INT', 'FACE')
    at.data.foreach_set('value', a['flayer'].astype(np.int32))
    at = me.attributes.new('vlayer', 'INT', 'POINT')
    at.data.foreach_set('value', a['vlayer'].astype(np.int32))
    at = me.attributes.new('trim_d', 'FLOAT', 'POINT')
    at.data.foreach_set('value', a['trim_d'].astype(np.float32))
    for p in me.polygons:
        p.use_smooth = True
    return kit.link(bpy.data.objects.new(name, me))


def _save(a: dict, path: Path) -> None:
    F = np.full((len(a['F']), 4), -1, np.int32)
    for i, f in enumerate(a['F']):
        F[i, :len(f)] = f
    np.savez_compressed(path, P=a['P'], F=F, UV=a['UV'], flayer=a['flayer'], vlayer=a['vlayer'],
                        pattern=a['pattern'], panel=a['panel'], trim_d=a['trim_d'],
                        meta=np.array(json.dumps(a['meta'])))


def _load(path: Path) -> dict:
    d = np.load(path)
    F = [[int(i) for i in row if i >= 0] for row in d['F']]
    trim_d = d['trim_d'] if 'trim_d' in d else np.ones(len(d['P']), np.float32)
    return {'P': d['P'], 'F': F, 'UV': d['UV'], 'flayer': d['flayer'], 'vlayer': d['vlayer'],
            'pattern': d['pattern'], 'panel': d['panel'], 'trim_d': trim_d, 'meta': json.loads(str(d['meta']))}


def build_gauze(body: bpy.types.Object, arm: bpy.types.Object, shape: skirt.SkirtShape,
                colliders: list[tuple[bpy.types.Object, float]] | None = None,
                sp: GauzeSpec | None = None) -> GauzeResult:
    """
    建外層紗袍（單一物件，面序由內向外）。colliders：[(內層物件, 最小間距)]，模擬後把上身頂點推到它們外面
    （例如 [(中衣, 0.006), (內裙, 0.007)]）；它們的幾何由 skirt.py 決定，所以 skirt.py 改動也會令快取失效。
    """
    sp0 = sp or GauzeSpec()
    key = gauze_key(body, sp0)
    path = CACHE / f'gauze_{key}.npz'
    if path.exists():
        print(f'  外紗：讀快取 {path.name}')
        a = _load(path)
        return _result(a, True)
    path.parent.mkdir(parents=True, exist_ok=True)
    shape = shape.smoothed()      # 紗擺與收腰目標都用較平滑的外層基準面（見 SkirtShape.smoothed）
    spr = resolve(sp0, shape)
    t0 = time.time()
    print(f'  外紗：布料模擬（上身＋闊袖）＋參數化 3 層紗擺；快取鍵 {key}')
    upper = _sim_upper(body, arm, spr, shape, list(colliders or []))
    sim_s = time.time() - t0
    layers = [_build_layer(shape, ls) for ls in spr.layers]
    meta = {'sim_seconds': round(sim_s, 1), 'waist_x': spr.waist_x, 'hem_z': spr.hem_z, 'key': key,
            'upper_verts': int(len(upper['P']))}
    a = _assemble(upper, layers, meta)
    _save(a, path)
    print(f'  外紗完成：模擬 {sim_s:.0f}s，已寫入 {path.name}')
    return _result(a, False)


def _result(a: dict, cached: bool) -> GauzeResult:
    obj = _to_object(a)
    return GauzeResult(obj, a['flayer'], a['vlayer'], a['pattern'], a['panel'], a['meta'], cached)
