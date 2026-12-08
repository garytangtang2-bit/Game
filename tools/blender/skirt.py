"""
內層衣物（R4a-1）：內裙＋淡青襯裙邊、交領下貼身白中衣、低面數打底褲。

設計重點：
  - 全部由身體網格量度（不寫死腰高）：用「去掉手臂的軀幹＋雙腿」BVH 射線量出腰、胸下（underbust）、
    由外向內的身體包絡線，再疊上設定圖實測的橢圓目標（1 px ≈ 1.63 mm），兩者取較大者，
    因此內裙永遠包得住身體，不會露腿；
  - SkirtShape 是「內裙的連續曲面」（半徑 R(z, θ) + 圓心 cy(z)），外紗擺（gauze.py）直接向它外擴，
    所以內外層之間的間距由數學保證，而不是靠模擬碰運氣；
  - 中衣、打底褲沿用身體網格外擴成殼，再減面（面數預算：內裙＋中衣＋打底褲 ≤ 10,000）。

座標慣例：Z 向上、公尺、+x = 角色左邊、−y = 角色前面。
θ 角：0 = 正前方（−y），+π/2 = 角色左側（+x），點 = (c.x + r·sinθ, cy − r·cosθ)。
"""
from __future__ import annotations

import copy
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy.interpolate import PchipInterpolator

from shapely.geometry import MultiPoint

import attire
import garment
import kit

# 權重群組名前綴：手臂與頭頸（用來把手臂、頭排除在「軀幹＋雙腿」之外）
ARM_BONES = ('upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky')
HEAD_BONES = ('Head', 'neck')

SHORTS_OFFSET = 0.005     # 打底長褲離皮膚（m）
BODICE_OFFSET = 0.0075    # 中衣離皮膚（m）；比打底褲外 2.5 mm，兩者重疊處不會 z-fighting
SKIRT_CLEAR = 0.010       # 內裙離身體外輪廓的最小距離（m）；比中衣再外 2.5 mm
HEM_Z = 0.095             # 內裙（白）下緣高度：對齊設定圖腳眼（z 0.09–0.10），完整露出白靴
PETTI_Z = 0.082           # 襯裙邊下緣高度：比白裙低 1.3 cm（第 068 項淡青襯邊，在靴口上方）
PETTI_IN = 0.004          # 襯裙比白裙內縮 4 mm（藏在裙內，只露出下緣一圈）
N_THETA = 128             # 內裙圓周分段（32 道直褶 × 每褶 4 段，保證幾何直褶清晰可見）
N_ROWS = 25               # 內裙高度分段（24 列四邊形 × 128 段 = 6,144 tris）
PLEATS = 32               # 直褶數（約 32 道）
PLEAT_TOP = 0.003         # 褶深（腰／裙頭附近）：3 mm
PLEAT_BOT = 0.0075        # 褶深（下襬）：約 7.5–8 mm

# 設定圖實測的內裙橢圓基準半軸（未含向外凸出的直褶深度）：
# 依新下襬高度 HEM_Z = 0.095 重新縮放，並略收左右半闊約 1 cm 令外紗波浪疊加後正／背剪影貼合設定圖
A_KNOTS = [(0.06, 0.246), (0.095, 0.242), (0.30, 0.220), (0.60, 0.194), (0.95, 0.146), (1.06, 0.118), (1.12, 0.112)]
B_KNOTS = [(0.06, 0.192), (0.095, 0.188), (0.30, 0.176), (0.60, 0.160), (0.95, 0.134), (1.06, 0.096), (1.12, 0.090)]
_A_INTERP = PchipInterpolator([k[0] for k in A_KNOTS], [k[1] for k in A_KNOTS])
_B_INTERP = PchipInterpolator([k[0] for k in B_KNOTS], [k[1] for k in B_KNOTS])


# ───────────────────────── 身體量度工具 ─────────────────────────

def body_verts(body: bpy.types.Object) -> np.ndarray:
    """身體（靜止姿勢）頂點座標 (n, 3)"""
    me = body.data
    a = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', a)
    return a.reshape(-1, 3).astype(np.float64)


def group_weight(body: bpy.types.Object, prefixes: tuple[str, ...]) -> np.ndarray:
    """每個頂點在「名稱以 prefixes 開頭的骨」上的權重總和"""
    names = {g.index: g.name for g in body.vertex_groups}
    w = np.zeros(len(body.data.vertices))
    for v in body.data.vertices:
        w[v.index] = sum(g.weight for g in v.groups if names[g.group].startswith(prefixes))
    return w


def torso_legs_tree(body: bpy.types.Object, P: np.ndarray, arm_w: np.ndarray) -> BVHTree:
    """只含軀幹、雙腿、頭的 BVH（去掉手臂面），量度「身體外輪廓」時手臂不會干擾"""
    tris = []
    for p in body.data.polygons:
        vs = list(p.vertices)
        if all(arm_w[v] < 0.5 for v in vs):
            for k in range(1, len(vs) - 1):
                tris.append((vs[0], vs[k], vs[k + 1]))
    return BVHTree.FromPolygons([tuple(v) for v in P], tris)


def _hit(tree: BVHTree, o: tuple[float, float, float], d: tuple[float, float, float], far: float):
    loc, _n, _i, dist = tree.ray_cast(Vector(o), Vector(d), far)
    return None if loc is None else (loc, dist)


def _smooth_up(R: np.ndarray, it_theta: int, it_z: int) -> np.ndarray:
    """只往外取的平滑（結果不會小於原值）：沿 θ（第 1 軸）與 z（第 0 軸）做三點平均再取大"""
    for _ in range(it_theta):
        R = np.maximum(R, (np.roll(R, 1, 1) + 2 * R + np.roll(R, -1, 1)) / 4)
    for _ in range(it_z):
        up = np.vstack([R[:1], R[:-1]])
        dn = np.vstack([R[1:], R[-1:]])
        R = np.maximum(R, (up + 2 * R + dn) / 4)
    return R


def _convex_ring(r_raw: np.ndarray, th: np.ndarray) -> np.ndarray:
    """把同一高度 z 的極座標身體截面取 2D 凸包，再沿各角度射線求精確半徑（消除腿縫與背溝凹陷）"""
    valid = r_raw > 1e-4
    if valid.sum() < 4:
        return r_raw.copy()
    pts = np.column_stack([r_raw[valid] * np.sin(th[valid]), -r_raw[valid] * np.cos(th[valid])])
    hull = MultiPoint(pts).convex_hull
    if hull.geom_type != 'Polygon':
        return r_raw.copy()
    coords = np.asarray(hull.exterior.coords, dtype=np.float64)
    # 以射線 (0,0) + t*(dx,dy) (t > 0) 與凸包每條邊求交
    ax, ay = coords[:-1, 0], coords[:-1, 1]
    ex, ey = np.diff(coords[:, 0]), np.diff(coords[:, 1])
    out = r_raw.copy()
    for i, t_ang in enumerate(th):
        dx, dy = math.sin(t_ang), -math.cos(t_ang)
        denom = dx * ey - dy * ex
        ok = np.abs(denom) > 1e-12
        if not ok.any():
            continue
        t_ray = (ax[ok] * ey[ok] - ay[ok] * ex[ok]) / denom[ok]
        u_seg = (ax[ok] * dy - ay[ok] * dx) / denom[ok]
        hit = (t_ray > 0.0) & (u_seg >= -1e-6) & (u_seg <= 1.0 + 1e-6)
        if hit.any():
            out[i] = max(out[i], float(t_ray[hit].max()))
    return out


def _monotone_upper_hull(zs: np.ndarray, r_col: np.ndarray, iz_top: int) -> np.ndarray:
    """
    針對 z <= zs[iz_top] 的某個角度半徑序列 r(z)：
      1. 由裙頭 iz_top 向下（到下襬 iz=0）做累積最大值，確保隨 z 下降嚴格單調不減（絕不向內縮回）；
      2. 在 (s = z_top - z, r) 平面做上凸包（upper convex hull），把臀部凸出與腿部之間拉成順滑高腰微 A 字斜線。
    """
    out = r_col.copy()
    sub = out[:iz_top + 1].copy()
    # 由上（索引 iz_top）往下（索引 0）取累積最大值
    for k in range(iz_top - 1, -1, -1):
        if sub[k] < sub[k + 1]:
            sub[k] = sub[k + 1]
    # 轉成隨 s 遞增（s=0 為裙頭，s 最大為下襬）做上凸包
    s = (zs[iz_top] - zs[:iz_top + 1])[::-1]
    y = sub[::-1]
    hull_idx: list[int] = []
    for i in range(len(s)):
        while len(hull_idx) >= 2:
            a, b = hull_idx[-2], hull_idx[-1]
            # 叉積 >= 0 代表中間點 b 在 a→i 連線下方（凹陷），彈出 b
            if (s[b] - s[a]) * (y[i] - y[a]) - (y[b] - y[a]) * (s[i] - s[a]) >= -1e-12:
                hull_idx.pop()
            else:
                break
        hull_idx.append(i)
    y_hull = np.interp(s, s[hull_idx], y[hull_idx])
    out[:iz_top + 1] = np.maximum(sub, y_hull[::-1])
    return out


class SkirtShape:
    """
    內裙的連續曲面：半徑 R[iz, iθ]（相對固定圓心 (0, cy)）。
    由身體橫截面 2D 凸包 + 設定圖橢圓目標合成，再沿高度由裙頭向下做單調上凸包，
    確保高腰錐形輪廓順滑不貼臀凹，側面後緣嚴格單調。
    量度結果存成屬性：z_waist（最細腰）、z_bust（胸高點）、z_under（胸下）、z_top（裙頭，腰封範圍內）、
    shoulder_z（身體實測肩頸上緣高度，供外紗紙樣貼合肩線）。
    """

    def __init__(self) -> None:
        self.zs = np.zeros(0)
        self.th = np.zeros(0)
        self.R = np.zeros((0, 0))
        self.env = np.zeros((0, 0))     # 純身體包絡半徑（未加間隙），診斷用
        self.cy = np.zeros(0)
        self.dz = 0.01
        self.z_waist = 0.0
        self.z_bust = 0.0
        self.z_under = 0.0
        self.z_top = 0.0
        self.cy_hem = 0.0
        self.shoulder_pts: list[tuple[float, float]] = []
        self.profile: dict[str, np.ndarray] = {}
        self.tree: BVHTree | None = None

    # ── 評估 ──
    def center(self, z):
        """圓心 y（全裙恆定於腰臀中心附近，避免圓心漂移造成背面臀部折角）"""
        return np.interp(np.asarray(z, float), self.zs, self.cy)

    def pleat_depth(self, z):
        """內裙 32 道直褶的幾何深度（峰谷差）：裙頭附近 3 mm，線性加深至下襬 8 mm"""
        z_arr = np.asarray(z, float)
        t = np.clip((self.z_top - z_arr) / max(self.z_top - HEM_Z, 1e-6), 0.0, 1.0)
        return PLEAT_TOP + (PLEAT_BOT - PLEAT_TOP) * t

    def radius(self, z, theta):
        """雙線性取內裙基準（無褶谷底）半徑；θ 週期、z 夾在量度範圍內"""
        z, th = np.broadcast_arrays(np.asarray(z, float), np.asarray(theta, float))
        th = np.mod(th, 2 * math.pi)
        nz, nth = self.R.shape
        fz = np.clip((z - self.zs[0]) / self.dz, 0, nz - 1 - 1e-9)
        iz = np.floor(fz).astype(int)
        tz = fz - iz
        ft = th / (2 * math.pi / nth)
        it = np.floor(ft).astype(int) % nth
        tt = ft - np.floor(ft)
        it2 = (it + 1) % nth
        R = self.R
        r0 = (1 - tt) * R[iz, it] + tt * R[iz, it2]
        r1 = (1 - tt) * R[iz + 1, it] + tt * R[iz + 1, it2]
        return (1 - tz) * r0 + tz * r1

    def outer_radius(self, z, theta):
        """內裙含直褶峰頂的外包絡半徑（外紗擺應從此曲面再外擴，永不撞到直褶）"""
        return self.radius(z, theta) + self.pleat_depth(z)

    def point(self, z, theta) -> np.ndarray:
        """內裙基準表面上的點，形狀 = broadcast(z, θ) + (3,)"""
        z, th = np.broadcast_arrays(np.asarray(z, float), np.asarray(theta, float))
        r = self.radius(z, th)
        return np.stack([r * np.sin(th), self.center(z) - r * np.cos(th), z], -1)

    def outer_point(self, z, theta) -> np.ndarray:
        """內裙含褶峰外包絡表面上的點，供外紗擺與收腰使用"""
        z, th = np.broadcast_arrays(np.asarray(z, float), np.asarray(theta, float))
        r = self.outer_radius(z, th)
        return np.stack([r * np.sin(th), self.center(z) - r * np.cos(th), z], -1)

    def normal_h(self, z, theta) -> np.ndarray:
        """內裙橫斷面的水平外法線（單位長，z 分量 0）。極座標曲線 r(θ)：n ∝ r·d − r'·d'"""
        z, th = np.broadcast_arrays(np.asarray(z, float), np.asarray(theta, float))
        eps = 2 * math.pi / self.R.shape[1]
        r = self.radius(z, th)
        dr = (self.radius(z, th + eps) - self.radius(z, th - eps)) / (2 * eps)
        s, c = np.sin(th), np.cos(th)
        nx = r * s - dr * c
        ny = -r * c - dr * s
        nrm = np.maximum(np.hypot(nx, ny), 1e-9)
        return np.stack([nx / nrm, ny / nrm, np.zeros_like(nx)], -1)

    def ring(self, z: float, d: float = 0.0, n: int = 96, outer: bool = False) -> np.ndarray:
        """高度 z 的整圈取樣點（可沿法線外擴 d），回傳 (n, 3)"""
        th = np.arange(n) * 2 * math.pi / n
        base = self.outer_point(z, th) if outer else self.point(z, th)
        return base + self.normal_h(z, th) * d

    def smoothed(self, it_theta: int = 6, it_z: int = 6) -> 'SkirtShape':
        """
        更平滑的外層基準曲面（只往外取並保持由上而下單調，不會比內裙更靠內）。
        """
        s = copy.copy(self)
        R = _smooth_up(self.R, it_theta, it_z)
        iz_top = int(np.argmin(np.abs(self.zs - self.z_top)))
        for j in range(R.shape[1]):
            R[:, j] = _monotone_upper_hull(self.zs, R[:, j], iz_top)
        s.R = R
        return s

    def path_len(self, z0: float, z1: float) -> tuple[float, float]:
        """z0 → z1 之間，身體前、後中線輪廓的路徑長（含胸部起伏），供外紗上身紙樣算長度"""
        zg, yf, yb = self.profile['z'], self.profile['yf'], self.profile['yb']
        m = (zg >= z0 - 1e-9) & (zg <= z1 + 1e-9)
        dz = np.diff(zg[m])
        return (float(np.hypot(dz, np.diff(yf[m])).sum()), float(np.hypot(dz, np.diff(yb[m])).sum()))

    # ── 量度 ──
    @classmethod
    def from_body(cls, body: bpy.types.Object) -> 'SkirtShape':
        P = body_verts(body)
        arm_w = group_weight(body, ARM_BONES)
        tree = torso_legs_tree(body, P, arm_w)
        sh = cls()
        sh.tree = tree
        # 軀幹中心 y（粗估，只用來放射線起點）
        sel = (arm_w < 0.5) & (P[:, 2] > 1.0) & (P[:, 2] < 1.3) & (np.abs(P[:, 0]) < 0.1)
        cy0 = float(P[sel, 1].mean())
        # 軀幹輪廓：每 1 cm 量前緣 y、後緣 y、腰側半闊
        zg = np.round(np.arange(0.80, 1.40001, 0.01), 3)
        yf = np.full(len(zg), cy0)
        yb = np.full(len(zg), cy0)
        hw = np.zeros(len(zg))
        for i, z in enumerate(zg):
            h = _hit(tree, (0.0, cy0 - 0.7, float(z)), (0, 1, 0), 1.4)
            if h:
                yf[i] = h[0].y
            h = _hit(tree, (0.0, cy0 + 0.7, float(z)), (0, -1, 0), 1.4)
            if h:
                yb[i] = h[0].y
            xs = []
            for sg in (1.0, -1.0):
                h = _hit(tree, (sg * 0.7, cy0, float(z)), (-sg, 0, 0), 1.4)
                if h:
                    xs.append(abs(h[0].x))
            hw[i] = float(np.mean(xs)) if xs else 0.0
        sh.profile = {'z': zg, 'yf': yf, 'yb': yb, 'hw': hw}
        # 腰 = 0.95–1.20 之間最窄；胸高點 = 腰上 3 cm 到 1.32 之間前凸最多；
        # 胸下 = 腰到胸高點之間，前凸量首次超過「腰 + 30% × (胸 − 腰)」處
        m_w = (zg >= 0.95) & (zg <= 1.20)
        iw = int(np.nonzero(m_w)[0][int(np.argmin(hw[m_w]))])
        prot = cy0 - yf
        m_b = (zg >= zg[iw] + 0.03) & (zg <= 1.32)
        ib = int(np.nonzero(m_b)[0][int(np.argmax(prot[m_b]))])
        thr = prot[iw] + 0.3 * (prot[ib] - prot[iw])
        iu = iw + int(np.argmax(prot[iw:ib + 1] >= thr))
        sh.z_waist, sh.z_bust, sh.z_under = float(zg[iw]), float(zg[ib]), float(zg[iu])
        # 裙頭：腰封（R4b：胸下高腰、闊 9 cm，範圍 [z_under − 0.09, z_under]）正中間，即完全藏在腰封內
        sh.z_top = max(sh.z_under - 0.045, sh.z_waist + 0.01)
        # 量度身體真實肩線高度（供外紗紙樣肩領貼合，不浮起成護肩角）
        sh.shoulder_pts = []
        for xq in (0.068, 0.10, 0.14, 0.18):
            m_sh = (np.abs(np.abs(P[:, 0]) - xq) < 0.015) & (P[:, 2] > 1.25) & (P[:, 2] < 1.45)
            if m_sh.any():
                sh.shoulder_pts.append((xq, float(np.percentile(P[m_sh, 2], 98))))
        # 固定圓心 cy：取腰臀軀幹中心微微偏前 1.5 cm，確保全裙前後平衡且下襬後緣遠超臀部
        # （不再隨 z 漂移 8.6 cm 到腳趾前，徹底避免背面臀部凸出再收縮）
        cy_torso = float(np.interp(sh.z_top, zg, 0.5 * (yf + yb)))
        legs_lo = (P[:, 2] >= 0.10) & (P[:, 2] <= 0.25) & (np.abs(P[:, 0]) < 0.30) & (arm_w < 0.5)
        cy_ankle = 0.5 * float(P[legs_lo, 1].min() + P[legs_lo, 1].max()) if legs_lo.any() else cy_torso
        cy_const = 0.55 * cy_torso + 0.45 * cy_ankle
        sh.cy_hem = cy_const
        sh.dz = 0.01
        sh.zs = np.round(np.arange(0.06, 1.20001, sh.dz), 3)
        sh.cy = np.full(len(sh.zs), cy_const)
        # 身體包絡線：射線求身體外輪廓，再對每一高度截面取 2D 凸包（消除腿間與後背凹槽）
        nth = 96
        sh.th = np.arange(nth) * 2 * math.pi / nth
        env = np.zeros((len(sh.zs), nth))
        for iz, z in enumerate(sh.zs):
            raw = np.zeros(nth)
            for it, t in enumerate(sh.th):
                dx, dy = math.sin(t), -math.cos(t)
                o = (0.9 * dx, float(sh.cy[iz]) + 0.9 * dy, float(z))
                h = _hit(tree, o, (-dx, -dy, 0.0), 1.0)
                raw[it] = 0.9 - h[1] if h else 0.0
            env[iz] = _convex_ring(raw, sh.th)
        # 設定圖橢圓目標（由 z_top 連續平滑展開至下襬，不突然截斷）
        Z, TH = np.meshgrid(sh.zs, sh.th, indexing='ij')
        zc = np.clip(Z, 0.06, 1.12)
        a, b = _A_INTERP(zc), _B_INTERP(zc)
        r_ell = a * b / np.sqrt((b * np.sin(TH)) ** 2 + (a * np.cos(TH)) ** 2)
        R = np.maximum(env + SKIRT_CLEAR, r_ell)
        # 沿高度由裙頭向下做單調上凸包（高腰微 A 字錐形，消除側面臀部凸出再收縮）
        iz_top = int(np.argmin(np.abs(sh.zs - sh.z_top)))
        for j in range(nth):
            R[:, j] = _monotone_upper_hull(sh.zs, R[:, j], iz_top)
        # 沿圓周適度平滑後，再次保證由上而下嚴格單調不減
        R = _smooth_up(R, 3, 0)
        for j in range(nth):
            R[:, j] = _monotone_upper_hull(sh.zs, R[:, j], iz_top)
        sh.R = R
        sh.env = env
        print(f'  內裙量度：腰 z={sh.z_waist:.3f}、胸高點 z={sh.z_bust:.3f}、胸下 z={sh.z_under:.3f}、'
              f'裙頭 z={sh.z_top:.3f}；固定圓心 y={cy_const:+.3f}（軀幹 {cy_torso:+.3f}、踝 {cy_ankle:+.3f}）')
        return sh


# ───────────────────────── 網格工具 ─────────────────────────

def _make_object(name: str, P: np.ndarray, faces: list[list[int]], uv: np.ndarray | None,
                 wrap_u: bool = False) -> bpy.types.Object:
    """每頂點 UV → 每 loop UV；wrap_u 時跨接縫的面把 u 小的頂點 +1，避免整面 UV 被拉過整張圖"""
    me = bpy.data.meshes.new(name)
    me.from_pydata(P.tolist(), [], faces)
    me.update()
    if uv is not None:
        layer = me.uv_layers.new(name='UVMap')
        flat = np.zeros((len(me.loops), 2), np.float32)
        for p in me.polygons:
            u = uv[list(p.vertices)].copy()
            if wrap_u and u[:, 0].max() - u[:, 0].min() > 0.5:
                u[u[:, 0] < 0.5, 0] += 1.0
            for k, li in enumerate(p.loop_indices):
                flat[li] = u[k]
        layer.data.foreach_set('uv', flat.ravel())
    for p in me.polygons:
        p.use_smooth = True
    return kit.link(bpy.data.objects.new(name, me))


def tri_count(obj: bpy.types.Object) -> int:
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


# ───────────────────────── 內裙＋襯裙邊 ─────────────────────────

def build_inner_skirt(body: bpy.types.Object, shape: SkirtShape | None = None) -> bpy.types.Object:
    """
    內層白長裙（橢圓斷面高腰微 A 字、32 道幾何直褶，深度由 3 mm 加深至 8 mm）＋最底露出的淡青襯裙邊。
    - 白裙：z_top（腰封內）→ HEM_Z；半徑 = shape.R + 直褶（只向外凸，確保谷底永不穿腿）；
      褶形微銳脊並帶輕微自然週期變化，光影下直褶立體清晰。
    - 襯裙：獨立一圈，比白裙谷底內縮 4 mm（附帶淺褶），延伸到 PETTI_Z（比白裙下緣低 1.25 cm），material_index = 1。
    回傳單一物件；面 material_index 0 = 白裙、1 = 襯裙邊（預覽與日後遊戲材質分槽用）。
    """
    shape = shape or SkirtShape.from_body(body)
    nth = N_THETA
    th = np.arange(nth) * 2 * math.pi / nth
    z_top = shape.z_top

    def block(rows: np.ndarray, pleat_scale: float, shrink: float) -> tuple[np.ndarray, np.ndarray]:
        Z, TH = np.meshgrid(rows, th, indexing='ij')
        R = shape.radius(Z, TH) - shrink
        if pleat_scale > 0.0:
            depth = shape.pleat_depth(Z) * pleat_scale
            # 32 道直褶：柔和絲綢波浪並帶自然大小錯落，幾何立體但不生硬
            wave = (0.5 + 0.5 * np.cos(PLEATS * TH)) ** 1.12
            vary = 0.88 + 0.12 * np.cos(5.0 * TH + 0.4)
            R = R + depth * wave * vary
        P = np.stack([R * np.sin(TH), shape.center(Z) - R * np.cos(TH), Z], -1).reshape(-1, 3)
        uv = np.stack([TH / (2 * math.pi), (Z - PETTI_Z) / (z_top - PETTI_Z)], -1).reshape(-1, 2)
        return P, uv

    def ring_faces(nr: int, off: int) -> list[list[int]]:
        out = []
        for r in range(nr - 1):
            for c in range(nth):
                c2 = (c + 1) % nth
                a, b = off + r * nth + c, off + r * nth + c2
                # (上左, 下左, 下右, 上右)：法線朝外（下 × 沿 θ 方向）
                out.append([a, a + nth, b + nth, b])
        return out

    P1, uv1 = block(np.linspace(z_top, HEM_Z, N_ROWS), 1.0, 0.0)
    rows_p = np.array([0.140, HEM_Z, PETTI_Z])
    P2, uv2 = block(rows_p, 0.35, PETTI_IN)
    f1 = ring_faces(N_ROWS, 0)
    f2 = ring_faces(len(rows_p), len(P1))
    obj = _make_object('InnerSkirt', np.vstack([P1, P2]), f1 + f2, np.vstack([uv1, uv2]), wrap_u=True)
    for i, p in enumerate(obj.data.polygons):
        p.material_index = 0 if i < len(f1) else 1
    return obj


# ───────────────────────── 貼身殼：中衣、打底褲 ─────────────────────────

def _decimate_to(obj: bpy.types.Object, target_tris: int) -> None:
    """用 Decimate（collapse）減到約 target_tris 個三角形；邊界會自然保留"""
    tris = tri_count(obj)
    if tris <= target_tris:
        return
    md = obj.modifiers.new('dec', 'DECIMATE')
    md.ratio = max(0.05, target_tris / tris)
    kit.apply_modifiers(obj)
    for p in obj.data.polygons:
        p.use_smooth = True


def _body_shell(body: bpy.types.Object, name: str, face_ok, offset, target_tris: int,
                min_gap: float) -> tuple[bpy.types.Object, np.ndarray]:
    """
    取身體的一部分面（face_ok(頂點索引, 頂點座標) 為真者），沿頂點法線外擴 offset（純量或函數 offset(P_used)），
    平滑撐開量後減面到 target_tris，最後保證離身體 ≥ min_gap（減面會讓凸面內縮幾毫米）。
    回傳 (物件, 每個新頂點最接近的身體頂點索引)；索引只作權重轉移的起點，精確權重請用 rigging.transfer。
    """
    from scipy.spatial import cKDTree
    me = body.data
    P = body_verts(body)
    F_all = [list(p.vertices) for p in me.polygons]
    N = attire._vertex_normals(P, F_all)
    faces = [f for f in F_all if face_ok(f, P)]
    used = sorted({v for f in faces for v in f})
    remap = {o: k for k, o in enumerate(used)}
    F = [[remap[v] for v in f] for f in faces]
    raw_off = offset(P[used]) if callable(offset) else np.full(len(used), float(offset))
    off = attire._smooth_field(np.asarray(raw_off, dtype=np.float64)[:, None], F, len(used), 2)[:, 0]
    Q = P[used] + N[used] * off[:, None]
    # UV 沿用身體 UV（布紋貼圖用三平面投影，不依賴它）
    uv_all = np.zeros(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get('uv', uv_all)
    uv_all = uv_all.reshape(-1, 2)
    vuv = np.zeros((len(P), 2))
    for lp in me.loops:
        vuv[lp.vertex_index] = uv_all[lp.index]
    obj = attire._mesh(name, Q, F, vuv[used])
    _decimate_to(obj, target_tris)
    garment.push_out(obj, body, min_gap)
    # 法線朝外：與身體法線多數決（保險；身體法線本身朝外）
    tree = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())
    agree = 0
    for p in list(obj.data.polygons)[::5]:
        _loc, nb, _i, _d = tree.find_nearest(p.center)
        agree += 1 if nb is not None and p.normal.dot(nb) > 0 else -1
    if agree < 0:
        for p in obj.data.polygons:
            p.flip()
        obj.data.update()
    Qn = np.array([v.co for v in obj.data.vertices])
    _d, idx = cKDTree(P).query(Qn)
    return obj, np.asarray(idx)


def _clip_v_neckline(obj: bpy.types.Object, cy_mid: float, apex_x: float, apex_z: float,
                     slope: float, z_lo: float, z_hi_back: float) -> None:
    """
    用 bmesh 平面精準切割中衣的前 V 字交領與上下邊緣，消除直接按面中心刪面留下的樓梯狀鋸齒：
      1. 先沿 x = apex_x 劃分前身左右兩半（不刪面）；
      2. 右半前身沿斜平面 (+slope, 0, 1) 切去領口上方，左半前身沿 (-slope, 0, 1) 切去領口上方；
      3. 上下緣亦以水平面切齊，再三角化 n-gon 並輕度切向平滑邊界。
    """
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    def collect(pred):
        fs = [f for f in bm.faces if pred(f.calc_center_median())]
        es = list({e for f in fs for e in f.edges})
        vs = list({v for f in fs for v in f.verts})
        return vs + es + fs

    # 1. 前身先以中線 x = apex_x 切開，保證左右斜切互不誤傷
    front_geom = collect(lambda c: c.y < cy_mid + 0.015 and c.z > apex_z - 0.04)
    if front_geom:
        bmesh.ops.bisect_plane(bm, geom=front_geom, plane_co=Vector((apex_x, cy_mid, apex_z)),
                               plane_no=Vector((1.0, 0.0, 0.0)), clear_outer=False, clear_inner=False)
    # 2. 右半前身切去交領 V 口內部
    right_geom = collect(lambda c: c.y < cy_mid + 0.01 and c.x <= apex_x + 1e-4 and c.z > apex_z - 0.04)
    if right_geom:
        bmesh.ops.bisect_plane(bm, geom=right_geom, plane_co=Vector((apex_x, cy_mid, apex_z)),
                               plane_no=Vector((slope, 0.0, 1.0)).normalized(), clear_outer=True, clear_inner=False)
    # 3. 左半前身切去交領 V 口內部
    left_geom = collect(lambda c: c.y < cy_mid + 0.01 and c.x >= apex_x - 1e-4 and c.z > apex_z - 0.04)
    if left_geom:
        bmesh.ops.bisect_plane(bm, geom=left_geom, plane_co=Vector((apex_x, cy_mid, apex_z)),
                               plane_no=Vector((-slope, 0.0, 1.0)).normalized(), clear_outer=True, clear_inner=False)
    # 4. 上下緣切平（後領口不留狗牙）
    all_geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    bmesh.ops.bisect_plane(bm, geom=all_geom, plane_co=Vector((0.0, cy_mid, z_lo)),
                           plane_no=Vector((0.0, 0.0, -1.0)), clear_outer=True, clear_inner=False)
    all_geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    bmesh.ops.bisect_plane(bm, geom=all_geom, plane_co=Vector((0.0, cy_mid, z_hi_back)),
                           plane_no=Vector((0.0, 0.0, 1.0)), clear_outer=True, clear_inner=False)
    # 清理孤立頂點並三角化切割產生的多邊形
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    ngons = [f for f in bm.faces if len(f.verts) > 4]
    if ngons:
        bmesh.ops.triangulate(bm, faces=ngons)
    # 輕度沿邊界平滑（3 次），令肩袖邊緣亦滑順（鎖住 V 領底尖點避免拉圓）
    for _ in range(3):
        moves = {}
        for v in bm.verts:
            if not v.is_boundary:
                continue
            if abs(v.co.x - apex_x) < 0.008 and abs(v.co.z - apex_z) < 0.012:
                continue
            nb = [e.other_vert(v).co for e in v.link_edges if e.is_boundary]
            if len(nb) == 2:
                moves[v] = v.co.lerp(0.5 * (nb[0] + nb[1]), 0.35)
        for v, co in moves.items():
            v.co = co
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    for p in obj.data.polygons:
        p.use_smooth = True


def build_under_bodice(body: bpy.types.Object, shape: SkirtShape | None = None,
                       target_tris: int = 1350) -> tuple[bpy.types.Object, np.ndarray]:
    """
    交領下貼身白中衣（殼）：從裙頭下 4.5 cm 起到肩頸，手臂、頭頸不包。
    先取完整軀幹殼並減面，再以平面精準切出平滑無鋸齒的 V 字交領與上下緣，最後推離皮膚防穿模。
    """
    from scipy.spatial import cKDTree
    shape = shape or SkirtShape.from_body(body)
    arm_w = group_weight(body, ARM_BONES)
    head_w = group_weight(body, HEAD_BONES)
    z0 = shape.z_top - 0.045
    z_hi = 1.385
    apex_x, apex_z, slope = -0.012, 1.242, 3.0
    cy_mid = float(shape.center(1.25))

    def ok(f: list[int], P: np.ndarray) -> bool:
        if (arm_w[f] >= 0.42).any() or (head_w[f] >= 0.45).any():
            return False
        c = P[f].mean(0)
        return (z0 - 0.02) <= c[2] <= (z_hi + 0.02)

    obj, _ = _body_shell(body, 'UnderBodice', ok, BODICE_OFFSET, target_tris, BODICE_OFFSET * 0.6)
    _clip_v_neckline(obj, cy_mid, apex_x, apex_z, slope, z0, z_hi)
    garment.push_out(obj, body, BODICE_OFFSET * 0.6)
    P = body_verts(body)
    Qn = np.array([v.co for v in obj.data.vertices])
    _d, idx = cKDTree(P).query(Qn)
    return obj, np.asarray(idx)


def build_undershorts(body: bpy.types.Object, shape: SkirtShape | None = None,
                      target_tris: int = 1400) -> tuple[bpy.types.Object, np.ndarray]:
    """
    白長褲（殼）：由腳眼（z ≈ 0.070，蓋住或接入靴口）到大腿根／臀下（z ≈ 0.86），
    完全被裙與腰封遮蔽的骨盆上方不留多餘面，節省面數同時保證靴與內裙之間露出自然白色褲腳、
    且跑步抬腿時露出白布而非皮膚。
    """
    shape = shape or SkirtShape.from_body(body)
    arm_w = group_weight(body, ARM_BONES)
    head_w = group_weight(body, HEAD_BONES)
    z_hi = min(shape.z_top - 0.18, 0.88)

    def ok(f: list[int], P: np.ndarray) -> bool:
        if (arm_w[f] >= 0.45).any() or (head_w[f] >= 0.5).any():
            return False
        c = P[f].mean(0)
        return 0.070 < c[2] < z_hi and abs(c[0]) < 0.30

    def offset_fn(Q: np.ndarray) -> np.ndarray:
        # 腳眼處褲腳微鬆 3.5 mm（約 8.5 mm 離皮膚），乾淨蓋住靴口不 z-fighting；小腿以上回歸 5 mm
        cuff = kit.smoothstep(0.16, 0.10, Q[:, 2]) * kit.smoothstep(0.068, 0.082, Q[:, 2])
        return SHORTS_OFFSET + 0.0035 * cuff

    return _body_shell(body, 'Undershorts', ok, offset_fn, target_tris, SHORTS_OFFSET * 0.6)
