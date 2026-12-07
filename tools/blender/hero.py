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

import math
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Quaternion, Vector  # noqa: E402

import kit  # noqa: E402
import mhdata  # noqa: E402

UAL = kit.ROOT / 'assets-src' / 'ual' / 'UAL1_Standard.glb'
OUT = kit.OUT / 'hero'

# ───────────────────────── 外形參數 ─────────────────────────

# 宏參數：25 歲成年女性、東亞、略纖細。height 由 STATURE 反求（二分法），不手調
BODY = dict(gender=0.0, age=0.5, muscle=0.42, weight=0.4, proportions=0.85, height=0.5, cupsize=0.5, firmness=0.6,
            race={'asian': 1.0})
STATURE = 1.63  # 目標身高（公尺）

# 臉部：甜美型（圓潤臉形、大而微下垂的眼、小巧上翹的鼻、豐潤小嘴、窄小下巴、飽滿蘋果肌、細長頸）。
# (目標, 權重)；含 {s} 者左右各套一次。
FACE: list[tuple[str, float]] = [
    ('head/head-round', 0.45), ('head/head-oval', 0.3), ('head/head-scale-vert-decr', 0.15),
    ('eyes/{s}-eye-scale-incr', 0.55), ('eyes/{s}-eye-height2-incr', 0.35), ('eyes/{s}-eye-trans-down', 0.15),
    ('eyes/{s}-eye-bag-decr', 0.4),
    ('nose/nose-scale-horiz-decr', 0.3), ('nose/nose-scale-vert-decr', 0.35), ('nose/nose-point-up', 0.35),
    ('nose/nose-volume-decr', 0.3), ('nose/nose-hump-decr', 0.4), ('nose/nose-point-width-decr', 0.3),
    ('mouth/mouth-scale-horiz-decr', 0.25), ('mouth/mouth-lowerlip-volume-incr', 0.35), ('mouth/mouth-upperlip-volume-incr', 0.25),
    ('mouth/mouth-cupidsbow-incr', 0.35), ('mouth/mouth-angles-up', 0.25),
    ('chin/chin-width-decr', 0.35), ('chin/chin-height-decr', 0.2), ('chin/chin-bones-decr', 0.3), ('chin/chin-prominent-decr', 0.15),
    ('cheek/{s}-cheek-volume-incr', 0.35), ('cheek/{s}-cheek-bones-decr', 0.25),
    ('neck/neck-scale-horiz-decr', 0.2), ('neck/measure-neck-height-incr', 0.25),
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
    for path, w in FACE:
        if '{s}' in path:
            out += [(path.format(s='l'), w), (path.format(s='r'), w)]
        else:
            out.append((path, w))
    return out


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
    """眼球：位置與大小取自基礎網格的眼球輔助幾何，綁在頭骨"""
    out = []
    for side, c, r in info['eyes']:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=r, location=tuple(c))
        o = bpy.context.active_object
        o.name = f'Eye_{side}'
        # 球的 −y 極（瞳孔）朝前：UV 球的極軸是 z，轉 90° 讓極點朝 −y
        o.rotation_euler = (math.pi / 2, 0, 0)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
        for p in o.data.polygons:
            p.use_smooth = True
        vg = o.vertex_groups.new(name='Head')
        vg.add(list(range(len(o.data.vertices))), 1.0, 'REPLACE')
        o.parent = arm
        m = o.modifiers.new('rig', 'ARMATURE')
        m.object = arm
        out.append(o)
    return out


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
    R_aligned = {}
    for b in names:
        yt = Mt[b].to_3x3().col[1].normalized()
        ys = Ms[b].to_3x3().col[1].normalized()
        A = yt.rotation_difference(ys)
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
        export_materials='NONE', export_yup=True, export_tangents=False, export_morph=False,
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
    skin = bpy.data.materials.new('skin_check')
    skin.diffuse_color = (0.8, 0.62, 0.52, 1)
    skin.use_nodes = True
    skin.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.8, 0.62, 0.52, 1)
    for m in meshes:
        m.data.materials.clear()
        m.data.materials.append(skin)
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


def main() -> None:
    t0 = time.time()
    kit.reset_scene()
    print('主角階段一：身體、骨架、動畫')
    body, arm, info = build_body()
    eyes = build_eyes(arm, info)
    retarget(arm)
    OUT.mkdir(parents=True, exist_ok=True)
    export(arm, [body, *eyes], OUT / 'hero_body.glb')
    render_poses(arm, [body, *eyes], [('', 0), ('idle', 20), ('run', 8), ('swordAttack', 14), ('roll', 10)], OUT / 'hero_poses.png')
    print(f'完成 {time.time() - t0:.1f}s')


if __name__ == '__main__':
    main()
