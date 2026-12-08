"""
頭髮剪影闊度量度（同設定圖比）：python hair_widths.py [hero.glb]
- 匯入 glb（綁定姿勢），將髮片（HairCards）同頭皮（HairScalp）喺各高度橫切，量 x 方向闊度（正／背面正交剪影）
- 髮片尾端透明區都計入（幾何闊度），所以係上限
- 設定圖數字：turnaround 正／背面頭髮膚色分割逐行量（1 px ≈ 1.65 mm），R3c 量度表
"""
import sys
from pathlib import Path

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
GLB = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'assets-src' / 'blender' / 'hero' / 'hero.glb'

# 設定圖頭髮闊度（cm）：正面（含頭，耳以上）、背面
CONCEPT_FRONT = {1.68: 5.9, 1.64: 9.7, 1.62: 11.7, 1.60: 13.5, 1.58: 15.8, 1.56: 15.3, 1.54: 14.9}
CONCEPT_BACK = {1.50: 13.5, 1.45: 11.7, 1.40: 12.5, 1.35: 14.0, 1.30: 15.2, 1.26: 15.5, 1.22: 15.0,
                1.18: 14.2, 1.13: 13.5, 1.09: 10.6, 1.05: 10.1, 0.93: 7.3, 0.89: 4.6}

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(GLB))
for o in bpy.context.scene.objects:
    if o.type == 'ARMATURE' and o.animation_data:
        o.animation_data.action = None
        for pb in o.pose.bones:
            pb.matrix_basis.identity()
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()


def tris_of(name_prefix: str) -> np.ndarray:
    out = []
    for o in bpy.context.scene.objects:
        if o.type != 'MESH' or not o.name.startswith(name_prefix):
            continue
        oe = o.evaluated_get(dg)
        me = oe.to_mesh()
        me.calc_loop_triangles()
        M = np.array(o.matrix_world)
        V = np.array([v.co for v in me.vertices]) @ M[:3, :3].T + M[:3, 3]
        T = np.array([t.vertices[:] for t in me.loop_triangles])
        out.append(V[T])
        oe.to_mesh_clear()
    return np.concatenate(out) if out else np.zeros((0, 3, 3))


def width_at(T: np.ndarray, z: float) -> float:
    """三角形同 z 平面交線嘅 x 範圍（公尺）"""
    xs = []
    for a, b in ((0, 1), (1, 2), (2, 0)):
        p, q = T[:, a], T[:, b]
        m = (p[:, 2] - z) * (q[:, 2] - z) < 0
        t = (z - p[m, 2]) / (q[m, 2] - p[m, 2])
        xs.append(p[m, 0] + (q[m, 0] - p[m, 0]) * t)
    x = np.concatenate(xs)
    return float(x.max() - x.min()) if len(x) else 0.0


hair = np.concatenate([tris_of('HairCards'), tris_of('HairScalp')])
# 背面剪影只計身後嘅頭髮（三角形重心 y > 頸中線），避免垂喺胸前嘅前髮撐闊
body = tris_of('Skin')
neck = body[(body[:, :, 2].mean(1) > 1.40) & (body[:, :, 2].mean(1) < 1.44)]
y_mid = float(neck[:, :, 1].mean()) if len(neck) else 0.0
back = hair[hair[:, :, 1].mean(1) > y_mid]
low = float(hair[:, :, 2].min())
print(f'頸中線 y {y_mid:.3f}；身後頭髮最低 z {float(back[:, :, 2].min()):.3f}')
print(f'頭髮最低 z {low:.3f}（設定圖約 0.85）')
for title, table in (('正面（頭頂至耳）', CONCEPT_FRONT), ('背面', CONCEPT_BACK)):
    print(title)
    for z, c in table.items():
        w = width_at(hair if table is CONCEPT_FRONT else back, z) * 100
        print(f'  z {z:.2f}：模型 {w:5.1f} cm｜設定圖 {c:5.1f} cm｜差 {w - c:+5.1f}')
