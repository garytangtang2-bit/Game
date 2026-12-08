"""
主角頭髮程序化生成（R3a）：
  - 動態量度頭部與軀幹表面（完全由 body / arm / info 推算，不寫死座標，相容臉形修改）
  - 程序化 2048² 髮絲圖集（4 條 UV 區域：粗束、中束、細束、空氣碎髮），輸出 albedo（含 alpha）、normal、flow、arm
  - 部件：頭皮底層、上半梳起髮流、高髻、長直後髮（多層厚度與髮尾層次）、空氣瀏海、兩側鬢髮、白玉簪、紅髮帶（蝴蝶結＋雙長尾）
  - 全部物件 parent 到 arm，加 ARMATURE 修改器，權重暫綁 Head 骨（R3b 再接彈簧鏈）

座標慣例：Z 向上、公尺、+x = 角色左邊、−y = 角色前面。
"""
from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image

import kit

# ───────────────────────── 顏色與貼圖常數 ─────────────────────────

ATLAS_SIZE = 2048
# 四條髮片 UV 區域（沿 U 均分，兩側保留安全留白避免 mipmap 滲色）
STRIP_DENSE = (0.008, 0.242)   # 0：粗束（基底覆蓋、內層長髮、高髻主體）
STRIP_MEDIUM = (0.258, 0.492)  # 1：中束（中層／表層流動髮束、上半梳流）
STRIP_FINE = (0.508, 0.742)    # 2：細束（鬢髮、額角碎束、外緣層次）
STRIP_WISPY = (0.758, 0.992)   # 3：碎髮／空氣瀏海（稀薄透膚、飛絲）

# 髮色（sRGB 0..1 範圍）：深棕黑，避免純黑死黑或過亮泛灰
HAIR_DARK_SRGB = np.array([0.032, 0.024, 0.020], dtype=np.float32)
HAIR_MID_SRGB = np.array([0.068, 0.050, 0.040], dtype=np.float32)
HAIR_HIGH_SRGB = np.array([0.115, 0.082, 0.064], dtype=np.float32)

# 紅髮帶顏色：朱紅 sRGB (196, 58, 42) → 線性 RGB（預覽與遊戲材質共用，避免偏粉紅）
RIBBON_SRGB: tuple[int, int, int] = (196, 58, 42)
RIBBON_LINEAR: tuple[float, float, float] = tuple(
    round((c / 255.0) / 12.92 if (c / 255.0) <= 0.04045 else (((c / 255.0) + 0.055) / 1.055) ** 2.4, 4)
    for c in RIBBON_SRGB
)  # (0.552, 0.0423, 0.0232)


def _smoothstep(a: float, b: float, x: np.ndarray | float) -> np.ndarray | float:
    t = np.clip((x - a) / (b - a + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


# ───────────────────────── 程序化髮絲圖集 ─────────────────────────

def _render_strip(w: int, h: int, cfg: dict, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    在寬 w × 高 h 畫布內繪製單條髮束貼圖：
      - 第 0 列（v=1）為髮根，第 h-1 列（v=0）為髮尾
      - 逐根解析計算光滑抗鋸齒覆蓋率、圓柱截面法線、走向切線與深度遮蔽
    回傳：(rgba_srgb, normal_rgb, flow_rgb, arm_rgb)，皆為 float32 [0, 1]。
    """
    n_strands = cfg['count']
    pad_x = int(w * 0.04)
    inner_w = w - 2 * pad_x

    # 累積緩衝（線性近似混合，由底層往表層疊畫）
    col_acc = np.zeros((h, w, 3), dtype=np.float32)
    alpha_acc = np.zeros((h, w), dtype=np.float32)
    nx_acc = np.zeros((h, w), dtype=np.float32)
    ny_acc = np.zeros((h, w), dtype=np.float32)
    flow_x = np.zeros((h, w), dtype=np.float32)
    ao_acc = np.zeros((h, w), dtype=np.float32)
    rough_acc = np.zeros((h, w), dtype=np.float32)

    y_idx = np.arange(h, dtype=np.float32)
    t_all = y_idx / max(h - 1, 1)  # 0 = 根部，1 = 尾端

    # 群簇中心（令髮束呈現自然分股與收尖，不呈機械均勻條紋）
    n_clumps = cfg['clumps']
    clump_u0 = np.linspace(0.14, 0.86, n_clumps) + rng.uniform(-0.04, 0.04, n_clumps)
    clump_u1 = 0.5 + (clump_u0 - 0.5) * cfg['tip_converge'] + rng.uniform(-0.06, 0.06, n_clumps)
    clump_len = rng.uniform(cfg['len_min'], cfg['len_max'], n_clumps)
    # 中間分股略長、兩側略短，自然形成羽毛狀尖尾
    center_bias = 1.0 - 0.16 * np.abs(clump_u0 - 0.5) * 2.0
    clump_len = np.clip(clump_len * center_bias, cfg['len_min'] * 0.85, 0.995)

    for k in range(n_strands):
        depth = k / max(n_strands - 1, 1)  # 0 = 底層（較暗）、1 = 表層（受光亮）
        cid = int(rng.integers(0, n_clumps))
        # 每根髮絲從所屬分股略微散開
        u_root = np.clip(clump_u0[cid] + rng.normal(0.0, cfg['root_spread']), 0.03, 0.97)
        u_tip = np.clip(clump_u1[cid] + rng.normal(0.0, cfg['tip_spread']), 0.04, 0.96)
        s_len = float(np.clip(clump_len[cid] * rng.uniform(0.84, 1.06), 0.35, 0.998))
        y_end = min(h, int(round(s_len * h)))
        if y_end < 16:
            continue

        t = t_all[:y_end]
        # 溫和自然波浪＋微彎
        freq1 = rng.uniform(0.9, 2.2)
        phase1 = rng.uniform(0.0, math.tau)
        amp1 = rng.uniform(0.004, cfg['wave_amp']) * np.sin(math.pi * t)
        amp2 = rng.uniform(0.001, cfg['wave_amp'] * 0.35) * np.sin(math.pi * 2.3 * t + rng.uniform(0, math.tau))
        # 由根向尾收束：用平滑曲線從 u_root 走向 u_tip
        blend = t ** 1.15
        u_curve = u_root * (1.0 - blend) + u_tip * blend + amp1 * np.sin(freq1 * math.pi * t + phase1) + amp2
        x_curve = pad_x + u_curve * inner_w

        # 髮絲斜率 dx/dy，用於切線流向與法線方向
        dx_dy = np.gradient(x_curve)

        # 髮絲半寬（像素）：根部飽滿、尾端收尖
        w_base = rng.uniform(cfg['w_min'], cfg['w_max'])
        taper = 1.0 - 0.82 * (t / max(s_len, 1e-4)) ** 2.2
        half_w = np.maximum(0.85, w_base * taper)

        # 根部柔化淡入與尾端柔化收尖
        root_fade = _smoothstep(0.0, cfg['root_fade'], t)
        tip_fade = 1.0 - _smoothstep(max(0.1, s_len - cfg['tip_fade']), s_len, t)
        strand_env = root_fade * tip_fade

        # 計算此髮絲的水平像素包圍範圍，加速渲染
        x0 = max(0, int(math.floor(float(x_curve.min() - half_w.max() - 2.0))))
        x1 = min(w, int(math.ceil(float(x_curve.max() + half_w.max() + 2.0))))
        if x1 <= x0:
            continue

        xs = np.arange(x0, x1, dtype=np.float32)[None, :]  # (1, W_sub)
        dx = xs - x_curve[:, None]                         # (y_end, W_sub)
        hw = half_w[:, None]
        # 抗鋸齒覆蓋率（距離邊緣 ±1px 平滑過渡）
        dist = np.abs(dx)
        cov = np.clip((hw + 0.8 - dist) / 1.6, 0.0, 1.0) * strand_env[:, None] * cfg['strand_alpha']
        if not np.any(cov > 1e-4):
            continue

        # 單根髮絲圓柱截面法線（nx 橫向弧面）
        nx_local = np.clip(dx / (hw + 0.4), -1.0, 1.0)
        # 沿髮絲的微細明暗（根部略深、中段略帶暖棕光澤、表層絲較亮）
        tone_mix = np.clip(0.25 + 0.55 * depth + rng.normal(0.0, 0.14), 0.0, 1.0)
        base_c = HAIR_DARK_SRGB * (1.0 - tone_mix) + HAIR_MID_SRGB * tone_mix
        if depth > 0.72 and rng.random() < 0.35:
            # 少量受光細絲帶微微深栗暖調，增加髮絲層次感
            base_c = base_c * 0.65 + HAIR_HIGH_SRGB * 0.35
        # 根部微壓暗（模擬毛囊陰影）、中段略提亮、圓柱中心略亮
        root_ao = 0.72 + 0.28 * _smoothstep(0.0, 0.16, t)[:, None]
        cyl_shade = 0.82 + 0.18 * np.sqrt(np.clip(1.0 - nx_local * nx_local, 0.0, 1.0))
        s_col = base_c[None, None, :] * (root_ao * cyl_shade)[:, :, None]
        s_ao = np.clip((0.55 + 0.45 * depth) * root_ao, 0.25, 1.0)
        s_rough = np.float32(rng.uniform(0.32, 0.46))

        # 合成（後畫的在表層，採預乘覆蓋混合）
        sl = (slice(0, y_end), slice(x0, x1))
        prev_a = alpha_acc[sl]
        out_a = cov + prev_a * (1.0 - cov)
        inv = np.where(out_a > 1e-6, 1.0 / np.maximum(out_a, 1e-6), 0.0)
        w_new = cov * inv
        w_old = prev_a * (1.0 - cov) * inv

        col_acc[sl] = col_acc[sl] * w_old[:, :, None] + s_col * w_new[:, :, None]
        nx_acc[sl] = nx_acc[sl] * w_old + nx_local * w_new
        ny_acc[sl] = ny_acc[sl] * w_old + np.clip(-dx_dy[:, None] * 0.12, -0.5, 0.5) * w_new
        flow_x[sl] = flow_x[sl] * w_old + np.clip(dx_dy[:, None] * 0.25, -1.0, 1.0) * w_new
        ao_acc[sl] = ao_acc[sl] * w_old + s_ao * w_new
        rough_acc[sl] = rough_acc[sl] * w_old + s_rough * w_new
        alpha_acc[sl] = out_a

    # 基底填色（透明像素也填上深棕黑底色，防止雙線性濾波／mipmap 出現白邊）
    mask = alpha_acc > 1e-3
    fallback = np.broadcast_to(HAIR_DARK_SRGB, (h, w, 3)).copy()
    rgb = np.where(mask[:, :, None], col_acc, fallback)
    alpha = np.clip(alpha_acc * cfg['alpha_gain'], 0.0, 1.0)

    # 切線空間法線圖（OpenGL/glTF 慣例：+X 右、+Y 上、+Z 外）
    nz = np.sqrt(np.clip(1.0 - nx_acc * nx_acc - ny_acc * ny_acc, 0.05, 1.0))
    n_len = np.sqrt(nx_acc * nx_acc + ny_acc * ny_acc + nz * nz) + 1e-8
    normal = np.stack([
        0.5 + 0.5 * (nx_acc / n_len),
        0.5 + 0.5 * (ny_acc / n_len),
        0.5 + 0.5 * (nz / n_len),
    ], axis=-1).astype(np.float32)

    # 流向圖（R=切線 U、G=切線 V 向下、B=0.5）
    fx = np.clip(flow_x, -1.0, 1.0)
    fy = -np.sqrt(np.clip(1.0 - fx * fx, 0.0, 1.0))
    flow = np.stack([0.5 + 0.5 * fx, 0.5 + 0.5 * fy, np.full((h, w), 0.5, dtype=np.float32)], axis=-1)

    # ARM（R=AO、G=粗糙度、B=金屬度 0）
    ao_out = np.where(mask, np.clip(ao_acc, 0.25, 1.0), 0.5)
    rough_out = np.where(mask, np.clip(rough_acc, 0.28, 0.55), 0.40)
    arm = np.stack([ao_out, rough_out, np.zeros((h, w), dtype=np.float32)], axis=-1).astype(np.float32)

    rgba = np.concatenate([np.clip(rgb, 0.0, 1.0), alpha[:, :, None]], axis=-1).astype(np.float32)
    return rgba, normal, flow, arm


def hair_textures(out_dir: Path, size: int = ATLAS_SIZE, seed: int = 37) -> dict[str, Path]:
    """
    程序化產生髮絲圖集（size × size，預設 2048²）：
      - albedo：sRGB RGBA（含透明通道，4 區依序為粗束／中束／細束／碎髮）
      - normal：切線空間法線圖（呈現細密髮絲起伏）
      - flow：髮流方向圖（供遊戲端各向異性高光使用）
      - arm：R=AO、G=粗糙度、B=金屬度
    """
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = {
        'albedo': out_dir / 'hair_albedo.png',
        'normal': out_dir / 'hair_normal.png',
        'flow': out_dir / 'hair_flow.png',
        'arm': out_dir / 'hair_arm.png',
    }
    rng = np.random.default_rng(seed)
    sw = size // 4

    # 4 條髮片區的生成參數（由密到疏；根部柔化 0.09–0.11 令髮際過渡自然無硬方邊）
    strip_cfgs = [
        # 0：粗束（基底遮蓋、內層長髮、高髻表層）— 高覆蓋率、飽滿自然尖尾
        dict(count=260, clumps=5, root_spread=0.11, tip_spread=0.06, tip_converge=0.55,
             len_min=0.82, len_max=0.99, w_min=2.4, w_max=5.2, wave_amp=0.014,
             root_fade=0.09, tip_fade=0.14, strand_alpha=0.90, alpha_gain=1.08),
        # 1：中束（中／外層長髮、梳起髮流）— 明顯分股、柔美羽毛尾端
        dict(count=185, clumps=4, root_spread=0.095, tip_spread=0.055, tip_converge=0.45,
             len_min=0.74, len_max=0.99, w_min=2.0, w_max=4.4, wave_amp=0.018,
             root_fade=0.10, tip_fade=0.18, strand_alpha=0.86, alpha_gain=1.03),
        # 2：細束（鬢髮、額角過渡、外層細縷）— 纖細收尖、絲絲分明但凝聚不散
        dict(count=130, clumps=3, root_spread=0.060, tip_spread=0.028, tip_converge=0.22,
             len_min=0.76, len_max=0.99, w_min=1.7, w_max=3.6, wave_amp=0.016,
             root_fade=0.09, tip_fade=0.20, strand_alpha=0.86, alpha_gain=1.02),
        # 3：碎髮／空氣瀏海 — 輕薄透膚、清楚可見髮絲間隙且長度延續至末端
        dict(count=76, clumps=4, root_spread=0.072, tip_spread=0.038, tip_converge=0.35,
             len_min=0.80, len_max=0.99, w_min=1.5, w_max=3.0, wave_amp=0.018,
             root_fade=0.08, tip_fade=0.18, strand_alpha=0.84, alpha_gain=1.00),
    ]

    albedo = np.zeros((size, size, 4), dtype=np.float32)
    normal = np.zeros((size, size, 3), dtype=np.float32)
    flow = np.zeros((size, size, 3), dtype=np.float32)
    arm = np.zeros((size, size, 3), dtype=np.float32)

    for idx, cfg in enumerate(strip_cfgs):
        x0, x1 = idx * sw, (idx + 1) * sw
        a, n, fl, m = _render_strip(sw, size, cfg, rng)
        albedo[:, x0:x1] = a
        normal[:, x0:x1] = n
        flow[:, x0:x1] = fl
        arm[:, x0:x1] = m

    Image.fromarray((np.clip(albedo, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8), 'RGBA').save(paths['albedo'])
    Image.fromarray((np.clip(normal, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8), 'RGB').save(paths['normal'])
    Image.fromarray((np.clip(flow, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8), 'RGB').save(paths['flow'])
    Image.fromarray((np.clip(arm, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8), 'RGB').save(paths['arm'])
    return paths


# ───────────────────────── 頭部與軀幹動態量度 ─────────────────────────

@dataclass
class HeadMetrics:
    """從 body／arm／info 動態量得的頭部與身體幾何特徵（不寫死任何座標）"""
    bvh: BVHTree
    head_top_z: float          # 頭頂最高 z
    chin_z: float              # 下巴最低 z
    eye_z: float               # 雙眼中心高度
    eye_y: float               # 雙眼中心 y
    eye_x: float               # 單眼距中線距離
    eye_r: float               # 眼球半徑
    brow_z: float              # 眉毛峰高度
    cranium_center: np.ndarray # 顱骨幾何中心 (x, y, z)
    cranium_rx: float          # 顱骨左右半寬（不含耳）
    cranium_front_y: float     # 額頭前緣 y
    cranium_back_y: float      # 後腦勺最突處 y
    neck_pos: np.ndarray       # 頸部關節位置
    head_pivot: np.ndarray     # 頭骨樞軸位置
    shoulder_z: float          # 肩頂高度
    shoulder_half_x: float     # 肩半寬
    chest_y: float             # 鎖骨／上胸前表面 y
    back_y: float              # 上背後表面 y
    pelvis_z: float            # 臀部骨盆高度（供後髮尾相對定位）
    waist_z: float             # 腰部高度（spine_01）
    underbust_z: float         # 胸下高度（供鬢髮尾相對定位）
    scapula_z: float           # 肩胛高度（供紅髮帶尾相對定位）
    bun_base: np.ndarray       # 高髻底部貼頭位置
    bun_center: np.ndarray     # 高髻幾何中心
    bun_top_z: float           # 高髻目標頂端高度（高過頭頂 6–10 cm）

    def surface_from_center(self, direction: np.ndarray, offset: float = 0.0,
                            origin: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
        """從外部朝顱骨中心射線，求最外層頭皮／臉表面點與法線"""
        d = np.asarray(direction, dtype=np.float64)
        nrm = float(np.linalg.norm(d))
        if nrm < 1e-9:
            d = np.array([0.0, 0.0, 1.0])
        else:
            d = d / nrm
        orig = self.cranium_center if origin is None else np.asarray(origin, dtype=np.float64)
        start = orig + d * 0.35
        hit, hit_n, _idx, _dist = self.bvh.ray_cast(Vector(start), Vector(-d), 0.45)
        if hit is None:
            p = orig + d * (self.cranium_rx + offset)
            return p, d
        p = np.array(hit, dtype=np.float64)
        hn = np.array(hit_n, dtype=np.float64)
        if np.linalg.norm(hn) < 1e-6 or float(hn @ d) < 0.0:
            hn = d
        else:
            hn = hn / np.linalg.norm(hn)
        return p + hn * offset, hn

    def surface_at_angle_z(self, theta: float, z: float, offset: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
        """在指定水平方位角 theta（0 = 正前 −y、±π = 正後 +y、+π/2 = 左 +x）與高度 z 求頭表點"""
        rad_dir = np.array([math.sin(theta), -math.cos(theta), 0.0], dtype=np.float64)
        orig = np.array([self.cranium_center[0], self.cranium_center[1], z], dtype=np.float64)
        start = orig + rad_dir * 0.35
        hit, hit_n, _idx, _dist = self.bvh.ray_cast(Vector(start), Vector(-rad_dir), 0.45)
        if hit is None:
            return self.surface_from_center(np.array([rad_dir[0], rad_dir[1], (z - self.cranium_center[2]) * 6.0]), offset)
        p = np.array(hit, dtype=np.float64)
        hn = np.array(hit_n, dtype=np.float64)
        if np.linalg.norm(hn) < 1e-6:
            hn = rad_dir
        else:
            hn = hn / np.linalg.norm(hn)
        return p + hn * offset, hn

    def push_outside_body(self, pt: np.ndarray, clearance: float = 0.008) -> np.ndarray:
        """確保空間點位於身體表面之外且保持至少 clearance 公尺間隙（防止穿模）"""
        loc, nrm, _idx, dist = self.bvh.find_nearest(Vector(pt))
        if loc is None:
            return pt
        p_surf = np.array(loc, dtype=np.float64)
        n_surf = np.array(nrm, dtype=np.float64)
        nl = float(np.linalg.norm(n_surf))
        if nl < 1e-6:
            return pt
        n_surf /= nl
        signed = float((pt - p_surf) @ n_surf)
        if signed < clearance:
            return p_surf + n_surf * clearance
        return pt

    def back_surface_y(self, x: float, z: float) -> float:
        """由角色後方（+Y）朝前射線，求指定 (x, z) 處身體背面的 y 座標（未命中則回傳上背基準）"""
        hit, _, _, _ = self.bvh.ray_cast(Vector((float(x), 0.45, float(z))), Vector((0.0, -1.0, 0.0)), 0.70)
        if hit is None:
            return self.back_y - 0.02
        return float(hit.y)

    def hairline_z(self, theta: float) -> float:
        """依動態頭部高度計算繞頭角 theta（0=正前、±π=後頸）處的髮際線高度"""
        a = abs(theta)
        fh = self.head_top_z - self.brow_z
        z_front = self.brow_z + 0.56 * fh          # 額頭正中髮際
        z_temple = self.brow_z + 0.25 * fh         # 額角／太陽穴
        z_sideburn = self.eye_z - 0.002            # 耳前鬢角
        z_over_ear = self.eye_z + 0.015            # 耳上方（避開耳朵）
        z_behind_ear = self.eye_z - 0.018          # 耳後
        z_nape = self.head_pivot[2] - 0.036        # 後頸髮際（向下包住後腦下緣）
        kx = np.array([0.0, 0.32, 0.65, 1.00, 1.25, 1.55, 1.85, 2.35, math.pi])
        kz = np.array([
            z_front, z_front - 0.004, z_front - 0.014, z_temple,
            z_sideburn, z_over_ear, z_behind_ear, z_nape + 0.020, z_nape,
        ])
        return float(np.interp(a, kx, kz))


def measure_head(body: bpy.types.Object, arm: bpy.types.Object, info: dict) -> HeadMetrics:
    """從實際身體網格與骨架量測所有頭部與上半身基準點"""
    bvh = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    V = np.array([v.co for v in body.data.vertices], dtype=np.float64)

    bones = {b.name: b for b in arm.data.bones}
    head_pivot = np.array(bones['Head'].head_local, dtype=np.float64)
    neck_pos = np.array(bones['neck_01'].head_local, dtype=np.float64)

    # 眼球中心與半徑
    eye_cs = np.array([c for _, c, _ in info['eyes']], dtype=np.float64)
    eye_rs = np.array([r for _, _, r in info['eyes']], dtype=np.float64)
    eye_z = float(eye_cs[:, 2].mean())
    eye_y = float(eye_cs[:, 1].mean())
    eye_x = float(np.abs(eye_cs[:, 0]).mean())
    eye_r = float(eye_rs.mean())

    # 眉毛高度：若 base 有睫毛群組，取上睫頂點加 1.3 cm；否則用眼中心 + 1.45 倍眼半徑
    brow_z = eye_z + eye_r * 1.45
    base = info.get('base')
    verts_all = info.get('verts')
    if base is not None and verts_all is not None:
        lash_vs = []
        for sd in ('l', 'r'):
            gv = base.group_verts(f'helper-{sd}-eyelashes-2')
            if len(gv):
                lash_vs.append(float(verts_all[gv, 2].max()))
        if lash_vs:
            brow_z = float(np.mean(lash_vs)) + 0.013

    # 頭部與顱骨範圍
    head_mask = V[:, 2] >= head_pivot[2] - 0.03
    V_head = V[head_mask]
    head_top_z = float(V_head[:, 2].max())
    front_low = V_head[(np.abs(V_head[:, 0]) < 0.03) & (V_head[:, 1] < eye_y + 0.04)]
    chin_z = float(front_low[:, 2].min()) if len(front_low) else float(head_pivot[2])

    # 顱骨（眼睛上方，避開耳朵向外突起）
    cran = V_head[V_head[:, 2] >= eye_z + 0.022]
    cranium_front_y = float(cran[:, 1].min())
    cranium_back_y = float(cran[:, 1].max())
    cranium_rx = float(np.percentile(np.abs(cran[:, 0]), 99.5))
    cranium_cy = 0.5 * (cranium_front_y + cranium_back_y)
    cranium_cz = eye_z + 0.42 * (head_top_z - eye_z)
    cranium_center = np.array([0.0, cranium_cy, cranium_cz], dtype=np.float64)

    # 肩與胸背參考（供鬢髮、後髮、髮帶避開軀幹用）
    sh_l = np.array(bones['upperarm_l'].head_local, dtype=np.float64)
    sh_r = np.array(bones['upperarm_r'].head_local, dtype=np.float64)
    shoulder_z = float(0.5 * (sh_l[2] + sh_r[2])) + 0.035
    shoulder_half_x = float(0.5 * (abs(sh_l[0]) + abs(sh_r[0])))

    torso_band = V[(V[:, 2] > shoulder_z - 0.14) & (V[:, 2] < shoulder_z) & (np.abs(V[:, 0]) < 0.12)]
    chest_y = float(torso_band[:, 1].min()) if len(torso_band) else cranium_front_y - 0.02
    back_y = float(torso_band[:, 1].max()) if len(torso_band) else cranium_back_y + 0.02

    # 軀幹關鍵高度（全部取自骨架與身體網格，確保身高改變時髮尾與髮帶不錯位）
    pelvis_z = float(bones['pelvis'].head_local[2])
    waist_z = float(bones['spine_01'].head_local[2]) if 'spine_01' in bones else (pelvis_z + 0.12)
    sp2_z = float(bones['spine_02'].head_local[2]) if 'spine_02' in bones else (waist_z + 0.12)
    sp3_z = float(bones['spine_03'].head_local[2]) if 'spine_03' in bones else (shoulder_z - 0.13)
    # 胸下高度：由實際前胸最前點（胸尖）往下推 3.2 cm；若無命中則以 spine_02/spine_03 內插
    bust_band = V[(V[:, 2] > waist_z + 0.04) & (V[:, 2] < shoulder_z - 0.04)
                  & (np.abs(V[:, 0]) > 0.03) & (np.abs(V[:, 0]) < 0.13)]
    if len(bust_band):
        bust_apex_z = float(bust_band[int(np.argmin(bust_band[:, 1])), 2])
        underbust_z = bust_apex_z - 0.032 * max((shoulder_z - pelvis_z) / 0.48, 0.5)
    else:
        underbust_z = sp2_z + 0.55 * (sp3_z - sp2_z)
    # 肩胛高度：取 spine_03 與肩頂的中點（對應真實肩胛骨位置）
    scapula_z = 0.5 * (sp3_z + shoulder_z)

    # 高髻定位：頭頂略偏後，頂端高過頭頂約 8.2 cm（目標 6–10 cm）
    bun_top_z = head_top_z + 0.082
    bun_y = cranium_cy + 0.026
    # 求頭頂偏後該處的頭皮表面高度作為高髻底座
    hit_b, _, _, _ = bvh.ray_cast(Vector((0.0, bun_y, head_top_z + 0.25)), Vector((0.0, 0.0, -1.0)), 0.40)
    bun_base_z = float(hit_b.z) if hit_b is not None else (head_top_z - 0.010)
    bun_base = np.array([0.0, bun_y, bun_base_z], dtype=np.float64)
    bun_center = np.array([0.0, bun_y + 0.004, 0.5 * (bun_base_z + bun_top_z) + 0.004], dtype=np.float64)

    return HeadMetrics(
        bvh=bvh,
        head_top_z=head_top_z,
        chin_z=chin_z,
        eye_z=eye_z,
        eye_y=eye_y,
        eye_x=eye_x,
        eye_r=eye_r,
        brow_z=brow_z,
        cranium_center=cranium_center,
        cranium_rx=cranium_rx,
        cranium_front_y=cranium_front_y,
        cranium_back_y=cranium_back_y,
        neck_pos=neck_pos,
        head_pivot=head_pivot,
        shoulder_z=shoulder_z,
        shoulder_half_x=shoulder_half_x,
        chest_y=chest_y,
        back_y=back_y,
        pelvis_z=pelvis_z,
        waist_z=waist_z,
        underbust_z=underbust_z,
        scapula_z=scapula_z,
        bun_base=bun_base,
        bun_center=bun_center,
        bun_top_z=bun_top_z,
    )


# ───────────────────────── 綁骨工具 ─────────────────────────

def _bind_head(obj: bpy.types.Object, arm: bpy.types.Object) -> None:
    """將物件 parent 到骨架、加上 ARMATURE 修改器，全部頂點權重綁在 Head 骨"""
    obj.vertex_groups.clear()
    vg = obj.vertex_groups.new(name='Head')
    n = len(obj.data.vertices)
    if n > 0:
        vg.add(list(range(n)), 1.0, 'REPLACE')
    obj.parent = arm
    mod = obj.modifiers.new('rig', 'ARMATURE')
    mod.object = arm
    kit.shade_smooth(obj)


# ───────────────────────── 髮片建構器 ─────────────────────────

class CardMeshBuilder:
    """累積多組髮片（支援 2 欄扁帶或 3 欄弧形截面）並記錄各部位頂點範圍"""

    def __init__(self) -> None:
        self.verts: list[tuple[float, float, float]] = []
        self.faces: list[tuple[int, int, int, int]] = []
        self.uvs: list[tuple[float, float]] = []
        self.part_ranges: dict[str, tuple[int, int]] = {}
        self._cur_part: str | None = None
        self._cur_start: int = 0

    def begin_part(self, name: str) -> None:
        self._cur_part = name
        self._cur_start = len(self.verts)

    def end_part(self) -> None:
        if self._cur_part is not None:
            self.part_ranges[self._cur_part] = (self._cur_start, len(self.verts))
            self._cur_part = None

    def add_card(
        self,
        pts: np.ndarray,
        widths: np.ndarray,
        out_normals: np.ndarray,
        u_range: tuple[float, float],
        v_range: tuple[float, float] = (1.0, 0.0),
        arch: float = 0.22,
        cols: int = 3,
        flip_u: bool = False,
        roll_deg: float = 0.0,
    ) -> None:
        """
        沿導線 pts (N, 3) 生成髮片四邊形帶：
          - widths (N,)：各節寬度（公尺）
          - out_normals (N, 3)：朝外法線參考方向
          - cols=3 時中軸向外凸起 arch * half_w，產生立體圓潤感；cols=2 為輕薄平片
        """
        n = len(pts)
        assert n >= 2 and cols in (2, 3)
        # 計算平滑切線
        tang = np.zeros_like(pts)
        tang[0] = pts[1] - pts[0]
        tang[-1] = pts[-1] - pts[-2]
        if n > 2:
            tang[1:-1] = pts[2:] - pts[:-2]
        tang /= np.linalg.norm(tang, axis=1, keepdims=True) + 1e-9

        # 計算與切線正交的法線與橫向向量
        side = np.cross(out_normals, tang)
        sn = np.linalg.norm(side, axis=1, keepdims=True)
        # 若法線與切線幾乎平行，改用備援向量避免退化
        bad = (sn[:, 0] < 1e-5)
        if np.any(bad):
            fb = np.array([1.0, 0.0, 0.0])
            side[bad] = np.cross(fb[None, :], tang[bad])
            sn = np.linalg.norm(side, axis=1, keepdims=True)
        side /= sn + 1e-9
        nrm = np.cross(tang, side)
        nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9

        # 可選整體微傾角（讓髮片側面不呈紙片邊）
        if abs(roll_deg) > 1e-3:
            r = math.radians(roll_deg)
            cr, sr = math.cos(r), math.sin(r)
            s_new = side * cr + nrm * sr
            n_new = -side * sr + nrm * cr
            side, nrm = s_new, n_new

        u0, u1 = (u_range[1], u_range[0]) if flip_u else u_range
        v0, v1 = v_range
        off = len(self.verts)

        # 建立頂點（每列 cols 個）
        ts = np.linspace(0.0, 1.0, n)
        for i in range(n):
            hw = 0.5 * float(widths[i])
            p = pts[i]
            s = side[i]
            nm = nrm[i]
            if cols == 3:
                # 兩緣微向內包、中脊微向外隆起，截面呈柔弧形
                a_h = arch * hw
                self.verts.append(tuple(p - s * hw - nm * (0.25 * a_h)))
                self.verts.append(tuple(p + nm * (0.75 * a_h)))
                self.verts.append(tuple(p + s * hw - nm * (0.25 * a_h)))
            else:
                self.verts.append(tuple(p - s * hw))
                self.verts.append(tuple(p + s * hw))

        # 建立四邊形與 UV（頂點順序 i00→i10→i11→i01，使 tang × side = +nrm 朝外，避免法線反轉）
        for i in range(n - 1):
            va = v0 + (v1 - v0) * float(ts[i])
            vb = v0 + (v1 - v0) * float(ts[i + 1])
            for c in range(cols - 1):
                ua = u0 + (u1 - u0) * (c / (cols - 1))
                ub = u0 + (u1 - u0) * ((c + 1) / (cols - 1))
                i00 = off + i * cols + c
                i01 = i00 + 1
                i11 = off + (i + 1) * cols + c + 1
                i10 = i11 - 1
                self.faces.append((i00, i10, i11, i01))
                self.uvs.extend([(ua, va), (ua, vb), (ub, vb), (ub, va)])

    def to_object(self, name: str) -> bpy.types.Object:
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.verts, [], self.faces)
        uv_layer = me.uv_layers.new(name='UVMap')
        uv_layer.data.foreach_set('uv', np.asarray(self.uvs, dtype=np.float32).ravel())
        me.validate()
        me.update()
        obj = kit.link(bpy.data.objects.new(name, me))
        # 將各分區頂點區間寫進物件自訂屬性，供預覽量測與 R3b 彈簧骨綁權重使用
        for k, (s, e) in self.part_ranges.items():
            obj[f'part_{k}'] = [int(s), int(e)]
        return obj


# ───────────────────────── 部件 1：頭皮底層 ─────────────────────────

def build_scalp_cap(body: bpy.types.Object, m: HeadMetrics) -> bpy.types.Object:
    """
    從身體頭部頂點擷取頭皮區域並向外偏移 1–3 mm，形成深色不透光底層，
    確保髮片縫隙間絕不會露出皮膚或出現光頭感。
    """
    V = np.array([v.co for v in body.data.vertices], dtype=np.float64)
    N = np.array([v.normal for v in body.data.vertices], dtype=np.float64)

    # 計算每個頂點相對顱骨中心的繞頭角 theta
    dx = V[:, 0] - m.cranium_center[0]
    dy = V[:, 1] - m.cranium_center[1]
    theta = np.arctan2(dx, -dy)
    z = V[:, 2]

    in_scalp = np.zeros(len(V), dtype=bool)
    above_arr = np.zeros(len(V), dtype=np.float64)
    for i in range(len(V)):
        if z[i] < m.head_pivot[2] - 0.055:
            continue
        hz = m.hairline_z(float(theta[i]))
        # 額前頭皮往後縮進 1.0 cm（防額頭黑邊，同時完整保留頭頂正中分線覆蓋，不露白斑）
        front_inset = 0.010 * float(_smoothstep(1.25, 0.0, abs(float(theta[i]))))
        above = z[i] - (hz + front_inset)
        # 避開左右耳朵突出部位
        is_ear = (
            abs(dx[i]) > m.cranium_rx * 0.91
            and (m.eye_z - 0.048) < z[i] < (m.eye_z + 0.018)
            and (m.cranium_center[1] - 0.025) < V[i, 1] < (m.cranium_center[1] + 0.055)
        )
        if above >= 0.0 and not is_ear:
            in_scalp[i] = True
            above_arr[i] = above

    # 挑選全部頂點皆在頭皮區內的面
    kept_faces = []
    used_verts: set[int] = set()
    for p in body.data.polygons:
        vs = list(p.vertices)
        if all(in_scalp[vi] for vi in vs):
            kept_faces.append(vs)
            used_verts.update(vs)

    old_to_new: dict[int, int] = {}
    new_verts: list[tuple[float, float, float]] = []
    for vi in sorted(used_verts):
        old_to_new[vi] = len(new_verts)
        # 額前邊緣微貼內縮（-1.2 mm），頭頂深處抬高 +2.4 mm 徹底封住頭頂分縫
        is_front = float(_smoothstep(1.30, 0.20, abs(float(theta[vi]))))
        edge_t = float(_smoothstep(0.0, 0.018, above_arr[vi]))
        lift = (-0.0012 * is_front + 0.0008 * (1.0 - is_front)) * (1.0 - edge_t) + 0.0024 * edge_t
        p = V[vi] + N[vi] * lift
        new_verts.append(tuple(p))

    new_faces = [[old_to_new[vi] for vi in f] for f in kept_faces]
    me = bpy.data.meshes.new('HairScalp')
    me.from_pydata(new_verts, [], new_faces)

    # 球面 UV（映射到粗束密集暗區，即使偶爾可見也呈深棕黑梳理質感）
    uv_layer = me.uv_layers.new(name='UVMap')
    uv_vals: list[float] = []
    u_lo, u_hi = STRIP_DENSE
    u_span = u_hi - u_lo
    for poly in me.polygons:
        for vi in poly.vertices:
            co = me.vertices[vi].co
            th = math.atan2(co.x - m.cranium_center[0], -(co.y - m.cranium_center[1]))
            u = u_lo + u_span * (0.2 + 0.6 * ((th / math.pi + 1.0) * 0.5))
            v = float(np.clip(0.35 + 0.55 * (co.z - m.head_pivot[2]) / max(m.head_top_z - m.head_pivot[2], 0.05), 0.25, 0.92))
            uv_vals.extend([u, v])
    uv_layer.data.foreach_set('uv', np.asarray(uv_vals, dtype=np.float32))
    me.validate()
    me.update()

    # 用 bmesh 微平滑一次，消除邊緣鋸齒，並加入高髻不透光內核（防任何角度透縫）
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.smooth_vert(bm, verts=bm.verts[:], factor=0.25, use_axis_x=True, use_axis_y=True, use_axis_z=True)

    # 高髻內核：縮窄至半寬 3.2 cm 藏於盤繞髮圈內部（確保外層盤髻寬度落在頭寬 45–52% 之間且紋理立體）
    tilt = math.radians(-14.0)
    ct, st = math.cos(tilt), math.sin(tilt)
    u_segs, v_rings = 20, 12
    bun_h = (m.bun_top_z - m.bun_base[2]) - 0.009
    ring_verts: list[list[bmesh.types.BMVert]] = []
    for iv in range(v_rings + 1):
        tv = iv / v_rings
        phi = tv * math.pi
        rad_profile = math.sin(phi) ** 0.72
        rx = 0.032 * rad_profile * (1.0 + 0.08 * math.sin(3.0 * math.pi * tv))
        ry = 0.031 * rad_profile * (1.0 + 0.06 * math.sin(3.0 * math.pi * tv))
        lz = (tv - 0.06) * bun_h
        row: list[bmesh.types.BMVert] = []
        for iu in range(u_segs):
            ang = iu / u_segs * math.tau
            groove = 1.0 + 0.04 * math.sin(3.0 * ang + 9.0 * tv)
            lx = rx * groove * math.cos(ang)
            ly = ry * groove * math.sin(ang)
            wy = m.bun_base[1] + ly * ct - lz * st
            wz = m.bun_base[2] + ly * st + lz * ct
            wx = m.bun_base[0] + lx
            row.append(bm.verts.new((wx, wy, wz)))
        ring_verts.append(row)
    for iv in range(v_rings):
        for iu in range(u_segs):
            iu_n = (iu + 1) % u_segs
            v00 = ring_verts[iv][iu]
            v01 = ring_verts[iv][iu_n]
            v11 = ring_verts[iv + 1][iu_n]
            v10 = ring_verts[iv + 1][iu]
            if len({v00, v01, v11, v10}) == 4:
                bm.faces.new((v00, v01, v11, v10))

    bm.to_mesh(me)
    bm.free()
    me.update()

    return kit.link(bpy.data.objects.new('HairScalp', me))


# ───────────────────────── 部件 2：上半梳流與高髻 ─────────────────────────

def _add_updo_and_bun(builder: CardMeshBuilder, m: HeadMetrics, rng: np.random.Generator) -> None:
    """
    建立：
      1. 上半頭髮向上梳起收攏成髻（part='updo'）：
         覆蓋額頭髮際、兩側太陽穴、頭頂與上後腦，帶自然蓬鬆厚度與柔和中分輪廓，消除光頭感。
      2. 高髻（part='bun'）：
         多組盤繞髮片沿螺旋路徑緊密包覆圓潤高髻，頂端落在 head_top_z + 6..10 cm 內。
    """
    # ── 1) 上半梳流（part='updo'）：柔和中分＋太陽穴蓬鬆弧度覆過上半耳＋後腦上梳匯入高髻 ──
    # 徹底摒棄「沿前額水平一圈往上豎」的假髮邊做法，改為由頭頂前中分線向兩側弧形斜梳包覆額角與上半耳。
    builder.begin_part('updo')

    # (a) 左右中分弧梳主髮流（每側兩層 × 11 片 = 44 片）：由頭頂前中線滑過太陽穴與上半耳，再斜向上收進高髻
    #     中分弧線自然形成古風溫柔拱形額緣，同時賦予頭兩側飽滿蓬鬆髮量、蓋住上半耳（耳垂可微露）
    part_front_z = m.hairline_z(0.0) + 0.012
    for sign in (1.0, -1.0):
        for l_idx, (off_base, u_strip, w_mul) in enumerate(((0.007, STRIP_DENSE, 1.00), (0.014, STRIP_MEDIUM, 0.86))):
            n_sw = 11
            for j in range(n_sw):
                u_j = j / max(n_sw - 1, 1)  # 0 = 最前額頂中分處 → 1 = 頭頂偏後靠髻前
                # 根部沿頭頂正中分線排開：內層微跨中線交疊封實底部、外層貼中線留 1–2 mm 細分界線，
                # 並隨 u_j 向高髻方向順勢抬起，避免中分處下陷成深色三角缺口
                y_part = (m.cranium_front_y + 0.014) * (1.0 - u_j) + (m.bun_base[1] - 0.014) * u_j
                hit_top, _, _, _ = m.bvh.ray_cast(Vector((sign * 0.002, y_part, m.head_top_z + 0.25)), Vector((0.0, 0.0, -1.0)), 0.40)
                z_part = float(hit_top.z) if hit_top is not None else (part_front_z + 0.025 * u_j)
                # 根部高度由前額頂的 4–6 mm 平滑銜接至靠髻處的 11–15 mm，與兩側蓬鬆頭頂齊平不凹陷
                root_off = 0.004 + 0.008 * u_j + 0.003 * l_idx
                if u_j < 0.20:
                    x_th = sign * (0.015 + 0.035 * u_j) if l_idx == 1 else -sign * 0.012
                    p0, _ = m.surface_at_angle_z(x_th, part_front_z - 0.001 + 0.018 * u_j, offset=root_off)
                else:
                    # 內層微越過中線 2 mm 封底，外層貼於 ±1.5 mm 形成自然幼細中分線
                    x_root = (-sign * 0.0020) if l_idx == 0 else (sign * 0.0015)
                    p0 = np.array([x_root, y_part, z_part + root_off], dtype=np.float64)

                # 中繼導引點 1（額角／太陽穴蓬鬆外弧）：u_j=0 最貼額角外彎，u_j 漸大依次往上移過太陽穴
                th_m1 = sign * (0.78 + 0.42 * u_j)
                z_m1 = (m.eye_z + 0.024) * (1.0 - u_j) + (m.head_top_z - 0.016) * u_j
                # 太陽穴與耳上蓬鬆厚度（2.0–2.6 cm），造出設定圖柔美頭包臉的圓潤輪廓
                side_puff = off_base + 0.014 * (1.0 - 0.35 * u_j)
                p1, _ = m.surface_at_angle_z(th_m1, z_m1, offset=side_puff)

                # 中繼導引點 2（蓋住上半耳處：讓耳上半 60% 被柔順髮流覆蓋、耳垂可微露）
                th_m2 = sign * (1.48 + 0.38 * u_j)
                z_m2 = (m.eye_z - 0.012) * (1.0 - 0.80 * u_j) + (m.eye_z + 0.052) * (0.80 * u_j)
                ear_cover_off = off_base + 0.018 * (1.0 - 0.35 * u_j)
                p2, _ = m.surface_at_angle_z(th_m2, z_m2, offset=ear_cover_off)
                # 明確外擴 X 令髮流自然罩過耳朵上緣並撐出兩側柔美髮量
                if u_j < 0.65:
                    min_ear_x = m.cranium_rx + 0.018 + 0.006 * l_idx
                    if abs(p2[0]) < min_ear_x:
                        p2[0] = sign * min_ear_x

                # 終點：收攏進高髻側後方底部
                end_ang = sign * (1.45 + 1.10 * u_j)
                bun_r = 0.024 + 0.004 * l_idx
                p3 = np.array([
                    m.bun_base[0] + bun_r * math.sin(end_ang),
                    m.bun_base[1] - bun_r * math.cos(end_ang) + 0.008,
                    m.bun_base[2] + 0.008 + 0.004 * u_j,
                ], dtype=np.float64)

                n_seg = 14
                ts = np.linspace(0.0, 1.0, n_seg)
                pts = np.zeros((n_seg, 3), dtype=np.float64)
                nrms = np.zeros((n_seg, 3), dtype=np.float64)
                for k, t in enumerate(ts):
                    omt = 1.0 - t
                    raw = (omt ** 3) * p0 + 3.0 * (omt ** 2) * t * p1 + 3.0 * omt * (t ** 2) * p2 + (t ** 3) * p3
                    d_vec = raw - m.cranium_center
                    # 順頭顱弧度平滑外撐，根部與中分線齊平、無下陷槽，中段太陽穴與耳上飽滿蓬起
                    arch_off = root_off + max(0.0, side_puff + 0.003 - root_off) * math.sin(math.pi * (t ** 0.72))
                    ps, ns = m.surface_from_center(d_vec, offset=arch_off)
                    # 在中段保留外包耳朵的 X 寬度，尾段平滑收進 p3
                    blend_raw = 0.45 * math.sin(math.pi * t)
                    p_mix = ps * (1.0 - blend_raw) + raw * blend_raw
                    b_end = float(_smoothstep(0.72, 1.0, t))
                    p_pt = p_mix * (1.0 - b_end) + p3 * b_end
                    if t > 0.10:
                        p_pt = m.push_outside_body(p_pt, clearance=0.004)
                    pts[k] = p_pt
                    nrms[k] = ns

                w_base = (0.038 + 0.006 * (1.0 - u_j)) * w_mul * rng.uniform(0.94, 1.06)
                widths = w_base * (0.72 + 0.34 * np.sin(math.pi * (ts ** 0.75)) - 0.36 * (ts ** 1.7))
                builder.add_card(
                    pts, widths, nrms,
                    u_range=u_strip,
                    v_range=(1.0, 0.18),
                    arch=0.18,
                    cols=3,
                    flip_u=(sign < 0.0) ^ bool(j % 2),
                )

    # (b) 頭頂中分密實底襯（8 片緊貼中線左右並與頭頂齊高，徹底封住中分幼線底層，不形成凹陷暗三角）
    z_part_apex = m.hairline_z(0.0) - 0.001
    for idx, x_off in enumerate((-0.011, -0.007, -0.0035, -0.001, +0.001, +0.0035, +0.007, +0.011)):
        n_seg = 12
        ts = np.linspace(0.0, 1.0, n_seg)
        pts = np.zeros((n_seg, 3), dtype=np.float64)
        nrms = np.zeros((n_seg, 3), dtype=np.float64)
        th0 = x_off / max(m.cranium_rx, 0.06)
        p_start, _ = m.surface_at_angle_z(th0, z_part_apex + abs(x_off) * 0.30, offset=0.0045)
        p_end = np.array([x_off * 1.15, m.bun_base[1] - 0.002, m.bun_base[2] + 0.010], dtype=np.float64)
        for k, t in enumerate(ts):
            raw = p_start * (1.0 - t) + p_end * t
            d_vec = raw - m.cranium_center
            # 高度與 (a) 層頭頂中線對齊（前端 5 mm → 後端靠髻處 12 mm），絕不低陷造成陰影三角
            off = 0.005 + 0.0075 * t + 0.0035 * math.sin(math.pi * t)
            ps, ns = m.surface_from_center(d_vec, offset=off)
            b_end = float(_smoothstep(0.75, 1.0, t))
            p_pt = ps * (1.0 - b_end) + p_end * b_end
            pts[k] = m.push_outside_body(p_pt, clearance=0.0035)
            nrms[k] = ns
        widths = np.full(n_seg, 0.022) * (0.58 + 0.48 * np.sin(math.pi * (ts ** 0.72)))
        builder.add_card(pts, widths, nrms, u_range=STRIP_DENSE, v_range=(0.94, 0.18), arch=0.12, cols=3, flip_u=bool(idx % 2))

    # (b2) 太陽穴至耳上蓬鬆覆耳髮流（左右各 5 片）：從太陽穴向外膨出柔弧蓋住上半耳（耳垂可微露），再向後收攏
    for sign in (1.0, -1.0):
        for j in range(5):
            uj = j / 4.0
            # 起點藏於額角太陽穴髮流下，平滑弧過耳上外緣（|x| ≈ 9.6–10.2 cm）再往耳後上收進後髮頂端
            p0, _ = m.surface_at_angle_z(sign * (0.85 + 0.10 * uj), m.eye_z + 0.044 - 0.014 * uj, offset=0.010)
            p1, _ = m.surface_at_angle_z(sign * (1.28 + 0.08 * uj), m.eye_z + 0.016 - 0.018 * uj, offset=0.018)
            p1[0] = sign * max(abs(p1[0]), m.cranium_rx + 0.020 + 0.003 * (1.0 - uj))
            p2, _ = m.surface_at_angle_z(sign * (1.72 + 0.08 * uj), m.eye_z + 0.004 - 0.014 * uj, offset=0.020)
            p2[0] = sign * max(abs(p2[0]), m.cranium_rx + 0.018)
            p3 = np.array([
                m.bun_base[0] + sign * (0.030 + 0.008 * uj),
                m.bun_base[1] + 0.030 + 0.008 * uj,
                m.bun_base[2] - 0.014 - 0.012 * uj,
            ], dtype=np.float64)
            n_seg = 12
            ts = np.linspace(0.0, 1.0, n_seg)
            pts = np.zeros((n_seg, 3), dtype=np.float64)
            nrms = np.zeros((n_seg, 3), dtype=np.float64)
            for k, t in enumerate(ts):
                omt = 1.0 - t
                p = (omt ** 3) * p0 + 3.0 * (omt ** 2) * t * p1 + 3.0 * omt * (t ** 2) * p2 + (t ** 3) * p3
                p = m.push_outside_body(p, clearance=0.005)
                pts[k] = p
                d = p - m.cranium_center
                nrms[k] = d / (np.linalg.norm(d) + 1e-9)
            widths = np.full(n_seg, 0.034 - 0.003 * uj) * (0.78 + 0.26 * np.sin(math.pi * ts))
            builder.add_card(
                pts, widths, nrms,
                u_range=STRIP_DENSE if j < 3 else STRIP_MEDIUM,
                v_range=(0.94, 0.16),
                arch=0.20,
                cols=3,
                flip_u=(sign < 0.0) ^ bool(j % 2),
            )

    # (c) 後腦上半向上梳流（22 片，由耳後及後腦中部向上梳進高髻後下方）
    for l_idx, (off_b, n_bk, u_strip, w_m) in enumerate(((0.006, 12, STRIP_DENSE, 1.0), (0.013, 10, STRIP_MEDIUM, 0.86))):
        # 涵蓋後腦弧度 |theta| ∈ [1.75, pi]
        half_n = n_bk // 2
        ths_pos = np.linspace(1.75, math.pi - 0.06, half_n)
        ths = np.concatenate([-ths_pos[::-1], ths_pos]) + rng.uniform(-0.03, 0.03, n_bk)
        for idx, th in enumerate(ths):
            th = float(th)
            ath = abs(th)
            back_t = float(_smoothstep(1.75, math.pi, ath))
            z_root = (m.eye_z - 0.008) * (1.0 - back_t) + (m.eye_z - 0.022) * back_t
            p_root, _ = m.surface_at_angle_z(th, z_root, offset=0.003)
            bun_r = 0.030 + 0.005 * l_idx
            p_end = np.array([
                m.bun_base[0] + bun_r * math.sin(th),
                m.bun_base[1] - bun_r * math.cos(th),
                m.bun_base[2] + 0.008,
            ], dtype=np.float64)
            n_seg = 10
            ts = np.linspace(0.0, 1.0, n_seg)
            pts = np.zeros((n_seg, 3), dtype=np.float64)
            nrms = np.zeros((n_seg, 3), dtype=np.float64)
            for k, t in enumerate(ts):
                d_cur = (p_root - m.cranium_center) * (1.0 - t) + (p_end - m.cranium_center) * t
                off = off_b + 0.008 * math.sin(math.pi * t)
                ps, ns = m.surface_from_center(d_cur, offset=off)
                b_end = float(_smoothstep(0.66, 1.0, t))
                p_pt = ps * (1.0 - b_end) + p_end * b_end
                pts[k] = m.push_outside_body(p_pt, clearance=0.003)
                nrms[k] = ns
            widths = np.full(n_seg, 0.044 * w_m) * (0.80 + 0.22 * np.sin(math.pi * ts) - 0.35 * (ts ** 1.6))
            builder.add_card(pts, widths, nrms, u_range=u_strip, v_range=(0.98, 0.20), arch=0.18, cols=3, flip_u=bool(idx % 2))

    builder.end_part()

    # ── 2) 高髻（part='bun'）：精緻小巧三層盤繞髮圈（髻寬 ÷ 頭連髮寬目標 0.45–0.52，髻頂高過頭頂 6–10 cm） ──
    builder.begin_part('bun')
    tilt = math.radians(-14.0)
    ct, st = math.cos(tilt), math.sin(tilt)
    bun_h = (m.bun_top_z - m.bun_base[2]) - 0.002

    def bun_point(ang: float, tv: float, r_scale: float = 1.0, twist_phase: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
        """回傳三層盤繞高髻表面點與法線：帶明顯盤髮溝槽起伏，控制半寬 ≤ 4.5 cm（總寬 ~9.4–9.8 cm）"""
        phi = np.clip(tv, 0.03, 0.97) * math.pi
        # 三道盤圈微鼓輪廓（下圈、中扭圈、頂盤圈），打破光滑圓球感
        tier_ripple = 1.0 + 0.10 * math.sin(3.0 * math.pi * tv)
        twist_wave = 1.0 + 0.08 * math.sin(3.0 * ang + twist_phase)
        rad = (math.sin(phi) ** 0.68) * r_scale * tier_ripple * twist_wave
        # 調整半寬至 ~4.3 cm（總寬 ~9.3–9.6 cm），令 髻寬 ÷ 頭（連髮）寬 精準落在 0.47–0.50（目標 0.45–0.52）
        rx = 0.0428 * rad
        ry = 0.0395 * rad
        lz = (tv - 0.03) * bun_h
        lx = rx * math.cos(ang)
        ly = ry * math.sin(ang)
        nx_l = math.cos(ang) * math.sin(phi)
        ny_l = math.sin(ang) * math.sin(phi)
        nz_l = -math.cos(phi)
        wx = m.bun_base[0] + lx
        wy = m.bun_base[1] + ly * ct - lz * st
        wz = m.bun_base[2] + ly * st + lz * ct
        n_world = np.array([nx_l, ny_l * ct - nz_l * st, ny_l * st + nz_l * ct], dtype=np.float64)
        n_world /= np.linalg.norm(n_world) + 1e-9
        return np.array([wx, wy, wz], dtype=np.float64), n_world

    # 三層明顯盤繞扭結髮圈：(條數, tv範圍, 旋向, 弧長, 寬度, 扭轉相位, 額外拱高)
    coil_tiers = [
        # 1) 底座盤圈（順時針環繞，托起高髻並見明顯下圈）
        (10, (0.06, 0.40), +1.0, 1.85, 0.025, 0.0, 0.34),
        # 2) 中層反向交叉扭圈（逆時針交錯盤繞，形成 2–3 道清晰髮圈與扭紋）
        (10, (0.36, 0.74), -1.0, 1.95, 0.024, 1.4, 0.36),
        # 3) 上層圓頂收束盤圈（圓潤飽滿不尖，呈現自然盤花收口）
        (8, (0.64, 0.95), +1.0, 2.05, 0.022, 2.6, 0.34),
    ]
    for tier_idx, (n_c, (tv_lo, tv_hi), dir_s, arc_len, card_w, tw_ph, arch_v) in enumerate(coil_tiers):
        for i in range(n_c):
            a0 = i / n_c * math.tau + 0.25 * tier_idx + rng.uniform(-0.10, 0.10)
            n_s = 11
            ts = np.linspace(0.0, 1.0, n_s)
            pts = np.zeros((n_s, 3), dtype=np.float64)
            nrms = np.zeros((n_s, 3), dtype=np.float64)
            r_sc = rng.uniform(0.96, 1.05)
            for k, t in enumerate(ts):
                ang = a0 + dir_s * arc_len * t
                # 沿單片加入微弱上下波浪，強調股繩交纏感
                tv = tv_lo + (tv_hi - tv_lo) * t + 0.03 * math.sin(math.pi * 2.0 * t)
                p, n = bun_point(ang, float(np.clip(tv, 0.04, 0.96)), r_scale=r_sc, twist_phase=tw_ph)
                # 嚴格限制高髻半寬與頂高，精準符合比例（0.45–0.52）與高度（6–10 cm）目標
                p[0] = float(np.clip(p[0], -0.0485, 0.0485))
                p[2] = min(p[2], m.bun_top_z)
                pts[k], nrms[k] = p, n
            widths = np.full(n_s, card_w) * (0.76 + 0.30 * np.sin(math.pi * ts))
            builder.add_card(
                pts, widths, nrms,
                u_range=STRIP_MEDIUM if (i + tier_idx) % 2 else STRIP_DENSE,
                v_range=(0.94, 0.14),
                arch=arch_v,
                cols=3,
                flip_u=bool(i % 2),
            )

    # 頂部 4 片交叉收口扭帶（封住正頂並保留自然盤花紋路）
    for i in range(4):
        ang = i / 4 * math.pi + 0.35
        n_s = 9
        ts = np.linspace(0.0, 1.0, n_s)
        pts = np.zeros((n_s, 3), dtype=np.float64)
        nrms = np.zeros((n_s, 3), dtype=np.float64)
        for k, t in enumerate(ts):
            s_arc = (t - 0.5) * 2.0
            tv = 0.96 - 0.34 * (s_arc ** 2)
            a_cur = (ang if s_arc >= 0.0 else (ang + math.pi)) + 0.32 * s_arc
            p, n = bun_point(a_cur, tv, r_scale=0.98, twist_phase=0.8)
            p[0] = float(np.clip(p[0], -0.044, 0.044))
            p[2] = min(p[2], m.bun_top_z)
            pts[k], nrms[k] = p, n
        widths = np.full(n_s, 0.023) * (0.75 + 0.28 * np.sin(math.pi * ts))
        builder.add_card(pts, widths, nrms, u_range=STRIP_MEDIUM, v_range=(0.92, 0.16), arch=0.28, cols=3, flip_u=bool(i % 2))

    builder.end_part()


# ───────────────────────── 部件 3：多層長直後髮 ─────────────────────────

def _add_back_hair(builder: CardMeshBuilder, m: HeadMetrics, rng: np.random.Generator) -> dict[str, np.ndarray]:
    """
    建立多層次黑色長直後髮（part='back'）：
      - 由耳後與後腦中下部垂落至臀上（最低 z 目標 0.85–0.92，取 ~0.88 m）
      - 四個深度分層（內核心層、中層厚度、外層流動束＋側緣包邊、表層飄逸碎束）
      - 側面具備 4–5 cm 自然垂直垂墜厚度，背面呈柔美羽毛狀微 V 收尾，絕非一塊平板
    回傳後髮表層中心輪廓（z, y 陣列），供紅髮帶長尾精準貼於後髮外側不穿模。
    """
    builder.begin_part('back')

    # 動態基準高度：以臀部（pelvis_z）與軀幹長度（shoulder_z - pelvis_z）換算後髮尾高度，身高變動仍不錯位
    torso_scale = max((m.shoulder_z - m.pelvis_z) / 0.48, 0.5)
    back_tip_ref = m.pelvis_z + 0.020 * torso_scale  # 1.63m 時約 0.885 m（臀上／腰下）
    back_tip_floor = back_tip_ref - 0.017

    # 先沿背面中軸採樣身體背面輪廓，求重力垂墜包絡（經過肩胛後順勢垂落，不內陷貼腰）
    z_samples = np.linspace(m.eye_z + 0.015, back_tip_ref - 0.045, 24)
    body_back_center = np.array([m.back_surface_y(0.0, float(z)) for z in z_samples], dtype=np.float64)
    # 重力垂墜包絡：由上往下取「累積最大 y」（略帶極輕微向下回縮讓髮尾自然順直），確保不凹進腰窩
    drape_base = np.maximum.accumulate(body_back_center)
    # 肩部以下微調：若臀部較突，仍順勢清開身體
    drape_base = np.maximum(drape_base, body_back_center)

    def back_envelope_y(x: float, z: float, layer_off: float) -> float:
        """計算指定 (x, z) 與分層深度偏移的後髮垂墜 y 座標（越往後 +y 越厚）"""
        y_grav = float(np.interp(-z, -z_samples, drape_base))
        # 身體兩側（|x| 大）曲面略往前彎，髮幕亦隨之呈溫和弧形包覆背部
        x_curve = -0.32 * (x * x)
        y_local = m.back_surface_y(x, z)
        return max(y_grav + x_curve, y_local) + layer_off

    # 四層深度參數：(層名稱, 條數, u_strip, 深度偏移 y_off, 起始 z, 寬度範圍, 欄位數, 相對臀部基準偏移, 外緣抬升)
    # 中心最長束隨臀部動態計算（1.63m 時約 0.878–0.890 m），往兩側羽毛狀階梯上收
    layer_specs = [
        # Layer 0：內層致密基底（貼近頸背，填實剪影與厚實感）
        ('inner', 16, STRIP_DENSE, 0.011, m.eye_z - 0.025, (0.044, 0.024), 3, 0.000, 0.085),
        # Layer 1：中層飽滿厚度（建立側面厚度，略寬於肩背）
        ('mid', 20, STRIP_MEDIUM, 0.024, m.eye_z + 0.008, (0.040, 0.020), 3, -0.007, 0.115),
        # Layer 2：外層流動主束（豐富層次與光澤，側緣自然包角）
        ('outer', 22, STRIP_MEDIUM, 0.037, m.eye_z + 0.026, (0.036, 0.016), 3, -0.003, 0.155),
        # Layer 3：表層與髮尾飄逸細束（打破齊邊、做出柔和散開的羽毛尾端）
        ('wisp', 16, STRIP_FINE, 0.048, m.eye_z + 0.032, (0.024, 0.011), 2, +0.001, 0.210),
    ]

    for lname, n_cards, u_strip, y_off, z_root_base, (w0, w1), cols, dz_tip_rel, edge_raise in layer_specs:
        # 水平參數 s ∈ [-1, 1]（0 = 後背正中、±1 = 耳後兩側外緣）
        ss = np.linspace(-1.0, 1.0, n_cards) + rng.uniform(-0.025, 0.025, n_cards)
        ss = np.clip(ss, -1.0, 1.0)
        z_tip_center = back_tip_ref + dz_tip_rel * torso_scale
        for idx, s in enumerate(ss):
            s = float(s)
            as_ = abs(s)
            # 根部繞後腦勺分布：theta 從 ±1.72（耳後）到 ±π（正後）
            # s=0 → pi；s=+1 → +1.72（左側）；s=-1 → -1.72（右側）
            th_mag = math.pi - as_ * (math.pi - 1.72)
            th = th_mag if s >= 0.0 else -th_mag

            # 根部高度：外層略高覆蓋內層，兩側略微貼近耳後高度
            z_root = z_root_base + 0.016 * (1.0 - as_) + rng.uniform(-0.008, 0.008)
            p_root, n_root = m.surface_at_angle_z(th, z_root, offset=0.004 + y_off * 0.22)

            # 尾端高度：中央最長（相對臀部基準），往兩側平滑漸短形成自然 V/U 層次＋隨機參差
            z_tip = z_tip_center + edge_raise * torso_scale * (as_ ** 1.65) + rng.uniform(-0.006, 0.028)
            z_tip = max(back_tip_floor, z_tip)

            # 肩部與尾端水平展開寬度：過肩略寬、到下段略收攏並於髮尾自然微散
            x_root = float(p_root[0])
            x_shoulder = s * (m.shoulder_half_x * 0.68 + (0.010 if lname in ('mid', 'outer') else 0.0))
            x_tip = s * (m.shoulder_half_x * 0.50 + rng.uniform(-0.010, 0.018))

            n_seg = 14
            ts = np.linspace(0.0, 1.0, n_seg)
            pts = np.zeros((n_seg, 3), dtype=np.float64)
            nrms = np.zeros((n_seg, 3), dtype=np.float64)

            # 柔順長直微波（極輕微自然動態，保持長直垂墜流暢感）
            wave_freq = rng.uniform(1.1, 1.8)
            wave_ph = rng.uniform(0.0, math.tau)
            wave_amp_x = rng.uniform(0.002, 0.006) * (1.3 if lname == 'wisp' else 1.0)
            wave_amp_y = rng.uniform(0.0015, 0.005) * (1.2 if lname in ('outer', 'wisp') else 0.7)
            # 髮尾輕微外散微翹（令尾端層次分明）
            tip_splay_y = rng.uniform(-0.004, 0.012) if lname in ('outer', 'wisp') else rng.uniform(-0.004, 0.004)
            tip_splay_x = s * rng.uniform(0.002, 0.014)

            for k, t in enumerate(ts):
                z = z_root * (1.0 - t) + z_tip * t
                # 水平座標：上段從頭後滑開至肩背寬，下段緩緩收束至尾端
                if t < 0.30:
                    u = float(_smoothstep(0.0, 0.30, t))
                    x = x_root * (1.0 - u) + x_shoulder * u
                else:
                    u = float(_smoothstep(0.30, 1.0, t))
                    x = x_shoulder * (1.0 - u) + x_tip * u
                x += wave_amp_x * math.sin(wave_freq * math.pi * t + wave_ph) * (t ** 0.8) + tip_splay_x * (t ** 2.6)

                # 深度座標 y：根部貼後腦，順滑過渡到重力垂墜包絡面，維持多層厚度且後頸上段不外凸
                y_env = back_envelope_y(x, z, y_off * (0.35 + 0.65 * float(_smoothstep(0.0, 0.32, t))))
                head_blend = float(_smoothstep(0.0, 0.30, t))
                y = p_root[1] * (1.0 - head_blend) + y_env * head_blend
                # 中下段微弱自然層次波與尾端微散
                y += wave_amp_y * math.sin(wave_freq * math.pi * t + wave_ph + 1.1) * (t ** 0.9)
                y += tip_splay_y * (t ** 2.2)
                # 越到髮尾，前後層厚度略微柔和收斂（但仍保持立體分層，不壓扁成一塊板）
                if lname in ('outer', 'wisp'):
                    y -= 0.008 * (t ** 2.0)

                pt = np.array([x, y, z], dtype=np.float64)
                if t > 0.08:
                    pt = m.push_outside_body(pt, clearance=0.007 + 0.004 * (1 if lname != 'inner' else 0))
                pts[k] = pt

                # 法線朝外後方（兩側向外偏轉，令側面剪影飽滿圓潤）
                nx = math.sin(s * 0.95) * (0.75 if as_ > 0.55 else 0.45)
                ny = math.cos(s * 0.95)
                nm = np.array([nx, ny, 0.05 * (1.0 - t)], dtype=np.float64)
                nm /= np.linalg.norm(nm) + 1e-9
                nrms[k] = nm

            # 寬度由根部飽滿收窄到自然髮尾
            widths = (w0 * (1.0 - 0.52 * (ts ** 1.3)) + w1 * (ts ** 1.3)) * rng.uniform(0.90, 1.10)
            # 兩側外緣髮片適度微轉包角，避免近乎側對鏡頭造成掠射泛白
            roll = s * (16.0 if lname == 'outer' else (10.0 if lname == 'mid' else 4.0)) + rng.uniform(-5.0, 5.0)
            use_strip = STRIP_WISPY if (lname == 'wisp' and idx % 3 == 0) else u_strip
            builder.add_card(
                pts, widths, nrms,
                u_range=use_strip,
                v_range=(1.0, 0.0),
                arch=0.26 if cols == 3 else 0.0,
                cols=cols,
                flip_u=bool(idx % 2),
                roll_deg=roll,
            )

    # ── 耳後肩頸銜接縷（左右各 4 片）：填補耳後與長髮之間的空隙，正面亦可見微露長髮 ──
    for sign in (1.0, -1.0):
        for j in range(4):
            th = sign * (1.68 + 0.14 * j)
            z_root = m.eye_z - 0.005 + 0.008 * j
            p_root, _ = m.surface_at_angle_z(th, z_root, offset=0.005 + 0.003 * j)
            z_tip = m.waist_z + (0.060 + 0.060 * j) * torso_scale + rng.uniform(-0.015, 0.015)
            n_seg = 11
            ts = np.linspace(0.0, 1.0, n_seg)
            pts = np.zeros((n_seg, 3), dtype=np.float64)
            nrms = np.zeros((n_seg, 3), dtype=np.float64)
            x_sh = sign * (m.shoulder_half_x * (0.56 - 0.05 * j))
            for k, t in enumerate(ts):
                z = z_root * (1.0 - t) + z_tip * t
                x = p_root[0] * (1.0 - _smoothstep(0.0, 0.45, t)) + x_sh * _smoothstep(0.0, 0.45, t)
                y_env = back_envelope_y(x, z, 0.016 + 0.006 * j)
                # 耳後起段略偏側後方，讓正面輪廓喺頸側微露黑髮（呼應 turnaround 正視圖）
                y = p_root[1] * (1.0 - _smoothstep(0.0, 0.35, t)) + y_env * _smoothstep(0.0, 0.35, t)
                pt = m.push_outside_body(np.array([x, y, z], dtype=np.float64), clearance=0.009)
                pts[k] = pt
                nm = np.array([sign * 0.72, 0.69, 0.0], dtype=np.float64)
                nrms[k] = nm / np.linalg.norm(nm)
            widths = np.linspace(0.028, 0.014, n_seg)
            builder.add_card(
                pts, widths, nrms,
                u_range=STRIP_FINE if j % 2 else STRIP_MEDIUM,
                v_range=(1.0, 0.0),
                arch=0.22,
                cols=3,
                flip_u=bool(j % 2),
                roll_deg=sign * 18.0,
            )

    builder.end_part()

    # 從實際生成的後髮頂點（中軸 |x| < 0.055）量取各高度的最外表面 y，供紅髮帶緊貼垂落不懸空亦不穿模
    s_idx, e_idx = builder.part_ranges['back']
    V_back = np.array(builder.verts[s_idx:e_idx], dtype=np.float64)
    mid_mask = np.abs(V_back[:, 0]) < 0.055
    V_mid = V_back[mid_mask] if np.any(mid_mask) else V_back
    outer_y = np.zeros_like(z_samples)
    for i, z in enumerate(z_samples):
        band = V_mid[np.abs(V_mid[:, 2] - z) < 0.032]
        if len(band):
            outer_y[i] = float(np.percentile(band[:, 1], 95))
        else:
            outer_y[i] = back_envelope_y(0.0, float(z), 0.030)
    # 輕微三點平滑兩次，令髮帶沿後髮流線柔順滑落
    for _ in range(2):
        outer_y[1:-1] = 0.25 * outer_y[:-2] + 0.50 * outer_y[1:-1] + 0.25 * outer_y[2:]
    return {'z': z_samples, 'outer_y': outer_y}


# ───────────────────────── 部件 4：空氣瀏海與兩側鬢髮 ─────────────────────────

def _add_air_bangs(builder: CardMeshBuilder, m: HeadMetrics, rng: np.random.Generator) -> None:
    """
    建立自然中分八字空氣瀏海（part='bangs'）：
      - 全部髮根深藏於頭頂前部中分上梳髮流之下（y 往頭頂退入 1.5–2.5 cm），徹底消除額頭硬橫線與梳齒感
      - 中央 6 縷極輕薄微彎細絲，略微中分、尾端長短參差（最長輕拂眉線），透得見額頭與雙眉
      - 兩側各 4 縷八字弧形長碎瀏海，由中分頂部向左右優雅滑過眉尾與顴骨，自然融入兩側鬢髮
    """
    builder.begin_part('bangs')

    # 頭頂前中分起點（深藏喺上梳髮流內層之下，根部絕對唔露橫邊）
    crown_y = m.cranium_front_y + 0.022
    hit_c, _, _, _ = m.bvh.ray_cast(Vector((0.0, crown_y, m.head_top_z + 0.20)), Vector((0.0, 0.0, -1.0)), 0.35)
    crown_z = float(hit_c.z) if hit_c is not None else (m.head_top_z - 0.012)

    # (a) 中央薄透空氣碎瀏海（12 縷：覆蓋大半額頭、微中分、長短參差垂至眉線，保持透見皮膚絕非實心齊陰）
    # (根x, 額中角, 尾角, 相對眉峰dz, 根寬, 尾寬, 前拱離隙, UV區)
    center_wisps = [
        (-0.011, -0.34, -0.45, -0.025, 0.015, 0.008, 0.0082, STRIP_WISPY),
        (-0.009, -0.28, -0.37, -0.022, 0.014, 0.008, 0.0086, STRIP_FINE),
        (-0.007, -0.22, -0.29, -0.020, 0.015, 0.009, 0.0082, STRIP_WISPY),
        (-0.005, -0.15, -0.21, -0.019, 0.014, 0.008, 0.0088, STRIP_FINE),
        (-0.003, -0.09, -0.13, -0.017, 0.014, 0.008, 0.0084, STRIP_WISPY),
        (-0.001, -0.04, -0.06, -0.014, 0.012, 0.007, 0.0080, STRIP_WISPY),
        (+0.001, +0.03, +0.05, -0.015, 0.012, 0.007, 0.0080, STRIP_WISPY),
        (+0.003, +0.09, +0.13, -0.018, 0.014, 0.008, 0.0084, STRIP_WISPY),
        (+0.005, +0.16, +0.22, -0.020, 0.014, 0.008, 0.0088, STRIP_FINE),
        (+0.007, +0.22, +0.30, -0.021, 0.015, 0.009, 0.0082, STRIP_WISPY),
        (+0.009, +0.29, +0.38, -0.023, 0.014, 0.008, 0.0086, STRIP_FINE),
        (+0.011, +0.35, +0.46, -0.025, 0.015, 0.008, 0.0082, STRIP_WISPY),
    ]
    for idx, (rx, th_m, th_t, dz_b, w0, w1, bow, u_strip) in enumerate(center_wisps):
        # 根部藏於頭頂前中分髮流內
        p0 = np.array([rx, crown_y + rng.uniform(-0.003, 0.004), crown_z + 0.002], dtype=np.float64)
        # 過渡控制點 1：額頂轉折（自然順滑向前彎落額頭，無折角橫線）
        p1, _ = m.surface_at_angle_z(th_m * 0.55, m.hairline_z(th_m) + 0.002, offset=bow + 0.002)
        # 控制點 2：額頭中段輕盈前拱
        p2, _ = m.surface_at_angle_z(th_m, 0.5 * (m.hairline_z(th_m) + m.brow_z), offset=bow)
        # 尾端：長短參差，計及貼圖尾端羽毛漸淡後可見髮絲輕拂眉線而不擋眼
        z_tip_b = max(m.eye_z + 0.004, m.brow_z + dz_b)
        p3, _ = m.surface_at_angle_z(th_t, z_tip_b, offset=0.0048)

        n_seg = 12
        ts = np.linspace(0.0, 1.0, n_seg)
        pts = np.zeros((n_seg, 3), dtype=np.float64)
        nrms = np.zeros((n_seg, 3), dtype=np.float64)
        for k, t in enumerate(ts):
            omt = 1.0 - t
            p = (omt ** 3) * p0 + 3.0 * (omt ** 2) * t * p1 + 3.0 * omt * (t ** 2) * p2 + (t ** 3) * p3
            if t > 0.20:
                p = m.push_outside_body(p, clearance=0.0042)
            pts[k] = p
            d = p - m.cranium_center
            nrms[k] = d / (np.linalg.norm(d) + 1e-9)

        widths = np.linspace(w0, w1, n_seg) * (0.85 + 0.20 * np.sin(math.pi * ts))
        builder.add_card(
            pts, widths, nrms,
            u_range=u_strip,
            v_range=(0.98, 0.02),
            arch=0.06 if u_strip == STRIP_FINE else 0.0,
            cols=3 if u_strip == STRIP_FINE else 2,
            flip_u=bool(idx % 2),
        )

    # (b) 兩側八字弧形修飾瀏海（左右各 4 縷：同樣由頭頂中分處滑出，繞開眉眼向外弧落額角與臉頰）
    for sign in (1.0, -1.0):
        # (起點y偏, 額角中點角, 尾端角, 尾端z, 根寬, 尾寬, UV區)
        bazi_specs = [
            (0.000, 0.42, 0.66, m.brow_z - 0.016, 0.016, 0.008, STRIP_WISPY),
            (0.003, 0.54, 0.82, m.eye_z - 0.006, 0.018, 0.009, STRIP_FINE),
            (0.006, 0.68, 0.96, m.eye_z - 0.026, 0.020, 0.010, STRIP_FINE),
            (0.009, 0.82, 1.08, m.eye_z - 0.048, 0.021, 0.010, STRIP_MEDIUM),
        ]
        for j, (dy_r, am, at, z_tip, w0, w1, u_strip) in enumerate(bazi_specs):
            p0 = np.array([sign * (0.005 + 0.003 * j), crown_y + dy_r, crown_z + 0.002], dtype=np.float64)
            p1, _ = m.surface_at_angle_z(sign * (am * 0.65), m.hairline_z(sign * am) + 0.006, offset=0.011)
            p2, _ = m.surface_at_angle_z(sign * am, 0.5 * (m.hairline_z(sign * am) + m.eye_z), offset=0.010)
            p3, _ = m.surface_at_angle_z(sign * at, z_tip, offset=0.007)

            n_seg = 13
            ts = np.linspace(0.0, 1.0, n_seg)
            pts = np.zeros((n_seg, 3), dtype=np.float64)
            nrms = np.zeros((n_seg, 3), dtype=np.float64)
            for k, t in enumerate(ts):
                omt = 1.0 - t
                p = (omt ** 3) * p0 + 3.0 * (omt ** 2) * t * p1 + 3.0 * omt * (t ** 2) * p2 + (t ** 3) * p3
                if t > 0.18:
                    p = m.push_outside_body(p, clearance=0.005)
                pts[k] = p
                d = p - m.cranium_center
                nrms[k] = d / (np.linalg.norm(d) + 1e-9)

            widths = np.linspace(w0, w1, n_seg)
            builder.add_card(
                pts, widths, nrms,
                u_range=u_strip,
                v_range=(0.98, 0.02),
                arch=0.14 if u_strip != STRIP_WISPY else 0.0,
                cols=3 if u_strip != STRIP_WISPY else 2,
                flip_u=(sign < 0.0) ^ bool(j % 2),
                roll_deg=sign * 8.0,
            )

    builder.end_part()


def _add_side_locks(builder: CardMeshBuilder, m: HeadMetrics, rng: np.random.Generator) -> None:
    """
    建立兩側飽滿長鬢髮（part='sidelocks'）：
      - 依設定圖正面：左右各一束明顯且有厚度的柔順長髮（闊約 2.8–3.4 cm，每側由 7 片多層疊合）
      - 由耳前太陽穴柔順貼近臉頰側與頸側滑落，自然跨過鎖骨與胸部前緣垂至胸下（目標 z 1.12–1.22，取 ~1.16 m）
      - 僅對實際命中前胸表面的高度求重力包絡，杜絕頸部未命中時誤套胸部最突處造成向前折角
    """
    builder.begin_part('sidelocks')

    for sign in (1.0, -1.0):
        # 鎖骨至胸前的水平落位（肩前內側，正面清楚見到兩束飽滿垂於胸前）
        x_chest_base = sign * max(0.066, m.shoulder_half_x * 0.50)

        def torso_front_y(xq: float, zq: float) -> float | None:
            """由前方（-Y）朝後射線求軀幹正面 y；未命中回傳 None（絕不誤用胸尖預設值）"""
            hit_f, _, _, _ = m.bvh.ray_cast(Vector((float(xq), -0.45, float(zq))), Vector((0.0, 1.0, 0.0)), 0.70)
            return float(hit_f.y) if hit_f is not None else None

        # 每側 7 片構成寬 ~3.0–3.4 cm、具前後厚度與自然羽毛尖尾的飽滿肩前長髮束：
        # 尾端高度改以胸下高度（m.underbust_z）為基準按軀幹比例換算（1.63m 時與原 1.148–1.375 一致 ±1 cm）
        torso_scale = max((m.shoulder_z - m.pelvis_z) / 0.48, 0.5)
        # (根角, 根z偏移, 相對胸下dz, 胸前x偏, 根寬, 尾寬, 前清隙, UV區, 欄數, 微翻角)
        lock_specs = [
            # 1-2：內層厚實核心束（建構正面 3 cm+ 飽滿剪影，垂至胸下）
            (1.18, +0.022, +0.000, -0.007, 0.034, 0.022, 0.011, STRIP_DENSE, 3, +4.0),
            (1.26, +0.018, +0.015, +0.008, 0.033, 0.020, 0.012, STRIP_DENSE, 3, +10.0),
            # 3-4：中層立體厚度束（略靠前 4–6 mm，呈現飽滿厚度與層次）
            (1.14, +0.024, -0.007, +0.001, 0.032, 0.018, 0.016, STRIP_MEDIUM, 3, -3.0),
            (1.24, +0.020, +0.040, +0.012, 0.030, 0.017, 0.017, STRIP_MEDIUM, 3, +14.0),
            # 5-6：表層長短錯落細束（鎖骨至胸中層次過渡）
            (1.10, +0.024, +0.085, -0.009, 0.022, 0.011, 0.019, STRIP_FINE, 3, -6.0),
            (1.22, +0.016, +0.140, +0.009, 0.020, 0.010, 0.020, STRIP_FINE, 2, +8.0),
            # 7：內側貼臉輕盈細絲（沿臉頰下顎至鎖骨）
            (1.04, +0.020, +0.220, -0.012, 0.015, 0.007, 0.014, STRIP_WISPY, 2, -5.0),
        ]

        jaw_z = m.chin_z + 0.018
        cheek_p, _ = m.surface_at_angle_z(sign * 1.20, m.eye_z - 0.030, offset=0.007)
        jaw_p, _ = m.surface_at_angle_z(sign * 1.16, jaw_z, offset=0.008)

        for j, (th_a, dz_r, dz_tip_rel, dx_b, w0, w1, f_clear, u_strip, cols, r_deg) in enumerate(lock_specs):
            th0 = sign * th_a
            z_root = m.eye_z + dz_r
            z_tip = m.underbust_z + dz_tip_rel * torso_scale
            p_root, _ = m.surface_at_angle_z(th0, z_root, offset=0.006)

            n_seg = 20
            ts = np.linspace(0.0, 1.0, n_seg)
            xs = np.zeros(n_seg, dtype=np.float64)
            ys = np.zeros(n_seg, dtype=np.float64)
            zs = z_root * (1.0 - ts) + z_tip * ts
            wave_ph = rng.uniform(0.0, math.tau)

            x_sh = x_chest_base + sign * dx_b
            x_tip = x_sh + sign * (0.003 + rng.uniform(-0.004, 0.004))

            # 先計算平滑水平路徑 xs，再逐點量測對應 (xs[k], zs[k]) 的實際胸前表面 y
            for k, t in enumerate(ts):
                if t < 0.30:
                    u = float(_smoothstep(0.0, 0.30, t))
                    xs[k] = p_root[0] * (1.0 - u) + (jaw_p[0] + sign * dx_b * 0.5) * u
                else:
                    u = float(_smoothstep(0.30, 1.0, t))
                    xs[k] = (jaw_p[0] + sign * dx_b * 0.5) * (1.0 - u) + x_tip * u
                xs[k] += 0.002 * math.sin(1.8 * math.pi * t + wave_ph) * (t ** 0.8)

            # 基礎平滑前垂曲線（由耳前臉頰 → 鎖骨前 → 順重力垂落），遇到胸部曲面則平滑前讓不穿胸
            y_running = float(p_root[1])
            for k, t in enumerate(ts):
                z = float(zs[k])
                # 頸部以上：順臉頰側自然垂下（y 約 -0.035..-0.050，絕不向前突到嘴前）
                if z > m.shoulder_z + 0.015:
                    u = float(_smoothstep(0.0, 0.30, t))
                    y_base = p_root[1] * (1.0 - u) + (jaw_p[1] - 0.002 * (j % 3)) * u
                    y_running = min(y_running, y_base)
                    ys[k] = y_base
                else:
                    # 鎖骨與胸部以下：射線量取實際胸面 y；命中就順胸部向外滑出，過胸尖後垂直下垂（保持最小 y）
                    y_hit = torso_front_y(float(xs[k]), z)
                    if y_hit is not None:
                        y_running = min(y_running, y_hit - f_clear)
                    ys[k] = y_running + 0.002 * math.sin(1.4 * math.pi * t + wave_ph)

            # 平滑 y 曲線消除任何肩胸轉折硬角，再逐點以 push_outside_body 保證絕不穿胸
            for _ in range(3):
                ys[1:-1] = 0.25 * ys[:-2] + 0.50 * ys[1:-1] + 0.25 * ys[2:]

            pts = np.zeros((n_seg, 3), dtype=np.float64)
            nrms = np.zeros((n_seg, 3), dtype=np.float64)
            for k, t in enumerate(ts):
                pt = np.array([xs[k], ys[k], zs[k]], dtype=np.float64)
                if t > 0.12:
                    pt = m.push_outside_body(pt, clearance=0.009)
                pts[k] = pt
                nm = np.array([sign * (0.42 - 0.20 * t), -(0.90 + 0.06 * t), 0.05], dtype=np.float64)
                nrms[k] = nm / np.linalg.norm(nm)
            # 再做一次輕微平滑並重保防穿模，確保側面線條如真絲垂落般流暢
            for _ in range(2):
                pts[1:-1] = 0.25 * pts[:-2] + 0.50 * pts[1:-1] + 0.25 * pts[2:]
            for k in range(2, n_seg):
                pts[k] = m.push_outside_body(pts[k], clearance=0.008)

            widths = (w0 * (1.0 - 0.42 * (ts ** 1.35)) + w1 * (ts ** 1.35))
            builder.add_card(
                pts, widths, nrms,
                u_range=u_strip,
                v_range=(1.0, 0.02),
                arch=0.20 if cols == 3 else 0.0,
                cols=cols,
                flip_u=(sign < 0.0) ^ bool(j % 2),
                roll_deg=sign * r_deg,
            )

    builder.end_part()


# ───────────────────────── 部件 5：白玉簪 ─────────────────────────

def _add_lathe_x(bm: bmesh.types.BMesh, profile: list[tuple[float, float]], center_yz: tuple[float, float],
                 segs: int = 14) -> None:
    """沿 X 軸旋轉截面 profile=[(x, radius), ...] 建立封閉旋轉體"""
    cy, cz = center_yz
    rings: list[list[bmesh.types.BMVert]] = []
    for x, r in profile:
        rr = max(r, 1e-4)
        row = []
        for i in range(segs):
            a = i / segs * math.tau
            row.append(bm.verts.new((x, cy + rr * math.cos(a), cz + rr * math.sin(a))))
        rings.append(row)
    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        for i in range(segs):
            inext = (i + 1) % segs
            bm.faces.new((r0[i], r1[i], r1[inext], r0[inext]))
    # 兩端封口
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])


def _add_ellipsoid(bm: bmesh.types.BMesh, center: np.ndarray, radii: tuple[float, float, float],
                   rot_mat: np.ndarray | None = None, segs: int = 10, rings: int = 6) -> None:
    """在指定中心加入小橢球（用於玉花瓣、玉珠、葉片雕飾）"""
    rx, ry, rz = radii
    grid: list[list[bmesh.types.BMVert]] = []
    for iv in range(rings + 1):
        phi = iv / rings * math.pi
        sp, cp = math.sin(phi), math.cos(phi)
        row = []
        for iu in range(segs):
            th = iu / segs * math.tau
            local = np.array([rx * sp * math.cos(th), ry * sp * math.sin(th), rz * cp], dtype=np.float64)
            if rot_mat is not None:
                local = rot_mat @ local
            p = center + local
            row.append(bm.verts.new((float(p[0]), float(p[1]), float(p[2]))))
        grid.append(row)
    for iv in range(rings):
        for iu in range(segs):
            iu_n = (iu + 1) % segs
            v00, v01 = grid[iv][iu], grid[iv][iu_n]
            v11, v10 = grid[iv + 1][iu_n], grid[iv + 1][iu]
            if iv == 0:
                bm.faces.new((v00, v11, v10))
            elif iv == rings - 1:
                bm.faces.new((v00, v01, v10))
            else:
                bm.faces.new((v00, v01, v11, v10))


def build_hairpin(m: HeadMetrics) -> bpy.types.Object:
    """
    建立橫穿高髻的白玉簪：
      - 沿 X 軸水平穿過高髻中下部，兩端各略露出約 3.4 cm（總長 ~17.2 cm）
      - 梅花端在角色右側（-x，正面觀畫面左／背面觀畫面右，與設定圖三視圖一致）：五瓣白玉梅花＋玉珠＋雙小葉飾；
      - 另一端（+x 側）車出精緻白玉環珠與柔美收尖簪尾。
      （以下先在 +x 建模，最後整支沿 x 鏡像到正確一側）
    """
    pin_y = float(m.bun_base[1] + 0.008)
    pin_z = float(m.bun_base[2] + (m.bun_top_z - m.bun_base[2]) * 0.44)

    bm = bmesh.new()
    # 主簪身：配合修小後的高髻（總長 ~16.2 cm，兩端各溫婉露出約 3.4 cm）
    profile = [
        (-0.080, 0.0004),
        (-0.076, 0.0013),
        (-0.068, 0.0019),
        (-0.062, 0.0031),   # 尾端裝飾小玉環
        (-0.058, 0.0020),
        (-0.036, 0.0024),
        (+0.038, 0.0026),
        (+0.050, 0.0028),
        (+0.055, 0.0039),   # 花飾頸環
        (+0.059, 0.0026),
        (+0.066, 0.0031),
        (+0.074, 0.0014),
    ]
    _add_lathe_x(bm, profile, (pin_y, pin_z), segs=14)

    # +x 端白玉梅花飾（更顯精巧細緻，貼合設定圖纖巧玉飾比例）
    flower_c = np.array([0.069, pin_y - 0.001, pin_z + 0.001], dtype=np.float64)
    _add_ellipsoid(bm, flower_c, (0.0038, 0.0038, 0.0038), segs=10, rings=6)
    for k in range(5):
        ang = k / 5 * math.tau + 0.25
        px = flower_c[0] + 0.0056 * math.cos(ang)
        py = flower_c[1] + 0.0020 * math.sin(ang)
        pz = flower_c[2] + 0.0058 * math.sin(ang)
        ca, sa = math.cos(ang), math.sin(ang)
        rot = np.array([
            [ca, 0.0, -sa],
            [0.0, 1.0, 0.0],
            [sa, 0.0, ca],
        ], dtype=np.float64)
        _add_ellipsoid(bm, np.array([px, py, pz]), (0.0050, 0.0026, 0.0038), rot_mat=rot, segs=10, rings=5)

    for sgn in (1.0, -1.0):
        ang = sgn * 0.58
        ca, sa = math.cos(ang), math.sin(ang)
        rot = np.array([
            [ca, 0.0, -sa],
            [0.0, 1.0, 0.0],
            [sa, 0.0, ca],
        ], dtype=np.float64)
        leaf_c = np.array([0.058, pin_y, pin_z + sgn * 0.0046], dtype=np.float64)
        _add_ellipsoid(bm, leaf_c, (0.0054, 0.0020, 0.0025), rot_mat=rot, segs=8, rings=4)

    _add_ellipsoid(bm, np.array([-0.062, pin_y, pin_z]), (0.0033, 0.0033, 0.0033), segs=10, rings=5)

    # 設定圖正面梅花在畫面左（角色右，-x）：整支沿 x 鏡像，鏡像會反轉繞序，故同時反轉面向
    for v in bm.verts:
        v.co.x = -v.co.x
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])

    me = bpy.data.meshes.new('Hairpin')
    bm.to_mesh(me)
    bm.free()
    me.validate()
    me.update()
    return kit.link(bpy.data.objects.new('Hairpin', me))


# ───────────────────────── 部件 6：紅髮帶（蝴蝶結＋兩條長尾） ─────────────────────────

def _add_ribbon_strip(
    verts: list[tuple[float, float, float]],
    faces: list[tuple[int, int, int, int]],
    uvs: list[tuple[float, float]],
    pts: np.ndarray,
    widths: np.ndarray,
    out_normals: np.ndarray,
    swallowtail: float = 0.0,
    arch: float = 0.08,
    roll_deg: float = 0.0,
) -> None:
    """
    沿導線建立絲帶帶狀網格（3 欄截面以呈現柔和絲綢褶弧，可選燕尾／斜裁末端）：
      - swallowtail > 0 時，末端中軸往內收凹成燕尾切口（古風長髮帶特徵）
    """
    n = len(pts)
    tang = np.zeros_like(pts)
    tang[0] = pts[1] - pts[0]
    tang[-1] = pts[-1] - pts[-2]
    if n > 2:
        tang[1:-1] = pts[2:] - pts[:-2]
    tang /= np.linalg.norm(tang, axis=1, keepdims=True) + 1e-9

    side = np.cross(out_normals, tang)
    sn = np.linalg.norm(side, axis=1, keepdims=True)
    bad = (sn[:, 0] < 1e-5)
    if np.any(bad):
        side[bad] = np.cross(np.array([1.0, 0.0, 0.0])[None, :], tang[bad])
        sn = np.linalg.norm(side, axis=1, keepdims=True)
    side /= sn + 1e-9
    nrm = np.cross(tang, side)
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-9

    if abs(roll_deg) > 1e-3:
        r = math.radians(roll_deg)
        cr, sr = math.cos(r), math.sin(r)
        side, nrm = side * cr + nrm * sr, -side * sr + nrm * cr

    off = len(verts)
    ts = np.linspace(0.0, 1.0, n)
    for i in range(n):
        hw = 0.5 * float(widths[i])
        p = pts[i]
        s = side[i]
        nm = nrm[i]
        a_h = arch * hw
        # 末列做優雅燕尾切口（左右兩角略低、中央微內縮）或斜裁
        p_mid = p + nm * a_h
        if swallowtail > 0.0 and i == n - 1:
            p_mid = p_mid - tang[i] * swallowtail
        verts.append(tuple(p - s * hw))
        verts.append(tuple(p_mid))
        verts.append(tuple(p + s * hw))

    for i in range(n - 1):
        va, vb = float(ts[i]), float(ts[i + 1])
        for c in range(2):
            ua, ub = c * 0.5, (c + 1) * 0.5
            i00 = off + i * 3 + c
            i01 = i00 + 1
            i11 = off + (i + 1) * 3 + c + 1
            i10 = i11 - 1
            faces.append((i00, i10, i11, i01))
            uvs.extend([(ua, va), (ua, vb), (ub, vb), (ub, va)])


def build_ribbon(m: HeadMetrics, back_profile: dict[str, np.ndarray],
                 hair_verts: np.ndarray | None = None) -> bpy.types.Object:
    """
    建立紅絲綢髮帶（貼合設定圖背面與側面）：
      - 蝴蝶結：扁平貼住後腦、左右向斜下方優雅攤開（總寬約頭寬 60–65% ≈ 11.6 cm），
        正面與 3/4 視角不凸出紅色圓球；位置精準貼在實際後腦髮流之外，不被上梳髮遮住
      - 兩條長尾：清楚分開（中間留明顯黑髮縫隙）、每條寬約 3.0 cm、尾端 V 形斜裁、
        長度錯開約 3.8 cm 並垂至肩胛骨下（左尾 1.158 m、右尾 1.196 m，皆在目標 1.12–1.25 內）
    """
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, int, int, int]] = []
    uvs: list[tuple[float, float]] = []

    z_prof = back_profile['z']
    y_prof = back_profile['outer_y']

    def ribbon_outer_y(z: float) -> float:
        return float(np.interp(-z, -z_prof, y_prof))

    # 蝴蝶結中心位置：高髻後下緣（實測該高度後腦髮片外表面 y，外移 5 mm 令結體清晰貼於髮表不被穿遮）
    knot_z = float(m.bun_base[2] - 0.030)
    p_head_back, _ = m.surface_at_angle_z(math.pi, knot_z, offset=0.022)
    knot_y = float(p_head_back[1])
    if hair_verts is not None and len(hair_verts):
        near = hair_verts[(np.abs(hair_verts[:, 0]) < 0.032) & (np.abs(hair_verts[:, 2] - knot_z) < 0.018)]
        if len(near):
            knot_y = max(knot_y, float(np.percentile(near[:, 1], 97)) + 0.005)
    knot_c = np.array([0.0, knot_y, knot_z], dtype=np.float64)

    # 1) 中央蝴蝶結結心（扁薄緊緻絲帶箍，前後厚度 ≤ 4.5 mm）
    n_k = 10
    ts_k = np.linspace(0.0, 1.0, n_k)
    pts_k = np.zeros((n_k, 3), dtype=np.float64)
    nrms_k = np.zeros((n_k, 3), dtype=np.float64)
    for k, t in enumerate(ts_k):
        ang = (t - 0.5) * math.pi * 1.05
        pts_k[k] = knot_c + np.array([0.0, 0.0020 + 0.0022 * math.cos(ang), 0.0075 * math.sin(ang)], dtype=np.float64)
        nrms_k[k] = np.array([0.0, math.cos(ang), math.sin(ang)], dtype=np.float64)
    _add_ribbon_strip(verts, faces, uvs, pts_k, np.full(n_k, 0.011), nrms_k, arch=0.06)

    # 2) 左右扁薄絲帶摺環（單側展開 ~5.6 cm，由扁平絲帶前後對摺成耳，總厚度 ~4.8 mm ≤ 6 mm，
    #    帶結心收捏摺痕與自然絲綢微皺；先沿耳軸量取後腦髮表，再疊加薄摺層確保不被壓扁或膨脹成骨頭形）
    for sign in (1.0, -1.0):
        n_l = 24
        ts_l = np.linspace(0.0, 1.0, n_l)
        span = 0.056
        droop = math.radians(24.0)
        cd, sd = math.cos(droop), math.sin(droop)
        half_thick = 0.0022  # 摺環前後總厚度 4.4 mm（加摺痕 ≤ 5.2 mm，嚴格 ≤ 6 mm）

        # 預先量取耳軸沿線的後腦髮表基準 y(u)，平滑後再套用前後薄摺層
        u_grid = np.linspace(0.0, 1.0, 12)
        y_surf_grid = np.zeros_like(u_grid)
        for gi, u in enumerate(u_grid):
            px = knot_c[0] + sign * span * cd * u
            pz = knot_c[2] - span * sd * u
            py = knot_c[1] - 0.014 * (u ** 1.45)
            if hair_verts is not None and len(hair_verts):
                near = hair_verts[
                    (np.abs(hair_verts[:, 0] - px) < 0.015)
                    & (np.abs(hair_verts[:, 2] - pz) < 0.015)
                ]
                if len(near):
                    py = max(py, float(np.percentile(near[:, 1], 96)) + 0.0035)
            p_chk = m.push_outside_body(np.array([px, py, pz], dtype=np.float64), clearance=0.014)
            y_surf_grid[gi] = p_chk[1]
        for _ in range(2):
            y_surf_grid[1:-1] = 0.25 * y_surf_grid[:-2] + 0.50 * y_surf_grid[1:-1] + 0.25 * y_surf_grid[2:]

        # 沿閉合絲帶路徑建立 5 欄截面（寬度方向沿耳高，中央帶結心捏摺凹痕與絲綢柔褶）
        cols_c = np.array([-1.0, -0.5, 0.0, +0.5, +1.0], dtype=np.float64)
        n_cols = len(cols_c)
        # 耳高方向（與耳軸垂直且朝上）
        up_axis = np.array([sign * sd, 0.0, cd], dtype=np.float64)
        ear_axis = np.array([sign * cd, 0.0, -sd], dtype=np.float64)

        pts_c = np.zeros((n_l, 3), dtype=np.float64)
        out_n = np.zeros((n_l, 3), dtype=np.float64)
        widths_l = np.zeros(n_l, dtype=np.float64)
        u_vals = np.zeros(n_l, dtype=np.float64)
        for k, t in enumerate(ts_l):
            # t: 0（結心後層）→ 0.5（外側摺角）→ 1.0（結心前層）
            u = float(math.sin(math.pi * t) ** 0.85)
            u_vals[k] = u
            y_base = float(np.interp(u, u_grid, y_surf_grid))
            # 後層貼髮表（-half_thick）、前層向外（+half_thick），外側 t=0.5 呈俐落絲帶彎摺
            d_fold = -half_thick * math.cos(math.pi * t)
            # 前層微加一絲柔和波浪摺勢，模擬絲帶自然垂墜
            ripple = 0.0005 * math.sin(2.0 * math.pi * u) if t > 0.5 else 0.0
            pts_c[k] = np.array([
                knot_c[0] + sign * span * cd * u,
                y_base + half_thick + d_fold + ripple,
                knot_c[2] - span * sd * u,
            ], dtype=np.float64)
            # 外法線在 (ear_axis, +Y) 平面平順由 -Y（後層）經 ear_axis（外側摺彎）轉至 +Y（前層）
            n_dir = (-math.cos(math.pi * t)) * np.array([0.0, 1.0, 0.0]) + (math.sin(math.pi * t) ** 3) * ear_axis
            out_n[k] = n_dir / (np.linalg.norm(n_dir) + 1e-9)
            # 絲帶寬度（垂直耳高）：結心收捏至 7 mm，外半舒展至 21 mm，絕不臃腫
            widths_l[k] = 0.007 + 0.014 * (math.sin(math.pi * t) ** 0.72)

        off = len(verts)
        for k in range(n_l):
            hw = 0.5 * widths_l[k]
            p = pts_c[k]
            nm = out_n[k]
            u = u_vals[k]
            # 結心附近中央捏摺凹痕（向內收 0.8 mm）＋前層微弧，表現真實絲帶摺痕
            pinch = 1.0 - 0.58 * u
            for c_u in cols_c:
                crease = -0.0008 * pinch * math.cos(0.5 * math.pi * c_u) + 0.0004 * (1.0 - c_u * c_u) * u
                v_pt = p + up_axis * (c_u * hw) + nm * crease
                verts.append(tuple(v_pt))

        for k in range(n_l - 1):
            va, vb = float(ts_l[k]), float(ts_l[k + 1])
            for c in range(n_cols - 1):
                ua, ub = c / (n_cols - 1), (c + 1) / (n_cols - 1)
                i00 = off + k * n_cols + c
                i01 = i00 + 1
                i11 = off + (k + 1) * n_cols + c + 1
                i10 = i11 - 1
                # 確保正面（前層 t>0.5）法線朝向 +Y（外側）
                if sign > 0.0:
                    faces.append((i00, i10, i11, i01))
                    uvs.extend([(ua, va), (ua, vb), (ub, vb), (ub, va)])
                else:
                    faces.append((i00, i01, i11, i10))
                    uvs.extend([(ua, va), (ub, va), (ub, vb), (ua, vb)])

    # 3) 兩條清楚分開的紅髮帶長尾（尾端高度改相對肩胛高度 m.scapula_z 計算，1.63m 時約 1.158 / 1.196 m）
    torso_scale = max((m.shoulder_z - m.pelvis_z) / 0.48, 0.5)
    # (名稱鍵, 側號, 相對肩胛dz, 水平偏移基準, 波浪相位, 後方清隙, V形斜切深度)
    tail_specs = [
        ('tail_l', +1.0, -0.042, +0.023, 0.4, 0.005, 0.020),  # 左長尾：垂至肩胛下（1.63m 時約 1.158 m）
        ('tail_r', -1.0, -0.004, -0.022, 2.5, 0.008, 0.018),  # 右長尾：錯開約 3.8 cm（1.63m 時約 1.196 m）
    ]
    tail_ranges: dict[str, tuple[int, int]] = {}
    for tname, sign, dz_tip_rel, x_target, phase, y_clear, notch in tail_specs:
        z_tip = m.scapula_z + dz_tip_rel * torso_scale
        v_start = len(verts)
        n_t = 20
        ts_t = np.linspace(0.0, 1.0, n_t)
        pts_t = np.zeros((n_t, 3), dtype=np.float64)
        nrms_t = np.zeros((n_t, 3), dtype=np.float64)
        widths_t = np.zeros(n_t, dtype=np.float64)

        z_start = knot_z - 0.003
        for k, t in enumerate(ts_t):
            z = z_start * (1.0 - t) + z_tip * t
            # 起段略靠結心，迅速平順拉開至 ±2.2–2.4 cm，中下段微帶自然絲綢飄動但保持清楚雙帶分隔
            spread = float(_smoothstep(0.0, 0.24, t))
            x = sign * 0.005 * (1.0 - spread) + x_target * spread
            x += 0.003 * math.sin(1.8 * math.pi * t + phase) * (t ** 0.8)
            # 緊貼實測後髮表層垂落
            y_hair = ribbon_outer_y(z)
            blend = float(_smoothstep(0.0, 0.22, t))
            y = (knot_c[1] + 0.002) * (1.0 - blend) + (y_hair + y_clear) * blend
            y += 0.002 * math.sin(1.6 * math.pi * t + phase + 0.7) * (t ** 0.8)

            pt = m.push_outside_body(np.array([x, y, z], dtype=np.float64), clearance=0.015)
            pts_t[k] = pt
            nm = np.array([sign * 0.16 * spread, 0.985, 0.03], dtype=np.float64)
            nrms_t[k] = nm / np.linalg.norm(nm)
            # 結心下捏窄至 1.2 cm，迅速展開至規格寬度 2.9 cm（~3 cm）
            widths_t[k] = 0.012 + 0.017 * float(_smoothstep(0.0, 0.16, t))

        _add_ribbon_strip(
            verts, faces, uvs, pts_t, widths_t, nrms_t,
            swallowtail=notch, arch=0.07, roll_deg=sign * 4.0,
        )
        tail_ranges[tname] = (v_start, len(verts))

    me = bpy.data.meshes.new('HairRibbon')
    me.from_pydata(verts, [], faces)
    uv_layer = me.uv_layers.new(name='UVMap')
    uv_layer.data.foreach_set('uv', np.asarray(uvs, dtype=np.float32).ravel())
    me.validate()
    me.update()
    obj = kit.link(bpy.data.objects.new('HairRibbon', me))
    for k, (s, e) in tail_ranges.items():
        obj[f'part_{k}'] = [int(s), int(e)]
    return obj


# ───────────────────────── 主入口 ─────────────────────────

def build_hair(body: bpy.types.Object, arm: bpy.types.Object, info: dict) -> dict[str, bpy.types.Object]:
    """
    建立主角完整頭髮組件並全部綁定到 arm 的 Head 骨。
    回傳字典包含：'scalp'、'hair'、'hairpin'、'ribbon'。
    """
    m = measure_head(body, arm, info)
    rng = np.random.default_rng(108)
    scalp = build_scalp_cap(body, m)

    builder = CardMeshBuilder()
    _add_updo_and_bun(builder, m, rng)
    back_profile = _add_back_hair(builder, m, rng)
    _add_air_bangs(builder, m, rng)
    _add_side_locks(builder, m, rng)
    hair_obj = builder.to_object('HairCards')
    hairpin_obj = build_hairpin(m)
    ribbon_obj = build_ribbon(m, back_profile, np.array(builder.verts, dtype=np.float64))

    # 記錄動態頭部基準到 hair_obj 自訂屬性，方便預覽腳本計算相對高度
    hair_obj['head_top_z'] = float(m.head_top_z)
    hair_obj['brow_z'] = float(m.brow_z)
    hair_obj['eye_z'] = float(m.eye_z)

    parts = {
        'scalp': scalp,
        'hair': hair_obj,
        'hairpin': hairpin_obj,
        'ribbon': ribbon_obj,
    }
    for o in parts.values():
        _bind_head(o, arm)
    return parts
