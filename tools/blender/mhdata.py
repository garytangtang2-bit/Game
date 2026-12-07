"""
讀取 MakeHuman 的 CC0 資料檔（基礎網格、變形目標、骨架與權重），純 numpy，不依賴 Blender。

資料來源：github.com/makehumancommunity/mpfb2 的 src/mpfb/data（LICENSE.ASSETS.md：CC0 1.0）。
注意：mpfb2 的「程式碼」是 GPLv3，本專案不 import、不複製其程式；這裡是自己寫的讀檔器，只讀資料檔。

座標：
  OBJ 與 .target 為 MakeHuman 原生座標：單位分米、y 向上、臉朝 +z。
  輸出統一轉為 Blender 座標：單位公尺、z 向上、臉朝 −y：(x, y, z)_bl = (x, −z, y)_mh × 0.1
  rig.*.json 的 default_position 已是 Blender 座標（只作缺資料時的後備）。
"""
from __future__ import annotations

import gzip
import json
import os
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

MH = Path(os.environ.get('MPFB_DATA', '/home/user/makehumancommunity/mpfb2/src/mpfb/data'))


def to_blender(v: np.ndarray) -> np.ndarray:
    """MakeHuman 原生座標 → Blender 座標"""
    return np.stack([v[..., 0], -v[..., 2], v[..., 1]], -1) * 0.1


@dataclass
class BaseMesh:
    """基礎網格：頂點（原生座標）、UV、面（頂點索引、UV 索引）、每面所屬群組"""
    verts: np.ndarray
    uvs: np.ndarray
    faces: list[list[int]] = field(default_factory=list)
    face_uvs: list[list[int]] = field(default_factory=list)
    face_group: list[str] = field(default_factory=list)

    def group_faces(self, name: str) -> list[int]:
        return [i for i, g in enumerate(self.face_group) if g == name]

    def group_verts(self, name: str) -> np.ndarray:
        s: set[int] = set()
        for i in self.group_faces(name):
            s.update(self.faces[i])
        return np.array(sorted(s), dtype=np.int64)

    def groups(self) -> list[str]:
        return sorted(set(self.face_group))


def load_base() -> BaseMesh:
    verts, uvs, faces, fuvs, fgroup = [], [], [], [], []
    group = ''
    with open(MH / '3dobjs' / 'base.obj', encoding='utf-8') as f:
        for line in f:
            if line.startswith('v '):
                verts.append([float(x) for x in line.split()[1:4]])
            elif line.startswith('vt '):
                uvs.append([float(x) for x in line.split()[1:3]])
            elif line.startswith('g '):
                group = line.split(None, 1)[1].strip()
            elif line.startswith('f '):
                vi, ti = [], []
                for tok in line.split()[1:]:
                    parts = tok.split('/')
                    vi.append(int(parts[0]) - 1)
                    ti.append(int(parts[1]) - 1 if len(parts) > 1 and parts[1] else -1)
                faces.append(vi)
                fuvs.append(ti)
                fgroup.append(group)
    return BaseMesh(np.array(verts, dtype=np.float64), np.array(uvs, dtype=np.float64), faces, fuvs, fgroup)


_target_cache: dict[str, tuple[np.ndarray, np.ndarray]] = {}


def load_target(rel: str) -> tuple[np.ndarray, np.ndarray]:
    """rel：相對 targets/ 的路徑，不含副檔名，例如 'eyes/l-eye-scale-incr'。回傳 (頂點索引, 位移)"""
    if rel in _target_cache:
        return _target_cache[rel]
    p = MH / 'targets' / f'{rel}.target.gz'
    idx, off = [], []
    with gzip.open(p, 'rt', encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            a = line.split()
            idx.append(int(a[0]))
            off.append([float(a[1]), float(a[2]), float(a[3])])
    r = (np.array(idx, dtype=np.int64), np.array(off, dtype=np.float64).reshape(-1, 3))
    _target_cache[rel] = r
    return r


# ───────────────────────── 宏參數（性別、年齡、體型…） ─────────────────────────

def _lerp_weights(v: float, edges: list[tuple[float, float, str, str]]) -> dict[str, float]:
    """依 MakeHuman 的分段線性規則，把 0..1 的參數值換成各端點標籤的權重"""
    for lo, hi, a, b in edges:
        if lo <= v <= hi:
            t = (v - lo) / (hi - lo)
            out: dict[str, float] = {}
            if a:
                out[a] = 1 - t
            if b:
                out[b] = out.get(b, 0) + t
            return out
    raise ValueError(v)


def macro_weights(p: dict) -> list[tuple[str, float]]:
    """
    p：gender（0 女 … 1 男）、age（0.5 = 25 歲）、muscle、weight、proportions、height、cupsize、firmness（0.5 = 平均），
    race：{'asian': w, 'african': w, 'caucasian': w}（和為 1）。
    回傳 [(目標路徑, 權重)]。組合目標的權重 = 各分量權重的乘積（MakeHuman 的做法）。
    """
    g = _lerp_weights(p['gender'], [(0, 1, 'female', 'male')])
    a = _lerp_weights(p['age'], [(0, 0.1875, 'baby', 'child'), (0.1875, 0.5, 'child', 'young'), (0.5, 1, 'young', 'old')])
    mu = _lerp_weights(p['muscle'], [(0, 0.5, 'minmuscle', 'averagemuscle'), (0.5, 1, 'averagemuscle', 'maxmuscle')])
    we = _lerp_weights(p['weight'], [(0, 0.5, 'minweight', 'averageweight'), (0.5, 1, 'averageweight', 'maxweight')])
    pr = _lerp_weights(p['proportions'], [(0, 0.5, 'uncommonproportions', ''), (0.5, 1, '', 'idealproportions')])
    he = _lerp_weights(p['height'], [(0, 0.5, 'minheight', ''), (0.5, 1, '', 'maxheight')])
    cu = _lerp_weights(p['cupsize'], [(0, 0.5, 'mincup', 'averagecup'), (0.5, 1, 'averagecup', 'maxcup')])
    fi = _lerp_weights(p['firmness'], [(0, 0.5, 'minfirmness', 'averagefirmness'), (0.5, 1, 'averagefirmness', 'maxfirmness')])
    out: list[tuple[str, float]] = []

    def add(path: str, w: float) -> None:
        if w > 1e-4 and (MH / 'targets' / f'{path}.target.gz').exists():
            out.append((path, w))

    for race, rw in p['race'].items():
        for gk, gw in g.items():
            for ak, aw in a.items():
                add(f'macrodetails/{race}-{gk}-{ak}', rw * gw * aw)
    for gk, gw in g.items():
        for ak, aw in a.items():
            for mk, mw in mu.items():
                for wk, ww in we.items():
                    base = gw * aw * mw * ww
                    add(f'macrodetails/universal-{gk}-{ak}-{mk}-{wk}', base)
                    for k, w in pr.items():
                        add(f'macrodetails/proportions/{gk}-{ak}-{mk}-{wk}-{k}', base * w)
                    for k, w in he.items():
                        add(f'macrodetails/height/{gk}-{ak}-{mk}-{wk}-{k}', base * w)
                    for ck, cw in cu.items():
                        for fk, fw in fi.items():
                            add(f'breast/{gk}-{ak}-{mk}-{wk}-{ck}-{fk}', base * cw * fw)
    return out


def apply_targets(verts: np.ndarray, targets: list[tuple[str, float]]) -> np.ndarray:
    v = verts.copy()
    for path, w in targets:
        idx, off = load_target(path)
        v[idx] += off * w
    return v


# ───────────────────────── 骨架與權重 ─────────────────────────

@dataclass
class BoneDef:
    name: str
    parent: str
    head: np.ndarray
    tail: np.ndarray
    roll: float


def load_rig(name: str, base: BaseMesh, verts_bl: np.ndarray) -> list[BoneDef]:
    """
    依 rig.<name>.json 算出各骨頭尾位置（Blender 座標）：
    CUBE = 該關節方塊群組的頂點重心；MEAN = 指定頂點平均；VERTEX = 單一頂點。
    關節方塊是基礎網格的輔助幾何，會跟着變形目標移動，所以骨架自動貼合變形後的身形。
    """
    rig = json.load(open(MH / 'rigs' / 'standard' / f'rig.{name}.json', encoding='utf-8'))
    cube_cache: dict[str, np.ndarray] = {}

    def point(spec: dict) -> np.ndarray:
        st = spec['strategy']
        if st == 'CUBE':
            cn = spec['cube_name']
            if cn not in cube_cache:
                vi = base.group_verts(cn)
                cube_cache[cn] = verts_bl[vi].mean(0) if len(vi) else np.asarray(spec['default_position'])
            return cube_cache[cn]
        if st == 'MEAN':
            return verts_bl[np.asarray(spec['vertex_indices'])].mean(0)
        if st == 'VERTEX':
            return verts_bl[int(spec['vertex_index'])]
        return np.asarray(spec['default_position'])

    return [BoneDef(k, v.get('parent', ''), point(v['head']), point(v['tail']), float(v.get('roll', 0.0))) for k, v in rig.items()]


def load_weights(name: str) -> dict[str, list[tuple[int, float]]]:
    d = json.load(open(MH / 'rigs' / 'standard' / f'weights.{name}.json', encoding='utf-8'))
    return {b: [(int(i), float(w)) for i, w in lst] for b, lst in d['weights'].items()}
