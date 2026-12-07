// 把 three.js 附帶的 Basis Universal 轉碼器複製到 public/basis/，供 KTX2Loader 在執行時載入。
// 由 npm 的 postinstall 自動執行；public/basis/ 不提交版本庫。
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
const DST = join(ROOT, 'public', 'basis');
await mkdir(DST, { recursive: true });
for (const f of ['basis_transcoder.js', 'basis_transcoder.wasm']) await copyFile(join(SRC, f), join(DST, f));
console.log('basis 轉碼器已複製到 public/basis/');
