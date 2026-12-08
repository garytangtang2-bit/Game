import {
  ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, UnsignedByteType,
} from 'three';
import { islandEdgeRadius } from '../islandGeo';
import type { TerrainBoundsXZ, TerrainStampKind } from './types';

/** 變形網格解析度：224×224 涵蓋 80×80 m，每格約 0.357 m */
export const TERRAIN_GRID_SIZE = 224;
export const TERRAIN_WORLD_HALF = 40;
export const TERRAIN_WORLD_SIZE = TERRAIN_WORLD_HALF * 2;
export const TERRAIN_CELL_SIZE = TERRAIN_WORLD_SIZE / TERRAIN_GRID_SIZE;
/** 累積最大坑深上限（m）與坑緣最大隆起高度（m） */
export const MAX_TOTAL_DEPTH = 5.0;
const MAX_RIM_HEIGHT = 1.8;

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ── 預計算查表（模組載入時一次建立，消除印記熱迴圈內的 Math.sin / Math.pow / Math.exp / DataUtils.toHalfFloat） ──
const NOISE_SIZE = 128;
const NOISE_MASK = NOISE_SIZE - 1;
const NOISE_LUT = new Float32Array(NOISE_SIZE * NOISE_SIZE);
for (let z = 0; z < NOISE_SIZE; z++) {
  for (let x = 0; x < NOISE_SIZE; x++) {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    NOISE_LUT[z * NOISE_SIZE + x] = s - Math.floor(s);
  }
}

/** 預計算週期雜湊查表之雙線性 2D 噪聲（零三角函數呼叫） */
function fastNoise2(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const x0 = xi & NOISE_MASK;
  const z0 = zi & NOISE_MASK;
  const x1 = (x0 + 1) & NOISE_MASK;
  const z1 = (z0 + 1) & NOISE_MASK;
  const r0 = z0 * NOISE_SIZE;
  const r1 = z1 * NOISE_SIZE;
  const a = NOISE_LUT[r0 + x0]!;
  const b = NOISE_LUT[r0 + x1]!;
  const c = NOISE_LUT[r1 + x0]!;
  const d = NOISE_LUT[r1 + x1]!;
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

const SIN_SIZE = 1024;
const SIN_MASK = SIN_SIZE - 1;
const SIN_SCALE = SIN_SIZE / (Math.PI * 2);
const SIN_LUT = new Float32Array(SIN_SIZE);
for (let i = 0; i < SIN_SIZE; i++) {
  SIN_LUT[i] = Math.sin((i / SIN_SIZE) * Math.PI * 2);
}
function fastSin(rad: number): number {
  return SIN_LUT[(Math.floor(rad * SIN_SCALE)) & SIN_MASK]!;
}
function fastCos(rad: number): number {
  return SIN_LUT[(Math.floor(rad * SIN_SCALE) + 256) & SIN_MASK]!;
}

/** [0, 1] 數值轉 IEEE-754 half-float 的 O(1) 查表（精度 1/1024） */
const UNIT_HALF_STEPS = 1024;
const UNIT_HALF_LUT = new Uint16Array(UNIT_HALF_STEPS + 1);
for (let i = 0; i <= UNIT_HALF_STEPS; i++) {
  UNIT_HALF_LUT[i] = DataUtils.toHalfFloat(i / UNIT_HALF_STEPS);
}
function toUnitHalf(v: number): number {
  if (v <= 0) return UNIT_HALF_LUT[0]!;
  if (v >= 1) return UNIT_HALF_LUT[UNIT_HALF_STEPS]!;
  return UNIT_HALF_LUT[(v * UNIT_HALF_STEPS + 0.5) | 0]!;
}

/** [-5.0, +1.8] m 高度偏移轉 half-float 的 O(1) 查表（精度 0.002 m） */
const HEIGHT_HALF_MIN = -MAX_TOTAL_DEPTH;
const HEIGHT_HALF_SPAN = MAX_RIM_HEIGHT - HEIGHT_HALF_MIN;
const HEIGHT_HALF_STEPS = 3400;
const HEIGHT_HALF_INV = HEIGHT_HALF_STEPS / HEIGHT_HALF_SPAN;
const HEIGHT_HALF_LUT = new Uint16Array(HEIGHT_HALF_STEPS + 1);
for (let i = 0; i <= HEIGHT_HALF_STEPS; i++) {
  HEIGHT_HALF_LUT[i] = DataUtils.toHalfFloat(HEIGHT_HALF_MIN + (i / HEIGHT_HALF_STEPS) * HEIGHT_HALF_SPAN);
}
function toHeightHalf(h: number): number {
  if (h <= HEIGHT_HALF_MIN) return HEIGHT_HALF_LUT[0]!;
  if (h >= MAX_RIM_HEIGHT) return HEIGHT_HALF_LUT[HEIGHT_HALF_STEPS]!;
  return HEIGHT_HALF_LUT[((h - HEIGHT_HALF_MIN) * HEIGHT_HALF_INV + 0.5) | 0]!;
}

/** 隕石坑徑向預計算核（256 格涵蓋 nr ∈ [0, 1.5]） */
const CRATER_LUT_N = 256;
const CRATER_LUT_MAX = 1.5;
const CRATER_LUT_SCALE = (CRATER_LUT_N - 1) / CRATER_LUT_MAX;
const CRATER_BOWL = new Float32Array(CRATER_LUT_N);
const CRATER_RIM_DH = new Float32Array(CRATER_LUT_N);
const CRATER_RIM_DUST = new Float32Array(CRATER_LUT_N);
const CRATER_SCORCH = new Float32Array(CRATER_LUT_N);
const CRATER_CORE = new Float32Array(CRATER_LUT_N);
const CRATER_HEAT = new Float32Array(CRATER_LUT_N);
const CRATER_GLASSY = new Float32Array(CRATER_LUT_N);
const CRATER_RAY_ENV = new Float32Array(CRATER_LUT_N);
const CRATER_RING = new Float32Array(CRATER_LUT_N);

for (let i = 0; i < CRATER_LUT_N; i++) {
  const nr = (i / (CRATER_LUT_N - 1)) * CRATER_LUT_MAX;
  if (nr < 1.0) {
    CRATER_BOWL[i] = Math.pow(Math.cos(nr * Math.PI * 0.5), 1.35);
    CRATER_SCORCH[i] = (1 - smoothstep(0.65, 1.05, nr)) * 0.95;
    CRATER_CORE[i] = 1 - smoothstep(0.25, 0.95, nr);
    CRATER_HEAT[i] = (1 - smoothstep(0.55, 1.08, nr)) * 0.92;
    CRATER_GLASSY[i] = (1 - smoothstep(0.18, 0.82, nr)) * 0.98;
  } else {
    const rt = (nr - 1.0) / 0.5;
    const rimBell = Math.sin(rt * Math.PI) * (1 - rt * 0.35);
    CRATER_RIM_DH[i] = rimBell * 0.24;
    CRATER_RIM_DUST[i] = rimBell * 0.95;
    CRATER_SCORCH[i] = (1 - smoothstep(1.0, 1.35, nr)) * 0.55;
    CRATER_HEAT[i] = (1 - smoothstep(1.0, 1.24, nr)) * 0.72;
  }
  CRATER_RAY_ENV[i] = smoothstep(0.12, 0.35, nr) * (1 - smoothstep(0.85, 1.38, nr)) * 0.95;
  const ringA = Math.exp(-Math.pow((nr - 0.48) / 0.075, 2)) * 0.65;
  const ringB = Math.exp(-Math.pow((nr - 0.94) / 0.07, 2)) * 0.85;
  CRATER_RING[i] = ringA + ringB;
}

/** 焦灼淺坑徑向預計算核（128 格涵蓋 nr ∈ [0, 1.32]） */
const SCORCH_LUT_N = 128;
const SCORCH_LUT_MAX = 1.32;
const SCORCH_LUT_SCALE = (SCORCH_LUT_N - 1) / SCORCH_LUT_MAX;
const SCORCH_BOWL = new Float32Array(SCORCH_LUT_N);
const SCORCH_RIM_DH = new Float32Array(SCORCH_LUT_N);
const SCORCH_RIM_DUST = new Float32Array(SCORCH_LUT_N);
const SCORCH_MARK = new Float32Array(SCORCH_LUT_N);
const SCORCH_HEAT = new Float32Array(SCORCH_LUT_N);
const SCORCH_CORE = new Float32Array(SCORCH_LUT_N);
const SCORCH_RAY_ENV = new Float32Array(SCORCH_LUT_N);

for (let i = 0; i < SCORCH_LUT_N; i++) {
  const nr = (i / (SCORCH_LUT_N - 1)) * SCORCH_LUT_MAX;
  if (nr < 1.0) {
    SCORCH_BOWL[i] = Math.cos(nr * Math.PI * 0.5);
    SCORCH_MARK[i] = 1 - smoothstep(0.35, 1.08, nr);
    SCORCH_HEAT[i] = (1 - smoothstep(0.25, 1.0, nr)) * 0.88;
    SCORCH_CORE[i] = (1 - smoothstep(0.1, 0.75, nr)) * 0.62;
  } else {
    const rt = (nr - 1.0) / 0.32;
    const s = Math.sin(rt * Math.PI);
    SCORCH_RIM_DH[i] = s * 0.18;
    SCORCH_RIM_DUST[i] = s * 0.45;
    SCORCH_MARK[i] = (1 - rt) * 0.38;
  }
  SCORCH_RAY_ENV[i] = (1 - smoothstep(0.3, 1.15, nr)) * 0.65;
}

/**
 * 主浮空島高度偏移與灼熱場（CPU Float32Array + GPU 雙 DataTexture）：
 * - `deformTex`（RGBA16F）：R=高度偏移(m)、G=永久焦黑、B=裂紋網、A=玻璃態熔底
 * - `heatTex`（RGBA8）：R=裂紋與坑緣餘熱、G=核心熔岩熱度、B=翻起碎岩粉塵、A=大招金白熱色權重
 */
export class TerrainField {
  readonly gridSize = TERRAIN_GRID_SIZE;
  readonly worldHalf = TERRAIN_WORLD_HALF;
  readonly worldSize = TERRAIN_WORLD_SIZE;
  readonly cellSize = TERRAIN_CELL_SIZE;

  readonly heightGrid: Float32Array;
  private readonly scorchGrid: Float32Array;
  private readonly crackGrid: Float32Array;
  private readonly glassyGrid: Float32Array;
  private readonly heatGrid: Float32Array;
  private readonly coreHeatGrid: Float32Array;
  private readonly rimDustGrid: Float32Array;
  private readonly tintGrid: Float32Array;
  /** 預計算浮空島邊緣保護遮罩：距懸崖外緣 1.5 m 內嚴格為 0，防止炸穿島邊 */
  private readonly edgeMask: Float32Array;

  private readonly deformData: Uint16Array;
  private readonly heatData: Uint8Array;
  readonly deformTex: DataTexture;
  readonly heatTex: DataTexture;

  private hasActiveHeat = false;
  private coolMinX = TERRAIN_GRID_SIZE;
  private coolMaxX = -1;
  private coolMinZ = TERRAIN_GRID_SIZE;
  private coolMaxZ = -1;
  private heatUploadAccum = 0;
  /** 追蹤是否尚待整張初始化／重置上傳，一旦完成即改採 Texture.updateRanges 矩形局部上傳 */
  private deformFullUpload = true;
  private heatFullUpload = true;
  /** 最近一次印記實際寫入 GPU 的 texel 數（供 ?debug 效能報表驗證局部上傳比例） */
  lastDirtyTexels = 0;
  lastUploadPrepMs = 0;

  constructor() {
    const n = TERRAIN_GRID_SIZE * TERRAIN_GRID_SIZE;
    this.heightGrid = new Float32Array(n);
    this.scorchGrid = new Float32Array(n);
    this.crackGrid = new Float32Array(n);
    this.glassyGrid = new Float32Array(n);
    this.heatGrid = new Float32Array(n);
    this.coreHeatGrid = new Float32Array(n);
    this.rimDustGrid = new Float32Array(n);
    this.tintGrid = new Float32Array(n);
    this.edgeMask = new Float32Array(n);

    this.deformData = new Uint16Array(n * 4);
    this.heatData = new Uint8Array(n * 4);
    this.deformTex = new DataTexture(this.deformData, TERRAIN_GRID_SIZE, TERRAIN_GRID_SIZE, RGBAFormat, HalfFloatType);
    this.deformTex.minFilter = LinearFilter;
    this.deformTex.magFilter = LinearFilter;
    this.deformTex.wrapS = ClampToEdgeWrapping;
    this.deformTex.wrapT = ClampToEdgeWrapping;
    this.deformTex.generateMipmaps = false;
    this.deformTex.onUpdate = () => { this.deformFullUpload = false; };
    this.deformTex.needsUpdate = true;

    this.heatTex = new DataTexture(this.heatData, TERRAIN_GRID_SIZE, TERRAIN_GRID_SIZE, RGBAFormat, UnsignedByteType);
    this.heatTex.minFilter = LinearFilter;
    this.heatTex.magFilter = LinearFilter;
    this.heatTex.wrapS = ClampToEdgeWrapping;
    this.heatTex.wrapT = ClampToEdgeWrapping;
    this.heatTex.generateMipmaps = false;
    this.heatTex.onUpdate = () => { this.heatFullUpload = false; };
    this.heatTex.needsUpdate = true;

    this.precomputeEdgeMask();
  }

  /**
   * 僅將受影響之 texel 矩形逐行登記至 Texture.updateRanges，讓 WebGLTextures 以 texSubImage2D 局部上傳，
   * 避免整張 224×224（50,176 texels）全圖重傳。
   */
  private markRectDirty(
    tex: DataTexture,
    fullUpload: boolean,
    ix0: number,
    ix1: number,
    iz0: number,
    iz1: number,
  ): void {
    if (!fullUpload) {
      const N = TERRAIN_GRID_SIZE;
      const rowSpan = (ix1 - ix0 + 1) * 4;
      for (let iz = iz0; iz <= iz1; iz++) {
        tex.addUpdateRange((iz * N + ix0) * 4, rowSpan);
      }
    }
    tex.needsUpdate = true;
  }

  private precomputeEdgeMask(): void {
    const N = TERRAIN_GRID_SIZE;
    for (let iz = 0; iz < N; iz++) {
      const wz = ((iz + 0.5) / N - 0.5) * TERRAIN_WORLD_SIZE;
      for (let ix = 0; ix < N; ix++) {
        const wx = ((ix + 0.5) / N - 0.5) * TERRAIN_WORLD_SIZE;
        const r = Math.hypot(wx, wz);
        const edge = islandEdgeRadius(Math.atan2(wz, wx));
        this.edgeMask[iz * N + ix] = 1 - smoothstep(edge - 4.8, edge - 1.5, r);
      }
    }
  }

  /** 雙線性內插取樣世界座標 (x, z) 處之高度偏移（m），供 sampleIslandHeight 即時呼叫 */
  sampleOffset(x: number, z: number): number {
    const u = (x + TERRAIN_WORLD_HALF) / TERRAIN_WORLD_SIZE;
    const v = (z + TERRAIN_WORLD_HALF) / TERRAIN_WORLD_SIZE;
    if (u <= 0 || u >= 1 || v <= 0 || v >= 1) return 0;
    const N = TERRAIN_GRID_SIZE;
    const gx = u * N - 0.5;
    const gz = v * N - 0.5;
    const x0 = Math.max(0, Math.min(N - 1, Math.floor(gx)));
    const z0 = Math.max(0, Math.min(N - 1, Math.floor(gz)));
    const x1 = Math.min(N - 1, x0 + 1);
    const z1 = Math.min(N - 1, z0 + 1);
    const fx = Math.max(0, Math.min(1, gx - x0));
    const fz = Math.max(0, Math.min(1, gz - z0));
    const h = this.heightGrid;
    const r0 = z0 * N;
    const r1 = z1 * N;
    const a = h[r0 + x0]! * (1 - fx) + h[r0 + x1]! * fx;
    const b = h[r1 + x0]! * (1 - fx) + h[r1 + x1]! * fx;
    return a * (1 - fz) + b * fz;
  }

  /** 將印記寫入高度偏移場與灼熱場，回傳受影響世界包圍盒（未命中主島則回傳 null） */
  applyStamp(
    kind: TerrainStampKind,
    cx: number,
    cz: number,
    radius: number,
    depth: number,
    dirX: number,
    dirZ: number,
    length: number,
    glassy: boolean,
  ): TerrainBoundsXZ | null {
    const N = TERRAIN_GRID_SIZE;
    const outerR = kind === 'crater' ? radius * 1.52 : kind === 'scorch' ? radius * 1.35 : radius * 1.45;
    const halfLen = (kind === 'trench' || kind === 'fissure') ? length * 0.5 : 0;
    const spanX = Math.abs(dirX) * halfLen + outerR + 0.5;
    const spanZ = Math.abs(dirZ) * halfLen + outerR + 0.5;

    const minX = Math.max(-TERRAIN_WORLD_HALF, cx - spanX);
    const maxX = Math.min(TERRAIN_WORLD_HALF, cx + spanX);
    const minZ = Math.max(-TERRAIN_WORLD_HALF, cz - spanZ);
    const maxZ = Math.min(TERRAIN_WORLD_HALF, cz + spanZ);
    if (minX >= maxX || minZ >= maxZ) return null;

    const ix0 = Math.max(0, Math.floor(((minX + TERRAIN_WORLD_HALF) / TERRAIN_WORLD_SIZE) * N));
    const ix1 = Math.min(N - 1, Math.ceil(((maxX + TERRAIN_WORLD_HALF) / TERRAIN_WORLD_SIZE) * N));
    const iz0 = Math.max(0, Math.floor(((minZ + TERRAIN_WORLD_HALF) / TERRAIN_WORLD_SIZE) * N));
    const iz1 = Math.min(N - 1, Math.ceil(((maxZ + TERRAIN_WORLD_HALF) / TERRAIN_WORLD_SIZE) * N));

    const safeR = Math.max(0.4, radius);
    const invSafeR = 1 / safeR;
    const safeD = Math.max(0.05, Math.min(MAX_TOTAL_DEPTH, depth));
    const phase = cx * 0.73 + cz * 1.19;
    const coreMul = glassy ? 1.0 : 0.85;
    const craterMaxSq = (safeR * 1.65) * (safeR * 1.65);
    const scorchMaxSq = (safeR * 1.32) * (safeR * 1.32);

    const hGrid = this.heightGrid;
    const sGrid = this.scorchGrid;
    const cGrid = this.crackGrid;
    const gGrid = this.glassyGrid;
    const htGrid = this.heatGrid;
    const chGrid = this.coreHeatGrid;
    const rGrid = this.rimDustGrid;
    const tGrid = this.tintGrid;
    const eMask = this.edgeMask;
    const defData = this.deformData;
    const htData = this.heatData;

    let dirtyX0 = N;
    let dirtyX1 = -1;
    let dirtyZ0 = N;
    let dirtyZ1 = -1;

    for (let iz = iz0; iz <= iz1; iz++) {
      const wz = ((iz + 0.5) / N - 0.5) * TERRAIN_WORLD_SIZE;
      const dz = wz - cz;
      const dzSq = dz * dz;
      const rowOff = iz * N;
      for (let ix = ix0; ix <= ix1; ix++) {
        const idx = rowOff + ix;
        const mask = eMask[idx]!;
        if (mask <= 0.001) continue;

        const wx = ((ix + 0.5) / N - 0.5) * TERRAIN_WORLD_SIZE;
        const dx = wx - cx;

        let dh = 0;
        let scorchAdd = 0;
        let crackAdd = 0;
        let glassyAdd = 0;
        let heatAdd = 0;
        let coreAdd = 0;
        let rimAdd = 0;

        if (kind === 'crater') {
          const distSq = dx * dx + dzSq;
          if (distSq > craterMaxSq) continue;
          const dist = Math.sqrt(distSq);
          const ang = Math.atan2(dz, dx);
          // 隕石坑不規則岩緣起伏（預計算查表 + 快速三角函數）
          const wobble = 1 + fastSin(ang * 3 + phase) * 0.055 + fastCos(ang * 5 - phase * 1.4) * 0.04;
          const nr = dist * invSafeR / wobble;
          if (nr > 1.5) continue;

          const k = (nr * CRATER_LUT_SCALE) | 0;
          const nBase = fastNoise2(wx * 0.85, wz * 0.85);
          if (nr < 1.0) {
            const floorRough = (nBase - 0.5) * 0.14 * safeD * (1 - nr * 0.5);
            dh = -(CRATER_BOWL[k]! * safeD + floorRough);
            scorchAdd = CRATER_SCORCH[k]!;
            coreAdd = CRATER_CORE[k]! * coreMul;
            const hBase = CRATER_HEAT[k]!;
            heatAdd = coreAdd * 0.9 > hBase ? coreAdd * 0.9 : hBase;
            if (glassy) glassyAdd = CRATER_GLASSY[k]!;
          } else {
            const jag = 0.78 + 0.44 * nBase;
            dh = CRATER_RIM_DH[k]! * safeD * jag;
            rimAdd = CRATER_RIM_DUST[k]!;
            scorchAdd = CRATER_SCORCH[k]!;
            heatAdd = CRATER_HEAT[k]!;
          }

          // 放射裂紋 + 同心震裂環（預計算包絡 + 乘法十次方取代 Math.pow）
          const sRay = Math.abs(fastSin(ang * 6.0 + nBase * 2.4 + phase));
          const s2 = sRay * sRay;
          const s4 = s2 * s2;
          const rayWave = s4 * s4 * s2;
          const rawCrack = rayWave * CRATER_RAY_ENV[k]! + CRATER_RING[k]! * (0.55 + 0.45 * fastNoise2(wx * 1.4, wz * 1.4));
          crackAdd = rawCrack > 1 ? 1 : rawCrack;
          if (crackAdd > 0.15 && crackAdd * 0.95 > heatAdd) heatAdd = crackAdd * 0.95;
        } else if (kind === 'scorch') {
          const distSq = dx * dx + dzSq;
          if (distSq > scorchMaxSq) continue;
          const nr = Math.sqrt(distSq) * invSafeR;
          if (nr > 1.32) continue;
          const k = (nr * SCORCH_LUT_SCALE) | 0;
          const n = fastNoise2(wx * 1.15, wz * 1.15);
          if (nr < 1.0) {
            dh = -SCORCH_BOWL[k]! * safeD * (0.85 + 0.3 * n);
            scorchAdd = SCORCH_MARK[k]! * (0.75 + 0.25 * n);
            heatAdd = SCORCH_HEAT[k]!;
            coreAdd = SCORCH_CORE[k]!;
          } else {
            dh = SCORCH_RIM_DH[k]! * safeD;
            rimAdd = SCORCH_RIM_DUST[k]!;
            scorchAdd = SCORCH_MARK[k]!;
          }
          const ang = Math.atan2(dz, dx);
          const sRay = Math.abs(fastSin(ang * 5.0 + n * 2.2));
          const s2 = sRay * sRay;
          const s4 = s2 * s2;
          crackAdd = s4 * s4 * SCORCH_RAY_ENV[k]!;
        } else {
          // trench（風刃溝槽）或 fissure（熔脈地裂）：沿 (dirX, dirZ) 局部座標
          const along = dx * dirX + dz * dirZ;
          const clampedAlong = along < -halfLen ? -halfLen : along > halfLen ? halfLen : along;
          const endDist = Math.abs(along - clampedAlong);
          const jitter = kind === 'fissure'
            ? (fastNoise2(along * 0.55 + phase, 2.3) - 0.5) * safeR * 0.65
            : 0;
          const across = Math.abs(-dx * dirZ + dz * dirX - jitter);
          const nr = Math.sqrt(across * across + endDist * endDist) * invSafeR;
          if (nr > 1.42) continue;
          if (kind === 'trench') {
            if (nr < 1.0) {
              const t1 = 1 - nr * nr;
              dh = -t1 * Math.sqrt(Math.sqrt(t1)) * safeD;
              scorchAdd = (1 - nr) * 0.32;
              rimAdd = (1 - nr) * 0.55;
            } else {
              const s = fastSin(((nr - 1.0) / 0.42) * Math.PI);
              dh = s * safeD * 0.28;
              rimAdd = s * 0.72;
            }
          } else {
            const q = nr / 0.42;
            const cleft = Math.exp(-q * q);
            if (nr < 0.72) {
              dh = -cleft * safeD;
              crackAdd = cleft * 1.25 > 1 ? 1 : cleft * 1.25;
              coreAdd = cleft;
              heatAdd = cleft * 1.15 > 1 ? 1 : cleft * 1.15;
              scorchAdd = (1 - smoothstep(0.2, 1.0, nr)) * 0.82;
            } else {
              const rt = (nr - 0.72) / 0.7;
              const s = fastSin(rt * Math.PI);
              dh = s * safeD * 0.22;
              rimAdd = s * 0.75;
              scorchAdd = (1 - rt) * 0.48;
              heatAdd = (1 - smoothstep(0.72, 1.1, nr)) * 0.52;
            }
          }
        }

        const prevH = hGrid[idx]!;
        let nextH = prevH + dh * mask;
        // 若目標為深坑，避免相鄰坑緣過度蓋回已炸出的深坑；並嚴格限制於 [-5.0, +1.8] m
        if (dh < 0 && prevH < 0) {
          const blendH = prevH * 0.65 + dh * mask;
          nextH = blendH < prevH ? blendH : prevH;
        }
        if (nextH < -MAX_TOTAL_DEPTH) nextH = -MAX_TOTAL_DEPTH;
        else if (nextH > MAX_RIM_HEIGHT) nextH = MAX_RIM_HEIGHT;
        hGrid[idx] = nextH;

        const mS = scorchAdd * mask;
        const mC = crackAdd * mask;
        const mG = glassyAdd * mask;
        const mH = heatAdd * mask;
        const mCo = coreAdd * mask;
        const mR = rimAdd * mask;

        const nextScorch = mS > sGrid[idx]! ? (mS > 1 ? 1 : mS) : sGrid[idx]!;
        const nextCrack = mC > cGrid[idx]! ? (mC > 1 ? 1 : mC) : cGrid[idx]!;
        const nextGlassy = mG > gGrid[idx]! ? (mG > 1 ? 1 : mG) : gGrid[idx]!;
        const nextHeat = mH > htGrid[idx]! ? (mH > 1 ? 1 : mH) : htGrid[idx]!;
        const nextCore = mCo > chGrid[idx]! ? (mCo > 1 ? 1 : mCo) : chGrid[idx]!;
        const nextRim = mR > rGrid[idx]! ? (mR > 1 ? 1 : mR) : rGrid[idx]!;
        const prevTint = tGrid[idx]!;
        const nextTint = glassy && heatAdd > 0.1
          ? (prevTint > 0.95 ? prevTint : 0.95)
          : heatAdd > 0.25 ? prevTint * 0.4 : prevTint;

        sGrid[idx] = nextScorch;
        cGrid[idx] = nextCrack;
        gGrid[idx] = nextGlassy;
        htGrid[idx] = nextHeat;
        chGrid[idx] = nextCore;
        rGrid[idx] = nextRim;
        tGrid[idx] = nextTint;

        const o4 = idx * 4;
        defData[o4] = toHeightHalf(nextH);
        defData[o4 + 1] = toUnitHalf(nextScorch);
        defData[o4 + 2] = toUnitHalf(nextCrack);
        defData[o4 + 3] = toUnitHalf(nextGlassy);

        htData[o4] = (nextHeat * 255 + 0.5) | 0;
        htData[o4 + 1] = (nextCore * 255 + 0.5) | 0;
        htData[o4 + 2] = (nextRim * 255 + 0.5) | 0;
        htData[o4 + 3] = (nextTint * 255 + 0.5) | 0;

        if (ix < dirtyX0) dirtyX0 = ix;
        if (ix > dirtyX1) dirtyX1 = ix;
        if (iz < dirtyZ0) dirtyZ0 = iz;
        if (iz > dirtyZ1) dirtyZ1 = iz;
      }
    }

    if (dirtyX1 < dirtyX0) {
      this.lastDirtyTexels = 0;
      this.lastUploadPrepMs = 0;
      return null;
    }

    const tUp0 = performance.now();
    this.markRectDirty(this.deformTex, this.deformFullUpload, dirtyX0, dirtyX1, dirtyZ0, dirtyZ1);
    this.markRectDirty(this.heatTex, this.heatFullUpload, dirtyX0, dirtyX1, dirtyZ0, dirtyZ1);
    this.lastUploadPrepMs = performance.now() - tUp0;
    this.lastDirtyTexels = (dirtyX1 - dirtyX0 + 1) * (dirtyZ1 - dirtyZ0 + 1);

    if (kind !== 'trench') {
      this.hasActiveHeat = true;
      if (dirtyX0 < this.coolMinX) this.coolMinX = dirtyX0;
      if (dirtyX1 > this.coolMaxX) this.coolMaxX = dirtyX1;
      if (dirtyZ0 < this.coolMinZ) this.coolMinZ = dirtyZ0;
      if (dirtyZ1 > this.coolMaxZ) this.coolMaxZ = dirtyZ1;
    }

    return { minX, maxX, minZ, maxZ };
  }

  /**
   * 推進熔岩坑與裂紋餘熱冷卻（約 6 秒由白熱／熔橙冷卻為焦黑冷岩，冷卻後零成本停止上傳）。
   */
  update(dt: number): void {
    if (!this.hasActiveHeat || dt <= 0) return;
    const safeDt = Math.min(0.1, dt);
    const decayRim = Math.exp(-safeDt / 1.95);
    const decayCore = Math.exp(-safeDt / 2.25);
    const N = TERRAIN_GRID_SIZE;
    let maxHeat = 0;

    for (let iz = this.coolMinZ; iz <= this.coolMaxZ; iz++) {
      const rowOff = iz * N;
      for (let ix = this.coolMinX; ix <= this.coolMaxX; ix++) {
        const idx = rowOff + ix;
        let h = this.heatGrid[idx]! * decayRim;
        let c = this.coreHeatGrid[idx]! * decayCore;
        if (h < 0.004) h = 0;
        if (c < 0.004) c = 0;
        this.heatGrid[idx] = h;
        this.coreHeatGrid[idx] = c;
        if (h > maxHeat) maxHeat = h;
        if (c > maxHeat) maxHeat = c;
        const o4 = idx * 4;
        this.heatData[o4] = (h * 255 + 0.5) | 0;
        this.heatData[o4 + 1] = (c * 255 + 0.5) | 0;
      }
    }

    this.heatUploadAccum += safeDt;
    if (maxHeat <= 0) {
      this.markRectDirty(this.heatTex, this.heatFullUpload, this.coolMinX, this.coolMaxX, this.coolMinZ, this.coolMaxZ);
      this.hasActiveHeat = false;
      this.coolMinX = N;
      this.coolMaxX = -1;
      this.coolMinZ = N;
      this.coolMaxZ = -1;
      this.heatUploadAccum = 0;
    } else if (this.heatUploadAccum >= 0.033) {
      this.markRectDirty(this.heatTex, this.heatFullUpload, this.coolMinX, this.coolMaxX, this.coolMinZ, this.coolMaxZ);
      this.heatUploadAccum = 0;
    }
  }

  /** 對局重開時還原全島高度偏移、焦痕與餘熱貼圖 */
  reset(): void {
    this.heightGrid.fill(0);
    this.scorchGrid.fill(0);
    this.crackGrid.fill(0);
    this.glassyGrid.fill(0);
    this.heatGrid.fill(0);
    this.coreHeatGrid.fill(0);
    this.rimDustGrid.fill(0);
    this.tintGrid.fill(0);
    this.deformData.fill(0);
    this.heatData.fill(0);
    this.deformTex.clearUpdateRanges();
    this.heatTex.clearUpdateRanges();
    this.deformFullUpload = true;
    this.heatFullUpload = true;
    this.deformTex.needsUpdate = true;
    this.heatTex.needsUpdate = true;
    this.hasActiveHeat = false;
    this.coolMinX = TERRAIN_GRID_SIZE;
    this.coolMaxX = -1;
    this.coolMinZ = TERRAIN_GRID_SIZE;
    this.coolMaxZ = -1;
    this.lastDirtyTexels = 0;
    this.lastUploadPrepMs = 0;
  }

  dispose(): void {
    this.deformTex.dispose();
    this.heatTex.dispose();
  }
}
