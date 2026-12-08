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
        // 暖灰中性石材底色（不含紫色，交由夕陽光與霧染紫）：裂紋深暗、邊緣磨損微亮
        const edgeWear = edge > 0.05 && edge < 0.15 ? (1 - Math.abs(edge - 0.10) / 0.05) * 20 : 0;
        const base = 198 + (grain - 0.5) * 52 + (micro - 0.5) * 18 - crack * 88 - (1 - bevelSmooth) * 56 + edgeWear;
        const idx = (y * size + x) * 4;
        img.data[idx] = Math.max(70, Math.min(255, Math.round(base * 1.02)));
        img.data[idx + 1] = Math.max(68, Math.min(255, Math.round(base * 0.99)));
        img.data[idx + 2] = Math.max(64, Math.min(255, Math.round(base * 0.94)));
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
