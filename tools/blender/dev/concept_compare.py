"""
設定圖相似度量度：主角剪影 vs docs/concept/turnaround.png 三視圖（正／側／背）。

做法：
  1. 設定圖：背景係平色灰，按同背景色差分割出人物剪影；三個視圖按欄位分段。
     比例尺：設定圖人物由髻頂到腳底當作 HERO_TOP 公尺（同模型髻頂一致），換算成每像素公尺。
  2. 模型：匯入 hero.glb（綁定姿勢），Workbench 平塗白色、透明背景，正交鏡頭影三個方向。
  3. 兩邊都換算到同一個公尺網格，腳底對齊、左右按裙／腿段中心對齊，計：
     - 全身 IoU、三段 IoU（頭 z ≥ 1.40、上身 1.00–1.40、下身 < 1.00）
     - 每 10 cm 高度嘅半闊（設定圖 vs 模型）
  4. 顏色佈局：模型用 Workbench 平光貼圖色（albedo）渲染，兩邊按 2 cm 格取平均色，
     計 CIEDE2000（kL=2）色差 < 10 嘅格佔幾多（即係同一位置係咪同一隻顏色、深淺接近）。
  5. 輸出疊合圖（紅＝只有設定圖、青＝只有模型、白＝重疊）、顏色對照圖同 JSON。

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
CELL = 0.02               # 顏色比較格：2 cm（容許少少對位誤差）
DE_OK = 10.0              # CIEDE2000（kL=2）< 10 當「顏色一致」：同一色系、深淺接近
BANDS = {'head': (1.40, 9.0), 'upper': (1.00, 1.40), 'lower': (-1.0, 1.00)}


# ───────────────────────── 設定圖剪影 ─────────────────────────

def concept_masks() -> tuple[dict[str, np.ndarray], float, int, np.ndarray]:
    """回傳 {視圖: 布林剪影（設定圖像素）}、每像素公尺、腳底像素列、設定圖 RGB"""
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
    return masks, mpp, sole, im


def _pixel_coords(mask: np.ndarray, mpp: float, sole_row: int) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """剪影像素 → (列, 欄, z 公尺, 橫向 x 公尺)。橫向以下身中心為 0"""
    ys, xs = np.nonzero(mask)
    z = (sole_row - ys) * mpp
    # 中心：下身段（z 0.1–0.9）每列左右邊界中點嘅中位數；手臂唔會影響
    low = (z > 0.1) & (z < 0.9)
    cx = _row_center(xs[low], ys[low]) if low.any() else float(np.median(xs))
    return ys, xs, z, (xs - cx) * mpp


def to_grid(mask: np.ndarray, mpp: float, sole_row: int) -> np.ndarray:
    """像素剪影 → 公尺網格（列 0 = 腳底 z=0，向上遞增；欄以人物中心為 0）"""
    h_cells = int(math.ceil(1.85 / GRID))
    w_cells = int(math.ceil(2.0 / GRID))
    out = np.zeros((h_cells, w_cells), bool)
    _, _, z, x = _pixel_coords(mask, mpp, sole_row)
    zi = np.clip(np.floor(z / GRID).astype(int), 0, h_cells - 1)
    xi = np.clip(np.floor(x / GRID).astype(int) + w_cells // 2, 0, w_cells - 1)
    out[zi, xi] = True
    # 像素比網格疏或密都填實
    return ndimage.binary_closing(out, iterations=1)


def color_grid(rgb: np.ndarray, mask: np.ndarray, mpp: float, sole_row: int) -> tuple[np.ndarray, np.ndarray]:
    """剪影內像素按 CELL 格取平均顏色。回傳 (h, w, 3) sRGB 平均、(h, w) 有效格（覆蓋 ≥ 60%）"""
    h = int(math.ceil(1.85 / CELL))
    w = int(math.ceil(2.0 / CELL))
    ys, xs, z, x = _pixel_coords(mask, mpp, sole_row)
    zi = np.clip(np.floor(z / CELL).astype(int), 0, h - 1)
    xi = np.clip(np.floor(x / CELL).astype(int) + w // 2, 0, w - 1)
    idx = zi * w + xi
    cnt = np.bincount(idx, minlength=h * w).astype(float)
    mean = np.stack([np.bincount(idx, weights=rgb[ys, xs, c].astype(float), minlength=h * w) for c in range(3)], 1)
    mean /= np.maximum(cnt, 1)[:, None]
    full = (CELL / mpp) ** 2
    return mean.reshape(h, w, 3), (cnt >= 0.6 * full).reshape(h, w)


# ───────────────────────── 顏色：sRGB → Lab、CIEDE2000 ─────────────────────────

def srgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    """sRGB（0–255）→ CIE Lab（D65）"""
    c = np.asarray(rgb, float) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    m = np.array([[0.4124564, 0.3575761, 0.1804375],
                  [0.2126729, 0.7151522, 0.0721750],
                  [0.0193339, 0.1191920, 0.9503041]])
    xyz = lin @ m.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 216 / 24389, np.cbrt(xyz), (24389 / 27 * xyz + 16) / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def ciede2000(lab1: np.ndarray, lab2: np.ndarray, kL: float = 2.0) -> np.ndarray:
    """CIEDE2000 色差。kL = 2：紡織業慣用設定，對明暗差寬鬆啲（設定圖有畫上去嘅光影，模型係平塗）"""
    L1, a1, b1 = np.moveaxis(lab1, -1, 0)
    L2, a2, b2 = np.moveaxis(lab2, -1, 0)
    C1, C2 = np.hypot(a1, b1), np.hypot(a2, b2)
    Cm = 0.5 * (C1 + C2)
    G = 0.5 * (1 - np.sqrt(Cm ** 7 / (Cm ** 7 + 25.0 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = np.hypot(a1p, b1), np.hypot(a2p, b2)
    h1p = np.degrees(np.arctan2(b1, a1p)) % 360
    h2p = np.degrees(np.arctan2(b2, a2p)) % 360
    dLp, dCp = L2 - L1, C2p - C1p
    dh = h2p - h1p
    dh = np.where(dh > 180, dh - 360, np.where(dh < -180, dh + 360, dh))
    dh = np.where(C1p * C2p == 0, 0, dh)
    dHp = 2 * np.sqrt(C1p * C2p) * np.sin(np.radians(dh / 2))
    Lpm, Cpm = 0.5 * (L1 + L2), 0.5 * (C1p + C2p)
    hs = h1p + h2p
    hpm = np.where(C1p * C2p == 0, hs,
                   np.where(np.abs(h1p - h2p) <= 180, hs / 2, np.where(hs < 360, (hs + 360) / 2, (hs - 360) / 2)))
    T = (1 - 0.17 * np.cos(np.radians(hpm - 30)) + 0.24 * np.cos(np.radians(2 * hpm))
         + 0.32 * np.cos(np.radians(3 * hpm + 6)) - 0.20 * np.cos(np.radians(4 * hpm - 63)))
    dth = 30 * np.exp(-(((hpm - 275) / 25) ** 2))
    Rc = 2 * np.sqrt(Cpm ** 7 / (Cpm ** 7 + 25.0 ** 7))
    SL = 1 + 0.015 * (Lpm - 50) ** 2 / np.sqrt(20 + (Lpm - 50) ** 2)
    SC, SH = 1 + 0.045 * Cpm, 1 + 0.015 * Cpm * T
    RT = -np.sin(np.radians(2 * dth)) * Rc
    return np.sqrt((dLp / (kL * SL)) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH))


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
        """平塗白色剪影（布林）"""
        return self.shoot_rgba(view, color=False)[..., 3] > 127

    def shoot_rgba(self, view: str, color: bool = True) -> np.ndarray:
        """color=True：Workbench 平光＋貼圖色（即係 albedo），Standard 色彩轉換，唔加 AgX 色調曲線"""
        sh = bpy.context.scene.display.shading
        sh.color_type = 'TEXTURE' if color else 'SINGLE'
        bpy.context.scene.view_settings.view_transform = 'Standard'
        bpy.context.scene.view_settings.look = 'None'
        # 模型座標：z 向上、臉向 −y、角色左 = +x
        # 側面鏡頭喺 +x（角色左邊）：模型面向畫面左，同設定圖側面方向一致
        dx, dy = {'front': (0.0, -5.0), 'side': (5.0, 0.0), 'back': (0.0, 5.0)}[view]
        self.cam.location = (dx, dy, 0.9)
        self.cam.rotation_euler = (math.pi / 2, 0.0, math.atan2(-dy, -dx) - math.pi / 2)
        tmp = ROOT / 'assets-src' / 'dev' / '_cmp.png'
        bpy.context.scene.render.filepath = str(tmp)
        bpy.ops.render.render(write_still=True)
        a = np.asarray(Image.open(tmp).convert('RGBA')).copy()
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


def model_sole(res: int, mpp: float) -> int:
    """鏡頭中心 z=0.9，所以腳底（z=0）像素列 = 中心列 + 0.9/mpp"""
    return int(round(res / 2 + 0.9 / mpp))


def model_grid(mask: np.ndarray, mpp: float) -> np.ndarray:
    """模型剪影像素 → 公尺網格"""
    return to_grid(mask, mpp, model_sole(mask.shape[0], mpp))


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
    cmasks, cmpp, sole, cim = concept_masks()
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
    # ── 顏色佈局：同一位置（2 cm 格）嘅顏色係咪一樣 ──
    ctiles = []
    for v in VIEWS:
        rgba = shot.shoot_rgba(v)
        mmask = rgba[..., 3] > 127
        cm, cv = color_grid(cim, cmasks[v], cmpp, sole)
        mm, mv = color_grid(rgba[..., :3], mmask, shot.mpp, model_sole(mmask.shape[0], shot.mpp))
        both = cv & mv
        de = ciede2000(srgb_to_lab(cm), srgb_to_lab(mm))
        zc = (np.arange(cm.shape[0]) + 0.5) * CELL
        r = report[v]
        r['color_match'] = round(float((de[both] < DE_OK).mean()), 3)
        r['color_de_median'] = round(float(np.median(de[both])), 1)
        for b, (z0, z1) in BANDS.items():
            sel = both & ((zc >= z0) & (zc < z1))[:, None]
            r[f'color_match_{b}'] = round(float((de[sel] < DE_OK).mean()), 3) if sel.any() else None
        # 圖：設定圖格色｜模型格色｜色差（綠 < 10、黃 10–20、紅 > 20）
        w = cm.shape[1]
        crop = slice(w // 2 - 30, w // 2 + 30)
        def tile(a: np.ndarray, valid: np.ndarray) -> np.ndarray:
            t = np.where(valid[..., None], a, 0).astype(np.uint8)
            return np.kron(t[::-1, crop], np.ones((5, 5, 1), np.uint8))
        heat = np.zeros(cm.shape, np.uint8)
        heat[both & (de < DE_OK)] = (70, 190, 90)
        heat[both & (de >= DE_OK) & (de < 20)] = (230, 200, 60)
        heat[both & (de >= 20)] = (220, 60, 50)
        ctiles.append(np.concatenate([tile(cm, cv), tile(mm, mv), tile(heat, both)], 1))
    report['color_match_mean'] = round(float(np.mean([report[v]['color_match'] for v in VIEWS])), 3)
    cimg = np.concatenate([np.pad(t, ((0, 0), (0, 12), (0, 0)), constant_values=40) for t in ctiles], 1)
    Image.fromarray(cimg).save(f'{prefix}_color.png')
    total = np.mean([report[v]['iou'] for v in VIEWS])
    report['iou_mean'] = round(float(total), 3)
    img = np.concatenate([np.pad(t, ((0, 0), (0, 8), (0, 0))) for t in tiles], 1)
    Image.fromarray(img).save(f'{prefix}_overlay.png')
    Path(f'{prefix}.json').write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'平均 IoU {report["iou_mean"]}  手臂角度 {arms}')
    for v in VIEWS:
        r = report[v]
        print(f'  {v:5s} IoU {r["iou"]}  頭 {r["iou_head"]}  上身 {r["iou_upper"]}  下身 {r["iou_lower"]}')
    print(f'顏色佈局一致率（2 cm 格，CIEDE2000 kL=2 < {DE_OK:.0f}）平均 {report["color_match_mean"]}')
    for v in VIEWS:
        r = report[v]
        print(f'  {v:5s} {r["color_match"]}  頭 {r["color_match_head"]}  上身 {r["color_match_upper"]}'
              f'  下身 {r["color_match_lower"]}  色差中位數 {r["color_de_median"]}')
    print('  半闊（設定圖／模型，公尺）正面：')
    for z, (c, m) in report['front']['half_width'].items():
        print(f'    z {z}: {c:.3f} / {m:.3f}')
    print(f'輸出 {prefix}_overlay.png、{prefix}_color.png、{prefix}.json')


if __name__ == '__main__':
    main()
