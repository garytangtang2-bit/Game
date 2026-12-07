"""外袍剪影快速檢查：Workbench 渲染 正／側／3/4"""
import sys
from pathlib import Path
DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
sys.path.insert(0, str(DEV))
SP = ROOT / 'assets-src' / 'dev'          # 輸出（已 gitignore）
(SP / 'shots').mkdir(parents=True, exist_ok=True)
import math
import bpy
from mathutils import Vector
from PIL import Image
import kit, hero, attire
kit.reset_scene()
body, arm, info = hero.build_body()
res = hero.robe(body, arm)
sash = attire.sash(res.obj)
scn = bpy.context.scene
scn.render.engine = 'CYCLES'
scn.cycles.samples = 24
scn.cycles.use_denoising = True
scn.world = scn.world or bpy.data.worlds.new('w')
scn.world.use_nodes = True
scn.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.5
for loc, rot, e in (((2, -3, 3), (0.9, 0, 0.6), 600), ((-3, 1, 2), (1.2, 0, -1.9), 250)):
    L = kit.link(bpy.data.objects.new('L', bpy.data.lights.new('L', 'AREA')))
    L.data.energy = e; L.data.size = 2; L.location = loc; L.rotation_euler = rot
def mat(o, c):
    m = bpy.data.materials.new(o.name); m.use_nodes = True
    m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = c
    o.data.materials.clear(); o.data.materials.append(m)
scn.render.resolution_x, scn.render.resolution_y = 500, 900
mat(body, (0.8, 0.6, 0.5, 1)); mat(res.obj, (0.85, 0.85, 0.88, 1)); mat(sash, (0.6, 0.05, 0.05, 1))
cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
cam.data.type = 'ORTHO'; cam.data.ortho_scale = 1.9
scn.camera = cam
tiles = []
for i, ang in enumerate((0, 90, 35, 180)):
    a = math.radians(ang)
    cam.location = (3 * math.sin(a), -3 * math.cos(a), 0.88)
    cam.rotation_euler = Vector((0, 0, 0.88)) .__sub__(cam.location).to_track_quat('-Z', 'Y').to_euler()
    p = f'{SP}/_rv{i}.png'
    scn.render.filepath = p
    bpy.ops.render.render(write_still=True)
    tiles.append(Image.open(p).convert('RGB'))
W = Image.new('RGB', (500 * len(tiles), 900))
for i, t in enumerate(tiles):
    W.paste(t, (500 * i, 0))
W.save(sys.argv[-1])
