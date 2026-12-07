// 把 assets-src/polyhaven 的原檔轉成遊戲用檔案：
//  1. 貼圖 → KTX2（Basis Universal）：albedo/arm 用 ETC1S（小），normal 用 UASTC + RDO + Zstd（法線品質）。
//  2. 天空 4k HDR → 只保留地平線以上的 Reinhard 壓縮 JPG（背景用，shader 內還原 HDR）。
//  3. 天空 1k HDR → 原樣複製（環境光 PMREM 用）。
//  4. 由 HDR 量出太陽位置與地平線顏色，寫入 src/data/sky.json（霧色要與天空一致）。
// 用法：node tools/assets/build-textures.mjs [--force]
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';
import { TEXTURES, SKY } from './manifest.mjs';
import { decodeRGBE } from './rgbe.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = join(ROOT, 'assets-src', 'polyhaven');
const OUT_TEX = join(ROOT, 'public', 'assets', 'tex');
const OUT_SKY = join(ROOT, 'public', 'assets', 'sky');
const FORCE = process.argv.includes('--force');

async function mtime(p) {
  try {
    return (await stat(p)).mtimeMs;
  } catch {
    return -1;
  }
}

const imageDecoder = async (b) => {
  const { data, info } = await sharp(Buffer.from(b)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
};

/** 各類貼圖的壓縮設定 */
const PROFILES = {
  // 顏色貼圖：ETC1S，sRGB
  albedo: { isUASTC: false, isPerceptual: true, isSetKTX2SRGBTransferFunc: true, qualityLevel: 200, compressionLevel: 2 },
  // ARM：線性資料，ETC1S 已足夠（粗糙度、AO 都是低頻）
  arm: { isUASTC: false, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, qualityLevel: 200, compressionLevel: 2 },
  // 法線：ETC1S 會出現明顯色塊，改用 UASTC；RDO + Zstd 壓小檔案
  normal: { isUASTC: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, isNormalMap: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: 1.0 },
};

async function buildTextures() {
  await mkdir(OUT_TEX, { recursive: true });
  for (const t of TEXTURES) {
    for (const kind of /** @type {const} */ (['albedo', 'arm', 'normal'])) {
      const src = join(SRC, t.id, `${kind}.jpg`);
      const dst = join(OUT_TEX, `${t.name}_${kind}.ktx2`);
      if (!FORCE && (await mtime(dst)) > (await mtime(src))) continue;
      const t0 = Date.now();
      const out = await encodeToKTX2(new Uint8Array(await readFile(src)), { imageDecoder, generateMipmap: true, ...PROFILES[kind] });
      await writeFile(dst, out);
      console.log(`${t.name}_${kind}.ktx2  ${(out.length / 1024).toFixed(0)} KB  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    }
  }
}

/** 背景天空的編碼參數：c → s=c·E → y=s/(1+s) → y^(1/2.2) 存 8-bit；shader 反推 */
const SKY_EXPOSURE = 0.5;
const SKY_GAMMA = 2.2;
/** 只保存仰角 SKY_MIN_EL 以上，地平線以下由近景遮擋 */
const SKY_WIDTH = 4096;
const SKY_HEIGHT = 1152;

async function buildSky() {
  await mkdir(OUT_SKY, { recursive: true });
  const lightSrc = join(SRC, SKY.id, `${SKY.lightRes}.hdr`);
  await copyFile(lightSrc, join(OUT_SKY, `${SKY.id}_${SKY.lightRes}.hdr`));

  const { width: W, height: H, data } = decodeRGBE(await readFile(join(SRC, SKY.id, `${SKY.backgroundRes}.hdr`)));
  const lum = (o) => 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];

  // 太陽：上半球最亮處（先做 9×9 平均，避免被單一雜點誤導）
  let best = 0;
  let sunX = 0;
  let sunY = 0;
  for (let y = 4; y < H / 2; y += 2) {
    for (let x = 0; x < W; x += 2) {
      let s = 0;
      for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) s += lum(((y + dy) * W + ((x + dx + W) % W)) * 3);
      if (s > best) {
        best = s;
        sunX = x;
        sunY = y;
      }
    }
  }
  // three.js 等距柱狀投影：u = atan(z,x)/2π + 0.5，v = asin(y)/π + 0.5（v=1 為影像頂端）
  const sunU = (sunX + 0.5) / W;
  const sunV = 1 - (sunY + 0.5) / H;
  const sunElevationDeg = (sunV - 0.5) * 180;

  // 裁切：影像頂端（仰角 90°）往下 SKY_HEIGHT/SKY_WIDTH*2*180°
  const keepRows = Math.round((H * SKY_HEIGHT) / (SKY_WIDTH / 2));
  const minElevationDeg = 90 - (keepRows / H) * 180;
  const raw = Buffer.alloc(SKY_WIDTH * SKY_HEIGHT * 3);
  // 先以 sharp 縮放浮點太麻煩：此處直接做方框平均重取樣
  const sx = W / SKY_WIDTH;
  const sy = keepRows / SKY_HEIGHT;
  for (let y = 0; y < SKY_HEIGHT; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < SKY_WIDTH; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const o = (yy * W + xx) * 3;
          r += data[o];
          g += data[o + 1];
          b += data[o + 2];
          n++;
        }
      }
      const enc = (c) => {
        const s = (c / n) * SKY_EXPOSURE;
        return Math.round(Math.pow(s / (1 + s), 1 / SKY_GAMMA) * 255);
      };
      const o = (y * SKY_WIDTH + x) * 3;
      raw[o] = enc(r);
      raw[o + 1] = enc(g);
      raw[o + 2] = enc(b);
    }
  }
  const jpg = await sharp(raw, { raw: { width: SKY_WIDTH, height: SKY_HEIGHT, channels: 3 } })
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toBuffer();
  await writeFile(join(OUT_SKY, `${SKY.id}_bg.jpg`), jpg);
  console.log(`sky bg ${SKY_WIDTH}x${SKY_HEIGHT}  ${(jpg.length / 1024).toFixed(0)} KB`);

  // 地平線顏色：仰角 0.5°～4° 的環帶，以太陽為 0° 分成 16 個方位，作為霧色
  const BINS = 16;
  const horizon = Array.from({ length: BINS }, () => [0, 0, 0, 0]);
  const rowFor = (elDeg) => Math.round((0.5 - elDeg / 180) * H);
  for (let y = rowFor(4); y <= rowFor(0.5); y++) {
    for (let x = 0; x < W; x++) {
      let du = (x + 0.5) / W - sunU;
      du -= Math.round(du);
      const bin = ((Math.round(du * BINS) % BINS) + BINS) % BINS;
      const o = (y * W + x) * 3;
      const h = horizon[bin];
      h[0] += data[o];
      h[1] += data[o + 1];
      h[2] += data[o + 2];
      h[3]++;
    }
  }
  // 天頂附近（仰角 25°～40°）平均，供高處霧色
  const upper = [0, 0, 0, 0];
  for (let y = rowFor(40); y <= rowFor(25); y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      upper[0] += data[o];
      upper[1] += data[o + 1];
      upper[2] += data[o + 2];
      upper[3]++;
    }
  }
  const round = (v) => Math.round(v * 1000) / 1000;
  const sky = {
    source: SKY.id,
    background: `${SKY.id}_bg.jpg`,
    environment: `${SKY.id}_${SKY.lightRes}.hdr`,
    exposure: SKY_EXPOSURE,
    gamma: SKY_GAMMA,
    minElevationDeg: round(minElevationDeg),
    sunU: round(sunU),
    sunElevationDeg: round(sunElevationDeg),
    /** 由太陽方位起算，每 22.5° 一格的地平線線性 RGB */
    horizon: horizon.map((h) => [round(h[0] / h[3]), round(h[1] / h[3]), round(h[2] / h[3])]),
    upper: [round(upper[0] / upper[3]), round(upper[1] / upper[3]), round(upper[2] / upper[3])],
  };
  await writeFile(join(ROOT, 'src', 'data', 'sky.json'), `${JSON.stringify(sky, null, 2)}\n`);
  console.log(`sun u=${sky.sunU} el=${sky.sunElevationDeg}°  sky.json 已更新`);
}

await buildSky();
await buildTextures();
