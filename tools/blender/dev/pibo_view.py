"""
披帛獨立預覽與驗收量度腳本（R4c-1，不接入 hero.py）。

用法（專案根目錄）：
    C:/Users/garyt/venvs/blender/Scripts/python.exe tools/blender/dev/pibo_view.py assets-src/dev/shots/pibo_view.png

流程：
  1. 依 outfit_view.py 砌身體、內裙、中衣、打底褲、外紗（模擬快取）與頭髮（hair.build_hair）。
  2. 將外紗／中衣綁定到骨架並將雙臂轉到與設定圖一致嘅 37°（參考 concept_compare.py 的 swing_arm）。
  3. 呼叫 pibo.build_pibo(...) 建立披帛與程序化貼圖。
  4. 輸出 <out.png>.txt 驗收表（每項列明實際值、目標與「達標／未達標」）。
  5. Cycles 渲染正面、側面、背面、3/4 視圖，並在正／側／背旁貼上同比例、同腳底對齊嘅設定圖裁切。
"""
from __future__ import annotations

import math
import sys
import time
from pathlib import Path

DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402
from scipy import ndimage  # noqa: E402

import gauze  # noqa: E402
import hair as hairmod  # noqa: E402
import hero  # noqa: E402
import kit  # noqa: E402
import pibo  # noqa: E402
import skirt  # noqa: E402

CONCEPT = ROOT / 'docs' / 'concept' / 'turnaround.png'
HERO_TOP = 1.705
CONCEPT_COLS = {'front': (21, 551), 'side': (580, 843), 'back': (900, 1433)}
TARGET_ARM_DEG = 37.0

LINES: list[str] = []
FAIL_COUNT = 0


def say(s: str = '') -> None:
    print(s, flush=True)
    LINES.append(s)


def check(label: str, value: str, ok: bool, target: str) -> None:
    global FAIL_COUNT
    if not ok:
        FAIL_COUNT += 1
    status = '達標' if ok else '未達標'
    say(f'  [{"達標" if ok else "未達標"}] {label}：{value} | 目標：{target} | {status}')


def rng_ok(v: float, lo: float, hi: float) -> bool:
    return lo <= v <= hi


# ───────────────────────── 姿態對齊（手臂轉至 37°） ─────────────────────────

def _bind_simple_weights(obj: bpy.types.Object, body: bpy.types.Object, arm: bpy.types.Object,
                         gauze_res: gauze.GauzeResult | None = None) -> None:
    """
    在預覽腳本內為衣物建立簡單骨架權重（不匯入 rigging.py），
    令 swing_arm 轉動 upperarm_l/r 時中衣與外紗廣袖隨手臂同步移動。
    """
    body_pts = np.array([v.co for v in body.data.vertices], dtype=np.float64)
    vg_names = {g.index: g.name for g in body.vertex_groups}
    body_w = []
    for v in body.data.vertices:
        pairs = [(vg_names[g.group], float(g.weight)) for g in v.groups if g.weight > 1e-4]
        body_w.append(pairs or [('spine_02', 1.0)])

    # 預先取骨架上臂與前臂線段，供外紗廣袖使用
    arm_segs = {}
    for side in ('l', 'r'):
        ua = arm.data.bones[f'upperarm_{side}']
        la = arm.data.bones[f'lowerarm_{side}']
        arm_segs[side] = (
            np.array(ua.head_local, dtype=np.float64),
            np.array(ua.tail_local, dtype=np.float64),
            np.array(la.tail_local, dtype=np.float64),
        )

    vgs: dict[str, bpy.types.VertexGroup] = {}

    def add_w(vi: int, bname: str, w: float) -> None:
        if w <= 1e-4:
            return
        if bname not in vgs:
            vgs[bname] = obj.vertex_groups.new(name=bname)
        vgs[bname].add([vi], w, 'ADD')

    vlayer = gauze_res.vert_layer if gauze_res is not None else None
    for vi, v in enumerate(obj.data.vertices):
        p = np.array(v.co, dtype=np.float64)
        if vlayer is not None and int(vlayer[vi]) > 0:
            add_w(vi, 'pelvis', 1.0)
            continue
        if vlayer is not None and abs(p[0]) > 0.17:
            side = 'l' if p[0] > 0 else 'r'
            sh, el, wr = arm_segs[side]
            # 腋下過渡（|x| 0.17..0.24）平滑由軀幹混到上臂，避免轉動手臂撕裂腋下
            blend = float(kit.smoothstep(0.17, 0.25, abs(p[0])))
            # 依投影在肩→腕的比例分配 upperarm / lowerarm
            d_sh = np.linalg.norm(p - sh)
            u_len = np.linalg.norm(el - sh)
            w_ua = blend * (1.0 - float(kit.smoothstep(u_len * 0.85, u_len * 1.15, d_sh)))
            w_la = blend - w_ua
            add_w(vi, f'upperarm_{side}', w_ua)
            add_w(vi, f'lowerarm_{side}', w_la)
            add_w(vi, 'spine_03', 1.0 - blend)
            continue
        d2 = np.sum((body_pts - p) ** 2, axis=1)
        idx = int(np.argmin(d2))
        for bn, w in body_w[idx]:
            add_w(vi, bn, w)

    obj.parent = arm
    mod = obj.modifiers.new('rig', 'ARMATURE')
    mod.object = arm


def _arm_angle_deg(arm: bpy.types.Object, side: str) -> float:
    """量度肩→腕（upperarm head → lowerarm tail）在 x-z 平面相對垂直向下的張角（度）。"""
    sh, _ = pibo._eval_bone_endpoints(arm, f'upperarm_{side}')
    _, wr = pibo._eval_bone_endpoints(arm, f'lowerarm_{side}')
    v = wr - sh
    return math.degrees(math.atan2(abs(float(v[0])), max(-float(v[2]), 1e-6)))


def swing_arm(arm: bpy.types.Object, side: str, theta: float) -> None:
    """參考 concept_compare.py：上臂繞世界 +Y 軸在肩關節旋轉 theta 弧度。"""
    pb = arm.pose.bones[f'upperarm_{side}']
    mw = arm.matrix_world
    hw = mw @ pb.head
    rot = Matrix.Translation(hw) @ Matrix.Rotation(theta, 4, 'Y') @ Matrix.Translation(-hw)
    pb.matrix = mw.inverted() @ (rot @ (mw @ pb.matrix))
    bpy.context.view_layer.update()


def pose_arms_to_concept(arm: bpy.types.Object, target_deg: float = TARGET_ARM_DEG) -> dict[str, tuple[float, float]]:
    """將左右上臂擺到與設定圖一致的張角（預設 37°），回傳 {side: (rest_deg, posed_deg)}。"""
    arm.data.pose_position = 'POSE'
    res = {}
    for side in ('l', 'r'):
        rest_deg = _arm_angle_deg(arm, side)
        diff = math.radians(rest_deg - target_deg)
        # 角色左(+x)繞 +Y 轉正角會向內收；角色右(-x)相反
        swing_arm(arm, side, diff if side == 'l' else -diff)
        posed_deg = _arm_angle_deg(arm, side)
        res[side] = (rest_deg, posed_deg)
    return res


def _push_hair_outside_gauze(hair_objs: dict[str, bpy.types.Object], gz: bpy.types.Object) -> None:
    """簡化後髮推出外紗（與 hero.py 保持一致，避免預覽中後髮穿進外紗）。"""
    tree = pibo._build_bvh([gz])
    if tree is None:
        return
    hobj = hair_objs['hair']
    sb, eb = int(hobj['part_back'][0]), int(hobj['part_back'][1])
    for i in range(sb, eb):
        co = hobj.data.vertices[i].co
        ramp = float(kit.smoothstep(1.48, 1.40, co.z))
        if ramp <= 0.0:
            continue
        ys = []
        for dx in (-0.012, 0.0, 0.012):
            hit = tree.ray_cast(Vector((co.x + dx, 0.65, co.z)), Vector((0.0, -1.0, 0.0)), 0.90)[0]
            if hit is not None:
                ys.append(float(hit.y))
        if ys:
            ty = max(ys) + 0.016
            if co.y < ty:
                co.y += (ty - co.y) * ramp
    hobj.data.update()


# ───────────────────────── 驗收量度 ─────────────────────────

def _eval_verts_world(obj: bpy.types.Object) -> np.ndarray:
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    mw = obj.matrix_world
    pts = np.array([tuple(mw @ v.co) for v in me.vertices], dtype=np.float64)
    ev.to_mesh_clear()
    return pts


def _min_dist(pts: np.ndarray, tree: BVHTree | None) -> float:
    if tree is None or len(pts) == 0:
        return float('nan')
    return min(float(tree.find_nearest(Vector(p))[3]) for p in pts)


def _check_textures(tex_paths: dict[str, Path], tex_key: str) -> None:
    alb_path = tex_paths['albedo']
    nrm_path = tex_paths['normal']
    alb = np.asarray(Image.open(alb_path).convert('RGBA'), dtype=np.float32)
    nrm = np.asarray(Image.open(nrm_path).convert('RGB'), dtype=np.float32)
    h, w, _ = alb.shape
    nh, nw, _ = nrm.shape
    rgb = alb[..., :3]
    alpha = alb[..., 3] / 255.0
    mean_rgb = rgb.mean(axis=(0, 1))
    # 目標主色 (158, 182, 172)，允許合理範圍（受細卷邊微暗影響）
    rgb_err = float(np.linalg.norm(mean_rgb - np.array([158.0, 182.0, 172.0])))
    check('顏色 albedo 平均 (R,G,B)',
          f'({mean_rgb[0]:.1f}, {mean_rgb[1]:.1f}, {mean_rgb[2]:.1f})',
          rgb_err <= 16.0, '(158, 182, 172) ±16')
    a_min, a_max = float(alpha.min()), float(alpha.max())
    a_p05, a_p95 = float(np.percentile(alpha, 5)), float(np.percentile(alpha, 95))
    check('alpha 範圍（5%–95% / 全域）',
          f'{a_p05:.3f}–{a_p95:.3f}（全域 {a_min:.3f}–{a_max:.3f}）',
          0.44 <= a_min and a_max <= 0.62 and 0.45 <= a_p05 and a_p95 <= 0.60,
          '0.45–0.60')
    # 金色像素檢測：偏黃暖色 (R > B + 20 且 R > 150 且 G > 110)
    gold_mask = (rgb[..., 0] > rgb[..., 2] + 20.0) & (rgb[..., 0] > 150.0) & (rgb[..., 1] > 110.0)
    gold_cnt = int(gold_mask.sum())
    check('金色像素數量（無金邊／刺繡）', f'{gold_cnt} px', gold_cnt == 0, '0 px')
    res_ok = (min(w, h) >= 512 and max(w, h) >= 1024 and (nw, nh) == (w, h) and len(tex_key) >= 8)
    check('貼圖解像度同快取鍵', f'albedo {w}×{h}、normal {nw}×{nh}、key={tex_key}', res_ok, '約 512×1024 且具快取鍵')


def measure_pibo(obj: bpy.types.Object, meta: dict, under: list[bpy.types.Object],
                 gz: bpy.types.Object, hair_obj: bpy.types.Object) -> None:
    P = _eval_verts_world(obj)
    n_cols = int(meta['n_cols'])
    n_rows = int(meta['n_rows'])
    grid = P.reshape(n_rows, n_cols, 3)
    segs = meta['segments']

    t_under = pibo._build_bvh(under)
    t_gz = pibo._build_bvh([gz])
    t_hair = pibo._build_bvh([hair_obj])

    say('【背後 U 字】')
    r0, r1 = segs['back_u']['vert_rows']
    u_grid = grid[r0:r1]
    u_pts = u_grid.reshape(-1, 3)
    # 背中線附近（|x| <= 0.035）布帶下緣與上緣
    mid_mask = np.abs(u_pts[:, 0]) <= 0.035
    u_mid = u_pts[mid_mask] if mid_mask.any() else u_pts
    u_z_lo = float(u_mid[:, 2].min())
    u_z_hi = float(u_mid[:, 2].max())
    u_span = float(u_pts[:, 0].max() - u_pts[:, 0].min())
    u_d_hair = _min_dist(u_pts, t_hair)
    u_d_gz = _min_dist(u_pts, t_gz)
    u_y_lo, u_y_hi = float(u_pts[:, 1].min()), float(u_pts[:, 1].max())
    check('U 底下緣 z', f'{u_z_lo:.3f} m', rng_ok(u_z_lo, 0.92, 0.98), '0.92–0.98 m（約 0.95）')
    check('U 底上緣 z', f'{u_z_hi:.3f} m（中段開高 {(u_z_hi - u_z_lo) * 100:.1f} cm）',
          rng_ok(u_z_hi, 1.00, 1.07), '1.00–1.07 m（約 1.03）')
    check('U 字橫跨闊度', f'{u_span * 100:.1f} cm', rng_ok(u_span, 0.44, 0.52), '46–50 cm（容差 44–52）')
    check('U 字離頭髮最小距離', f'{u_d_hair * 1000:.1f} mm', u_d_hair >= 0.015, '≥ 15 mm')
    check('U 字離外紗最小距離', f'{u_d_gz * 1000:.1f} mm（y 範圍 {u_y_lo:+.3f}..{u_y_hi:+.3f}）',
          u_d_gz >= 0.008, '≥ 8 mm')

    say('【左右繞臂段】')
    for label, key in (('右繞臂段', 'right_wrap'), ('左繞臂段', 'left_wrap')):
        s = segs[key]
        a0, a1 = s['vert_rows']
        pts = grid[a0:a1].reshape(-1, 3)
        c_pts = np.asarray(s['centerline'], dtype=np.float64)
        ws = np.asarray(s['widths'], dtype=np.float64)
        z_lo, z_hi = float(c_pts[:, 2].min()), float(c_pts[:, 2].max())
        ax_lo, ax_hi = float(np.abs(c_pts[:, 0]).min()), float(np.abs(c_pts[:, 0]).max())
        ax_med = float(np.median(np.abs(c_pts[:, 0])))
        w_med = float(np.median(ws))
        d_gz = _min_dist(pts, t_gz)
        check(f'{label} z 範圍', f'{z_lo:.3f}–{z_hi:.3f} m', z_lo >= 1.11 and z_hi <= 1.28 and z_hi >= 1.20, '約 1.15–1.24 m')
        check(f'{label} |Δx|', f'{ax_lo:.3f}–{ax_hi:.3f} m（中位 {ax_med:.3f}）', rng_ok(ax_med, 0.19, 0.25), '0.20–0.24 m')
        check(f'{label} 帶寬', f'{w_med * 100:.1f} cm（離外紗 {d_gz * 1000:.1f} mm）',
              rng_ok(w_med, 0.060, 0.090) and d_gz >= 0.008, '6–9 cm 且離外紗 ≥ 8 mm')

    say('【左右垂落段（z 0.6–1.0）】')
    for label, key in (('右垂落段', 'right_hang'), ('左垂落段', 'left_hang')):
        s = segs[key]
        c_pts = np.asarray(s['centerline'], dtype=np.float64)
        ws = np.asarray(s['widths'], dtype=np.float64)
        sel = (c_pts[:, 2] >= 0.60) & (c_pts[:, 2] <= 1.00)
        sub = c_pts[sel] if sel.any() else c_pts
        w_sub = ws[sel] if sel.any() else ws
        ax_med = float(np.median(np.abs(sub[:, 0])))
        y_lo, y_hi = float(sub[:, 1].min()), float(sub[:, 1].max())
        w_med = float(np.median(w_sub))
        check(f'{label} |Δx|', f'{ax_med:.3f} m（範圍 {np.abs(sub[:, 0]).min():.3f}–{np.abs(sub[:, 0]).max():.3f}）',
              rng_ok(ax_med, 0.16, 0.22), '0.16–0.22 m')
        check(f'{label} y 範圍', f'{y_lo:+.3f} 至 {y_hi:+.3f} m', y_lo >= 0.070 and y_hi <= 0.195, '+0.075 至 +0.19 m')
        check(f'{label} 帶寬', f'{w_med * 100:.1f} cm', rng_ok(w_med, 0.080, 0.120), '8–12 cm')

    say('【左右尾端】')
    for label, key, x_lo, x_hi in (
        ('右尾端', 'right_hang', 0.28, 0.33),
        ('左尾端', 'left_hang', 0.24, 0.30),
    ):
        s = segs[key]
        h0, h1 = s['vert_rows']
        h_grid = grid[h0:h1]
        # right_hang 第 0 列為尾端；left_hang 最後一列為尾端
        tip_slice = h_grid[:5] if key == 'right_hang' else h_grid[-5:]
        tip_pts = tip_slice.reshape(-1, 3)
        c_pts = np.asarray(s['centerline'], dtype=np.float64)
        ws = np.asarray(s['widths'], dtype=np.float64)
        tip_c = c_pts[0] if key == 'right_hang' else c_pts[-1]
        tip_w = float(ws[2] if key == 'right_hang' else ws[-3])
        z_min = float(tip_pts[:, 2].min())
        ax_tip = abs(float(tip_c[0]))
        check(f'{label} 最低 z', f'{z_min:.3f} m', rng_ok(z_min, 0.19, 0.23), '0.19–0.23 m')
        check(f'{label} 尾尖 |Δx|', f'{ax_tip:.3f} m', rng_ok(ax_tip, x_lo, x_hi), f'{x_lo:.2f}–{x_hi:.2f} m')
        check(f'{label} 尾寬', f'{tip_w * 100:.1f} cm', rng_ok(tip_w, 0.040, 0.060), '4–6 cm')

    say('【避讓、貼圖與面數】')
    d_all = _min_dist(P, t_under)
    check('全條同 under 最小距離', f'{d_all * 1000:.1f} mm', d_all >= 0.008, '≥ 8 mm')
    _check_textures(meta['tex_paths'], meta['tex_key'])
    tris = skirt.tri_count(obj)
    check('三角形數', f'{tris}', tris <= pibo.MAX_TRIS, f'≤ {pibo.MAX_TRIS}')


# ───────────────────────── 設定圖裁切與同比例對齊 ─────────────────────────

def _concept_crops(tile_w: int, tile_h: int, zc: float, ortho_scale: float) -> dict[str, Image.Image]:
    """
    把 docs/concept/turnaround.png 的正／側／背三視圖裁切成與渲染格完全相同的比例尺與腳底高度。
    渲染格：高 ortho_scale（公尺）、中心高度 zc，故腳底 z=0 對應像素列 sole_out = tile_h/2 + zc/mpp_out。
    """
    im_pil = Image.open(CONCEPT).convert('RGB')
    im = np.asarray(im_pil, dtype=np.int32)
    bg = np.median(np.concatenate([im[:20].reshape(-1, 3), im[-20:].reshape(-1, 3)]), axis=0)
    fg = np.abs(im - bg).max(axis=2) > 20
    chroma = im.max(axis=2) - im.min(axis=2)
    shadow = (chroma < 9) & (im.mean(axis=2) < bg.mean() - 2)
    rows_fg = np.where((fg & ~shadow).sum(axis=1) > 2)[0]
    low = int(rows_fg.max())
    fg[low - 60:] &= ~shadow[low - 60:]
    fg = ndimage.binary_closing(fg, iterations=3)
    fg = ndimage.binary_fill_holes(fg)
    rows = np.where(fg.sum(axis=1) > 2)[0]
    top, sole = int(rows.min()), int(rows.max())
    mpp_c = HERO_TOP / max(sole - top, 1)

    mpp_out = ortho_scale / tile_h
    sole_out = tile_h / 2.0 + zc / mpp_out
    scale = mpp_c / mpp_out
    bg_rgb = tuple(int(round(c)) for c in bg)

    out: dict[str, Image.Image] = {}
    for view, (x0, x1) in CONCEPT_COLS.items():
        sub = fg[:, x0:x1]
        ys, xs = np.nonzero(sub)
        z = (sole - ys) * mpp_c
        lo = (z > 0.1) & (z < 0.9)
        if lo.any():
            cx_local = float(np.median(xs[lo]))
        else:
            cx_local = 0.5 * (x1 - x0)
        cx_c = x0 + cx_local
        crop = im_pil.crop((x0, 0, x1, im_pil.height))
        nw = max(1, int(round(crop.width * scale)))
        nh = max(1, int(round(crop.height * scale)))
        resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)
        canvas = Image.new('RGB', (tile_w, tile_h), bg_rgb)
        px = int(round(tile_w / 2.0 - cx_local * scale))
        py = int(round(sole_out - sole * scale))
        canvas.paste(resized, (px, py))
        _ = cx_c
        out[view] = canvas
    return out


# ───────────────────────── 預覽材質與渲染 ─────────────────────────

def _simple_mat(name: str, color: tuple, alpha: float = 1.0, rough: float = 0.6, spec: float = 0.25) -> bpy.types.Material:
    m = bpy.data.materials.new(name)
    N = kit.Nodes(m)
    out = N.node('ShaderNodeOutputMaterial')
    bsdf = N.node('ShaderNodeBsdfPrincipled', {
        'Base Color': (*color, 1.0), 'Roughness': rough, 'Alpha': alpha, 'Specular IOR Level': spec,
    })
    N.link(bsdf.outputs['BSDF'], out.inputs['Surface'])
    m.use_backface_culling = False
    return m


def _assign_mat(obj: bpy.types.Object | None, *mats: bpy.types.Material) -> None:
    if obj is None:
        return
    obj.data.materials.clear()
    for m in mats:
        obj.data.materials.append(m)


def _setup_preview_materials(body: bpy.types.Object, sk: bpy.types.Object, bodice: bpy.types.Object,
                             shorts: bpy.types.Object, gz: bpy.types.Object,
                             hair_objs: dict[str, bpy.types.Object]) -> None:
    _assign_mat(body, _simple_mat('skin_pv', (0.76, 0.56, 0.48), rough=0.58, spec=0.22))
    _assign_mat(sk, _simple_mat('skirt_pv', (0.82, 0.79, 0.74), rough=0.68, spec=0.15),
                _simple_mat('petti_pv', (0.48, 0.62, 0.60), rough=0.68, spec=0.15))
    white = _simple_mat('white_pv', (0.80, 0.77, 0.72), rough=0.70, spec=0.15)
    _assign_mat(bodice, white)
    _assign_mat(shorts, white)
    _assign_mat(gz, _simple_mat('gauze_pv', (0.86, 0.83, 0.77), alpha=0.26, rough=0.58, spec=0.12))
    dark_hair = _simple_mat('hair_pv', (0.018, 0.015, 0.017), rough=0.52, spec=0.16)
    _assign_mat(hair_objs['scalp'], dark_hair)
    _assign_mat(hair_objs['hair'], dark_hair)
    _assign_mat(hair_objs['hairpin'], _simple_mat('pin_pv', (0.86, 0.87, 0.84), rough=0.28, spec=0.35))
    _assign_mat(hair_objs['ribbon'], _simple_mat('rib_pv', hairmod.RIBBON_LINEAR, rough=0.48, spec=0.20))


def _label_tile(im: Image.Image, text: str) -> Image.Image:
    out = im.copy()
    draw = ImageDraw.Draw(out)
    draw.rectangle((6, 6, 175, 28), fill=(30, 34, 38))
    draw.text((12, 11), text, fill=(238, 242, 240))
    return out


def render_sheet(out: Path) -> None:
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = 40
    scn.cycles.use_denoising = False
    scn.cycles.max_bounces = 6
    scn.cycles.transparent_max_bounces = 28
    scn.view_settings.view_transform = 'AgX'
    scn.world = bpy.data.worlds.new('pibo_world')
    bg = scn.world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.48, 0.49, 0.52, 1.0)
    bg.inputs['Strength'].default_value = 0.62
    for loc, rot, e in (
        ((2.2, -3.2, 3.0), (0.9, 0.0, 0.55), 310),
        ((-2.8, 1.4, 2.2), (1.15, 0.0, -1.9), 150),
        ((0.0, 3.4, 2.2), (1.15, 0.0, 3.14), 190),
    ):
        L = kit.link(bpy.data.objects.new('L', bpy.data.lights.new('L', 'AREA')))
        L.data.energy = e
        L.data.size = 2.2
        L.location = loc
        L.rotation_euler = rot

    tile_w, tile_h = 440, 820
    zc, ortho_scale = 0.86, 1.88
    scn.render.resolution_x, scn.render.resolution_y = tile_w, tile_h
    scn.render.resolution_percentage = 100
    cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = ortho_scale
    scn.camera = cam

    crops = _concept_crops(tile_w, tile_h, zc, ortho_scale)
    # 視角：正面 0°、側面 +90°（由 +x 望 -x，臉向左同設定圖）、背面 180°、3/4 前側 35°、3/4 後側 145°
    views = [
        ('front', 0, 'Render Front', 'Concept Front'),
        ('side', 90, 'Render Side', 'Concept Side'),
        ('back', 180, 'Render Back', 'Concept Back'),
        ('q34_f', 35, 'Render 3/4 Front', None),
        ('q34_b', 145, 'Render 3/4 Back', None),
    ]
    tiles: list[Image.Image] = []
    for i, (key, ang, r_lbl, c_lbl) in enumerate(views):
        a = math.radians(ang)
        cam.location = (3.2 * math.sin(a), -3.2 * math.cos(a), zc)
        cam.rotation_euler = (Vector((0.0, 0.0, zc)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        p = out.parent / f'_pb{i}.png'
        scn.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        rim = _label_tile(Image.open(p).convert('RGB'), r_lbl)
        p.unlink(missing_ok=True)
        if c_lbl is not None and key in crops:
            tiles.append(_label_tile(crops[key], c_lbl))
        tiles.append(rim)

    sheet = Image.new('RGB', (tile_w * len(tiles), tile_h))
    for i, t in enumerate(tiles):
        sheet.paste(t, (tile_w * i, 0))
    sheet.save(out)


# ───────────────────────── 主流程 ─────────────────────────

def _print_scene_diagnostics(arm: bpy.types.Object, gz: bpy.types.Object, hair_obj: bpy.types.Object) -> None:
    say('【幾何環境診斷（37° 姿勢）】')
    for side in ('l', 'r'):
        sh, el = pibo._eval_bone_endpoints(arm, f'upperarm_{side}')
        _, wr = pibo._eval_bone_endpoints(arm, f'lowerarm_{side}')
        say(f'  upperarm_{side}: head=({sh[0]:+.3f},{sh[1]:+.3f},{sh[2]:.3f}) '
            f'elbow=({el[0]:+.3f},{el[1]:+.3f},{el[2]:.3f}) wrist=({wr[0]:+.3f},{wr[1]:+.3f},{wr[2]:.3f})')
    hg = _eval_verts_world(hair_obj)
    for z_chk in (1.20, 1.10, 1.00, 0.95, 0.90):
        m = np.abs(hg[:, 2] - z_chk) < 0.025
        if m.any():
            sub = hg[m]
            say(f'  hair z≈{z_chk:.2f}: x=[{sub[:, 0].min():+.3f},{sub[:, 0].max():+.3f}] y_max={sub[:, 1].max():+.3f}')
    gz_p = _eval_verts_world(gz)
    for z_chk in (1.23, 1.15, 1.00, 0.80, 0.60, 0.30):
        m = np.abs(gz_p[:, 2] - z_chk) < 0.02
        if m.any():
            sub = gz_p[m]
            say(f'  gauze z≈{z_chk:.2f}: |x|_max={np.abs(sub[:, 0]).max():.3f} y=[{sub[:, 1].min():+.3f},{sub[:, 1].max():+.3f}]')


def main() -> None:
    out = Path(sys.argv[-1]).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    kit.reset_scene()
    body, arm, info = hero.build_body()
    shape = skirt.SkirtShape.from_body(body)
    sk = skirt.build_inner_skirt(body, shape)
    bodice, _ = skirt.build_under_bodice(body, shape)
    shorts, _ = skirt.build_undershorts(body, shape)
    gauze_res = gauze.build_gauze(body, arm, shape, [(bodice, 0.006), (sk, 0.007)])
    gz = gauze_res.obj
    hair_objs = hairmod.build_hair(body, arm, info)
    _push_hair_outside_gauze(hair_objs, gz)

    _bind_simple_weights(bodice, body, arm)
    _bind_simple_weights(gz, body, arm, gauze_res)
    angles = pose_arms_to_concept(arm, TARGET_ARM_DEG)
    say(f'手臂角度：左 {angles["l"][0]:.1f}° → {angles["l"][1]:.1f}°，右 {angles["r"][0]:.1f}° → {angles["r"][1]:.1f}°')
    _print_scene_diagnostics(arm, gz, hair_objs['hair'])

    under = [body, bodice, sk, gz]
    pibo_obj, meta = pibo.build_pibo(body, arm, under, hair=hair_objs['hair'])
    say()
    measure_pibo(pibo_obj, meta, under, gz, hair_objs['hair'])
    say(f'\n驗收總結：未達標 {FAIL_COUNT} 項；總耗時 {time.time() - t0:.1f}s')
    Path(str(out) + '.txt').write_text('\n'.join(LINES), encoding='utf-8')

    _setup_preview_materials(body, sk, bodice, shorts, gz, hair_objs)
    render_sheet(out)
    print(f'已輸出 {out} 及 {out}.txt', flush=True)


if __name__ == '__main__':
    main()
