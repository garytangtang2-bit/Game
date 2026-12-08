"""
腰間與領口配飾預覽（R4b-1，獨立於 hero.py，未接入角色）。

用法（專案根目錄，MPFB_DATA 已設定）：
    python tools/blender/dev/accents_view.py assets-src/dev/shots/accents_view.png

做的事：
  1. 程序化圖集（有雜湊鍵快取）→ 同目錄輸出 <out>_atlas.png 供檢視
  2. hero.build_body() 建身體 → skirt.py 建中衣、內裙；以它們加身體作為 under，
     腰封與外層領片另外預留 12 mm 給日後的外紗
  3. accents.py 建交領、腰封、結＋長帶、玉佩流蘇 → 逐項量度 → 寫驗收表 <out>.txt（每項一行：數值、目標、達標／未達標）
  4. 合併成單一網格 HeroTrim（單一材質、UV 指向圖集）→ Cycles 渲染 正面、側面、3/4、腰部特寫、領口特寫，
     每格上方貼設定圖 docs/concept/turnaround.png 相應位置的裁切方便對照

任何一步失敗都會印出錯誤、在驗收表標示「未達標」並繼續其餘部分。
"""
import math
import sys
import time
import traceback
from pathlib import Path

DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

import accents  # noqa: E402
import hero  # noqa: E402
import kit  # noqa: E402
import skirt  # noqa: E402

LINES: list[str] = []
NFAIL = [0]


def say(s: str = '') -> None:
    print(s, flush=True)
    LINES.append(s)


def step(label: str, fn):
    """執行一步；失敗時印出錯誤、記為未達標、回傳 None"""
    t = time.time()
    try:
        r = fn()
        print(f'[{label}] {time.time() - t:.1f}s', flush=True)
        return r
    except Exception:
        traceback.print_exc()
        NFAIL[0] += 1
        say(f'  ✘ {label} 執行失敗（見錯誤輸出）：未達標')
        return None


def check(label: str, value: str, ok: bool, target: str) -> None:
    if not ok:
        NFAIL[0] += 1
    say(f'  {"✔ 達標" if ok else "✘ 未達標"}　{label}：{value}　（目標 {target}）')


def verts_of(obj: bpy.types.Object, rng: tuple[int, int] | None = None) -> np.ndarray:
    me = obj.data
    a = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', a)
    P = a.reshape(-1, 3).astype(np.float64)
    return P if rng is None else P[rng[0]:rng[1]]


def trees_of(objs: list[bpy.types.Object], exclude_arms: bool = False) -> list[BVHTree]:
    if not exclude_arms:
        dg = bpy.context.evaluated_depsgraph_get()
        return [BVHTree.FromObject(o, dg) for o in objs]
    out = []
    for o in objs:
        me = o.data
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3).astype(np.float64)
        me.calc_loop_triangles()
        tri = np.empty(len(me.loop_triangles) * 3, np.int32)
        me.loop_triangles.foreach_get('vertices', tri)
        tri = tri.reshape(-1, 3)
        if len(o.vertex_groups):
            names = {g.index: g.name for g in o.vertex_groups}
            arm_v = np.zeros(len(me.vertices), dtype=bool)
            for v in me.vertices:
                if sum(g.weight for g in v.groups if names[g.group].startswith(accents.ARM_BONES)) >= 0.35:
                    arm_v[v.index] = True
            if arm_v.any():
                tri = tri[~arm_v[tri].any(axis=1)]
        out.append(BVHTree.FromPolygons([tuple(p) for p in co.tolist()], [tuple(t) for t in tri.tolist()]))
    return out


def min_dist(P: np.ndarray, trees: list[BVHTree]) -> float:
    best = 1e9
    for p in P:
        for t in trees:
            d = t.find_nearest(Vector(p))[3]
            if d is not None and d < best:
                best = d
    return float(best)


def tree_of_range(obj: bpy.types.Object, rng: tuple[int, int]) -> BVHTree:
    """只取頂點全落在 [a, b) 內的面做 BVH（用來量長帶互相的距離）"""
    me = obj.data
    P = [tuple(v.co) for v in me.vertices]
    tris = []
    for p in me.polygons:
        vs = list(p.vertices)
        if all(rng[0] <= v < rng[1] for v in vs):
            tris += [(vs[0], vs[k], vs[k + 1]) for k in range(1, len(vs) - 1)]
    return BVHTree.FromPolygons(P, tris)


def lin(c: np.ndarray) -> np.ndarray:
    c = np.asarray(c, float) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def build_all(body, under):
    """建四組配飾；回傳 (零件物件 dict, meta dict)"""
    objs, meta = {}, {}
    r = step('腰封', lambda: accents.build_sash(under))
    if r:
        objs['sash'], meta['sash'] = r
    r = step('交領', lambda: accents.build_collar(under, meta.get('sash')))
    if r:
        objs['collar'], meta['collar'] = r
    r = step('結＋長帶', lambda: accents.build_bow(under, meta.get('sash')))
    if r:
        objs['bow'], meta['bow'] = r
    r = step('玉佩流蘇', lambda: accents.build_jade(under, meta.get('bow')))
    if r:
        objs['jade'], meta['jade'] = r
    return objs, meta


# ───────────────────────── 量度 ─────────────────────────

def measure_sash(obj, meta, trees, full_trees) -> None:
    say('【腰封】')
    P = verts_of(obj)
    n = accents.SASH_N
    A = P[:6 * (n + 1)].reshape(6, n + 1, 3)          # 外面 6 列 × 65 欄（上緣 → 下緣）
    zmin, zmax = float(P[:, 2].min()), float(P[:, 2].max())
    check('腰封 z 範圍', f'{zmin:.4f}–{zmax:.4f} m', 1.13 <= zmin <= 1.17 and 1.22 <= zmax <= 1.25,
          '下緣 1.13–1.17、上緣 1.22–1.25（設定圖約 1.15–1.23）')
    side = np.abs(meta['th']) > 1.0
    wid = float(np.median(A[0, side, 2] - A[5, side, 2]))
    check('腰封闊度（側腰處上下緣 z 差）', f'{wid * 100:.2f} cm', 0.080 <= wid <= 0.090, '8.0–9.0 cm（約 8.5）')
    dip = float(np.median(A[0, side, 2]) - A[0, n // 2, 2])
    check('前中下彎量', f'{dip * 100:.2f} cm', 0.008 <= dip <= 0.013, '約 1 cm')
    d = min_dist(P, trees)
    d_arm = min_dist(P, full_trees)
    check('腰封離 under（中衣、內裙、軀幹）最小間距', f'{d * 1000:.1f} mm（含手臂最近 {d_arm * 1000:.1f} mm）', d >= 0.0148,
          '≥ 15 mm（最少 3 mm＋預留外紗 12 mm）')
    check('腰封厚度（外面中段到內面）', f'{(meta["ro"] - meta["r_in"]).mean() * 1000:.1f} mm',
          0.004 <= float((meta['ro'] - meta['r_in']).mean()) <= 0.008, '4–8 mm（上下緣有厚度）')


def measure_bow(obj, meta, skirt_tree) -> None:
    say('【結＋長帶】')
    rg = meta['ranges']
    K = verts_of(obj, rg['knot'])
    cx = 0.5 * float(K[:, 0].min() + K[:, 0].max())
    cz = 0.5 * float(K[:, 2].min() + K[:, 2].max())
    check('結中心 x', f'{cx:+.4f} m', abs(cx - 0.035) <= 0.005, '+0.035（偏角色左）')
    check('結中心 z', f'{cz:.4f} m', 1.12 <= cz <= 1.14, '約 1.13')
    kw = float(K[:, 0].max() - K[:, 0].min())
    kh = float(K[:, 2].max() - K[:, 2].min())
    check('結總闊／高', f'{kw * 100:.1f} / {kh * 100:.1f} cm', 0.060 <= kw <= 0.075 and 0.032 <= kh <= 0.050,
          '闊 6–7、高約 4 cm（兩耳＋結心）')
    for key, label, lo, hi in (('main', '主帶', 0.46, 0.49), ('sub', '副帶', 0.67, 0.70)):
        Pk = verts_of(obj, rg[key])
        zl = float(Pk[:, 2].min())
        check(f'{label}最低點 z', f'{zl:.4f} m', lo <= zl <= hi, f'{lo:.2f}–{hi:.2f}')
        sel = np.abs(Pk[:, 2] - (zl + 0.25)) < 0.012
        wd = float(Pk[sel, 0].max() - Pk[sel, 0].min())
        check(f'{label}闊度', f'{wd * 100:.2f} cm', 0.036 <= wd <= 0.045, '約 4 cm')
        dk = min_dist(Pk, [skirt_tree])
        check(f'{label}離內裙最小距離', f'{dk * 1000:.1f} mm', dk >= 0.006, '≥ 6 mm')
        m = meta[key]
        say(f'    （metadata）{label}中線 {len(m["pts"])} 點、長 {m["length"] * 100:.1f} cm、'
            f'寬度 {m["width"].min() * 1000:.1f}–{m["width"].max() * 1000:.1f} mm')
    m_, s_ = meta['main'], meta['sub']
    zq = s_['z_tip']
    xm = float(np.interp(zq, m_['pts'][::-1, 2], m_['pts'][::-1, 0]))
    xs = float(np.interp(zq, s_['pts'][::-1, 2], s_['pts'][::-1, 0]))
    check('兩帶 x 錯開（副帶尖端高度處中線差）', f'{abs(xm - xs) * 100:.2f} cm', 0.02 <= abs(xm - xs) <= 0.04, '2–4 cm')
    tm, ts = tree_of_range(obj, rg['main']), tree_of_range(obj, rg['sub'])
    d1 = min(tm.find_nearest(Vector(p))[3] for p in verts_of(obj, rg['sub']))
    d2 = min(ts.find_nearest(Vector(p))[3] for p in verts_of(obj, rg['main']))
    check('兩帶互不穿插（互相最近距離）', f'{min(d1, d2) * 1000:.2f} mm', min(d1, d2) >= 0.002, '≥ 2 mm（淨空）')


def measure_jade(obj, meta, atlas) -> None:
    say('【玉佩＋流蘇】')
    rg = meta['ranges']
    J = verts_of(obj, rg['jade'])
    xc, zc = 0.5 * float(J[:, 0].min() + J[:, 0].max()), 0.5 * float(J[:, 2].min() + J[:, 2].max())
    od = float(J[:, 0].max() - J[:, 0].min())
    idm = 2.0 * float(np.hypot(J[:, 0] - xc, J[:, 2] - zc).min())
    th = float(J[:, 1].max() - J[:, 1].min())
    check('璧中心 x', f'{xc:+.4f} m', abs(xc - 0.035) <= 0.004, '+0.035')
    check('璧中心 z', f'{zc:.4f} m', 1.03 <= zc <= 1.05, '1.03–1.05')
    check('璧外徑', f'{od * 100:.2f} cm', 0.030 <= od <= 0.034, '3.0–3.4 cm')
    check('璧內孔徑', f'{idm * 100:.2f} cm', 0.010 <= idm <= 0.012, '1.0–1.2 cm')
    check('璧厚度', f'{th * 1000:.2f} mm', 0.005 <= th <= 0.006, '5–6 mm（有倒角）')
    T = verts_of(obj, rg['tassel'])
    zl = float(T[:, 2].min())
    check('流蘇最低點 z', f'{zl:.4f} m', 0.85 <= zl <= 0.88, '0.85–0.88')
    tw = float(T[:, 0].max() - T[:, 0].min())
    check('流蘇成束（22 條絲線，束寬）', f'{accents.TASSEL_N} 條、束寬 {tw * 100:.2f} cm',
          accents.TASSEL_N >= 16 and 0.012 <= tw <= 0.018, '≥ 16 條絲線、束寬約 1.4–1.6 cm，不是實心圓柱')
    cap = verts_of(obj, rg['cap'])
    check('金帽 z 範圍', f'{cap[:, 2].min():.3f}–{cap[:, 2].max():.3f}', 0.99 <= cap[:, 2].min() and cap[:, 2].max() <= 1.03,
          '約 0.99–1.025')
    h = meta['hook']
    say(f'    （metadata）繩頂掛點 ({h[0]:+.3f}, {h[1]:+.3f}, {h[2]:.3f})、璧中心 {tuple(round(float(v), 4) for v in meta["jade_center"])}、'
        f'流蘇中線 {len(meta["tassel_line"])} 點（z {meta["tassel_line"][0][2]:.3f} → {meta["tassel_line"][-1][2]:.3f}）')
    jx0, jy0, _jx1, _jy1 = accents.REG['jade']
    gx0, gy0, _gx1, _gy1 = accents.REG['gold']
    arm = atlas['arm']
    rj = float(arm[jy0 + 150, jx0 + 150, 1]) / 255.0
    check('玉 roughness（圖集 arm.G）', f'{rj:.2f}', 0.22 <= rj <= 0.28, '約 0.25')
    col = atlas['albedo'][jy0 + 150, jx0 + 150].astype(int)
    check('玉 albedo', f'{tuple(int(v) for v in col)}', all(abs(int(c) - t) <= 14 for c, t in zip(col, (205, 220, 208))),
          '約 (205, 220, 208)')
    rg_, mg_ = float(arm[gy0 + 150, gx0 + 150, 1]) / 255.0, float(arm[gy0 + 150, gx0 + 150, 2]) / 255.0
    check('金屬 roughness／metallic（圖集 arm）', f'{rg_:.2f} / {mg_:.2f}', 0.27 <= rg_ <= 0.33 and 0.82 <= mg_ <= 0.88,
          '約 0.30 / 0.85')


def measure_collar(obj, meta, trees, atlas) -> None:
    say('【交領】')
    rg = meta['ranges']
    xc, zc = meta['cross_AB']
    check('交領外層交匯點 z', f'z={zc:.4f} m（x={xc:+.4f}）', 1.335 <= zc <= 1.365, '約 1.35')
    _xl1, zl1 = meta['cross_L1']
    check('內層 V 領底 z', f'{zl1:.4f} m', 1.385 <= zl1 <= 1.415, '約 1.40')
    pa0, pa1 = meta['edge_A']
    PA, PB = verts_of(obj, rg['A']), verts_of(obj, rg['B'])
    # 右衽：A 片（角色左肩 +x → 右下 −x 入腰封）在交匯點附近比 B 片更靠前（y 更負）
    near_a = PA[np.hypot(PA[:, 0] - xc, PA[:, 2] - zc) < 0.025]
    near_b = PB[np.hypot(PB[:, 0] - xc, PB[:, 2] - zc) < 0.025]
    a_front = len(near_a) > 0 and len(near_b) > 0 and float(near_a[:, 1].min()) < float(near_b[:, 1].min())
    ok_dir = (pa0[0] > 0.02) and (pa1[0] < -0.03) and a_front
    check('右衽方向（左肩斜落右下且在上）',
          f'A: x {pa0[0]:+.3f}→{pa1[0]:+.3f}，交匯處 A.y={near_a[:, 1].min():+.4f} < B.y={near_b[:, 1].min():+.4f}',
          ok_dir, '左(+x)向右下(−x)且 A 壓 B')
    wa = meta['width_A']
    check('外層領帶闊度', f'{wa * 100:.2f} cm', 0.018 <= wa <= 0.022, '1.8–2.2 cm')
    nh = meta['neck_h']
    check('後頸立領高度', f'{nh * 100:.2f} cm', 0.020 <= nh <= 0.032, '2–3 cm')
    nd = meta['neck_dist']
    check('後頸立領離頸最小間距', f'{nd * 1000:.2f} mm（平均 {meta["neck_gap_mean"] * 1000:.1f} mm）',
          0.0028 <= nd <= 0.0065, '3–6 mm（貼頸不穿頸）')
    d_all = min_dist(verts_of(obj), trees)
    check('交領離 under 最小間距', f'{d_all * 1000:.2f} mm', d_all >= 0.0028, '≥ 3 mm')
    # 白色亮度（線性）與飽和度（HSV S）
    cx0, cy0, _cx1, _cy1 = accents.REG['collar2']
    patch = atlas['albedo'][cy0 + 54:cy0 + 74, cx0 + 200:cx0 + 600]
    rgb_lin = lin(patch.mean((0, 1)))
    lum = float(0.2126 * rgb_lin[0] + 0.7152 * rgb_lin[1] + 0.0722 * rgb_lin[2])
    mx, mn = float(rgb_lin.max()), float(rgb_lin.min())
    sat = (mx - mn) / max(mx, 1e-6)
    check('交領白色線性亮度／飽和度', f'亮度 {lum:.3f}、飽和度 {sat:.3f}', lum >= 0.75 and sat < 0.08,
          '亮度 ≥ 0.75、飽和度 < 0.08')


# ───────────────────────── 材質與渲染 ─────────────────────────

def make_mat(name: str, color: tuple, rough: float = 0.65) -> bpy.types.Material:
    m = bpy.data.materials.new(name)
    N = kit.Nodes(m)
    out = N.node('ShaderNodeOutputMaterial')
    bsdf = N.node('ShaderNodeBsdfPrincipled', {'Base Color': (*color, 1.0), 'Roughness': rough})
    N.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    m.use_backface_culling = False
    return m


def assign(obj: bpy.types.Object, *mats: bpy.types.Material) -> None:
    obj.data.materials.clear()
    for m in mats:
        obj.data.materials.append(m)


def crop_ref(ref: Image.Image, box_norm: tuple[float, float, float, float], tw: int, th: int) -> Image.Image:
    """從設定圖 turnaround.png 按歸一化座標 (x0, y0, x1, y1) 裁切，等比縮放並貼到 (tw, th) 灰底"""
    rw, rh = ref.size
    x0, y0, x1, y1 = box_norm
    sub = ref.crop((int(x0 * rw), int(y0 * rh), int(x1 * rw), int(y1 * rh)))
    sub.thumbnail((tw, th), Image.LANCZOS)
    canvas = Image.new('RGB', (tw, th), (170, 173, 180))
    canvas.paste(sub, ((tw - sub.width) // 2, (th - sub.height) // 2))
    return canvas


def render_sheet(out: Path) -> None:
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = 48
    scn.cycles.use_denoising = False
    scn.cycles.max_bounces = 6
    scn.world = bpy.data.worlds.new('w')
    bg = scn.world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.38, 0.40, 0.44, 1)
    bg.inputs['Strength'].default_value = 0.42
    scn.view_settings.view_transform = 'Standard'
    scn.view_settings.exposure = -0.15
    for loc, rot, e in (((2.2, -3.2, 2.8), (0.95, 0, 0.58), 320), ((-2.8, -1.2, 2.0), (1.15, 0, -1.15), 110),
                        ((0, 3.0, 2.2), (1.2, 0, 3.14), 160)):
        L = kit.link(bpy.data.objects.new('L', bpy.data.lights.new('L', 'AREA')))
        L.data.energy, L.data.size = e, 2.0
        L.location, L.rotation_euler = loc, rot
    tw, th = 440, 640
    scn.render.resolution_x, scn.render.resolution_y = tw, th
    cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
    cam.data.type = 'ORTHO'
    scn.camera = cam
    # (標題, 水平角°, 目標 x, 目標 z, ortho_scale, 設定圖歸一化裁切框)
    shots = [
        ('Front', 0, 0.0, 0.96, 1.32, (0.10, 0.10, 0.30, 0.86)),
        ('Side', 90, 0.0, 0.96, 1.32, (0.38, 0.10, 0.58, 0.86)),
        ('3/4', 35, 0.0, 0.96, 1.32, (0.10, 0.10, 0.30, 0.86)),
        ('Waist Close-up', 0, 0.02, 0.87, 0.82, (0.135, 0.25, 0.265, 0.72)),
        ('Collar & Sash', 12, 0.0, 1.29, 0.42, (0.145, 0.14, 0.255, 0.38)),
    ]
    ref_path = ROOT / 'docs' / 'concept' / 'turnaround.png'
    ref = Image.open(ref_path).convert('RGB') if ref_path.exists() else None
    sheet = Image.new('RGB', (tw * len(shots), th * 2), (40, 42, 46))
    draw = ImageDraw.Draw(sheet)
    for i, (label, ang, xc, zc, scale, box) in enumerate(shots):
        a = math.radians(ang)
        cam.data.ortho_scale = scale
        cam.location = (xc + 3 * math.sin(a), -3 * math.cos(a), zc)
        cam.rotation_euler = (Vector((xc, 0.0, zc)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        p = out.parent / f'_av{i}.png'
        scn.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        ren = Image.open(p).convert('RGB')
        p.unlink()
        sheet.paste(ren, (tw * i, th))
        if ref is not None:
            sheet.paste(crop_ref(ref, box, tw, th), (tw * i, 0))
        draw.rectangle([tw * i, 0, tw * i + 140, 22], fill=(25, 25, 30))
        draw.text((tw * i + 6, 5), f'Ref: {label}', fill=(240, 240, 240))
        draw.rectangle([tw * i, th, tw * i + 140, th + 22], fill=(25, 25, 30))
        draw.text((tw * i + 6, th + 5), f'3D: {label}', fill=(240, 240, 240))
    sheet.save(out)


# ───────────────────────── 主流程 ─────────────────────────

def main() -> None:
    out = Path(sys.argv[-1]).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    t_all = time.time()
    kit.reset_scene()
    atlas = step('程序化圖集', lambda: accents.build_atlas())
    if atlas is not None:
        Image.fromarray(atlas['albedo']).save(out.with_name(out.stem + '_atlas.png'))
    body, _arm, _info = hero.build_body()
    shape = step('內裙量度', lambda: skirt.SkirtShape.from_body(body))
    if shape is None:
        say('！身體量度失敗，無法繼續')
        return
    sk = step('內裙', lambda: skirt.build_inner_skirt(body, shape))
    bodice = step('中衣', lambda: skirt.build_under_bodice(body, shape))
    bodice_o = bodice[0] if bodice else None
    under = [o for o in (body, bodice_o, sk) if o is not None]
    objs, meta = build_all(body, under)
    trees = trees_of(under, exclude_arms=True)
    full_trees = trees_of(under, exclude_arms=False)
    sk_tree = trees_of([sk])[0] if sk is not None else trees[0]
    say()
    if 'sash' in objs:
        step('量度腰封', lambda: measure_sash(objs['sash'], meta['sash'], trees, full_trees))
    if 'bow' in objs:
        step('量度結＋長帶', lambda: measure_bow(objs['bow'], meta['bow'], sk_tree))
    if 'jade' in objs and atlas is not None:
        step('量度玉佩流蘇', lambda: measure_jade(objs['jade'], meta['jade'], atlas))
    if 'collar' in objs and atlas is not None:
        step('量度交領', lambda: measure_collar(objs['collar'], meta['collar'], trees, atlas))
    say('【總體與圖集】')
    mat = accents.make_trim_material(atlas['paths']['albedo'], atlas['paths']['normal'],
                                     atlas['paths']['arm']) if atlas else None
    part_list = [objs[k] for k in ('collar', 'sash', 'bow', 'jade') if k in objs]
    per = {k: accents.tri_count(objs[k]) for k in ('collar', 'sash', 'bow', 'jade') if k in objs}
    merged = step('合併 HeroTrim', lambda: accents.merge_trim(part_list, material=mat, name='HeroTrim')) if part_list else None
    if merged is not None:
        ntri = accents.tri_count(merged)
        detail = '、'.join(f'{k} {v}' for k, v in per.items())
        check('三角形總數（HeroTrim）', f'{ntri}（{detail}）', ntri <= 4500, '≤ 4,500')
        check('合併物件名／材質數', f'{merged.name} / {len(merged.data.materials)}',
              merged.name == 'HeroTrim' and len(merged.data.materials) == 1, 'HeroTrim / 1')
    if atlas is not None:
        w, h = atlas['size']
        check('圖集解像度與快取鍵', f'{w}×{h}，key={atlas["key"]}（{"讀快取" if atlas["cached"] else "新生成"}）',
              (w, h) == (2048, 1024) and len(atlas['key']) >= 8, '2048×1024＋雜湊鍵')
    say(f'總結：未達標 {NFAIL[0]} 項；耗時 {time.time() - t_all:.1f}s')
    Path(str(out) + '.txt').write_text('\n'.join(LINES), encoding='utf-8')
    assign(body, make_mat('skin', (0.80, 0.58, 0.48), rough=0.55))
    if sk is not None:
        assign(sk, make_mat('skirt', (0.88, 0.88, 0.90), rough=0.65),
               make_mat('petti', (0.62, 0.86, 0.84), rough=0.65))
    if bodice_o is not None:
        assign(bodice_o, make_mat('bodice', (0.88, 0.88, 0.88), rough=0.70))
    step('渲染', lambda: render_sheet(out))
    say(f'已輸出 {out}')


if __name__ == '__main__':
    main()
