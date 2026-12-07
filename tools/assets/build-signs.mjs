// 烘焙招牌與佈料貼圖（排版見 src/data/signage.json）：
//  1. signs：匾額、豎招牌、石門額 → albedo（sRGB）+ normal（UASTC）+ arm（R=AO、G=粗糙度、B=金屬度）
//  2. cloth：酒旗、對聯、福字、晾曬衣物、攤檔布篷 → albedo + alpha（裁切輪廓）
// 字體只在建置時使用（tools/assets/fetch-fonts.mjs 下載，OFL），遊戲只帶烘焙好的貼圖。
// 所有紋理（木紋、漆面裂紋、金箔磨損、石材、布紋、藍印花布圖案）皆以程序產生。
// 用法：node tools/assets/build-signs.mjs [--png]（--png 另存預覽圖到 assets-src/generated/）
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'public', 'assets', 'tex');
const PREVIEW = join(ROOT, 'assets-src', 'generated');
const SAVE_PNG = process.argv.includes('--png');
const LAYOUT = JSON.parse(await readFile(join(ROOT, 'src', 'data', 'signage.json'), 'utf8'));

// ───────────────────────── 字體 ─────────────────────────

const FONT_KAI = { family: 'WenKaiTC', file: join(ROOT, 'assets-src', 'fonts', 'lxgwwenkaitc', 'LXGWWenKaiTC-Bold.ttf') };
const FONT_BRUSH = { family: 'MaShanZheng', file: join(ROOT, 'assets-src', 'fonts', 'mashanzheng', 'MaShanZheng-Regular.ttf') };

/**
 * 讀 TrueType 的 cmap 表，回傳「字體是否有這個字」的查詢函數。
 * 缺字時 canvas 會悄悄改用系統字體，烘出來的字就不一致了，所以建置時先檢查、缺字直接報錯。
 */
function glyphChecker(buf) {
  const u16 = (o) => buf.readUInt16BE(o);
  const u32 = (o) => buf.readUInt32BE(o);
  const numTables = u16(4);
  let cmap = -1;
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (buf.toString('latin1', rec, rec + 4) === 'cmap') cmap = u32(rec + 8);
  }
  if (cmap < 0) throw new Error('字體沒有 cmap 表');
  const n = u16(cmap + 2);
  let f12 = -1;
  let f4 = -1;
  for (let i = 0; i < n; i++) {
    const rec = cmap + 4 + i * 8;
    const pid = u16(rec);
    const eid = u16(rec + 2);
    const off = cmap + u32(rec + 4);
    const fmt = u16(off);
    if (pid === 3 && eid === 10 && fmt === 12) f12 = off;
    if (pid === 3 && eid === 1 && fmt === 4) f4 = off;
  }
  if (f12 >= 0) {
    const groups = u32(f12 + 12);
    return (cp) => {
      for (let g = 0; g < groups; g++) {
        const o = f12 + 16 + g * 12;
        if (cp >= u32(o) && cp <= u32(o + 4)) return true;
      }
      return false;
    };
  }
  if (f4 >= 0) {
    const segX2 = u16(f4 + 6);
    const ends = f4 + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    return (cp) => {
      for (let s = 0; s < segX2 / 2; s++) {
        const end = u16(ends + s * 2);
        if (cp > end) continue;
        const start = u16(starts + s * 2);
        if (cp < start) return false;
        const ro = u16(ranges + s * 2);
        if (ro === 0) return ((cp + u16(deltas + s * 2)) & 0xffff) !== 0;
        const gi = u16(ranges + s * 2 + ro + (cp - start) * 2);
        return gi !== 0;
      }
      return false;
    };
  }
  throw new Error('字體沒有可用的 Unicode cmap（格式 4 或 12）');
}

async function loadFont(font, texts) {
  const buf = await readFile(font.file).catch(() => {
    throw new Error(`找不到字體 ${font.file}：先執行 node tools/assets/fetch-fonts.mjs`);
  });
  const has = glyphChecker(buf);
  const missing = [...new Set(texts.join(''))].filter((ch) => !has(ch.codePointAt(0)));
  if (missing.length) throw new Error(`${font.family} 缺字：${missing.join('')}`);
  if (!GlobalFonts.registerFromPath(font.file, font.family)) throw new Error(`無法註冊字體 ${font.family}`);
}

// ───────────────────────── 雜訊 ─────────────────────────

function hash2(x, y, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, seed, oct = 4) {
  let s = 0;
  let amp = 0.5;
  let f = 1;
  let n = 0;
  for (let i = 0; i < oct; i++) {
    s += amp * vnoise(x * f, y * f, seed + i * 17);
    n += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / n;
}
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

/**
 * 漆面裂紋（斷紋）：Voronoi 邊界。回傳 0..1（1 = 裂縫中心）。
 * 以 3×3 鄰格找最近與次近的特徵點，兩距離差小於 width 處為裂縫。
 */
function crackle(x, y, cell, width, seed) {
  const cx = Math.floor(x / cell);
  const cy = Math.floor(y / cell);
  let d1 = 1e9;
  let d2 = 1e9;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const gx = cx + i;
      const gy = cy + j;
      const px = (gx + hash2(gx, gy, seed)) * cell;
      const py = (gy + hash2(gx, gy, seed + 1)) * cell;
      const d = Math.hypot(x - px, y - py);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) d2 = d;
    }
  }
  return 1 - smooth(0, width, d2 - d1);
}

/** 可分離的方框模糊（兩次 ≈ 高斯），邊界夾取 */
function blur(src, w, h, r) {
  if (r < 1) return Float32Array.from(src);
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const pass = (a, b, horizontal) => {
    const len = horizontal ? w : h;
    const lines = horizontal ? h : w;
    for (let l = 0; l < lines; l++) {
      let acc = 0;
      const at = (k) => {
        const kk = Math.min(len - 1, Math.max(0, k));
        return horizontal ? a[l * w + kk] : a[kk * w + l];
      };
      for (let k = -r; k <= r; k++) acc += at(k);
      for (let k = 0; k < len; k++) {
        const o = horizontal ? l * w + k : k * w + l;
        b[o] = acc / (2 * r + 1);
        acc += at(k + r + 1) - at(k - r);
      }
    }
  };
  pass(src, tmp, true);
  pass(tmp, out, false);
  pass(out, tmp, true);
  pass(tmp, out, false);
  return out;
}

// ───────────────────────── 文字遮罩 ─────────────────────────

/**
 * 在 w×h 的區域內畫字，回傳 0..1 遮罩。glyphs：[{ ch, x, y, size, font, rot? }]，(x, y) 為字的墨跡中心。
 * 以 actualBoundingBox 置中，楷書每字大小不一，這樣視覺上才居中。
 */
function textMask(w, h, glyphs) {
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  for (const gl of glyphs) {
    g.save();
    g.font = `${gl.size}px ${gl.font.family}`;
    const m = g.measureText(gl.ch);
    const inkW = m.actualBoundingBoxRight + m.actualBoundingBoxLeft;
    const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    g.translate(gl.x, gl.y);
    if (gl.rot) g.rotate(gl.rot);
    g.fillText(gl.ch, -inkW / 2 + m.actualBoundingBoxLeft, inkH / 2 - m.actualBoundingBoxDescent);
    g.restore();
  }
  const d = g.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = d[i * 4 + 3] / 255;
  return out;
}

/** 字的墨跡高度（px），用來把不同字縮到相近的視覺大小 */
function inkSize(ch, font, size) {
  const c = createCanvas(8, 8);
  const g = c.getContext('2d');
  g.font = `${size}px ${font.family}`;
  const m = g.measureText(ch);
  return Math.max(m.actualBoundingBoxRight + m.actualBoundingBoxLeft, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
}

/** 讓每個字的墨跡最長邊約為 target px */
function glyphFor(ch, font, target, x, y, rot = 0) {
  const probe = 200;
  const size = (probe * target) / Math.max(1, inkSize(ch, font, probe));
  return { ch, x, y, size, font, rot };
}

// ───────────────────────── 圖集 ─────────────────────────

class Atlas {
  constructor(size, withPbr) {
    this.size = size;
    this.albedo = new Uint8ClampedArray(size * size * 4);
    if (withPbr) {
      this.normal = new Uint8ClampedArray(size * size * 4);
      this.arm = new Uint8ClampedArray(size * size * 4);
      for (let i = 0; i < size * size; i++) {
        this.normal.set([128, 128, 255, 255], i * 4);
        this.arm.set([255, 230, 0, 255], i * 4);
      }
    }
  }
}

/** 一個圖塊的工作區：顏色 0..1（sRGB）、alpha、高度（公尺）、粗糙度、金屬度 */
function makeTile(w, h) {
  return {
    w, h,
    r: new Float32Array(w * h), g: new Float32Array(w * h), b: new Float32Array(w * h),
    a: new Float32Array(w * h).fill(1),
    hgt: new Float32Array(w * h),
    rough: new Float32Array(w * h).fill(0.6),
    metal: new Float32Array(w * h),
  };
}
const setRGB = (t, i, c) => {
  t.r[i] = c[0];
  t.g[i] = c[1];
  t.b[i] = c[2];
};

/**
 * 寫入圖集。px：每像素多少公尺（換算法線斜率）。
 * 法線：高度場的中央差分，綠色 = +v 方向（v 隨像素 y 往下增加，與 KTX2 不翻轉的 UV 一致）。
 * AO：模糊高度與原高度差（凹處變暗）。
 */
function commit(atlas, rect, t, px) {
  const [x0, y0] = rect;
  const { w, h } = t;
  const S = atlas.size;
  const hb = atlas.normal ? blur(t.hgt, w, h, 5) : null;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = ((y0 + y) * S + (x0 + x)) * 4;
      atlas.albedo[o] = Math.round(clamp01(t.r[i]) * 255);
      atlas.albedo[o + 1] = Math.round(clamp01(t.g[i]) * 255);
      atlas.albedo[o + 2] = Math.round(clamp01(t.b[i]) * 255);
      atlas.albedo[o + 3] = Math.round(clamp01(t.a[i]) * 255);
      if (!atlas.normal || !hb) continue;
      const H = (xx, yy) => t.hgt[Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))];
      const dx = (H(x + 1, y) - H(x - 1, y)) / (2 * px);
      const dy = (H(x, y + 1) - H(x, y - 1)) / (2 * px);
      const l = Math.hypot(dx, dy, 1);
      atlas.normal[o] = Math.round((-dx / l * 0.5 + 0.5) * 255);
      atlas.normal[o + 1] = Math.round((-dy / l * 0.5 + 0.5) * 255);
      atlas.normal[o + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
      atlas.normal[o + 3] = 255;
      const ao = clamp01(1 - Math.max(0, hb[i] - t.hgt[i]) / 0.004);
      atlas.arm[o] = Math.round((0.35 + 0.65 * ao) * 255);
      atlas.arm[o + 1] = Math.round(clamp01(t.rough[i]) * 255);
      atlas.arm[o + 2] = Math.round(clamp01(t.metal[i]) * 255);
      atlas.arm[o + 3] = 255;
    }
  }
}

// ───────────────────────── 材質配方 ─────────────────────────

const C = (r, g, b) => [r / 255, g / 255, b / 255];

/** 木紋：沿 along 軸的長條紋理 + 年輪起伏。x、y 為像素，scale 為每像素公尺 */
function woodGrain(x, y, seed, vertical, dark, light) {
  const a = vertical ? y : x;
  const b = vertical ? x : y;
  const warp = fbm(a * 0.003, b * 0.015, seed) * 3.2;
  const ring = 0.5 + 0.5 * Math.sin((b * 0.12 + warp * 2.0) * 2.1);
  const fine = vnoise(a * 0.05, b * 1.3, seed + 3);
  const t = clamp01(ring * 0.55 + fine * 0.35 + fbm(a * 0.01, b * 0.05, seed + 9) * 0.25);
  return mix3(dark, light, t);
}

/** 漆色（匾額底色）＋ 字色 */
const PLAQUE_STYLES = {
  // 黑漆金字：最常見的老字號匾額
  black: { base: C(26, 21, 19), text: 'gold', frame: C(30, 24, 21), line: 'gold' },
  // 石綠底金字
  green: { base: C(34, 64, 54), text: 'gold', frame: C(28, 22, 18), line: 'gold' },
  // 朱漆金字
  red: { base: C(112, 30, 22), text: 'gold', frame: C(36, 22, 18), line: 'gold' },
  // 原木刻字填黑
  wood: { base: null, text: 'black', frame: C(48, 30, 20), line: 'none' },
  // 白粉底黑字（豎招）
  white: { base: C(214, 206, 186), text: 'ink', frame: C(40, 28, 22), line: 'none' },
  // 石刻門額
  stone: { base: null, text: 'carve', frame: null, line: 'groove' },
};

const GOLD = C(214, 168, 88);
const GOLD_DARK = C(150, 104, 44);

/**
 * 匾額／豎招牌。vertical：豎招（字由上而下）。spec：{ text, style, note? }。
 * 結構：外框（凸起、四邊倒角）→ 框內細金線或刻線 → 漆面（斷紋、磨損露木）→ 字（金字凸起／刻字填黑／石刻）。
 */
function paintBoard(rect, spec, vertical, seed) {
  const [, , w, h] = rect;
  const t = makeTile(w, h);
  const st = PLAQUE_STYLES[spec.style];
  if (!st) throw new Error(`未知匾額樣式 ${spec.style}`);
  const short = Math.min(w, h);
  const B = Math.round(short * (vertical ? 0.1 : 0.085)); // 外框寬
  const stone = spec.style === 'stone';

  // ── 字的排版 ──
  const chars = [...spec.text];
  const n = chars.length;
  const noteW = spec.note && !vertical ? Math.round(h * 0.34) : 0;
  const glyphs = [];
  if (vertical) {
    const cell = (h - 2 * B - 24) / n;
    const target = Math.min(cell * 0.8, (w - 2 * B) * 0.84);
    chars.forEach((ch, i) => glyphs.push(glyphFor(ch, FONT_KAI, target, w / 2, B + 12 + cell * (i + 0.5))));
  } else {
    // 橫匾由右至左書寫
    const left = B + 16 + noteW;
    const right = w - B - 16;
    const cell = (right - left) / n;
    const target = Math.min(cell * 0.8, (h - 2 * B) * 0.74);
    chars.forEach((ch, i) => glyphs.push(glyphFor(ch, FONT_KAI, target, right - cell * (i + 0.5), h / 2 + 2)));
  }
  const mask = textMask(w, h, glyphs);
  const soft = blur(mask, w, h, stone ? 2 : 3);

  // ── 落款（小字直書）與印章：在匾額左端 ──
  let noteMask = null;
  let sealMask = null;
  let sealChar = null;
  if (spec.note && !vertical) {
    const nc = [...spec.note];
    const nsz = Math.min(30, (h - 2 * B - 70) / nc.length);
    const nx = B + 16 + noteW * 0.5;
    noteMask = textMask(w, h, nc.map((ch, i) => glyphFor(ch, FONT_KAI, nsz * 0.86, nx, B + 18 + nsz * (i + 0.5))));
    const sy = B + 18 + nsz * nc.length + 26;
    const ss = 34;
    sealMask = new Float32Array(w * h);
    for (let y = Math.round(sy - ss / 2); y < sy + ss / 2; y++) {
      for (let x = Math.round(nx - ss / 2); x < nx + ss / 2; x++) {
        const edge = Math.min(x - (nx - ss / 2), nx + ss / 2 - x, y - (sy - ss / 2), sy + ss / 2 - y);
        sealMask[y * w + x] = smooth(0, 2.5, edge + (vnoise(x * 0.4, y * 0.4, seed) - 0.5) * 3);
      }
    }
    sealChar = textMask(w, h, [glyphFor('記', FONT_KAI, ss * 0.7, nx, sy)]);
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const dEdge = Math.min(x, y, w - 1 - x, h - 1 - y);
      const inFrame = dEdge < B;
      let col;
      let hgt = 0;
      let rough = 0.4;
      let metal = 0;

      if (stone) {
        // 花崗岩：顆粒 + 斑駁 + 苔痕，邊緣一圈刻線
        const grain = hash2(x, y, seed) * 0.5 + vnoise(x * 0.3, y * 0.3, seed + 1) * 0.5;
        const blot = fbm(x * 0.012, y * 0.012, seed + 2);
        col = mix3(C(112, 110, 104), C(150, 147, 140), grain * 0.7 + blot * 0.3);
        const moss = smooth(0.55, 0.75, fbm(x * 0.02, y * 0.02, seed + 5)) * (1 - smooth(0, 40, dEdge)) * 0.8;
        col = mix3(col, C(84, 92, 62), moss);
        col = mix3(col, C(70, 66, 60), smooth(0.6, 0.8, fbm(x * 0.03, y * 0.004, seed + 7)) * 0.35); // 雨痕
        rough = 0.85;
        hgt = (grain - 0.5) * 0.0006;
        const groove = Math.exp(-(((dEdge - B * 0.55) / 2.2) ** 2));
        hgt -= groove * 0.0025;
        col = mix3(col, C(70, 68, 64), groove * 0.6);
      } else {
        // 漆面或原木
        const woodCol = woodGrain(x, y, seed, vertical, C(70, 44, 26), C(128, 86, 52));
        // 磨損露木：只在少數地方、邊緣稍多（手摸、雨打）
        const wear = smooth(0.72, 0.8, fbm(x * 0.012, y * 0.03, seed + 11) + (1 - smooth(0, 14, dEdge)) * 0.12);
        if (st.base) {
          let lac = st.base.map((c) => c * (0.88 + 0.24 * fbm(x * 0.02, y * 0.02, seed + 4)));
          // 斷紋：老漆面的細裂，只在部分區域明顯；白粉底的裂格較大
          const cell = spec.style === 'white' ? 40 : 30;
          const crack = crackle(x, y, cell, 1.1, seed + 21) * smooth(0.45, 0.7, fbm(x * 0.008, y * 0.008, seed + 6));
          lac = mix3(lac, lac.map((c) => c * 0.68), crack);
          col = mix3(lac, woodCol, wear * 0.85);
          rough = mix(0.32, 0.7, Math.max(wear, crack * 0.6));
          hgt = -crack * 0.0003 - wear * 0.0004;
        } else {
          col = woodCol;
          rough = 0.62;
          hgt = (vnoise(vertical ? x * 1.3 : x * 0.05, vertical ? y * 0.05 : y * 1.3, seed + 3) - 0.5) * 0.0004;
        }
        if (inFrame) {
          // 外框：凸起 8mm，外緣與內緣倒角；漆色較深
          const fh = 0.008 * smooth(0, 5, dEdge) * (1 - smooth(B - 6, B, dEdge));
          hgt = Math.max(hgt, fh);
          const fcol = st.frame.map((c) => c * (0.85 + 0.3 * fbm(x * 0.03, y * 0.03, seed + 8)));
          col = mix3(fcol, woodCol, wear * 0.45);
          rough = mix(0.38, 0.7, wear);
        } else if (st.line === 'gold') {
          // 框內一圈細金線
          const line = Math.exp(-(((dEdge - B - 7) / 1.6) ** 2));
          const worn = smooth(0.55, 0.7, fbm(x * 0.05, y * 0.05, seed + 13));
          col = mix3(col, GOLD, line * (1 - worn));
          metal = Math.max(metal, line * (1 - worn));
          rough = mix(rough, 0.35, line);
        }
      }

      // ── 字 ──
      const m = mask[i];
      const s = soft[i];
      if (st.text === 'gold') {
        // 金字：凸起 3mm（圓潤邊緣），金箔局部剝落、凹處積灰
        const relief = smooth(0.05, 0.85, s);
        hgt += relief * 0.003;
        const flake = smooth(0.66, 0.76, fbm(x * 0.06, y * 0.06, seed + 31));
        const gold = mix3(GOLD_DARK, GOLD, 0.6 + 0.4 * fbm(x * 0.05, y * 0.05, seed + 33));
        const g2 = mix3(gold, col.map((c) => c * 0.8), flake * 0.8);
        col = mix3(col, g2, m);
        metal = mix(metal, 1 - flake * 0.8, m);
        rough = mix(rough, 0.3 + flake * 0.3, m);
      } else if (st.text === 'black') {
        // 刻字填黑漆：凹 2.5mm
        hgt -= smooth(0.05, 0.85, s) * 0.0025;
        col = mix3(col, C(18, 14, 12), m);
        rough = mix(rough, 0.35, m);
      } else if (st.text === 'ink') {
        // 白粉底上直接寫黑字（豎招），墨色略不均
        const ink = 0.85 + 0.15 * fbm(x * 0.08, y * 0.08, seed + 41);
        col = mix3(col, C(20, 17, 15).map((c) => c / ink), m);
        rough = mix(rough, 0.5, m);
      } else if (st.text === 'carve') {
        // 石刻：凹 4mm，字口內積灰較暗
        hgt -= smooth(0.05, 0.9, s) * 0.004;
        col = mix3(col, col.map((c) => c * 0.55), smooth(0.2, 0.9, s));
      }

      if (noteMask && sealMask && sealChar) {
        const nm = noteMask[i];
        if (st.text === 'gold') {
          col = mix3(col, GOLD, nm * 0.9);
          metal = mix(metal, 0.9, nm);
        } else {
          col = mix3(col, C(20, 16, 14), nm);
        }
        hgt += st.text === 'gold' ? nm * 0.001 : -nm * 0.001;
        // 印章：朱紅方印，字為白文（露出底色）
        const sm = sealMask[i] * (1 - sealChar[i]);
        col = mix3(col, C(170, 38, 28), sm * 0.92);
        metal = mix(metal, 0, sealMask[i]);
        rough = mix(rough, 0.5, sm);
      }

      setRGB(t, i, col);
      t.hgt[i] = hgt;
      t.rough[i] = rough;
      t.metal[i] = metal;
    }
  }
  return t;
}

// ───────────────────────── 布料 ─────────────────────────

/** 布紋：經緯線的細微明暗 + 污漬 + 日曬褪色（上方褪得多） */
function clothBase(x, y, w, h, base, seed, fade = 0.15) {
  const weave = 1 + 0.05 * Math.sin(x * Math.PI * 0.9) * Math.sin(y * Math.PI * 0.9) + (hash2(x, y, seed) - 0.5) * 0.06;
  const mottle = 0.88 + 0.24 * fbm(x * 0.012, y * 0.012, seed + 1);
  const stain = smooth(0.62, 0.8, fbm(x * 0.01, y * 0.01, seed + 2)) * 0.25;
  let c = base.map((v) => v * weave * mottle * (1 - stain));
  const sun = fade * (1 - y / h) * (0.6 + 0.4 * fbm(x * 0.02, y * 0.005, seed + 3));
  c = mix3(c, [0.78, 0.74, 0.66], sun);
  return c;
}

/** 犬牙邊：沿邊帶的三角齒。d：離外緣的距離，s：沿邊的位置；回傳 1 = 在齒內 */
function tooth(s, d, band, period) {
  if (d >= band) return 0;
  const f = Math.abs(((s / period) % 1 + 1) % 1 - 0.5) * 2; // 0 在齒尖中線
  return f < 1 - d / band ? 1 : 0;
}

/** 酒旗／茶旗：左緣（貼旗桿）與上緣（橫桿套）是直邊，右緣與下緣為犬牙邊 */
const BANNER_STYLES = {
  cream: { cloth: C(222, 208, 176), teeth: C(150, 38, 30), ink: C(22, 18, 16), hem: C(120, 34, 26) },
  indigo: { cloth: C(36, 52, 88), teeth: C(214, 206, 186), ink: C(222, 216, 198), hem: C(24, 32, 54) },
  ochre: { cloth: C(192, 154, 86), teeth: C(60, 40, 28), ink: C(30, 22, 16), hem: C(90, 62, 34) },
};

function paintBanner(rect, spec, seed) {
  const [, , w, h] = rect;
  const t = makeTile(w, h);
  const st = BANNER_STYLES[spec.style];
  const band = 34;
  const period = 40;
  const hem = 46;
  const fieldW = w - band;
  const fieldH = h - band;
  const g = glyphFor(spec.text, FONT_BRUSH, fieldW * 0.78, fieldW / 2 + 4, hem + (fieldH - hem) * 0.46);
  const mask = textMask(w, h, [g]);
  const soft = blur(mask, w, h, 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let col = clothBase(x, y, w, h, st.cloth, seed, 0.2);
      let a = 1;
      const inRightBand = x >= fieldW;
      const inBottomBand = y >= fieldH;
      if (inRightBand || inBottomBand) {
        // 犬牙：右緣齒沿 y、下緣齒沿 x；角落兩者取大
        const tr = inRightBand ? tooth(y, x - fieldW, band, period) : 0;
        const tb = inBottomBand ? tooth(x, y - fieldH, band, period) : 0;
        const on = Math.max(tr, tb);
        a = on;
        col = clothBase(x, y, w, h, st.teeth, seed + 5, 0.15);
      }
      // 上緣套管（橫桿穿過）：深色布條 + 一行縫線
      if (y < hem) {
        col = clothBase(x, y, w, h, st.hem, seed + 7, 0.1);
        if (Math.abs(y - (hem - 6)) < 1.2 && (x % 14) < 8) col = col.map((c) => c * 1.5);
      }
      // 墨字：邊緣以雜訊打散（布吸墨），內部偶有飛白
      const edgeN = (fbm(x * 0.15, y * 0.15, seed + 9) - 0.5) * 0.5;
      const ink = smooth(0.42, 0.58, soft[i] + edgeN) * (1 - smooth(0.7, 0.85, fbm(x * 0.03, y * 0.3, seed + 11)) * 0.5);
      col = mix3(col, st.ink, ink * 0.95);
      // 自由端（右、下）磨損：alpha 雜訊
      const fray = Math.min(w - 1 - x, h - 1 - y);
      if (fray < 6) a *= smooth(0.2, 0.6, hash2(x, y, seed + 13) + fray / 8);
      t.a[i] = a;
      setRGB(t, i, col);
    }
  }
  return t;
}

/** 紅紙（對聯、福字）：紙纖維、日曬雨淋褪成粉紅、灑金點、邊緣破損 */
function redPaper(x, y, w, h, seed) {
  const fiber = 1 + (hash2(x, y, seed) - 0.5) * 0.08 + (vnoise(x * 0.5, y * 0.08, seed + 1) - 0.5) * 0.08;
  let c = C(160, 32, 26).map((v) => v * fiber);
  const fade = smooth(0.35, 0.8, fbm(x * 0.01, y * 0.004, seed + 2)) * 0.55 + smooth(0.5, 0.9, fbm(x * 0.06, y * 0.006, seed + 3)) * 0.3;
  c = mix3(c, C(196, 120, 104), clamp01(fade));
  if (hash2(x >> 2, y >> 2, seed + 4) > 0.985) c = mix3(c, C(214, 170, 90), 0.8);
  return c;
}

function paintCoupletStrip(rect, text, seed, horizontal) {
  const [, , w, h] = rect;
  const t = makeTile(w, h);
  const chars = [...text];
  const glyphs = horizontal
    ? chars.map((ch, i) => glyphFor(ch, FONT_KAI, h * 0.62, w - (w / chars.length) * (i + 0.5), h / 2))
    : chars.map((ch, i) => glyphFor(ch, FONT_KAI, w * 0.7, w / 2, 24 + ((h - 48) / chars.length) * (i + 0.5)));
  const mask = textMask(w, h, glyphs);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let col = redPaper(x, y, w, h, seed);
      const ink = mask[i] * (0.85 + 0.15 * fbm(x * 0.1, y * 0.1, seed + 5));
      col = mix3(col, C(24, 14, 12), ink);
      // 破損：邊緣不規則、偶有一角撕去
      const d = Math.min(x, y, w - 1 - x, h - 1 - y);
      let a = smooth(0, 3, d + (fbm(x * 0.08, y * 0.08, seed + 6) - 0.5) * 8);
      const corner = (x + (h - 1 - y)) < 36 + fbm(x * 0.1, y * 0.1, seed + 7) * 20 ? 0 : 1;
      if (hash2(seed, 1, 9) > 0.5) a *= corner;
      t.a[i] = a;
      setRGB(t, i, col);
    }
  }
  return t;
}

function paintFu(rect, text, seed) {
  const [, , w, h] = rect;
  const t = makeTile(w, h);
  const mask = textMask(w, h, [glyphFor(text, FONT_KAI, w * 0.5, w / 2, h / 2)]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const d = w / 2 - 4 - (Math.abs(x - w / 2) + Math.abs(y - h / 2)); // 菱形
      t.a[i] = smooth(0, 2.5, d + (fbm(x * 0.1, y * 0.1, seed) - 0.5) * 5);
      setRGB(t, i, mix3(redPaper(x, y, w, h, seed), C(24, 14, 12), mask[i] * 0.95));
    }
  }
  return t;
}

/**
 * 藍印花布：鏤空版印的白色圖案只能由小點、短線組成（版不能有孤島）。
 * printBlue：藍底白花（花團 + 點狀卷草 + 邊框點列）；printWhite：白底藍花（冰裂紋 + 梅花）。
 */
function paintIndigo(rect, kind, seed) {
  const [, , w, h] = rect;
  const t = makeTile(w, h);
  const pat = new Float32Array(w * h);
  const dot = (cx, cy, rx, ry, rot = 0) => {
    const r = Math.max(rx, ry) + 2;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const dx = x - cx;
        const dy = y - cy;
        const u = (dx * c + dy * s) / rx;
        const v = (-dx * s + dy * c) / ry;
        const d = Math.hypot(u, v);
        pat[y * w + x] = Math.max(pat[y * w + x], 1 - smooth(0.8, 1.1, d));
      }
    }
  };
  if (kind === 'printBlue') {
    // 花團：中心小點圈 + 八瓣（每瓣三點，由內往外漸大）
    const flower = (cx, cy, R) => {
      for (let k = 0; k < 6; k++) dot(cx + Math.cos((k / 6) * Math.PI * 2) * R * 0.22, cy + Math.sin((k / 6) * Math.PI * 2) * R * 0.22, R * 0.05, R * 0.05);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        for (let j = 0; j < 3; j++) {
          const rr = R * (0.42 + j * 0.2);
          dot(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, R * (0.05 + j * 0.025), R * (0.1 + j * 0.03), a + Math.PI / 2);
        }
      }
    };
    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        const off = gy % 2 ? 64 : 0;
        flower(64 + gx * 128 + off, 64 + gy * 128, 46);
        // 花與花之間的四點小花
        const sx = 128 + gx * 128 + off;
        const sy = 128 + gy * 128;
        for (let k = 0; k < 4; k++) dot(sx + Math.cos(k * Math.PI / 2) * 9, sy + Math.sin(k * Math.PI / 2) * 9, 4, 4);
      }
    }
    // 邊框：兩列點 + 一條斷續線
    for (let k = 8; k < w - 8; k += 14) {
      for (const yy of [12, h - 12]) dot(k, yy, 3.2, 3.2);
      for (const xx of [12, w - 12]) dot(xx, k, 3.2, 3.2);
    }
  } else {
    // 冰裂紋：Voronoi 邊（斷續）＋ 散落梅花（五瓣）
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const cr = crackle(x, y, 90, 3.2, seed + 50);
        const gap = vnoise(x * 0.12, y * 0.12, seed + 51) > 0.3 ? 1 : 0;
        pat[y * w + x] = Math.max(pat[y * w + x], cr * gap);
      }
    }
    for (let k = 0; k < 22; k++) {
      const cx = hash2(k, 1, seed) * w;
      const cy = hash2(k, 2, seed) * h;
      const R = 14 + hash2(k, 3, seed) * 10;
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * Math.PI * 2 + hash2(k, 4, seed);
        dot(cx + Math.cos(a) * R * 0.55, cy + Math.sin(a) * R * 0.55, R * 0.42, R * 0.42);
      }
      dot(cx, cy, R * 0.16, R * 0.16);
    }
  }
  const soft = blur(pat, w, h, 1);
  const blue = C(30, 46, 90);
  const white = C(222, 222, 212);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // 染料滲入：圖案邊緣帶淡藍
      const p = soft[i];
      const ground = kind === 'printBlue' ? blue : white;
      const motif = kind === 'printBlue' ? mix3(white, C(170, 186, 206), 1 - p) : blue;
      let col = mix3(ground, motif, smooth(0.25, 0.75, p));
      col = clothBase(x, y, w, h, col, seed + 60, 0.12);
      // 摺痕：曬前摺疊留下的橫線
      for (const fy of [h / 4, h / 2, (3 * h) / 4]) col = col.map((c) => c * (1 - 0.12 * Math.exp(-(((y - fy) / 1.5) ** 2))));
      const d = Math.min(x, y, w - 1 - x, h - 1 - y);
      t.a[i] = smooth(0, 1.5, d + (hash2(x, y, seed + 61) - 0.5) * 2);
      setRGB(t, i, col);
    }
  }
  return t;
}

/**
 * 晾曬衣物：竹竿穿過袖管（衫）或褲頭（褲）。上緣 = 竹竿位置。
 * 輪廓以 Path2D 畫成遮罩，再上布紋、垂墜摺紋（自竿往下的縱向明暗）、褪色。
 */
function paintGarment(rect, spec, seed) {
  const [, , w, h] = rect;
  const t = makeTile(w, h);
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  const seams = createCanvas(w, h);
  const sg = seams.getContext('2d');
  sg.strokeStyle = '#fff';
  sg.lineWidth = 2.5;
  if (spec.kind === 'shirt') {
    // 對襟／大襟短衫：兩袖平伸穿在竿上，衣身下垂，下擺兩側開衩
    g.beginPath();
    g.moveTo(14, 22);
    g.lineTo(w - 14, 22);
    g.lineTo(w - 18, 108);
    g.lineTo(w - 136, 112);
    g.lineTo(w - 130, h - 24);
    g.lineTo(w - 168, h - 18);
    g.lineTo(w - 176, h - 70);
    g.lineTo(176, h - 70);
    g.lineTo(168, h - 18);
    g.lineTo(130, h - 24);
    g.lineTo(136, 112);
    g.lineTo(18, 108);
    g.closePath();
    g.fill();
    // 立領
    g.fillRect(w / 2 - 34, 8, 68, 22);
    // 大襟：由領口斜向右腋下，再沿右側往下；布扣
    sg.beginPath();
    sg.moveTo(w / 2, 30);
    sg.bezierCurveTo(w / 2 + 40, 60, w - 150, 90, w - 140, 130);
    sg.lineTo(w - 134, h - 40);
    sg.stroke();
    for (const [bx, by] of [[w / 2 + 30, 50], [w / 2 + 70, 72], [w - 150, 110], [w - 138, 190], [w - 137, 270]]) {
      sg.beginPath();
      sg.ellipse(bx, by, 7, 4, 0.3, 0, Math.PI * 2);
      sg.fill();
    }
  } else if (spec.kind === 'trousers') {
    // 大襠褲：白褲頭穿竿，兩褲管下垂
    g.beginPath();
    g.moveTo(10, 10);
    g.lineTo(w - 10, 10);
    g.lineTo(w - 4, h - 10);
    g.lineTo(w / 2 + 14, h - 14);
    g.lineTo(w / 2 + 6, 230);
    g.lineTo(w / 2 - 6, 230);
    g.lineTo(w / 2 - 14, h - 14);
    g.lineTo(4, h - 10);
    g.closePath();
    g.fill();
  } else {
    // 毛巾、紅布：長方形，下緣微不齊
    g.fillRect(6, 6, w - 12, h - 18);
  }
  const shape = c.getContext('2d').getImageData(0, 0, w, h).data;
  const seam = sg.getImageData(0, 0, w, h).data;
  const base = C(...spec.color);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const inside = shape[i * 4 + 3] / 255;
      let col = clothBase(x, y, w, h, base, seed, 0.22);
      // 垂墜摺：縱向正弦明暗，越近竹竿越密（布料被竿撐開處皺）
      const lum = base[0] * 0.3 + base[1] * 0.59 + base[2] * 0.11;
      const fold = Math.sin(x * 0.055 + fbm(x * 0.008, y * 0.01, seed + 2) * 5) * (0.035 + 0.05 * (1 - y / h)) * (1.3 - lum);
      col = col.map((v) => v * (1 + fold));
      if (spec.kind === 'trousers' && y < 52) col = clothBase(x, y, w, h, C(214, 208, 192), seed + 3, 0.1);
      if (spec.kind === 'towel') {
        for (const sy of [60, 74, h - 80, h - 66]) if (Math.abs(y - sy) < 4) col = clothBase(x, y, w, h, C(46, 64, 112), seed + 4, 0.1);
      }
      if (spec.kind === 'plain') {
        if (hash2(x >> 4, y >> 4, seed + 5) > 0.93 && ((x & 15) - 8) ** 2 + ((y & 15) - 8) ** 2 < 14) col = mix3(col, C(214, 170, 80), 0.8);
      }
      const sm = seam[i * 4 + 3] / 255;
      col = col.map((v) => v * (1 - sm * 0.35));
      // 衣擺邊緣以雜訊打散一點
      t.a[i] = smooth(0.3, 0.7, inside + (hash2(x, y, seed + 6) - 0.5) * 0.2);
      setRGB(t, i, col);
    }
  }
  return t;
}

/** 攤檔布篷：舊帆布，邊緣滾藍布條，雨水往前緣流下的污痕，打了補丁 */
function paintAwning(rect, seed) {
  const [, , w, h] = rect;
  const t = makeTile(w, h);
  const patches = [[0.2, 0.35, 0.12, 0.2], [0.7, 0.55, 0.09, 0.16]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let col = clothBase(x, y, w, h, C(196, 184, 156), seed, 0.1);
      // 雨痕：自上（貼牆）往下（前緣）越來越髒
      const drip = smooth(0.5, 0.8, fbm(x * 0.03, y * 0.004, seed + 1)) * (y / h);
      col = col.map((v) => v * (1 - drip * 0.35));
      for (const [px, py, pw, ph] of patches) {
        const dx = Math.abs(x / w - px) / pw;
        const dy = Math.abs(y / h - py) / ph;
        if (dx < 1 && dy < 1) {
          col = clothBase(x, y, w, h, C(150, 132, 104), seed + 2, 0.05);
          if (dx > 0.92 || dy > 0.9) col = col.map((v) => v * ((x + y) % 10 < 5 ? 0.7 : 1));
        }
      }
      if (y > h - 40) col = clothBase(x, y, w, h, C(40, 56, 92), seed + 3, 0.15);
      setRGB(t, i, col);
    }
  }
  return t;
}

// ───────────────────────── 主流程 ─────────────────────────

const PROFILES = {
  albedo: { isUASTC: false, isPerceptual: true, isSetKTX2SRGBTransferFunc: true, qualityLevel: 230, compressionLevel: 2 },
  arm: { isUASTC: false, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, qualityLevel: 200, compressionLevel: 2 },
  normal: { isUASTC: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, isNormalMap: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: 1.0 },
};

async function save(name, data, size, profile) {
  const png = await sharp(Buffer.from(data.buffer), { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
  if (SAVE_PNG) await writeFile(join(PREVIEW, `${name}.png`), png);
  const imageDecoder = async (b) => {
    const { data: d, info } = await sharp(Buffer.from(b)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, data: new Uint8Array(d.buffer, d.byteOffset, d.length) };
  };
  const t0 = Date.now();
  const ktx = await encodeToKTX2(new Uint8Array(png), { imageDecoder, generateMipmap: true, ...PROFILES[profile] });
  await writeFile(join(OUT, `${name}.ktx2`), ktx);
  console.log(`${name}.ktx2  ${(ktx.length / 1024).toFixed(0)} KB  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

const kaiTexts = [
  ...LAYOUT.plaques.flatMap((p) => [p.text, p.note ?? '']),
  ...LAYOUT.boards.map((b) => b.text),
  ...LAYOUT.couplets.flatMap((c) => [c.right, c.left, c.top]),
  LAYOUT.fu.text,
  '記',
];
await loadFont(FONT_KAI, kaiTexts);
await loadFont(FONT_BRUSH, LAYOUT.banners.map((b) => b.text));
await mkdir(OUT, { recursive: true });
if (SAVE_PNG) await mkdir(PREVIEW, { recursive: true });

// 招牌圖集：匾額每像素約 1.8mm（1.85m 寬 / 1024px）；豎招約 2.1mm
const signs = new Atlas(LAYOUT.signAtlas, true);
LAYOUT.plaques.forEach((p, k) => commit(signs, p.rect, paintBoard(p.rect, p, false, 100 + k), 1.85 / p.rect[2]));
LAYOUT.boards.forEach((b, k) => commit(signs, b.rect, paintBoard(b.rect, b, true, 300 + k), 0.27 / b.rect[2]));
await save('signs_albedo', signs.albedo, signs.size, 'albedo');
await save('signs_normal', signs.normal, signs.size, 'normal');
await save('signs_arm', signs.arm, signs.size, 'arm');

// 布料圖集（只有顏色 + alpha）
const cloth = new Atlas(LAYOUT.clothAtlas, false);
LAYOUT.banners.forEach((b, k) => commit(cloth, b.rect, paintBanner(b.rect, b, 500 + k), 1));
LAYOUT.couplets.forEach((c, k) => {
  commit(cloth, c.rightRect, paintCoupletStrip(c.rightRect, c.right, 600 + k * 3, false), 1);
  commit(cloth, c.leftRect, paintCoupletStrip(c.leftRect, c.left, 601 + k * 3, false), 1);
  commit(cloth, c.topRect, paintCoupletStrip(c.topRect, c.top, 602 + k * 3, true), 1);
});
commit(cloth, LAYOUT.fu.rect, paintFu(LAYOUT.fu.rect, LAYOUT.fu.text, 650), 1);
LAYOUT.laundry.forEach((l, k) => {
  const tile = l.kind === 'printBlue' || l.kind === 'printWhite' ? paintIndigo(l.rect, l.kind, 700 + k) : paintGarment(l.rect, l, 700 + k);
  commit(cloth, l.rect, tile, 1);
});
commit(cloth, LAYOUT.awning.rect, paintAwning(LAYOUT.awning.rect, 800), 1);
await save('cloth_albedo', cloth.albedo, cloth.size, 'albedo');
console.log('招牌、布料貼圖完成');
