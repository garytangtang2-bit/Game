// 青石板街貼圖烘焙：一張 8m × 8m、可無縫平鋪的錯縫長條石板（顏色 + 法線 + ARM）。
//
// 為什麼不用現成貼圖：Poly Haven 的 granite_tile 是現代拋光方磚（5×5 細縫），
// 鋪在古鎮廣場上像商場地板。江南老街的青石板是長條石、錯縫鋪、邊角磨圓、縫裏積泥長苔、
// 每塊顏色深淺不一且略有起伏。這裏只借 granite_tile「一格方磚內部」的石材紋理當顆粒，
// 版面、縫、磨損、裂紋、青苔、污漬全部程序生成。
//
// 輸出：public/assets/tex/paving_{albedo,normal,arm}.ktx2（材質鍵 paving，KIT_TILES = 8）
// 法線慣例：綠色 = 沿 +v（往圖的下方），與 three.js 以 UV 導數建立的切線空間一致（flipY = false）。
// 用法：node tools/assets/build-paving.mjs [--png]（--png 另存預覽到 assets-src/generated/）
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = join(ROOT, 'assets-src', 'polyhaven', 'granite_tile', 'albedo.jpg');
const OUT = join(ROOT, 'public', 'assets', 'tex');
const PREVIEW = join(ROOT, 'assets-src', 'generated');
const SAVE_PNG = process.argv.includes('--png');

const S = 2048; // 貼圖邊長（像素）
const TILE_M = 8; // 覆蓋公尺數
const PPM = S / TILE_M; // 每公尺像素

// ───────────────────────── 亂數與可平鋪雜訊 ─────────────────────────

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(x, y, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/** 週期為 p 格的值雜訊（x、y 以格為單位），貼圖邊界無縫 */
function pnoise(x, y, p, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % p) + p) % p;
  const y0 = ((yi % p) + p) % p;
  const x1 = (x0 + 1) % p;
  const y1 = (y0 + 1) % p;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** 可平鋪 fbm：base = 最低頻的格數（每張貼圖），每層頻率加倍 */
function tfbm(px, py, base, seed, oct = 4) {
  let s = 0;
  let amp = 0.5;
  let n = 0;
  let p = base;
  for (let i = 0; i < oct; i++) {
    s += amp * pnoise((px / S) * p, (py / S) * p, p, seed + i * 31);
    n += amp;
    amp *= 0.5;
    p *= 2;
  }
  return s / n;
}
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const mod = (a, n) => ((a % n) + n) % n;

// ───────────────────────── 石材顆粒來源 ─────────────────────────

const src = await sharp(SRC).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const SW = src.info.width;
const sdata = src.data;
const CELL = SW / 5; // granite_tile 為 5×5 方磚
const MARGIN = Math.ceil(CELL * 0.04); // 避開方磚自己的縫
const CELL_IN = Math.floor(CELL - MARGIN * 2);
/** 每格方磚的平均亮度（把各格色差拉平，深淺改由本程式控制） */
const cellMean = [];
for (let cy = 0; cy < 5; cy++) {
  for (let cx = 0; cx < 5; cx++) {
    let sum = 0;
    let n = 0;
    for (let y = 0; y < CELL_IN; y += 4) {
      for (let x = 0; x < CELL_IN; x += 4) {
        const sx = Math.floor(cx * CELL + MARGIN + x);
        const sy = Math.floor(cy * CELL + MARGIN + y);
        const o = (sy * SW + sx) * 3;
        sum += (sdata[o] + sdata[o + 1] + sdata[o + 2]) / 3;
        n++;
      }
    }
    cellMean.push(sum / n);
  }
}
/** 雙線性取樣來源亮度（0..255） */
function srcLum(x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const at = (xx, yy) => {
    const o = (Math.min(SW - 1, yy) * SW + Math.min(SW - 1, xx)) * 3;
    return (sdata[o] + sdata[o + 1] + sdata[o + 2]) / 3;
  };
  return mix(mix(at(x0, y0), at(x0 + 1, y0), fx), mix(at(x0, y0 + 1), at(x0 + 1, y0 + 1), fx), fy);
}

// ───────────────────────── 版面：錯縫長條石 ─────────────────────────

const rnd = mulberry32(20241207);
/** 把一串隨機長度縮放成總和恰好 total 的整數分界（可平鋪） */
function partition(total, min, max) {
  const lens = [];
  let sum = 0;
  while (sum < total) {
    const l = min + rnd() * (max - min);
    lens.push(l);
    sum += l;
  }
  const k = total / sum;
  const cuts = [0];
  let acc = 0;
  for (const l of lens) {
    acc += l * k;
    cuts.push(Math.round(acc));
  }
  cuts[cuts.length - 1] = total;
  return cuts;
}

const rowCuts = partition(S, 0.4 * PPM, 0.62 * PPM);
const rows = [];
for (let r = 0; r + 1 < rowCuts.length; r++) {
  const cuts = partition(S, 0.75 * PPM, 1.85 * PPM);
  const slabs = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    // 青石：大多偏藍灰，少數偏暖（換過的新石、不同石場）
    const warm = rnd() < 0.22;
    const tone = 0.72 + rnd() * 0.34;
    const base = warm ? [92, 88, 82] : [84, 87, 91];
    slabs.push({
      x0: cuts[k],
      x1: cuts[k + 1],
      col: base.map((c) => c * tone),
      // 每塊略有傾斜與高低（公尺／公尺、公尺）
      tiltX: (rnd() - 0.5) * 0.012,
      tiltY: (rnd() - 0.5) * 0.012,
      lift: (rnd() - 0.5) * 0.004,
      cell: Math.floor(rnd() * 25),
      flipX: rnd() < 0.5,
      flipY: rnd() < 0.5,
      offX: rnd(),
      offY: rnd(),
      // 磨損：常被踩的石面較光滑、顏色略淺
      polish: rnd() < 0.4 ? 0.4 + rnd() * 0.6 : rnd() * 0.3,
      lichen: rnd() < 0.18,
      crack: rnd() < 0.1 ? makeCrack(cuts[k + 1] - cuts[k], rowCuts[r + 1] - rowCuts[r]) : null,
      round: 9 + rnd() * 10, // 邊緣倒圓的寬度（像素）
      seed: Math.floor(rnd() * 1e6),
    });
  }
  rows.push({ y0: rowCuts[r], y1: rowCuts[r + 1], shift: Math.floor(rnd() * S), cuts, slabs });
}

/** 裂紋：從一邊進、另一邊出的鋸齒折線（石板本地像素座標） */
function makeCrack(w, h) {
  const pts = [];
  const across = rnd() < 0.7; // 多數橫越短邊
  const n = 10;
  // 裂紋大致是一條略彎的線，只有小幅抖動（不是閃電形）
  const c0 = across ? w * (0.25 + rnd() * 0.5) : h * (0.3 + rnd() * 0.4);
  const drift = (rnd() - 0.5) * (across ? 0.5 : 0.3);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const off = drift * (across ? h : w) * t + (rnd() - 0.5) * 7;
    if (across) pts.push([c0 + off, t * h]);
    else pts.push([t * w, c0 + off]);
  }
  // 平滑一點：與相鄰點平均
  for (let i = 1; i < n; i++) pts[i] = [(pts[i - 1][0] + pts[i][0] * 2 + pts[i + 1][0]) / 4, (pts[i - 1][1] + pts[i][1] * 2 + pts[i + 1][1]) / 4];
  return pts;
}
function distToPolyline(px, py, pts) {
  let best = 1e9;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const t = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
    best = Math.min(best, Math.hypot(px - ax - dx * t, py - ay - dy * t));
  }
  return best;
}

const rowOf = new Int32Array(S);
for (let r = 0; r < rows.length; r++) for (let y = rows[r].y0; y < rows[r].y1; y++) rowOf[y] = r;

// ───────────────────────── 逐像素 ─────────────────────────

const height = new Float32Array(S * S); // 公尺
const albedo = new Uint8ClampedArray(S * S * 4);
const arm = new Uint8ClampedArray(S * S * 4);
const t0 = Date.now();

for (let y = 0; y < S; y++) {
  const row = rows[rowOf[y]];
  const h = row.y1 - row.y0;
  const ly = y - row.y0;
  for (let x = 0; x < S; x++) {
    const xs = mod(x - row.shift, S);
    // 二分搜尋所在石板
    let lo = 0;
    let hi = row.cuts.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (row.cuts[mid] <= xs) lo = mid;
      else hi = mid - 1;
    }
    const slab = row.slabs[lo];
    const w = slab.x1 - slab.x0;
    const lx = xs - slab.x0;
    const dEdge = Math.min(lx, w - 1 - lx, ly, h - 1 - ly);
    // 縫寬沿縫略有變化（石板切得不齊）
    const jw = 2.2 + tfbm(x, y, 64, 5, 2) * 2.4;
    const i = y * S + x;
    const o = i * 4;
    const mossN = tfbm(x, y, 8, 11, 4);
    const moss = smooth(0.5, 0.68, mossN);
    let col;
    let hgt;
    let rough;
    let ao;
    if (dEdge < jw) {
      // 縫：積泥，潮濕處長苔
      const dirt = 0.75 + tfbm(x, y, 128, 13, 2) * 0.5;
      col = [38 * dirt, 35 * dirt, 30 * dirt];
      col = col.map((c, k) => mix(c, [40, 52, 28][k], moss * (0.5 + tfbm(x, y, 256, 19, 2) * 0.5)));
      hgt = -0.012 + tfbm(x, y, 256, 17, 2) * 0.004;
      rough = 0.95;
      ao = 0.42;
    } else {
      const e = dEdge - jw; // 離縫的距離（像素）
      // 石材顆粒：從一格方磚內取樣（每塊石板不同格、不同位移與翻轉）；不夠大時放大取樣
      const cx = slab.cell % 5;
      const cy = Math.floor(slab.cell / 5);
      const scale = Math.min(1, (CELL_IN - 2) / Math.max(w, h));
      let sx = lx * scale;
      let sy = ly * scale;
      const room = CELL_IN - 2 - Math.max(w, h) * scale;
      sx += room * slab.offX;
      sy += room * slab.offY;
      if (slab.flipX) sx = CELL_IN - 2 - sx;
      if (slab.flipY) sy = CELL_IN - 2 - sy;
      const lum = srcLum(cx * CELL + MARGIN + sx, cy * CELL + MARGIN + sy) / cellMean[slab.cell];
      // 顆粒：來源紋理 + 細碎斑點（花崗岩的黑白雲母點）
      const speck = tfbm(x, y, 1024, slab.seed % 977, 2);
      const grain = (0.42 + 0.58 * lum) * (0.9 + speck * 0.2) * (speck > 0.8 ? 1.15 : 1);
      col = slab.col.map((c) => c * grain);
      // 污漬、水漬：中頻、淡
      const stain = smooth(0.5, 0.8, tfbm(x + slab.seed, y, 32, 23, 4));
      col = col.map((c) => c * (1 - stain * 0.14));
      // 磨亮：顏色略淺、略降飽和
      const pol = slab.polish * (0.6 + 0.4 * tfbm(x, y, 32, 29, 3));
      col = col.map((c) => mix(c, (col[0] + col[1] + col[2]) / 3 + 10, pol * 0.35));
      // 邊緣積灰：靠縫的一圈偏暗偏褐
      const edgeDirt = (1 - smooth(0, 22, e)) * (0.55 + tfbm(x, y, 128, 31, 2) * 0.45);
      col = col.map((c, k) => mix(c, [52, 47, 40][k], edgeDirt * 0.55));
      // 青苔從縫爬上石面一點點
      col = col.map((c, k) => mix(c, [44, 54, 32][k], moss * (1 - smooth(0, 9, e)) * 0.6));
      // 地衣斑點（少數石板）
      if (slab.lichen) {
        const sp = smooth(0.72, 0.8, tfbm(x, y, 512, slab.seed % 997, 2)) * smooth(0.45, 0.65, tfbm(x, y, 32, 37, 2));
        col = col.map((c, k) => mix(c, [128, 130, 118][k], sp * 0.35));
      }
      // 高度：每塊的高低與傾斜 + 邊緣倒圓（磨圓）+ 顆粒起伏
      const fx = (lx - w / 2) / PPM;
      const fy = (ly - h / 2) / PPM;
      hgt = slab.lift + fx * slab.tiltX + fy * slab.tiltY;
      const r = slab.round * (0.7 + tfbm(x, y, 128, 41, 2) * 0.6);
      const bevel = 1 - smooth(0, r, e);
      hgt -= 0.007 * bevel * bevel;
      // 顆粒起伏很淺：太深會在低角度陽光下拉出一條條像木紋的高光
      hgt += (lum - 1) * 0.0004;
      // 缺角崩邊：靠邊、雜訊高處削去一塊，露出較淺的新石面
      const chipN = tfbm(x, y, 64, slab.seed % 991, 3);
      const chip = smooth(0.66, 0.7, chipN) * (1 - smooth(6, 26, e));
      hgt -= chip * 0.005;
      col = col.map((c) => mix(c, c * 1.12 + 6, chip * 0.6));
      rough = mix(0.8, 0.56, pol) + (lum - 1) * 0.08 + edgeDirt * 0.08;
      ao = mix(0.72, 1, smooth(0, 14, e)) * (1 - chip * 0.12);
      // 裂紋
      if (slab.crack) {
        const d = distToPolyline(lx, ly, slab.crack);
        if (d < 4) {
          // 裂縫本身很細，兩側崩口略淺
          const k = 1 - smooth(0.4, 1.8, d);
          const rim = (1 - smooth(1.8, 4, d)) * (1 - k);
          hgt -= k * 0.004 + rim * 0.0008;
          col = col.map((c) => mix(c, 34, k * 0.7) * (1 + rim * 0.06));
          ao *= 1 - k * 0.4;
          rough = mix(rough, 0.95, k);
        }
      }
    }
    height[i] = hgt;
    albedo[o] = col[0];
    albedo[o + 1] = col[1];
    albedo[o + 2] = col[2];
    albedo[o + 3] = 255;
    arm[o] = clamp01(ao) * 255;
    arm[o + 1] = clamp01(rough) * 255;
    arm[o + 2] = 0;
    arm[o + 3] = 255;
  }
}

// 法線：由高度場（環繞取樣，可平鋪）求梯度
const normal = new Uint8ClampedArray(S * S * 4);
const H = (x, y) => height[mod(y, S) * S + mod(x, S)];
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const dhdu = ((H(x + 1, y) - H(x - 1, y)) * PPM) / 2;
    const dhdv = ((H(x, y + 1) - H(x, y - 1)) * PPM) / 2;
    const nx = -dhdu;
    const ny = -dhdv;
    const l = Math.hypot(nx, ny, 1);
    const o = (y * S + x) * 4;
    normal[o] = (nx / l * 0.5 + 0.5) * 255;
    normal[o + 1] = (ny / l * 0.5 + 0.5) * 255;
    normal[o + 2] = (1 / l * 0.5 + 0.5) * 255;
    normal[o + 3] = 255;
  }
}
console.log(`石板 ${rows.reduce((n, r) => n + r.slabs.length, 0)} 塊、${rows.length} 列；生成 ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ───────────────────────── 輸出 ─────────────────────────

const PROFILES = {
  albedo: { isUASTC: false, isPerceptual: true, isSetKTX2SRGBTransferFunc: true, qualityLevel: 230, compressionLevel: 2 },
  arm: { isUASTC: false, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, qualityLevel: 200, compressionLevel: 2 },
  normal: { isUASTC: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, isNormalMap: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: 1.0 },
};
const imageDecoder = async (b) => {
  const { data, info } = await sharp(Buffer.from(b)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
};
await mkdir(OUT, { recursive: true });
if (SAVE_PNG) await mkdir(PREVIEW, { recursive: true });
for (const [kind, data] of /** @type {const} */ ([['albedo', albedo], ['normal', normal], ['arm', arm]])) {
  const png = await sharp(Buffer.from(data.buffer), { raw: { width: S, height: S, channels: 4 } }).png().toBuffer();
  if (SAVE_PNG) await writeFile(join(PREVIEW, `paving_${kind}.png`), png);
  const t1 = Date.now();
  const ktx = await encodeToKTX2(new Uint8Array(png), { imageDecoder, generateMipmap: true, ...PROFILES[kind] });
  await writeFile(join(OUT, `paving_${kind}.ktx2`), ktx);
  console.log(`paving_${kind}.ktx2  ${(ktx.length / 1024).toFixed(0)} KB  ${((Date.now() - t1) / 1000).toFixed(1)}s`);
}
