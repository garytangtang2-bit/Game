"""臉形多款對比：python face_sheet.py [variant 名稱過濾]
每款：前面 + 3/4 兩張 Cycles 特寫，加量度數據；最後拼成 shots/face_sheet.png 與 face_metrics.txt"""
import sys
from pathlib import Path
DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
sys.path.insert(0, str(DEV))
SP = ROOT / 'assets-src' / 'dev'          # 輸出（已 gitignore）
(SP / 'shots').mkdir(parents=True, exist_ok=True)
import json, time
import bpy
import numpy as np
from pathlib import Path
from PIL import Image
import kit, hero, skin
import eyes as eyemod
from mathutils import Vector

NECK = [('neck/neck-scale-horiz-decr', 0.2), ('neck/measure-neck-height-incr', 0.25)]
# 全部款式共用：小鼻、小嘴（唇量回到接近中性，嘴角微翹）
NOSE = [('nose/nose-scale-horiz-decr', 0.4), ('nose/nose-scale-vert-decr', 0.3), ('nose/nose-point-up', 0.25),
        ('nose/nose-volume-decr', 0.4), ('nose/nose-hump-decr', 0.4), ('nose/nose-point-width-decr', 0.4),
        ('nose/nose-flaring-decr', 0.3), ('nose/nose-nostrils-width-decr', 0.3)]
MOUTH = [('mouth/mouth-scale-horiz-decr', 0.35), ('mouth/mouth-lowerlip-volume-incr', 0.1),
         ('mouth/mouth-cupidsbow-incr', 0.25), ('mouth/mouth-angles-up', 0.2), ('mouth/mouth-scale-vert-decr', 0.1)]
FACES = {
    '鵝蛋': [('head/head-oval', 0.6), ('head/head-scale-horiz-decr', 0.15), ('chin/chin-width-decr', 0.4),
             ('chin/chin-height-decr', 0.1), ('chin/chin-bones-decr', 0.3)],
    '瓜子': [('head/head-oval', 0.5), ('head/head-invertedtriangular', 0.25), ('head/head-scale-vert-incr', 0.1),
             ('chin/chin-width-decr', 0.5), ('chin/chin-bones-decr', 0.4), ('cheek/{s}-cheek-volume-decr', 0.15),
             ('forehead/forehead-temple-incr', 0.2)],
    '小V': [('head/head-oval', 0.5), ('head/head-invertedtriangular', 0.35), ('chin/chin-triangle', 0.3),
            ('chin/chin-width-decr', 0.6), ('chin/chin-bones-decr', 0.5), ('cheek/{s}-cheek-bones-decr', 0.2),
            ('head/head-scale-horiz-decr', 0.2)],
    '尖V': [('head/head-invertedtriangular', 0.6), ('chin/chin-triangle', 0.6), ('chin/chin-width-decr', 0.8),
            ('chin/chin-bones-decr', 0.5), ('chin/chin-height-incr', 0.1), ('head/head-scale-horiz-decr', 0.25),
            ('cheek/{s}-cheek-volume-decr', 0.2)],
}
EYES = {
    '中大圓': [('eyes/{s}-eye-scale-incr', 0.5), ('eyes/{s}-eye-height2-incr', 0.3), ('eyes/{s}-eye-height1-incr', 0.6),
             ('eyes/{s}-eye-height3-incr', 0.4), ('eyes/{s}-eye-corner2-down', 0.4), ('eyes/{s}-eye-corner1-down', 0.2)],
    '大杏眼': [('eyes/{s}-eye-scale-incr', 0.8), ('eyes/{s}-eye-height2-incr', 0.45), ('eyes/{s}-eye-height1-incr', 0.7),
             ('eyes/{s}-eye-epicanthus-out', 0.3), ('eyes/{s}-eye-corner2-down', 0.25), ('eyes/{s}-eye-bag-decr', 0.4)],
    '大眼尾微挑': [('eyes/{s}-eye-scale-incr', 0.75), ('eyes/{s}-eye-height2-incr', 0.4), ('eyes/{s}-eye-height1-incr', 0.6),
               ('eyes/{s}-eye-corner2-up', 0.25), ('eyes/{s}-eye-epicanthus-out', 0.2), ('eyes/{s}-eye-bag-decr', 0.4)],
}
CURRENT = list(hero.FACE), list(hero.EYE_SHAPE)


def variants():
    out = {'現狀': CURRENT}
    for fk, fv in FACES.items():
        for ek, ev in EYES.items():
            out[f'{fk}・{ek}'] = (fv + NOSE + MOUTH + NECK, ev)
    return out


def tex_dir():
    ds = sorted((hero.OUT / 'tex').glob('face_*'), key=lambda p: p.stat().st_mtime)
    return ds[-1]


def lip_fix(src: Path, dst: Path):
    """預覽用：把現有貼圖的唇色換成自然豆沙玫瑰色（正式版會改 skin.py 常數重新繪製）"""
    a = np.asarray(Image.open(src).convert('RGB'), np.float64) / 255
    m = np.asarray(Image.open(skin.MASKS / 'mpfb_lips.jpg').convert('L').resize(a.shape[1::-1], Image.BILINEAR), np.float64) / 255
    m = np.clip((m - 0.15) / 0.5, 0, 1)[..., None]
    lum = a @ [0.3, 0.55, 0.15]
    t = np.clip((lum - lum[m[..., 0] > 0.5].min()) / (np.ptp(lum[m[..., 0] > 0.5]) + 1e-6), 0, 1)[..., None]
    inner = np.array([150, 78, 82]) / 255
    outer = np.array([206, 140, 134]) / 255
    lipc = inner + (outer - inner) * t
    Image.fromarray((np.clip(a * (1 - m) + lipc * m, 0, 1) * 255).astype(np.uint8)).save(dst)


def metrics(body, eyes, info):
    P = np.array([v.co for v in body.data.vertices])
    ec = np.array([np.array(e.matrix_world @ Vector(np.mean([v.co for v in e.data.vertices], 0))) for e in eyes])
    ez = ec[:, 2].mean()
    ipd = abs(ec[0, 0] - ec[1, 0])
    up = skin.lash_grid(info['base'], info['verts'], 'helper-l-eyelashes-2', body)[0]
    lo = skin.lash_grid(info['base'], info['verts'], 'helper-l-eyelashes-1', body)[0]
    ew = np.linalg.norm(up[-1] - up[0])
    eh = up[:, 2].max() - lo[:, 2].min()
    # 唇：取樣 MakeHuman 唇遮罩
    me = body.data
    uv = np.zeros((len(me.loops), 2))
    me.uv_layers[0].data.foreach_get('uv', uv.ravel())
    vi = np.zeros(len(me.loops), np.int64)
    me.loops.foreach_get('vertex_index', vi)
    vuv = np.zeros((len(P), 2))
    vuv[vi] = uv
    msk = np.asarray(Image.open(skin.MASKS / 'mpfb_lips.jpg').convert('L'), np.float64) / 255
    S = msk.shape[0]
    lm = msk[np.clip(((1 - vuv[:, 1]) * S).astype(int), 0, S - 1), np.clip((vuv[:, 0] * S).astype(int), 0, S - 1)] > 0.5
    lm &= P[:, 2] > 1.40
    L = P[lm]
    mw = np.ptp(L[:, 0])
    mz = L[:, 2].mean()
    mid = L[np.abs(L[:, 0]) < 0.004]
    lip_h = np.ptp(mid[:, 2]) if len(mid) else float('nan')
    # 下巴最前點（頦前點）
    ml = P[(np.abs(P[:, 0]) < 0.003) & (P[:, 2] > 1.38) & (P[:, 2] < mz - 0.01)]
    chin = ml[np.argmin(ml[:, 1])]
    menton_z = ml[(ml[:, 1] < chin[1] + 0.012)][:, 2].min()

    def width(z, ymax):
        s = P[(np.abs(P[:, 2] - z) < 0.004) & (P[:, 1] < ymax)]
        return 2 * np.abs(s[:, 0]).max()
    w_cheek = width(ez - 0.028, -0.05)
    w_mouth = width(mz, -0.04)
    w_jaw = width(0.5 * (mz + menton_z), -0.04)
    # 鼻尖：只喺眼同嘴之間、中線附近搵最前點（全身最前點可能係胸或腳趾，舊寫法會捉錯）
    hd = P[(P[:, 2] > mz + 0.005) & (P[:, 2] < ez - 0.005) & (np.abs(P[:, 0]) < 0.03)]
    tip = hd[np.argmin(hd[:, 1])]
    nose = P[(P[:, 2] > tip[2] - 0.014) & (P[:, 2] < tip[2] + 0.002) & (P[:, 1] < tip[1] + 0.024) & (np.abs(P[:, 0]) < 0.04)]
    nw = 2 * np.abs(nose[:, 0]).max()
    face_len = (ez + 0.006) - menton_z
    return {
        '顴寬 cm': w_cheek * 100, '嘴高寬 cm': w_mouth * 100, '下顎寬 cm': w_jaw * 100,
        '下顎/顴': w_jaw / w_cheek, '臉寬/臉長': w_cheek / face_len,
        '眼寬/顴寬': ew / w_cheek, '眼高/眼寬': eh / ew, '鼻寬/眼距': nw / (ipd - ew),
        '嘴寬/瞳距': mw / ipd, '唇厚 cm': lip_h * 100,
    }


def render_variant(name, faces, eye_shape, texd, lipped, views):
    hero.FACE, hero.EYE_SHAPE = faces, eye_shape
    kit.reset_scene()
    body, arm, info = hero.build_body()
    eyes = hero.build_eyes(arm, info)
    lashes = eyemod.lash_cards(arm, info['base'], info['verts'], body)
    hero.textured_material(body, 'Skin', {'albedo': lipped, 'normal': texd / 'skin_normal.png', 'arm': texd / 'skin_arm.png'},
                           double_sided=False)
    hero.textured_material(eyes, 'Eye', {'albedo': texd / 'eye_albedo.png', 'arm': texd / 'eye_arm.png'}, double_sided=False)
    hero.textured_material(lashes, 'Lash', {'albedo': texd / 'lash_albedo.png'}, alpha=True)
    m = metrics(body, eyes, info)
    scn = bpy.context.scene
    from face_render import setup_cam_light
    cam = setup_cam_light(scn)
    scn.cycles.samples = 40
    scn.cycles.use_denoising = True
    scn.render.resolution_x, scn.render.resolution_y = 420, 520
    cam.data.clip_start = 0.01
    tiles = []
    for i, (loc, look) in enumerate(views):
        cam.location = loc
        cam.rotation_euler = Vector(np.array(look) - np.array(loc)).to_track_quat('-Z', 'Y').to_euler()
        p = SP / f'_fs{i}.png'
        scn.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        tiles.append(Image.open(p).convert('RGB'))
    return tiles, m


def main():
    flt = sys.argv[-1] if len(sys.argv) > 1 and not sys.argv[-1].endswith('.py') else ''
    texd = tex_dir()
    lipped = SP / '_lip_albedo.png'
    lip_fix(texd / 'skin_albedo.png', lipped)
    views = [((0, -0.62, 1.525), (0, 0, 1.515)), ((0.36, -0.52, 1.535), (0, 0, 1.515))]
    res = {}
    for name, (fv, ev) in variants().items():
        if flt and flt not in name:
            continue
        t0 = time.time()
        tiles, m = render_variant(name, fv, ev, texd, lipped, views)
        for i, t in enumerate(tiles):
            t.save(SP / f'_fs_{name}_{i}.png')
        res[name] = m
        print(name, f'{time.time() - t0:.0f}s', {k: round(v, 3) for k, v in m.items()}, flush=True)
    # numpy float32 唔可以直接轉 JSON：先轉做 Python float；Windows 預設編碼係 cp950，要指明 UTF-8
    out = {k: {mk: float(mv) for mk, mv in m.items()} for k, m in res.items()}
    (SP / 'face_metrics.json').write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding='utf-8')


if __name__ == '__main__':
    main()
