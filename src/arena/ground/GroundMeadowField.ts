import { Color, Euler, Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import type { QualityLevel } from '../../render/Quality';
import { createSeededRng } from '../destruction/generators';
import { islandEdgeRadius, sampleIslandHeight, sampleTerrainNormal } from '../islandGeo';
import type { TerrainDeformEvent } from '../terrain/types';
import {
  buildMeadowTuftGeometry, createMeadowGrassMaterial, FINE_GRASS, MEADOW_TUFT_MAX_HEIGHT, type MeadowMaterialBundle,
} from './GroundMeadowGeo';
import { curvedStonePathFactor, distToDeformStamp, isInsideBuildingFootprint } from './GroundPathField';

/** 每個草叢實例在 Float32Array 中的步幅：[x, z, sx, sy, sz, yaw] */
const TUFT_STRIDE = 6;

interface MeadowQuad {
  readonly mesh: InstancedMesh;
  /** 緊湊連續浮點陣列（每實例 24 bytes），取代數千個 JS 物件與常駐 Matrix4 */
  readonly data: Float32Array;
  /** 0 = 完好，1 = 彈坑內隱藏，2 = 坑緣倒伏 */
  readonly state: Uint8Array;
  /** 僅於地形打窿時按需保存受影響實例之原始 16-float 矩陣，供 reset() 還原 */
  readonly deformedOrig: Map<number, Float32Array>;
  readonly maxCount: number;
}

/** GR1（Gary 12-10：草地太少草）：中畫質 0.72 → 0.85；截斷時近鏡（主戰區）草叢排先，遠處先減 */
const QUALITY_FRAC: Readonly<Record<QualityLevel, number>> = { low: 0.28, medium: 0.85, high: 1.0 };
/** 主戰區（以 (0, 4) 為中心）半徑：此範圍內每格加多一叢細草，草與草之間唔再見光地 */
const DENSE_FOCUS_RADIUS = 24;
const FADE_RANGE_BY_QUALITY: Readonly<Record<QualityLevel, readonly [number, number]>> = {
  low: [26, 38],
  medium: [38, 52],
  high: [52, 68],
};

/** 陽光黃綠與深橄欖草色盤（深淺交替，亮面暖黃綠 #a8c04e、暗面深橄欖 #567d2c） */
const MEADOW_PALETTE: readonly string[] = FINE_GRASS
  ? ['#5cb433', '#68be38', '#52a82e', '#74c43c', '#4ea02c', '#7ecb42', '#60b034', '#58aa30']
  : ['#8cb242', '#9fb84a', '#6d9634', '#adc252', '#5f8a2e', '#b4c656', '#7ba43c', '#648e32'];

/**
 * 全主島手繪風草毯 InstancedMesh（4 象限 = 4 Draw Calls）：
 * - 一般草高 0.36–0.57 m（不超過主角膝頭到大髀）、路邊／島邊最高 0.76 m（< 0.8 m）
 * - 以緊湊 Float32Array + Uint8Array 儲存實例資料，消除數千個 JS 物件與 Matrix4 記憶體開銷
 * - 與 TerrainDeformer 連動：打窿後坑內草消失、坑緣草倒伏貼地不懸空
 */
export class GroundMeadowField {
  readonly group = new Group();
  private readonly geo = buildMeadowTuftGeometry();
  private readonly matBundle: MeadowMaterialBundle = createMeadowGrassMaterial();
  private readonly quads: MeadowQuad[] = [];
  private elapsed = 0;
  private maxWorldHeight = 0;
  private readonly tmpPos = new Vector3();
  private readonly tmpNorm = new Vector3();
  private readonly tmpScale = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpYawQ = new Quaternion();
  private readonly tmpMat = new Matrix4();
  private readonly upAxis = new Vector3(0, 1, 0);
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);

  constructor(seed = 20261209, initialQuality: QualityLevel = 'medium') {
    this.group.name = 'groundMeadowField';
    const rand = createSeededRng(seed);
    // 每個象限用平鋪數值陣列暫存 [x, y, z, sx, sy, sz, yaw, tiltX, tiltZ, r, g, b]，構造完即釋放
    const qRaw: number[][] = [[], [], [], []];
    const tmpCol = new Color();

    const pushTuft = (x: number, z: number, sx: number, sy: number, sz: number, colHex: string): void => {
      const y = sampleIslandHeight(x, z) - 0.025;
      const yaw = rand() * Math.PI * 2;
      const tiltX = (rand() - 0.5) * 0.12;
      const tiltZ = (rand() - 0.5) * 0.12;
      const qi = (x >= 0 ? 1 : 0) | (z >= 0 ? 2 : 0);
      tmpCol.set(colHex).offsetHSL((rand() - 0.5) * 0.022, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.05);
      qRaw[qi]!.push(x, y, z, sx, sy, sz, yaw, tiltX, tiltZ, tmpCol.r, tmpCol.g, tmpCol.b);
      const worldH = MEADOW_TUFT_MAX_HEIGHT * sy;
      if (worldH > this.maxWorldHeight) this.maxWorldHeight = worldH;
    };

    // 1) 主草地濃密覆蓋（0.58 m 抖動網格，有草區域密到睇唔到大片光地，石板路／建築底／懸崖外除外）
    const step = 0.58;
    const maxG = 61;
    for (let rz = -maxG; rz <= maxG; rz++) {
      for (let cx = -maxG; cx <= maxG; cx++) {
        const x = cx * step + (rand() - 0.5) * 0.48;
        const z = rz * step + (rand() - 0.5) * 0.48;
        const r = Math.hypot(x, z);
        const edge = islandEdgeRadius(Math.atan2(z, x));
        if (r > edge - 1.25) continue;
        if (isInsideBuildingFootprint(x, z, 0.2)) continue;

        const pf = curvedStonePathFactor(x, z);
        // 石板縫隙細草：在石路區域內少量生出低矮嫩草（約 0.14–0.22 m）
        if (pf > 0.44) {
          if (rand() < 0.032 && r < 27) {
            pushTuft(x, z, 0.48 + rand() * 0.22, 0.32 + rand() * 0.18, 0.48 + rand() * 0.22, '#8ab442');
          }
          continue;
        }

        const nearFocus = Math.hypot(x, z - 4);
        const keepProb = nearFocus < 22 ? 0.98 : nearFocus < 32 ? 0.90 : 0.78;
        if (rand() > keepProb) continue;

        const isPathEdge = pf >= 0.04;
        const isRimEdge = r > edge - 5.2;
        // 嚴格控制草高 ≤ 0.60 m（MEADOW_TUFT_MAX_HEIGHT = 0.44）：一般草 0.27..0.47 m、路邊／島邊 0.42..0.57 m
        const sy = isPathEdge
          ? 0.96 + rand() * 0.34
          : isRimEdge
            ? 0.92 + rand() * 0.32
            : 0.62 + rand() * 0.44;
        // GR1：草叢闊度 ×1.25（由上望落去覆蓋面積約 +56%，向鏡頭斜坡唔再似光地；草高不變）
        const sx = (0.88 + rand() * 0.38) * (isPathEdge ? 1.05 : 1.0) * 1.25;
        const hex = MEADOW_PALETTE[Math.floor(rand() * MEADOW_PALETTE.length)] ?? '#8cb242';
        pushTuft(x, z, sx, sy, sx, hex);

        // GR1：主戰區喺半格錯開位置加多一叢較矮細草（分兩層高低），鏡頭常見範圍草量約加倍
        if (nearFocus < DENSE_FOCUS_RADIUS) {
          const x2 = x + step * 0.5 + (rand() - 0.5) * 0.18;
          const z2 = z + step * 0.5 + (rand() - 0.5) * 0.18;
          if (curvedStonePathFactor(x2, z2) < 0.30 && !isInsideBuildingFootprint(x2, z2, 0.2)) {
            const sx2 = (0.72 + rand() * 0.30) * 1.25;
            const sy2 = sy * (0.70 + rand() * 0.18);
            const hex2 = MEADOW_PALETTE[Math.floor(rand() * MEADOW_PALETTE.length)] ?? '#7ba43c';
            pushTuft(x2, z2, sx2, sy2, sx2, hex2);
          }
        }
      }
    }

    // 以索引陣列原地洗牌（避免畫質截斷時只剩單一角落），重用單一 Matrix4/Color 寫入 InstancedMesh
    const names = ['NW', 'NE', 'SW', 'SE'];
    const euler = new Euler();
    const RAW_STRIDE = 12;
    for (let qi = 0; qi < 4; qi++) {
      const raw = qRaw[qi]!;
      const count = raw.length / RAW_STRIDE;
      if (count === 0) continue;
      const order = new Uint32Array(count);
      for (let i = 0; i < count; i++) order[i] = i;
      for (let i = count - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = order[i]!;
        order[i] = order[j]!;
        order[j] = tmp;
      }
      // GR1：穩定分區——主戰區草叢排前，畫質截斷（mesh.count）時先減遠處，近鏡密度唔受影響
      {
        const near: number[] = [];
        const far: number[] = [];
        for (let i = 0; i < count; i++) {
          const src = order[i]! * RAW_STRIDE;
          const d = Math.hypot(raw[src]!, raw[src + 2]! - 4);
          (d < DENSE_FOCUS_RADIUS ? near : far).push(order[i]!);
        }
        order.set(near, 0);
        order.set(far, near.length);
      }

      const mesh = new InstancedMesh(this.geo, this.matBundle.material, count);
      mesh.name = `groundMeadow_${names[qi]}`;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      const data = new Float32Array(count * TUFT_STRIDE);
      const state = new Uint8Array(count);

      for (let i = 0; i < count; i++) {
        const src = order[i]! * RAW_STRIDE;
        const x = raw[src]!, y = raw[src + 1]!, z = raw[src + 2]!;
        const sx = raw[src + 3]!, sy = raw[src + 4]!, sz = raw[src + 5]!;
        const yaw = raw[src + 6]!, tiltX = raw[src + 7]!, tiltZ = raw[src + 8]!;
        euler.set(tiltX, yaw, tiltZ);
        this.tmpQuat.setFromEuler(euler);
        this.tmpPos.set(x, y, z);
        this.tmpScale.set(sx, sy, sz);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        mesh.setMatrixAt(i, this.tmpMat);
        tmpCol.setRGB(raw[src + 9]!, raw[src + 10]!, raw[src + 11]!);
        mesh.setColorAt(i, tmpCol);
        const dst = i * TUFT_STRIDE;
        data[dst] = x;
        data[dst + 1] = z;
        data[dst + 2] = sx;
        data[dst + 3] = sy;
        data[dst + 4] = sz;
        data[dst + 5] = yaw;
      }
      raw.length = 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.frustumCulled = true;
      this.quads.push({ mesh, data, state, deformedOrig: new Map(), maxCount: count });
      this.group.add(mesh);
    }
    this.applyQuality(initialQuality);
  }

  setSunDirection(dir: Vector3): void {
    this.matBundle.setSunDirection(dir);
  }

  setCharacterPositions(playerPos?: Vector3, bossPos?: Vector3): void {
    this.matBundle.setCharacterPositions(playerPos, bossPos);
  }

  applyQuality(level: QualityLevel): void {
    const frac = QUALITY_FRAC[level];
    const [fadeStart, fadeEnd] = FADE_RANGE_BY_QUALITY[level];
    this.matBundle.setFadeRange(fadeStart, fadeEnd);
    for (const q of this.quads) {
      q.mesh.count = Math.max(1, Math.round(q.maxCount * frac));
    }
  }

  get activeInstanceCount(): number {
    let total = 0;
    for (const q of this.quads) total += q.mesh.count;
    return total;
  }

  /** 回傳全草毯最大實際世界高度（公尺，供 debugGroundReport 驗證） */
  getMaxWorldHeight(): number {
    return this.maxWorldHeight;
  }

  /** 估算草毯常駐 JS TypedArray 記憶體大小（bytes） */
  estimateHeapBytes(): number {
    let bytes = 0;
    for (const q of this.quads) {
      bytes += q.data.byteLength + q.state.byteLength + q.mesh.instanceMatrix.array.byteLength;
      if (q.mesh.instanceColor) bytes += q.mesh.instanceColor.array.byteLength;
      bytes += q.deformedOrig.size * 64;
    }
    return bytes;
  }

  /** 打窿變形：坑內草消失、坑緣草倒伏並重採貼地高度（按需保存原始矩陣） */
  applyDeformation(ev: TerrainDeformEvent): void {
    const breakR = ev.radius * 0.96;
    const rimR = ev.radius * 1.48;
    for (const q of this.quads) {
      let dirty = false;
      const matArr = q.mesh.instanceMatrix.array as Float32Array;
      for (let i = 0; i < q.maxCount; i++) {
        if (q.state[i] === 1) continue;
        const off = i * TUFT_STRIDE;
        const x = q.data[off]!;
        const z = q.data[off + 1]!;
        if (x < ev.bounds.minX || x > ev.bounds.maxX || z < ev.bounds.minZ || z > ev.bounds.maxZ) continue;
        const d = distToDeformStamp(x, z, ev);
        if (d > rimR) continue;
        if (!q.deformedOrig.has(i)) {
          q.deformedOrig.set(i, matArr.slice(i * 16, i * 16 + 16));
        }
        if (d < breakR) {
          q.state[i] = 1;
          q.mesh.setMatrixAt(i, this.zeroMat);
        } else {
          q.state[i] = 2;
          const newY = sampleIslandHeight(x, z) - 0.035;
          sampleTerrainNormal(x, z, this.tmpNorm);
          this.tmpQuat.setFromUnitVectors(this.upAxis, this.tmpNorm);
          this.tmpYawQ.setFromAxisAngle(this.upAxis, q.data[off + 5]!);
          this.tmpQuat.multiply(this.tmpYawQ);
          this.tmpPos.set(x, newY, z);
          this.tmpScale.set(q.data[off + 2]! * 1.06, q.data[off + 3]! * 0.42, q.data[off + 4]! * 1.06);
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
          q.mesh.setMatrixAt(i, this.tmpMat);
        }
        dirty = true;
      }
      if (dirty) q.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  reset(): void {
    for (const q of this.quads) {
      if (q.deformedOrig.size === 0) continue;
      const matArr = q.mesh.instanceMatrix.array as Float32Array;
      for (const [idx, orig] of q.deformedOrig) {
        matArr.set(orig, idx * 16);
        q.state[idx] = 0;
      }
      q.deformedOrig.clear();
      q.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  update(dt: number): void {
    this.elapsed += Math.min(0.05, Math.max(0, dt));
    this.matBundle.update(this.elapsed);
  }

  dispose(): void {
    this.geo.dispose();
    this.matBundle.dispose();
  }
}
