"""
主角頭髮四視圖＋頭部特寫預覽腳本（Cycles 渲染）。

用法：
  C:/Users/garyt/venvs/blender/Scripts/python.exe tools/blender/dev/hair_view.py assets-src/dev/shots/hair_view.png

輸出五格橫拼圖：正（0°）／側（90°）／3/4（35°）／背（180°）／頭部特寫（3/4 近鏡），
同時於終端印出三角形總數、各部件邊界盒與驗收表對照。
"""
from __future__ import annotations

import math
from pathlib import Path
import sys

DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
sys.path.insert(0, str(DEV))

import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

import hair  # noqa: E402
import hero  # noqa: E402
import kit  # noqa: E402

SP = ROOT / 'assets-src' / 'dev'
(SP / 'shots').mkdir(parents=True, exist_ok=True)


def _tri_count(obj: bpy.types.Object) -> int:
    return sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)


def _bounds(verts: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    if len(verts) == 0:
        return None
    return verts.min(axis=0), verts.max(axis=0)


def _make_simple_mat(name: str, color: tuple[float, float, float, float], rough: float = 0.5,
                     subsurface: float = 0.0, sheen: float = 0.0, double_sided: bool = True) -> bpy.types.Material:
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not double_sided
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Roughness'].default_value = rough
    if subsurface > 0.0 and 'Subsurface Weight' in bsdf.inputs:
        bsdf.inputs['Subsurface Weight'].default_value = subsurface
        if 'Subsurface Scale' in bsdf.inputs:
            bsdf.inputs['Subsurface Scale'].default_value = 0.008
    if sheen > 0.0 and 'Sheen Weight' in bsdf.inputs:
        bsdf.inputs['Sheen Weight'].default_value = sheen
        bsdf.inputs['Sheen Roughness'].default_value = 0.4
    return m


def _make_hair_mat(name: str, tex: dict[str, Path], use_alpha: bool = True) -> bpy.types.Material:
    """Cycles 髮片材質：Principled BSDF＋髮絲貼圖＋透明通道＋法線＋微弱暖光澤"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = False
    nt = m.node_tree
    bsdf = nt.nodes['Principled BSDF']

    # 髮絲顏色與透明通道
    alb = nt.nodes.new('ShaderNodeTexImage')
    alb.image = bpy.data.images.load(str(tex['albedo']))
    alb.image.colorspace_settings.name = 'sRGB'
    nt.links.new(alb.outputs['Color'], bsdf.inputs['Base Color'])
    if use_alpha:
        nt.links.new(alb.outputs['Alpha'], bsdf.inputs['Alpha'])
        m.surface_render_method = 'BLENDED'

    # 法線圖（凸顯細密髮絲起伏與高光散射）
    if 'normal' in tex and tex['normal'].exists():
        n_img = nt.nodes.new('ShaderNodeTexImage')
        n_img.image = bpy.data.images.load(str(tex['normal']))
        n_img.image.colorspace_settings.name = 'Non-Color'
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nm.inputs['Strength'].default_value = 0.65
        nt.links.new(n_img.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])

    # 粗糙度（取自 ARM 綠通道，重映射至 0.44–0.62 避免薄髮片掠射處出現大片銳利白反光）
    if 'arm' in tex and tex['arm'].exists():
        a_img = nt.nodes.new('ShaderNodeTexImage')
        a_img.image = bpy.data.images.load(str(tex['arm']))
        a_img.image.colorspace_settings.name = 'Non-Color'
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(a_img.outputs['Color'], sep.inputs['Color'])
        mr = nt.nodes.new('ShaderNodeMapRange')
        mr.inputs['From Min'].default_value = 0.28
        mr.inputs['From Max'].default_value = 0.55
        mr.inputs['To Min'].default_value = 0.44
        mr.inputs['To Max'].default_value = 0.62
        nt.links.new(sep.outputs['Green'], mr.inputs['Value'])
        nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])
    else:
        bsdf.inputs['Roughness'].default_value = 0.50

    # 深棕黑暖色高光：壓低 IOR（1.18）與 Specular IOR Level（0.18）抑制菲涅爾白邊，
    # 關閉 Coat 並用深棕暖色 Specular Tint，且顯式接上 UVMap Tangent 避免預設徑向切線把高光拉成灰白帶
    if 'IOR' in bsdf.inputs:
        bsdf.inputs['IOR'].default_value = 1.18
    if 'Specular IOR Level' in bsdf.inputs:
        bsdf.inputs['Specular IOR Level'].default_value = 0.18
    if 'Specular Tint' in bsdf.inputs:
        bsdf.inputs['Specular Tint'].default_value = (0.38, 0.22, 0.14, 1.0)
    if 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = 0.0
    if 'Anisotropic' in bsdf.inputs:
        bsdf.inputs['Anisotropic'].default_value = 0.35
        tang = nt.nodes.new('ShaderNodeTangent')
        tang.direction_type = 'UV_MAP'
        tang.uv_map = 'UVMap'
        nt.links.new(tang.outputs['Tangent'], bsdf.inputs['Tangent'])
    return m


def _assign_mat(obj: bpy.types.Object, mat: bpy.types.Material) -> None:
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    kit.shade_smooth(obj)


def _add_preview_eyes_and_brows(body: bpy.types.Object, arm: bpy.types.Object, info: dict) -> list[bpy.types.Object]:
    """
    建立獨立於 skin.py / eyes.py 的輕量預覽眼球與眉毛標記（避免受其他任務並行修改影響），
    以便在正面與近鏡清楚檢查「瀏海遮額但見到眉同眼」。
    """
    extras: list[bpy.types.Object] = []
    # 眼球：在 info['eyes'] 位置放簡易帶虹膜材質的球體
    eye_mat = bpy.data.materials.new('PreviewEye')
    eye_mat.use_nodes = True
    nt = eye_mat.node_tree
    bsdf = nt.nodes['Principled BSDF']
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Object'], sep.inputs['Vector'])
    # 用局部 −y 方向判斷虹膜與瞳孔（眼球中心為原點）
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.86
    ramp.color_ramp.elements[0].color = (0.86, 0.84, 0.82, 1.0)   # 眼白
    ramp.color_ramp.elements[1].position = 0.88
    ramp.color_ramp.elements[1].color = (0.09, 0.05, 0.03, 1.0)   # 深棕虹膜
    el_p = ramp.color_ramp.elements.new(0.96)
    el_p.color = (0.01, 0.01, 0.01, 1.0)                          # 瞳孔
    neg_y = nt.nodes.new('ShaderNodeMath')
    neg_y.operation = 'MULTIPLY'
    neg_y.inputs[1].default_value = -1.0
    norm = nt.nodes.new('ShaderNodeVectorMath')
    norm.operation = 'NORMALIZE'
    nt.links.new(tc.outputs['Object'], norm.inputs[0])
    nt.links.new(norm.outputs['Vector'], sep.inputs['Vector'])
    nt.links.new(sep.outputs['Y'], neg_y.inputs[0])
    nt.links.new(neg_y.outputs[0], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.08

    for side, c, r in info['eyes']:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=r, location=tuple(c))
        eo = bpy.context.active_object
        eo.name = f'PreviewEye_{side}'
        _assign_mat(eo, eye_mat)
        extras.append(eo)

    # 眉毛參考條：貼於額表上方 0.6 mm，讓預覽圖能一目了然檢查眉與瀏海的相對高度
    bvh = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    brow_mat = _make_simple_mat('PreviewBrow', (0.05, 0.035, 0.028, 1.0), rough=0.7)
    m = hair.measure_head(body, arm, info)
    verts, faces = [], []
    for sign in (1.0, -1.0):
        xs = np.linspace(m.eye_x * 0.42, m.eye_x * 1.58, 12) * sign
        t = np.linspace(0.0, 1.0, len(xs))
        # 柳葉眉弧線：眉峰在約 65% 處
        zs = m.brow_z - 0.0025 + 0.0032 * np.sin(math.pi * t ** 0.85)
        hw = 0.0018 * (1.0 - 0.68 * t ** 1.3)
        off = len(verts)
        for i in range(len(xs)):
            orig = Vector((float(xs[i]), float(m.cranium_front_y - 0.12), float(zs[i])))
            hit, hn, _, _ = bvh.ray_cast(orig, Vector((0.0, 1.0, 0.0)), 0.25)
            p = np.array(hit if hit is not None else (xs[i], m.cranium_front_y, zs[i]), dtype=np.float64)
            n = np.array(hn if hit is not None else (0.0, -1.0, 0.0), dtype=np.float64)
            n /= np.linalg.norm(n) + 1e-9
            p = p + n * 0.0007
            verts.append((p[0], p[1], p[2] - float(hw[i])))
            verts.append((p[0], p[1], p[2] + float(hw[i])))
        for i in range(len(xs) - 1):
            a = off + i * 2
            faces.append((a, a + 2, a + 3, a + 1))
    bm_obj = kit.mesh_object('PreviewBrows', verts, faces)
    _assign_mat(bm_obj, brow_mat)
    extras.append(bm_obj)
    return extras


def _print_report(objs: dict[str, bpy.types.Object]) -> None:
    """列印三角形數、各部件邊界盒與驗收項目實測數字"""
    total_tris = 0
    print('\n================ 頭髮幾何與驗收報告 ================')
    for key, obj in objs.items():
        t = _tri_count(obj)
        total_tris += t
        V = np.array([v.co for v in obj.data.vertices], dtype=np.float64)
        b = _bounds(V)
        if b is None:
            print(f'  {key:8s} ({obj.name:12s}): {t:6d} tris  [空網格]')
        else:
            lo, hi = b
            print(f'  {key:8s} ({obj.name:12s}): {t:6d} tris  '
                  f'x=[{lo[0]:+.3f},{hi[0]:+.3f}] y=[{lo[1]:+.3f},{hi[1]:+.3f}] z=[{lo[2]:.3f},{hi[2]:.3f}]')
    print('  ----------------------------------------------------')
    print(f'  頭髮全部三角形合計: {total_tris} (目標 <= 20000)')

    hair_obj = objs['hair']
    head_top_z = float(hair_obj.get('head_top_z', 0.0))
    brow_z = float(hair_obj.get('brow_z', 0.0))
    eye_z = float(hair_obj.get('eye_z', 0.0))
    Vh = np.array([v.co for v in hair_obj.data.vertices], dtype=np.float64)

    def part_verts(pname: str) -> np.ndarray | None:
        rng = hair_obj.get(f'part_{pname}')
        if rng is None or len(Vh) == 0:
            return None
        s, e = int(rng[0]), int(rng[1])
        if e <= s:
            return None
        return Vh[s:e]

    def part_z(pname: str) -> tuple[float, float] | None:
        sub = part_verts(pname)
        if sub is None:
            return None
        return float(sub[:, 2].min()), float(sub[:, 2].max())

    print(f'  頭頂 z = {head_top_z:.4f} m, 眉峰 z = {brow_z:.4f} m, 眼中心 z = {eye_z:.4f} m')
    for label, pname in (('上半梳流', 'updo'), ('高髻', 'bun'), ('後髮', 'back'), ('空氣瀏海', 'bangs'), ('兩側鬢髮', 'sidelocks')):
        pz = part_z(pname)
        if pz is None:
            print(f'  [分區] {label:8s}: （尚未建立）')
        else:
            extra = ''
            if pname == 'bun' and head_top_z > 0:
                extra = f'  （高過頭頂 {(pz[1] - head_top_z) * 100:.2f} cm，目標 6–10 cm）'
            elif pname == 'back':
                extra = '  （目標最低 z: 0.85–0.92）'
            elif pname == 'sidelocks':
                extra = '  （目標最低 z: 1.12–1.22）'
            print(f'  [分區] {label:8s}: z=[{pz[0]:.4f}, {pz[1]:.4f}]{extra}')

    # 髻寬 ÷ 頭（連髮）寬：頭（連髮）寬取額頂與太陽穴區（eye_z - 0.01 以上、bun 以下）之 X 跨度
    bun_v = part_verts('bun')
    updo_v = part_verts('updo')
    scalp_v = np.array([v.co for v in objs['scalp'].data.vertices], dtype=np.float64)
    if bun_v is not None and updo_v is not None and len(scalp_v):
        bun_w = float(bun_v[:, 0].max() - bun_v[:, 0].min())
        head_pts = np.vstack([
            updo_v[updo_v[:, 2] >= eye_z - 0.015],
            scalp_v[scalp_v[:, 2] <= head_top_z + 0.005],
        ])
        head_w = float(head_pts[:, 0].max() - head_pts[:, 0].min())
        ratio = bun_w / max(head_w, 1e-6)
        print(f'  [比例] 髻寬 = {bun_w * 100:.2f} cm, 頭（連髮）寬 = {head_w * 100:.2f} cm, '
              f'髻寬/頭寬 = {ratio:.3f}  （目標 0.45–0.52）')

    rib_obj = objs['ribbon']
    Vr = np.array([v.co for v in rib_obj.data.vertices], dtype=np.float64)
    if len(Vr):
        print(f'  [髮帶] 紅髮帶  : z=[{Vr[:, 2].min():.4f}, {Vr[:, 2].max():.4f}]  （目標最低 z: 1.12–1.25）')
        for tlabel, tkey in (('左尾', 'part_tail_l'), ('右尾', 'part_tail_r')):
            tr = rib_obj.get(tkey)
            if tr is not None:
                s, e = int(tr[0]), int(tr[1])
                if e > s:
                    sub = Vr[s:e]
                    print(f'         {tlabel}    : z_min={sub[:, 2].min():.4f}, '
                          f'x=[{sub[:, 0].min():+.3f}, {sub[:, 0].max():+.3f}]')
    else:
        print('  [髮帶] 紅髮帶  : （尚未建立）')
    print('====================================================\n')


def main() -> None:
    out_path = Path(sys.argv[-1]) if len(sys.argv) > 1 else (SP / 'shots' / 'hair_view.png')
    out_path.parent.mkdir(parents=True, exist_ok=True)

    kit.reset_scene(samples=24)
    body, arm, info = hero.build_body()
    objs = hair.build_hair(body, arm, info)
    tex_dir = SP / 'hair_tex'
    tex = hair.hair_textures(tex_dir)

    # 身體皮膚（若已有快取皮膚貼圖亦直接用柔和膚色，免受 R2 並行改動干擾）
    _assign_mat(body, _make_simple_mat('PreviewSkin', (0.76, 0.56, 0.46, 1.0), rough=0.52, subsurface=0.15, double_sided=False))
    _add_preview_eyes_and_brows(body, arm, info)

    # 頭髮各部件材質
    scalp_mat = _make_simple_mat('HairScalpMat', (0.018, 0.013, 0.011, 1.0), rough=0.52, double_sided=True)
    hair_mat = _make_hair_mat('HairCardsMat', tex, use_alpha=True)
    jade_mat = _make_simple_mat('JadeHairpinMat', (0.86, 0.90, 0.85, 1.0), rough=0.18, subsurface=0.35, double_sided=False)
    ribbon_mat = _make_simple_mat('RedRibbonMat', (*hair.RIBBON_LINEAR, 1.0), rough=0.42, sheen=0.25, double_sided=True)
    # 絲綢光澤設成暖朱紅而非純白，避免強光下泛粉紅
    _rb_bsdf = ribbon_mat.node_tree.nodes['Principled BSDF']
    if 'Sheen Tint' in _rb_bsdf.inputs:
        _rb_bsdf.inputs['Sheen Tint'].default_value = (0.85, 0.24, 0.16, 1.0)
    if 'Specular IOR Level' in _rb_bsdf.inputs:
        _rb_bsdf.inputs['Specular IOR Level'].default_value = 0.28

    _assign_mat(objs['scalp'], scalp_mat)
    _assign_mat(objs['hair'], hair_mat)
    _assign_mat(objs['hairpin'], jade_mat)
    _assign_mat(objs['ribbon'], ribbon_mat)

    _print_report(objs)

    # 場景燈光與 Cycles 透明彈跳上限（多層髮片必須設高，否則重疊處發黑）
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = 28
    scn.cycles.use_denoising = True
    scn.cycles.transparent_max_bounces = 32
    scn.cycles.max_bounces = 8

    scn.world = scn.world or bpy.data.worlds.new('w')
    scn.world.use_nodes = True
    bg = scn.world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.36, 0.37, 0.40, 1.0)
    bg.inputs['Strength'].default_value = 0.55

    lights = [
        ((1.8, -2.6, 2.5), (0.95, 0.0, 0.58), 520.0, 1.8),    # 主光（左前上）
        ((-2.2, -1.6, 1.9), (1.15, 0.0, -0.95), 240.0, 2.0),  # 補光（右前）
        ((0.4, 2.6, 2.3), (1.05, 0.0, 2.95), 220.0, 1.8),     # 輪廓背光（溫和勾邊，避免掠射過曝）
    ]
    for i, (loc, rot, energy, sz) in enumerate(lights):
        ld = bpy.data.lights.new(f'L{i}', 'AREA')
        ld.energy = energy
        ld.size = sz
        lo = kit.link(bpy.data.objects.new(f'L{i}', ld))
        lo.location = loc
        lo.rotation_euler = rot

    cam_data = bpy.data.cameras.new('cam')
    cam = kit.link(bpy.data.objects.new('cam', cam_data))
    cam.data.type = 'ORTHO'
    scn.camera = cam

    head_top_z = float(objs['hair'].get('head_top_z', 1.63))
    eye_z = float(objs['hair'].get('eye_z', 1.53))

    # 五格視角：(標籤, 方位角 deg, 仰角偏移 z, 目標 z, ortho_scale)
    w_tile, h_tile = 440, 760
    scn.render.resolution_x = w_tile
    scn.render.resolution_y = h_tile
    views = [
        ('FRONT 0', 0.0, 0.0, 1.24, 1.06),
        ('SIDE 90', 90.0, 0.0, 1.24, 1.06),
        ('3/4 35', 35.0, 0.0, 1.24, 1.06),
        ('BACK 180', 180.0, 0.0, 1.24, 1.06),
        ('HEAD CLOSEUP', 26.0, 0.04, eye_z + 0.075, 0.46),
    ]

    tiles: list[Image.Image] = []
    for i, (label, ang, dz_cam, tgt_z, scale) in enumerate(views):
        a = math.radians(ang)
        cam.data.ortho_scale = scale
        cam.location = (2.6 * math.sin(a), -2.6 * math.cos(a), tgt_z + dz_cam)
        tgt = Vector((0.0, 0.0, tgt_z))
        cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
        tmp = SP / f'_hv{i}.png'
        scn.render.filepath = str(tmp)
        bpy.ops.render.render(write_still=True)
        im = Image.open(tmp).convert('RGB')
        draw = ImageDraw.Draw(im)
        draw.rectangle([0, 0, w_tile, 26], fill=(24, 24, 28))
        draw.text((10, 6), label, fill=(235, 235, 235))
        tiles.append(im)

    # 額外儲存髮絲圖集預覽（與輸出同目錄，方便檢查貼圖品質）
    sheet = Image.new('RGB', (w_tile * len(tiles), h_tile))
    for i, t in enumerate(tiles):
        sheet.paste(t, (w_tile * i, 0))
    sheet.save(out_path)
    print(f'預覽圖已輸出：{out_path}（頭頂 z={head_top_z:.3f}）')


if __name__ == '__main__':
    main()
