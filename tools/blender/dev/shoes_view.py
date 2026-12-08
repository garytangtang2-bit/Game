"""
R4d-1：白色繡花高幫布靴獨立預覽與驗收（不接入角色）。

用法：
    C:/Users/garyt/venvs/blender/Scripts/python.exe tools/blender/dev/shoes_view.py assets-src/dev/shots/shoes_view.png

輸出：
  - <out.png>：正面／側面／背面／3/4 四視角渲染拼圖，每格左側貼設定圖相應裁切，同比例且腳底 z = 0 對齊
  - <out.png>.txt：逐項驗收表（實際值、目標、達標／未達標）
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

import hero  # noqa: E402
import kit  # noqa: E402
import shoes  # noqa: E402

REF_DIR = ROOT / 'assets-src' / 'dev' / 'shots' / 'shoes'
LINES: list[str] = []
NFAIL = [0]


def say(s: str = '') -> None:
    print(s, flush=True)
    LINES.append(s)


def check(label: str, value: str, ok: bool, target: str) -> None:
    if not ok:
        NFAIL[0] += 1
    say(f'  {"✔ 達標" if ok else "✘ 未達標"}　{label}：{value}　（目標 {target}）')


def _outer_boot_tree(obj: bpy.types.Object, meta: dict) -> BVHTree:
    """建立不含靴口內折收邊的外部鞋殼 BVH，用於精確判斷腳部皮膚是否完全被包在鞋內。"""
    me = obj.data
    P = [tuple(v.co) for v in me.vertices]
    # 標記靴口最內側收邊列頂點（每側幫身最後 nc 個頂點）
    nc = shoes.N_CIRC + 1
    inner_lip = set()
    for s in ('l', 'r'):
        _u0, u1 = meta['sides'][s]['upper_range']
        inner_lip.update(range(u1 - nc, u1))
    tris = []
    for p in me.polygons:
        vs = list(p.vertices)
        if any(v in inner_lip for v in vs):
            continue
        for k in range(1, len(vs) - 1):
            tris.append((vs[0], vs[k], vs[k + 1]))
    return BVHTree.FromPolygons(P, tris)


def _is_inside_boot(p: np.ndarray, tree: BVHTree) -> bool:
    """以多方向水平射線奇偶交點判定皮膚頂點是否嚴格位於鞋殼內部（不受凹角鞋底包邊干擾）。"""
    votes = 0
    for d in ((1.0, 0.0, 0.0), (-1.0, 0.0, 0.0), (0.0, -1.0, 0.0)):
        dv = Vector(d)
        o = Vector(p)
        hits = 0
        for _ in range(6):
            loc, _n, _i, _dist = tree.ray_cast(o, dv, 0.5)
            if loc is None:
                break
            hits += 1
            o = loc + dv * 1e-4
        if hits % 2 == 1:
            votes += 1
    return votes >= 2


def measure_all(body: bpy.types.Object, arm: bpy.types.Object,
                obj: bpy.types.Object, meta: dict) -> None:
    """量度幾何尺寸、淨空、三角形數與貼圖顏色，寫入驗收表。"""
    me = obj.data
    ntris = sum(len(p.vertices) - 2 for p in me.polygons)
    P = np.array([v.co for v in me.vertices], dtype=np.float64)
    Pb = np.array([v.co for v in body.data.vertices], dtype=np.float64)
    dg = bpy.context.evaluated_depsgraph_get()
    btree = BVHTree.FromObject(body, dg)
    stree = _outer_boot_tree(obj, meta)

    sl, sr = meta['sides']['l'], meta['sides']['r']
    fl = shoes.measure_foot(body, arm, 'l')
    fr = shoes.measure_foot(body, arm, 'r')
    bare_len = float(fl['lymax'] - fl['lymin'])
    bare_wid = float(fl['lxmax'] - fl['lxmin'])

    say('【白色繡花高幫布靴驗收表】')
    say(f'  （身體裸腳實測：長 {bare_len*100:.2f} cm、闊 {bare_wid*100:.2f} cm、'
        f'中心 x = {fl["cx_foot"]:+.4f} / {fr["cx_foot"]:+.4f} m）')

    length = meta['length']
    width = meta['width']
    check('鞋長（側面）', f'{length*100:.2f} cm（裸腳 {bare_len*100:.2f} cm）',
          bare_len + 0.004 <= length <= 0.238, '緊貼裸腳且圓頭微翹（21.2–23.8 cm，對齊清單 098 項）')
    check('單隻闊（正面）', f'{width*100:.2f} cm（裸腳 {bare_wid*100:.2f} cm）',
          bare_wid + 0.004 <= width <= 0.108, '包住裸腳 ≥ 2 mm 且修長（9.2–10.8 cm）')
    dl_x = abs(sl['center_x'] - fl['cx_foot'])
    dr_x = abs(sr['center_x'] - fr['cx_foot'])
    check('左右鞋中心 x', f'左 {sl["center_x"]:+.4f} / 右 {sr["center_x"]:+.4f} m（跟腳骨差 {max(dl_x, dr_x)*1000:.1f} mm）',
          max(dl_x, dr_x) <= 0.005 and abs(sl['center_x'] + sr['center_x']) <= 0.001,
          '對準實際腳骨中心（偏差 ≤ 5 mm 且左右鏡像）')
    check('鞋尖翹高', f'{meta["toe_lift"]*100:.2f} cm',
          0.005 <= meta['toe_lift'] <= 0.010, '0.5–1.0 cm')
    check('鞋底厚', f'{meta["sole_thickness"]*100:.2f} cm',
          0.012 <= meta['sole_thickness'] <= 0.015, '1.2–1.5 cm')
    check('靴口高', f'{meta["collar_z"]:.4f} m',
          0.100 <= meta['collar_z'] <= 0.112, '0.10–0.11 m')

    # 離皮膚最小距離（排除 z < 0.002 貼地接觸面）並以射線奇偶法檢查有無任何皮膚點穿出鞋外
    shell = P[P[:, 2] >= 0.002]
    d_shell = min(btree.find_nearest(Vector(p))[3] for p in shell)
    d_skin = 9.0
    n_out = 0
    for s, sign in (('l', 1.0), ('r', -1.0)):
        fskin = Pb[(Pb[:, 0] * sign > 0.002) & (Pb[:, 2] >= 0.003) & (Pb[:, 2] <= meta['collar_z'] - 0.006)]
        for p in fskin:
            if not _is_inside_boot(p, stree):
                n_out += 1
            d = stree.find_nearest(Vector(p))[3]
            if d is not None and d < d_skin:
                d_skin = float(d)
    d_min = min(d_shell, d_skin)
    check('離皮膚最小距離', f'{d_min*1000:.2f} mm（鞋殼 {d_shell*1000:.2f} / 皮膚 {d_skin*1000:.2f} mm，穿出 {n_out} 點）',
          d_min >= 0.002 and n_out == 0, '≥ 2.0 mm 且 0 點穿出')
    zmin = float(P[:, 2].min())
    check('腳底最低 z', f'{zmin*1000:+.2f} mm', abs(zmin) <= 0.001, '0 ± 1 mm')
    check('三角形數（一對）', f'{ntris}', ntris <= 3000, '≤ 3,000')
    _check_colors(meta['textures'])


def _check_colors(tex: dict) -> None:
    """檢查鞋面平均顏色、刺繡顏色、貼圖快取與是否偏粉紅（似皮膚）。"""
    alb = tex['albedo'].astype(np.float64)
    # 鞋面取樣區：純緞面區（避開刺繡與接縫，取靴筒偏中上素白區）
    upper_patch = alb[45:105, 620:820]
    u_rgb = upper_patch.mean(axis=(0, 1))
    u_hex = f'#{int(round(u_rgb[0])):02X}{int(round(u_rgb[1])):02X}{int(round(u_rgb[2])):02X}'
    u_err = float(np.abs(u_rgb - np.array(shoes.UPPER_RGB)).max())
    check('鞋面平均顏色', f'{u_hex} RGB({u_rgb[0]:.0f},{u_rgb[1]:.0f},{u_rgb[2]:.0f})',
          u_err <= 10.0, '約 #ECE7DE (236,231,222)')

    # 刺繡取樣：找與金線相近的高黃度像素（R-B >= 45 且在鞋面區域）
    upper_all = alb[:370]
    gold_m = (upper_all[:, :, 0] - upper_all[:, :, 2] >= 42) & (upper_all[:, :, 0] >= 175)
    g_rgb = upper_all[gold_m].mean(axis=0) if gold_m.any() else np.zeros(3)
    g_hex = f'#{int(round(g_rgb[0])):02X}{int(round(g_rgb[1])):02X}{int(round(g_rgb[2])):02X}'
    g_err = float(np.abs(g_rgb - np.array(shoes.GOLD_RGB)).max()) if gold_m.any() else 999.0
    check('刺繡顏色', f'{g_hex} RGB({g_rgb[0]:.0f},{g_rgb[1]:.0f},{g_rgb[2]:.0f})（覆蓋 {gold_m.mean()*100:.1f}%）',
          gold_m.any() and g_err <= 18.0, '約 #D8C496 (216,196,150)')

    # 粉紅偏色檢測：皮膚偏粉紅特徵為 (R - G) 遠大於 (G - B) 且 R - G >= 12；象牙白需 R - G <= 8 且 G > B
    rg_diff = float(u_rgb[0] - u_rgb[1])
    gb_diff = float(u_rgb[1] - u_rgb[2])
    no_pink = (rg_diff <= 8.5) and (gb_diff >= rg_diff) and (u_rgb.mean() >= 225.0)
    check('有冇似皮膚嘅粉紅色', f'{"冇" if no_pink else "有"}（R−G={rg_diff:+.1f}、G−B={gb_diff:+.1f}、均亮={u_rgb.mean():.1f}）',
          no_pink, '冇粉紅（R−G ≤ 8.5 且中性象牙白）')
    say(f'  （貼圖）{tex["size"][0]}×{tex["size"][1]} key={tex["key"]}（{"讀快取" if tex["cached"] else "新生成"}）')


def _place_ref(path: Path, tw: int, th: int, ppm_tgt: float, y_z0_tgt: float) -> Image.Image:
    """讀入設定圖裁切，偵測洋紅 z0.00／z0.12 刻度線，按同比例縮放並將 z = 0 對齊 y_z0_tgt。"""
    canvas = Image.new('RGB', (tw, th), (168, 171, 178))
    if not path.exists():
        return canvas
    im = Image.open(path).convert('RGB')
    arr = np.asarray(im)
    # 偵測左側洋紅刻度橫線（z0.00 在最底、z0.12 在最頂）
    strip = arr[:, :22]
    mag = (strip[:, :, 0] > 185) & (strip[:, :, 1] < 85) & (strip[:, :, 2] > 175)
    ys = np.nonzero(mag.any(axis=1))[0]
    if len(ys) >= 2:
        y_top, y_bot = float(ys.min()), float(ys.max())
        ppm_ref = (y_bot - y_top) / 0.12
    else:
        y_bot, ppm_ref = float(im.height) * 0.87, float(im.height) / 0.165
    sc = ppm_tgt / max(ppm_ref, 1e-3)
    nw, nh = max(1, int(round(im.width * sc))), max(1, int(round(im.height * sc)))
    resized = im.resize((nw, nh), Image.LANCZOS)
    ox = (tw - nw) // 2
    oy = int(round(y_z0_tgt - y_bot * sc))
    canvas.paste(resized, (ox, oy))
    return canvas


def _setup_lighting_and_ground(body: bpy.types.Object) -> None:
    """建立中性展台地面、棚燈與膚色對照材質，方便檢查外觀與是否穿模。"""
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = 36
    scn.cycles.use_denoising = False
    scn.cycles.max_bounces = 6
    scn.world = bpy.data.worlds.new('w')
    bg = scn.world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.44, 0.45, 0.48, 1.0)
    bg.inputs['Strength'].default_value = 0.56
    scn.view_settings.view_transform = 'AgX'
    scn.view_settings.exposure = -0.10

    # 身體套自然膚色（方便肉眼一眼對比靴面係純象牙白而唔似皮膚，同時檢查有冇穿模）
    ms = bpy.data.materials.new('SkinPreview')
    bsdf = ms.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (0.76, 0.50, 0.44, 1.0)
    bsdf.inputs['Roughness'].default_value = 0.55
    body.data.materials.clear()
    body.data.materials.append(ms)

    # 淺灰地面（z = -0.0002 承接鞋底柔和投影，對齊設定圖中性灰地）
    g = kit.mesh_object('Floor', [(-1.5, -1.5, -0.0002), (1.5, -1.5, -0.0002),
                                  (1.5, 1.5, -0.0002), (-1.5, 1.5, -0.0002)], [[0, 1, 2, 3]])
    mf = bpy.data.materials.new('FloorMat')
    mf.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.34, 0.35, 0.38, 1.0)
    mf.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.92
    g.data.materials.append(mf)

    # 柔和側上棚燈（不過曝，清晰勾勒中縫凸線、圓頭弧度、包邊鞋底與浮雕刺繡）
    for loc, rot, e, sz in (
        ((1.8, -2.2, 2.0), (0.88, 0.0, 0.68), 42, 1.8),
        ((-2.0, -1.0, 1.3), (1.05, 0.0, -1.10), 18, 1.8),
        ((0.3, 2.2, 1.5), (1.10, 0.0, 3.00), 28, 1.8),
    ):
        L = kit.link(bpy.data.objects.new('L', bpy.data.lights.new('L', 'AREA')))
        L.data.energy, L.data.size = e, sz
        L.location, L.rotation_euler = loc, rot


def render_sheet(body: bpy.types.Object, obj: bpy.types.Object, meta: dict, out: Path) -> None:
    """渲染 正面／側面／背面／3/4，每格左側貼同比例 z=0 對齊設定圖裁切，輸出拼圖。"""
    _setup_lighting_and_ground(body)
    scn = bpy.context.scene
    w_ref, w_3d, h_row = 540, 920, 360
    z_lo, z_hi = -0.022, 0.153
    dz = z_hi - z_lo
    z_mid = 0.5 * (z_lo + z_hi)
    ppm = h_row / dz
    y_z0 = h_row * (z_hi / dz)
    ortho_w = dz * (w_3d / h_row)   # Blender ORTHO 橫向寬度（水平 > 垂直時 ortho_scale 為寬）

    scn.render.resolution_x, scn.render.resolution_y = w_3d, h_row
    cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = ortho_w
    scn.camera = cam

    P = np.array([v.co for v in obj.data.vertices], dtype=np.float64)
    y_mid = 0.5 * float(P[:, 1].min() + P[:, 1].max())
    cx_l = float(meta['sides']['l']['center_x'])
    rows_cfg = [
        ('Front', 'front.png', (0.0, -2.5, z_mid), (0.0, y_mid, z_mid)),
        ('Side (Left)', 'side.png', (cx_l + 2.5, y_mid, z_mid), (cx_l, y_mid, z_mid)),
        ('Back', 'back.png', (0.0, 2.5, z_mid), (0.0, y_mid, z_mid)),
        ('3/4 View', None, (cx_l + 1.8, y_mid - 1.9, z_mid + 0.65), (0.0, y_mid, z_mid - 0.005)),
    ]

    sheet = Image.new('RGB', (w_ref + w_3d, h_row * len(rows_cfg)), (42, 44, 48))
    draw = ImageDraw.Draw(sheet)
    for idx, (label, ref_name, loc, tgt) in enumerate(rows_cfg):
        cam.location = Vector(loc)
        cam.rotation_euler = (Vector(tgt) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        tmp = out.parent / f'_sv_{idx}.png'
        scn.render.filepath = str(tmp)
        bpy.ops.render.render(write_still=True)
        ren = Image.open(tmp).convert('RGB')
        tmp.unlink()
        y0 = idx * h_row
        if ref_name is not None:
            ref_im = _place_ref(REF_DIR / ref_name, w_ref, h_row, ppm, y_z0)
        else:
            ref_im = Image.fromarray(meta['textures']['albedo']).resize((w_ref, h_row), Image.LANCZOS)
        sheet.paste(ref_im, (0, y0))
        sheet.paste(ren, (w_ref, y0))
        # z = 0 與 z = 0.10 水平對齊輔助線（前三個正交視角）
        if ref_name is not None:
            for z_ref, col in ((0.0, (230, 70, 210)), (0.10, (70, 195, 230))):
                yl = y0 + int(round(h_row * (z_hi - z_ref) / dz))
                for x in range(0, w_ref + w_3d, 14):
                    draw.line([(x, yl), (min(x + 6, w_ref + w_3d), yl)], fill=col, width=1)
        draw.rectangle([0, y0, 170, y0 + 22], fill=(24, 24, 30))
        draw.text((6, y0 + 5), f'Ref: {label}' if ref_name else 'Texture Albedo', fill=(240, 240, 240))
        draw.rectangle([w_ref, y0, w_ref + 170, y0 + 22], fill=(24, 24, 30))
        draw.text((w_ref + 6, y0 + 5), f'3D: {label}', fill=(240, 240, 240))
    sheet.save(out)


def main() -> None:
    out = Path(sys.argv[-1]).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    kit.reset_scene()
    body, arm, _info = hero.build_body()
    obj, meta = shoes.build_shoes(body, arm)
    measure_all(body, arm, obj, meta)
    say(f'總結：未達標 {NFAIL[0]} 項；量度耗時 {time.time() - t0:.1f}s')
    Path(str(out) + '.txt').write_text('\n'.join(LINES) + '\n', encoding='utf-8')
    render_sheet(body, obj, meta, out)
    print(f'已輸出 {out}（總耗時 {time.time() - t0:.1f}s）', flush=True)


if __name__ == '__main__':
    main()
