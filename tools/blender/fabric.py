"""
主角外袍貼圖（全部自製、程序化，不用任何外部素材）。

做法（與商業遊戲的布料貼圖流程相同）：
  1. 烘焙「位置圖」：每個貼圖像素對應衣服表面哪一點，用來畫繞身體一圈仍無縫的遠山與暈染。
  2. 在紙樣空間繪製顏色：月白絲底、下襬與袖口的水墨暈染（含水痕、顆粒）、三層遠山、
     墨梅枝與紅梅刺繡、深靛緣邊與金線回紋、衣襟交疊緣。
  3. 同時繪製高度圖：縫線、緣邊捲邊、金線與刺繡的浮起、衣襟交疊的高低差、腰封上下的碎褶。
  4. 高模 = 外袍細分兩級（布褶曲面更圓順）+ 以高度圖做凹凸；用 Cycles 由高模烘焙法線到遊戲用低模。
  5. 連同身體、腰封、交領等烘焙 AO（腋下、腰封邊、領邊的遮蔽）。
輸出 2048×1024：albedo（sRGB）、normal（切線空間）、arm（R=AO、G=粗糙度、B=金屬度）。

座標約定：外袍 UV 原為紙樣座標（公尺；前片 X∈[-0.7,0.7]，後片 X+1.5），
本模組把它正規化到 [0,1]：U = (X − U0)/US，V = Z/VS。
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import bpy
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

import garment
import kit

U0, US, VS = -0.75, 3.0, 1.5
W, H = 2048, 1024
PPM = W / US  # 每公尺像素（≈ 683，1.46 mm/px）
#: 高度圖編碼：存 0.5 + h / HSCALE（h 單位公尺），凹凸節點距離同為 HSCALE
HSCALE = 0.004

# 顏色（線性空間）
SILK = np.array([0.80, 0.815, 0.80])          # 月白絲
INK_ABSORB = np.array([2.65, 2.05, 1.55])     # 靛墨吸收係數：紅光吸得最多 → 偏青藍
SUMI_ABSORB = np.array([3.3, 3.3, 3.25])      # 枝幹用焦墨（中性偏暖黑）
BAND = np.array([0.030, 0.050, 0.112])        # 深靛緣邊（與交領同色）
GOLD = np.array([0.60, 0.40, 0.11])           # 金線
PETAL_IN = np.array([0.46, 0.020, 0.045])     # 胭脂（花心側）
PETAL_OUT = np.array([0.80, 0.33, 0.37])      # 淡粉（花瓣外緣）
STAMEN = np.array([0.80, 0.55, 0.12])


# ───────────────────────── 雜訊 ─────────────────────────

def _hash(ix: np.ndarray, iy: np.ndarray, iz: np.ndarray, seed: int) -> np.ndarray:
    h = (ix.astype(np.int64) * 73856093) ^ (iy.astype(np.int64) * 19349663) ^ (iz.astype(np.int64) * 83492791) ^ (seed * 2654435761)
    h &= 0x7FFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0x7FFFFFFF
    h ^= h >> 16
    return (h & 0xFFFFFF).astype(np.float64) / float(0xFFFFFF)


def vnoise3(x: np.ndarray, y: np.ndarray, z: np.ndarray, seed: int = 0) -> np.ndarray:
    """三維數值雜訊，值域約 [-1, 1]"""
    xi, yi, zi = np.floor(x), np.floor(y), np.floor(z)
    fx, fy, fz = x - xi, y - yi, z - zi
    ux, uy, uz = (f * f * (3 - 2 * f) for f in (fx, fy, fz))
    out = np.zeros_like(x, dtype=np.float64)
    for dx in (0, 1):
        wx = ux if dx else 1 - ux
        for dy in (0, 1):
            wy = uy if dy else 1 - uy
            for dz in (0, 1):
                wz = uz if dz else 1 - uz
                out += wx * wy * wz * _hash(xi + dx, yi + dy, zi + dz, seed)
    return out * 2 - 1


def fbm3(x, y, z, octaves: int = 5, seed: int = 0, gain: float = 0.5) -> np.ndarray:
    total = np.zeros_like(x, dtype=np.float64)
    amp, f, norm = 1.0, 1.0, 0.0
    for o in range(octaves):
        total += amp * vnoise3(x * f, y * f, z * f, seed + o * 101)
        norm += amp
        amp *= gain
        f *= 2.03
    return total / norm


def ring_fbm(theta: np.ndarray, z: np.ndarray, cycles: float, zfreq: float, octaves: int = 5, seed: int = 0) -> np.ndarray:
    """繞身體一圈無縫的雜訊：在半徑 cycles/2π 的圓柱上取樣，一圈約有 cycles 個起伏"""
    r = cycles / (2 * math.pi)
    return fbm3(r * np.cos(theta), r * np.sin(theta), z * zfreq, octaves, seed)


def ridged(theta: np.ndarray, cycles: float, octaves: int, seed: int) -> np.ndarray:
    """山脊輪廓（Musgrave 稜線雜訊）：尖峰、圓谷，值域約 0..1"""
    r = cycles / (2 * math.pi)
    total = np.zeros_like(theta)
    amp, f, norm = 1.0, 1.0, 0.0
    zero = np.zeros_like(theta)
    for o in range(octaves):
        n = vnoise3(r * np.cos(theta) * f, r * np.sin(theta) * f, zero + 7.3 * o, seed + o * 37)
        total += amp * (1 - np.abs(n)) ** 2
        norm += amp
        amp *= 0.48
        f *= 2.1
    return total / norm


def smoothstep(a, b, x):
    return kit.smoothstep(a, b, x)


# ───────────────────────── 座標 ─────────────────────────

def normalize_uv(obj: bpy.types.Object) -> None:
    """紙樣座標 → [0,1] UV（必須在用 UV 查位置的衣飾都建好之後才呼叫）"""
    me = obj.data
    uv = np.zeros(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    uv[:, 0] = (uv[:, 0] - U0) / US
    uv[:, 1] = uv[:, 1] / VS
    me.uv_layers[0].data.foreach_set('uv', uv.ravel())


@dataclass
class Grid:
    """每個貼圖像素的紙樣座標（第 0 列 = 圖上方）"""
    x: np.ndarray
    z: np.ndarray
    back: np.ndarray


def pattern_grid() -> Grid:
    X = U0 + (np.arange(W) + 0.5) / W * US
    Z = (1 - (np.arange(H) + 0.5) / H) * VS
    XX, ZZ = np.meshgrid(X, Z)
    back = XX > 0.75
    return Grid(np.where(back, XX - 1.5, XX), ZZ, back)


def to_px(pts: np.ndarray, back: bool) -> np.ndarray:
    """紙樣座標 (n,2) → 像素座標 (col,row)"""
    X = pts[:, 0] + (1.5 if back else 0.0)
    return np.stack([(X - U0) / US * W, (1 - pts[:, 1] / VS) * H], 1)


def edge_distance(lines: list[tuple[np.ndarray, bool]]) -> np.ndarray:
    """到一組紙樣折線的距離（公尺）：先光柵化成 1px 線，再做歐氏距離轉換"""
    img = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(img)
    for pts, back in lines:
        px = to_px(pts, back)
        d.line([tuple(p) for p in px], fill=255, width=1)
    return ndimage.distance_transform_edt(np.asarray(img) == 0) / PPM


def segment_lines(sp: garment.RobeSpec, pred) -> list[tuple[np.ndarray, bool]]:
    out = []
    for back in (False, True):
        for s in garment.robe_segments(sp, not back):
            if pred(s):
                out.append((garment.catmull(s.ctrl, 0.002), back))
    return out


# ───────────────────────── 烘焙 ─────────────────────────

def _bake_image(lo: bpy.types.Object, hi: bpy.types.Object | None, kind: str, name: str, margin: int,
                extrusion: float = 0.004, max_ray: float = 0.008) -> np.ndarray:
    """矩形貼圖版本的烘焙（kit.bake 只支援正方形）；回傳 H×W×4，第 0 列為圖上方"""
    scn = bpy.context.scene
    img = bpy.data.images.new(name, W, H, alpha=True, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    img.generated_color = (0, 0, 0, 0)
    mat = lo.active_material
    nt = mat.node_tree
    node = nt.nodes.new('ShaderNodeTexImage')
    node.image = img
    nt.nodes.active = node
    bpy.ops.object.select_all(action='DESELECT')
    lo.select_set(True)
    if hi is not None:
        hi.select_set(True)
    bpy.context.view_layer.objects.active = lo
    bk = scn.render.bake
    bk.use_selected_to_active = hi is not None
    bk.cage_extrusion = extrusion
    bk.max_ray_distance = max_ray
    bk.normal_space = 'TANGENT'
    bk.margin = margin
    bk.margin_type = 'EXTEND'
    bk.target = 'IMAGE_TEXTURES'
    bpy.ops.object.bake(type=kind)
    out = kit.image_to_array(img)
    nt.nodes.remove(node)
    bpy.data.images.remove(img)
    return out


def bake_position(robe: bpy.types.Object) -> tuple[np.ndarray, np.ndarray]:
    """每像素的 3D 位置（物件座標）與覆蓋遮罩"""
    mat = bpy.data.materials.new('RobePos')
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    nt.links.new(tc.outputs['Object'], em.inputs['Color'])
    nt.links.new(em.outputs['Emission'], out.inputs['Surface'])
    old = list(robe.data.materials)
    robe.data.materials.clear()
    robe.data.materials.append(mat)
    scn = bpy.context.scene
    samples = scn.cycles.samples
    scn.cycles.samples = 1
    # 位置圖不可抗鋸齒（邊緣像素會被平均成錯誤位置），也不留外擴邊
    filt = scn.cycles.filter_width
    scn.cycles.filter_width = 0.01
    arr = _bake_image(robe, None, 'EMIT', 'robe_pos', margin=0)
    scn.cycles.filter_width = filt
    scn.cycles.samples = samples
    robe.data.materials.clear()
    for m in old:
        robe.data.materials.append(m)
    bpy.data.materials.remove(mat)
    return arr[:, :, :3].astype(np.float64), arr[:, :, 3] > 0.5


AO_CLIP_Z = 0.82


def clip_below(obj: bpy.types.Object, z: float) -> bpy.types.Object:
    """複製物件並刪去 z 以下的頂點（AO 遮蔽用的暫時物件）"""
    import bmesh
    cp = obj.copy()
    cp.data = obj.data.copy()
    cp.name = obj.name + '_aoclip'
    bpy.context.collection.objects.link(cp)
    bm = bmesh.new()
    bm.from_mesh(cp.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < z], context='VERTS')
    bm.to_mesh(cp.data)
    bm.free()
    return cp


def bake_normal_ao(robe: bpy.types.Object, height: np.ndarray, occluders: list[bpy.types.Object]) -> tuple[np.ndarray, np.ndarray]:
    """
    高模（細分兩級 + 高度圖凹凸）→ 低模切線空間法線；低模自身 + 周圍物件 → AO。
    """
    scn = bpy.context.scene
    # 高度圖存成浮點影像供凹凸節點取樣（三次插值：導數平滑，不出階梯紋）
    himg = bpy.data.images.new('robe_height', W, H, alpha=False, float_buffer=True)
    himg.colorspace_settings.name = 'Non-Color'
    rgba = np.ones((H, W, 4), np.float32)
    rgba[:, :, :3] = np.flipud(0.5 + height / HSCALE)[:, :, None]
    himg.pixels.foreach_set(rgba.ravel())

    hi = robe.copy()
    hi.data = robe.data.copy()
    hi.name = 'RobeHigh'
    bpy.context.collection.objects.link(hi)
    sub = hi.modifiers.new('subd', 'SUBSURF')
    sub.levels = sub.render_levels = 2
    sub.uv_smooth = 'PRESERVE_BOUNDARIES'
    mat = bpy.data.materials.new('RobeHighMat')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes['Principled BSDF']
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = himg
    tex.interpolation = 'Cubic'
    tex.extension = 'EXTEND'
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Distance'].default_value = HSCALE
    bump.inputs['Strength'].default_value = 1.0
    nt.links.new(tex.outputs['Color'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    hi.data.materials.clear()
    hi.data.materials.append(mat)

    if robe.active_material is None:
        robe.data.materials.append(bpy.data.materials.new('RobeBake'))
        robe.active_material.use_nodes = True
    scn.cycles.samples = 8
    nrm = _bake_image(robe, hi, 'NORMAL', 'robe_nrm', margin=16)[:, :, :3]
    print('    法線烘焙完成')
    bpy.data.objects.remove(hi)

    # AO：只讓外袍與指定遮蔽物參與。身體只取腰以上（腿在裙內、靜止姿勢下會局部穿出布面，
    # 光線起點落在腿裡面會整片烘成全黑）；褲、靴同理不參與。
    occluders = [clip_below(o, AO_CLIP_Z) if o.name.startswith('Body') else o for o in occluders]
    hidden = []
    for o in scn.objects:
        if o.type == 'MESH' and o is not robe and o not in occluders and not o.hide_render:
            o.hide_render = True
            hidden.append(o)
    if scn.world is None:
        scn.world = bpy.data.worlds.new('World')
    scn.world.light_settings.distance = 0.18
    scn.cycles.samples = 96
    ao = _bake_image(robe, None, 'AO', 'robe_ao', margin=16)[:, :, 0]
    for o in hidden:
        o.hide_render = False
    for o in occluders:
        if o.name.endswith('_aoclip'):
            bpy.data.objects.remove(o)
    print('    AO 烘焙完成')
    bpy.data.images.remove(himg)
    return nrm, ao


# ───────────────────────── 墨梅 ─────────────────────────

@dataclass
class Plum:
    strokes: list[tuple[np.ndarray, float, float]]   # (折線, 起寬, 末寬)（公尺）
    flowers: list[tuple[np.ndarray, float, float, int]]  # (中心, 半徑, 旋轉, 0=盛開/1=半開/2=花苞)


def grow_plum(rng: np.random.Generator, base, heading: float, length: float, width: float) -> Plum:
    """
    梅枝：折線式生長（梅枝剛勁、轉折多，所謂「女字」穿插），每個轉折處可能分出細枝；
    花長在枝梢與節上，盛開、半開、花苞混雜，疏密有致。
    """
    plum = Plum([], [])

    def branch(p0: np.ndarray, ang: float, L: float, w0: float, depth: int) -> None:
        pts = [p0]
        seg = 0.035 if depth == 0 else 0.025
        n = max(2, int(L / seg))
        a = ang
        nodes = []
        for k in range(n):
            a += rng.normal(0, 0.28 if depth == 0 else 0.22)
            step = seg * rng.uniform(0.7, 1.25)
            pts.append(pts[-1] + step * np.array([math.cos(a), math.sin(a)]))
            nodes.append((len(pts) - 1, a))
        P = np.array(pts)
        w1 = max(0.0018, w0 * (0.28 if depth == 0 else 0.35))
        plum.strokes.append((P, w0, w1))
        # 分枝
        if depth < 2:
            for idx, a_here in nodes[1:-1]:
                if rng.random() < (0.55 if depth == 0 else 0.35):
                    side = rng.choice([-1, 1])
                    t = idx / len(P)
                    branch(P[idx], a_here + side * rng.uniform(0.55, 1.0), L * rng.uniform(0.3, 0.55) * (1 - 0.5 * t),
                           w0 + (w1 - w0) * t, depth + 1)
        # 花：枝梢一簇，節上零星
        tip_dir = P[-1] - P[-2]
        tip_dir /= np.linalg.norm(tip_dir) + 1e-9
        plum.flowers.append((P[-1] + tip_dir * 0.006, 0.0045, rng.uniform(0, 6.3), 2))
        for idx, _a in nodes:
            if depth > 0 and rng.random() < 0.45 or depth == 0 and rng.random() < 0.18:
                off = rng.normal(0, 0.006, 2)
                kind = int(rng.choice([0, 0, 0, 1, 2]))
                r = {0: rng.uniform(0.011, 0.015), 1: rng.uniform(0.009, 0.011), 2: rng.uniform(0.0045, 0.006)}[kind]
                plum.flowers.append((P[idx] + off, r, rng.uniform(0, 6.3), kind))

    branch(np.asarray(base, float), heading, length, width, 0)
    return plum


def render_plum(plum: Plum, back: bool, ss: int = 2) -> dict[str, np.ndarray]:
    """
    以 ss 倍超取樣畫到貼圖空間：枝幹墨量、花瓣覆蓋、花瓣徑向位置、花心、花蕊，最後縮回原尺寸。
    """
    Wc, Hc = W * ss, H * ss
    ink = Image.new('L', (Wc, Hc), 0)
    di = ImageDraw.Draw(ink)
    scale = PPM * ss
    for P, w0, w1 in plum.strokes:
        px = to_px(P, back) * ss
        n = len(px)
        for k in range(n - 1):
            t = k / max(1, n - 2)
            w = (w0 + (w1 - w0) * t) * scale
            di.line([tuple(px[k]), tuple(px[k + 1])], fill=235, width=max(1, int(round(w))))
            r = w / 2
            di.ellipse([px[k + 1][0] - r, px[k + 1][1] - r, px[k + 1][0] + r, px[k + 1][1] + r], fill=235)
    petal = Image.new('L', (Wc, Hc), 0)
    radial = Image.new('L', (Wc, Hc), 0)   # 花瓣上：0 = 靠花心，255 = 外緣
    centre = Image.new('L', (Wc, Hc), 0)
    stamen = Image.new('L', (Wc, Hc), 0)
    dp, dr, dc, ds = (ImageDraw.Draw(i) for i in (petal, radial, centre, stamen))
    for c, R, rot, kind in plum.flowers:
        cx, cy = to_px(np.array([c]), back)[0] * ss
        Rp = R * scale
        if kind == 2:  # 花苞：小圓
            dp.ellipse([cx - Rp, cy - Rp, cx + Rp, cy + Rp], fill=255)
            dr.ellipse([cx - Rp, cy - Rp, cx + Rp, cy + Rp], fill=60)
            continue
        npet = 5
        spread = 0.56 if kind == 0 else 0.40
        rp = Rp * (0.47 if kind == 0 else 0.52)
        # 由外而內畫同心縮小的花瓣，得到徑向漸層
        for layer in range(6):
            f = 1 - layer / 6
            for k in range(npet):
                a = rot + k * 2 * math.pi / npet
                px_ = cx + math.cos(a) * Rp * spread
                py_ = cy + math.sin(a) * Rp * spread
                rr = rp * f
                if layer == 0:
                    dp.ellipse([px_ - rr, py_ - rr, px_ + rr, py_ + rr], fill=255)
                shade = int(255 * (1 - layer / 6) ** 0.8)
                dr.ellipse([px_ - rr, py_ - rr, px_ + rr, py_ + rr], fill=shade)
        rc = Rp * 0.16
        dc.ellipse([cx - rc, cy - rc, cx + rc, cy + rc], fill=255)
        if kind == 0:
            for k in range(7):
                a = rot + k * 2 * math.pi / 7 + 0.2
                L = Rp * 0.34
                ex, ey = cx + math.cos(a) * L, cy + math.sin(a) * L
                ds.line([(cx, cy), (ex, ey)], fill=110, width=1)
                rd = 0.6 * ss
                ds.ellipse([ex - rd, ey - rd, ex + rd, ey + rd], fill=210)

    def down(img: Image.Image) -> np.ndarray:
        return np.asarray(img.resize((W, H), Image.LANCZOS), np.float64) / 255.0

    return {'ink': down(ink), 'petal': down(petal), 'radial': down(radial), 'centre': down(centre), 'stamen': down(stamen)}


# ───────────────────────── 回紋 ─────────────────────────

_MEANDER = np.array([(0.0, 0.08), (0.92, 0.08), (0.92, 0.92), (0.22, 0.92), (0.22, 0.36), (0.64, 0.36), (0.64, 0.64), (0.44, 0.64)])


def meander(u: np.ndarray, v: np.ndarray, half: float = 0.075) -> np.ndarray:
    """回紋（方形迴旋紋）連續帶，u 為沿帶方向（每格 1 單位），v ∈ [0,1] 為帶內高度；回傳 0..1 覆蓋"""
    fu = u - np.floor(u)
    d = np.full(u.shape, 9.0)
    pts = np.vstack([_MEANDER, [[1.08, 0.08]]])
    for a, b in zip(pts[:-1], pts[1:]):
        ab = b - a
        t = np.clip(((fu - a[0]) * ab[0] + (v - a[1]) * ab[1]) / (ab @ ab), 0, 1)
        d = np.minimum(d, np.hypot(fu - (a[0] + t * ab[0]), v - (a[1] + t * ab[1])))
    inside = (v > -0.05) & (v < 1.05)
    return np.where(inside, smoothstep(half + 0.025, half - 0.025, d), 0.0)


# ───────────────────────── 繪製 ─────────────────────────

@dataclass
class RobeMaps:
    albedo: np.ndarray   # H×W×3 線性
    height: np.ndarray   # H×W 公尺
    rough: np.ndarray
    metal: np.ndarray
    occl: np.ndarray     # 手繪遮蔽（乘進 AO）
    mask: np.ndarray


def front_edge_x(z: np.ndarray) -> np.ndarray:
    """衣襟交疊緣（右衽外襟的邊）：由腰封下沿交領末端 (-0.165, 1.035) 微向外斜到下襬"""
    return -0.165 - 0.05 * np.clip(1.0 - z / 1.035, 0, 1)


def paint_robe(sp: garment.RobeSpec, P: np.ndarray, mask: np.ndarray, seed: int = 7) -> RobeMaps:
    rng = np.random.default_rng(seed)
    g = pattern_grid()
    x, z, back = g.x, g.z, g.back
    ax = np.abs(x)
    theta = np.arctan2(P[:, :, 0], -P[:, :, 1])   # 正前方 = 0，繞身體一圈連續

    # 區域：袖（腋下以外）與身（含下襬）
    sleeve = smoothstep(0.26, 0.31, ax) * smoothstep(0.86, 0.93, z)
    skirt = 1 - sleeve

    # ── 1. 水墨暈染 ──
    # 下襬暈染上緣：大起伏 + 細碎（墨在絲上化開的毛邊）
    edge = 0.50 + 0.075 * ring_fbm(theta, z, 2.2, 0.0, 4, seed) + 0.018 * ring_fbm(theta, z, 26, 18, 3, seed + 3)
    warp = 0.012 * fbm3(x * 40, z * 40, back * 3.1, 3, seed + 5)
    zz = z + warp
    # 暈染有明確的濕邊：邊內先有一層淡墨，越往下越濃；邊外只有極淡的滲化
    inside = smoothstep(edge + 0.0015, edge - 0.0015, zz)
    D = inside * (0.16 + 0.62 * smoothstep(edge, edge - 0.36, zz) ** 1.25)
    D += 0.05 * smoothstep(edge + 0.025, edge, zz) * (1 - inside)
    # 水痕：墨在濕邊積聚，乾後留下一圈較深的邊（水彩／水墨的特徵），只在邊內側
    D += inside * 0.20 * np.exp(-((edge - zz) / 0.0045) ** 2)
    D *= skirt

    # 三層遠山：遠淡近濃，山腳隱入霧中
    layers = [(0.43, 0.16, 0.30, 0.07, 3.0), (0.31, 0.17, 0.50, 0.06, 4.2), (0.17, 0.13, 0.80, 0.08, 5.5)]
    trans = np.ones_like(z)
    for k, (b, a, dens, fade, cyc) in enumerate(layers):
        ridge = b + a * (ridged(theta, cyc, 6, seed + 20 + k) - 0.55)
        # 山體不連成一圈：以低頻雜訊斷開成幾組山，間以雲霧
        present = smoothstep(-0.25, 0.15, ring_fbm(theta, z, 1.6, 0.0, 2, seed + 40 + k))
        zt = z + 0.0035 * fbm3(x * 220, z * 220, k + 0.5, 2, seed + 60 + k)  # 皴擦：山脊邊緣的乾筆毛邊
        inside = smoothstep(ridge + 0.002, ridge - 0.004, zt)
        body = 0.18 + 0.82 * np.exp(-np.clip(ridge - z, 0, None) / fade)   # 山頭濃、山腳隱入霧
        Dk = dens * inside * body * present * skirt
        trans *= 1 - np.clip(Dk, 0, 0.98)
    D = 1 - (1 - np.clip(D, 0, 1)) * trans

    # 袖口暈染：由袖口往肩漸淡，袂底（圓袖最低處）積墨
    cuff_edge = 0.47 + 0.035 * fbm3(x * 9, z * 9, back * 2.0 + 11, 4, seed + 70)
    Ds = smoothstep(cuff_edge - 0.01, cuff_edge + 0.22, ax) ** 1.2 * 0.8
    Ds += 0.2 * np.exp(-((ax - cuff_edge) / 0.006) ** 2)
    Ds += 0.35 * smoothstep(1.02, 0.89, z) * smoothstep(0.40, 0.55, ax)
    D = 1 - (1 - D) * (1 - np.clip(Ds, 0, 1) * sleeve)

    # 墨的顆粒（沉澱在絲紋裡的濃淡）
    gran = 0.92 + 0.16 * (0.5 + 0.5 * fbm3(x * 260, z * 260, back * 1.7, 3, seed + 80))
    D = np.clip(D * gran, 0, 1.2)
    albedo = SILK[None, None, :] * np.exp(-D[:, :, None] * INK_ABSORB[None, None, :] * 1.15)

    # ── 2. 墨梅 ──
    plums = [
        (grow_plum(rng, (0.06, 0.03), 1.25, 0.62, 0.012), False),
        (grow_plum(rng, (-0.33, 0.04), 1.55, 0.42, 0.009), True),
    ]
    petal = np.zeros_like(z)
    radial = np.zeros_like(z)
    centre = np.zeros_like(z)
    stam = np.zeros_like(z)
    for plum, is_back in plums:
        m = render_plum(plum, is_back)
        dry = 0.5 + 0.5 * fbm3(x * 700, z * 140, 3.3, 2, seed + 90)   # 飛白：枝幹順筆方向的乾筆
        tone = 0.62 + 0.38 * (0.5 + 0.5 * fbm3(x * 45, z * 45, 5.1, 2, seed + 91))   # 一筆之中的濃淡
        inkd = m['ink'] * tone * np.where(dry < 0.26, 0.5, 1.0)
        albedo *= np.exp(-inkd[:, :, None] * SUMI_ABSORB[None, None, :])
        petal = np.maximum(petal, m['petal'])
        radial = np.maximum(radial, m['radial'])
        centre = np.maximum(centre, m['centre'])
        stam = np.maximum(stam, m['stamen'])
    pcol = PETAL_IN[None, None, :] + (PETAL_OUT - PETAL_IN)[None, None, :] * (1 - radial)[:, :, None] ** 1.5
    pcol = pcol * (1 - 0.6 * centre[:, :, None]) + PETAL_IN[None, None, :] * 0.5 * centre[:, :, None]
    albedo = albedo * (1 - petal[:, :, None]) + pcol * petal[:, :, None]
    albedo = albedo * (1 - stam[:, :, None]) + STAMEN[None, None, :] * stam[:, :, None]

    # ── 3. 緣邊 ──
    d_hem = edge_distance(segment_lines(sp, lambda s: s.name == 'hem'))
    d_cuff = edge_distance(segment_lines(sp, lambda s: s.name.startswith('cuff')))
    d_slit = edge_distance(segment_lines(sp, lambda s: s.name.startswith('slit')))
    d_seam = edge_distance(segment_lines(sp, lambda s: s.sewn))
    xl = front_edge_x(z)
    d_front = np.where(~back & (z < 1.04), x - xl, 9.0)           # 外襟緣：交疊緣往外襟方向的距離
    band_w = 0.045
    hem_band = smoothstep(band_w + 0.0008, band_w - 0.0008, d_hem)
    cuff_band = smoothstep(0.040 + 0.0008, 0.040 - 0.0008, d_cuff) * (ax > 0.5)
    slit_band = smoothstep(0.017 + 0.0008, 0.017 - 0.0008, d_slit) * (z < 0.80)
    front_band = smoothstep(-0.0005, 0.0005, d_front) * smoothstep(0.052 + 0.0008, 0.052 - 0.0008, d_front)
    band = np.clip(np.maximum.reduce([hem_band, cuff_band, slit_band, front_band]), 0, 1)
    albedo = albedo * (1 - band[:, :, None]) + BAND[None, None, :] * band[:, :, None]

    # 金線：寬帶兩道 + 中間回紋；窄帶一道
    def line_at(d, t, half=0.0011):
        return smoothstep(half + 0.0005, half - 0.0005, np.abs(d - t))
    gold = np.zeros_like(z)
    gold = np.maximum(gold, hem_band * np.maximum(line_at(d_hem, 0.008), line_at(d_hem, 0.038)))
    gold = np.maximum(gold, cuff_band * np.maximum(line_at(d_cuff, 0.007), line_at(d_cuff, 0.034)))
    gold = np.maximum(gold, hem_band * meander(x / 0.022 + back * 0.37, (d_hem - 0.0125) / 0.021))
    gold = np.maximum(gold, cuff_band * meander(z / 0.02, (d_cuff - 0.0115) / 0.019))
    gold = np.maximum(gold, slit_band * line_at(d_slit, 0.010, 0.0009))
    gold = np.maximum(gold, front_band * np.maximum(line_at(d_front, 0.009), line_at(d_front, 0.043)))
    albedo = albedo * (1 - gold[:, :, None]) + GOLD[None, None, :] * gold[:, :, None]

    # ── 4. 高度（公尺）──
    h = 0.00022 * fbm3(x * 25, z * 25, back * 1.3, 3, seed + 100)
    # 縫線：縫口一道凹槽，兩側布料微微鼓起
    h += -0.0005 * np.exp(-(d_seam / 0.0009) ** 2) + 0.00028 * np.exp(-((d_seam - 0.0035) / 0.0016) ** 2)
    # 緣邊：較厚（滾邊）並在外緣捲起
    h += 0.0004 * band
    for d in (d_hem, d_cuff, d_slit):
        h += 0.00045 * np.exp(-((d - 0.0018) / 0.0012) ** 2)
    # 金線與刺繡浮起；金線上有細密的釘線針腳
    stitch = 0.5 + 0.5 * np.sin(2 * math.pi * (x + z) / 0.0022)
    h += gold * (0.00035 + 0.00012 * stitch)
    h += 0.00055 * np.sqrt(np.clip(petal, 0, 1)) * (0.75 + 0.25 * radial) + 0.0002 * centre
    # 衣襟交疊：內襟低一層布厚，交疊緣捲邊
    under = ~back & (z < 1.04) & (z > 0.0)
    below_sash = smoothstep(1.0, 0.94, z)
    h += np.where(under, -0.0014 * smoothstep(0.0006, -0.0012, d_front), 0.0) * below_sash
    h += 0.0004 * np.exp(-((d_front - 0.0015) / 0.0012) ** 2)
    # 腰封上下的碎褶（腰身收緊後布料擠出的直向細褶）
    waist = np.exp(-np.clip(np.abs(z - 1.015) - 0.065, 0, None) / 0.055) * smoothstep(0.30, 0.22, ax)
    # 褶距不等：用雜訊扭曲相位，振幅也隨位置起伏，避免像條碼
    phase = 2 * math.pi * x / 0.03 + 5.0 * fbm3(x * 6, z * 2.5, back * 4.1, 3, seed + 110)
    amp = np.clip(0.5 + 0.8 * fbm3(x * 22, z * 5, 1.7, 2, seed + 111), 0, 1)
    h += 0.0006 * waist * np.sin(phase) * amp

    # ── 5. 粗糙度、金屬度、手繪遮蔽 ──
    rough = 0.52 + 0.08 * np.clip(D, 0, 1) + 0.04 * fbm3(x * 60, z * 60, 2.2, 2, seed + 120)
    rough = rough * (1 - band) + 0.40 * band
    rough = rough * (1 - petal) + 0.42 * petal
    rough = rough * (1 - gold) + 0.32 * gold
    metal = 0.88 * gold
    occl = np.ones_like(z)
    occl *= np.where(under & (d_front < 0), 1 - 0.35 * np.exp(np.clip(d_front, -1, 0) / 0.004), 1.0)   # 外襟投在內襟上的陰影
    occl *= 1 - 0.25 * np.exp(-(d_seam / 0.0015) ** 2)

    return RobeMaps(albedo, h, rough, metal, occl, mask)


# ───────────────────────── 輸出 ─────────────────────────

def dilate(arr: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """把 UV 島外的像素填成最近的島內像素（mipmap 不會在接縫滲進黑邊）"""
    _, (ii, jj) = ndimage.distance_transform_edt(~mask, return_indices=True)
    return arr[ii, jj]


def save(maps: RobeMaps, nrm: np.ndarray, ao: np.ndarray, out: Path) -> dict[str, Path]:
    m = maps.mask
    paths = {k: out / f'robe_{k}.png' for k in ('albedo', 'normal', 'arm')}
    kit.save_png(dilate(maps.albedo, m), paths['albedo'], srgb=True)
    kit.save_png(nrm, paths['normal'])
    arm = np.stack([np.clip(ao, 0, 1) * maps.occl, maps.rough, maps.metal], -1)
    kit.save_png(dilate(arm, m), paths['arm'])
    return paths


def texture_robe(robe: bpy.types.Object, sp: garment.RobeSpec, occluders: list[bpy.types.Object], out: Path) -> dict[str, Path]:
    normalize_uv(robe)
    P, mask = bake_position(robe)
    print(f'    位置圖：覆蓋 {mask.mean() * 100:.1f}% 像素')
    maps = paint_robe(sp, P, mask)
    print('    顏色、高度繪製完成')
    nrm, ao = bake_normal_ao(robe, maps.height, occluders)
    kit.save_png(np.clip(0.5 + maps.height / HSCALE, 0, 1), out / 'robe_height.png')
    return save(maps, nrm, ao, out)


# ───────────────────────── R4a-2：內裙＋外紗＋白靴程序化貼圖 ─────────────────────────

def _srgb2lin(rgb255: tuple[int, int, int]) -> np.ndarray:
    c = np.asarray(rgb255, dtype=np.float64) / 255.0
    return np.where(c <= 0.04045, c / 12.92, np.power((c + 0.055) / 1.055, 2.4))


def _save_rgba_srgb(rgb_lin: np.ndarray, alpha: np.ndarray, path: Path) -> None:
    """RGB 線性轉 sRGB、Alpha 維持線性，存成 RGBA PNG"""
    c = np.clip(rgb_lin, 0.0, 1.0)
    srgb = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1.0 / 2.4) - 0.055)
    rgba = np.concatenate([srgb, np.clip(alpha[..., None], 0.0, 1.0)], axis=-1)
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray((rgba * 255.0 + 0.5).astype(np.uint8), 'RGBA').save(path)


def _height_to_normal(hgt: np.ndarray, du: float, dv: float, wrap_x: bool = True) -> np.ndarray:
    """高度（公尺）→ 切線空間法線（+X 右、+Y 上、+Z 外），輸出 0..1"""
    if wrap_x:
        dx = (np.roll(hgt, -1, 1) - np.roll(hgt, 1, 1)) / (2.0 * du)
    else:
        dx = np.hstack([hgt[:, 1:2] - hgt[:, 0:1], (hgt[:, 2:] - hgt[:, :-2]) * 0.5, hgt[:, -1:] - hgt[:, -2:-1]]) / du
    dy_rows = np.vstack([hgt[1:2] - hgt[0:1], (hgt[2:] - hgt[:-2]) * 0.5, hgt[-1:] - hgt[-2:-1]]) / dv
    dy = -dy_rows
    n = np.stack([-dx, -dy, np.ones_like(hgt)], axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


def layout_inner_uvs(sk: bpy.types.Object, bodice: bpy.types.Object, shorts: bpy.types.Object, shape) -> None:
    """
    將合併前的內裙（白裙 + 淡青襯裙邊）、中衣、白長褲 UV 映射到 2048×1024 非重疊圖集：
      - 主內裙（material_index 0）：u ∈ [0, 1]（無縫繞圈 θ/2π），v ∈ [0.22, 0.98]（HEM_Z → z_top）
      - 淡青襯裙邊（material_index 1）：u ∈ [0, 1]，v ∈ [0.02, 0.09]
      - 貼身中衣：u ∈ [0.02, 0.48]，v ∈ [0.11, 0.20]
      - 白長褲：u ∈ [0.52, 0.98]，v ∈ [0.11, 0.20]
    """
    import skirt as skmod
    z_top = float(shape.z_top)
    hem_z = float(skmod.HEM_Z)
    petti_z = float(skmod.PETTI_Z)

    me = sk.data
    uv = np.zeros(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    vz = np.array([v.co.z for v in me.vertices], dtype=np.float64)
    for p in me.polygons:
        is_petti = p.material_index == 1
        for li in p.loop_indices:
            vi = me.loops[li].vertex_index
            z = vz[vi]
            if is_petti:
                t = float(np.clip((z - petti_z) / max(0.140 - petti_z, 1e-4), 0.0, 1.0))
                uv[li, 1] = 0.02 + 0.07 * t
            else:
                t = float(np.clip((z - hem_z) / max(z_top - hem_z, 1e-4), 0.0, 1.0))
                uv[li, 1] = 0.22 + 0.76 * t
    me.uv_layers[0].data.foreach_set('uv', uv.ravel())

    def remap_box(obj: bpy.types.Object, u0: float, u1: float, v0: float, v1: float) -> None:
        m = obj.data
        if not m.uv_layers:
            m.uv_layers.new(name='UVMap')
        a = np.zeros(len(m.loops) * 2, np.float32)
        m.uv_layers[0].data.foreach_get('uv', a)
        a = a.reshape(-1, 2)
        umin, umax = float(a[:, 0].min()), float(a[:, 0].max())
        vmin, vmax = float(a[:, 1].min()), float(a[:, 1].max())
        a[:, 0] = u0 + (u1 - u0) * np.clip((a[:, 0] - umin) / max(umax - umin, 1e-5), 0.0, 1.0)
        a[:, 1] = v0 + (v1 - v0) * np.clip((a[:, 1] - vmin) / max(vmax - vmin, 1e-5), 0.0, 1.0)
        m.uv_layers[0].data.foreach_set('uv', a.ravel())

    remap_box(bodice, 0.02, 0.48, 0.11, 0.20)
    remap_box(shorts, 0.52, 0.98, 0.11, 0.20)


def _soft_mountain_profile(theta: np.ndarray, cycles: float, seed: int) -> np.ndarray:
    """
    柔和國畫山形輪廓（非規則三角形）：以低頻圓潤山峰疊加輕微次峰與起伏，
    值域約 [0, 1]，沿圓周 2π 完全無縫。
    """
    zero = np.zeros_like(theta)
    r = cycles / (2.0 * math.pi)
    cx, sx = r * np.cos(theta), r * np.sin(theta)
    # 主山勢：平滑正弦包絡 + 低頻 fBM 扭曲，形成圓頂錯落的群峰
    n1 = 0.5 + 0.5 * fbm3(cx, sx, zero + 1.3, octaves=3, seed=seed, gain=0.45)
    n2 = 0.5 + 0.5 * fbm3(cx * 2.1, sx * 2.1, zero + 4.7, octaves=3, seed=seed + 19, gain=0.42)
    # 柔和峰形：避免尖刺，峰頂圓潤、谷地緩落
    raw = 0.68 * (n1 ** 1.25) + 0.32 * (n2 ** 1.35)
    lo, hi = float(raw.min()), float(raw.max())
    return np.clip((raw - lo) / max(hi - lo, 1e-6), 0.0, 1.0)


def texture_inner_skirt(shape, out: Path, w: int = 2048, h: int = 1024, seed: int = 19) -> dict[str, Path]:
    """
    程序化繪製 InnerSkirt 圖集（2048×1024，不透明雙面）：
      - 主內裙（v ∈ [0.22, 0.98]）：暖月白絲 (238,232,226) + 32 道直褶明暗法線/AO +
        三層柔和青綠水墨遠山（z 0.095–0.44，正面峰約 0.43、側面 0.41、背面 0.38；
        近山 #758E8C、中峰 #9AB0AC、遠峰 #C2CECA，向上自然暈染融入米白）+ 底緣淡青暈染。
      - 淡青襯裙邊（v ∈ [0.02, 0.09]）：淡青灰綠 (150,174,170)。
      - 貼身中衣（[0.02,0.48]×[0.11,0.20]）：素白象牙絲 (232,227,218)。
      - 白長褲（[0.52,0.98]×[0.11,0.20]）：象牙米白 (236,231,222)。
    """
    import skirt as skmod
    z_top = float(shape.z_top)
    hem_z = float(skmod.HEM_Z)

    c_silk = _srgb2lin((238, 232, 226))       # 暖月白絲 #EEE8E2
    c_bodice = _srgb2lin((232, 227, 218))     # 中衣素白 #E8E3DA
    c_pants = _srgb2lin((236, 231, 222))      # 白長褲 #ECE7DE
    c_petti = _srgb2lin((148, 172, 168))      # 淡青襯裙邊 #94ACA8
    c_far = _srgb2lin((194, 206, 202))        # 遠峰 #C2CECA
    c_mid = _srgb2lin((154, 176, 172))        # 中峰 #9AB0AC
    c_near = _srgb2lin((117, 142, 140))       # 近山 #758E8C
    c_hem_wash = _srgb2lin((148, 170, 166))   # 底擺淡青暈染 #94AAA6

    u_1d = (np.arange(w, dtype=np.float64) + 0.5) / w
    v_1d = 1.0 - (np.arange(h, dtype=np.float64) + 0.5) / h
    U, V = np.meshgrid(u_1d, v_1d)

    albedo = np.broadcast_to(c_silk, (h, w, 3)).copy()
    height = np.zeros((h, w), dtype=np.float64)
    ao = np.ones((h, w), dtype=np.float64)
    rough = np.full((h, w), 0.56, dtype=np.float64)
    metal = np.zeros((h, w), dtype=np.float64)

    # ── 1) 主內裙區（v >= 0.21，上下略溢 0.01 防 mipmap 邊界滲色）──
    m_sk = V >= 0.205
    th_1d = u_1d * (2.0 * math.pi)
    z_sk = hem_z + (z_top - hem_z) * np.clip((V - 0.22) / 0.76, 0.0, 1.0)
    TH = np.broadcast_to(th_1d[None, :], (h, w))

    # 32 道直褶：褶峰 1、褶谷 0，越往下襬越深
    p_depth = np.clip((z_top - z_sk) / max(z_top - hem_z, 1e-4), 0.0, 1.0)
    pleat = (0.5 + 0.5 * np.cos(skmod.PLEATS * TH)) ** 1.10
    # 絲綢微織紋（經緯細紋，週期無縫）
    weave = (0.5 + 0.5 * np.sin(2.0 * math.pi * U * 260.0)) * 0.5 + (0.5 + 0.5 * np.sin(2.0 * math.pi * V * 180.0)) * 0.5
    silk_grain = 0.985 + 0.03 * weave

    # 山高包絡（第 065 項）：正面 θ=0 約 0.435、側面 ±π/2 約 0.410、背面 π 約 0.385
    z_env = 0.410 + 0.025 * np.cos(th_1d)
    # 額外於正面中心與兩側微托主峰，令正面開襟處與側面皆見層次豐富的山頭
    focus_front = np.exp(-((np.sin(0.5 * th_1d) / 0.22) ** 2))
    focus_side = np.exp(-((np.cos(th_1d) / 0.35) ** 2))
    focus_back = np.exp(-((np.cos(0.5 * th_1d) / 0.28) ** 2))

    # 三層疊嶂山形（皆為圓潤自然水墨山脊，不呈規則三角形）
    p_far = _soft_mountain_profile(th_1d, 3.2, seed + 1)
    p_mid = _soft_mountain_profile(th_1d + 0.55, 4.4, seed + 17)
    p_near = _soft_mountain_profile(th_1d - 0.40, 5.2, seed + 33)

    # 遠峰：高至 z_env（前 0.43、側 0.41、背 0.38），山谷落在 ~0.24
    r_far = 0.225 + (z_env - 0.225) * np.clip(0.18 + 0.76 * p_far + 0.14 * focus_front + 0.06 * focus_side, 0.0, 1.0)
    # 中峰：高至 ~0.34（前）、0.32（側）、0.30（背），錯開主峰位置
    r_mid = 0.165 + (z_env - 0.090 - 0.165) * np.clip(0.15 + 0.78 * p_mid + 0.12 * focus_side + 0.08 * focus_back, 0.0, 1.0)
    # 近山：高至 ~0.23（前）、0.21（側）、0.20（背），厚重青綠墨韻
    r_near = 0.120 + (z_env - 0.195 - 0.120) * np.clip(0.16 + 0.80 * p_near + 0.10 * focus_front, 0.0, 1.0)

    # 水墨皴擦與雲霧筆觸（只計算主裙下半部 z < 0.50 以節省時間）
    m_mtn = m_sk & (z_sk < 0.52)
    rows_mtn = np.nonzero(m_mtn.any(axis=1))[0]
    sk_col = np.broadcast_to(c_silk, (h, w, 3)).copy() * silk_grain[:, :, None]
    mtn_rough_add = np.zeros((h, w), dtype=np.float64)

    if len(rows_mtn):
        r0, r1 = int(rows_mtn[0]), int(rows_mtn[-1]) + 1
        zs = z_sk[r0:r1]
        ths = TH[r0:r1]
        # 皴擦雜訊（繞圈無縫）
        brush = ring_fbm(ths, zs, cycles=22.0, zfreq=26.0, octaves=3, seed=seed + 51)
        mist = 0.5 + 0.5 * ring_fbm(ths, zs, cycles=6.0, zfreq=9.0, octaves=3, seed=seed + 67)
        stroke = 0.86 + 0.24 * (0.5 + 0.5 * ring_fbm(ths, zs, cycles=48.0, zfreq=14.0, octaves=2, seed=seed + 83))

        # 由遠到近逐層暈染疊加（國畫青綠山水：山頭微濃、山腰雲霧略淡、向上融入米白）
        col_sub = sk_col[r0:r1].copy()

        # 層 1：遠峰 #C2CECA（極淡如煙嵐）
        rf = r_far[None, :] + 0.008 * brush
        in_far = smoothstep(rf + 0.026, rf - 0.016, zs)
        fade_far = 0.42 + 0.58 * np.exp(-np.clip(rf - zs, 0.0, None) / 0.11)
        w_far = np.clip(in_far * fade_far * (0.76 + 0.24 * mist) * stroke, 0.0, 0.92)
        col_sub = col_sub * (1.0 - w_far[:, :, None]) + c_far[None, None, :] * w_far[:, :, None]

        # 層 2：中峰 #9AB0AC（霧灰青）
        rm = r_mid[None, :] + 0.006 * brush
        in_mid = smoothstep(rm + 0.014, rm - 0.009, zs)
        # 山脊頂略濃、山腳融入煙霧再往下與近山相接
        fade_mid = 0.50 + 0.50 * np.exp(-np.clip(rm - zs, 0.0, None) / 0.085)
        w_mid = np.clip(in_mid * fade_mid * (0.80 + 0.20 * mist) * stroke, 0.0, 0.95)
        col_sub = col_sub * (1.0 - w_mid[:, :, None]) + c_mid[None, None, :] * w_mid[:, :, None]

        # 層 3：近山 #758E8C（較實灰青墨綠，帶細膩皴擦明暗）
        rn = r_near[None, :] + 0.0045 * brush
        in_near = smoothstep(rn + 0.009, rn - 0.006, zs)
        fade_near = 0.62 + 0.38 * np.exp(-np.clip(rn - zs, 0.0, None) / 0.070)
        w_near = np.clip(in_near * fade_near * (0.84 + 0.16 * stroke), 0.0, 0.96)
        col_sub = col_sub * (1.0 - w_near[:, :, None]) + c_near[None, None, :] * w_near[:, :, None]

        # 底擺淡青微暈染（z 0.095–0.125 柔和過渡到襯裙邊）
        hem_band = smoothstep(hem_z + 0.032, hem_z + 0.004, zs) * 0.35
        col_sub = col_sub * (1.0 - hem_band[:, :, None]) + c_hem_wash[None, None, :] * hem_band[:, :, None]

        sk_col[r0:r1] = col_sub
        mtn_rough_add[r0:r1] = 0.07 * np.maximum.reduce([w_far, w_mid, w_near])

    # 直褶柔和明暗（在平光下亦保留細膩布褶層次，且不影響主體米白色相）
    valley = 1.0 - pleat
    sk_col *= (1.0 - (0.035 + 0.055 * p_depth) * valley)[:, :, None]
    sk_ao = np.clip(1.0 - (0.07 + 0.13 * p_depth) * valley - 0.08 * smoothstep(z_top - 0.06, z_top, z_sk), 0.68, 1.0)
    sk_h = 0.00055 * p_depth * pleat + 0.00004 * weave
    sk_rough = 0.54 + mtn_rough_add + 0.04 * valley

    albedo[m_sk] = sk_col[m_sk]
    ao[m_sk] = sk_ao[m_sk]
    height[m_sk] = sk_h[m_sk]
    rough[m_sk] = sk_rough[m_sk]

    # ── 2) 淡青襯裙邊（v < 0.10）──
    m_pet = V < 0.105
    pet_col = c_petti[None, None, :] * (0.97 + 0.04 * weave[:, :, None]) * (1.0 - 0.06 * valley[:, :, None])
    albedo[m_pet] = pet_col[m_pet]
    ao[m_pet] = (0.94 - 0.08 * valley)[m_pet]
    height[m_pet] = (0.00025 * pleat + 0.00004 * weave)[m_pet]
    rough[m_pet] = 0.56

    # ── 3) 中衣（左）與白長褲（右）（0.105 <= v < 0.205）──
    m_midband = (V >= 0.105) & (V < 0.205)
    m_bod = m_midband & (U < 0.50)
    m_pan = m_midband & (U >= 0.50)
    albedo[m_bod] = (c_bodice[None, None, :] * silk_grain[:, :, None])[m_bod]
    rough[m_bod] = 0.58
    ao[m_bod] = 0.96
    height[m_bod] = (0.00004 * weave)[m_bod]

    albedo[m_pan] = (c_pants[None, None, :] * silk_grain[:, :, None])[m_pan]
    rough[m_pan] = 0.62
    ao[m_pan] = 0.95
    height[m_pan] = (0.00004 * weave)[m_pan]

    # 法線圖：主裙圓周約 1.45 m，高度約 0.96 m
    nrm = _height_to_normal(height, du=1.45 / w, dv=1.25 / h, wrap_x=True)
    arm = np.stack([np.clip(ao, 0.0, 1.0), np.clip(rough, 0.0, 1.0), metal], axis=-1)

    out.mkdir(parents=True, exist_ok=True)
    paths = {k: out / f'inner_{k}.png' for k in ('albedo', 'normal', 'arm')}
    kit.save_png(albedo, paths['albedo'], srgb=True)
    kit.save_png(nrm, paths['normal'])
    kit.save_png(arm, paths['arm'])
    return paths


# 外紗圖集 UV 區塊常數（2048×1024）
_GAUZE_UX0, _GAUZE_UX_SPAN = -0.68, 1.36
_GAUZE_UZ0, _GAUZE_UZ_SPAN = 0.56, 0.86
_GAUZE_LAYER_U = {1: (0.015, 0.315), 2: (0.350, 0.650), 3: (0.685, 0.985)}
_GAUZE_LAYER_V = (0.020, 0.480)


def _layer_uv_axes(P3: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """求紗擺 (nr, nc, 3) 網格的正規化弧長參數 col_t (nc,) 與 row_t (nr,)，令邊緣對齊像素且紋素均勻"""
    nr, nc, _ = P3.shape
    rmid = nr // 2
    ds_c = np.linalg.norm(np.diff(P3[rmid], axis=0), axis=1)
    cs = np.concatenate([[0.0], np.cumsum(ds_c)])
    col_t = cs / max(float(cs[-1]), 1e-6)

    # 每列到下襬（最後一列）的弧長平均，1 = 腰頭、0 = 下襬
    ds_r = np.linalg.norm(np.diff(P3, axis=0), axis=2).mean(axis=1)
    rs = np.concatenate([[0.0], np.cumsum(ds_r)])
    row_t = 1.0 - rs / max(float(rs[-1]), 1e-6)
    return col_t, row_t


def layout_gauze_uvs(res) -> None:
    """
    將外紗（上身廣袖＋3 層斜尖紗擺）UV 規整至 2048×1024 非重疊圖集（必須在 attire.collar 之後呼叫）：
      - 上身前片：[0.01, 0.49] × [0.51, 0.99]
      - 上身後片：[0.51, 0.99] × [0.51, 0.99]
      - 3 層紗擺（各自獨立矩形，下襬與前 V 開襟邊嚴格對齊像素軸線，4–5 mm 金邊零鋸齒）：
        層 1 [0.015, 0.315]、層 2 [0.350, 0.650]、層 3 [0.685, 0.985]，v ∈ [0.02, 0.48]
    """
    me = res.obj.data
    uv = np.zeros(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    fl = res.face_layer
    P = np.array([v.co for v in me.vertices], dtype=np.float64)

    # 先預先算好 3 層紗擺的頂點 (u, v)
    layer_uv_map: dict[int, tuple[int, np.ndarray, np.ndarray]] = {}
    for k, ly in enumerate(res.meta['layers'], start=1):
        s, nr, nc = int(ly['start']), int(ly['nr']), int(ly['nc'])
        P3 = P[s:s + nr * nc].reshape(nr, nc, 3)
        col_t, row_t = _layer_uv_axes(P3)
        u0, u1 = _GAUZE_LAYER_U[k]
        v0, v1 = _GAUZE_LAYER_V
        uu = u0 + (u1 - u0) * col_t
        vv = v0 + (v1 - v0) * row_t
        layer_uv_map[k] = (s, uu, vv)

    for fi, poly in enumerate(me.polygons):
        k = int(fl[fi])
        if k == 0:
            for li in poly.loop_indices:
                u_raw, v_raw = float(uv[li, 0]), float(uv[li, 1])
                is_back = u_raw > 0.75
                px = (u_raw - 1.5) if is_back else u_raw
                u_n = np.clip((px - _GAUZE_UX0) / _GAUZE_UX_SPAN, 0.0, 1.0)
                v_n = np.clip((v_raw - _GAUZE_UZ0) / _GAUZE_UZ_SPAN, 0.0, 1.0)
                uv[li, 0] = (0.51 if is_back else 0.01) + 0.48 * u_n
                uv[li, 1] = 0.51 + 0.48 * v_n
        else:
            s, uu, vv = layer_uv_map[k]
            nc = int(res.meta['layers'][k - 1]['nc'])
            for li in poly.loop_indices:
                vi = me.loops[li].vertex_index - s
                r, c = divmod(vi, nc)
                uv[li, 0] = uu[c]
                uv[li, 1] = vv[r]

    me.uv_layers[0].data.foreach_set('uv', uv.ravel())


def texture_gauze(res, spr, out: Path, w: int = 2048, h: int = 1024) -> dict[str, Path]:
    """
    程序化繪製外紗圖集（2048×1024 RGBA）：
      - 白紗底色 (246,244,240)，紗擺向下漸變至極淡霧青白 #CFD7D3（第 075 項）；
      - Alpha：身片／紗擺約 0.44–0.50、廣袖略透約 0.40（清晰透出膚色）；
      - 所有外緣（領口、廣袖口、3 層紗擺斜下襬與倒 V 前開襟邊）皆有約 4.8 mm 幼金滾邊
        (205,172,105)，金邊 alpha ≈ 0.96、金屬度 0.85、微浮雕法線。
    """
    import gauze as gmod
    c_white = _srgb2lin((246, 244, 240))    # 白紗 #F6F4F0
    c_mist = _srgb2lin((207, 215, 211))     # 下擺霧青白 #CFD7D3
    c_gold = _srgb2lin((205, 172, 105))     # 香檳金滾邊 #CDAC69

    u_1d = (np.arange(w, dtype=np.float64) + 0.5) / w
    v_1d = 1.0 - (np.arange(h, dtype=np.float64) + 0.5) / h
    U, V = np.meshgrid(u_1d, v_1d)

    albedo = np.broadcast_to(c_white, (h, w, 3)).copy()
    alpha = np.full((h, w), 0.46, dtype=np.float64)
    gold = np.zeros((h, w), dtype=np.float64)
    height = np.zeros((h, w), dtype=np.float64)
    rough = np.full((h, w), 0.46, dtype=np.float64)
    ao = np.full((h, w), 0.96, dtype=np.float64)
    valid = np.zeros((h, w), dtype=bool)

    # 細薄歐根紗經緯微網紋
    weave_u = np.sin(2.0 * math.pi * U * 380.0)
    weave_v = np.sin(2.0 * math.pi * V * 240.0)
    weave = 0.5 + 0.25 * weave_u + 0.25 * weave_v
    height += 0.00003 * weave

    # ── 1) 上半部（v >= 0.50）：前片（左）與後片（右）──
    def paint_upper_panel(is_back: bool) -> None:
        u0, u1 = (0.51, 0.99) if is_back else (0.01, 0.49)
        v0, v1 = 0.51, 0.99
        c0, c1 = int(math.floor(u0 * w)), int(math.ceil(u1 * w))
        r0, r1 = int(math.floor((1.0 - v1) * h)), int(math.ceil((1.0 - v0) * h))
        pw, ph = c1 - c0, r1 - r0
        px_1d = _GAUZE_UX0 + ((np.arange(pw) + 0.5) / pw) * _GAUZE_UX_SPAN
        pz_1d = _GAUZE_UZ0 + (1.0 - (np.arange(ph) + 0.5) / ph) * _GAUZE_UZ_SPAN
        PX, PZ = np.meshgrid(px_1d, pz_1d)

        # 用 2D 紙樣多邊形計算領口與袖口邊緣的精確歐氏距離（公尺）
        segs = gmod.gauze_segments(spr, not is_back)
        trim_img = Image.new('L', (pw, ph), 0)
        dr = ImageDraw.Draw(trim_img)

        def to_local_px(pts: np.ndarray) -> list[tuple[float, float]]:
            xs = (pts[:, 0] - _GAUZE_UX0) / _GAUZE_UX_SPAN * pw
            ys = (1.0 - (pts[:, 1] - _GAUZE_UZ0) / _GAUZE_UZ_SPAN) * ph
            return [(float(x), float(y)) for x, y in zip(xs, ys)]

        for sg in segs:
            if sg.name.startswith(('cuff', 'neck')):
                pts = garment.catmull(sg.ctrl, 0.002)
                dr.line(to_local_px(pts), fill=255, width=1)
        # 水平與垂直每像素公尺數（接近等比，用 sampling 算精確歐氏距離）
        sx_m = _GAUZE_UX_SPAN / pw
        sy_m = _GAUZE_UZ_SPAN / ph
        d_edge = ndimage.distance_transform_edt(np.asarray(trim_img) == 0, sampling=(sy_m, sx_m))
        g_mask = smoothstep(0.0054, 0.0040, d_edge)

        # 廣袖（|px| > 0.20）略透（alpha ≈ 0.40）讓手臂膚色清晰透出；胸背約 0.48
        sl_t = smoothstep(0.18, 0.28, np.abs(PX))
        a_panel = 0.48 - 0.08 * sl_t + 0.025 * (weave[r0:r1, c0:c1] - 0.5)
        # 廣袖最下垂處微微泛極淡霧青呼應裙擺（極輕微 12%）
        mist_t = smoothstep(0.95, 0.65, PZ) * sl_t * 0.14
        col_panel = c_white[None, None, :] * (1.0 - mist_t[:, :, None]) + c_mist[None, None, :] * mist_t[:, :, None]

        albedo[r0:r1, c0:c1] = col_panel
        alpha[r0:r1, c0:c1] = a_panel
        gold[r0:r1, c0:c1] = np.maximum(gold[r0:r1, c0:c1], g_mask)
        valid[r0:r1, c0:c1] = True

    paint_upper_panel(False)
    paint_upper_panel(True)

    # ── 2) 下半部（v < 0.50）：3 層斜尖紗擺 ──
    P = np.array([v.co for v in res.obj.data.vertices], dtype=np.float64)
    v0_l, v1_l = _GAUZE_LAYER_V
    r0_l, r1_l = int(math.floor((1.0 - v1_l) * h)), int(math.ceil((1.0 - v0_l) * h))
    ph_l = r1_l - r0_l
    vt_1d = 1.0 - (np.arange(ph_l) + 0.5) / ph_l   # 1 = 腰頭、0 = 下襬

    for k, ly in enumerate(res.meta['layers'], start=1):
        s, nr, nc = int(ly['start']), int(ly['nr']), int(ly['nc'])
        P3 = P[s:s + nr * nc].reshape(nr, nc, 3)
        col_t, row_t = _layer_uv_axes(P3)
        u0_l, u1_l = _GAUZE_LAYER_U[k]
        c0_l, c1_l = int(math.floor(u0_l * w)), int(math.ceil(u1_l * w))
        pw_l = c1_l - c0_l
        ut_1d = (np.arange(pw_l) + 0.5) / pw_l

        # 計算每個網格點到下襬、左前襟、右前襟的真實 3D 弧長（公尺），再雙線性內插至像素格
        d_hem = np.zeros((nr, nc), dtype=np.float64)
        for r in range(nr - 2, -1, -1):
            d_hem[r] = d_hem[r + 1] + np.linalg.norm(P3[r] - P3[r + 1], axis=1)
        d_left = np.zeros((nr, nc), dtype=np.float64)
        for c in range(1, nc):
            d_left[:, c] = d_left[:, c - 1] + np.linalg.norm(P3[:, c] - P3[:, c - 1], axis=1)
        d_right = np.zeros((nr, nc), dtype=np.float64)
        for c in range(nc - 2, -1, -1):
            d_right[:, c] = d_right[:, c + 1] + np.linalg.norm(P3[:, c] - P3[:, c + 1], axis=1)

        # row_t 由 1 遞減至 0，反轉為遞增以便 np.interp 雙線性內插
        rt_asc = row_t[::-1]
        Z_asc = P3[::-1, :, 2]
        dh_asc = d_hem[::-1, :]
        dl_asc = d_left[::-1, :]
        dr_asc = d_right[::-1, :]

        # 先沿欄內插到 pw_l，再沿列內插到 ph_l
        def interp_grid(G_asc: np.ndarray) -> np.ndarray:
            tmp = np.empty((nr, pw_l), dtype=np.float64)
            for r in range(nr):
                tmp[r] = np.interp(ut_1d, col_t, G_asc[r])
            out_g = np.empty((ph_l, pw_l), dtype=np.float64)
            for c in range(pw_l):
                out_g[:, c] = np.interp(vt_1d, rt_asc, tmp[:, c])
            return out_g

        Z_px = interp_grid(Z_asc)
        d_edge = np.minimum(interp_grid(dh_asc), np.minimum(interp_grid(dl_asc), interp_grid(dr_asc)))
        # 4.8 mm 幼金滾邊（像素對齊邊界，銳利清晰無鋸齒）
        g_mask = smoothstep(0.0054, 0.0040, d_edge)

        # 色彩漸變（第 075 項）：上段乳白象牙 #F6F4F0 → 向下漸變至極淡霧青白 #CFD7D3
        grad_t = smoothstep(0.86, 0.28, Z_px)
        col_ly = c_white[None, None, :] * (1.0 - grad_t[:, :, None]) + c_mist[None, None, :] * grad_t[:, :, None]
        # 紗擺透明度：腰下約 0.49、向下擺漸透至 0.43，保留層次又不掩蓋內裙遠山
        a_ly = 0.43 + 0.06 * smoothstep(0.45, 0.98, Z_px) + 0.02 * (weave[r0_l:r1_l, c0_l:c1_l] - 0.5)

        albedo[r0_l:r1_l, c0_l:c1_l] = col_ly
        alpha[r0_l:r1_l, c0_l:c1_l] = a_ly
        gold[r0_l:r1_l, c0_l:c1_l] = np.maximum(gold[r0_l:r1_l, c0_l:c1_l], g_mask)
        valid[r0_l:r1_l, c0_l:c1_l] = True

    # 合成金邊：顏色、近不透明 alpha≈0.96、粗糙度 0.30、金屬度 0.85、浮起 0.35 mm
    stitch = 0.5 + 0.5 * np.sin(2.0 * math.pi * (U + V) * 420.0)
    albedo = albedo * (1.0 - gold[:, :, None]) + c_gold[None, None, :] * gold[:, :, None]
    alpha = alpha * (1.0 - gold) + 0.96 * gold
    rough = rough * (1.0 - gold) + 0.30 * gold
    metal = 0.85 * gold
    height += gold * (0.00032 + 0.00008 * stitch)

    # 對 UV 島外做像素外擴，杜絕 mipmap 滲色黑邊
    albedo = dilate(albedo, valid)
    alpha = dilate(alpha, valid)
    rough = dilate(rough, valid)
    metal = dilate(metal, valid)
    ao = dilate(ao, valid)
    height = dilate(height, valid)

    nrm = _height_to_normal(height, du=2.8 / w, dv=1.8 / h, wrap_x=False)
    arm = np.stack([np.clip(ao, 0.0, 1.0), np.clip(rough, 0.0, 1.0), np.clip(metal, 0.0, 1.0)], axis=-1)

    out.mkdir(parents=True, exist_ok=True)
    paths = {k: out / f'gauze_{k}.png' for k in ('albedo', 'normal', 'arm')}
    _save_rgba_srgb(albedo, alpha, paths['albedo'])
    kit.save_png(nrm, paths['normal'])
    kit.save_png(arm, paths['arm'])
    return paths


def layout_boots_uv(boots: bpy.types.Object) -> None:
    """為布靴建立按高度展開的簡易 UV（v = z / 0.15），供鞋面象牙白與鞋底分色"""
    me = boots.data
    if not me.uv_layers:
        me.uv_layers.new(name='UVMap')
    P = np.array([v.co for v in me.vertices], dtype=np.float64)
    uv = np.zeros((len(me.loops), 2), dtype=np.float32)
    for li, lp in enumerate(me.loops):
        p = P[lp.vertex_index]
        u = 0.5 + 0.45 * math.atan2(p[0], -p[1]) / math.pi
        v = float(np.clip(p[2] / 0.15, 0.0, 1.0))
        uv[li] = (u, v)
    me.uv_layers[0].data.foreach_set('uv', uv.ravel())


def texture_boots(out: Path, size: int = 128) -> dict[str, Path]:
    """
    象牙米白布靴程序化貼圖（R4a-2 過渡配色，刺繡與鞋頭形狀留待 R4d）：
      - 鞋面（z ≥ 0.015）：象牙米白緞 #ECE7DE
      - 鞋底（z < 0.015）：千層底米白 #DDD6CA
    """
    c_upper = _srgb2lin((236, 231, 222))   # #ECE7DE
    c_sole = _srgb2lin((221, 214, 202))    # #DDD6CA
    v_1d = 1.0 - (np.arange(size, dtype=np.float64) + 0.5) / size
    z = v_1d[:, None] * 0.15
    is_upper = smoothstep(0.014, 0.017, z)
    seam = np.exp(-(((z - 0.0155) / 0.0018) ** 2))

    albedo = np.broadcast_to(c_sole, (size, size, 3)).copy()
    albedo = albedo * (1.0 - is_upper[:, :, None]) + c_upper[None, None, :] * is_upper[:, :, None]
    albedo *= (1.0 - 0.08 * seam)[:, :, None]
    ao = np.broadcast_to(0.95 - 0.14 * seam, (size, size)).copy()
    rough = np.broadcast_to(0.76 * (1.0 - is_upper) + 0.52 * is_upper, (size, size)).copy()
    metal = np.zeros((size, size), dtype=np.float64)
    arm = np.stack([ao, rough, metal], axis=-1)

    out.mkdir(parents=True, exist_ok=True)
    paths = {k: out / f'boots_{k}.png' for k in ('albedo', 'arm')}
    kit.save_png(albedo, paths['albedo'], srgb=True)
    kit.save_png(arm, paths['arm'])
    return paths
