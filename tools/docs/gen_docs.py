"""由原始碼生成 docs/DEBUG_TOOLS.md 同 docs/ARCHITECTURE.md。
用法：python -I gen_docs.py <遊戲根目錄>
"""
import re, sys
from pathlib import Path

ROOT = Path(sys.argv[1]); SRC = ROOT / 'src'; DOCS = ROOT / 'docs'


def clean(doc: str) -> str:
    return ' '.join(l.strip().lstrip('*').strip() for l in doc.splitlines()).strip()


def debug_tools() -> None:
    s = (SRC / 'Game.ts').read_text(encoding='utf-8')
    rows = []
    for m in re.finditer(r'/\*\*((?:(?!\*/).)*?)\*/\s*\n\s*(?:async\s+)?(debug\w+)\s*\(([^)]*)\)', s, re.S):
        sig = re.sub(r'\s+', ' ', m.group(3)).strip()
        rows.append((m.group(2), sig, clean(m.group(1))))
    out = ['# 除錯工具（`?debug` 模式）', '',
           '開遊戲網址加 `?debug`（例如 `http://localhost:5173/?debug&q=medium`），喺 Console 用 `window.__game.<函數>()`。',
           '本檔由 `src/Game.ts` 嘅註解自動生成；改咗函數之後要重新生成。', '',
           '| 函數 | 參數 | 用途 |', '|---|---|---|']
    for name, sig, doc in rows:
        doc = doc.replace('|', '／')
        out.append(f'| `{name}` | `{(sig or "—").replace("|", "\|")}` | {doc} |')
    out += ['', '## 驗收常用流程', '',
            '1. **顏色基準**：玩家 (-14, 3, 8)、`camera.yaw = 2.4`、`camera.pitch = -0.1`，'
            '`debugSampleColor(160,380,150,120)` 塔身暗面、`(340,600,80,60)` 岩石、`(400,700,200,60)` 地面、`(480,300,200,100)` 雲（畫布 846×889 CSS 像素）。',
            '2. **Boss 首次出招**：重新載入後即刻 `await debugBossFirstUse()`，再 `debugFirstUsePrograms()`（要 0）同 `debugLightCount()`（`changed` 要 false）。',
            '3. **效能**：`debugPerf()`；中畫質 draw calls < 400、高畫質 < 800。',
            '4. Browser pane 要顯示喺畫面先量得準（收埋會降到 5 fps）。', '']
    (DOCS / 'DEBUG_TOOLS.md').write_text('\n'.join(out), encoding='utf-8')
    print('debug tools', len(rows))


def first_doc(p: Path) -> str:
    t = p.read_text(encoding='utf-8', errors='ignore')
    m = re.search(r'/\*\*((?:(?!\*/).)*?)\*/', t[:4000], re.S)
    if m:
        return clean(m.group(1))[:160]
    m = re.search(r'^\s*//\s*(.+)$', t[:2000], re.M)
    return m.group(1).strip()[:160] if m else ''


def architecture() -> None:
    out = ['# 程式架構地圖', '',
           '本檔由各檔案開頭註解自動生成（`src/vfx/lib/**`、`src/objects/lib/**` 係第三方原始碼，唔列細項）。', '']
    for d in sorted([SRC] + [p for p in SRC.rglob('*') if p.is_dir()]):
        rel = d.relative_to(ROOT).as_posix()
        if '/lib' in rel and ('vfx/lib' in rel or 'objects/lib' in rel):
            if rel.endswith('/lib'):
                out += [f'## `{rel}/`', '', '00GameDevs 第三方原始碼（MIT），唔好改。', '']
            continue
        files = sorted(list(d.glob('*.ts')) + list(d.glob('*.json')) + list(d.glob('*.css')))
        if not files:
            continue
        out += [f'## `{rel}/`', '', '| 檔案 | 說明 |', '|---|---|']
        for f in files:
            desc = first_doc(f) if f.suffix == '.ts' else ''
            out.append(f'| `{f.name}` | {desc.replace("|", "／")} |')
        out.append('')
    (DOCS / 'ARCHITECTURE.md').write_text('\n'.join(out), encoding='utf-8')
    print('architecture done')


debug_tools()
architecture()
