"""
主角眼睛與睫毛（全部程序化自製）。

眼球：
  UV 球（48×32）極點轉到正前方；UV 用「方位等距投影」——離視軸角 α、方位角 φ →
  uv = 0.5 + 0.5·(α/π)·(cos φ, sin φ)。虹膜、瞳孔都是 uv 中心附近的正圓，沒有極點扭曲與接縫；
  背面極點落在外圓（看不到）。貼圖直接在 (α, φ) 上計算，不必光柵化。
  虹膜：暖棕底、瞳孔邊褶、領狀環（鋸齒狀）、放射纖維、隱窩、深色角膜緣環；鞏膜偏暖白、眼角微紅、細血絲。
  AO 由眼瞼（身體）與睫毛烘焙：上眼瞼在眼白投下的陰影是「活的眼睛」的關鍵。
睫毛：
  沿用 MakeHuman CC0 睫毛輔助網格的四邊形格（根部貼着眼瞼緣、向外捲翹）作為髮片，往外延長 1.45 倍；
  貼圖逐根繪製：外眼角較長、上睫成簇（甜美娃娃感）、下睫稀疏短細。
"""
from __future__ import annotations

import math
from pathlib import Path

import bpy
import numpy as np
from PIL import Image, ImageDraw

import kit
import mhdata
from fabric import fbm3, smoothstep, vnoise3
from skin import lash_grid, lin

EYE_TEX = 1024
LASH_W, LASH_H = 1024, 1024
IRIS = 0.50            # 虹膜角半徑（rad）：與上眼瞼微壓配合，令虹膜頂約 15% 被上眼瞼自然遮住
PUPIL = 0.34           # 瞳孔半徑／虹膜半徑

SCLERA = lin((222, 214, 206))
SCLERA_PINK = lin((214, 160, 152))
VEIN = lin((170, 60, 58))
IRIS_IN = lin((82, 46, 26))       # 瞳孔側：暖栗棕
IRIS_OUT = lin((44, 24, 15))      # 外圈：暖深棕（柔和過渡，唔一刀切）
COLLARETTE = lin((104, 62, 32))   # 領狀柔暈：暖琥珀棕
LIMBUS = lin((18, 11, 9))         # 角膜緣柔環：深炭棕
LASH = lin((14, 11, 10))


# ───────────────────────── 眼球 ─────────────────────────

def eyeball(arm: bpy.types.Object, side: str, c: np.ndarray, r: float) -> bpy.types.Object:
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32, radius=r, location=tuple(c))
    o = bpy.context.active_object
    o.name = f'Eye_{side}'
    # 極軸 z 轉成 −y（視線朝前）
    o.rotation_euler = (math.pi / 2, 0, 0)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    me = o.data
    for uvl in list(me.uv_layers):
        me.uv_layers.remove(uvl)
    uv = me.uv_layers.new(name='UVMap')
    V = np.array([v.co for v in me.vertices])          # 物件原點 = 眼球中心，頂點已是相對座標
    d = V / np.linalg.norm(V, axis=1, keepdims=True)
    alpha = np.arccos(np.clip(-d[:, 1], -1, 1))
    # 右眼左右鏡像：兩眼的內眼角都落在 uv 同一側，共用一張貼圖與 AO
    phi = np.arctan2(d[:, 2], d[:, 0] if side == 'l' else -d[:, 0])
    for p in me.polygons:
        p.use_smooth = True
        vs = list(p.vertices)
        # 背面極點的方位角不定：取同一面其他頂點的平均方位
        good = [i for i in vs if alpha[i] < math.pi - 1e-4]
        ph_avg = math.atan2(np.mean(np.sin(phi[good])), np.mean(np.cos(phi[good]))) if good else 0.0
        for li, vi in zip(p.loop_indices, vs):
            ph = phi[vi] if alpha[vi] < math.pi - 1e-4 else ph_avg
            rho = 0.5 * alpha[vi] / math.pi
            uv.data[li].uv = (0.5 + rho * math.cos(ph), 0.5 + rho * math.sin(ph))
    vg = o.vertex_groups.new(name='Head')
    vg.add(list(range(len(me.vertices))), 1.0, 'REPLACE')
    o.parent = arm
    m = o.modifiers.new('rig', 'ARMATURE')
    m.object = arm
    return o


def paint_eye(size: int = EYE_TEX, seed: int = 5) -> tuple[np.ndarray, np.ndarray]:
    """回傳 albedo（線性）與粗糙度；uv 平面直接換算 (α, φ)"""
    v, u = np.mgrid[0:size, 0:size]
    uu = (u + 0.5) / size - 0.5
    vv = 0.5 - (v + 0.5) / size          # 第 0 列在上 = uv 的 v=1
    rho = np.hypot(uu, vv) * 2
    alpha = rho * math.pi
    phi = np.arctan2(vv, uu)
    cx, cy = np.cos(phi), np.sin(phi)
    r = alpha / IRIS                     # 虹膜內 0..1
    zero = np.zeros_like(r)

    # 鞏膜：暖白；左右眼角（φ≈0、π）外側泛紅；細血絲（稜線雜訊）
    col = np.ones(r.shape + (3,)) * SCLERA
    corner = np.abs(cx) ** 3 * smoothstep(0.75, 1.35, alpha)
    col = col * (1 - 0.45 * corner[..., None]) + SCLERA_PINK * 0.45 * corner[..., None]
    vein_n = 1 - np.abs(fbm3(cx * 6 + alpha * 3, cy * 6, alpha * 4, 4, seed))
    veins = smoothstep(0.93, 0.985, vein_n) * corner
    col = col * (1 - 0.35 * veins[..., None]) + VEIN * 0.35 * veins[..., None]
    col *= (1 - 0.35 * smoothstep(1.6, 2.2, alpha))[..., None]          # 背面變暗（看不到，免得穿幫時發亮）

    # 虹膜：寬幅連續暖棕漸變＋多頻放射狀纖維絲＋柔和領狀暈與羽化角膜緣（去貼紙一刀切感）
    wav = 0.04 * vnoise3(cx * 7, cy * 7, zero, seed + 1) + 0.018 * vnoise3(cx * 23, cy * 23, zero, seed + 6)
    collar = PUPIL + 0.24 + wav
    fib = fbm3(cx * 2.5, cy * 2.5, zero + 0.5, 2, seed + 2)
    # 沿半徑拉長的放射狀纖維（r 頻率低、角度頻率高，呈現自然虹膜絲線）
    f1 = 0.5 + 0.5 * vnoise3(cx * 36, cy * 36, r * 0.7 + 0.4 * fib, seed + 3)
    f2 = 0.5 + 0.5 * vnoise3(cx * 84, cy * 84, r * 1.1, seed + 4)
    f3 = 0.5 + 0.5 * vnoise3(cx * 160, cy * 160, r * 1.6, seed + 7)
    radial = 0.48 * f1 + 0.34 * f2 + 0.18 * f3
    # 寬幅柔和內外過渡（取代尖銳齒環跳階）
    t = smoothstep(PUPIL + 0.04, 0.88, r + 0.07 * wav)
    ic = IRIS_IN * (1 - t[..., None]) + IRIS_OUT * t[..., None]
    ic = ic * (0.56 + 0.92 * radial[..., None])
    ring = np.exp(-((r - collar) / 0.11) ** 2) * (0.45 + 0.55 * radial)
    ic = ic * (1 - 0.24 * ring[..., None]) + COLLARETTE * 0.24 * ring[..., None]
    crypt = smoothstep(0.60, 0.82, 0.5 + 0.5 * vnoise3(cx * 16, cy * 16, r * 2.5, seed + 5)) * smoothstep(PUPIL + 0.08, 0.55, r) * (1 - smoothstep(0.72, 0.92, r))
    ic *= (1 - 0.35 * crypt)[..., None]
    ruff = np.exp(-((r - PUPIL - 0.025) / 0.03) ** 2)
    ic *= (1 - 0.35 * ruff)[..., None]
    # 柔和羽化的角膜緣深環
    limb = smoothstep(0.68, 1.02, r)
    ic = ic * (1 - 0.68 * limb[..., None]) + LIMBUS * 0.68 * limb[..., None]
    a_iris = 1 - smoothstep(0.94, 1.08, r)
    col = col * (1 - a_iris[..., None]) + ic * a_iris[..., None]
    pupil = 1 - smoothstep(PUPIL - 0.018, PUPIL + 0.018, r)
    col = col * (1 - pupil[..., None]) + 0.004 * pupil[..., None]
    # 上眼瞼在眼球頂部投下的柔和陰影（增強立體層次與眼神深邃感，同時保留下半虹膜溫潤通透）
    up_dir = np.where(rho > 1e-6, vv / np.maximum(rho, 1e-6), 0.0)
    top_sh = smoothstep(-0.08, 0.62, up_dir) * smoothstep(0.06, 0.32, rho) * (1 - smoothstep(1.3, 2.0, alpha))
    col *= (1 - 0.36 * top_sh)[..., None]
    rough = np.where(r < 1.05, 0.02, 0.08) + 0.0 * r
    return np.clip(col, 0, 1), rough


def eye_textures(eyes: list[bpy.types.Object], occluders: list[bpy.types.Object], out: Path) -> dict[str, Path]:
    """兩眼共用一張貼圖；AO 取兩眼平均（左右鏡像相近）"""
    albedo, rough = paint_eye()
    scn = bpy.context.scene
    hidden = []
    for o in scn.objects:
        if o.type == 'MESH' and o not in eyes and o not in occluders and not o.hide_render:
            o.hide_render = True
            hidden.append(o)
    if scn.world is None:
        scn.world = bpy.data.worlds.new('World')
    scn.world.light_settings.distance = 0.02
    aos = []
    for e in eyes:
        if e.active_material is None:
            m = bpy.data.materials.new(e.name + '_bake')
            m.use_nodes = True
            e.data.materials.append(m)
        aos.append(kit.bake(e, None, 'AO', EYE_TEX, samples=128)[:, :, 0])
    for o in hidden:
        o.hide_render = False
    ao = np.mean(aos, axis=0)
    out.mkdir(parents=True, exist_ok=True)
    paths = {'albedo': out / 'eye_albedo.png', 'arm': out / 'eye_arm.png'}
    kit.save_png(albedo, paths['albedo'], srgb=True)
    kit.save_png(np.stack([ao, rough, np.zeros_like(rough)], -1), paths['arm'])
    return paths


# ───────────────────────── 睫毛 ─────────────────────────

LASH_EXTEND = 1.45     # 髮片自根部往外延長的倍數


def lash_cards(arm: bpy.types.Object, base: mhdata.BaseMesh, verts: np.ndarray, body: bpy.types.Object) -> bpy.types.Object:
    """四片睫毛（左右 × 上下）合成一個物件；上睫 uv 用上半張貼圖、下睫用下半張"""
    V, F, UV = [], [], []
    for side in ('l', 'r'):
        for grp, v0, v1 in ((f'helper-{side}-eyelashes-2', 0.5, 1.0), (f'helper-{side}-eyelashes-1', 0.0, 0.5)):
            G = lash_grid(base, verts, grp, body)               # (R, C, 3)
            G = G[0][None] + (G - G[0][None]) * LASH_EXTEND
            R, C = G.shape[:2]
            off = len(V)
            V += [tuple(p) for p in G.reshape(-1, 3)]
            for i in range(R - 1):
                for j in range(C - 1):
                    a = off + i * C + j
                    quad = [a, a + 1, a + C + 1, a + C]
                    F.append(quad)
                    UV.append([(j / (C - 1), v0 + (v1 - v0) * (ii / (R - 1)))
                               for ii, j in ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))])
    me = bpy.data.meshes.new('Lashes')
    me.from_pydata(V, [], F)
    uv = me.uv_layers.new(name='UVMap')
    uv.data.foreach_set('uv', np.asarray(UV, np.float32).ravel())
    me.update()
    for p in me.polygons:
        p.use_smooth = True
    o = kit.link(bpy.data.objects.new('Lashes', me))
    vg = o.vertex_groups.new(name='Head')
    vg.add(list(range(len(me.vertices))), 1.0, 'REPLACE')
    o.parent = arm
    m = o.modifiers.new('rig', 'ARMATURE')
    m.object = arm
    return o


def paint_lashes(seed: int = 3) -> np.ndarray:
    """RGBA（線性色 + 覆蓋率）。上半 = 上睫（v 0.5..1），下半 = 下睫；u 0 = 內眼角"""
    rng = np.random.default_rng(seed)
    ss = 2
    W, H = LASH_W * ss, LASH_H * ss
    img = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(img)

    def strand(u0: float, length: float, lean: float, curl: float, width: float, v_base: float, v_span: float, val: int) -> None:
        # 由根（v_base）往外，u 向 lean 偏、末端再彎 curl；寬度由根到梢線性收尖
        n = 10
        pts = []
        for k in range(n + 1):
            t = k / n
            u = u0 + lean * t + curl * t * t
            v = v_base + v_span * length * t
            pts.append((u * W, (1 - v) * H, width * (1 - 0.85 * t)))
        for k in range(n):
            x0, y0, w0 = pts[k]
            x1, y1, _ = pts[k + 1]
            d.line([(x0, y0), (x1, y1)], fill=val, width=max(1, int(round(w0 * ss))))

    # 上睫：成簇（每簇 3–5 根梢端靠攏）
    u = 0.02
    while u < 0.985:
        k = int(rng.integers(3, 6))
        tip_u = u + rng.normal(0, 0.004)
        for _ in range(k):
            u0 = u + rng.uniform(-0.008, 0.008)
            outer = smoothstep(0.0, 1.0, u0)
            length = (0.42 + 0.50 * outer ** 0.8 - 0.12 * smoothstep(0.92, 1.0, u0)) * rng.uniform(0.85, 1.05)
            lean = (tip_u - u0) * 0.8 + 0.06 * (u0 - 0.35) + rng.normal(0, 0.004)
            strand(u0, length, lean, 0.015 * (u0 - 0.3), rng.uniform(2.6, 3.6), 0.5, 0.5, int(rng.uniform(200, 255)))
        u += rng.uniform(0.016, 0.026)
    # 下睫：疏、短、細，外側較明顯
    for _ in range(46):
        u0 = rng.uniform(0.12, 0.97)
        outer = smoothstep(0.1, 1.0, u0)
        length = (0.25 + 0.35 * outer) * rng.uniform(0.8, 1.1)
        strand(u0, length, 0.04 * (u0 - 0.4) + rng.normal(0, 0.006), 0.0, rng.uniform(1.6, 2.3), 0.0, 0.5, int(rng.uniform(150, 230)))
    a = np.asarray(img.resize((LASH_W, LASH_H), Image.BOX), np.float32) / 255
    rgba = np.zeros((LASH_H, LASH_W, 4), np.float32)
    rgba[..., :3] = LASH
    rgba[..., 3] = a
    return rgba


def lash_texture(out: Path) -> Path:
    rgba = paint_lashes()
    srgb = np.where(rgba[..., :3] <= 0.0031308, rgba[..., :3] * 12.92, 1.055 * np.power(rgba[..., :3], 1 / 2.4) - 0.055)
    a = np.concatenate([srgb, rgba[..., 3:]], -1)
    out.mkdir(parents=True, exist_ok=True)
    p = out / 'lash_albedo.png'
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA').save(p)
    return p
