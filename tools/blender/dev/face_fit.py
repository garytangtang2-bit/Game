"""
臉部比例擬合（純 numpy，唔使開 Blender 場景）：python face_fit.py [--opt]
- 用同 hero.build_body 一樣嘅流程（宏參數 + FACE + 身高二分法 + 合嘴／放大眼／柔化鼻尖）砌出身體頂點
- 量度：頭頂、眼中心高度、瞳距、眼長（睫毛輔助幾何闊度）、鼻尖、唇縫、下巴、幾個高度嘅臉闊、頸闊
- 同設定圖（turnaround 正面，1 px ≈ 1.65 mm）實測數字比較；--opt 用 Nelder–Mead 搵頭部縮放／頸長／眼距權重
設定圖目標數字嚟源：tools/blender/dev/face_landmarks.py 同 assets-src/dev/shots/face_concept_grid.png 人手逐行量
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import numpy as np  # noqa: E402

import hero  # noqa: E402
import mhdata  # noqa: E402

# 設定圖正面實測（公尺）。臉闊 s1513 等係「耳朵前面嘅臉輪廓」喺固定高度嘅剪影闊（膚色邊界，face_concept_grid.png 逐行量）
CONCEPT = {
    'eye_z': 1.539, 'ipd': 0.0536, 'eye_len': 0.022, 'nose_z': 1.513, 'lip_z': 1.490, 'chin_z': 1.459,
    's1513': 0.0996, 's1497': 0.093, 's1480': 0.086, 's1466': 0.066, 'ear_span': 0.114, 'neck_w': 0.064,
}
# 各項誤差權重（每 mm）：五官高度同下巴最重要；臉輪廓闊次之；耳闊、頸闊有頭髮遮，權重低
WEIGHT = {
    'eye_z': 1.0, 'ipd': 0.8, 'eye_len': 0.0, 'nose_z': 0.8, 'lip_z': 1.0, 'chin_z': 1.2,
    's1513': 0.5, 's1497': 0.5, 's1480': 0.5, 's1466': 0.3, 'ear_span': 0.3, 'neck_w': 0.2,
}

BASE = mhdata.load_base()
BODY_V = BASE.group_verts('body')


def _lip_mask() -> np.ndarray:
    """MakeHuman CC0 唇 UV 遮罩 → 每個 body 頂點係咪唇"""
    from PIL import Image
    vuv = np.zeros((len(BASE.verts), 2), dtype=np.float64)
    for fi in BASE.group_faces('body'):
        for vi, ti in zip(BASE.faces[fi], BASE.face_uvs[fi]):
            if ti >= 0:
                vuv[vi] = BASE.uvs[ti]
    im = np.asarray(Image.open(mhdata.MH / 'textures' / 'mpfb_lips.jpg').convert('L'), np.float64) / 255.0
    h, w = im.shape
    u = np.clip((vuv[BODY_V, 0] * w).astype(int), 0, w - 1)
    v = np.clip(((1.0 - vuv[BODY_V, 1]) * h).astype(int), 0, h - 1)
    return im[v, u] > 0.45


LIPS = _lip_mask()


def _ear_mask() -> np.ndarray:
    """耳朵頂點：耳朵整體後移目標（剛體移動成隻耳）位移 > 最大值 30% 嘅頂點"""
    m = np.zeros(len(BASE.verts), dtype=bool)
    for s in ('l', 'r'):
        idx, off = mhdata.load_target(f'ears/{s}-ear-trans-backward')
        d = np.linalg.norm(off, axis=1)
        m[idx[d > 0.3 * d.max()]] = True
    return m[BODY_V]


EAR = _ear_mask()
EAR_ALL = np.zeros(len(BASE.verts), dtype=bool)
EAR_ALL[BODY_V[EAR]] = True
# body 群組三角形（四邊形拆兩個），用嚟做橫切面
TRIS = np.array([t for f in BASE.group_faces('body') for t in
                 ([BASE.faces[f][0], BASE.faces[f][1], BASE.faces[f][2]],
                  [BASE.faces[f][0], BASE.faces[f][2], BASE.faces[f][3]])[:len(BASE.faces[f]) - 2]], dtype=np.int64)
EDGES = np.unique(np.sort(np.concatenate([TRIS[:, [0, 1]], TRIS[:, [1, 2]], TRIS[:, [2, 0]]]), axis=1), axis=0)


def eye_opening(vb: np.ndarray, step: float = 0.0002) -> dict[str, float]:
    """
    眼瞼開口（左眼，正面正交投影）：喺眼球中心 ±2 cm 方格，眼球前表面 y 細過皮膚前表面 y 嘅位置 = 睇到眼球。
    皮膚前表面由眼附近 body 三角形光柵化（每格取最前 y）。回傳開口闊、高、開口中心相對眼球中心高度、可見面積。
    """
    E = vb[BASE.group_verts('helper-l-eye')]
    c = E.mean(0)
    r = float(np.linalg.norm(E - c, axis=1).max())
    xs = np.arange(c[0] - 0.02, c[0] + 0.02, step)
    zs = np.arange(c[2] - 0.02, c[2] + 0.02, step)
    X, Z = np.meshgrid(xs, zs)
    d2 = (X - c[0]) ** 2 + (Z - c[2]) ** 2
    eye_y = np.where(d2 < r * r, c[1] - np.sqrt(np.clip(r * r - d2, 0, None)), np.inf)
    skin_y = np.full(X.shape, np.inf)
    T = vb[TRIS]
    near = np.linalg.norm(T.mean(1) - c, axis=1) < 0.035
    for tri in T[near]:
        x0, z0 = tri[:, 0].min(), tri[:, 2].min()
        x1, z1 = tri[:, 0].max(), tri[:, 2].max()
        i0, i1 = np.searchsorted(xs, x0), np.searchsorted(xs, x1)
        j0, j1 = np.searchsorted(zs, z0), np.searchsorted(zs, z1)
        if i1 <= i0 or j1 <= j0:
            continue
        px, pz = X[j0:j1, i0:i1], Z[j0:j1, i0:i1]
        (ax, ay, az), (bx, by, bz), (cx, cy, cz) = tri
        den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
        if abs(den) < 1e-12:
            continue
        w1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den
        w2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den
        w3 = 1 - w1 - w2
        ins = (w1 >= 0) & (w2 >= 0) & (w3 >= 0)
        y = w1 * ay + w2 * by + w3 * cy
        sub = skin_y[j0:j1, i0:i1]
        upd = ins & (y < sub)
        sub[upd] = y[upd]
    vis = eye_y < skin_y
    if not vis.any():
        return {'eye_open_w': 0.0, 'eye_open_h': 0.0, 'eye_open_zc': 0.0, 'eye_open_area': 0.0}
    vx, vz = X[vis], Z[vis]
    return {'eye_open_w': float(np.ptp(vx)), 'eye_open_h': float(np.ptp(vz)),
            'eye_open_zc': float((vz.max() + vz.min()) / 2 - c[2]), 'eye_open_area': float(vis.sum() * step * step),
            'eye_r': r}


def slice_pts(vb: np.ndarray, z: float, skip: np.ndarray | None = None) -> np.ndarray:
    """網格喺高度 z 嘅橫切面交點（沿邊線性內插）；skip：唔要嘅頂點（任一端係就唔要）"""
    a, b = vb[EDGES[:, 0]], vb[EDGES[:, 1]]
    m = (a[:, 2] - z) * (b[:, 2] - z) < 0
    if skip is not None:
        m &= ~skip[EDGES[:, 0]] & ~skip[EDGES[:, 1]]
    a, b = a[m], b[m]
    t = (z - a[:, 2]) / (b[:, 2] - a[:, 2])
    return a + (b - a) * t[:, None]


def build(face: list[tuple[str, float]], eye_shape: list[tuple[str, float]] | None = None,
          eye_kw: dict | None = None, steps: int = 16, jaw_kw: dict | None = None) -> np.ndarray:
    """同 hero.build_body 一樣嘅變形流程，回傳 Blender 座標頂點（全部，含輔助幾何）"""
    eye_shape = hero.EYE_SHAPE if eye_shape is None else eye_shape
    ft: list[tuple[str, float]] = []
    for path, w in face + eye_shape:
        if '{s}' in path:
            ft += [(path.format(s='l'), w), (path.format(s='r'), w)]
        else:
            ft.append((path, w))

    def shape(hh: float) -> np.ndarray:
        t = mhdata.macro_weights({**hero.BODY, 'height': hh}) + ft
        return mhdata.to_blender(mhdata.apply_targets(BASE.verts, t))

    lo, hi = 0.0, 1.0
    for _ in range(steps):
        mid = (lo + hi) / 2
        if np.ptp(shape(mid)[BODY_V, 2]) < hero.STATURE:
            lo = mid
        else:
            hi = mid
    vb = shape((lo + hi) / 2)
    vb[:, 2] -= vb[BODY_V, 2].min()
    hero.close_lips(BASE, vb, BODY_V)
    hero.enlarge_eyes(BASE, vb, BODY_V, **(eye_kw or {}))
    ec = np.mean([vb[BASE.group_verts(f'helper-{s}-eye')].mean(0) for s in ('l', 'r')], axis=0)
    hero.soften_nose_tip(vb, BODY_V, float(ec[2]))
    hero.round_jaw(vb, BODY_V, float(ec[2]), float(ec[1]), **(jaw_kw or {}))
    return vb


def measure(vb: np.ndarray) -> dict[str, float]:
    P = vb[BODY_V]
    ec = {s: vb[BASE.group_verts(f'helper-{s}-eye')].mean(0) for s in ('l', 'r')}
    eye_z = float((ec['l'][2] + ec['r'][2]) / 2)
    eye_y = float((ec['l'][1] + ec['r'][1]) / 2)
    lash = vb[BASE.group_verts('helper-l-eyelashes-1')]
    mid = np.abs(P[:, 0]) < 0.004
    F = P[mid & (P[:, 2] > eye_z - 0.13) & (P[:, 2] < eye_z + 0.02)]
    nose = F[(F[:, 2] < eye_z - 0.005) & (F[:, 2] > eye_z - 0.065)]
    tip = nose[np.argmin(nose[:, 1])]
    # 唇縫：唇遮罩中線，排除上下 25%/20%，取最凹入（y 最大）嘅高度
    L = P[LIPS & (np.abs(P[:, 0]) < 0.006) & (P[:, 2] > eye_z - 0.12)]
    zl, zh = float(L[:, 2].min()), float(L[:, 2].max())
    band = L[(L[:, 2] > zl + 0.25 * (zh - zl)) & (L[:, 2] < zh - 0.20 * (zh - zl))]
    lip_z = float(band[band[:, 1] >= np.percentile(band[:, 1], 70)][:, 2].mean()) if len(band) else (zl + zh) / 2
    # 下巴：中線剖面喺唇下，仲喺頸前面（y 細過頸前 1.2 cm）嘅最低點
    neck_y = float(P[mid & (np.abs(P[:, 2] - (eye_z - 0.17)) < 0.006)][:, 1].min())
    prof = F[(F[:, 2] < lip_z) & (F[:, 1] < neck_y - 0.012)]
    chin = prof[np.argmin(prof[:, 2])]

    def width(z: float, front: float = 0.035) -> float:
        b = P[(np.abs(P[:, 2] - z) < 0.0018) & (P[:, 1] < eye_y + front)]
        return float(2 * np.abs(b[:, 0]).max()) if len(b) else float('nan')

    ear_mid = float(P[EAR][:, 1].mean())

    def sil(z: float) -> float:
        """正面剪影闊：耳朵以外、耳朵中線以前（前半個頭）嘅頂點：包括下顎角，唔包後腦（設定圖後腦有頭髮遮）"""
        c = slice_pts(vb, z, EAR_ALL)
        b = c[c[:, 1] < ear_mid]
        return float(2 * np.abs(b[:, 0]).max()) if len(b) else float('nan')

    neck = P[(np.abs(P[:, 2] - (chin[2] - 0.014)) < 0.002) & (P[:, 1] > chin[1] + 0.02)]
    return {
        **eye_opening(vb),
        'top_z': float(P[:, 2].max()), 'eye_z': eye_z, 'ipd': float(abs(ec['l'][0] - ec['r'][0])),
        'eye_len': float(np.ptp(lash[:, 0])), 'nose_z': float(tip[2]), 'lip_z': lip_z, 'chin_z': float(chin[2]),
        'w_eye': width(eye_z, 0.01), 'w_nose': width(float(tip[2])), 'w_lip': width(lip_z),
        'w_jaw': width(lip_z - 0.015, 0.03),
        's1513': sil(1.513), 's1497': sil(1.497), 's1480': sil(1.480), 's1466': sil(1.466),
        'ear_span': float(2 * np.abs(P[EAR][:, 0]).max()), 'neck_w': float(2 * np.abs(neck[:, 0]).max()) if len(neck) else float('nan'),
    }


def score(m: dict[str, float]) -> float:
    return float(sum(WEIGHT[k] * ((m[k] - CONCEPT[k]) * 1000) ** 2 for k in WEIGHT))


def table(m: dict[str, float], title: str) -> None:
    print(f'── {title}（score {score(m):.0f}）')
    for k, v in m.items():
        c = CONCEPT.get(k)
        tail = f'  設定 {c * 1000:7.1f}  差 {(v - c) * 1000:+6.1f} mm' if c is not None else ''
        print(f'   {k:8s} {v * 1000:7.1f}{tail}')


# 要擬合嘅變數：(目標路徑, 下限, 上限)；其餘 FACE 保持
VARS = [
    ('head/head-scale-vert-decr', 0.0, 1.6),
    ('head/head-scale-horiz-decr', 0.0, 2.2),
    ('head/head-scale-depth-decr', 0.0, 1.6),
    ('neck/measure-neck-height-incr', 0.0, 1.0),
    ('eyes/{s}-eye-trans-out', 0.0, 1.0),
    ('chin/chin-height-decr', 0.0, 1.0),
    ('chin/chin-width-decr', 0.0, 1.0),
    ('head/head-invertedtriangular', 0.0, 1.0),
    ('chin/chin-bones-decr', 0.0, 1.0),
    ('cheek/{s}-cheek-bones-decr', 0.0, 1.0),
    ('head/head-round', 0.0, 1.0),
    ('neck/neck-scale-horiz-decr', 0.0, 1.0),
    ('chin/chin-bones-incr', 0.0, 1.0),
    ('cheek/{s}-cheek-volume-incr', 0.0, 1.0),
    ('cheek/{s}-cheek-inner-incr', 0.0, 1.0),
    ('chin/chin-triangle', 0.0, 1.0),
    ('ears/{s}-ear-wing-decr', 0.0, 1.0),
    ('ears/{s}-ear-scale-decr', 0.0, 1.0),
]


def face_with(x: np.ndarray) -> list[tuple[str, float]]:
    names = {n for n, _, _ in VARS}
    face = [(p, w) for p, w in hero.FACE if p not in names]
    return face + [(n, float(np.clip(v, lo, hi))) for (n, lo, hi), v in zip(VARS, x)]


def eye_kw_for(x: np.ndarray) -> dict:
    """放大眼嘅半徑按頭部橫向縮放比例收細（head-scale-horiz-decr 權重 1 ≈ 0.816 倍）"""
    s = 1.0 - 0.184 * float(np.clip(x[1], 0, 2.2))
    return {'r_core': 0.0165 * s, 'r_outer': 0.036 * s}


def evaluate(x: np.ndarray) -> tuple[float, dict[str, float]]:
    m = measure(build(face_with(x), eye_kw=eye_kw_for(x), steps=14))
    return score(m), m


if __name__ == '__main__':
    cur = dict(hero.FACE)
    x0 = np.array([cur.get(n, 0.0) for n, _, _ in VARS])
    s0, m0 = evaluate(x0)
    table(m0, '而家 FACE')
    if '--opt' in sys.argv:
        from scipy.optimize import minimize
        best = {'s': s0, 'x': x0}

        def f(x: np.ndarray) -> float:
            # 超出界限加罰分（Nelder–Mead 本身唔支援界限）
            pen = sum(max(0.0, lo - v) + max(0.0, v - hi) for (_, lo, hi), v in zip(VARS, x)) * 1e4
            s, _m = evaluate(x)
            if s + pen < best['s']:
                best.update(s=s + pen, x=x.copy())
                print(f'   新最佳 {s:.0f}：' + ', '.join(f'{n.split("/")[-1]}={v:.3f}' for (n, _, _), v in zip(VARS, x)), flush=True)
            return s + pen

        cur = dict(hero.FACE)
        x_start = np.array([cur.get(n, 0.0) for n, _, _ in VARS])
        x_start[1] = 1.25
        x_start[-2:] = 0.5
        k = sys.argv.index('--opt') + 1
        maxfev = int(sys.argv[k]) if len(sys.argv) > k else 200
        minimize(f, x_start, method='Nelder-Mead', options={'maxfev': maxfev, 'xatol': 0.01, 'fatol': 1.0})
        s1, m1 = evaluate(best['x'])
        table(m1, '擬合後')
        print('VARS =', [(n, round(float(np.clip(v, lo, hi)), 3)) for (n, lo, hi), v in zip(VARS, best['x'])])
        print('eye_kw =', eye_kw_for(best['x']))
    else:
        for xv in ([1.03, 0.98, 1.0, 0.6, 0.27, 0.25, 0.1, 0.0, 0.2, 0.4, 0.3, 0.4],):
            s, m = evaluate(np.array(xv))
            table(m, f'試 {xv}')
