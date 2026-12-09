"""將 00GameDevs 參考庫每個 .js 轉成同名 .md 說明（由 meta.json 同原始碼抽取）。
用法：python -I ref2md.py <vfx-ref 目錄> <遊戲 src 目錄> <presets 目錄>
"""
import json, re, sys
from pathlib import Path

REF = Path(sys.argv[1]); SRC = Path(sys.argv[2]); PRESETS = Path(sys.argv[3])

TECH = [
    ('InstancedBufferGeometry', r'InstancedBufferGeometry', '實例化幾何（每粒一個 seed 屬性，GPU 計動態）'),
    ('InstancedMesh', r'InstancedMesh\b', 'InstancedMesh 批量繪製'),
    ('ShaderMaterial', r'\bShaderMaterial\b', '自寫 ShaderMaterial'),
    ('onBeforeCompile', r'onBeforeCompile', '用 onBeforeCompile 喺標準材質加細節'),
    ('fwidth', r'fwidth\s*\(', 'fwidth 稜線／抗鋸齒（只可以喺 fragment shader 用）'),
    ('discard', r'\bdiscard\b', 'discard 侵蝕（不透明煙／破碎邊緣）'),
    ('seeded random', r'mulberry32|lcg|seededRandom|hash1[12]|hash2[12]|function\s+rng', '固定種子隨機（每次一樣）'),
    ('HDR 壓縮', r'1\.0\s*-\s*exp\(|1\s*-\s*Math\.exp\(', '1-exp(-x) 亮度壓縮'),
    ('fresnel', r'fresnel|Fresnel', 'fresnel 邊緣光'),
    ('cel 分層', r'\bcel\b|toon|Toon|step\(\s*0\.\d+', 'cel／toon 分層光'),
    ('Additive', r'AdditiveBlending', '加法混合發光'),
    ('depthWrite false', r'depthWrite\s*:\s*false', '半透明唔寫深度'),
    ('transmission', r'transmission|refract', '透射／折射'),
    ('PointLight', r'PointLight', '自帶 PointLight（入遊戲要經燈池，見 VfxManager）'),
    ('assembleObject', r'assembleObject', 'assembleObject 多部件拼砌、按材質合併'),
    ('watercolor', r'createWatercolorMaterial|watercolor', '水彩材質細節'),
    ('mergeGeometries', r'mergeGeometries|mergeBufferGeometries', '合併幾何減 draw call'),
    ('DataTexture/Canvas', r'DataTexture|CanvasTexture', '程序生成貼圖'),
    ('生命週期', r"'starting'|'active'|'ending'|\"starting\"|phase", 'starting／active／ending 生命週期'),
    ('prewarm', r'prewarm|compileAsync|renderer\.compile', '預熱編譯'),
    ('render target', r'WebGLRenderTarget', '用 render target（扭曲／遮罩）'),
]

GLSL_RE = re.compile(r'`([^`]{120,}?)`', re.S)
UNI_RE = re.compile(r'\b(u[A-Z]\w*)\s*:\s*\{\s*value', re.S)


def game_usage(fid: str) -> list[str]:
    hits = []
    for p in SRC.rglob('*.ts'):
        if 'vfx' in p.parts and 'lib' in p.parts:
            continue
        try:
            t = p.read_text(encoding='utf-8', errors='ignore')
        except OSError:
            continue
        if re.search(r"['\"/]" + re.escape(fid) + r"['\"]", t):
            hits.append(p.relative_to(SRC.parent).as_posix())
    return sorted(hits)


def fmt_params(meta: dict) -> str:
    ps = meta.get('parameters') or {}
    if not ps:
        return '（冇列出參數）\n'
    rows = ['| 參數 | 類型 | 最細 | 最大 | 預設 |', '|---|---|---|---|---|']
    for k, v in ps.items():
        if not isinstance(v, dict):
            continue
        rows.append(f"| `{k}` | {v.get('type', 'number')} | {v.get('min', '')} | {v.get('max', '')} | {v.get('default', '')} |")
    return '\n'.join(rows) + '\n'


def main() -> None:
    n = 0
    legacy_rt = None
    for js in sorted(REF.rglob('*.js')):
        fid = js.stem
        meta_p = js.with_suffix('.meta.json')
        meta = json.loads(meta_p.read_text(encoding='utf-8')) if meta_p.exists() else {}
        code = js.read_text(encoding='utf-8', errors='ignore')
        preset = PRESETS / f'{fid}.js'
        is_legacy = preset.exists()
        name = meta.get('name') or {}; desc = meta.get('description') or {}
        integ = meta.get('integration') or {}; load = meta.get('load') or {}
        rel = js.relative_to(REF).as_posix()
        out = [f"# {fid} — {name.get('zh', '')}（{name.get('en', '')}）", '']
        out.append(f"- 分類：`{rel.rsplit('/', 1)[0]}`　類型：{meta.get('kind', '')}　播放：{integ.get('playback', '')}")
        lc = integ.get('lifecycle')
        if lc:
            out.append(f"- 生命週期：開始 {round(lc.get('start') or 0, 2)} s → 結束 {round(lc.get('end') or 0, 2)} s")
        out.append(f"- 負載：{load.get('level', '')}（舊評級 {load.get('legacyLevel', '')}）　原始碼：`{rel}`（{len(code)//1024} KB）")
        out.append(f"- 工廠：`{integ.get('factory', '')}`　方法：{', '.join(integ.get('methods', []) or [])}")
        out.append(f"- 授權：{meta.get('license', 'MIT')}　官網：{(meta.get('pageUrls') or {}).get('zh', '')}")
        out += ['', '## 效果', '', desc.get('zh', ''), '', desc.get('en', ''), '']
        rs = (load.get('reason') or {}).get('zh')
        if rs:
            out += ['負載原因：' + rs, '']
        out += ['## 參數', '', fmt_params(meta)]
        used = game_usage(fid)
        out += ['## 我哋遊戲邊度用咗', '']
        out += [f'- `{u}`' for u in used] if used else ['（未用）']
        out.append('')
        if is_legacy:
            out += ['## 寫法', '',
                    '呢個係「舊版共用 runtime」特效：58 個特效共用同一份 runtime（`src/vfx/lib/legacyRuntime.js`，'
                    '見 `_legacy-runtime.md`），獨有部分只係下面嘅預設設定（`src/vfx/lib/presets/' + fid + '.js`）。', '']
            pc = preset.read_text(encoding='utf-8', errors='ignore')
            out += ['```js', pc[:12000] + ('\n// …（截斷）' if len(pc) > 12000 else ''), '```', '']
            if legacy_rt is None:
                legacy_rt = (js, code)
        else:
            found = [(k, d) for k, pat, d in TECH if re.search(pat, code)]
            out += ['## 用到嘅寫法技巧', '']
            out += [f'- **{k}**：{d}' for k, d in found] or ['（自動偵測唔到）']
            unis = sorted(set(UNI_RE.findall(code)))
            if unis:
                out += ['', '## Uniform（shader 參數）', '', ', '.join(f'`{u}`' for u in unis[:80])]
            shaders = [s for s in GLSL_RE.findall(code) if 'void main' in s or 'gl_FragColor' in s or 'gl_Position' in s]
            out += ['', f'## Shader 原文節錄（共 {len(shaders)} 段，列頭 4 段，每段最多 4000 字）', '']
            for i, s in enumerate(shaders[:4]):
                kind = 'fragment' if ('gl_FragColor' in s or 'pc_fragColor' in s) else 'vertex' if 'gl_Position' in s else 'glsl'
                body = s.strip()
                out += [f'### {i + 1}. {kind}', '', '```glsl', body[:4000] + ('\n// …（截斷）' if len(body) > 4000 else ''), '```', '']
        out += ['## 點用', '',
                '- 入遊戲一律經 `src/vfx/VfxManager.ts`（物件池、預熱、畫質上限、燈池），唔好直接 new。',
                '- 玩家同 Boss 唔可以共用同一個特效 id（見 docs/standards/VISUAL_STANDARD.md）。',
                f'- 完整原始碼：`assets-src/vfx-ref/{rel}`；參數範圍同量度數據：`{meta_p.name}`。', '']
        js.with_suffix('.md').write_text('\n'.join(out), encoding='utf-8')
        n += 1
    if legacy_rt:
        js, code = legacy_rt
        found = [(k, d) for k, pat, d in TECH if re.search(pat, code)]
        shaders = [s for s in GLSL_RE.findall(code) if 'void main' in s]
        o = ['# 舊版共用 runtime（58 個特效共用）', '',
             '遊戲入面嘅副本：`src/vfx/lib/legacyRuntime.js`（匯出 `createEffect`），每個特效只係 `presets/<id>.js` 設定。', '',
             '## 用到嘅寫法技巧', ''] + [f'- **{k}**：{d}' for k, d in found]
        o += ['', f'## Shader 原文節錄（共 {len(shaders)} 段，列頭 6 段）', '']
        for i, s in enumerate(shaders[:6]):
            o += [f'### {i + 1}', '', '```glsl', s.strip()[:4000], '```', '']
        (REF / 'effects' / '_legacy-runtime.md').write_text('\n'.join(o), encoding='utf-8')
    print('written', n)


main()
