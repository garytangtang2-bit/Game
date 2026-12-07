"""
當前臉部特寫（用真實貼圖，唔換唇色）：python face_current.py [輸出.png]
- 讀 hero.py 現時嘅 FACE／EYE_SHAPE 建身體，用最新一次 hero.py 產生嘅臉部貼圖（assets-src/blender/hero/tex/face_*）
- 出正面、3/4、側面三格 Cycles 特寫，同 face_sheet.py 一樣嘅量度數字（印出＋寫入 face_current.json）
- 用途：審查 R2（臉形、唇色、眉、眼）改動。face_sheet.py 會用預覽唇色覆蓋，審唔到 skin.py 嘅唇色修改，所以另開呢個腳本。
"""
import sys
from pathlib import Path
DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
sys.path.insert(0, str(DEV))
SP = ROOT / 'assets-src' / 'dev'          # 輸出（已 gitignore）
(SP / 'shots').mkdir(parents=True, exist_ok=True)
import json
from PIL import Image
import hero
import face_sheet as fs

# 正面、3/4、側面（攝影機位置, 望向點）
# 側面要對準臉（臉喺頭中心前面約 6cm，即 y≈−0.06），否則會影到後腦
VIEWS = [((0, -0.62, 1.525), (0, 0, 1.515)), ((0.36, -0.52, 1.535), (0, 0, 1.515)), ((0.60, -0.07, 1.525), (0, -0.07, 1.515))]


def main() -> None:
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else SP / 'shots' / 'face_current.png'
    texd = fs.tex_dir()
    # 關鍵：直接用真實膚色貼圖，唔經 lip_fix（lip_fix 會用預覽唇色蓋過 skin.py 嘅唇色）
    tiles, m = fs.render_variant('current', list(hero.FACE), list(hero.EYE_SHAPE), texd, texd / 'skin_albedo.png', VIEWS)
    W = Image.new('RGB', (420 * len(tiles), 520))
    for i, t in enumerate(tiles):
        W.paste(t, (420 * i, 0))
    W.save(out)
    res = {k: round(float(v), 4) for k, v in m.items()}
    (SP / 'face_current.json').write_text(json.dumps({'tex': texd.name, **res}, ensure_ascii=False, indent=1), encoding='utf-8')
    print('貼圖', texd.name)
    print(json.dumps(res, ensure_ascii=False))
    print('輸出', out)


if __name__ == '__main__':
    main()
