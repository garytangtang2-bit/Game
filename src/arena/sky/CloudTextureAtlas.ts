import {
  ClampToEdgeWrapping, DataTexture, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace,
  RGBAFormat, UnsignedByteType,
} from 'three';

/** 雲團貼圖圖集格數（4 欄 × 2 列 = 8 種不同體積積雲變體） */
export const CLOUD_ATLAS_COLS = 4;
export const CLOUD_ATLAS_ROWS = 2;
const TILE_SIZE = 128;

interface LobeSpec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
}

/** 建立確定性 3D 雜訊置換表，供開局一次性烘焙體積積雲紋理 */
function buildPermTable(seed: number): Uint8Array {
  const p = new Uint8Array(512);
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  let s = seed >>> 0;
  for (let i = 255; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = base[i]!;
    base[i] = base[j]!;
    base[j] = tmp;
  }
  for (let i = 0; i < 512; i++) p[i] = base[i & 255]!;
  return p;
}

/** 輕量 3D 值雜訊（三線性平滑插值） */
function noise3D(x: number, y: number, z: number, perm: Uint8Array): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);

  const X = xi & 255;
  const Y = yi & 255;
  const Z = zi & 255;
  const p = perm;
  const h = (dx: number, dy: number, dz: number): number =>
    p[(p[(p[(X + dx) & 255]! + ((Y + dy) & 255)) & 255]! + ((Z + dz) & 255)) & 255]! / 255;

  const c00 = h(0, 0, 0) + (h(1, 0, 0) - h(0, 0, 0)) * u;
  const c10 = h(0, 1, 0) + (h(1, 1, 0) - h(0, 1, 0)) * u;
  const c01 = h(0, 0, 1) + (h(1, 0, 1) - h(0, 0, 1)) * u;
  const c11 = h(0, 1, 1) + (h(1, 1, 1) - h(0, 1, 1)) * u;
  const c0 = c00 + (c10 - c00) * v;
  const c1 = c01 + (c11 - c01) * v;
  return c0 + (c1 - c0) * w;
}

/** 3 八度 3D 蓬鬆翻滾雜訊（帶花椰菜狀積雲隆起特性） */
function billowFbm3D(x: number, y: number, z: number, perm: Uint8Array): number {
  const n1 = noise3D(x, y, z, perm);
  const n2 = noise3D(x * 2.08 + 7.3, y * 2.08 - 4.1, z * 2.08 + 2.9, perm);
  const n3 = noise3D(x * 4.25 - 3.7, y * 4.25 + 6.2, z * 4.25 - 5.4, perm);
  // 圓潤隆起塑形（1 - |2n - 1| 混合標準 FBM），呈現自然蓬鬆積雲捲邊
  const b1 = 1 - Math.abs(n1 * 2 - 1);
  const b2 = 1 - Math.abs(n2 * 2 - 1);
  return (n1 * 0.42 + b1 * 0.58) * 0.58 + (n2 * 0.45 + b2 * 0.55) * 0.28 + n3 * 0.14;
}

/** 8 種差異化 3D 雲團骨架（寬厚積雲、高聳雲塔、柔長霞雲、斜捲側瓣） */
function makeVariantLobes(variant: number): readonly LobeSpec[] {
  let s = (1337 + variant * 7919) >>> 0;
  const rand = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const lobes: LobeSpec[] = [
    // 主心蓬鬆厚雲核
    { x: (rand() - 0.5) * 0.10, y: -0.02 + (rand() - 0.5) * 0.08, z: 0.0, rx: 0.48, ry: 0.38, rz: 0.44 },
    // 上方積雲頂冠（較高、受光明顯）
    { x: -0.18 + rand() * 0.14, y: 0.20 + rand() * 0.10, z: 0.08, rx: 0.34, ry: 0.30, rz: 0.32 },
    { x: 0.12 + rand() * 0.16, y: 0.16 + rand() * 0.12, z: -0.06, rx: 0.32, ry: 0.28, rz: 0.32 },
    // 左右平展雲肩（模擬平底蓬頂積雲）
    { x: -0.40 + rand() * 0.08, y: -0.10 + rand() * 0.08, z: -0.04, rx: 0.34, ry: 0.24, rz: 0.30 },
    { x: 0.38 + rand() * 0.08, y: -0.11 + rand() * 0.08, z: 0.05, rx: 0.35, ry: 0.25, rz: 0.30 },
    // 前景微凸小雲包（增加內部明暗體積層次）
    { x: (rand() - 0.5) * 0.30, y: 0.02 + (rand() - 0.5) * 0.14, z: 0.22, rx: 0.26, ry: 0.22, rz: 0.24 },
  ];
  return lobes;
}

/** 計算單點 3D 積雲密度場（多瓣軟球體＋3D 翻滾雜訊侵蝕邊緣） */
function sampleCloudDensity(
  x: number,
  y: number,
  z: number,
  lobes: readonly LobeSpec[],
  perm: Uint8Array,
  ox: number,
  oy: number,
  oz: number,
): number {
  let shape = 0;
  for (let i = 0; i < lobes.length; i++) {
    const l = lobes[i]!;
    const dx = (x - l.x) / l.rx;
    const dy = (y - l.y) / l.ry;
    const dz = (z - l.z) / l.rz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < 1.0) {
      const k = 1 - d2;
      const w = k * k;
      if (w > shape) shape = w;
      else shape += w * 0.25;
    }
  }
  if (shape <= 0.001) return 0;
  const clamped = Math.min(1, shape);
  const fbm = billowFbm3D(x * 2.55 + ox, y * 2.55 + oy, z * 2.55 + oz, perm);
  // 積雲底部稍平、邊緣柔和侵蝕出蓬鬆絮狀輪廓
  const bottomFlatten = y < -0.28 ? Math.max(0, 1 + (y + 0.28) * 2.4) : 1;
  const eroded = clamped * bottomFlatten - (1 - fbm) * 0.44;
  return eroded > 0 ? eroded * 1.9 : 0;
}

/**
 * 於載入時一次性程序化烘焙 512×256 體積積雲紋理圖集（8 種變體，零外部貼圖）。
 * RGBA 通道語義：
 * - R/G：烘焙 3D 雲體表面法線 (nx, ny) 映射至 [0,1]，供著色器隨太陽方向即時打光
 * - B：內部體積厚度與上層蓬鬆散射高度，營造暖金受光頂與紫灰陰影腹
 * - A：柔和蓬鬆體積不透明度（格邊留 5 px 全透明安全邊防止 mipmap 滲色）
 */
export function createVolumetricCloudAtlas(): DataTexture {
  const width = CLOUD_ATLAS_COLS * TILE_SIZE;
  const height = CLOUD_ATLAS_ROWS * TILE_SIZE;
  const data = new Uint8Array(width * height * 4);
  const perm = buildPermTable(20260911);
  const margin = 5;
  const eps = 0.055;

  for (let row = 0; row < CLOUD_ATLAS_ROWS; row++) {
    for (let col = 0; col < CLOUD_ATLAS_COLS; col++) {
      const variant = row * CLOUD_ATLAS_COLS + col;
      const lobes = makeVariantLobes(variant);
      const ox = variant * 13.7 + 4.1;
      const oy = variant * 9.3 - 2.6;
      const oz = variant * 5.9 + 1.8;

      for (let py = margin; py < TILE_SIZE - margin; py++) {
        const ny = (py / (TILE_SIZE - 1)) * 2 - 1;
        for (let px = margin; px < TILE_SIZE - margin; px++) {
          const nx = (px / (TILE_SIZE - 1)) * 2 - 1;
          const r2 = nx * nx * 0.88 + ny * ny * 1.08;
          if (r2 > 0.94) continue;

          // 沿視線深度積分 7 層 3D 密度，同時累積面向鏡頭的體積法線與內部受光
          let optical = 0;
          let gx = 0;
          let gy = 0;
          let sunScatter = 0;
          let wSum = 0;
          for (let zi = 0; zi < 7; zi++) {
            const z = 0.56 - (zi / 6) * 1.12;
            const d = sampleCloudDensity(nx, ny, z, lobes, perm, ox, oy, oz);
            if (d <= 0.002) continue;
            const trans = Math.exp(-optical * 1.45);
            const contrib = d * trans;
            optical += d * 0.36;
            // 僅對近表層體素做梯度估計，還原立體膨脹雲包的明暗轉折
            const dR = sampleCloudDensity(nx + eps, ny, z, lobes, perm, ox, oy, oz);
            const dU = sampleCloudDensity(nx, ny + eps, z, lobes, perm, ox, oy, oz);
            gx += (d - dR) * contrib;
            gy += (d - dU) * contrib;
            // 上層且靠前表面的體素更易承接夕陽直射暖光
            const localLit = Math.min(1, Math.max(0, 0.52 + ny * 0.55 + z * 0.35 - optical * 0.28));
            sunScatter += localLit * contrib;
            wSum += contrib;
          }

          if (optical <= 0.004) continue;
          // 邊框柔和羽化（外圈無硬截斷）
          const edgeMask = Math.max(0, Math.min(1, (0.94 - r2) / 0.34));
          const alpha = (1 - Math.exp(-optical * 2.55)) * edgeMask * edgeMask * (3 - 2 * edgeMask);
          if (alpha <= 0.004) continue;

          const invW = wSum > 1e-4 ? 1 / wSum : 1;
          // 將 3D 密度梯度與球形宏觀輪廓融合為平滑烘焙法線
          const fnx = Math.max(-1, Math.min(1, nx * 0.52 + gx * invW * 2.4));
          const fny = Math.max(-1, Math.min(1, ny * 0.58 + gy * invW * 2.4 + 0.12));
          const scatter = Math.max(0, Math.min(1, sunScatter * invW));

          const gxOut = col * TILE_SIZE + px;
          const gyOut = row * TILE_SIZE + py;
          const idx = (gyOut * width + gxOut) * 4;
          data[idx] = Math.round((fnx * 0.5 + 0.5) * 255);
          data[idx + 1] = Math.round((fny * 0.5 + 0.5) * 255);
          data[idx + 2] = Math.round(scatter * 255);
          data[idx + 3] = Math.round(alpha * 255);
        }
      }
    }
  }

  const tex = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType);
  tex.colorSpace = LinearSRGBColorSpace;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
