"""臉部特寫：python face_render.py out.png [blend 檔案或空 = 重新建身體]"""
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
import numpy as np
import kit, hero

def setup_cam_light(scn):
    scn.render.engine = 'CYCLES'
    scn.cycles.samples = 48
    scn.cycles.device = 'CPU'
    scn.render.resolution_x = 600; scn.render.resolution_y = 600
    if scn.world is None:
        scn.world = bpy.data.worlds.new('w')
    scn.world.use_nodes = True
    scn.world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.35, 0.36, 0.4, 1)
    scn.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.6
    key = kit.link(bpy.data.objects.new('key', bpy.data.lights.new('key', 'AREA')))
    key.data.energy = 30; key.data.size = 0.6
    key.location = (0.6, -1.0, 1.9); key.rotation_euler = (math.radians(55), 0, math.radians(30))
    cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
    cam.data.lens = 85
    scn.camera = cam
    return cam

def shoot(scn, cam, path, views):
    from PIL import Image
    tiles = []
    for i, (loc, look) in enumerate(views):
        cam.location = loc
        d = np.array(look) - np.array(loc)
        from mathutils import Vector
        cam.rotation_euler = Vector(d).to_track_quat('-Z', 'Y').to_euler()
        p = f'{SP}/_v{i}.png'
        scn.render.filepath = p
        bpy.ops.render.render(write_still=True)
        tiles.append(Image.open(p).convert('RGB'))
    W = Image.new('RGB', (600 * len(tiles), 600))
    for i, t in enumerate(tiles):
        W.paste(t, (600 * i, 0))
    W.save(path)

FACE_VIEWS = [((0, -0.75, 1.53), (0, 0, 1.51)), ((0.45, -0.6, 1.55), (0, 0, 1.51)), ((0.7, -0.05, 1.53), (0, 0, 1.51))]

if __name__ == '__main__':
    out = sys.argv[-1]
    kit.reset_scene()
    body, arm, info = hero.build_body()
    eyes = hero.build_eyes(arm, info)
    hero.material(body, 'Skin')
    for e in eyes: hero.material(e, 'Eye')
    cam = setup_cam_light(bpy.context.scene)
    shoot(bpy.context.scene, cam, out, FACE_VIEWS)
