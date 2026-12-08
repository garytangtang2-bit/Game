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

/** 輕量 2D 雜湊噪聲（用於坑緣自然不規則起伏與放射裂紋） */
function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function noise2(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi);
  const b = hash2(xi + 1, zi);
  const c = hash2(xi, zi + 1);
  const d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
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
    this.deformTex.needsUpdate = true;

    this.heatTex = new DataTexture(this.heatData, TERRAIN_GRID_SIZE, TERRAIN_GRID_SIZE, RGBAFormat, UnsignedByteType);
    this.heatTex.minFilter = LinearFilter;
    this.heatTex.magFilter = LinearFilter;
    this.heatTex.wrapS = ClampToEdgeWrapping;
    this.heatTex.wrapT = ClampToEdgeWrapping;
    this.heatTex.generateMipmaps = false;
    this.heatTex.needsUpdate = true;

    this.precomputeEdgeMask();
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
    const safeD = Math.max(0.05, Math.min(MAX_TOTAL_DEPTH, depth));
    const phase = cx * 0.73 + cz * 1.19;
    let touched = false;

    for (let iz = iz0; iz <= iz1; iz++) {
      const wz = ((iz + 0.5) / N - 0.5) * TERRAIN_WORLD_SIZE;
      const dz = wz - cz;
      const rowOff = iz * N;
      for (let ix = ix0; ix <= ix1; ix++) {
        const idx = rowOff + ix;
        const mask = this.edgeMask[idx]!;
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
          const dist = Math.hypot(dx, dz);
          const ang = Math.atan2(dz, dx);
          // 隕石坑不規則岩緣起伏（模仿 meteor-strike 火山岩坑輪廓）
          const wobble = 1 + Math.sin(ang * 3 + phase) * 0.055 + Math.cos(ang * 5 - phase * 1.4) * 0.04;
          const nr = dist / (safeR * wobble);
          if (nr > 1.5) continue;

          if (nr < 1.0) {
            const bowl = Math.pow(Math.cos(nr * Math.PI * 0.5), 1.35);
            const floorRough = (noise2(wx * 0.9, wz * 0.9) - 0.5) * 0.14 * safeD * (1 - nr * 0.5);
            dh = -(bowl * safeD + floorRough);
            scorchAdd = (1 - smoothstep(0.65, 1.05, nr)) * 0.95;
            coreAdd = (1 - smoothstep(0.25, 0.95, nr)) * (glassy ? 1.0 : 0.85);
            heatAdd = Math.max(coreAdd * 0.9, (1 - smoothstep(0.55, 1.08, nr)) * 0.92);
            if (glassy) glassyAdd = (1 - smoothstep(0.18, 0.82, nr)) * 0.98;
          } else {
            // 坑緣隆起唇壁（nr ∈ [1.0, 1.5]）
            const rt = (nr - 1.0) / 0.5;
            const rimBell = Math.sin(rt * Math.PI) * (1 - rt * 0.35);
            const jag = 0.78 + 0.44 * noise2(wx * 0.85 + 3.1, wz * 0.85 - 1.7);
            dh = rimBell * safeD * 0.24 * jag;
            rimAdd = rimBell * 0.95;
            scorchAdd = (1 - smoothstep(1.0, 1.35, nr)) * 0.55;
            heatAdd = (1 - smoothstep(1.0, 1.24, nr)) * 0.72;
          }

          // 放射裂紋 + 同心震裂環（參考 meteor-strike createCraterDataTexture）
          const rayWave = Math.pow(Math.abs(Math.sin(ang * 6.0 + noise2(wx * 0.7, wz * 0.7) * 2.4 + phase)), 10.0);
          const rayEnv = smoothstep(0.12, 0.35, nr) * (1 - smoothstep(0.85, 1.38, nr));
          const ringA = Math.exp(-Math.pow((nr - 0.48) / 0.075, 2)) * 0.65;
          const ringB = Math.exp(-Math.pow((nr - 0.94) / 0.07, 2)) * 0.85;
          crackAdd = Math.min(1, rayWave * rayEnv * 0.95 + (ringA + ringB) * (0.55 + 0.45 * noise2(wx * 1.4, wz * 1.4)));
          if (crackAdd > 0.15) heatAdd = Math.max(heatAdd, crackAdd * 0.95);
        } else if (kind === 'scorch') {
          const dist = Math.hypot(dx, dz);
          const nr = dist / safeR;
          if (nr > 1.32) continue;
          const n = noise2(wx * 1.15, wz * 1.15);
          if (nr < 1.0) {
            dh = -Math.cos(nr * Math.PI * 0.5) * safeD * (0.85 + 0.3 * n);
            scorchAdd = (1 - smoothstep(0.35, 1.08, nr)) * (0.75 + 0.25 * n);
            heatAdd = (1 - smoothstep(0.25, 1.0, nr)) * 0.88;
            coreAdd = (1 - smoothstep(0.1, 0.75, nr)) * 0.62;
          } else {
            const rt = (nr - 1.0) / 0.32;
            dh = Math.sin(rt * Math.PI) * safeD * 0.18;
            rimAdd = Math.sin(rt * Math.PI) * 0.45;
            scorchAdd = (1 - rt) * 0.38;
          }
          const ang = Math.atan2(dz, dx);
          const rays = Math.pow(Math.abs(Math.sin(ang * 5.0 + n * 2.2)), 8.0) * (1 - smoothstep(0.3, 1.15, nr));
          crackAdd = rays * 0.65;
        } else {
          // trench（風刃溝槽）或 fissure（熔脈地裂）：沿 (dirX, dirZ) 局部座標
          const along = dx * dirX + dz * dirZ;
          const clampedAlong = Math.max(-halfLen, Math.min(halfLen, along));
          const endDist = Math.abs(along - clampedAlong);
          const jitter = kind === 'fissure'
            ? (noise2(along * 0.55 + phase, 2.3) - 0.5) * safeR * 0.65
            : 0;
          const across = Math.abs(-dx * dirZ + dz * dirX - jitter);
          const segDist = Math.hypot(across, endDist);
          const nr = segDist / safeR;
          if (nr > 1.42) continue;
          if (kind === 'trench') {
            if (nr < 1.0) {
              dh = -Math.pow(1 - nr * nr, 1.2) * safeD;
              scorchAdd = (1 - nr) * 0.32;
              rimAdd = (1 - nr) * 0.55;
            } else {
              const rt = (nr - 1.0) / 0.42;
              dh = Math.sin(rt * Math.PI) * safeD * 0.28;
              rimAdd = Math.sin(rt * Math.PI) * 0.72;
            }
          } else {
            // fissure：窄深 V 形地裂 + 兩側頂起岩唇 + 強烈熔岩脈
            const cleft = Math.exp(-Math.pow(nr / 0.42, 2));
            if (nr < 0.72) {
              dh = -cleft * safeD;
              crackAdd = Math.min(1, cleft * 1.25);
              coreAdd = cleft;
              heatAdd = Math.min(1, cleft * 1.15);
              scorchAdd = (1 - smoothstep(0.2, 1.0, nr)) * 0.82;
            } else {
              const rt = (nr - 0.72) / 0.7;
              dh = Math.sin(rt * Math.PI) * safeD * 0.22;
              rimAdd = Math.sin(rt * Math.PI) * 0.75;
              scorchAdd = (1 - rt) * 0.48;
              heatAdd = (1 - smoothstep(0.72, 1.1, nr)) * 0.52;
            }
          }
        }

        const prevH = this.heightGrid[idx]!;
        let nextH = prevH + dh * mask;
        // 若目標為深坑，避免相鄰坑緣過度蓋回已炸出的深坑；並嚴格限制於 [-5.0, +1.8] m
        if (dh < 0 && prevH < 0) nextH = Math.min(prevH, prevH * 0.65 + dh * mask);
        nextH = Math.max(-MAX_TOTAL_DEPTH, Math.min(MAX_RIM_HEIGHT, nextH));
        this.heightGrid[idx] = nextH;

        const nextScorch = Math.min(1, Math.max(this.scorchGrid[idx]!, scorchAdd * mask));
        const nextCrack = Math.min(1, Math.max(this.crackGrid[idx]!, crackAdd * mask));
        const nextGlassy = Math.min(1, Math.max(this.glassyGrid[idx]!, glassyAdd * mask));
        const nextHeat = Math.min(1, Math.max(this.heatGrid[idx]!, heatAdd * mask));
        const nextCore = Math.min(1, Math.max(this.coreHeatGrid[idx]!, coreAdd * mask));
        const nextRim = Math.min(1, Math.max(this.rimDustGrid[idx]!, rimAdd * mask));
        const nextTint = glassy && heatAdd > 0.1
          ? Math.max(this.tintGrid[idx]!, 0.95)
          : heatAdd > 0.25 ? this.tintGrid[idx]! * 0.4 : this.tintGrid[idx]!;

        this.scorchGrid[idx] = nextScorch;
        this.crackGrid[idx] = nextCrack;
        this.glassyGrid[idx] = nextGlassy;
        this.heatGrid[idx] = nextHeat;
        this.coreHeatGrid[idx] = nextCore;
        this.rimDustGrid[idx] = nextRim;
        this.tintGrid[idx] = nextTint;

        const o4 = idx * 4;
        this.deformData[o4] = DataUtils.toHalfFloat(nextH);
        this.deformData[o4 + 1] = DataUtils.toHalfFloat(nextScorch);
        this.deformData[o4 + 2] = DataUtils.toHalfFloat(nextCrack);
        this.deformData[o4 + 3] = DataUtils.toHalfFloat(nextGlassy);

        this.heatData[o4] = Math.round(nextHeat * 255);
        this.heatData[o4 + 1] = Math.round(nextCore * 255);
        this.heatData[o4 + 2] = Math.round(nextRim * 255);
        this.heatData[o4 + 3] = Math.round(nextTint * 255);
        touched = true;
      }
    }

    if (!touched) return null;
    this.deformTex.needsUpdate = true;
    this.heatTex.needsUpdate = true;

    if (kind !== 'trench') {
      this.hasActiveHeat = true;
      if (ix0 < this.coolMinX) this.coolMinX = ix0;
      if (ix1 > this.coolMaxX) this.coolMaxX = ix1;
      if (iz0 < this.coolMinZ) this.coolMinZ = iz0;
      if (iz1 > this.coolMaxZ) this.coolMaxZ = iz1;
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
      this.hasActiveHeat = false;
      this.coolMinX = N;
      this.coolMaxX = -1;
      this.coolMinZ = N;
      this.coolMaxZ = -1;
      this.heatTex.needsUpdate = true;
      this.heatUploadAccum = 0;
    } else if (this.heatUploadAccum >= 0.033) {
      this.heatTex.needsUpdate = true;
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
    this.deformTex.needsUpdate = true;
    this.heatTex.needsUpdate = true;
    this.hasActiveHeat = false;
    this.coolMinX = TERRAIN_GRID_SIZE;
    this.coolMaxX = -1;
    this.coolMinZ = TERRAIN_GRID_SIZE;
    this.coolMaxZ = -1;
  }

  dispose(): void {
    this.deformTex.dispose();
    this.heatTex.dispose();
  }
}
