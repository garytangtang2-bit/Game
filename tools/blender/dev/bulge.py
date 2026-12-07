import sys
from pathlib import Path
DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
sys.path.insert(0, str(DEV))
SP = ROOT / 'assets-src' / 'dev'          # 輸出（已 gitignore）
(SP / 'shots').mkdir(parents=True, exist_ok=True)
import numpy as np
import kit, hero, attire
kit.reset_scene()
body, arm, info = hero.build_body()
res = hero.robe(body, arm)
rb = res.obj
R = np.array([v.co for v in rb.data.vertices]); B = np.array([v.co for v in body.data.vertices])
sash = attire.sash(rb)
S = np.array([v.co for v in sash.data.vertices])
print('sash z', S[:, 2].min().round(3), S[:, 2].max().round(3), 'front y', S[np.abs(S[:, 0]) < 0.03][:, 1].min().round(3))
print(' z   robe_front_y  body_front_y  gap   | robe_back_y body_back_y | robe halfwidth')
for z in np.arange(1.30, 0.0, -0.05):
    r = R[(np.abs(R[:, 2] - z) < 0.015)]
    b = B[(np.abs(B[:, 2] - z) < 0.015)]
    rf = r[np.abs(r[:, 0]) < 0.04]; bf = b[np.abs(b[:, 0]) < 0.04]
    if len(rf) == 0: continue
    ry, by = rf[:, 1].min(), (bf[:, 1].min() if len(bf) else np.nan)
    rby = rf[:, 1].max(); bby = bf[:, 1].max() if len(bf) else np.nan
    print(f'{z:.2f}  {ry:+.3f}  {by:+.3f}  {by - ry:.3f} | {rby:+.3f} {bby:+.3f} | {np.abs(r[:, 0]).max():.3f}')
