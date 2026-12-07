"""
程序化卷草紋浮雕（高度圖），純 numpy，不依賴 Blender。

卷草紋的組成（由大到小）：
  主莖  — 沿構件輪廓內側的一條緩彎曲線，粗 → 細
  分枝  — 由主莖兩側交替長出，曲率由 0 漸增，末端捲成渦（回首捲）
  捲葉  — 長在分枝外凸的一側，向相反方向捲，葉面中間一道葉脈，外緣再分出一兩個小裂片
  補白  — 以上放完後，最大的空白處放小渦或小葉，直到空白半徑小於門檻

每放一個元素前，沿它的路徑檢查與已佔用區域的間隙（距離場），不夠就縮短長度重試，仍不行就放棄，
所以元素之間保持均勻的「地」，不會互相壓住。
高度：1 = 原木面（與低模齊平），0 = 刻地。
"""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def curl_path(p0, heading: float, length: float, k0: float, k1: float, n: int = 60, power: float = 2.0) -> np.ndarray:
    """
    由 p0 沿方向 heading 出發、總長 length，曲率由 k0 漸變到 k1（k(s) = k0 + (k1−k0)(s/L)^power）。
    k > 0 向左彎（逆時針）。曲率漸增即形成回首捲的渦。
    """
    pts = [np.asarray(p0, dtype=float)]
    ds = length / n
    a = heading
    for i in range(n):
        s = (i + 0.5) / n
        a += (k0 + (k1 - k0) * s ** power) * ds
        pts.append(pts[-1] + ds * np.array([math.cos(a), math.sin(a)]))
    return np.array(pts)


def bezier3(p0, p1, p2, p3, n: int) -> np.ndarray:
    t = np.linspace(0, 1, n)[:, None]
    return (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3


def spiral_pts(c, r0: float, r1: float, a0: float, turns: float, direction: int, n: int) -> np.ndarray:
    """由外圈 r0 捲到 r1 的螺線（半徑按幾何級數收，捲得較自然）"""
    t = np.linspace(0, 1, n)
    ang = a0 + direction * t * turns * 2 * math.pi
    r = r0 * (r1 / r0) ** t
    return np.stack([c[0] + np.cos(ang) * r, c[1] + np.sin(ang) * r], 1)


def tangent_at(pts: np.ndarray, t: float) -> tuple[np.ndarray, np.ndarray, int]:
    i = min(len(pts) - 2, max(0, int(t * (len(pts) - 1))))
    d = pts[i + 1] - pts[i]
    f = t * (len(pts) - 1) - i
    return pts[i] + d * f, d / (np.linalg.norm(d) + 1e-12), i


class Carving:
    """
    區域 (x0, z0, w, h) 公尺 → 像素畫布；field：可雕刻範圍（邊框內）。
    """

    def __init__(self, x0: float, z0: float, w: float, h: float, ppm: float, field: np.ndarray, seed: int):
        self.x0, self.z0, self.w, self.h, self.ppm = x0, z0, w, h, ppm
        self.H, self.W = field.shape
        xs = x0 + (np.arange(self.W) + 0.5) / ppm
        zs = z0 + h - (np.arange(self.H) + 0.5) / ppm
        self.X, self.Z = np.meshgrid(xs, zs)
        self.field = field
        self.height = np.zeros(field.shape, dtype=np.float32)
        self.occ = np.zeros(field.shape, dtype=bool)
        self.rng = np.random.default_rng(seed)
        # 已放元素：(視窗 r0, r1, c0, c1, 視窗內遮罩)
        self.elements: list[tuple[int, int, int, int, np.ndarray]] = []
        # 每個像素屬於哪個元素（補白時由最近的元素長出卷鬚）
        self.owner = np.full(field.shape, -1, dtype=np.int32)
        self._clear: dict[int, np.ndarray] = {}

    # ── 佔用與間隙 ──
    def clearance(self, exclude: int = -1) -> np.ndarray:
        """
        每個像素到最近佔用處或場地邊界的距離（公尺）。exclude：不算這個元素（子元素接在母元素上，
        起點本來就與母元素重疊）。
        """
        if exclude not in self._clear:
            occ = self.occ
            if exclude >= 0:
                r0, r1, c0, c1, m = self.elements[exclude]
                occ = occ.copy()
                # 只移除母元素「獨佔」的像素：與其他元素重疊處仍算佔用
                others = np.zeros(m.shape, dtype=bool)
                for j, (a0, a1, b0, b1, mm) in enumerate(self.elements):
                    if j == exclude:
                        continue
                    i0, i1, j0, j1 = max(r0, a0), min(r1, a1), max(c0, b0), min(c1, b1)
                    if i0 < i1 and j0 < j1:
                        others[i0 - r0:i1 - r0, j0 - c0:j1 - c0] |= mm[i0 - a0:i1 - a0, j0 - b0:j1 - b0]
                occ[r0:r1, c0:c1] &= ~(m & ~others)
            free = self.field & ~occ
            self._clear[exclude] = ndimage.distance_transform_edt(free) / self.ppm
        return self._clear[exclude]

    def sample(self, img: np.ndarray, pts: np.ndarray) -> np.ndarray:
        c = (pts[:, 0] - self.x0) * self.ppm - 0.5
        r = (self.z0 + self.h - pts[:, 1]) * self.ppm - 0.5
        return ndimage.map_coordinates(img, [r, c], order=1, mode='constant', cval=0.0)

    def fits(self, pts: np.ndarray, widths: np.ndarray, gap: float, skip: int = 0, parent: int = -1) -> bool:
        """路徑每點的間隙 ≥ 半寬 + gap（skip：起點幾個點略過；parent：母元素不算障礙）"""
        cl = self.sample(self.clearance(parent), pts[skip:])
        return bool(np.all(cl >= widths[skip:] + gap))

    # ── 繪製 ──
    def _window(self, pts: np.ndarray, pad: float):
        c0 = max(0, int((pts[:, 0].min() - pad - self.x0) * self.ppm) - 1)
        c1 = min(self.W, int((pts[:, 0].max() + pad - self.x0) * self.ppm) + 2)
        r0 = max(0, int((self.z0 + self.h - pts[:, 1].max() - pad) * self.ppm) - 1)
        r1 = min(self.H, int((self.z0 + self.h - pts[:, 1].min() + pad) * self.ppm) + 2)
        return r0, r1, c0, c1

    def blade(self, pts: np.ndarray, widths: np.ndarray, top: float, vein: float = 0.0, mark: bool = True) -> int:
        """
        沿路徑的錐形條帶（莖、葉、渦）：半寬逐點給定。剖面為平頂圓肩（刀刻的葉面較平、邊緣圓），
        vein > 0 時中線刻一道葉脈。
        """
        r0, r1, c0, c1 = self._window(pts, float(widths.max()) + 0.002)
        if r0 >= r1 or c0 >= c1:
            return -1
        X = self.X[r0:r1, c0:c1]
        Z = self.Z[r0:r1, c0:c1]
        best = np.full(X.shape, np.inf, dtype=np.float32)
        bw = np.zeros(X.shape, dtype=np.float32)
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            d = b - a
            L2 = float(d @ d) or 1e-12
            t = np.clip(((X - a[0]) * d[0] + (Z - a[1]) * d[1]) / L2, 0, 1)
            dist = np.hypot(X - a[0] - d[0] * t, Z - a[1] - d[1] * t)
            w = widths[i] + (widths[i + 1] - widths[i]) * t
            # 以「相對半寬的距離」比較，粗細不一時取最內側的那段
            rel = dist / np.maximum(w, 1e-5)
            closer = rel < best
            best = np.where(closer, rel, best)
            bw = np.where(closer, w, bw)
        u = best
        prof = np.where(u < 1, (1 - np.clip(u, 0, 1) ** 3.0) ** 0.5, 0.0) * top
        if vein > 0:
            prof -= np.exp(-(u / 0.16) ** 2) * vein * top * smoothstep(0.003, 0.006, bw) * (u < 1)
        cur = self.height[r0:r1, c0:c1]
        self.height[r0:r1, c0:c1] = np.maximum(cur, prof)
        if not mark:
            return -1
        m = u < 1.0
        self.occ[r0:r1, c0:c1] |= m
        self.owner[r0:r1, c0:c1][m] = len(self.elements)
        self.elements.append((r0, r1, c0, c1, m))
        self._clear = {}
        return len(self.elements) - 1

    # ── 卷草元素 ──
    def scroll(self, p0, heading: float, length: float, turn: int, w0: float, w1: float, top: float,
               gap: float, skip: int = 3, tries: int = 4, parent: int = -1) -> tuple[np.ndarray, int] | None:
        """
        回首捲（分枝或補白小渦）：曲率由 0 漸增到末端約 1/(4·w0)，捲約 1–1.4 圈。turn = ±1。
        放不下就縮短重試。回傳路徑或 None。
        """
        for k in range(tries):
            L = length * (1 - 0.18 * k)
            kend = turn * (3.2 + self.rng.uniform(0, 1.2)) / max(L * 0.32, 0.01)
            pts = curl_path(p0, heading, L, turn * 1.2 / L, kend, 70, 2.2)
            widths = np.linspace(w0, w1, len(pts)) * np.concatenate([np.ones(len(pts) - 6), np.linspace(1, 0.7, 6)])
            if self.fits(pts, widths, gap, skip, parent):
                return pts, self.blade(pts, widths, top)
        return None

    def leaf(self, p0, heading: float, length: float, turn: int, w: float, top: float, gap: float, skip: int = 3,
             parent: int = -1) -> tuple[np.ndarray, int] | None:
        """
        捲葉：葉身由窄而寬再收尖，前段反捲；中間葉脈；外緣（凸側）在 45% 處分出一個小裂片。
        """
        for k in range(4):
            L = length * (1 - 0.2 * k)
            pts = curl_path(p0, heading, L, -turn * 0.6 / L, turn * 5.5 / L, 40, 1.6)
            s = np.linspace(0, 1, len(pts))
            widths = w * (np.sin(np.clip(s, 0, 1) * math.pi) ** 0.7 * (1 - 0.45 * s) + 0.12) * (1 - 0.1 * k)
            if not self.fits(pts, widths, gap, skip, parent):
                continue
            idx = self.blade(pts, widths, top, vein=0.22)
            # 小裂片：由葉身外緣伸出，捲向同側
            pm, tm, i = tangent_at(pts, 0.42)
            side = -turn
            nrm = np.array([-tm[1], tm[0]]) * side
            q0 = pm + nrm * widths[i] * 0.6
            h = math.atan2(tm[1], tm[0]) + side * 0.75
            lob = curl_path(q0, h, L * 0.38, 0, -side * 6.5 / (L * 0.38), 20, 1.5)
            lw = w * 0.45 * (np.sin(np.linspace(0.15, 1, len(lob)) * math.pi) ** 0.6 + 0.1)
            if self.fits(lob, lw, gap * 0.7, 4, idx):
                self.blade(lob, lw, top * 0.96)
            return pts, idx
        return None

    def tendril(self, p0, d0, centre, r_out: float, turns: float, w0: float, w1: float, top: float, gap: float,
                parent: int = -1, direction: int = 0) -> tuple[np.ndarray, int] | None:
        """
        卷鬚：由 p0（接在母元素上，起始方向 d0）以三次曲線順滑地接到渦卷外圈，再向內捲 turns 圈。
        direction = 0 時兩個捲向都試，取放得下的；外圈半徑放不下就逐步縮小。
        """
        p0 = np.asarray(p0, dtype=float)
        d0 = np.asarray(d0, dtype=float) / (np.linalg.norm(d0) + 1e-12)
        centre = np.asarray(centre, dtype=float)
        a_in = math.atan2(p0[1] - centre[1], p0[0] - centre[0])
        dirs = [direction] if direction else ([1, -1] if self.rng.random() < 0.5 else [-1, 1])
        for k in range(5):
            r = r_out * (1 - 0.14 * k)
            if r < 0.008:
                break
            for d in dirs:
                # 外圈入口：在圓上、沿捲向領先 70°，入口切線即渦卷切線
                a_s = a_in + d * 1.2
                S = centre + r * np.array([math.cos(a_s), math.sin(a_s)])
                tS = d * np.array([-math.sin(a_s), math.cos(a_s)])
                L = np.linalg.norm(S - p0)
                lead = bezier3(p0, p0 + d0 * L * 0.45, S - tS * L * 0.45, S, 24)
                sp = spiral_pts(centre, r, max(0.25 * r, w1 * 1.6), a_s, turns, d, int(50 * turns) + 10)
                pts = np.concatenate([lead[:-1], sp])
                widths = np.concatenate([np.full(len(lead) - 1, w0), np.linspace(w0, w1, len(sp))])
                if self.fits(pts, widths, gap, 4, parent):
                    return pts, self.blade(pts, widths, top)
        return None

    def fill_gaps(self, min_r: float, gap: float, w: float, top: float = 0.94, limit: int = 40) -> None:
        """
        補白：找最大的空白圓，由離它最近的現有元素長出卷鬚捲進去（全部元素連成一株，不留浮在地上的孤立紋樣）。
        """
        for _ in range(limit):
            cl = self.clearance()
            idx = int(np.argmax(cl))
            rad = float(cl.flat[idx])
            if rad < min_r:
                break
            rr, cc = divmod(idx, self.W)
            centre = np.array([self.X[rr, cc], self.Z[rr, cc]])
            # 最近的已佔用像素
            _, ind = ndimage.distance_transform_edt(~self.occ, return_indices=True)
            nr, nc = ind[0][rr, cc], ind[1][rr, cc]
            parent = int(self.owner[nr, nc])
            p0 = np.array([self.X[nr, nc], self.Z[nr, nc]])
            d0 = centre - p0
            ww = min(w, rad * 0.16)
            res = None
            if parent >= 0:
                res = self.tendril(p0, d0, centre, rad - ww - gap, 1.15, ww, ww * 0.45, top, gap, parent)
            if res is None:
                # 放不下：記成已佔用一小塊，避免重複嘗試同一點
                self.occ[max(0, rr - 4):rr + 5, max(0, cc - 4):cc + 5] = True
                self._clear = {}

    # ── 收尾 ──
    def ground_texture(self, amount: float = 0.035) -> None:
        """刻地鑿痕：短而方向一致的鏟刀痕（各向異性雜訊），只在地上"""
        rng = self.rng
        n = rng.standard_normal(self.height.shape)
        n = ndimage.gaussian_filter(n, (1.2, 5.0))
        n2 = ndimage.gaussian_filter(rng.standard_normal(self.height.shape), 18)
        n /= np.abs(n).max()
        n2 /= np.abs(n2).max()
        g = 1 - smoothstep(0.0, 0.25, self.height)
        self.height += g * (amount * n + amount * 0.8 * n2 + amount)


def rasterize(poly_xy: np.ndarray, x0: float, z0: float, h: float, ppm: float, W: int, H: int) -> np.ndarray:
    img = Image.new('L', (W, H), 0)
    pix = [((x - x0) * ppm, (z0 + h - z) * ppm) for x, z in poly_xy]
    ImageDraw.Draw(img).polygon(pix, fill=255)
    return np.asarray(img) > 127
