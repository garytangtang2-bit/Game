"""
Blender 無頭烘焙共用工具（高模 → 低模：法線、AO、顏色）。

執行環境：Blender 以 Python 模組形式安裝（PyPI 的 bpy，Python 3.13）：
    python3.13 -m venv ~/venvs/blender && ~/venvs/blender/bin/pip install bpy==5.3.0
    ~/venvs/blender/bin/python tools/blender/build_all.py

座標慣例（與 Blender 相同）：Z 向上、單位公尺。glTF 匯出時自動轉成 Y 向上。
影像慣例：numpy 陣列第 0 列 = 圖的上方；Blender 影像像素由下往上存，寫入／讀出時翻轉。
輸出（每個資產）：assets-src/blender/<name>/<name>.glb（只有幾何、UV、切線）
                 與 <name>_albedo.png、<name>_normal.png、<name>_arm.png，
由 tools/assets/build-models.mjs 組成材質、轉 KTX2。
"""
from __future__ import annotations

import os
from pathlib import Path

import bpy
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'assets-src' / 'blender'


# ───────────────────────── 場景 ─────────────────────────

def reset_scene(samples: int = 64) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = samples
    scn.render.bake.margin = 16
    scn.render.bake.margin_type = 'EXTEND'


def link(obj: bpy.types.Object) -> bpy.types.Object:
    bpy.context.scene.collection.objects.link(obj)
    return obj


def mesh_object(name: str, verts: list, faces: list) -> bpy.types.Object:
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    me.validate()
    me.update()
    return link(bpy.data.objects.new(name, me))


def apply_modifiers(obj: bpy.types.Object) -> None:
    """把修改器套用進網格（以依賴圖求值後的結果取代原網格）"""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    obj.modifiers.clear()
    old = obj.data
    obj.data = me
    bpy.data.meshes.remove(old)


def voxel_remesh(obj: bpy.types.Object, voxel: float) -> None:
    m = obj.modifiers.new('remesh', 'REMESH')
    m.mode = 'VOXEL'
    m.voxel_size = voxel
    m.adaptivity = 0.0
    m.use_smooth_shade = True
    apply_modifiers(obj)


def shade_smooth(obj: bpy.types.Object) -> None:
    for p in obj.data.polygons:
        p.use_smooth = True


# ───────────────────────── 輪廓擠出體 ─────────────────────────

def extrude_outline(name: str, outline: np.ndarray, thickness: float) -> bpy.types.Object:
    """
    2D 輪廓（N×2，x 與 z，逆時針）沿 Y 擠出成實體：前後兩個蓋面 + 一圈側面。
    蓋面以耳切法三角化（輪廓可以是凹多邊形）。
    """
    n = len(outline)
    h = thickness / 2
    verts = [(x, -h, z) for x, z in outline] + [(x, h, z) for x, z in outline]
    tris = triangulate(outline)
    faces = []
    # 輪廓在 xz 平面逆時針（x 右、z 上）：(a, b, c) 的法線為 X × Z = −Y，正好是前面（y = −h）
    for a, b, c in tris:
        faces.append((a, b, c))
        faces.append((a + n, c + n, b + n))
    # 側面 (i, i+n, j+n, j)：法線 = Y × 切線，逆時針輪廓即朝外
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, i + n, j + n, j))
    return mesh_object(name, verts, faces)


def triangulate(poly: np.ndarray) -> list[tuple[int, int, int]]:
    """耳切法（簡單多邊形，逆時針）"""
    idx = list(range(len(poly)))
    out = []

    def area2(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    def inside(p, a, b, c):
        return area2(a, b, p) >= 0 and area2(b, c, p) >= 0 and area2(c, a, p) >= 0

    guard = 0
    while len(idx) > 3 and guard < 100000:
        guard += 1
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = poly[i0], poly[i1], poly[i2]
            if area2(a, b, c) <= 1e-12:
                continue
            if any(inside(poly[j], a, b, c) for j in idx if j not in (i0, i1, i2)):
                continue
            out.append((i0, i1, i2))
            idx.pop(k)
            break
        else:
            raise RuntimeError('耳切法失敗：輪廓自交或方向錯誤')
    out.append((idx[0], idx[1], idx[2]))
    return out


# ───────────────────────── 影像 ─────────────────────────

def image_to_array(img: bpy.types.Image) -> np.ndarray:
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    return np.flipud(px.reshape(h, w, 4))


def save_png(arr: np.ndarray, path: Path, srgb: bool = False) -> None:
    """arr 0..1 線性；srgb=True 時轉 sRGB 再存（顏色貼圖）"""
    a = np.clip(arr, 0, 1)
    if srgb:
        a = np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(a, 1 / 2.4) - 0.055)
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray((a * 255 + 0.5).astype(np.uint8)).save(path)


# ───────────────────────── 烘焙 ─────────────────────────

def bake(lo: bpy.types.Object, hi: bpy.types.Object | None, kind: str, size: int, extrusion: float = 0.01,
         non_color: bool = True, samples: int | None = None) -> np.ndarray:
    """
    把 hi（None 時烘焙 lo 自身）烘焙到 lo 的 UV。kind：'NORMAL'、'AO'、'DIFFUSE'（只取顏色）。
    回傳 H×W×4（第 0 列為圖上方）。
    """
    scn = bpy.context.scene
    if samples is not None:
        scn.cycles.samples = samples
    img = bpy.data.images.new(f'{lo.name}_{kind}', size, size, alpha=False, float_buffer=True)
    if non_color:
        img.colorspace_settings.name = 'Non-Color'
    mat = lo.active_material
    if mat is None:
        mat = bpy.data.materials.new(f'{lo.name}_bake')
        lo.data.materials.append(mat)
    nt = mat.node_tree
    node = nt.nodes.new('ShaderNodeTexImage')
    node.image = img
    nt.nodes.active = node
    bpy.ops.object.select_all(action='DESELECT')
    lo.select_set(True)
    if hi is not None:
        hi.select_set(True)
    bpy.context.view_layer.objects.active = lo
    bk = scn.render.bake
    bk.use_selected_to_active = hi is not None
    bk.cage_extrusion = extrusion
    bk.normal_space = 'TANGENT'
    if kind == 'DIFFUSE':
        bk.use_pass_direct = False
        bk.use_pass_indirect = False
        bk.use_pass_color = True
    bpy.ops.object.bake(type=kind)
    out = image_to_array(img)
    nt.nodes.remove(node)
    return out


def export_glb(obj: bpy.types.Object, path: Path) -> None:
    """只匯出此物件（幾何、UV、切線、法線），材質由 build-models.mjs 組裝"""
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format='GLB', use_selection=True,
        export_tangents=True, export_normals=True, export_texcoords=True,
        export_materials='NONE', export_apply=True, export_yup=True,
    )


class Nodes:
    """著色節點的小工具：以函式呼叫組合節點圖，避免逐一 new + link 的樣板碼"""

    def __init__(self, mat: bpy.types.Material):
        self.nt = mat.node_tree
        for n in list(self.nt.nodes):
            self.nt.nodes.remove(n)

    def node(self, kind: str, inputs: dict | None = None, **props):
        n = self.nt.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in (inputs or {}).items():
            sock = n.inputs[k]
            if isinstance(v, bpy.types.NodeSocket):
                self.nt.links.new(v, sock)
            else:
                sock.default_value = v
        return n

    def math(self, op: str, a, b=0.0, clamp: bool = False):
        n = self.nt.nodes.new('ShaderNodeMath')
        n.operation = op
        n.use_clamp = clamp
        for i, v in enumerate((a, b)):
            if isinstance(v, bpy.types.NodeSocket):
                self.nt.links.new(v, n.inputs[i])
            else:
                n.inputs[i].default_value = v
        return n.outputs[0]

    def remap(self, v, a: float, b: float, lo: float = 0.0, hi: float = 1.0):
        n = self.node('ShaderNodeMapRange', {'Value': v, 'From Min': a, 'From Max': b, 'To Min': lo, 'To Max': hi})
        n.clamp = True
        return n.outputs['Result']

    def mix(self, fac, a, b, blend: str = 'MIX'):
        n = self.nt.nodes.new('ShaderNodeMixRGB')
        n.blend_type = blend
        for sock, v in zip(n.inputs, (fac, a, b)):
            if isinstance(v, bpy.types.NodeSocket):
                self.nt.links.new(v, sock)
            elif isinstance(v, (tuple, list)):
                sock.default_value = (*v, 1.0) if len(v) == 3 else v
            else:
                sock.default_value = v
        return n.outputs['Color']

    def link(self, a, b):
        self.nt.links.new(a, b)


def carved_wood_material(name: str, c_dark: tuple, c_light: tuple, dust: tuple, raw: tuple,
                         grain_axis: str = 'Z', rough: float = 0.62) -> bpy.types.Material:
    """
    高模用的舊木雕材質（供 DIFFUSE、ROUGHNESS 烘焙；顏色皆為線性）：
    - 底色：波紋紋理模擬木紋（沿 grain_axis），加雜訊斑駁
    - 凹處：以 AO 節點（只算自身、2cm 內）壓暗；朝上的凹處再積一層灰塵（比深色漆面淺、較粗糙）
    - 凸邊：以 Pointiness 偵測，磨掉漆面露出較淺的原木（較光滑）
    """
    mat = bpy.data.materials.new(name)
    N = Nodes(mat)
    out = N.node('ShaderNodeOutputMaterial')
    bsdf = N.node('ShaderNodeBsdfPrincipled')
    tc = N.node('ShaderNodeTexCoord')
    # 木紋：波紋沿某軸 → 把該軸拉長、其餘兩軸壓縮成細紋
    sx, sy, sz = {'X': (0.15, 1, 1), 'Y': (1, 0.15, 1), 'Z': (1, 1, 0.15)}[grain_axis]
    mp = N.node('ShaderNodeMapping', {'Vector': tc.outputs['Object'], 'Scale': (sx * 9, sy * 9, sz * 9)})
    wave = N.node('ShaderNodeTexWave', {'Vector': mp.outputs['Vector'], 'Scale': 3.0, 'Distortion': 6.0, 'Detail': 4.0, 'Detail Roughness': 0.6},
                  wave_type='RINGS', rings_direction='SPHERICAL', wave_profile='SIN')
    noise = N.node('ShaderNodeTexNoise', {'Vector': tc.outputs['Object'], 'Scale': 14.0, 'Detail': 6.0, 'Roughness': 0.6})
    g = N.math('ADD', N.math('MULTIPLY', wave.outputs['Factor'], 0.4), N.math('MULTIPLY', noise.outputs['Factor'], 0.6))
    base = N.mix(N.remap(g, 0.2, 0.8, 0.15, 0.85), c_dark, c_light)
    ao = N.node('ShaderNodeAmbientOcclusion', {'Distance': 0.02}, samples=24, only_local=True)
    geo = N.node('ShaderNodeNewGeometry')
    sep = N.node('ShaderNodeSeparateXYZ', {'Vector': geo.outputs['Normal']})
    occl = N.math('SUBTRACT', 1.0, ao.outputs['AO'], clamp=True)
    # 深凹處壓暗
    base = N.mix(1.0, base, N.mix(N.remap(ao.outputs['AO'], 0.25, 1.0), (0.4, 0.4, 0.4), (1, 1, 1)), 'MULTIPLY')
    # 灰塵：凹處 × 朝上程度
    up = N.remap(sep.outputs['Z'], -0.1, 0.7)
    dust_f = N.math('ADD', N.math('MULTIPLY', N.math('MULTIPLY', occl, up), 1.1), N.math('MULTIPLY', occl, 0.15), clamp=True)
    dust_f = N.math('MULTIPLY', dust_f, N.remap(noise.outputs['Factor'], 0.3, 0.6, 0.5, 1.0))
    col = N.mix(dust_f, base, dust)
    # 磨損：凸邊
    wear = N.math('MULTIPLY', N.remap(geo.outputs['Pointiness'], 0.505, 0.56), N.remap(noise.outputs['Factor'], 0.35, 0.65, 0.4, 1.0))
    col = N.mix(N.math('MULTIPLY', wear, 0.6), col, raw)
    N.link(col, bsdf.inputs['Base Color'])
    r = N.math('ADD', rough, N.math('MULTIPLY', dust_f, 0.28))
    r = N.math('SUBTRACT', r, N.math('MULTIPLY', wear, 0.16), clamp=True)
    N.link(r, bsdf.inputs['Roughness'])
    N.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def smoothstep(a: float, b: float, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def write_outputs(name: str, albedo: np.ndarray, normal: np.ndarray, arm: np.ndarray) -> None:
    d = OUT / name
    save_png(albedo[:, :, :3], d / f'{name}_albedo.png', srgb=True)
    save_png(normal[:, :, :3], d / f'{name}_normal.png')
    save_png(arm[:, :, :3], d / f'{name}_arm.png')
    print(f'{name}: 貼圖已輸出到 {d}')


def env_info() -> str:
    return f'Blender {bpy.app.version_string}, CPU {os.cpu_count()}'
