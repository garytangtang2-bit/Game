import {
  BufferAttribute, BufferGeometry, CanvasTexture, DataTexture, RepeatWrapping, RGBAFormat, SRGBColorSpace,
} from 'three';

export interface StoneTextureSet {
  albedo: CanvasTexture;
  normal: DataTexture;
  roughness: DataTexture;
}

let cachedStone: StoneTextureSet | null = null;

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

      // 邊緣倒角坡度與磨損感
      const bevel = Math.min(1, edge / 0.11);
      const bevelSmooth = bevel * bevel * (3 - 2 * bevel);
      const grain = fbm(u * 9.0, v * 9.0);
      const pit = vNoise(u * 24.0 + 3.1, v * 24.0 + 7.4);
      // 細微斜向裂紋
      const crackRaw = Math.abs(Math.sin((u * 4.2 + v * 2.7 + grain * 1.4) * Math.PI));
      const crack = crackRaw < 0.045 ? (1 - crackRaw / 0.045) * 0.35 : 0;

      const h = Math.max(0, Math.min(1, bevelSmooth * (0.72 + grain * 0.28 - (pit < 0.14 ? 0.12 : 0) - crack)));
      heightMap[y * size + x] = h;

      if (img) {
        // 邊角微磨白＋內面石紋＋裂紋微暗（保持中性淺色以利 instanceColor 著色）
        const edgeWear = edge > 0.06 && edge < 0.15 ? (1 - Math.abs(edge - 0.105) / 0.045) * 18 : 0;
        const base = 194 + (grain - 0.5) * 44 - crack * 62 - (1 - bevelSmooth) * 46 + edgeWear;
        const idx = (y * size + x) * 4;
        img.data[idx] = Math.max(85, Math.min(255, Math.round(base * 1.02)));
        img.data[idx + 1] = Math.max(82, Math.min(255, Math.round(base * 0.98)));
        img.data[idx + 2] = Math.max(88, Math.min(255, Math.round(base * 1.03)));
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

  // 由高度圖 Sobel 差分計算 Normal Map 與 Roughness Map
  const normData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);
  const strength = 4.2;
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

      const rVal = Math.round((0.72 + (1 - heightMap[y * size + x]!) * 0.24) * 255);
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
  for (const [a, bI, c, d] of quadIdx) {
    for (const vi of [a, bI, c, a, c, d]) {
      const v = pts[vi]!;
      pos.push(v[0], v[1], v[2]);
      uv.push(v[3], v[4]);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.computeVertexNormals();
  return geo;
}
