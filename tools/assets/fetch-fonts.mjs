// 下載招牌、酒旗烘焙用的字體（只在建置時使用，不隨遊戲發佈；遊戲只帶烘焙好的貼圖）。
// 來源：Google Fonts 官方字體庫（github.com/google/fonts），皆為 SIL Open Font License 1.1。
// 用法：node tools/assets/fetch-fonts.mjs
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'assets-src', 'fonts');
const BASE = 'https://raw.githubusercontent.com/google/fonts/main/ofl';

/** dir：google/fonts 內的資料夾；files：字體檔與授權檔 */
export const FONTS = [
  // 霞鶩文楷 TC（繁體楷書）：匾額、豎招、門額
  { dir: 'lxgwwenkaitc', files: ['LXGWWenKaiTC-Bold.ttf', 'OFL.txt'] },
  // 馬善政楷書（毛筆字）：酒旗、對聯（只用簡繁同形的字）
  { dir: 'mashanzheng', files: ['MaShanZheng-Regular.ttf', 'OFL.txt'] },
];

async function exists(p) {
  try {
    return (await stat(p)).size > 0;
  } catch {
    return false;
  }
}

for (const f of FONTS) {
  const dir = join(OUT, f.dir);
  await mkdir(dir, { recursive: true });
  for (const file of f.files) {
    const dest = join(dir, file);
    if (await exists(dest)) continue;
    const res = await fetch(`${BASE}/${f.dir}/${file}`);
    if (!res.ok) throw new Error(`下載失敗 ${f.dir}/${file}：HTTP ${res.status}`);
    await writeFile(dest, Buffer.from(await res.arrayBuffer()));
    console.log(`${f.dir}/${file}`);
  }
}
console.log('字體完成');
