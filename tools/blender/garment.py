"""
漢服外袍：按真實裁片（十字型平面結構）做布料模擬。

做法（與服裝軟體相同的流程，只是全部用腳本）：
  1. 2D 紙樣：前片、後片各一，袖與衣身一體（漢服通袖裁法），袖底為圓袂、袖口上段開口；
     前片領口為交領右衽的 V 字，後片為淺圓領。腋下到臀部縫合，臀部以下兩側開衩。
  2. 約束 Delaunay 三角化（邊界固定、內部六角格點），三角形接近正三角形，布料各向同性。
  3. 身體先擺成 T 字，前後片平放在身體前後，縫合彈簧把對應邊拉合（重力先關）；
     縫好後開重力，再把手臂動畫放回 A 字（綁定姿勢），布料隨之垂墜，最後靜置。
  4. 取最後一格的形狀作為衣服的綁定姿勢網格；UV = 紙樣座標（布紋方向正確，方便畫下襬漸層與緣邊）。

單位：公尺；Blender 座標（z 向上、臉朝 −y、角色左方 = +x）。
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt
from shapely.geometry import Point, Polygon

import kit


# ───────────────────────── 曲線 ─────────────────────────

def catmull(ctrl: list[tuple[float, float]], h: float) -> np.ndarray:
    """Catmull-Rom 過控制點，再按弧長等距取樣（間距 ≈ h，含兩端點）"""
    P = np.asarray(ctrl, dtype=np.float64)
    if len(P) == 2:
        dense = np.linspace(P[0], P[1], 64)
    else:
        ext = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
        out = []
        for i in range(1, len(ext) - 2):
            p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
            for t in np.linspace(0, 1, 32, endpoint=False):
                t2, t3 = t * t, t * t * t
                out.append(0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
        out.append(P[-1])
        dense = np.asarray(out)
    seg = np.linalg.norm(np.diff(dense, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    n = max(1, int(round(s[-1] / h)))
    st = np.linspace(0, s[-1], n + 1)
    return np.stack([np.interp(st, s, dense[:, 0]), np.interp(st, s, dense[:, 1])], 1)


# ───────────────────────── 紙樣 ─────────────────────────

@dataclass
class Segment:
    name: str
    ctrl: list[tuple[float, float]]
    sewn: bool


@dataclass
class Panel:
    """一片布：2D 頂點、三角形、各邊段的頂點索引（依邊界走向排列）"""
    name: str
    verts: np.ndarray
    tris: np.ndarray
    seg_verts: dict[str, list[int]] = field(default_factory=dict)


def mirror(seg: Segment, name: str) -> Segment:
    return Segment(name, [(-x, z) for x, z in reversed(seg.ctrl)], seg.sewn)


def triangulate(name: str, segs: list[Segment], h: float) -> Panel:
    # 邊界：逐段取樣（相鄰段共用端點）
    bpts: list[np.ndarray] = []
    seg_idx: dict[str, list[int]] = {}
    for s in segs:
        pts = catmull(s.ctrl, h)
        start = len(bpts)
        idx = []
        for k, p in enumerate(pts):
            if k == 0 and bpts and np.linalg.norm(bpts[-1] - p) < 1e-9:
                idx.append(len(bpts) - 1)
                continue
            bpts.append(p)
            idx.append(len(bpts) - 1)
        seg_idx[s.name] = idx
        del start
    # 閉合：最後一點與第一點相同則合併
    if np.linalg.norm(bpts[-1] - bpts[0]) < 1e-9:
        last = len(bpts) - 1
        bpts.pop()
        for k in seg_idx:
            seg_idx[k] = [0 if i == last else i for i in seg_idx[k]]
    B = np.asarray(bpts)
    poly = Polygon(B)
    # 內部六角格點（離邊界至少 0.55h）
    xmin, zmin, xmax, zmax = poly.bounds
    inner = []
    row = 0
    z = zmin
    ring = poly.exterior
    while z <= zmax:
        x0 = xmin + (h / 2 if row % 2 else 0)
        for x in np.arange(x0, xmax, h):
            p = Point(x, z)
            if poly.contains(p) and ring.distance(p) > 0.55 * h:
                inner.append((x, z))
        z += h * math.sqrt(3) / 2
        row += 1
    allp = [Vector((float(x), float(z))) for x, z in np.vstack([B, np.asarray(inner)])]
    nb = len(B)
    edges = [(i, (i + 1) % nb) for i in range(nb)]
    vo, _eo, fo, orig_v, _oe, _of = delaunay_2d_cdt(allp, edges, [], 0, 1e-7)
    V = np.array([[v.x, v.y] for v in vo])
    tris = []
    for f in fo:
        c = V[f].mean(0)
        if poly.contains(Point(c[0], c[1])):
            tris.append(f)
    # 輸入索引 → 輸出索引
    in2out = {}
    for o, lst in enumerate(orig_v):
        for i in lst:
            in2out[i] = o
    seg_verts = {k: [in2out[i] for i in v] for k, v in seg_idx.items()}
    return Panel(name, V, np.asarray(tris, dtype=np.int64), seg_verts)


# ───────────────────────── 外袍紙樣 ─────────────────────────

@dataclass
class RobeSpec:
    """尺寸（公尺，T 字姿勢下的正面投影座標 X=左右、Z=高度）"""
    neck_x: float = 0.068          # 領口側點（頸寬 0.053 + 鬆量）
    neck_z: float = 1.40
    shoulder: list[tuple[float, float]] = field(default_factory=lambda: [(0.10, 1.392), (0.15, 1.388), (0.22, 1.385)])
    # T 字時袖頂：手臂上緣 1.31–1.335，至少高 4–5cm，否則前後片從手臂兩側合攏時縫線會在手臂「下面」閉合
    sleeve_top_z: float = 1.385
    cuff_x: float = 0.70           # 袖口位置（略過手腕）
    cuff_open: float = 0.20        # 袖口開口高（半周長）
    sleeve_depth: float = 0.50     # 圓袂最深處（由袖頂量）
    armpit: tuple[float, float] = (0.26, 1.15)
    waist_x: float = 0.215                     # 貼合身形的腰身半寬，避免腰下多餘布周長撐成大肚圓筒
    hip: tuple[float, float] = (0.22, 0.86)
    slit: tuple[float, float] = (0.23, 0.62)   # 開衩起點（重映射後約在臀峰下方 z≈0.83，兼顧後片自然垂直落與臀部貼合）
    hem_x: float = 0.32                        # 前片溫和 A 字展開，自然垂落唔前撐
    hem_z: float = -0.165                      # 配合紙樣收腰重映射，令前後片下襬穩定落喺腳踝（z ≈ 0.05–0.06）
    v_apex: tuple[float, float] = (-0.012, 1.215)  # 交領交叉點（略偏穿者右方 = 右衽）


def robe_segments(sp: RobeSpec, front: bool) -> list[Segment]:
    top = sp.sleeve_top_z
    cz = top - sp.cuff_open
    d = top - sp.sleeve_depth
    cx = sp.cuff_x
    ax, az = sp.armpit
    # 後片開衩以下略寬 3cm（配合臀部外凸），令後裙垂直垂落、遮好側衩並平衡前後重心
    hx = sp.hem_x if front else sp.hem_x + 0.03
    slit_ctrl = (
        [sp.slit, (sp.slit[0] + 0.01, 0.36), (hx - 0.02, 0.06), (hx, sp.hem_z)]
        if front else
        [sp.slit, (sp.slit[0] + 0.035, 0.40), (hx - 0.015, 0.08), (hx, sp.hem_z)]
    )
    L = [
        Segment('top_L', [(sp.neck_x, sp.neck_z), *sp.shoulder, (cx, top)], True),
        Segment('cuffO_L', [(cx, top), (cx, cz)], False),
        Segment('cuffS_L', [(cx, cz), (cx, d + 0.13)], True),
        Segment('bag_L', [(cx, d + 0.13), (cx - 0.015, d + 0.05), (cx - 0.06, d + 0.012), (cx - 0.14, d),
                          (cx - 0.23, d + 0.015), (cx - 0.31, d + 0.07), (ax + 0.05, az - 0.12), (ax + 0.01, az - 0.03), (ax, az)], True),
        Segment('side_L', [(ax, az), (sp.waist_x, 1.0), sp.hip, sp.slit], True),
        Segment('slit_L', slit_ctrl, False),
    ]
    hem = Segment('hem', [(hx, sp.hem_z), (-hx, sp.hem_z)], False)
    R = [mirror(s, s.name.replace('_L', '_R')) for s in reversed(L)]
    nx, nz = sp.neck_x, sp.neck_z
    if front:
        vx, vz = sp.v_apex
        neck = Segment('neck', [(-nx, nz), (-nx + 0.006, nz - 0.04), (-nx + 0.022, nz - 0.1), (vx, vz),
                                (vx + 0.035, vz + 0.05), (nx - 0.014, nz - 0.07), (nx - 0.003, nz - 0.025), (nx, nz)], False)
    else:
        neck = Segment('neck', [(-nx, nz), (-nx * 0.5, nz - 0.014), (0, nz - 0.018), (nx * 0.5, nz - 0.014), (nx, nz)], False)
    return [*L, hem, *R, neck]


# ───────────────────────── 姿勢 ─────────────────────────

def tpose_keys(arm: bpy.types.Object, f_t0: int, f_t1: int, f_rest: int) -> None:
    """f_t0..f_t1 為 T 字（手臂水平、前臂伸直），f_rest 回到綁定姿勢（A 字）"""
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='POSE')
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = (1, 0, 0, 0)
    for side, sx in (('l', 1.0), ('r', -1.0)):
        target = Vector((sx, 0, 0))
        for bn in (f'upperarm_{side}', f'lowerarm_{side}', f'hand_{side}'):
            pb = arm.pose.bones[bn]
            bpy.context.view_layer.update()
            M = pb.matrix.copy()
            q = M.to_3x3().col[1].normalized().rotation_difference(target)
            pb.matrix = Matrix.Translation(M.translation) @ (q.to_matrix() @ M.to_3x3()).to_4x4()
            bpy.context.view_layer.update()
    for f in (f_t0, f_t1):
        for pb in arm.pose.bones:
            pb.keyframe_insert('rotation_quaternion', frame=f)
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.keyframe_insert('rotation_quaternion', frame=f_rest)
    bpy.ops.object.mode_set(mode='OBJECT')


# ───────────────────────── 建網格 + 模擬 ─────────────────────────

@dataclass
class SimResult:
    obj: bpy.types.Object
    pattern: np.ndarray     # 每頂點 2D 紙樣座標 (X, Z)；前後片對應縫邊的紙樣座標相同，焊接後仍唯一
    panel: np.ndarray       # 每頂點屬於哪片：0 前、1 後（縫邊上任取其一）


def cloth_modifier(obj: bpy.types.Object, f_end: int, shrink_group: str | None = None,
                   compression: float = 18.0, bending: float = 0.25, shear: float = 8.0,
                   mass: float = 0.02, air_damping: float = 1.5, damping: float = 6.0,
                   friction: float = 6.0, self_friction: float = 4.0) -> bpy.types.ClothModifier:
    cl = obj.modifiers.new('cloth', 'CLOTH')
    s = cl.settings
    s.quality = 10
    # 質量是「每頂點」：8000 頂點 × 0.2kg 會重到把衣服拉長滑落；0.02 約等於整件 1.5kg 的真絲外袍
    s.mass = mass
    s.air_damping = air_damping
    s.tension_stiffness = 18
    s.compression_stiffness = compression
    s.shear_stiffness = shear
    s.bending_stiffness = bending
    s.bending_model = 'ANGULAR'
    s.tension_damping = damping
    s.compression_damping = damping
    s.shear_damping = damping
    if shrink_group:
        s.vertex_group_shrink = shrink_group
    c = cl.collision_settings
    c.distance_min = 0.004
    c.collision_quality = 6
    c.use_self_collision = True
    c.self_distance_min = 0.003
    c.self_friction = self_friction
    c.friction = friction
    cl.point_cache.frame_start = 1
    cl.point_cache.frame_end = f_end
    return cl


def simulate(obj: bpy.types.Object, f_end: int, label: str, on_frame=None) -> np.ndarray:
    """逐格推進模擬，回傳最後一格的頂點位置（世界座標）"""
    import time
    scn = bpy.context.scene
    scn.frame_start, scn.frame_end = 1, f_end
    t0 = time.time()
    for f in range(1, f_end + 1):
        scn.frame_set(f)
        if on_frame is not None:
            on_frame(f, obj)
        if f % 20 == 0 or f == f_end:
            print(f'    {label} {f}/{f_end}  {time.time() - t0:.0f}s', flush=True)
    ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    return np.array([ev.matrix_world @ v.co for v in ev.data.vertices])


def freeze(obj: bpy.types.Object, P: np.ndarray) -> None:
    """模擬結果寫回網格本身，移除布料修改器與其動畫"""
    obj.modifiers.clear()
    obj.animation_data_clear()
    for v, p in zip(obj.data.vertices, P):
        v.co = p
    obj.data.update()


def _seg_dist(p: np.ndarray, a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """點到線段的距離與投影參數 t"""
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - (a + t[:, None] * ab), axis=1), t


def pin_to_arms(obj: bpy.types.Object, arm: bpy.types.Object) -> None:
    """
    把布料（目前是 T 字姿勢下的形狀）綁到骨架，用來當釘選目標：
      - 每個頂點剛性綁一根骨（手臂附近 → 上臂/前臂/手，其餘 → spine_03）
      - 網格本身改寫成「A 字綁定姿勢下」的位置：base = 靜止矩陣 · T 字姿勢矩陣⁻¹ · P，
        這樣第 1 格（T 字）經骨架變形後剛好回到現在的形狀
      - 'pin' 群組：袖頂貼着手臂上緣那排點（離手臂軸 < 7.5cm 且在軸上方），加上領口附近，
        放下手臂時袖子被手臂「帶着走」，袖袋仍由模擬自然下垂
    """
    scn = bpy.context.scene
    scn.frame_set(1)
    bones = {b.name: b for b in arm.data.bones}
    pose = {pb.name: pb.matrix.copy() for pb in arm.pose.bones}
    P = np.array([v.co for v in obj.data.vertices])
    n = len(P)
    owner = np.array(['spine_03'] * n, dtype=object)
    best = np.full(n, 0.40)
    pin = np.zeros(n)
    for side in ('l', 'r'):
        for bn in (f'upperarm_{side}', f'lowerarm_{side}', f'hand_{side}'):
            M = pose[bn]
            a = np.array(M.translation)
            b = np.array(M @ Vector((0, bones[bn].length, 0)))
            d, _t = _seg_dist(P, a, b)
            take = d < best
            owner[take] = bn
            best[take] = d[take]
            if bn != f'hand_{side}':
                axis_z = a[2] + (b[2] - a[2]) * _t
                on_top = (d < 0.085) & (P[:, 2] > axis_z + 0.005)
                pin = np.maximum(pin, on_top * kit.smoothstep(0.085, 0.065, d))
    # 領口：靠頸的一圈（隨 spine_03，不動）
    neck = kit.smoothstep(0.12, 0.08, np.abs(P[:, 0])) * kit.smoothstep(1.33, 1.37, P[:, 2])
    pin = np.maximum(pin, neck * 0.6)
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
    print(f'    釘選點 {int((pin > 0).sum())} 個')



def cinch_waist(obj: bpy.types.Object, body: bpy.types.Object,
                pz0: float = 0.74, pz1: float = 0.88, z0: float = 0.95, z1: float = 1.08,
                waist_px: float = 0.26, gap: float = 0.006, f_pull: int = 30, f_end: int = 160) -> None:
    """
    第三段：收腰。只靠布料「縮短彈簧」收不到腰（前片由胸口帳篷式垂落，腰封離肚皮 14cm，側面像大肚）。
    做法：改用紙樣座標 pz 揀腰帶範圍（身片、不含袖），目標高度按 pz 線性重映射到腰封高度 [z0, z1]
    （pz0 → z0、pz1 → z1），再由軀幹中軸向外射線投影到「身體表面 + gap」，以形狀鍵逐格拉緊並釘住；
    領口、肩線同時釘在原位；其餘布在較低阻尼與低摩擦的絲綢參數下垂直垂落並充分靜置，
    避免腰下橫向摺疊堆積，亦避免前片停留在向前斜出的未靜止狀態。
    """
    from mathutils.bvhtree import BVHTree
    me = obj.data
    n = len(me.vertices)
    P = np.array([v.co for v in me.vertices])
    px = np.zeros(n, np.float32)
    pz = np.zeros(n, np.float32)
    me.attributes['px'].data.foreach_get('value', px)
    me.attributes['pz'].data.foreach_get('value', pz)
    # 改用紙樣座標選腰帶點：下緣微延 1.5cm（pz0 - 0.015 → z≈0.936）確保 z=0.95±0.015 切面完全貼身；
    # 上界 pz1=0.88 低於袖袋最低點（0.885），加上 |px| < waist_px 嚴格排除袖子
    band = (pz >= pz0 - 0.015) & (pz <= pz1) & (np.abs(px) < waist_px)
    B = np.array([v.co for v in body.data.vertices])
    tree = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    T = P.copy()
    scale_z = (z1 - z0) / (pz1 - pz0)
    for i in np.nonzero(band)[0]:
        # 目標高度按紙樣 pz 線性重映射到腰封高度（pz0 → z0，pz1 → z1），避免縱向擠壓
        z = float(z0 + (pz[i] - pz0) * scale_z)
        sl = B[(np.abs(B[:, 2] - z) < 0.01) & (np.abs(B[:, 0]) < 0.05)]
        cy = 0.5 * (sl[:, 1].min() + sl[:, 1].max())
        o = Vector((0.0, cy, z))
        d = Vector((P[i, 0], P[i, 1] - cy, 0.0))
        if d.length < 1e-6:
            continue
        d.normalize()
        hit = tree.ray_cast(o, d, 0.5)[0]
        if hit is not None:
            T[i] = np.array(hit + d * gap)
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
    pin = np.maximum(pin, (pz > 1.33) * (np.abs(px) < 0.24))          # 領口與肩線（含袖頂）留在原位
    vg = obj.vertex_groups.new(name='pin')
    for i in np.nonzero(pin > 0)[0]:
        vg.add([int(i)], float(pin[i]), 'REPLACE')
    body.modifiers.new('collision', 'COLLISION')
    body.collision.thickness_outer = 0.005
    body.collision.thickness_inner = 0.02
    body.collision.cloth_friction = 1.5
    # 第三段改用較低空氣阻尼、低內部阻尼與低摩擦的絲綢參數，讓裙擺在重力下順暢滑過臀腿並垂直靜置
    cl = cloth_modifier(obj, f_end, compression=1.5, bending=0.04, shear=2.0,
                        mass=0.03, air_damping=0.5, damping=2.0, friction=2.0, self_friction=1.5)
    cl.settings.vertex_group_mass = 'pin'
    cl.settings.pin_stiffness = 15.0
    out = simulate(obj, f_end, '布料第三段（收腰）')
    body.modifiers.remove(body.modifiers['collision'])
    obj.shape_key_clear()
    freeze(obj, out)
    obj.vertex_groups.clear()
    moved = np.linalg.norm(T[band] - P[band], axis=1)
    print(f'    收腰：腰帶點 {int(band.sum())} 個，平均內收 {moved.mean() * 100:.1f}cm')

def relax(obj: bpy.types.Object, iters: int, lam: float) -> None:
    """
    去掉模擬留下的細碎皺（高頻雜訊），保留大褶：拉普拉斯平滑若干次。
    邊界頂點只沿邊界方向平滑（只用邊界上的鄰點），下襬、袖口的輪廓不會內縮。
    """
    me = obj.data
    n = len(me.vertices)
    P = np.array([v.co for v in me.vertices])
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    nbr: list[list[int]] = []
    for v in bm.verts:
        if v.is_boundary:
            nbr.append([e.other_vert(v).index for e in v.link_edges if e.is_boundary])
        else:
            nbr.append([e.other_vert(v).index for e in v.link_edges])
    bm.free()
    for _ in range(iters):
        Q = P.copy()
        for i in range(n):
            if nbr[i]:
                Q[i] = P[i] + lam * (P[nbr[i]].mean(0) - P[i])
        P = Q
    for v, p in zip(me.vertices, P):
        v.co = p
    me.update()


def push_out(obj: bpy.types.Object, body: bpy.types.Object, gap: float) -> int:
    """布料頂點若在身體表面 gap 以內（或已穿入），沿身體法線推到 gap 外"""
    dg = bpy.context.evaluated_depsgraph_get()
    tree = BVHTree.FromObject(body, dg)
    moved = 0
    for v in obj.data.vertices:
        loc, nrm, _i, _d = tree.find_nearest(v.co)
        if loc is None:
            continue
        if (v.co - loc).dot(nrm) < gap:
            v.co = loc + nrm * gap
            moved += 1
    obj.data.update()
    return moved


def build_robe(body: bpy.types.Object, arm: bpy.types.Object, sp: RobeSpec, h: float = 0.02,
               y_front: float = -0.20, y_back: float = 0.16, shrink: float = 0.34, on_frame=None) -> SimResult:
    """
    第一段（T 字）：1–30 格縫合（無重力）→ 30–42 格開重力、收腰 → 靜置到 55 格。
    焊接：縫合彈簧有力度上限，放低手臂時會被扯開，所以縫好後把對應頂點真正合併。
    第二段：手臂 4–40 格由 T 字放回 A 字（綁定姿勢），靜置到 75 格。
    """
    f_sew, f_on, f1_end = 30, 42, 55
    f_down0, f_down1, f2_end = 4, 64, 100
    fp = triangulate('front', robe_segments(sp, True), h)
    bp = triangulate('back', robe_segments(sp, False), h)
    nf = len(fp.verts)
    V2 = np.vstack([fp.verts, bp.verts])
    V3 = np.zeros((len(V2), 3))
    V3[:, 0] = V2[:, 0]
    V3[:, 2] = V2[:, 1]
    V3[:nf, 1] = y_front
    V3[nf:, 1] = y_back
    # 外側法線：CDT 三角形在 (X, Z) 平面為逆時針 → 前片 (x=X, z=Z) 法線本來就朝 −y；後片要反轉才朝 +y
    faces = [list(t) for t in fp.tris] + [list((t + nf)[::-1]) for t in bp.tris]
    pairs: list[tuple[int, int]] = []
    for sg in robe_segments(sp, True):
        if sg.sewn:
            a, b = fp.seg_verts[sg.name], bp.seg_verts[sg.name]
            assert len(a) == len(b), (sg.name, len(a), len(b))
            pairs += [(i, j + nf) for i, j in zip(a, b)]
    me = bpy.data.meshes.new('Robe')
    me.from_pydata(V3.tolist(), pairs, faces)
    me.update()
    obj = kit.link(bpy.data.objects.new('Robe', me))
    # 每頂點的紙樣座標、所屬片 → 點屬性（焊接後跟着保留下來的頂點）
    for name, vals in (('px', V2[:, 0]), ('pz', V2[:, 1]), ('panel', np.r_[np.zeros(nf), np.ones(len(bp.verts))])):
        at = me.attributes.new(name, 'FLOAT', 'POINT')
        at.data.foreach_set('value', vals.astype(np.float32))
    # UV：前片放左、後片放右（紙樣座標，1 單位 = 1 公尺）
    uv = V2.copy()
    uv[nf:, 0] += 1.5
    me.uv_layers.new(name='UVMap')
    me.uv_layers[0].data.foreach_set('uv', np.array([uv[lp.vertex_index] for lp in me.loops], np.float32).ravel())

    # 腰部收緊：sash 範圍的頂點縮短彈簧靜止長度（腰封勒住的效果）
    vg = obj.vertex_groups.new(name='shrink')
    for i, (x, z) in enumerate(V2):
        w = kit.smoothstep(0.085, 0.0, abs(z - 1.0)) * kit.smoothstep(0.36, 0.25, abs(x))
        if w > 0:
            vg.add([i], float(w), 'REPLACE')

    body.modifiers.new('collision', 'COLLISION')
    body.collision.thickness_outer = 0.006
    body.collision.thickness_inner = 0.02
    body.collision.cloth_friction = 8.0
    body.collision.damping = 0.6

    # ── 第一段：T 字縫合 ──
    tpose_keys(arm, 1, f1_end, f1_end + 1)
    cl = cloth_modifier(obj, f1_end, 'shrink')
    s = cl.settings
    s.use_sewing_springs = True
    s.sewing_force_max = 6.0
    # 收腰要等縫合完成才開始（布片自由漂浮時收縮只會皺成一團）；縫合期間關重力
    s.shrink_min = 0.0
    s.shrink_max = 0.0
    s.keyframe_insert('shrink_max', frame=f_sew)
    s.shrink_max = shrink
    s.keyframe_insert('shrink_max', frame=f_on)
    ew = s.effector_weights
    ew.gravity = 0.0
    ew.keyframe_insert('gravity', frame=1)
    ew.keyframe_insert('gravity', frame=f_sew)
    ew.gravity = 1.0
    ew.keyframe_insert('gravity', frame=f_on)
    P = simulate(obj, f1_end, '布料第一段（縫合）', on_frame)
    freeze(obj, P)

    # ── 焊接縫邊 ──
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
        mid = (vi.co + vj.co) / 2
        vi.co = mid
        targetmap[vj] = vi
    bmesh.ops.weld_verts(bm, targetmap=targetmap)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    obj.vertex_groups.clear()

    # ── 第二段：手臂放回 A 字 ──
    arm.animation_data_clear()
    tpose_keys(arm, 1, f_down0, f_down1)
    pin_to_arms(obj, arm)
    # 第二段適度放軟抗壓與抗彎，減少裙前片在收腰前先僵硬前撐
    cl = cloth_modifier(obj, f2_end, compression=6.0, bending=0.12, shear=4.0)
    cl.settings.vertex_group_mass = 'pin'
    cl.settings.pin_stiffness = 6.0
    P = simulate(obj, f2_end, '布料第二段（放下手臂）', on_frame)
    freeze(obj, P)
    obj.vertex_groups.clear()
    body.modifiers.remove(body.modifiers['collision'])
    arm.animation_data_clear()
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
    bpy.context.scene.frame_set(1)
    cinch_waist(obj, body)
    relax(obj, iters=4, lam=0.45)
    push_out(obj, body, 0.006)
    me = obj.data
    n = len(me.vertices)
    px, pz, pn = np.zeros(n, np.float32), np.zeros(n, np.float32), np.zeros(n, np.float32)
    me.attributes['px'].data.foreach_get('value', px)
    me.attributes['pz'].data.foreach_get('value', pz)
    me.attributes['panel'].data.foreach_get('value', pn)
    return SimResult(obj, np.stack([px, pz], 1), pn.astype(np.int8))


# ───────────────────────── 快取（布料模擬約 2 分鐘，配件迭代時不必重跑） ─────────────────────────

def save_result(res: SimResult, path) -> None:
    me = res.obj.data
    P = np.array([v.co for v in me.vertices], np.float32)
    F = np.array([list(p.vertices) for p in me.polygons], np.int32)
    UV = np.zeros(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get('uv', UV)
    np.savez_compressed(path, P=P, F=F, UV=UV.reshape(-1, 2), pattern=res.pattern, panel=res.panel)


def load_result(path, name: str = 'Robe') -> SimResult:
    d = np.load(path)
    me = bpy.data.meshes.new(name)
    me.from_pydata(d['P'].tolist(), [], d['F'].tolist())
    me.uv_layers.new(name='UVMap')
    me.uv_layers[0].data.foreach_set('uv', d['UV'].ravel())
    me.update()
    obj = kit.link(bpy.data.objects.new(name, me))
    return SimResult(obj, d['pattern'], d['panel'])


# ───────────────────────── 紙樣空間 → 衣服表面 ─────────────────────────

class Surface:
    """
    模擬後的衣服表面，可用 UV（= 紙樣座標，後片 X + 1.5）查回 3D 位置與法線。
    緣邊、腰封位置等裝飾都在紙樣上定義，再貼回模擬後的布面，跟着褶皺走。
    """

    def __init__(self, obj: bpy.types.Object):
        from scipy.spatial import cKDTree
        me = obj.data
        me.calc_loop_triangles()
        self.P = np.array([v.co for v in me.vertices])
        self.N = np.array([v.normal for v in me.vertices])
        uv = np.zeros(len(me.loops) * 2, np.float32)
        me.uv_layers[0].data.foreach_get('uv', uv)
        uv = uv.reshape(-1, 2)
        self.tri_v = np.array([lt.vertices[:] for lt in me.loop_triangles])
        self.tri_uv = np.array([[uv[li] for li in lt.loops] for lt in me.loop_triangles])
        self.tree = cKDTree(self.tri_uv.mean(1))

    def locate(self, uv: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """uv (m,2) → 3D 位置、法線、是否落在布面上"""
        uv = np.atleast_2d(uv)
        pos = np.zeros((len(uv), 3))
        nrm = np.zeros((len(uv), 3))
        ok = np.zeros(len(uv), bool)
        _, cand = self.tree.query(uv, k=12)
        for i, p in enumerate(uv):
            best = None
            for t in cand[i]:
                a, b, c = self.tri_uv[t]
                m = np.array([b - a, c - a]).T
                det = np.linalg.det(m)
                if abs(det) < 1e-14:
                    continue
                l1, l2 = np.linalg.solve(m, p - a)
                w = np.array([1 - l1 - l2, l1, l2])
                score = -w.min()
                if best is None or score < best[0]:
                    best = (score, t, w)
                if score <= 1e-9:
                    break
            _s, t, w = best
            w = np.clip(w, 0, None)
            w /= w.sum()
            vi = self.tri_v[t]
            pos[i] = w @ self.P[vi]
            n = w @ self.N[vi]
            nrm[i] = n / max(np.linalg.norm(n), 1e-9)
            ok[i] = _s < 0.02
        return pos, nrm, ok
