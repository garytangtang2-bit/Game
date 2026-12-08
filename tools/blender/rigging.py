"""
衣服蒙皮與鏈骨（遊戲內由彈簧骨驅動）：

  - 身體權重轉移：衣服頂點 → 身體最近表面點 → 該三角形三頂點權重按重心座標混合
  - 裙鏈：8 條 × 4 節，沿袍面由臀部垂到下襬，掛在 pelvis 下；開衩以下前片只跟前面的鏈、後片只跟後面的鏈，
    跑動時開衩才會自然張開
  - 袖鏈：每邊 1 條 × 3 節，由肘下沿袖袋垂到袖袋最低點，掛在 lowerarm 下；
    袖子貼手臂的部分跟手臂骨，離手臂越遠越跟袖鏈
  - 頭髮鏈：後髮 5 條 × 4 節、左右鬢髮各 1 條 × 3 節、左右紅髮帶尾各 1 條 × 4 節，一律以 hair_ 開頭並掛在 Head 下；
    關節位置由實際髮片／髮帶網格中線量度，根部平滑漸變回 Head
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


def _sample_centerline(verts: np.ndarray, z_levels: np.ndarray, half_win: float = 0.045) -> np.ndarray:
    """在指定高度陣列 z_levels 上，從實際網格頂點中位數求各節關節的 (x, y, z) 中心點"""
    joints = np.zeros((len(z_levels), 3), dtype=np.float64)
    for i, z in enumerate(z_levels):
        win = half_win
        sub = verts[np.abs(verts[:, 2] - z) <= win]
        while len(sub) < 3 and win < 0.25:
            win *= 1.6
            sub = verts[np.abs(verts[:, 2] - z) <= win]
        if len(sub):
            joints[i] = [float(np.median(sub[:, 0])), float(np.median(sub[:, 1])), float(z)]
        else:
            nearest = verts[int(np.argmin(np.abs(verts[:, 2] - z)))]
            joints[i] = [float(nearest[0]), float(nearest[1]), float(z)]
    # 輕微三點平滑一次，避免個別層次起伏令相鄰骨節折角過大
    if len(joints) >= 3:
        joints[1:-1, :2] = 0.2 * joints[:-2, :2] + 0.6 * joints[1:-1, :2] + 0.2 * joints[2:, :2]
    return joints


def _part_range(obj: bpy.types.Object, key: str) -> tuple[int, int]:
    rng = obj.get(key)
    if rng is None or len(rng) < 2:
        return (0, 0)
    return int(rng[0]), int(rng[1])


def add_hair_chains(arm: bpy.types.Object, hair_objs: dict[str, bpy.types.Object]) -> dict[str, dict]:
    """
    建立主角頭髮與紅髮帶的彈簧鏈骨（骨名一律以 hair_ 開頭，parent 為 Head）：
      - 後髮 5 條 × 4 節（hair_back_0..4），由後腦下緣垂到髮尾
      - 鬢髮左右各 1 條 × 3 節（hair_side_l / hair_side_r）
      - 紅髮帶尾左右各 1 條 × 4 節（hair_ribbon_l / hair_ribbon_r）
    所有關節座標完全由實際網格量度，不寫死世界座標。
    """
    hair_obj = hair_objs['hair']
    ribbon_obj = hair_objs['ribbon']
    P_hair = np.array([v.co for v in hair_obj.data.vertices], dtype=np.float64)
    P_rib = np.array([v.co for v in ribbon_obj.data.vertices], dtype=np.float64)
    head_bone = arm.data.bones['Head']
    head_pivot_z = float(head_bone.head_local[2])

    chains: dict[str, dict] = {}

    # 1) 後髮 5 條 × 4 節（依實際 part_back 水平跨度均分 5 個縱帶，量各縱帶中心線）
    sb, eb_i = _part_range(hair_obj, 'part_back')
    V_back = P_hair[sb:eb_i]
    if len(V_back):
        x_lo, x_hi = float(np.percentile(V_back[:, 0], 4)), float(np.percentile(V_back[:, 0], 96))
        edges = np.linspace(x_lo, x_hi, 6)
        for k in range(5):
            xc = 0.5 * (edges[k] + edges[k + 1])
            hw = 0.65 * (edges[k + 1] - edges[k])
            band = V_back[np.abs(V_back[:, 0] - xc) <= hw]
            if len(band) < 6:
                band = V_back[np.argsort(np.abs(V_back[:, 0] - xc))[:max(12, len(V_back) // 5)]]
            # 根部取後頸／後腦下緣（保留頭後上方緊貼 Head），尾端取該縱帶實際髮尾（自然貼合 V 形層次）
            z_top = min(float(np.percentile(band[:, 2], 92)), head_pivot_z - 0.005)
            z_bot = float(np.percentile(band[:, 2], 1.5))
            z_levels = np.linspace(z_top, z_bot, 5)
            J = _sample_centerline(band, z_levels)
            chains[f'hair_back_{k}'] = {'joints': J, 'parent': 'Head', 'kind': 'back', 'x_center': float(xc)}

    # 2) 鬢髮左右各 1 條 × 3 節（依實際 part_sidelocks 左右半側中線量度）
    ss, es = _part_range(hair_obj, 'part_sidelocks')
    V_sl = P_hair[ss:es]
    if len(V_sl):
        for side, cond in (('l', V_sl[:, 0] >= 0.0), ('r', V_sl[:, 0] < 0.0)):
            sub = V_sl[cond]
            if len(sub) < 6:
                continue
            z_max = float(sub[:, 2].max())
            z_bot = float(np.percentile(sub[:, 2], 2.0))
            # 根部取下顎／耳下附近（耳上與太陽穴維持 100% 綁 Head，過頸與鎖骨段才擺動）
            z_top = min(z_max - 0.16 * (z_max - z_bot), head_pivot_z + 0.015)
            z_levels = np.linspace(z_top, z_bot, 4)
            J = _sample_centerline(sub, z_levels, half_win=0.035)
            chains[f'hair_side_{side}'] = {'joints': J, 'parent': 'Head', 'kind': 'side', 'side': side}

    # 3) 紅髮帶長尾左右各 1 條 × 4 節（依 part_tail_l / part_tail_r 實際中線量度）
    for side, pkey in (('l', 'part_tail_l'), ('r', 'part_tail_r')):
        st, et = _part_range(ribbon_obj, pkey)
        V_tail = P_rib[st:et]
        if len(V_tail) < 6:
            continue
        # 根部緊貼蝴蝶結下方 1.5 cm（結心與結耳維持 100% 綁 Head），尾端至燕尾底
        z_top = float(V_tail[:, 2].max()) - 0.015
        z_bot = float(V_tail[:, 2].min())
        z_levels = np.linspace(z_top, z_bot, 5)
        J = _sample_centerline(V_tail, z_levels, half_win=0.030)
        chains[f'hair_ribbon_{side}'] = {'joints': J, 'parent': 'Head', 'kind': 'ribbon', 'side': side}

    # 寫入骨架編輯骨（每條鏈內第 1 節掛在 Head 下，其餘首尾相連）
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


def apply_hair_weights(hair_objs: dict[str, bpy.types.Object], hair_chains: dict[str, dict]) -> None:
    """
    為頭髮與髮帶寫入骨骼權重：
      - part_back、part_sidelocks、part_tail_l/r：依彈簧鏈分配，根部平滑漸變返 Head
      - part_updo、part_bun、part_bangs、scalp、hairpin、蝴蝶結：100% 綁 Head
    """
    hair_obj = hair_objs['hair']
    ribbon_obj = hair_objs['ribbon']
    P_hair = np.array([v.co for v in hair_obj.data.vertices], dtype=np.float64)
    W_hair: Weights = [{'Head': 1.0} for _ in range(len(P_hair))]

    # ── 後髮：5 條鏈橫向按相鄰鏈中心 x(z) 線性混合，根部漸變返 Head ──
    back_chains = [hair_chains[f'hair_back_{k}'] for k in range(5) if f'hair_back_{k}' in hair_chains]
    sb, eb_i = _part_range(hair_obj, 'part_back')
    if back_chains and eb_i > sb:
        # 依中心 x 由小到大排序，方便找夾住頂點的相鄰兩條鏈
        back_chains.sort(key=lambda c: float(c['joints'][:, 0].mean()))
        for i in range(sb, eb_i):
            p = P_hair[i]
            x, z = float(p[0]), float(p[2])
            xs = [float(np.interp(-z, -c['joints'][:, 2], c['joints'][:, 0])) for c in back_chains]
            if x <= xs[0]:
                pairs = [(back_chains[0], 1.0)]
            elif x >= xs[-1]:
                pairs = [(back_chains[-1], 1.0)]
            else:
                pairs = [(back_chains[-1], 1.0)]
                for k in range(len(back_chains) - 1):
                    if xs[k] <= x <= xs[k + 1]:
                        span = max(xs[k + 1] - xs[k], 1e-6)
                        a2 = (x - xs[k]) / span
                        pairs = [(back_chains[k], 1.0 - a2), (back_chains[k + 1], a2)]
                        break
            cw: dict[str, float] = {}
            z0_ref = 0.0
            for c, a in pairs:
                z0_ref += a * float(c['joints'][0, 2])
                w_c = chain_weights(p, c['joints'], c['bones'])
                for bn, val in w_c.items():
                    cw[bn] = cw.get(bn, 0.0) + a * val
            # 根部漸變：高於 z0_ref + 3.5 cm 全歸 Head，低於 z0_ref - 5.5 cm 全歸彈簧鏈
            t_hang = float(kit.smoothstep(z0_ref + 0.035, z0_ref - 0.055, z))
            W_hair[i] = mix({'Head': 1.0}, cw, t_hang)

    # ── 兩側鬢髮：各自綁左右鬢髮鏈，耳前根部漸變返 Head ──
    ss, es = _part_range(hair_obj, 'part_sidelocks')
    for i in range(ss, es):
        p = P_hair[i]
        key = 'hair_side_l' if p[0] >= 0.0 else 'hair_side_r'
        c = hair_chains.get(key)
        if c is None:
            continue
        z0 = float(c['joints'][0, 2])
        t_hang = float(kit.smoothstep(z0 + 0.030, z0 - 0.055, float(p[2])))
        W_hair[i] = mix({'Head': 1.0}, chain_weights(p, c['joints'], c['bones']), t_hang)

    apply(hair_obj, W_hair, max_inf=4)

    # ── 紅髮帶：蝴蝶結維持 100% Head，左右兩條長尾各自綁對應髮帶鏈，結下根部漸變返 Head ──
    P_rib = np.array([v.co for v in ribbon_obj.data.vertices], dtype=np.float64)
    W_rib: Weights = [{'Head': 1.0} for _ in range(len(P_rib))]
    for side, pkey in (('l', 'part_tail_l'), ('r', 'part_tail_r')):
        c = hair_chains.get(f'hair_ribbon_{side}')
        st, et = _part_range(ribbon_obj, pkey)
        if c is None or et <= st:
            continue
        z0 = float(c['joints'][0, 2])
        for i in range(st, et):
            p = P_rib[i]
            t_hang = float(kit.smoothstep(z0 + 0.015, z0 - 0.045, float(p[2])))
            W_rib[i] = mix({'Head': 1.0}, chain_weights(p, c['joints'], c['bones']), t_hang)
    apply(ribbon_obj, W_rib, max_inf=4)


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


OUTFIT_SKIRT_Z = [0.96, 0.74, 0.52, 0.30, 0.09]
# 新內裙＋外紗共用 10 條裙鏈：每 36° 一條（±18°, ±54°, ±90°, ±126°, ±162°），避開 0° 前中開襟線
OUTFIT_SKIRT_ANGLES = [18.0, 54.0, 90.0, 126.0, 162.0, -162.0, -126.0, -90.0, -54.0, -18.0]
OUTFIT_SKIRT_STEP = 36.0


def add_outfit_chains(arm: bpy.types.Object, shape, gauze_res) -> dict[str, dict]:
    """
    建立 R4a-2 新衣物彈簧鏈骨：
      - 內裙＋外紗擺共用：10 條 × 4 節（skirt_0..9，父骨 pelvis），角度 ±18°, ±54°, ±90°, ±126°, ±162°
      - 外紗兩側最長斜尖：2 條 × 3 節（gauze_tip_l / gauze_tip_r，父骨 pelvis）
      - 闊袖：左右各 1 條 × 3 節（sleeve_l / sleeve_r，父骨 lowerarm_l/r，由手臂軸向下偏外 3 cm 起）
    """
    chains: dict[str, dict] = {}
    P_g = np.array([v.co for v in gauze_res.obj.data.vertices], dtype=np.float64)
    vlayer = gauze_res.vert_layer
    pattern = gauze_res.pattern
    cy = float(shape.center(0.5))

    # 1) 10 條 × 4 節共用裙鏈（貼著內裙外包絡再外偏 1.5 cm，位於內裙與外紗中層之間）
    for k, ang in enumerate(OUTFIT_SKIRT_ANGLES):
        th = math.radians(ang)
        J = np.array([
            shape.outer_point(z, th) + shape.normal_h(z, th) * 0.015
            for z in OUTFIT_SKIRT_Z
        ], dtype=np.float64)
        chains[f'skirt_{k}'] = {'joints': J, 'parent': 'pelvis', 'angle': ang, 'cy': cy}

    # 2) 2 條 × 3 節外紗兩側最長斜尖鏈（由最長層 layer 1 兩側尖欄實測座標取樣）
    ly1 = gauze_res.meta['layers'][0]
    s1, nr1, nc1, tip_c1 = int(ly1['start']), int(ly1['nr']), int(ly1['nc']), int(ly1['tip_c'])
    P_ly1 = P_g[s1:s1 + nr1 * nc1].reshape(nr1, nc1, 3)
    for side, col in (('l', tip_c1), ('r', nc1 - 1 - tip_c1)):
        col_pts = P_ly1[:, col, :]
        z_top_tip = min(0.72, float(col_pts[0, 2]) - 0.12)
        z_bot_tip = float(col_pts[-1, 2])
        zs_tip = np.linspace(z_top_tip, z_bot_tip, 4)
        # col_pts 的 z 由上往下遞減，用 -z 做線性內插
        z_neg = -col_pts[:, 2]
        J = np.column_stack([
            np.interp(-zs_tip, z_neg, col_pts[:, 0]),
            np.interp(-zs_tip, z_neg, col_pts[:, 1]),
            zs_tip,
        ])
        chains[f'gauze_tip_{side}'] = {'joints': J, 'parent': 'pelvis', 'side': side}

    # 3) 左右闊袖各 1 條 × 3 節（根部由 lowerarm 軸向下偏外約 3 cm 起，垂至袖底最低點）
    bones = {b.name: b for b in arm.data.bones}
    upper_m = vlayer == 0
    for side, sx in (('l', 1.0), ('r', -1.0)):
        la = bones[f'lowerarm_{side}']
        la_head = np.asarray(la.head_local, dtype=np.float64)
        la_tail = np.asarray(la.tail_local, dtype=np.float64)
        # 手臂軸（靠近肘下 25% 處）向下 3 cm、向外 3 cm
        root = la_head + 0.25 * (la_tail - la_head) + np.array([0.03 * sx, 0.0, -0.03], dtype=np.float64)
        sl = upper_m & (pattern[:, 0] * sx > 0.28)
        low = P_g[sl][int(np.argmin(P_g[sl][:, 2]))]
        J = np.array([root + (low - root) * t for t in (0.0, 0.35, 0.70, 1.0)], dtype=np.float64)
        chains[f'sleeve_{side}'] = {'joints': J, 'parent': f'lowerarm_{side}', 'side': side}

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


def _skirt_chain_ring_weights(p: np.ndarray, cy: float, skirt_chains: list[dict], allow_wrap_front: bool) -> dict[str, float]:
    """
    將點 p 分配至 10 條共用裙鏈：
      - allow_wrap_front=True（內裙）：全 360° 環狀線性內插；
      - allow_wrap_front=False（外紗擺）：嚴禁跨越 0° 前中開襟線混合（後中 ±180° 仍無縫連續）。
    """
    x, y, z = float(p[0]), float(p[1]), float(p[2])
    phi = math.degrees(math.atan2(x, -(y - cy))) % 360.0   # 0°=正前、180°=正後、360°=正前右緣
    # 按 phi 遞增排序：[18, 54, 90, 126, 162, 198, 234, 270, 306, 342]
    ordered = sorted(skirt_chains, key=lambda c: c['angle'] % 360.0)
    phis = [c['angle'] % 360.0 for c in ordered]

    if not allow_wrap_front and phi <= phis[0]:
        pairs = [(ordered[0], 1.0)]
    elif not allow_wrap_front and phi >= phis[-1]:
        pairs = [(ordered[-1], 1.0)]
    else:
        if phi <= phis[0] or phi >= phis[-1]:
            # 跨越 0°（僅內裙允許）
            d1 = (phis[0] - phi) % 360.0
            d2 = (phi - phis[-1]) % 360.0
            a1 = d2 / max(d1 + d2, 1e-6)
            pairs = [(ordered[0], a1), (ordered[-1], 1.0 - a1)]
        else:
            pairs = [(ordered[-1], 1.0)]
            for k in range(len(ordered) - 1):
                if phis[k] <= phi <= phis[k + 1]:
                    span = max(phis[k + 1] - phis[k], 1e-6)
                    a2 = (phi - phis[k]) / span
                    pairs = [(ordered[k], 1.0 - a2), (ordered[k + 1], a2)]
                    break

    zs = np.asarray(OUTFIT_SKIRT_Z, dtype=np.float64)
    s = float(np.interp(-z, -zs, np.arange(len(zs))))
    sk: dict[str, float] = {}
    for c, a in pairs:
        if a <= 0.0:
            continue
        for k, bn in enumerate(c['bones']):
            w_seg = 1.0 - abs(s - (k + 0.5))
            if w_seg > 0.0:
                sk[bn] = sk.get(bn, 0.0) + a * w_seg
    tot = sum(sk.values()) or 1.0
    return {k: v / tot for k, v in sk.items()}


def inner_skirt_weights(sk_obj: bpy.types.Object, shape, body: bpy.types.Object, bw: Weights,
                        chains: dict[str, dict]) -> Weights:
    """內裙（含襯裙邊）：全環按角度插值 10 條共用裙鏈，腰頭處平滑過渡回軀幹權重"""
    P = np.array([v.co for v in sk_obj.data.vertices], dtype=np.float64)
    base = transfer(P, body, bw)
    cy = float(shape.center(0.5))
    z_top = float(shape.z_top)
    skirt_chains = [c for name, c in chains.items() if name.startswith('skirt_')]
    out: Weights = []
    for i, p in enumerate(P):
        sk_w = _skirt_chain_ring_weights(p, cy, skirt_chains, allow_wrap_front=True)
        t_sk = float(kit.smoothstep(z_top - 0.01, z_top - 0.13, float(p[2])))
        out.append(mix(base[i], sk_w, t_sk))
    return out


def gauze_weights(gauze_res, shape, body: bpy.types.Object, bw: Weights,
                  arm: bpy.types.Object, chains: dict[str, dict]) -> Weights:
    """
    外紗權重（上身廣袖＋3 層前開斜尖紗擺）：
      - 上身軀幹：身體權重轉移；
      - 袖頂貼手臂處：沿用與皮膚一致的 upperarm／lowerarm 轉移權重，防止肘彎撕裂；
      - 垂落廣袖袋：離手臂軸越遠越平滑過渡到 sleeve_l/r 鏈；
      - 3 層紗擺：共用 10 條 skirt_* 鏈（絕不跨 0° 混合，讓倒 V 前開襟自然張開），
        兩側最長斜尖平滑混入 gauze_tip_l/r 鏈。
    """
    P = np.array([v.co for v in gauze_res.obj.data.vertices], dtype=np.float64)
    vlayer = gauze_res.vert_layer
    pattern = gauze_res.pattern
    base = transfer(P, body, bw)
    bones = {b.name: b for b in arm.data.bones}
    cy = float(shape.center(0.5))
    z_top = float(shape.z_top)
    skirt_chains = [c for name, c in chains.items() if name.startswith('skirt_')]
    out: Weights = []

    for i, p in enumerate(P):
        ly = int(vlayer[i])
        if ly == 0:
            w = base[i]
            px = float(pattern[i, 0])
            sleeve = float(kit.smoothstep(0.22, 0.30, abs(px)))
            if sleeve > 0.0:
                side = 'l' if px >= 0.0 else 'r'
                ua, la = bones[f'upperarm_{side}'], bones[f'lowerarm_{side}']
                hd = bones[f'hand_{side}']
                segs = (
                    (np.asarray(ua.head_local), np.asarray(la.head_local)),
                    (np.asarray(la.head_local), np.asarray(la.tail_local)),
                    (np.asarray(hd.head_local), np.asarray(hd.tail_local)),
                )
                best_d = 1e9
                axis_z = float(la.head_local[2])
                for a, b in segs:
                    ab = b - a
                    t = float(np.clip((p - a) @ ab / max(float(ab @ ab), 1e-12), 0.0, 1.0))
                    proj = a + t * ab
                    d = float(np.linalg.norm(p - proj))
                    if d < best_d:
                        best_d = d
                        axis_z = float(proj[2])
                # 貼手臂區域（d < 8.5 cm 或在手臂軸上方）保持皮膚轉移權重；下方垂簾過渡到袖鏈
                hang = float(kit.smoothstep(0.085, 0.22, best_d)) * float(kit.smoothstep(axis_z + 0.01, axis_z - 0.05, float(p[2])))
                if hang > 0.0:
                    c_sl = chains[f'sleeve_{side}']
                    sw = chain_weights(p, c_sl['joints'], c_sl['bones'])
                    w = mix(w, sw, sleeve * hang)
            out.append(w)
        else:
            sk_w = _skirt_chain_ring_weights(p, cy, skirt_chains, allow_wrap_front=False)
            # 兩側最長斜尖平滑混入額外飄尾鏈 gauze_tip_l/r
            ang = math.degrees(math.atan2(float(p[0]), -(float(p[1]) - cy)))
            side = 'l' if ang >= 0.0 else 'r'
            tip_ang = 94.0 if side == 'l' else -94.0
            d_ang = abs((ang - tip_ang + 180.0) % 360.0 - 180.0)
            tip_scale = 0.65 if ly == 1 else (0.35 if ly == 2 else 0.0)
            tip_w = tip_scale * float(kit.smoothstep(28.0, 4.0, d_ang)) * float(kit.smoothstep(0.72, 0.34, float(p[2])))
            if tip_w > 0.0 and f'gauze_tip_{side}' in chains:
                ct = chains[f'gauze_tip_{side}']
                sk_w = mix(sk_w, chain_weights(p, ct['joints'], ct['bones']), tip_w)
            t_sk = float(kit.smoothstep(z_top - 0.01, z_top - 0.13, float(p[2])))
            out.append(mix(base[i], sk_w, t_sk))
    return out


# ───────────────────────── 彈簧骨設定（給遊戲） ─────────────────────────

def _resample(C: np.ndarray, n: int) -> np.ndarray:
    """沿弧長均勻取 n 點"""
    d = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))]
    s = np.linspace(0.0, d[-1], n)
    return np.column_stack([np.interp(s, d, C[:, k]) for k in range(3)])


def _make_chain_bones(arm: bpy.types.Object, chains: dict[str, dict]) -> None:
    """按 chains[name]['joints'] 喺骨架加鏈骨（name_01、name_02…），寫返 chains[name]['bones']"""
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


def add_pibo_chains(arm: bpy.types.Object, meta: dict) -> dict[str, dict]:
    """
    披帛彈簧鏈（R4c-2）：
      - 左右垂落段各 6 節（pibo_l / pibo_r，父骨 upperarm），由繞臂出口垂到尾尖；
      - 背後 U 字段左右半邊各 3 節（pibo_bu_l / pibo_bu_r，父骨 spine_03），由臂後端垂到 U 底中線。
        U 字唔做成一條由右臂穿到左臂嘅鏈（彈簧鏈只可以一端固定），所以由兩端各自垂落，喺 U 底會合。
    """
    seg = meta['segments']
    chains: dict[str, dict] = {}
    for side, key in (('r', 'right_hang'), ('l', 'left_hang')):
        C = np.asarray(seg[key]['centerline'], dtype=np.float64)
        if C[0, 2] < C[-1, 2]:
            C = C[::-1]
        chains[f'pibo_{side}'] = {'joints': _resample(C, 7), 'parent': f'upperarm_{side}', 'side': side}
    B = np.asarray(seg['back_u']['centerline'], dtype=np.float64)
    k = int(np.argmin(B[:, 2]))
    halves = {'r': B[:k + 1], 'l': B[k:][::-1]} if B[0, 0] < 0 else {'l': B[:k + 1], 'r': B[k:][::-1]}
    for side, H in halves.items():
        chains[f'pibo_bu_{side}'] = {'joints': _resample(H, 4), 'parent': 'spine_03', 'side': side}
    _make_chain_bones(arm, chains)
    return chains


def pibo_weights(obj: bpy.types.Object, meta: dict, chains: dict[str, dict],
                 body: bpy.types.Object, bw: Weights) -> Weights:
    """
    披帛權重：繞臂段 = 身體權重轉移（上臂為主，跟手）；垂落段 = 垂落鏈；
    背後 U 字段 = 左右半鏈（按 U 底中線分邊），近臂後兩端 30% 弧長平滑混返身體權重，接位唔會扯裂。
    """
    P = np.array([v.co for v in obj.data.vertices], dtype=np.float64)
    nc = int(meta['n_cols'])
    W_body = transfer(P, body, bw)
    W: Weights = [dict(w) for w in W_body]
    seg = meta['segments']
    for side, key in (('r', 'right_hang'), ('l', 'left_hang')):
        r0, r1 = seg[key]['vert_rows']
        c = chains[f'pibo_{side}']
        for i in range(r0 * nc, r1 * nc):
            W[i] = chain_weights(P[i], c['joints'], c['bones'])
    r0, r1 = seg['back_u']['vert_rows']
    for i in range(r0 * nc, r1 * nc):
        p = P[i]
        side = 'l' if p[0] > 0 else 'r'
        c = chains[f'pibo_bu_{side}']
        J = c['joints']
        wc = chain_weights(p, J, c['bones'])
        # 弧長位置：0 = 臂後端，1 = U 底
        L = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(J, axis=0), axis=1))]
        best = (1e9, 0.0)
        for k in range(len(J) - 1):
            ab = J[k + 1] - J[k]
            t = float(np.clip((p - J[k]) @ ab / (ab @ ab), 0, 1))
            d = float(np.linalg.norm(p - (J[k] + t * ab)))
            if d < best[0]:
                best = (d, (L[k] + t * (L[k + 1] - L[k])) / L[-1])
        t_body = 1.0 - float(kit.smoothstep(0.0, 0.30, best[1]))
        W[i] = mix(wc, W_body[i], t_body)
    return W


def _collider_point(bones: dict[str, bpy.types.Bone], name: str, offset: list[float] | None) -> np.ndarray:
    """求膠囊端點在骨架靜止姿勢的世界座標（支援骨局部偏移，如 Head→頭頂）"""
    b = bones[name]
    if not offset:
        return np.asarray(b.head_local, dtype=np.float64)
    return np.asarray(b.matrix_local @ Vector(offset), dtype=np.float64)


def spring_config(chains: dict[str, dict], arm: bpy.types.Object) -> dict:
    """
    彈簧骨參數與碰撞體（骨名、局部偏移、半徑），遊戲內 SpringBones 讀這份設定。
    數值單位：公尺、秒；stiffness 為回到靜止方向的力，drag 為阻尼，gravity 為重力比例。
    """
    out_chains = []
    for name, c in chains.items():
        if name.startswith('skirt'):
            out_chains.append({'bones': c['bones'], 'stiffness': 0.72, 'drag': 0.42, 'gravity': 0.35, 'radius': 0.02,
                               'colliders': ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r']})
        elif name.startswith('gauze'):
            out_chains.append({'bones': c['bones'], 'stiffness': 0.45, 'drag': 0.35, 'gravity': 0.25, 'radius': 0.02,
                               'colliders': ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r']})
        elif name.startswith('sleeve'):
            side = name[-1]
            out_chains.append({'bones': c['bones'], 'stiffness': 0.40, 'drag': 0.38, 'gravity': 0.55, 'radius': 0.035,
                               'colliders': ['spine', 'pelvis', f'thigh_{side}', f'upperarm_{side}']})
        elif name.startswith('pibo_bu'):
            # 披帛背後 U 字半鏈：輕紗，比後髮挺少少、唔好向前擺入頭髮（碰撞體包住上下背）
            out_chains.append({'bones': c['bones'], 'stiffness': 0.50, 'drag': 0.45, 'gravity': 0.40, 'radius': 0.025,
                               'colliders': ['upper_back', 'lower_back', 'pelvis']})
        elif name.startswith('pibo'):
            # 披帛垂落段：輕飄、重力大，碰撞體擋住盆骨同同側大小腿，唔掃入內裙
            side = name[-1]
            out_chains.append({'bones': c['bones'], 'stiffness': 0.32, 'drag': 0.40, 'gravity': 0.60, 'radius': 0.03,
                               'colliders': ['pelvis', f'thigh_{side}', f'calf_{side}']})
        elif name.startswith('hair_back'):
            # 後髮：比袖更柔順流暢，重力與阻尼適中，跑步／翻滾時自然飄動且不穿背與肩
            # 使用獨立的 upper_back / lower_back 碰撞體，包住外紗與腰封厚度，確保彈簧不會將頭髮拉入衣服
            out_chains.append({'bones': c['bones'], 'stiffness': 0.28, 'drag': 0.38, 'gravity': 0.70, 'radius': 0.020,
                               'colliders': ['head', 'neck', 'upper_back', 'lower_back', 'shoulder_l', 'shoulder_r']})
        elif name.startswith('hair_side'):
            # 兩側鬢髮：略硬於後髮以柔順垂於胸前，避開頭、頸、胸背與同側肩
            side = name[-1]
            out_chains.append({'bones': c['bones'], 'stiffness': 0.36, 'drag': 0.42, 'gravity': 0.65, 'radius': 0.016,
                               'colliders': ['head', 'neck', 'upper_back', 'lower_back', f'shoulder_{side}']})
        elif name.startswith('hair_ribbon'):
            # 紅髮帶長尾：絲綢輕盈，比後髮略輕飄但由碰撞體擋住不穿背與肩
            out_chains.append({'bones': c['bones'], 'stiffness': 0.25, 'drag': 0.32, 'gravity': 0.55, 'radius': 0.018,
                               'colliders': ['head', 'neck', 'upper_back', 'lower_back', 'shoulder_l', 'shoulder_r']})
        else:
            raise ValueError(f'未知彈簧鏈類型：{name}')

    assert len(out_chains) == len(chains), 'out_chains 必須與 chains 一一對應'

    bones = {b.name: b for b in arm.data.bones}
    head_len = float(bones['Head'].length)

    def _fwd_offset(bone_name: str, dy_forward: float) -> list[float]:
        """將世界前方（−Y）偏移換算至骨頭局部空間，讓脊柱碰撞膠囊居中於胸背幾何中心"""
        bn = bones[bone_name]
        p_world = bn.head_local + Vector((0.0, -dy_forward, 0.0))
        loc = bn.matrix_local.inverted() @ p_world
        return [round(float(loc.x), 4), round(float(loc.y), 4), round(float(loc.z), 4)]

    # 碰撞膠囊：兩個骨頭端點（可選局部偏移）之間的線段 + 半徑（不依賴骨頭局部軸向）。
    # 半徑上限涵蓋外紗與腰封厚度；再按綁定姿勢自動收窄，保證靜止時沒有任何鏈節落在膠囊裡。
    colliders = {
        'pelvis': {'from': 'pelvis', 'to': 'spine_01', 'radius': 0.16},
        'spine': {'from': 'spine_02', 'to': 'spine_03', 'radius': 0.13},
        'thigh_l': {'from': 'thigh_l', 'to': 'calf_l', 'radius': 0.10},
        'thigh_r': {'from': 'thigh_r', 'to': 'calf_r', 'radius': 0.10},
        'calf_l': {'from': 'calf_l', 'to': 'foot_l', 'radius': 0.075},
        'calf_r': {'from': 'calf_r', 'to': 'foot_r', 'radius': 0.075},
        'upperarm_l': {'from': 'upperarm_l', 'to': 'lowerarm_l', 'radius': 0.065},
        'upperarm_r': {'from': 'upperarm_r', 'to': 'lowerarm_r', 'radius': 0.065},
        # 頭髮用上半身與頭頸碰撞體：包住外紗、交領與腰封厚度（軸心略靠背側，並延伸 lower_back 至 pelvis）
        'head': {
            'from': 'Head', 'to': 'Head',
            'fromOffset': [0.0, 0.02, 0.0],
            'toOffset': [0.0, round(max(head_len, 0.12), 4), 0.0],
            'radius': 0.095,
        },
        'neck': {'from': 'neck_01', 'to': 'Head', 'radius': 0.065},
        'upper_back': {
            'from': 'spine_03', 'to': 'spine_03',
            'fromOffset': _fwd_offset('spine_03', 0.012),
            # 終點停於肩胛上緣（spine_03 往上 7 cm，唔伸入較幼嘅後頸），避免膠囊被頸部髮根壓細，確保包住上背外紗厚度
            'toOffset': [round(float(v), 4) for v in (
                bones['spine_03'].matrix_local.inverted()
                @ (bones['spine_03'].head_local + Vector((0.0, -0.010, 0.070)))
            )],
            'radius': 0.145,
        },
        'lower_back': {
            'from': 'pelvis', 'to': 'spine_03',
            'fromOffset': _fwd_offset('pelvis', 0.010),
            'toOffset': _fwd_offset('spine_03', 0.012),
            'radius': 0.155,
        },
        'shoulder_l': {'from': 'clavicle_l', 'to': 'upperarm_l', 'radius': 0.105},
        'shoulder_r': {'from': 'clavicle_r', 'to': 'upperarm_r', 'radius': 0.105},
    }
    min_radii = {'neck': 0.032, 'shoulder_l': 0.036, 'shoulder_r': 0.036, 'upperarm_l': 0.035, 'upperarm_r': 0.035}
    for key, col in colliders.items():
        a = _collider_point(bones, col['from'], col.get('fromOffset'))
        b = _collider_point(bones, col['to'], col.get('toOffset'))
        ab = b - a
        ab_len2 = float(ab @ ab)
        gap = col['radius']
        for cfg, (_name, c) in zip(out_chains, chains.items()):
            if key not in cfg['colliders']:
                continue
            for j in c['joints'][1:]:
                t = float(np.clip((j - a) @ ab / ab_len2, 0.0, 1.0)) if ab_len2 > 1e-12 else 0.0
                d = float(np.linalg.norm(j - (a + t * ab)))
                gap = min(gap, d - cfg['radius'] - 0.004)
        col['radius'] = round(max(min_radii.get(key, 0.045), gap), 4)
    # 驗證靜止時零鏈節落在對應碰撞膠囊內
    inside_cnt = 0
    for cfg, (_name, c) in zip(out_chains, chains.items()):
        for key in cfg['colliders']:
            col = colliders[key]
            a = _collider_point(bones, col['from'], col.get('fromOffset'))
            b = _collider_point(bones, col['to'], col.get('toOffset'))
            ab = b - a
            ab_len2 = float(ab @ ab)
            for j in c['joints'][1:]:
                t = float(np.clip((j - a) @ ab / ab_len2, 0.0, 1.0)) if ab_len2 > 1e-12 else 0.0
                d = float(np.linalg.norm(j - (a + t * ab)))
                if d < col['radius'] + cfg['radius']:
                    inside_cnt += 1
    print('  碰撞膠囊半徑：' + '、'.join(f"{k} {v['radius'] * 100:.1f}cm" for k, v in colliders.items())
          + f'（靜止穿入節數 {inside_cnt}）')
    return {'chains': out_chains, 'colliders': colliders}
