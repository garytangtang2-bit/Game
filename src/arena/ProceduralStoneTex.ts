import {
  BufferAttribute, BufferGeometry, CanvasTexture, DataTexture, IcosahedronGeometry,
  LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace,
} from 'three';

export interface StoneTextureSet {
  albedo: CanvasTexture;
  normal: DataTexture;
  roughness: DataTexture;
}

let cachedStone: StoneTextureSet | null = null;
let cachedBuildingTriplanar: DataTexture | null = null;
let cachedFractureAtlas: StoneTextureSet | null = null;
let cachedSlateRoof: StoneTextureSet | null = null;
let cachedWoodGate: StoneTextureSet | null = null;
let cachedBeveledBrickGeo: BufferGeometry | null = null;
let cachedSimpleBrickGeo: BufferGeometry | null = null;
let cachedSimpleSlabGeo: BufferGeometry | null = null;
let cachedChippedRockGeo: BufferGeometry | null = null;

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function vNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number): number {
  return (
    vNoise(x, y) * 0.52 +
    vNoise(x * 2.03 + 11.4, y * 2.03 + 4.7) * 0.28 +
    vNoise(x * 4.1 + 23.1, y * 4.1 + 17.8) * 0.14 +
    vNoise(x * 8.2 + 5.9, y * 8.2 + 31.2) * 0.06
  );
}

/** 週期性無縫平鋪 2D 值噪聲（確保世界座標三向投影於邊界處零接縫） */
function periodicNoise(u: number, v: number, px: number, py: number, seed: number): number {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % px) + px) % px;
  const y0 = ((iy % py) + py) % py;
  const x1 = (x0 + 1) % px;
  const y1 = (y0 + 1) % py;
  const a = hash2(x0 + seed * 37, y0 + seed * 19);
  const b = hash2(x1 + seed * 37, y0 + seed * 19);
  const c = hash2(x0 + seed * 37, y1 + seed * 19);
  const d = hash2(x1 + seed * 37, y1 + seed * 19);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function periodicFbm(u: number, v: number, baseFreq: number, seed: number): number {
  return (
    periodicNoise(u, v, baseFreq, baseFreq, seed) * 0.50 +
    periodicNoise(u, v, baseFreq * 2, baseFreq * 2, seed + 1.7) * 0.28 +
    periodicNoise(u, v, baseFreq * 4, baseFreq * 4, seed + 3.9) * 0.14 +
    periodicNoise(u, v, baseFreq * 8, baseFreq * 8, seed + 7.3) * 0.08
  );
}

/**
 * T15a 建築石面專用 512×512 無縫三向投影（Triplanar）多通道細部貼圖：
 * - R：粗石灰岩肌理、礦物細點與鑿痕明暗（近睇 2–6 m 清晰，遠睇硬件 mipmap 零閃爍）
 * - G：不規則石面微裂紋與風化蝕孔遮罩
 * - B：連續石面凹凸高度場（供片元法線擾動與受光凹凸感）
 * - A：石面局部粗糙度權重（蝕坑與裂縫更糙、磨損高點略平滑）
 */
export function getBuildingTriplanarTex(): DataTexture {
  if (cachedBuildingTriplanar) return cachedBuildingTriplanar;
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // 多尺度無縫粗石肌理＋水平沉積層理＋細礦物粒＋鑿石斜痕
      const macro = periodicFbm(u, v, 6, 1.1);
      const mid = periodicFbm(u, v, 14, 4.3);
      const fine = periodicNoise(u, v, 64, 64, 9.7);
      const strata = periodicNoise(u, v, 6, 22, 13.4);
      const chisel = periodicNoise(u, v, 40, 12, 17.8);

      // 局部風化蝕孔（只在少數位置出現，避免整片發麻）
      const pitRaw = periodicNoise(u, v, 28, 28, 23.1);
      const pitPatch = periodicNoise(u, v, 7, 7, 29.5);
      const pit = pitRaw < 0.16 && pitPatch > 0.42 ? (0.16 - pitRaw) / 0.16 : 0;

      // 週期性無縫微裂紋（沿扭曲相位的細銳折裂，僅覆蓋約 1/3 斑塊）
      const warp = (macro - 0.5) * 0.62 + (mid - 0.5) * 0.24;
      const w1 = Math.abs(Math.sin((u * 2 + v * 1 + warp) * tau));
      const w2 = Math.abs(Math.sin((u * 1 - v * 3 + warp * 0.85) * tau));
      const crackRegion = Math.max(0, Math.min(1, (periodicNoise(u, v, 5, 5, 41.2) - 0.42) * 3.0));
      const cr1 = w1 < 0.048 ? (1 - w1 / 0.048) * 0.85 : 0;
      const cr2 = w2 < 0.036 ? (1 - w2 / 0.036) * 0.65 : 0;
      const crack = Math.min(1, (cr1 + cr2) * crackRegion);

      // R：石紋明暗（保留高對比細粒與蝕痕，均值 ~0.58）
      const grainTone = 0.58 + (macro - 0.5) * 0.34 + (mid - 0.5) * 0.24
        + (fine - 0.5) * 0.18 + (strata - 0.5) * 0.14 + (chisel - 0.5) * 0.08
        - pit * 0.30 - crack * 0.36;
      const r = Math.max(0, Math.min(255, Math.round(grainTone * 255)));

      // G：裂紋與蝕坑遮罩
      const defect = Math.min(1, crack * 0.92 + pit * 0.65);
      const g = Math.max(0, Math.min(255, Math.round(defect * 255)));

      // B：凹凸高度場（高點凸出、蝕坑與裂縫深凹）
      const height = 0.56 + (macro - 0.5) * 0.32 + (mid - 0.5) * 0.28
        + (fine - 0.5) * 0.14 + (strata - 0.5) * 0.10 - pit * 0.38 - crack * 0.48;
      const b = Math.max(0, Math.min(255, Math.round(height * 255)));

      // A：局部粗糙度因子（裂縫／蝕坑最糙、凸面略經風化磨平）
      const rough = 0.72 + (1 - Math.max(0, Math.min(1, height))) * 0.24 + defect * 0.16;
      const a = Math.max(0, Math.min(255, Math.round(Math.min(1, rough) * 255)));

      const idx = (y * size + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = a;
    }
  }

  const tex = new DataTexture(data, size, size, RGBAFormat);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedBuildingTriplanar = tex;
  return tex;
}

/**
 * 程序化生成古堡與廣場共用石材貼圖（Albedo + Normal + Roughness）：
 * 含石粒粗糙紋理、四邊倒角磨損高光與微裂紋，無需任何外部下載素材。
 */
export function getStoneTextures(): StoneTextureSet {
  if (cachedStone) return cachedStone;
  const size = 256;
  const heightMap = new Float32Array(size * size);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx?.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    const dy = Math.min(v, 1 - v);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const dx = Math.min(u, 1 - u);
      const edge = Math.min(dx, dy);

      // 邊緣倒角磨損與更明顯的粗石肌理、凹坑及不規則裂紋
      const bevel = Math.min(1, edge / 0.13);
      const bevelSmooth = bevel * bevel * (3 - 2 * bevel);
      const grain = fbm(u * 10.5, v * 10.5);
      const micro = vNoise(u * 32.0 + 7.2, v * 32.0 + 13.5);
      const pit = vNoise(u * 20.0 + 3.1, v * 20.0 + 7.4);
      // 雙向風化裂縫（深淺錯落）
      const c1 = Math.abs(Math.sin((u * 3.6 + v * 2.3 + grain * 1.5) * Math.PI));
      const c2 = Math.abs(Math.sin((u * 2.1 - v * 3.8 + grain * 1.2) * Math.PI));
      const crack1 = c1 < 0.055 ? (1 - c1 / 0.055) * 0.48 : 0;
      const crack2 = c2 < 0.04 ? (1 - c2 / 0.04) * 0.34 : 0;
      const crack = Math.min(0.62, crack1 + crack2);

      const h = Math.max(0, Math.min(1, bevelSmooth * (0.68 + grain * 0.28 + (micro - 0.5) * 0.1 - (pit < 0.18 ? 0.18 : 0) - crack)));
      heightMap[y * size + x] = h;

      if (img) {
        // 高白中性石材紋理（均值 ~224 sRGB / ~0.75 Linear）：
        // 消除與 instanceColor 相乘時的雙重變暗與暖紅偏移，僅保留粗石肌理、裂紋與倒角磨損層次
        const edgeWear = edge > 0.05 && edge < 0.15 ? (1 - Math.abs(edge - 0.10) / 0.05) * 16 : 0;
        const base = 236 + (grain - 0.5) * 34 + (micro - 0.5) * 12 - crack * 64 - (1 - bevelSmooth) * 36 + edgeWear;
        const val = Math.max(120, Math.min(255, Math.round(base)));
        const idx = (y * size + x) * 4;
        img.data[idx] = val;
        img.data[idx + 1] = val;
        img.data[idx + 2] = val;
        img.data[idx + 3] = 255;
      }
    }
  }
  if (ctx && img) ctx.putImageData(img, 0, 0);

  const albedo = new CanvasTexture(canvas);
  albedo.colorSpace = SRGBColorSpace;
  albedo.wrapS = RepeatWrapping;
  albedo.wrapT = RepeatWrapping;
  albedo.needsUpdate = true;

  // 由高度圖 Sobel 差分計算較深立體 Normal Map 與高粗糙 Roughness Map
  const normData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);
  const strength = 6.6;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const hL = heightMap[y * size + xm]!;
      const hR = heightMap[y * size + xp]!;
      const hD = heightMap[ym * size + x]!;
      const hU = heightMap[yp * size + x]!;
      let nx = (hL - hR) * strength;
      let ny = (hD - hU) * strength;
      let nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv; ny *= inv; nz *= inv;
      const idx = (y * size + x) * 4;
      normData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normData[idx + 3] = 255;

      const rVal = Math.round((0.78 + (1 - heightMap[y * size + x]!) * 0.21) * 255);
      roughData[idx] = rVal; roughData[idx + 1] = rVal; roughData[idx + 2] = rVal; roughData[idx + 3] = 255;
    }
  }
  const normal = new DataTexture(normData, size, size, RGBAFormat);
  normal.wrapS = RepeatWrapping; normal.wrapT = RepeatWrapping; normal.needsUpdate = true;
  const roughness = new DataTexture(roughData, size, size, RGBAFormat);
  roughness.wrapS = RepeatWrapping; roughness.wrapT = RepeatWrapping; roughness.needsUpdate = true;

  cachedStone = { albedo, normal, roughness };
  return cachedStone;
}

/** 建立帶上緣倒角的輕量石板幾何（每塊 18 個三角形，具真實邊緣高光與立體感） */
export function buildBeveledSlabGeo(): BufferGeometry {
  const b = 0.5;
  const t = 0.43; // 頂面內縮形成 45° 倒角邊
  const yBot = -0.5;
  const yMid = 0.28;
  const yTop = 0.5;
  // 12 頂點：底層 4 點、倒角中層 4 點、頂面 4 點
  const pts: readonly [number, number, number, number, number][] = [
    [-b, yBot, -b, 0, 0], [b, yBot, -b, 1, 0], [b, yBot, b, 1, 1], [-b, yBot, b, 0, 1],
    [-b, yMid, -b, 0, 0], [b, yMid, -b, 1, 0], [b, yMid, b, 1, 1], [-b, yMid, b, 0, 1],
    [-t, yTop, -t, 0.08, 0.08], [t, yTop, -t, 0.92, 0.08], [t, yTop, t, 0.92, 0.92], [-t, yTop, t, 0.08, 0.92],
  ];
  const quadIdx: readonly [number, number, number, number][] = [
    [8, 11, 10, 9], // 頂面 (+Y)
    [4, 8, 9, 5], [5, 9, 10, 6], [6, 10, 11, 7], [7, 11, 8, 4], // 四條上緣倒角
    [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0], // 四面垂直石側
  ];
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  for (let qi = 0; qi < quadIdx.length; qi++) {
    const [a, bI, c, d] = quadIdx[qi]!;
    // 頂面微亮、四條 45° 倒角邊磨白提亮、石側底部壓暗形成灰縫陰影
    const isBevel = qi >= 1 && qi <= 4;
    for (const vi of [a, bI, c, a, c, d]) {
      const v = pts[vi]!;
      pos.push(v[0], v[1], v[2]);
      uv.push(v[3], v[4]);
      const baseTone = v[1] < 0 ? 0.78 : isBevel ? 1.07 : 0.99;
      col.push(baseTone, baseTone * 0.995, baseTone * 0.985);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.computeVertexNormals();
  return geo;
}

/** 遠景／低畫質精簡石板幾何（10 三角形：頂面＋四側，無倒角條，保留同款頂點明暗 AO） */
export function buildSimpleSlabGeo(): BufferGeometry {
  if (cachedSimpleSlabGeo) return cachedSimpleSlabGeo;
  const b = 0.5;
  const pts: readonly [number, number, number, number, number][] = [
    [-b, -b, -b, 0, 0], [b, -b, -b, 1, 0], [b, -b, b, 1, 1], [-b, -b, b, 0, 1],
    [-b, b, -b, 0, 0], [b, b, -b, 1, 0], [b, b, b, 1, 1], [-b, b, b, 0, 1],
  ];
  const quads: readonly [number, number, number, number][] = [
    [4, 7, 6, 5],
    [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0],
  ];
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  for (let qi = 0; qi < quads.length; qi++) {
    const [a, bI, c, d] = quads[qi]!;
    for (const vi of [a, bI, c, a, c, d]) {
      const v = pts[vi]!;
      pos.push(v[0], v[1], v[2]);
      uv.push(v[3], v[4]);
      const baseTone = v[1] < 0 ? 0.78 : qi === 0 ? 1.01 : 0.96;
      col.push(baseTone, baseTone * 0.995, baseTone * 0.985);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.computeVertexNormals();
  cachedSimpleSlabGeo = geo;
  return geo;
}


/** 由高度圖計算立體 Normal Map 與 Roughness Map（共用程序化工具） */
function buildNormalAndRough(
  heightMap: Float32Array,
  width: number,
  height: number,
  strength: number,
  roughBase: number,
  roughSpan: number,
  customRough?: Float32Array,
): { normal: DataTexture; roughness: DataTexture } {
  const normData = new Uint8Array(width * height * 4);
  const roughData = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const ym = (y - 1 + height) % height;
    const yp = (y + 1) % height;
    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;
      const hL = heightMap[y * width + xm]!;
      const hR = heightMap[y * width + xp]!;
      const hD = heightMap[ym * width + x]!;
      const hU = heightMap[yp * width + x]!;
      let nx = (hL - hR) * strength;
      let ny = (hD - hU) * strength;
      let nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv; ny *= inv; nz *= inv;
      const idx = (y * width + x) * 4;
      normData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normData[idx + 3] = 255;

      const r = customRough
        ? customRough[y * width + x]!
        : Math.min(1, Math.max(0.15, roughBase + (1 - heightMap[y * width + x]!) * roughSpan));
      const rVal = Math.round(r * 255);
      roughData[idx] = rVal; roughData[idx + 1] = rVal; roughData[idx + 2] = rVal; roughData[idx + 3] = 255;
    }
  }
  const normal = new DataTexture(normData, width, height, RGBAFormat);
  normal.wrapS = RepeatWrapping; normal.wrapT = RepeatWrapping; normal.needsUpdate = true;
  const roughness = new DataTexture(roughData, width, height, RGBAFormat);
  roughness.wrapS = RepeatWrapping; roughness.wrapT = RepeatWrapping; roughness.needsUpdate = true;
  return { normal, roughness };
}

/** 稜角脊狀噪聲，用於模擬新鮮石材斷面的晶體劈裂凹凸 */
function ridgedFbm(x: number, y: number): number {
  const n1 = 1 - Math.abs(vNoise(x, y) * 2 - 1);
  const n2 = 1 - Math.abs(vNoise(x * 2.1 + 7.3, y * 2.1 + 13.9) * 2 - 1);
  const n3 = 1 - Math.abs(vNoise(x * 4.3 + 19.1, y * 4.3 + 5.4) * 2 - 1);
  return n1 * n1 * 0.55 + n2 * n2 * 0.30 + n3 * n3 * 0.15;
}

/**
 * 預切割碎片雙半區貼圖（512×256）：
 * - 左半區 u∈[0, 0.5]：風化外牆粗石
 * - 右半區 u∈[0.5, 1.0]：淺色高粗糙新鮮劈裂內部斷面（單一材質即可同時表現外牆與斷面）
 */
export function getFractureAtlasTextures(): StoneTextureSet {
  if (cachedFractureAtlas) return cachedFractureAtlas;
  const w = 512;
  const h = 256;
  const heightMap = new Float32Array(w * h);
  const roughMap = new Float32Array(w * h);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx?.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const isInner = x >= w * 0.5;
      const u = isInner ? (x - w * 0.5) / (w * 0.5 - 1) : x / (w * 0.5 - 1);
      const idx = (y * w + x) * 4;
      if (!isInner) {
        const grain = fbm(u * 10.0, v * 10.0);
        const micro = vNoise(u * 28.0 + 4.1, v * 28.0 + 9.2);
        const c1 = Math.abs(Math.sin((u * 3.4 + v * 2.1 + grain * 1.4) * Math.PI));
        const crack = c1 < 0.05 ? (1 - c1 / 0.05) * 0.45 : 0;
        const hv = Math.max(0, Math.min(1, 0.65 + grain * 0.28 + (micro - 0.5) * 0.1 - crack));
        heightMap[y * w + x] = hv;
        roughMap[y * w + x] = 0.80 + (1 - hv) * 0.18;
        if (img) {
          const val = Math.max(125, Math.min(255, Math.round(230 + (grain - 0.5) * 36 - crack * 65)));
          img.data[idx] = val; img.data[idx + 1] = val; img.data[idx + 2] = val; img.data[idx + 3] = 255;
        }
      } else {
        // 內部斷面：偏淺暖白新鮮石灰岩，強稜角晶體劈裂凹凸與極高粗糙度（0.94–0.99）
        const ridge = ridgedFbm(u * 11.0 + 3.2, v * 11.0 + 6.7);
        const chip = fbm(u * 26.0 + 11.1, v * 26.0 + 2.4);
        const hv = Math.max(0, Math.min(1, 0.26 + ridge * 0.58 + (chip - 0.5) * 0.24));
        heightMap[y * w + x] = hv;
        roughMap[y * w + x] = 0.94 + (1 - hv) * 0.055;
        if (img) {
          const base = 244 + (ridge - 0.5) * 32 + (chip - 0.5) * 20;
          const r = Math.max(202, Math.min(255, Math.round(base + 4)));
          const g = Math.max(196, Math.min(255, Math.round(base + 1)));
          const b = Math.max(188, Math.min(255, Math.round(base - 5)));
          img.data[idx] = r; img.data[idx + 1] = g; img.data[idx + 2] = b; img.data[idx + 3] = 255;
        }
      }
    }
  }
  if (ctx && img) ctx.putImageData(img, 0, 0);
  const albedo = new CanvasTexture(canvas);
  albedo.colorSpace = SRGBColorSpace;
  albedo.wrapS = RepeatWrapping; albedo.wrapT = RepeatWrapping; albedo.needsUpdate = true;
  const { normal, roughness } = buildNormalAndRough(heightMap, w, h, 8.0, 0.85, 0.14, roughMap);
  cachedFractureAtlas = { albedo, normal, roughness };
  return cachedFractureAtlas;
}

/**
 * 程序化生成古堡尖頂深石板藍瓦片貼圖（鱗狀交錯石板瓦＋風化邊緣高光）。
 */
export function getSlateRoofTextures(): StoneTextureSet {
  if (cachedSlateRoof) return cachedSlateRoof;
  const size = 256;
  const heightMap = new Float32Array(size * size);
  const roughMap = new Float32Array(size * size);
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx?.createImageData(size, size);

  const rows = 10;
  const cols = 8;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const rowF = v * rows;
    const rowIdx = Math.floor(rowF);
    const localV = rowF - rowIdx;
    const rowShift = (rowIdx & 1) * 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const colF = u * cols + rowShift;
      const colIdx = Math.floor(colF);
      const localU = colF - colIdx;

      // 每片石板瓦獨立微小色差與下緣圓弧疊片陰影
      const tileSeed = hash2(colIdx % cols, rowIdx);
      const seamX = Math.min(localU, 1 - localU);
      const seamGap = seamX < 0.055 ? (1 - seamX / 0.055) : 0;
      const underLip = localV < 0.14 ? (1 - localV / 0.14) : 0;
      const grain = fbm(u * 16 + tileSeed * 5, v * 16 + rowIdx * 2.1);

      const hv = Math.max(0, Math.min(1, 0.45 + localV * 0.42 + (grain - 0.5) * 0.16 - seamGap * 0.45 - underLip * 0.35));
      heightMap[y * size + x] = hv;
      roughMap[y * size + x] = 0.68 + (1 - hv) * 0.24;

      if (img) {
        // 深石板藍基底 (#2a3a54 ~ #445875)，疊緣暗影與邊角磨白
        const tone = 0.84 + tileSeed * 0.30 + (grain - 0.5) * 0.14 - underLip * 0.28 - seamGap * 0.26;
        const rim = localV > 0.88 && seamGap < 0.1 ? 14 : 0;
        const r = Math.max(24, Math.min(140, Math.round(52 * tone + rim)));
        const g = Math.max(36, Math.min(165, Math.round(69 * tone + rim)));
        const b = Math.max(58, Math.min(205, Math.round(98 * tone + rim * 1.1)));
        const idx = (y * size + x) * 4;
        img.data[idx] = r; img.data[idx + 1] = g; img.data[idx + 2] = b; img.data[idx + 3] = 255;
      }
    }
  }
  if (ctx && img) ctx.putImageData(img, 0, 0);
  const albedo = new CanvasTexture(canvas);
  albedo.colorSpace = SRGBColorSpace;
  albedo.wrapS = RepeatWrapping; albedo.wrapT = RepeatWrapping; albedo.needsUpdate = true;
  const { normal, roughness } = buildNormalAndRough(heightMap, size, size, 6.0, 0.72, 0.22, roughMap);
  cachedSlateRoof = { albedo, normal, roughness };
  return cachedSlateRoof;
}

/**
 * 程序化生成城門重橡木門板貼圖（直向厚木板縫、細密木紋、橫向鍛鐵加固條與圓頭鐵釘）。
 */
export function getWoodGateTextures(): StoneTextureSet {
  if (cachedWoodGate) return cachedWoodGate;
  const size = 256;
  const heightMap = new Float32Array(size * size);
  const roughMap = new Float32Array(size * size);
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx?.createImageData(size, size);

  const planks = 6;
  const bandYs = [0.18, 0.52, 0.84];
  for (let y = 0; y < size; y++) {
    const v = y / size;
    // 檢查是否位於三條橫向鍛鐵加固條內
    let ironBand = 0;
    let bandDistMin = 1;
    for (const by of bandYs) {
      const d = Math.abs(v - by);
      if (d < bandDistMin) bandDistMin = d;
      if (d < 0.048) ironBand = Math.max(ironBand, 1 - Math.max(0, (d - 0.036) / 0.012));
    }
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const pF = u * planks;
      const pIdx = Math.floor(pF);
      const localU = pF - pIdx;
      const pSeed = hash2(pIdx, 3.7);
      const seam = Math.min(localU, 1 - localU) < 0.045 ? 1 : 0;

      // 沿鐵條每隔半塊木板有一顆凸起圓頭鐵釘
      let rivet = 0;
      if (bandDistMin < 0.034) {
        const dRivet = Math.hypot((localU - 0.5) / planks, bandDistMin);
        if (dRivet < 0.022) rivet = 1 - dRivet / 0.022;
      }

      // 木板直向纖維噪聲
      const fiber = fbm(u * 38.0 + pSeed * 7.0, v * 5.2 + pSeed * 13.0);
      const grain = Math.sin((u * 26.0 + fiber * 3.8 + pSeed * 9.0) * Math.PI) * 0.5 + 0.5;
      const woodH = Math.max(0.05, 0.48 + grain * 0.18 + (fiber - 0.5) * 0.14 - seam * 0.42);
      const hv = Math.min(1, woodH * (1 - ironBand) + (0.78 + rivet * 0.22) * ironBand);
      heightMap[y * size + x] = hv;
      roughMap[y * size + x] = ironBand > 0.4 ? (0.44 - rivet * 0.12) : (0.82 + seam * 0.14);

      if (img) {
        const idx = (y * size + x) * 4;
        if (ironBand > 0.45) {
          const m = 44 + rivet * 52 + (fiber - 0.5) * 14;
          img.data[idx] = Math.round(m * 0.96);
          img.data[idx + 1] = Math.round(m * 0.98);
          img.data[idx + 2] = Math.round(m * 1.08);
        } else {
          const wTone = (0.82 + pSeed * 0.26 + grain * 0.14) * (1 - seam * 0.55);
          img.data[idx] = Math.max(22, Math.min(185, Math.round(112 * wTone)));
          img.data[idx + 1] = Math.max(16, Math.min(145, Math.round(78 * wTone)));
          img.data[idx + 2] = Math.max(12, Math.min(110, Math.round(52 * wTone)));
        }
        img.data[idx + 3] = 255;
      }
    }
  }
  if (ctx && img) ctx.putImageData(img, 0, 0);
  const albedo = new CanvasTexture(canvas);
  albedo.colorSpace = SRGBColorSpace;
  albedo.wrapS = RepeatWrapping; albedo.wrapT = RepeatWrapping; albedo.needsUpdate = true;
  const { normal, roughness } = buildNormalAndRough(heightMap, size, size, 6.2, 0.8, 0.16, roughMap);
  cachedWoodGate = { albedo, normal, roughness };
  return cachedWoodGate;
}

/**
 * 建立輕量八面倒角石磚幾何（單位 [-0.5, 0.5]^3，共 44 個三角形）：
 * 6 個主面＋12 條 45° 倒角邊＋8 個三角切角，搭配主軸投影 UV 與精準向外法線，
 * 徹底取代尖銳正方塊並於夕陽下產生自然石塊邊角高光。
 */
export function buildBeveledBrickGeo(): BufferGeometry {
  if (cachedBeveledBrickGeo) return cachedBeveledBrickGeo;
  const b = 0.5;
  const a = 0.435;
  type V3 = readonly [number, number, number];
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];

  const pushTri = (p0: V3, p1: V3, p2: V3, faceTone: number): void => {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const cx = p0[0] + p1[0] + p2[0];
    const cy = p0[1] + p1[1] + p2[1];
    const cz = p0[2] + p1[2] + p2[2];
    let a0 = p0, a1 = p1, a2 = p2;
    if (nx * cx + ny * cy + nz * cz < 0) {
      a1 = p2; a2 = p1;
      nx = -nx; ny = -ny; nz = -nz;
    }
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const tri: readonly V3[] = [a0, a1, a2];
    for (const p of tri) {
      pos.push(p[0], p[1], p[2]);
      if (ax >= ay && ax >= az) uv.push(p[2] + 0.5, p[1] + 0.5);
      else if (ay >= ax && ay >= az) uv.push(p[0] + 0.5, p[2] + 0.5);
      else uv.push(p[0] + 0.5, p[1] + 0.5);
      // 頂部與上倒角略亮磨白，底緣縫隙壓暗形成內建灰縫 AO
      const yShade = 0.89 + (p[1] + 0.5) * 0.16;
      const t = Math.min(1.12, faceTone * yShade);
      col.push(t, t * 0.994, t * 0.985);
    }
  };
  const pushQuad = (p0: V3, p1: V3, p2: V3, p3: V3, faceTone: number): void => {
    pushTri(p0, p1, p2, faceTone);
    pushTri(p0, p2, p3, faceTone);
  };

  // 6 個主面
  for (const s of [-1, 1] as const) {
    pushQuad([s * b, -a, -a], [s * b, a, -a], [s * b, a, a], [s * b, -a, a], 0.97);
    pushQuad([-a, s * b, -a], [a, s * b, -a], [a, s * b, a], [-a, s * b, a], s > 0 ? 1.04 : 0.84);
    pushQuad([-a, -a, s * b], [a, -a, s * b], [a, a, s * b], [-a, a, s * b], 0.98);
  }
  // 12 條倒角邊（磨白提亮）
  for (const s1 of [-1, 1] as const) {
    for (const s2 of [-1, 1] as const) {
      pushQuad([-a, s1 * b, s2 * a], [a, s1 * b, s2 * a], [a, s1 * a, s2 * b], [-a, s1 * a, s2 * b], s1 > 0 ? 1.07 : 0.88);
      pushQuad([s1 * b, -a, s2 * a], [s1 * b, a, s2 * a], [s1 * a, a, s2 * b], [s1 * a, -a, s2 * b], 1.03);
      pushQuad([s1 * b, s2 * a, -a], [s1 * b, s2 * a, a], [s1 * a, s2 * b, a], [s1 * a, s2 * b, -a], 1.03);
    }
  }
  // 8 個角切面
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        pushTri([sx * b, sy * a, sz * a], [sx * a, sy * b, sz * a], [sx * a, sy * a, sz * b], sy > 0 ? 1.08 : 0.86);
      }
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.computeVertexNormals();
  cachedBeveledBrickGeo = geo;
  return geo;
}

/** 遠距建築／低畫質精簡石磚幾何（12 三角形，較 44 三角形倒角磚省 73%，保留同款上下明暗 AO） */
export function buildSimpleBrickGeo(): BufferGeometry {
  if (cachedSimpleBrickGeo) return cachedSimpleBrickGeo;
  const b = 0.5;
  type V3 = readonly [number, number, number];
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const pushQuad = (p0: V3, p1: V3, p2: V3, p3: V3, axis: 'x' | 'y' | 'z', tone: number): void => {
    for (const p of [p0, p1, p2, p0, p2, p3]) {
      pos.push(p[0], p[1], p[2]);
      if (axis === 'x') uv.push(p[2] + 0.5, p[1] + 0.5);
      else if (axis === 'y') uv.push(p[0] + 0.5, p[2] + 0.5);
      else uv.push(p[0] + 0.5, p[1] + 0.5);
      const yShade = 0.89 + (p[1] + 0.5) * 0.16;
      const t = Math.min(1.12, tone * yShade);
      col.push(t, t * 0.994, t * 0.985);
    }
  };
  pushQuad([b, -b, b], [b, -b, -b], [b, b, -b], [b, b, b], 'x', 0.98);
  pushQuad([-b, -b, -b], [-b, -b, b], [-b, b, b], [-b, b, -b], 'x', 0.98);
  pushQuad([-b, b, b], [b, b, b], [b, b, -b], [-b, b, -b], 'y', 1.05);
  pushQuad([-b, -b, -b], [b, -b, -b], [b, -b, b], [-b, -b, b], 'y', 0.84);
  pushQuad([-b, -b, b], [b, -b, b], [b, b, b], [-b, b, b], 'z', 0.99);
  pushQuad([b, -b, -b], [-b, -b, -b], [-b, b, -b], [b, b, -b], 'z', 0.99);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.computeVertexNormals();
  cachedSimpleBrickGeo = geo;
  return geo;
}

/**
 * 建立 00GameDevs angular-rock.js 風格的切面崩石碎屑幾何（80 三角形）：
 * 以多組不對稱斜切面削出銳利石棱並烘焙頂點明暗，供爆炸／倒塌碎石飛濺翻滾使用。
 */
export function buildChippedRockChipGeo(): BufferGeometry {
  if (cachedChippedRockGeo) return cachedChippedRockGeo;
  const raw = new IcosahedronGeometry(0.5, 1);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  const posAttr = geo.getAttribute('position');
  const count = posAttr.count;
  const cols = new Float32Array(count * 3);

  // 五組斜切平面削出銳角崩裂石塊輪廓
  const planes: readonly [number, number, number, number][] = [
    [0.62, 0.72, 0.31, 0.34],
    [-0.75, 0.48, -0.45, 0.36],
    [0.24, -0.88, 0.41, 0.30],
    [-0.38, -0.35, 0.85, 0.35],
    [0.52, -0.25, -0.81, 0.33],
  ];

  for (let i = 0; i < count; i++) {
    let x = posAttr.getX(i) * 1.18;
    let y = posAttr.getY(i) * 0.76;
    let z = posAttr.getZ(i) * 0.96;
    const n = hash2(Math.round(x * 13 + 7), Math.round(z * 17 - y * 11));
    const scale = 0.84 + n * 0.28;
    x *= scale; y *= scale; z *= scale;
    for (const [px, py, pz, dist] of planes) {
      const d = x * px + y * py + z * pz;
      if (d > dist) {
        const push = (d - dist) * 0.76;
        x -= px * push;
        y -= py * push;
        z -= pz * push;
      }
    }
    posAttr.setXYZ(i, x, y, z);
    // 頂面微亮、切面邊角帶微暖灰層次
    const shade = 0.80 + Math.max(0, Math.min(1, y + 0.45)) * 0.28;
    cols[i * 3] = shade;
    cols[i * 3 + 1] = shade * 0.985;
    cols[i * 3 + 2] = shade * 0.96;
  }
  geo.setAttribute('color', new BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  if (raw !== geo) raw.dispose();
  cachedChippedRockGeo = geo;
  return geo;
}
