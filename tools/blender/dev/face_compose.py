import sys
from pathlib import Path
DEV = Path(__file__).resolve().parent
ROOT = DEV.parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
sys.path.insert(0, str(DEV))
SP = ROOT / 'assets-src' / 'dev'          # 輸出（已 gitignore）
(SP / 'shots').mkdir(parents=True, exist_ok=True)
"""把 face_sheet.py 的單張拼成對比總表（列 = 臉形、欄 = 眼形；頂行 = 現狀）"""
import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

# 中文字型：專案字型（npm run assets:fetch 下載）→ Windows 微軟正黑 → Linux 文泉驛
_FONTS = [ROOT / 'assets-src' / 'fonts' / 'lxgwwenkaitc' / 'LXGWWenKaiTC-Bold.ttf',
          Path('C:/Windows/Fonts/msjh.ttc'), Path('/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc')]
_FONT = next(str(f) for f in _FONTS if f.exists())
FONT = ImageFont.truetype(_FONT, 26)
SMALL = ImageFont.truetype(_FONT, 18)
M = json.loads((SP / 'face_metrics.json').read_text(encoding='utf-8'))
FACES = ['鵝蛋', '瓜子', '小V', '尖V']
EYES = ['中大圓', '大杏眼', '大眼尾微挑']
TW, TH = 300, 372
CW, CH = TW * 2, TH + 74


def cell(name, idx):
    im = Image.new('RGB', (CW, CH), (24, 24, 28))
    for i in range(2):
        p = SP / f'_fs_{name}_{i}.png'
        if p.exists():
            im.paste(Image.open(p).resize((TW, TH), Image.LANCZOS), (TW * i, 0))
    d = ImageDraw.Draw(im)
    d.text((10, TH + 6), f'{idx}  {name}', font=FONT, fill=(240, 230, 210))
    m = M.get(name)
    if m:
        d.text((10, TH + 42), f"下顎/顴 {m['下顎/顴']:.2f}  臉寬/長 {m['臉寬/臉長']:.2f}  眼寬/顴 {m['眼寬/顴寬']:.3f}  "
               f"嘴/瞳距 {m['嘴寬/瞳距']:.2f}", font=SMALL, fill=(170, 170, 170))
    return im


rows = [['現狀']] + [[f'{f}・{e}' for e in EYES] for f in FACES]
W = Image.new('RGB', (CW * 3, CH * len(rows)), (16, 16, 18))
n = 0
for r, row in enumerate(rows):
    for c, name in enumerate(row):
        label = '現狀' if name == '現狀' else str(n := n + 1)
        W.paste(cell(name, label), (CW * c, CH * r))
d = ImageDraw.Draw(W)
d.text((CW + 20, 30), '臉形對比：列 = 臉形（鵝蛋 → 尖V）、欄 = 眼形', font=FONT, fill=(240, 230, 210))
d.text((CW + 20, 74), '全部共用：小鼻、小嘴、淡豆沙唇色；頭髮與衣服未上（只比較五官與臉形）', font=SMALL, fill=(190, 190, 190))
d.text((CW + 20, 104), '數字：下顎/顴 越細越 V；臉寬/長 越細臉越長；眼寬/顴 越大眼越大', font=SMALL, fill=(190, 190, 190))
W.save(SP / 'shots' / 'face_sheet.png')
W.resize((W.width // 2, W.height // 2), Image.LANCZOS).save(SP / 'shots' / 'face_sheet_small.png')
print(W.size)
