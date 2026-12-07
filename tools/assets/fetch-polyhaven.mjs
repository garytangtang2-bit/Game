// 從 Poly Haven 下載 CC0 貼圖與 HDRI 原檔到 assets-src/polyhaven/（不提交版本庫）。
// 用法：node tools/assets/fetch-polyhaven.mjs
// 在需要代理的環境中，加上 NODE_USE_ENV_PROXY=1 讓 Node 的 fetch 走 HTTPS_PROXY。
// 檔案以 API 提供的 md5 驗證，已下載且相符的檔案會略過。
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODELS, TEXTURES, SKY } from './manifest.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'assets-src', 'polyhaven');
// Poly Haven 會拒絕預設 User-Agent，必須自報用途
const HEADERS = { 'User-Agent': 'mzjy-asset-fetch/1.0' };

async function getJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

const md5 = (buf) => createHash('md5').update(buf).digest('hex');

/** 下載單一檔案；本地已有且 md5 相符則略過 */
async function download(file, dest) {
  if (await exists(dest)) {
    const local = await readFile(dest);
    if (md5(local) === file.md5) return 'cached';
  }
  const res = await fetch(file.url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${file.url} → HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (md5(buf) !== file.md5) throw new Error(`md5 不符：${file.url}`);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  return `${(buf.length / 1024).toFixed(0)} KB`;
}

/** Poly Haven 的貼圖類別名稱 → 本專案的檔名後綴 */
const MAPS = [
  ['Diffuse', 'albedo'],
  ['nor_gl', 'normal'],
  ['arm', 'arm'],
];

async function fetchTexture(t) {
  const files = await getJson(`https://api.polyhaven.com/files/${t.id}`);
  const info = await getJson(`https://api.polyhaven.com/info/${t.id}`);
  const results = [];
  for (const [phKey, suffix] of MAPS) {
    const entry = files[phKey]?.[t.res]?.jpg;
    if (!entry) throw new Error(`${t.id} 缺少 ${phKey} ${t.res} jpg`);
    const r = await download(entry, join(OUT, t.id, `${suffix}.jpg`));
    results.push(`${suffix}:${r}`);
  }
  console.log(`${t.name.padEnd(14)} ${t.id.padEnd(26)} ${results.join('  ')}`);
  return { id: t.id, name: info.name, authors: Object.keys(info.authors ?? {}), url: `https://polyhaven.com/a/${t.id}` };
}

async function fetchSky() {
  const files = await getJson(`https://api.polyhaven.com/files/${SKY.id}`);
  const info = await getJson(`https://api.polyhaven.com/info/${SKY.id}`);
  for (const res of [SKY.backgroundRes]) {
    const entry = files.hdri?.[res]?.hdr;
    if (!entry) throw new Error(`${SKY.id} 缺少 ${res} hdr`);
    const r = await download(entry, join(OUT, SKY.id, `${res}.hdr`));
    console.log(`sky            ${SKY.id.padEnd(26)} ${res}:${r}`);
  }
  return { id: SKY.id, name: info.name, authors: Object.keys(info.authors ?? {}), url: `https://polyhaven.com/a/${SKY.id}` };
}

/** 模型：glTF 主檔 + include（.bin 與貼圖），保留相對路徑 */
async function fetchModel(mdl) {
  const files = await getJson(`https://api.polyhaven.com/files/${mdl.id}`);
  const info = await getJson(`https://api.polyhaven.com/info/${mdl.id}`);
  const entry = files.gltf?.[mdl.res]?.gltf;
  if (!entry) throw new Error(`${mdl.id} 缺少 ${mdl.res} gltf`);
  const dir = join(OUT, 'models', mdl.id);
  const results = [await download(entry, join(dir, `${mdl.id}.gltf`))];
  for (const [rel, f] of Object.entries(entry.include ?? {})) results.push(await download(f, join(dir, rel)));
  const fresh = results.filter((r) => r !== 'cached').length;
  console.log(`${mdl.name.padEnd(14)} ${mdl.id.padEnd(26)} ${fresh ? `${fresh} 個檔案已下載` : 'cached'}`);
  return { id: mdl.id, name: info.name, authors: Object.keys(info.authors ?? {}), url: `https://polyhaven.com/a/${mdl.id}`, kind: 'model' };
}

const credits = [];
for (const t of TEXTURES) credits.push(await fetchTexture(t));
credits.push(await fetchSky());
for (const mdl of MODELS) credits.push(await fetchModel(mdl));
// 作者資料寫入 credits.json，供核對 CREDITS.md
await writeFile(join(OUT, 'credits.json'), JSON.stringify(credits, null, 2));
console.log(`完成，作者資料：${join(OUT, 'credits.json')}`);
