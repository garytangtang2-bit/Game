"""
臉部五官位置量度（同設定圖比）：python face_landmarks.py [glb] [out.png]
- 匯入 glb（綁定姿勢），用 Workbench 正交鏡頭出正面頭部特寫，加 z／x 刻度（單位公尺，同設定圖一樣嘅比例）
- 同時用幾何量度：眼球中心、鼻尖、下巴、嘴角（膚色網格中線剖面），印出數字
用途：臉部變形輪之前，攞模型同設定圖五官位置嘅差距。
"""
import sys
from pathlib import Path

import bpy
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[3]
GLB = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'assets-src' / 'blender' / 'hero' / 'hero.glb'
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / 'assets-src' / 'dev' / 'shots' / 'face_landmarks.png'

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(GLB))
for o in bpy.context.scene.objects:
    if o.type == 'ARMATURE' and o.animation_data:
        o.animation_data.action = None
        for pb in o.pose.bones:
            pb.matrix_basis.identity()
bpy.context.view_layer.update()
# 只留膚色、眼、睫毛（頭髮會遮住額同臉側）
for o in list(bpy.context.scene.objects):
    if o.type == 'MESH' and not (o.name.startswith('Body') or o.name.startswith('Skin') or o.name.startswith('Eye') or o.name.startswith('Lash')):
        o.hide_render = True


def world_verts(o: bpy.types.Object) -> np.ndarray:
    dg = bpy.context.evaluated_depsgraph_get()
    oe = o.evaluated_get(dg)
    me = oe.to_mesh()
    M = np.array(o.matrix_world)
    V = np.array([v.co for v in me.vertices])
    oe.to_mesh_clear()
    return V @ M[:3, :3].T + M[:3, 3]


body = next(o for o in bpy.context.scene.objects if o.type == 'MESH' and (o.name.startswith('Body') or o.name.startswith('Skin')))
eyes = [o for o in bpy.context.scene.objects if o.type == 'MESH' and o.name.startswith('Eye')]
V = world_verts(body)
ec = [world_verts(e).mean(0) for e in eyes]
eye_z = float(np.mean([c[2] for c in ec]))
mid = np.abs(V[:, 0]) < 0.004
face = mid & (V[:, 2] > eye_z - 0.12) & (V[:, 2] < eye_z + 0.03)
F = V[face]
nose = F[(F[:, 2] < eye_z) & (F[:, 2] > eye_z - 0.06)]
nose_tip = nose[np.argmin(nose[:, 1])]
# 下巴：中線剖面由鼻尖向下，搵最低而且仲喺臉前面嘅點（y 細過頸前）
prof = F[F[:, 2] < nose_tip[2]]
neck_y = float(V[mid & (np.abs(V[:, 2] - (eye_z - 0.16)) < 0.005)][:, 1].min())
front = prof[prof[:, 1] < neck_y - 0.012]
chin = front[np.argmin(front[:, 2])]
print(f'眼中心 z {eye_z:.4f}；左右 x {[round(float(c[0]), 4) for c in ec]}')
print(f'鼻尖 z {nose_tip[2]:.4f} y {nose_tip[1]:.4f}')
print(f'下巴底 z {chin[2]:.4f} y {chin[1]:.4f}（頸前 y {neck_y:.4f}）')
print(f'眼→下巴 {eye_z - chin[2]:.4f} m；眼→鼻尖 {eye_z - nose_tip[2]:.4f} m')
# 臉闊：眼高同嘴高（取鼻尖下 2.3 cm）嘅最大 |x|（只計前半臉 y < 頭中心）
for name, z in (('眼高', eye_z), ('鼻尖', nose_tip[2]), ('嘴高', nose_tip[2] - 0.023), ('下巴上 1 cm', chin[2] + 0.01)):
    band = V[(np.abs(V[:, 2] - z) < 0.002) & (V[:, 1] < nose_tip[1] + 0.09)]
    print(f'臉闊 @{name} z {z:.3f}：{2 * np.abs(band[:, 0]).max() * 1000:.1f} mm')

# 正交正面渲染
scn = bpy.context.scene
scn.render.engine = 'BLENDER_WORKBENCH'
scn.display.shading.light = 'STUDIO'
scn.display.shading.color_type = 'TEXTURE'
scn.view_settings.view_transform = 'Standard'
R = 900
scn.render.resolution_x = R
scn.render.resolution_y = int(R * 140 / 95)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scn.collection.objects.link(cam)
cam.data.type = 'ORTHO'
W = 0.095 * 1.65  # 同設定圖裁切一樣闊（95 px × 1.65 mm）
cam.data.ortho_scale = W * 140 / 95
cx = 0.0
cz = eye_z - (112.5 - 120) * 0.00165  # 對齊設定圖：眼喺裁切 y 112.5，裁切中線 y 120
cam.location = (cx, -2.0, cz)
cam.rotation_euler = (np.pi / 2, 0, 0)
scn.camera = cam
scn.render.filepath = str(OUT)
bpy.ops.render.render(write_still=True)
im = Image.open(OUT).convert('RGB')
d = ImageDraw.Draw(im)
H = im.height
mpp = cam.data.ortho_scale / H
for k in range(-12, 13):
    z = cz + k * 0.01
    yy = H / 2 - (z - cz) / mpp
    d.line([(0, yy), (14, yy)], fill=(255, 0, 255))
    d.text((16, yy - 6), f'z{z:.3f}', fill=(255, 0, 255))
for zz, col in ((eye_z, (0, 200, 255)), (nose_tip[2], (0, 255, 0)), (chin[2], (255, 200, 0))):
    yy = H / 2 - (zz - cz) / mpp
    d.line([(im.width - 60, yy), (im.width, yy)], fill=col, width=2)
im.save(OUT)
print('輸出', OUT)
