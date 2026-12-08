"""
內裙＋中衣＋打底褲＋外層紗袍預覽（R4a-1，獨立於 hero.py，未接入遊戲）。

用法（專案根目錄，MPFB_DATA 已設定）：
    python tools/blender/dev/outfit_view.py assets-src/dev/shots/outfit_view.png

做的事：
  1. hero.build_body() 建身體 → skirt.py 建內裙、中衣、打底褲 → gauze.py 建外紗（模擬有快取）
  2. 印出驗收表每一項的實際數字（並寫成同名 .txt）、各件三角形數、外紗模擬耗時
  3. Cycles 渲染 正(0°)／側(90°)／3/4(35°)／背(180°)／腰以下 3/4 近鏡 五格
     預覽材質：內裙白色不透明（底邊淡青）、外紗白色 alpha ≈ 0.45、身體膚色

任何一件衣服建構失敗都會印出錯誤並繼續其餘部分（驗收表該項標示失敗），不會整個腳本中斷。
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
from PIL import Image  # noqa: E402

import gauze  # noqa: E402
import hero  # noqa: E402
import kit  # noqa: E402
import skirt  # noqa: E402

LINES: list[str] = []


def say(s: str = '') -> None:
    print(s, flush=True)
    LINES.append(s)


def step(label: str, fn):
    """執行一步；失敗時印出錯誤、回傳 None，讓後面的量度與渲染照常進行"""
    t = time.time()
    try:
        r = fn()
        print(f'[{label}] {time.time() - t:.1f}s', flush=True)
        return r
    except Exception:
        traceback.print_exc()
        say(f'！{label} 失敗（見上方錯誤）')
        return None


# ───────────────────────── 幾何量度工具 ─────────────────────────

def mesh_arrays(obj: bpy.types.Object) -> tuple[np.ndarray, list[list[int]]]:
    me = obj.data
    return np.array([v.co for v in me.vertices]), [list(p.vertices) for p in me.polygons]


def edges_of(faces: list[list[int]]) -> np.ndarray:
    s = set()
    for f in faces:
        for i in range(len(f)):
            a, b = f[i], f[(i + 1) % len(f)]
            s.add((min(a, b), max(a, b)))
    return np.array(sorted(s), dtype=np.int64)


def section_pts(P: np.ndarray, E: np.ndarray, z: float) -> np.ndarray:
    """水平面 z 與網格邊的交點 (k, 3)"""
    za, zb = P[E[:, 0], 2], P[E[:, 1], 2]
    m = ((za - z) * (zb - z)) < 0
    if not m.any():
        return np.zeros((0, 3))
    t = (z - za[m]) / (zb[m] - za[m])
    return P[E[m, 0]] + t[:, None] * (P[E[m, 1]] - P[E[m, 0]])


def tris_of(faces: list[list[int]]) -> list[tuple[int, int, int]]:
    out = []
    for f in faces:
        for k in range(1, len(f) - 1):
            out.append((f[0], f[k], f[k + 1]))
    return out


def tree_of(P: np.ndarray, faces: list[list[int]]) -> BVHTree:
    return BVHTree.FromPolygons([tuple(v) for v in P], tris_of(faces))


def check(label: str, value: str, ok: bool, target: str) -> None:
    say(f'  {"✔" if ok else "✘"} {label}：{value}　（目標 {target}）')


def rng_ok(v: float, lo: float, hi: float) -> bool:
    return lo <= v <= hi


# ───────────────────────── 量度：內裙、露腿 ─────────────────────────

def measure_skirt(sk: bpy.types.Object) -> None:
    P, F = mesh_arrays(sk)
    E = edges_of(F)
    say('【內裙】')
    for z, lo, hi in ((0.95, 0.14, 0.17), (0.60, 0.19, 0.23), (0.30, 0.22, 0.25), (0.10, 0.24, 0.28)):
        pts = section_pts(P, E, z)
        hw = float(np.abs(pts[:, 0]).max()) if len(pts) else float('nan')
        check(f'半闊 z={z:.2f}', f'{hw:.3f} m', rng_ok(hw, lo, hi), f'{lo:.2f}–{hi:.2f} m')
    pts = section_pts(P, E, 0.10)
    depth = float(pts[:, 1].max() - pts[:, 1].min())
    wid = float(pts[:, 0].max() - pts[:, 0].min())
    check('前後總深 z=0.10', f'{depth:.3f} m（左右總闊 {wid:.3f}，橢圓長短軸比 {wid / depth:.2f}）', rng_ok(depth, 0.36, 0.44), '0.36–0.44 m')
    mi = np.array([p.material_index for p in sk.data.polygons])
    white_v = sorted({v for f, m in zip(F, mi) if m == 0 for v in f})
    pet_v = sorted({v for f, m in zip(F, mi) if m == 1 for v in f})
    zw, zp = float(P[white_v, 2].min()), float(P[pet_v, 2].min())
    check('內裙（白）最低 z', f'{zw:.4f} m', rng_ok(zw, 0.090, 0.100), '0.090–0.100')
    check('整件（含襯裙邊）最低 z', f'{min(zw, zp):.4f} m', rng_ok(min(zw, zp), 0.075, 0.090), '0.075–0.090')
    check('襯裙邊比白裙再低', f'{(zw - zp) * 100:.2f} cm', rng_ok(zw - zp, 0.010, 0.015), '1–1.5 cm')
    # 側面後緣單調性：z 0.70–0.95 隨 z 升高（由下往上），後緣最大 y 應單調遞減（即由上向下不縮入）
    zs_m = np.round(np.arange(0.70, 0.9501, 0.01), 3)
    y_back = np.array([float(section_pts(P, E, float(z))[:, 1].max()) for z in zs_m])
    # 由上往下看：z 降低 1 cm 時，y_back 變化 dy = y_back[i] - y_back[i+1]，若 < 0 代表往內縮回（臀部凸起後內收）
    retreat = float(np.maximum(0.0, y_back[1:] - y_back[:-1]).max())
    check('側面後緣 z 0.70–0.95 單調',
          f'y_back(0.95)={y_back[-1]:+.4f} → y_back(0.70)={y_back[0]:+.4f}，最大內縮 {retreat * 1000:.2f} mm',
          retreat <= 0.0005, '單調不內縮（≤ 0.5 mm）')
    # 內裙 32 道幾何直褶深度驗證（按每道褶的相鄰峰谷半徑差取中位數，排除橢圓曲率干擾）
    pl_depths = []
    for zq in (0.95, 0.10):
        pts_q = section_pts(P, E, zq)
        cy_q = float(skirt_center)
        ang = np.mod(np.arctan2(pts_q[:, 0], -(pts_q[:, 1] - cy_q)), 2 * math.pi)
        rr = np.hypot(pts_q[:, 0], pts_q[:, 1] - cy_q)
        rr = rr[np.argsort(ang)]
        # 每道褶約 4 點（N_THETA / PLEATS）：每 4 點取 max - min 的中位數即實測褶深
        step = max(2, len(rr) // skirt.PLEATS)
        chunks = [rr[i:i + step].max() - rr[i:i + step].min() for i in range(0, len(rr) - step + 1, step)]
        pl_depths.append((zq, float(np.median(chunks))))
    say(f'    （參考）內裙幾何直褶（{skirt.PLEATS} 道）：z=0.95 峰谷深 {pl_depths[0][1] * 1000:.1f} mm，'
        f'z=0.10 峰谷深 {pl_depths[1][1] * 1000:.1f} mm（目標約 3→8 mm）')


def measure_legs(body: bpy.types.Object, covers: list[bpy.types.Object]) -> None:
    """z 0.10–0.85 腿部頂點：沿外法線射線打不中內裙或打底褲 = 露皮膚"""
    P_all, F_all = [], []
    for o in covers:
        P, F = mesh_arrays(o)
        F_all += [[i + sum(len(p) for p in P_all) for i in f] for f in F]
        P_all.append(P)
    tree = tree_of(np.vstack(P_all), F_all)
    arm_w = skirt.group_weight(body, skirt.ARM_BONES)
    miss, total = [], 0
    for v in body.data.vertices:
        co = v.co
        if not (0.10 <= co.z <= 0.85) or abs(co.x) > 0.35 or arm_w[v.index] >= 0.5:
            continue
        total += 1
        n = v.normal.normalized()
        if tree.ray_cast(co + n * 0.0005, n, 1.5)[0] is None:
            miss.append((co.z, co.x, co.y))
    say('【露腿】')
    zs = f'；未被擋的頂點 z 範圍 {min(m[0] for m in miss):.2f}–{max(m[0] for m in miss):.2f}' if miss else ''
    check('z 0.10–0.85 腿皮膚露出頂點', f'{len(miss)} / {total}{zs}', len(miss) == 0, '0')


# ───────────────────────── 量度：外紗 ─────────────────────────

def measure_gauze(res: 'gauze.GauzeResult', body: bpy.types.Object, skirt_obj: bpy.types.Object,
                  bodice: bpy.types.Object) -> None:
    P, F = mesh_arrays(res.obj)
    fl = res.face_layer
    meta = res.meta
    say('【外紗】')
    nu = int(meta['upper_verts'])
    # 袖底最低點：上身頂點中 |x| > 0.28（袖子範圍）的最低 z；對齊細節清單第 046 項（設定圖外紗袖底約 0.77–0.80）
    sl = P[:nu][np.abs(P[:nu, 0]) > 0.28]
    zmin = float(sl[:, 2].min())
    check('袖底最低 z（綁定 A 字姿勢）', f'{zmin:.3f} m', rng_ok(zmin, 0.68, 0.80), '0.68–0.80')
    # 各層下襬：最底一列（分別驗收前襟邊、兩側尖角、後中；目標依設定圖 turnaround.png 實測更新）
    names = {1: '最長層（內）', 2: '中層', 3: '最外層'}
    hem_targets = {
        1: ((0.35, 0.42), (0.23, 0.29), (0.29, 0.36)),
        2: ((0.58, 0.66), (0.44, 0.51), (0.49, 0.56)),
        3: ((0.84, 0.92), (0.70, 0.78), (0.72, 0.80)),
    }
    cyc = float(skirt_center)
    for k, ly in enumerate(meta['layers'], start=1):
        s, nr, nc = ly['start'], ly['nr'], ly['nc']
        bot = P[s + (nr - 1) * nc: s + nr * nc]
        front = 0.5 * (bot[0, 2] + bot[-1, 2])
        tip_c = int(ly.get('tip_c', int(np.argmin(bot[:nc // 2 + 1, 2]))))
        tip = 0.5 * (bot[tip_c, 2] + bot[nc - 1 - tip_c, 2])
        back = float(bot[nc // 2, 2])
        tf, tt, tb = hem_targets[k]
        ok_f, ok_t, ok_b = rng_ok(front, *tf), rng_ok(tip, *tt), rng_ok(back, *tb)
        check(f'下襬 {names[k]}',
              f'前襟 {front:.3f}({"✔" if ok_f else "✘"})、兩側尖 {tip:.3f}({"✔" if ok_t else "✘"})、'
              f'後中 {back:.3f}({"✔" if ok_b else "✘"})',
              ok_f and ok_t and ok_b,
              f'前 {tf[0]:.2f}–{tf[1]:.2f} / 側尖 {tt[0]:.2f}–{tt[1]:.2f} / 後 {tb[0]:.2f}–{tb[1]:.2f}')
        # 量度下襬波浪實測振幅（扣除平滑橢圓基準後的局部半徑半峰谷差）
        rr = np.hypot(bot[:, 0], bot[:, 1] - cyc)
        # 滑動平均 7 點當基準曲線（約一整個波週期），求局部殘差峰谷差 / 2
        win = max(5, nc // max(int(ly.get('waves', 10)), 1))
        if win % 2 == 0:
            win += 1
        pad = win // 2
        r_pad = np.pad(rr, pad, mode='edge')
        base_r = np.convolve(r_pad, np.ones(win) / win, mode='valid')
        dev = rr - base_r
        amp_meas = 0.5 * float(np.percentile(dev[2:-2], 97) - np.percentile(dev[2:-2], 3))
        check(f'下襬波浪振幅 {names[k]}',
              f'{amp_meas * 100:.2f} cm（波數 {ly.get("waves", "?")}，相位 {ly.get("phase", 0.0):.2f} rad）',
              rng_ok(amp_meas, 0.008, 0.014), '0.80–1.40 cm')
    # 前開襟寬度：分別驗收 z = 0.80（最長層與中層，最外層前襟在 0.88 已斜切）與 z = 0.50（最長層，中層前襟在 0.62）
    for z_chk, lo, hi, chk_layers in ((0.80, 0.05, 0.09, (1, 2)), (0.50, 0.16, 0.24, (1,))):
        widths = []
        for k in chk_layers:
            ids = [i for i, f in enumerate(F) if fl[i] == k]
            E = edges_of([F[i] for i in ids])
            pts = section_pts(P, E, z_chk)
            front_pts = pts[pts[:, 1] < cyc - 0.02]
            if len(front_pts):
                widths.append((k, 2 * float(np.abs(front_pts[:, 0]).min())))
        if widths:
            w_min = min(w for _k, w in widths)
            w_max = max(w for _k, w in widths)
            detail = '、'.join(f'{names[k]} {w:.3f}' for k, w in widths)
            check(f'前開襟 z={z_chk:.2f} 開口寬', f'{w_min:.3f}–{w_max:.3f} m（{detail}）',
                  all(rng_ok(w, lo, hi) for _k, w in widths), f'{lo:.2f}–{hi:.2f} m')
    # 層間淨空（最近點距離，≥ 法線淨空）
    trees = {}
    for k, ly in enumerate(meta['layers'], start=1):
        s, nr, nc = ly['start'], ly['nr'], ly['nc']
        idx = list(range(s, s + nr * nc))
        sub = [[i - s for i in F[j]] for j in range(len(F)) if fl[j] == k]
        trees[k] = (tree_of(P[idx], sub), P[idx])
    gaps = []
    for k in (1, 2):
        best = (9.0, 0, 0)
        for a, b in ((k, k + 1), (k + 1, k)):
            for j, p in enumerate(trees[a][1]):
                d = trees[b][0].find_nearest(Vector(p))[3]
                if d < best[0]:
                    best = (d, a, j)
        gaps.append((k, best[0]))
        a, j = best[1], best[2]
        nc = meta['layers'][a - 1]['nc']
        q = trees[a][1][j]
        say(f'    （診斷）層 {k}–{k + 1} 最近點：層 {a} 第 {j // nc} 列 第 {j % nc} 欄，z={q[2]:.3f} x={q[0]:+.3f} y={q[1]:+.3f}，距離 {best[0] * 1000:.1f} mm')
    gmin = min(g for _k, g in gaps)
    check('層間淨空（最長—中、中—最外）', f'{gmin * 1000:.1f} mm（{gaps[0][1] * 1000:.1f} / {gaps[1][1] * 1000:.1f}）', gmin >= 0.008, '≥ 8 mm')
    Ps, Fs = mesh_arrays(skirt_obj)
    ts = tree_of(Ps, Fs)
    d_sk = min(ts.find_nearest(Vector(p))[3] for p in trees[1][1])
    check('最內層紗擺離內裙最小淨空', f'{d_sk * 1000:.1f} mm', d_sk >= 0.008, '≥ 8 mm')
    # 上身 / 闊袖 對身體：有沒有穿入（含手臂）
    tb = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    sd = []
    for p in P[:nu]:
        loc, nrm, _i, _d = tb.find_nearest(Vector(p))
        sd.append(float((Vector(p) - loc).dot(nrm)))
    sd = np.array(sd)
    check('上身＋闊袖頂點離身體（含手臂）最小有號距離', f'{sd.min() * 1000:.1f} mm；< 2 mm 的頂點 {int((sd < 0.002).sum())} / {nu}', sd.min() >= 0.002, '≥ 2 mm（手臂不穿出袖）')
    # 手臂覆蓋：上臂、前臂頂點沿外法線射線是否打到上身/袖
    up_faces = [F[i] for i in range(len(F)) if fl[i] == 0]
    tu = tree_of(P, up_faces)
    wu = skirt.group_weight(body, ('upperarm', 'lowerarm'))
    tot, miss = 0, []
    for v in body.data.vertices:
        if wu[v.index] < 0.6:
            continue
        tot += 1
        n = v.normal.normalized()
        if tu.ray_cast(v.co + n * 0.0005, n, 1.5)[0] is None:
            miss.append(v.co.z)
    say(f'    （參考）上臂／前臂頂點 {tot} 個，外法線射線打不到袖的 {len(miss)} 個（袖口、袖頂邊緣以外的才算露出）')
    # 外紗 vs 中衣
    tbod = tree_of(*mesh_arrays(bodice))
    d_bod = min(tbod.find_nearest(Vector(p))[3] for p in P[:nu][P[:nu, 2] > skirt_ztop - 0.02])
    say(f'    （參考）外紗上身離中衣最近 {d_bod * 1000:.1f} mm')


skirt_center = 0.0
skirt_ztop = 1.0


# ───────────────────────── 渲染 ─────────────────────────

def make_mat(name: str, color: tuple, alpha: float = 1.0, rough: float = 0.6, hem_tint: bool = False) -> bpy.types.Material:
    m = bpy.data.materials.new(name)
    N = kit.Nodes(m)
    out = N.node('ShaderNodeOutputMaterial')
    bsdf = N.node('ShaderNodeBsdfPrincipled', {'Base Color': (*color, 1.0), 'Roughness': rough, 'Alpha': alpha})
    if hem_tint:
        # 內裙底邊淡青：物件座標 z 由 0.09 → 0.22 從淡青漸變回白
        tc = N.node('ShaderNodeTexCoord')
        sep = N.node('ShaderNodeSeparateXYZ', {'Vector': tc.outputs['Object']})
        f = N.remap(sep.outputs['Z'], 0.09, 0.22, 1.0, 0.0)
        col = N.mix(f, color, (0.62, 0.86, 0.84))
        N.link(col, bsdf.inputs['Base Color'])
    N.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    m.use_backface_culling = False
    return m


def make_gauze_mat(name: str = 'gauze', base_col: tuple = (0.94, 0.90, 0.84), alpha: float = 0.30,
                   gold_col: tuple = (0.80, 0.58, 0.20), trim_w: float = 0.0042) -> bpy.types.Material:
    """
    外紗預覽材質：暖米白輕透薄紗（alpha 0.30，三層疊加仍清晰見層次），
    並依點屬性 trim_d 在下襬、倒 V 前襟、袖口與交領邊緣繪製約 4 mm 寬金色細邊（僅作預覽用）。
    """
    m = bpy.data.materials.new(name)
    N = kit.Nodes(m)
    out = N.node('ShaderNodeOutputMaterial')
    bsdf = N.node('ShaderNodeBsdfPrincipled')
    attr = N.node('ShaderNodeAttribute', attribute_name='trim_d')
    # trim_d <= 3.5 mm 為純金邊，4.8 mm 外回退為薄紗（線性平滑抗鋸齒）
    is_trim = N.remap(attr.outputs['Fac'], trim_w - 0.0008, trim_w + 0.0006, 1.0, 0.0)
    col = N.mix(is_trim, base_col, gold_col)
    # Alpha / Roughness / Metallic 在金邊與薄紗間線性切換
    a_val = N.math('ADD', alpha, N.math('MULTIPLY', is_trim, 0.92 - alpha), clamp=True)
    r_val = N.math('ADD', 0.52, N.math('MULTIPLY', is_trim, 0.28 - 0.52), clamp=True)
    m_val = N.math('MULTIPLY', is_trim, 0.80, clamp=True)
    N.link(col, bsdf.inputs['Base Color'])
    N.link(a_val, bsdf.inputs['Alpha'])
    N.link(r_val, bsdf.inputs['Roughness'])
    N.link(m_val, bsdf.inputs['Metallic'])
    N.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    m.use_backface_culling = False
    return m


def assign(obj: bpy.types.Object, *mats: bpy.types.Material) -> None:
    obj.data.materials.clear()
    for m in mats:
        obj.data.materials.append(m)


def render_sheet(out: Path) -> None:
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = 48
    scn.cycles.use_denoising = False
    scn.cycles.max_bounces = 6
    scn.cycles.transparent_max_bounces = 24   # 外紗 4 層 × 雙面，要夠穿透
    scn.world = bpy.data.worlds.new('w')
    bg = scn.world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.42, 0.45, 0.50, 1)
    bg.inputs['Strength'].default_value = 0.9
    for loc, rot, e in (((2, -3, 3), (0.9, 0, 0.6), 600), ((-3, 1, 2), (1.2, 0, -1.9), 250), ((0, 3, 2), (1.2, 0, 3.14), 220)):
        L = kit.link(bpy.data.objects.new('L', bpy.data.lights.new('L', 'AREA')))
        L.data.energy = e
        L.data.size = 2
        L.location = loc
        L.rotation_euler = rot
    scn.render.resolution_x, scn.render.resolution_y = 440, 800
    cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
    cam.data.type = 'ORTHO'
    scn.camera = cam
    tiles = []
    for i, (ang, zc, scale) in enumerate(((0, 0.88, 1.9), (90, 0.88, 1.9), (35, 0.88, 1.9), (180, 0.88, 1.9), (35, 0.52, 1.1))):
        a = math.radians(ang)
        cam.data.ortho_scale = scale
        cam.location = (3 * math.sin(a), -3 * math.cos(a), zc)
        cam.rotation_euler = (Vector((0, 0, zc)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        p = out.parent / f'_ov{i}.png'
        scn.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        tiles.append(Image.open(p).convert('RGB'))
    sheet = Image.new('RGB', (440 * len(tiles), 800))
    for i, t in enumerate(tiles):
        sheet.paste(t, (440 * i, 0))
    sheet.save(out)
    for i in range(len(tiles)):
        (out.parent / f'_ov{i}.png').unlink()


# ───────────────────────── 主流程 ─────────────────────────

def main() -> None:
    global skirt_center, skirt_ztop
    out = Path(sys.argv[-1]).resolve()     # 一定要絕對路徑：Blender 的相對渲染路徑不是以 cwd 計
    out.parent.mkdir(parents=True, exist_ok=True)
    t_all = time.time()
    kit.reset_scene()
    body, arm, _info = hero.build_body()
    shape = step('內裙量度', lambda: skirt.SkirtShape.from_body(body))
    if shape is None:
        say('！身體量度失敗，無法繼續')
        return
    skirt_center = float(shape.center(0.5))
    skirt_ztop = shape.z_top
    say(f'【身體量度】腰 z={shape.z_waist:.3f}、胸高點 z={shape.z_bust:.3f}、胸下 z={shape.z_under:.3f}、裙頭 z={shape.z_top:.3f}'
        f'（腰封 R4b 範圍 [{shape.z_under - 0.09:.3f}, {shape.z_under:.3f}]，裙頭在其內）')
    sk = step('內裙', lambda: skirt.build_inner_skirt(body, shape))
    bodice = step('中衣', lambda: skirt.build_under_bodice(body, shape))
    shorts = step('打底褲', lambda: skirt.build_undershorts(body, shape))
    bodice_o = bodice[0] if bodice else None
    shorts_o = shorts[0] if shorts else None
    res = None
    if sk is not None and bodice_o is not None:
        t0 = time.time()
        res = step('外紗', lambda: gauze.build_gauze(body, arm, shape, [(bodice_o, 0.006), (sk, 0.007)]))
        t_gauze = time.time() - t0
    say()
    # ── 驗收表 ──
    if sk is not None:
        step('量度內裙', lambda: measure_skirt(sk))
    covers = [o for o in (sk, shorts_o) if o is not None]
    if covers:
        step('量度露腿', lambda: measure_legs(body, covers))
    if res is not None and sk is not None and bodice_o is not None:
        step('量度外紗', lambda: measure_gauze(res, body, sk, bodice_o))
    say('【三角形】')
    t_in = 0
    for nm, o in (('內裙＋襯裙', sk), ('中衣', bodice_o), ('打底褲', shorts_o)):
        if o is not None:
            n = skirt.tri_count(o)
            t_in += n
            say(f'    {nm}：{n}')
    check('內裙＋中衣＋打底褲', f'{t_in}', t_in <= 10000, '≤ 10,000')
    if res is not None:
        n = skirt.tri_count(res.obj)
        per = [int(sum(len(p.vertices) - 2 for p, l in zip(res.obj.data.polygons, res.face_layer) if l == k)) for k in range(4)]
        check('外紗', f'{n}（上身＋闊袖 {per[0]}、最長層 {per[1]}、中層 {per[2]}、最外短層 {per[3]}）', n <= 12000, '≤ 12,000')
        sim_s = float(res.meta.get('sim_seconds', 0))
        if res.cached:
            check('外紗模擬耗時', f'{sim_s:.0f} s（此次讀快取；數字為快取內記錄的冷跑耗時，本次載入 {t_gauze:.1f}s）', sim_s <= 300, '冷跑 ≤ 300 s，有快取')
        else:
            check('外紗模擬耗時', f'{sim_s:.0f} s（本次冷跑）', sim_s <= 300, '冷跑 ≤ 300 s，有快取')
    say(f'總耗時 {time.time() - t_all:.0f}s')
    Path(str(out) + '.txt').write_text('\n'.join(LINES), encoding='utf-8')
    # ── 材質與渲染 ──
    skin = make_mat('skin', (0.80, 0.58, 0.48), rough=0.55)
    white = make_mat('white', (0.90, 0.90, 0.90), rough=0.7)
    assign(body, skin)
    if sk is not None:
        assign(sk, make_mat('skirt', (0.91, 0.91, 0.92), rough=0.60, hem_tint=True),
               make_mat('petti', (0.62, 0.86, 0.84), rough=0.65))
    for o in (bodice_o, shorts_o):
        if o is not None:
            assign(o, white)
    if res is not None:
        assign(res.obj, make_gauze_mat('gauze', base_col=(0.94, 0.90, 0.84), alpha=0.30))
    step('渲染', lambda: render_sheet(out))
    say(f'已輸出 {out}')


if __name__ == '__main__':
    main()
