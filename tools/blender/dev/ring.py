import sys
from pathlib import Path
DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
sys.path.insert(0, str(DEV))
SP = ROOT / 'assets-src' / 'dev'          # 輸出（已 gitignore）
(SP / 'shots').mkdir(parents=True, exist_ok=True)
import numpy as np
import kit, hero
kit.reset_scene()
body, arm, info = hero.build_body()
res = hero.robe(body, arm)
R = np.array([v.co for v in res.obj.data.vertices]); pz = res.pattern[:, 1]; px = res.pattern[:, 0]; pn = res.panel
B = np.array([v.co for v in body.data.vertices])
print('robe z range front', R[pn == 0][:, 2].min().round(3), 'back', R[pn == 1][:, 2].min().round(3))
for z in (1.0, 0.9, 0.8, 0.6, 0.4, 0.3):
    r = R[np.abs(R[:, 2] - z) < 0.01]
    f = r[(pn[np.abs(R[:, 2] - z) < 0.01] == 0)]; b = r[(pn[np.abs(R[:, 2] - z) < 0.01] == 1)]
    bb = B[np.abs(B[:, 2] - z) < 0.01]
    print(f'z {z:.2f} ring x[{r[:,0].min():+.2f},{r[:,0].max():+.2f}] y[{r[:,1].min():+.2f},{r[:,1].max():+.2f}] centroid y {r[:,1].mean():+.3f} | front n {len(f)} back n {len(b)} | body y[{bb[:,1].min() if len(bb) else 0:+.2f},{bb[:,1].max() if len(bb) else 0:+.2f}] x[{bb[:,0].min() if len(bb) else 0:+.2f},{bb[:,0].max() if len(bb) else 0:+.2f}]')
# 前片下襬（紙樣 pz < 0.05）的世界位置
h = (pz < 0.03)
for p in (0, 1):
    q = R[h & (pn == p)]
    print('hem panel', p, 'z', q[:, 2].min().round(3), q[:, 2].max().round(3), 'y', q[:, 1].min().round(3), q[:, 1].max().round(3))
# 前片中線各紙樣高度的世界位置
for z in (1.1, 1.0, 0.9, 0.8, 0.6, 0.4, 0.2, 0.05):
    m = (np.abs(px) < 0.03) & (np.abs(pz - z) < 0.02)
    for p in (0, 1):
        q = R[m & (pn == p)]
        if len(q): print(f'pattern z {z:.2f} panel {p}: world z {q[:,2].mean():.3f} y {q[:,1].mean():+.3f}')
