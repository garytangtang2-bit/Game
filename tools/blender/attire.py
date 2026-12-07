"""
外袍以外的衣飾：交領緣邊、內衣白領、腰封與飄帶、褲、布靴。

緣邊在 2D 紙樣上定義路線，再經 garment.Surface 貼回模擬後的布面（跟着褶皺走）；
腰封則量度收腰後的袍面外輪廓，做成平順的帶子（實物的腰封是硬挺的，不會跟着底下的碎褶起伏）。
"""
from __future__ import annotations

import math

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

import garment
import kit


def _mesh(name: str, P: np.ndarray, faces: list, uv: np.ndarray | None = None, smooth: bool = True) -> bpy.types.Object:
    me = bpy.data.meshes.new(name)
    me.from_pydata(P.tolist(), [], faces)
    if uv is not None:
        me.uv_layers.new(name='UVMap')
        lu = np.array([uv[lp.vertex_index] for lp in me.loops], np.float32)
        me.uv_layers[0].data.foreach_set('uv', lu.ravel())
    me.update()
    for p in me.polygons:
        p.use_smooth = smooth
    return kit.link(bpy.data.objects.new(name, me))


def _grid_faces(rows: int, cols: int, closed: bool = False) -> list[list[int]]:
    """rows × cols 頂點格（列優先）→ 四邊形面；closed 時最後一列接回第一列"""
    out = []
    for r in range(rows - 1):
        for c in range(cols - 1 if not closed else cols):
            c2 = (c + 1) % cols
            a, b = r * cols + c, r * cols + c2
            out.append([a, b, b + cols, a + cols])
    return out


# ───────────────────────── 交領緣邊 ─────────────────────────

def _polyline_normals(pts: np.ndarray, side: float) -> np.ndarray:
    """2D 折線每點的側向單位法線（side=+1 取行進方向右手側），轉角處用斜接長度保持帶寬"""
    d = np.gradient(pts, axis=0)
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    return side * np.stack([d[:, 1], -d[:, 0]], 1)


def collar(surf: garment.Surface, sp: garment.RobeSpec, width: float = 0.052, h: float = 0.006) -> bpy.types.Object:
    """
    交領右衽的領緣（雙層厚布帶）：
      外襟：腰封下的襟線 → 交叉點 → 左領邊 → 後領 → 右領邊 → 交叉點（右領邊這段壓在外襟下面）
    每段在紙樣上取樣、往布面一側偏移 width，貼回 3D；截面五列，中間隆起 4–5mm，邊緣收回布面。
    """
    nx, nz = sp.neck_x, sp.neck_z
    vx, vz = sp.v_apex
    front_ctrl = [(-nx, nz), (-nx + 0.006, nz - 0.04), (-nx + 0.022, nz - 0.1), (vx, vz),
                  (vx + 0.035, vz + 0.05), (nx - 0.014, nz - 0.07), (nx - 0.003, nz - 0.025), (nx, nz)]
    back_ctrl = [(-nx, nz), (-nx * 0.5, nz - 0.014), (0, nz - 0.018), (nx * 0.5, nz - 0.014), (nx, nz)]
    step = 0.008
    pieces = [
        # (2D 折線, 所屬片 0 前 1 後, 側向, 抬高)
        (garment.catmull([(-0.165, 1.035), (-0.09, 1.12), (vx, vz)], step), 0, +1.0, 1.0),
        (garment.catmull(front_ctrl[3:], step), 0, +1.0, 1.0),
        (garment.catmull(back_ctrl[::-1], step), 1, -1.0, 1.0),
        (garment.catmull(front_ctrl[:4], step), 0, +1.0, 0.6),
    ]
    # 截面：t（0 = 襟邊，1 = 內側）與抬高比例
    prof_t = np.array([-0.04, 0.0, 0.12, 0.5, 0.88, 1.0])
    prof_h = np.array([0.15, 0.55, 0.95, 1.0, 0.9, 0.35])
    rows = []
    uvs = []
    faces = []
    s_acc = 0.0
    for pts, panel, side, lift in pieces:
        nrm2 = _polyline_normals(pts, side)
        seg = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        block = []
        for t, hh in zip(prof_t, prof_h):
            q = pts + nrm2 * (t * width)
            uvq = q.copy()
            if panel == 1:
                uvq[:, 0] += 1.5
            pos, nrm, _ok = surf.locate(uvq)
            block.append(pos + nrm * (0.0012 + h * hh * lift))
        start = sum(len(b) for b in rows)
        cols = len(pts)
        for r, b in enumerate(block):
            rows.append(b)
            for k in range(cols):
                uvs.append(((s_acc + seg[k]) / 0.25, prof_t[r] * 0.5 + 0.25))
        for r in range(len(block) - 1):
            for k in range(cols - 1):
                a = start + r * cols + k
                faces.append([a, a + 1, a + cols + 1, a + cols])
        s_acc += seg[-1]
    P = np.vstack(rows)
    obj = _mesh('Collar', P, faces, np.asarray(uvs))
    _face_outward(obj, surf)
    return obj


def _face_outward(obj: bpy.types.Object, surf: garment.Surface) -> None:
    """讓面法線與底下布面法線同向（取樣比對多數決，反了就整體翻轉）"""
    from scipy.spatial import cKDTree
    me = obj.data
    tree = cKDTree(surf.P)
    votes = 0
    for p in list(me.polygons)[::7]:
        _, i = tree.query(np.asarray(p.center))
        votes += 1 if np.dot(np.asarray(p.normal), surf.N[i]) > 0 else -1
    if votes < 0:
        for p in me.polygons:
            p.flip()
        me.update()


# ───────────────────────── 腰封 ─────────────────────────

def sash(robe: bpy.types.Object, z0: float = 0.952, z1: float = 1.078, n_theta: int = 72, n_z: int = 9,
         cy: float = -0.035) -> bpy.types.Object:
    """
    量度收腰後袍面的外輪廓（由外往內射線），每個角度取帶高範圍內最外的半徑，
    沿圓周平滑後 + 4mm，做成平順的帶子；上下緣收邊。
    """
    dg = bpy.context.evaluated_depsgraph_get()
    tree = BVHTree.FromObject(robe, dg)
    th = np.linspace(0, 2 * np.pi, n_theta, endpoint=False)
    zs = np.linspace(z0, z1, n_z)
    R = np.zeros((n_z, n_theta))
    from mathutils import Vector
    # 由腰中心往外射：第一個命中就是腰間的袍面（垂在旁邊的袖子在更外面，不會被量進去）
    for i, z in enumerate(zs):
        for j, a in enumerate(th):
            d = Vector((math.sin(a), -math.cos(a), 0.0))
            hit, _n, _idx, dist = tree.ray_cast(Vector((0.0, cy, z)), d, 0.35)
            R[i, j] = dist + 0.003 if hit is not None else 0.15
    # 帶子硬挺：每個角度取整條帶高的最大半徑，再沿圓周平滑
    r = R.max(0)
    for _ in range(6):
        r = np.maximum(r, (np.roll(r, 1) + r * 2 + np.roll(r, -1)) / 4)
    r = (np.roll(r, 2) + np.roll(r, 1) * 2 + r * 3 + np.roll(r, -1) * 2 + np.roll(r, -2)) / 9 + 0.004
    # 截面：上下緣向內收 3mm，中段微鼓
    prof = np.array([-0.004, 0.0, 0.0015, 0.002, 0.0015, 0.0, -0.004])
    zp = np.array([z0 - 0.002, z0 + 0.004, z0 + 0.03, (z0 + z1) / 2, z1 - 0.03, z1 - 0.004, z1 + 0.002])
    # 接縫那一欄重複一次（UV 由 0 走到 1，不會在接縫處整圈壓縮）
    P = []
    uv = []
    for k, (z, dr) in enumerate(zip(zp, prof)):
        for j in range(n_theta + 1):
            a = th[j % n_theta]
            rr = r[j % n_theta] + dr
            P.append((math.sin(a) * rr, cy - math.cos(a) * rr, z))
            uv.append((j / n_theta, (z - zp[0]) / (zp[-1] - zp[0])))   # v 按實際高度線性分配，織紋不變形
    faces = _grid_faces(len(zp), n_theta + 1)
    obj = _mesh('Sash', np.asarray(P), faces, np.asarray(uv))
    # 法線朝外：圓周方向 × 向上
    me = obj.data
    c = np.asarray(me.polygons[0].center)
    if np.dot(np.asarray(me.polygons[0].normal), [c[0], c[1] - cy, 0]) < 0:
        for p in me.polygons:
            p.flip()
        me.update()
    return obj


# ───────────────────────── 褲、布靴（沿用身體拓撲，權重可直接複製） ─────────────────────────

def _vertex_normals(P: np.ndarray, F: list[list[int]]) -> np.ndarray:
    N = np.zeros_like(P)
    for f in F:
        for k in range(1, len(f) - 1):
            a, b, c = P[f[0]], P[f[k]], P[f[k + 1]]
            n = np.cross(b - a, c - a)
            N[[f[0], f[k], f[k + 1]]] += n
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)


def _smooth_field(vals: np.ndarray, F: list[list[int]], n: int, iters: int) -> np.ndarray:
    nbr: list[set[int]] = [set() for _ in range(n)]
    for f in F:
        for i in range(len(f)):
            nbr[f[i]].add(f[i - 1])
            nbr[f[i]].add(f[(i + 1) % len(f)])
    v = vals.copy()
    for _ in range(iters):
        v = np.array([0.5 * v[i] + 0.5 * v[list(nb)].mean(0) if nb else v[i] for i, nb in enumerate(nbr)])
    return v


def shell_from_body(body: bpy.types.Object, name: str, keep, offset) -> tuple[bpy.types.Object, np.ndarray]:
    """
    取身體的一部分面（keep(面中心) 為真者），沿法線撐開 offset(頂點位置) 公尺，再平滑撐開量。
    回傳新物件與「新頂點 → 身體頂點」索引（複製權重用）。
    """
    me = body.data
    P = np.array([v.co for v in me.vertices])
    F_all = [list(p.vertices) for p in me.polygons]
    N = _vertex_normals(P, F_all)
    faces = [f for f, p in zip(F_all, me.polygons) if keep(np.asarray(p.center))]
    used = sorted({i for f in faces for i in f})
    remap = {o: k for k, o in enumerate(used)}
    Q = P[used]
    off = np.array([offset(q) for q in Q])
    F = [[remap[i] for i in f] for f in faces]
    off = _smooth_field(off[:, None], F, len(Q), 6)[:, 0]
    Q = Q + N[used] * off[:, None]
    # UV 沿用身體的 UV（MakeHuman 皮膚展開，布紋貼圖用三平面投影，不依賴這組 UV）
    uv_all = np.zeros(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get('uv', uv_all)
    uv_all = uv_all.reshape(-1, 2)
    vuv = np.zeros((len(P), 2))
    for lp in me.loops:
        vuv[lp.vertex_index] = uv_all[lp.index]
    obj = _mesh(name, Q, F, vuv[used])
    return obj, np.asarray(used)


def trousers(body: bpy.types.Object) -> tuple[bpy.types.Object, np.ndarray]:
    """寬鬆長褲：腰到小腿上段，大腿撐 1.4cm、膝下漸寬到 2.6cm，褲腳收進靴筒"""
    def keep(c):
        return 0.24 < c[2] < 1.0 and abs(c[0]) < 0.26

    def offset(p):
        z = p[2]
        return 0.014 + 0.012 * kit.smoothstep(0.62, 0.36, z) - 0.008 * kit.smoothstep(0.32, 0.26, z)
    return shell_from_body(body, 'Trousers', keep, offset)


def boots(body: bpy.types.Object, top: float = 0.34) -> bpy.types.Object:
    """
    布靴：身體複本做 6mm 體素重建（趾縫自然填平 → 圓頭靴），只留 top 以下，
    平滑後沿法線撐開（靴筒 2cm、鞋面 6mm），鞋底壓平到地面，最後減面到遊戲用的密度。
    權重之後按最近的身體頂點轉移（靴子只跟小腿、腳掌、腳趾骨，不需要精細權重）。
    """
    import bmesh
    me = body.data.copy()
    obj = kit.link(bpy.data.objects.new('Boots', me))
    # 體素重建要封閉網格（開口網格的內外判斷會亂、產生破洞），所以用整個身體重建後再切
    me.remesh_voxel_size = 0.006
    me.remesh_voxel_adaptivity = 0.0
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.voxel_remesh()
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().z > top], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(obj.data)
    bm.free()
    me = obj.data
    P = np.array([v.co for v in me.vertices])
    F = [list(p.vertices) for p in me.polygons]
    P = _smooth_field(P, F, len(P), 4)
    for v, p in zip(me.vertices, P):
        v.co = p
    me.update()
    # 平滑會往內縮幾毫米：再保證離身體至少 5mm，最後壓平鞋底
    garment.push_out(obj, body, 0.005)
    # 靴筒再沿身體法線外擴（壓住褲腳）：小腿上段 +1.6cm
    tree = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    for v in me.vertices:
        extra = 0.016 * kit.smoothstep(0.15, 0.3, v.co.z)
        if extra > 0:
            _loc, nb, _i, _d = tree.find_nearest(v.co)
            if nb is not None:
                v.co += nb * extra
        if v.co.z < 0.008:
            v.co.z = 0.0
    me.update()
    # 法線朝外：與身體法線多數決
    agree = 0
    for p in list(me.polygons)[::9]:
        _loc, nb, _i, _d = tree.find_nearest(p.center)
        agree += 1 if nb is not None and p.normal.dot(nb) > 0 else -1
    if agree < 0:
        for p in me.polygons:
            p.flip()
        me.update()
    dec = obj.modifiers.new('dec', 'DECIMATE')
    dec.ratio = 0.25
    bpy.ops.object.modifier_apply(modifier='dec')
    for p in obj.data.polygons:
        p.use_smooth = True
    obj.select_set(False)
    return obj
