"""
衣服蒙皮與鏈骨（遊戲內由彈簧骨驅動）：

  - 身體權重轉移：衣服頂點 → 身體最近表面點 → 該三角形三頂點權重按重心座標混合
  - 裙鏈：8 條 × 4 節，沿袍面由臀部垂到下襬，掛在 pelvis 下；開衩以下前片只跟前面的鏈、後片只跟後面的鏈，
    跑動時開衩才會自然張開
  - 袖鏈：每邊 1 條 × 3 節，由肘下沿袖袋垂到袖袋最低點，掛在 lowerarm 下；
    袖子貼手臂的部分跟手臂骨，離手臂越遠越跟袖鏈
  - 權重每頂點最多 4 個、正規化
"""
from __future__ import annotations

import math

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import kit

Weights = list[dict[str, float]]

SKIRT_Z = [0.86, 0.645, 0.43, 0.215, 0.02]   # 裙鏈關節高度
# 裙鏈：12 條，每 30° 一條（0° = 正前方，+ = 角色左方 +x）。
# 鏈與鏈之間的網格是線性內插，弦中點會比鏈內縮 r(1−cos(Δ/2))：8 條時約 2.3 cm，大腿從兩鏈之間穿出；
# 12 條降到約 1 cm，且 ±90° 開衩正好落在兩條鏈中間。
SKIRT_N = 12
SKIRT_STEP = 360 / SKIRT_N
SKIRT_ANGLES = [SKIRT_STEP / 2 + SKIRT_STEP * k for k in range(SKIRT_N // 2)] + \
    [-(SKIRT_STEP / 2 + SKIRT_STEP * k) for k in reversed(range(SKIRT_N // 2))]
CY = -0.035   # 軀幹中軸的 y


def _ang(x: float, y: float) -> float:
    return math.degrees(math.atan2(x, -(y - CY)))


# ───────────────────────── 權重工具 ─────────────────────────

def body_weights(body: bpy.types.Object) -> Weights:
    out: Weights = [dict() for _ in body.data.vertices]
    names = {g.index: g.name for g in body.vertex_groups}
    for v in body.data.vertices:
        for g in v.groups:
            if g.weight > 0:
                out[v.index][names[g.group]] = g.weight
    return out


def transfer(points: np.ndarray, body: bpy.types.Object, bw: Weights) -> Weights:
    """每點取身體最近表面三角形，按重心座標混合三頂點權重"""
    me = body.data
    me.calc_loop_triangles()
    tris = [lt.vertices[:] for lt in me.loop_triangles]
    P = np.array([v.co for v in me.vertices])
    tree = BVHTree.FromPolygons(P.tolist(), tris)
    out: Weights = []
    for p in points:
        loc, _n, ti, _d = tree.find_nearest(Vector(p))
        a, b, c = (P[i] for i in tris[ti])
        v0, v1, v2 = b - a, c - a, np.asarray(loc) - a
        d00, d01, d11 = v0 @ v0, v0 @ v1, v1 @ v1
        d20, d21 = v2 @ v0, v2 @ v1
        den = d00 * d11 - d01 * d01
        if abs(den) < 1e-18:
            bc = (1.0, 0.0, 0.0)
        else:
            l1 = (d11 * d20 - d01 * d21) / den
            l2 = (d00 * d21 - d01 * d20) / den
            bc = (1 - l1 - l2, l1, l2)
        w: dict[str, float] = {}
        for vi, f in zip(tris[ti], bc):
            for bn, x in bw[vi].items():
                w[bn] = w.get(bn, 0.0) + x * max(f, 0.0)
        out.append(w)
    return out


def mix(a: dict[str, float], b: dict[str, float], t: float) -> dict[str, float]:
    out = {k: v * (1 - t) for k, v in a.items()}
    for k, v in b.items():
        out[k] = out.get(k, 0.0) + v * t
    return out


def chain_weights(p: np.ndarray, joints: np.ndarray, names: list[str]) -> dict[str, float]:
    """點投影到鏈上得連續座標 s（第 k 節中心 = k + 0.5），兩相鄰節線性分配"""
    best = (1e9, 0.0)
    for k in range(len(names)):
        a, b = joints[k], joints[k + 1]
        ab = b - a
        t = float(np.clip((p - a) @ ab / (ab @ ab), 0, 1))
        d = float(np.linalg.norm(p - (a + t * ab)))
        if d < best[0]:
            best = (d, k + t)
    s = best[1]
    w = {}
    for k, n in enumerate(names):
        x = 1 - abs(s - (k + 0.5))
        if x > 0:
            w[n] = x
    tot = sum(w.values())
    return {k: v / tot for k, v in w.items()}


def apply(obj: bpy.types.Object, W: Weights, max_inf: int = 4) -> None:
    obj.vertex_groups.clear()
    groups: dict[str, bpy.types.VertexGroup] = {}
    for i, w in enumerate(W):
        items = sorted(((v, k) for k, v in w.items() if v > 1e-4), reverse=True)[:max_inf]
        tot = sum(v for v, _ in items) or 1.0
        for v, k in items:
            if k not in groups:
                groups[k] = obj.vertex_groups.new(name=k)
            groups[k].add([i], v / tot, 'REPLACE')


def bind(obj: bpy.types.Object, arm: bpy.types.Object) -> None:
    obj.parent = arm
    m = obj.modifiers.new('rig', 'ARMATURE')
    m.object = arm


# ───────────────────────── 鏈骨 ─────────────────────────

def _robe_point(tree: BVHTree, ang: float, z: float) -> np.ndarray:
    """由中軸往 ang 方向射線，取袍面最外的一層（裙襬可能有兩層重疊）"""
    d = Vector((math.sin(math.radians(ang)), -math.cos(math.radians(ang)), 0.0))
    o = Vector((0.0, CY, z))
    far = None
    dist = 0.0
    for _ in range(4):
        hit, _n, _i, dd = tree.ray_cast(o + d * (dist + 0.002), d, 0.6)
        if hit is None:
            break
        dist += dd + 0.002
        far = hit
    if far is None:
        return np.array([d.x * 0.2, CY + d.y * 0.2, z])
    return np.asarray(far) + np.asarray(d) * 0.004


def add_chains(arm: bpy.types.Object, robe: bpy.types.Object, pattern: np.ndarray) -> dict[str, dict]:
    """建立裙鏈與袖鏈骨，回傳 {鏈名: {'bones': [...], 'joints': (n+1,3)}}"""
    tree = BVHTree.FromObject(robe, bpy.context.evaluated_depsgraph_get())
    P = np.array([v.co for v in robe.data.vertices])
    chains: dict[str, dict] = {}
    for k, ang in enumerate(SKIRT_ANGLES):
        J = np.array([_robe_point(tree, ang, z) for z in SKIRT_Z])
        chains[f'skirt_{k}'] = {'joints': J, 'parent': 'pelvis', 'angle': ang}
    for side, sx in (('l', 1.0), ('r', -1.0)):
        sl = (pattern[:, 0] * sx > 0.3) & (pattern[:, 1] > 0.75)
        low = P[sl][np.argmin(P[sl][:, 2])]
        bones = {b.name: b for b in arm.data.bones}
        elbow = np.asarray(bones[f'lowerarm_{side}'].head_local)
        root = elbow + np.array([0.0, 0.0, -0.05])
        J = np.array([root + (low - root) * t for t in (0, 0.36, 0.7, 1.0)])
        chains[f'sleeve_{side}'] = {'joints': J, 'parent': f'lowerarm_{side}'}
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm.data.edit_bones
    for name, c in chains.items():
        J = c['joints']
        names = []
        parent = eb[c['parent']]
        for i in range(len(J) - 1):
            b = eb.new(f'{name}_{i + 1:02d}')
            b.head = Vector(J[i])
            b.tail = Vector(J[i + 1])
            b.roll = 0.0
            b.parent = parent
            b.use_connect = i > 0
            parent = b
            names.append(b.name)
        c['bones'] = names
    bpy.ops.object.mode_set(mode='OBJECT')
    return chains


# ───────────────────────── 外袍權重 ─────────────────────────

def robe_weights(robe: bpy.types.Object, pattern: np.ndarray, panel: np.ndarray, body: bpy.types.Object, bw: Weights,
                 arm: bpy.types.Object, chains: dict[str, dict]) -> Weights:
    P = np.array([v.co for v in robe.data.vertices])
    base = transfer(P, body, bw)
    bones = {b.name: b for b in arm.data.bones}
    out: Weights = []
    for i, p in enumerate(P):
        px, pz = pattern[i]
        w = base[i]
        x, y, z = p
        # ── 袖 ──
        sleeve = kit.smoothstep(0.25, 0.34, abs(px)) * kit.smoothstep(0.72, 0.82, pz)
        if sleeve > 0:
            side = 'l' if px > 0 else 'r'
            ua, la = bones[f'upperarm_{side}'], bones[f'lowerarm_{side}']
            J = np.array([ua.head_local, la.head_local, la.tail_local])
            axis_w = chain_weights(p, J, [ua.name, la.name])
            # 離手臂軸距離 → 袖袋跟袖鏈的比例
            best = 1e9
            for a, b in ((J[0], J[1]), (J[1], J[2])):
                ab = b - a
                t = np.clip((p - a) @ ab / (ab @ ab), 0, 1)
                best = min(best, float(np.linalg.norm(p - (a + t * ab))))
            hang = float(kit.smoothstep(0.07, 0.2, best))
            c = chains[f'sleeve_{side}']
            sw = mix(axis_w, chain_weights(p, c['joints'], c['bones']), hang)
            w = mix(w, sw, float(sleeve))
        # ── 裙 ──
        skirt = float(kit.smoothstep(0.93, 0.76, z)) * (1 - float(sleeve))
        if skirt > 0:
            ang = _ang(x, y)
            cand = []
            for name, c in chains.items():
                if not name.startswith('skirt'):
                    continue
                if z < 0.8:
                    # 開衩以下：前片只用前方的鏈（|角度| < 90），後片只用後方的鏈
                    front = abs(c['angle']) < 90
                    if front != (panel[i] == 0):
                        continue
                d = abs((ang - c['angle'] + 180) % 360 - 180)
                cand.append((d, name, c))
            cand.sort(key=lambda t: t[0])
            (d1, c1), (d2, c2) = (cand[0][0], cand[0][2]), (cand[1][0], cand[1][2])
            # 兩條候選鏈相鄰（夾住頂點）→ 按角度線性分；頂點在最外一條鏈之外（開衩邊）→ 全給最近那條
            a1 = d2 / (d1 + d2) if d1 + d2 <= SKIRT_STEP + 1e-6 else 1.0
            sk: dict[str, float] = {}
            for c, a in ((c1, a1), (c2, 1 - a1)):
                if a <= 0:
                    continue
                zs = np.asarray(SKIRT_Z)
                s = float(np.interp(-z, -zs, np.arange(len(zs))))
                for k, n in enumerate(c['bones']):
                    x_ = 1 - abs(s - (k + 0.5))
                    if x_ > 0:
                        sk[n] = sk.get(n, 0.0) + a * x_
            tot = sum(sk.values()) or 1.0
            sk = {k: v / tot for k, v in sk.items()}
            w = mix(w, sk, skirt)
        out.append(w)
    return out


def nearest_weights(src_P: np.ndarray, src_W: Weights, dst_P: np.ndarray) -> Weights:
    from scipy.spatial import cKDTree
    _, idx = cKDTree(src_P).query(dst_P)
    return [dict(src_W[i]) for i in idx]


# ───────────────────────── 彈簧骨設定（給遊戲） ─────────────────────────

def spring_config(chains: dict[str, dict], arm: bpy.types.Object) -> dict:
    """
    彈簧骨參數與碰撞體（骨名、局部偏移、半徑），遊戲內 SpringBones 讀這份設定。
    數值單位：公尺、秒；stiffness 為回到靜止方向的力，drag 為阻尼，gravity 為重力比例。
    """
    out_chains = []
    for name, c in chains.items():
        if name.startswith('skirt'):
            out_chains.append({'bones': c['bones'], 'stiffness': 0.75, 'drag': 0.45, 'gravity': 0.3, 'radius': 0.02,
                               'colliders': ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r']})
        else:
            side = name[-1]
            out_chains.append({'bones': c['bones'], 'stiffness': 0.35, 'drag': 0.35, 'gravity': 0.6, 'radius': 0.04,
                               'colliders': ['spine', 'pelvis', f'thigh_{side}']})
    # 碰撞膠囊：兩個骨頭原點之間的線段 + 半徑（不依賴骨頭局部軸向）。
    # 半徑上限約為肢體 + 褲的粗細；再按綁定姿勢自動收窄，保證靜止時沒有任何鏈節落在膠囊裡
    # （袍側本來就貼著大腿，若膠囊比布面還粗，一開始就會把側片整片推開、露出內裏）。
    colliders = {
        'pelvis': {'from': 'pelvis', 'to': 'spine_01', 'radius': 0.16},
        'spine': {'from': 'spine_02', 'to': 'spine_03', 'radius': 0.13},
        'thigh_l': {'from': 'thigh_l', 'to': 'calf_l', 'radius': 0.10},
        'thigh_r': {'from': 'thigh_r', 'to': 'calf_r', 'radius': 0.10},
        'calf_l': {'from': 'calf_l', 'to': 'foot_l', 'radius': 0.075},
        'calf_r': {'from': 'calf_r', 'to': 'foot_r', 'radius': 0.075},
    }
    bones = {b.name: b for b in arm.data.bones}
    for key, col in colliders.items():
        a = np.asarray(bones[col['from']].head_local)
        b = np.asarray(bones[col['to']].head_local)
        ab = b - a
        gap = col['radius']
        for cfg, (name, c) in zip(out_chains, chains.items()):
            if key not in cfg['colliders']:
                continue
            for j in c['joints'][1:]:
                t = np.clip((j - a) @ ab / (ab @ ab), 0, 1)
                d = float(np.linalg.norm(j - (a + t * ab)))
                gap = min(gap, d - cfg['radius'] - 0.004)
        col['radius'] = round(max(0.045, gap), 4)
    print('  碰撞膠囊半徑：' + '、'.join(f"{k} {v['radius'] * 100:.1f}cm" for k, v in colliders.items()))
    return {'chains': out_chains, 'colliders': colliders}
