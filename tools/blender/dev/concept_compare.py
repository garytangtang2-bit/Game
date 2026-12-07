"""
設定圖相似度量度：主角剪影 vs docs/concept/turnaround.png 三視圖（正／側／背）。

做法：
  1. 設定圖：背景係平色灰，按同背景色差分割出人物剪影；三個視圖按欄位分段。
     比例尺：設定圖人物由髻頂到腳底當作 HERO_TOP 公尺（同模型髻頂一致），換算成每像素公尺。
  2. 模型：匯入 hero.glb（綁定姿勢），Workbench 平塗白色、透明背景，正交鏡頭影三個方向。
  3. 兩邊都換算到同一個公尺網格，腳底對齊、左右按裙／腿段中心對齊，計：
     - 全身 IoU、三段 IoU（頭 z ≥ 1.40、上身 1.00–1.40、下身 < 1.00）
     - 每 10 cm 高度嘅半闊（設定圖 vs 模型）
  4. 輸出疊合圖（紅＝只有設定圖、青＝只有模型、白＝重疊）同 JSON。

用法：python tools/blender/dev/concept_compare.py [hero.glb] [輸出前綴]
  預設 glb：assets-src/blender/hero/hero.glb；輸出：assets-src/dev/shots/compare_*
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))

import bpy  # noqa: E402
from mathutils import Matrix  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402
from scipy import ndimage  # noqa: E402

import kit  # noqa: E402

CONCEPT = ROOT / 'docs' / 'concept' / 'turnaround.png'
HERO_TOP = 1.705           # 模型髻頂高度（公尺）；設定圖人物頂點對應呢個高度
GRID = 0.004               # 比較網格：每格 4 mm
VIEWS = ('front', 'side', 'back')
# 設定圖三視圖嘅欄位範圍（像素），由背景分割自動搵，搵唔到就用呢組
CONCEPT_COLS = {'front': (21, 551), 'side': (580, 843), 'back': (900, 1433)}
BANDS = {'head': (1.40, 9.0), 'upper': (1.00, 1.40), 'lower': (-1.0, 1.00)}


# ───────────────────────── 設定圖剪影 ─────────────────────────

def concept_masks() -> tuple[dict[str, np.ndarray], float, int]:
    """回傳 {視圖: 布林剪影（設定圖像素）}、每像素公尺、腳底像素列"""
    im = np.asarray(Image.open(CONCEPT).convert('RGB')).astype(np.int32)
    # 背景色：上下邊緣嘅中位數（背景有輕微漸變，取邊緣最穩陣）
    bg = np.median(np.concatenate([im[:20].reshape(-1, 3), im[-20:].reshape(-1, 3)]), 0)
    diff = np.abs(im - bg).max(2)
    fg = diff > 20
    # 地影：腳底附近一條灰色橢圓（低彩度、比背景暗）。鞋底係深啡、鞋面白，都唔會中呢個條件
    chroma = im.max(2) - im.min(2)
    shadow = (chroma < 9) & (im.mean(2) < bg.mean() - 2)
    rows_fg = np.where((fg & ~shadow).sum(1) > 2)[0]
    low = int(rows_fg.max())
    fg[low - 60:] &= ~shadow[low - 60:]
    # 填補紗、白衣同背景色接近造成嘅細洞；去走雜點
    fg = ndimage.binary_closing(fg, iterations=3)
    fg = ndimage.binary_fill_holes(fg)
    fg = ndimage.binary_opening(fg, iterations=1)
    rows = np.where(fg.sum(1) > 2)[0]
    top, sole = int(rows.min()), int(rows.max())
    mpp = HERO_TOP / (sole - top)
    masks = {}
    for v, (x0, x1) in CONCEPT_COLS.items():
        m = np.zeros_like(fg)
        m[:, x0:x1] = fg[:, x0:x1]
        # 只保留最大連通塊（人物本身），避免鄰近視圖嘅邊緣混入
        lab, n = ndimage.label(m)
        if n > 1:
            sizes = ndimage.sum(m, lab, range(1, n + 1))
            m = lab == (int(np.argmax(sizes)) + 1)
        masks[v] = m
    return masks, mpp, sole


def to_grid(mask: np.ndarray, mpp: float, sole_row: int, flip: bool = False) -> np.ndarray:
    """像素剪影 → 公尺網格（列 0 = 腳底 z=0，向上遞增；欄以人物中心為 0）"""
    h_cells = int(math.ceil(1.85 / GRID))
    w_cells = int(math.ceil(2.0 / GRID))
    out = np.zeros((h_cells, w_cells), bool)
    ys, xs = np.nonzero(mask)
    if flip:
        xs = mask.shape[1] - 1 - xs
    z = (sole_row - ys) * mpp
    # 中心：下身段（z 0.1–0.9）每列左右邊界中點嘅中位數；手臂唔會影響
    low = (z > 0.1) & (z < 0.9)
    cx = _row_center(xs[low], ys[low]) if low.any() else float(np.median(xs))
    x = (xs - cx) * mpp
    zi = np.clip((z / GRID).astype(int), 0, h_cells - 1)
    xi = np.clip((x / GRID).astype(int) + w_cells // 2, 0, w_cells - 1)
    out[zi, xi] = True
    # 像素比網格疏或密都填實
    return ndimage.binary_closing(out, iterations=1)


def _row_center(xs: np.ndarray, ys: np.ndarray) -> float:
    cs = []
    for y in np.unique(ys):
        r = xs[ys == y]
        cs.append(0.5 * (r.min() + r.max()))
    return float(np.median(cs))


# ───────────────────────── 模型剪影 ─────────────────────────

class ModelShooter:
    """匯入 hero.glb，Workbench 平塗白色剪影；可以轉上臂去對齊設定圖嘅手臂角度"""

    def __init__(self, glb: Path) -> None:
        kit.reset_scene()
        bpy.ops.import_scene.gltf(filepath=str(glb))
        self.arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
        self.arm.animation_data_clear()
        self.arm.data.pose_position = 'POSE'
        for pb in self.arm.pose.bones:          # 清走匯入時帶入嘅動畫姿勢，回到綁定姿勢
            pb.matrix_basis = Matrix.Identity(4)
        bpy.context.view_layer.update()
        scn = bpy.context.scene
        scn.render.engine = 'BLENDER_WORKBENCH'
        scn.display.shading.light = 'FLAT'
        scn.display.shading.color_type = 'SINGLE'
        scn.display.shading.single_color = (1, 1, 1)
        scn.render.film_transparent = True
        self.ortho = 2.0                        # 鏡頭可見範圍（公尺）
        res = 1000
        scn.render.resolution_x = scn.render.resolution_y = res
        scn.render.resolution_percentage = 100
        cam = kit.link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
        cam.data.type = 'ORTHO'
        cam.data.ortho_scale = self.ortho
        scn.camera = cam
        self.cam = cam
        self.mpp = self.ortho / res

    def shoot(self, view: str) -> np.ndarray:
        # 模型座標：z 向上、臉向 −y、角色左 = +x
        # 側面鏡頭喺 +x（角色左邊）：模型面向畫面左，同設定圖側面方向一致
        dx, dy = {'front': (0.0, -5.0), 'side': (5.0, 0.0), 'back': (0.0, 5.0)}[view]
        self.cam.location = (dx, dy, 0.9)
        self.cam.rotation_euler = (math.pi / 2, 0.0, math.atan2(-dy, -dx) - math.pi / 2)
        tmp = ROOT / 'assets-src' / 'dev' / '_cmp.png'
        bpy.context.scene.render.filepath = str(tmp)
        bpy.ops.render.render(write_still=True)
        a = np.asarray(Image.open(tmp).convert('RGBA'))[..., 3] > 127
        tmp.unlink(missing_ok=True)
        return a

    def shoulder(self, side: str) -> np.ndarray:
        pb = self.arm.pose.bones[f'upperarm_{side}']
        h = self.arm.matrix_world @ pb.head
        return np.array([h.x, h.z])

    def swing_arm(self, side: str, theta: float) -> None:
        """上臂繞世界 +y 軸（前後方向）喺肩關節轉 theta：即係手臂向外／向內擺"""
        pb = self.arm.pose.bones[f'upperarm_{side}']
        mw = self.arm.matrix_world
        hw = mw @ pb.head
        rot = Matrix.Translation(hw) @ Matrix.Rotation(theta, 4, 'Y') @ Matrix.Translation(-hw)
        pb.matrix = mw.inverted() @ (rot @ (mw @ pb.matrix))
        bpy.context.view_layer.update()


def hand_tips(g: np.ndarray) -> dict[str, np.ndarray]:
    """正面網格最左／最右嘅點當手指尖：畫面右 = 角色左（l）。回傳 (x, z) 公尺"""
    zs, xs = np.nonzero(g)
    c = g.shape[1] // 2
    out = {}
    for side, ext in (('l', xs.max()), ('r', xs.min())):
        sel = np.abs(xs - ext) <= 3            # 1.2 cm 內嘅點取平均，避免單一雜點
        out[side] = np.array([(xs[sel].mean() - c) * GRID, zs[sel].mean() * GRID])
    return out


def arm_angle(shoulder: np.ndarray, tip: np.ndarray) -> float:
    """肩到手尖喺 x–z 平面嘅角度（由垂直向下量，向外為正，弧度）"""
    v = tip - shoulder
    return math.atan2(abs(v[0]), -v[1])


def model_grid(mask: np.ndarray, mpp: float) -> np.ndarray:
    """模型剪影像素 → 公尺網格；鏡頭中心 z=0.9，所以腳底列 = 中心列 + 0.9/mpp"""
    res = mask.shape[0]
    sole_row = int(round(res / 2 + 0.9 / mpp))
    return to_grid(mask, mpp, sole_row)


# ───────────────────────── 比較 ─────────────────────────

def iou(a: np.ndarray, b: np.ndarray) -> float:
    u = (a | b).sum()
    return float((a & b).sum() / u) if u else float('nan')


def half_widths(g: np.ndarray, z: float) -> float:
    """某高度上剪影最外兩邊距中心嘅平均半闊（公尺）；冇就回傳 0"""
    r = g[int(z / GRID)]
    xs = np.nonzero(r)[0]
    if len(xs) == 0:
        return 0.0
    c = g.shape[1] // 2
    return float(((c - xs.min()) + (xs.max() - c)) * 0.5 * GRID)


def main() -> None:
    glb = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'assets-src' / 'blender' / 'hero' / 'hero.glb'
    prefix = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / 'assets-src' / 'dev' / 'shots' / 'compare'
    prefix.parent.mkdir(parents=True, exist_ok=True)
    cmasks, cmpp, sole = concept_masks()
    cgrids = {v: to_grid(cmasks[v], cmpp, sole) for v in VIEWS}
    shot = ModelShooter(glb)
    report: dict[str, object] = {'glb': str(glb), 'concept_mm_per_px': round(cmpp * 1000, 3)}
    # 手臂對齊：設定圖同綁定姿勢嘅手臂張開角度唔同，會令剪影比較偏向量度姿勢而唔係外形。
    # 量設定圖正面兩隻手尖，轉模型上臂令「肩→手尖」角度一致（只係量度用，唔改模型）
    ctip = hand_tips(cgrids['front'])
    arms = {}
    for _ in range(2):                          # 兩輪：第一輪轉完，手肘／袖令手尖位置有少少偏差
        mtip = hand_tips(model_grid(shot.shoot('front'), shot.mpp))
        for side in ('l', 'r'):
            sh = shot.shoulder(side)
            a_c, a_m = arm_angle(sh, ctip[side]), arm_angle(sh, mtip[side])
            arms.setdefault(side, {'concept_deg': round(math.degrees(a_c), 1),
                                   'model_bind_deg': round(math.degrees(a_m), 1)})
            # 繞 +y 轉正角：手尖由 +z 轉去 +x。角色左（+x）手垂喺下面，正角係向內收；
            # 所以左手要轉 (a_m − a_c)，右手要轉 (a_c − a_m)
            shot.swing_arm(side, (a_m - a_c) if side == 'l' else (a_c - a_m))
    mtip = hand_tips(model_grid(shot.shoot('front'), shot.mpp))
    for side in ('l', 'r'):
        arms[side]['model_matched_deg'] = round(math.degrees(arm_angle(shot.shoulder(side), mtip[side])), 1)
    report['arm_match'] = arms
    tiles = []
    for v in VIEWS:
        cg = cgrids[v]
        mg = model_grid(shot.shoot(v), shot.mpp)
        z_idx = np.arange(cg.shape[0]) * GRID
        r: dict[str, object] = {'iou': round(iou(cg, mg), 3)}
        for b, (z0, z1) in BANDS.items():
            sel = (z_idx >= z0) & (z_idx < z1)
            r[f'iou_{b}'] = round(iou(cg[sel], mg[sel]), 3)
        r['half_width'] = {f'{z:.1f}': [round(half_widths(cg, z), 3), round(half_widths(mg, z), 3)]
                           for z in np.arange(0.1, 1.71, 0.1)}
        report[v] = r
        # 疊合圖：紅＝只有設定圖、青＝只有模型、白＝重疊（上下翻轉做返正常方向）
        rgb = np.zeros(cg.shape + (3,), np.uint8)
        rgb[cg & ~mg] = (230, 60, 60)
        rgb[mg & ~cg] = (60, 200, 230)
        rgb[cg & mg] = (235, 235, 235)
        tiles.append(rgb[::-1, cg.shape[1] // 4: 3 * cg.shape[1] // 4])
    total = np.mean([report[v]['iou'] for v in VIEWS])
    report['iou_mean'] = round(float(total), 3)
    img = np.concatenate([np.pad(t, ((0, 0), (0, 8), (0, 0))) for t in tiles], 1)
    Image.fromarray(img).save(f'{prefix}_overlay.png')
    Path(f'{prefix}.json').write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'平均 IoU {report["iou_mean"]}  手臂角度 {arms}')
    for v in VIEWS:
        r = report[v]
        print(f'  {v:5s} IoU {r["iou"]}  頭 {r["iou_head"]}  上身 {r["iou_upper"]}  下身 {r["iou_lower"]}')
    print('  半闊（設定圖／模型，公尺）正面：')
    for z, (c, m) in report['front']['half_width'].items():
        print(f'    z {z}: {c:.3f} / {m:.3f}')
    print(f'輸出 {prefix}_overlay.png、{prefix}.json')


if __name__ == '__main__':
    main()
