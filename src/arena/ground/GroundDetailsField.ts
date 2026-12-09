import {
  type BufferGeometry, Color, Euler, Group, InstancedMesh, Matrix4,
  MeshStandardMaterial, Quaternion, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import { createSeededRng } from '../destruction/generators';
import { applyStandardStoneShader } from '../destruction/StoneSurfacePatch';
import { islandEdgeRadius, sampleIslandHeight, sampleTerrainNormal } from '../islandGeo';
import type { TerrainDeformEvent } from '../terrain/types';
import {
  buildFallenLeavesGeo, buildFlowerClusterGeo, buildMushroomClusterGeo,
  buildPebbleGeo, createSwayDetailMaterial, FLOWER_CLUSTER_MAX_HEIGHT,
} from './GroundDetailsGeo';
import { curvedStonePathFactor, distToDeformStamp, isInsideBuildingFootprint } from './GroundPathField';

/** 每個細節實例於 Float32Array 之步幅：[x, z, yOffset, sx, sy, sz, yaw] */
const DETAIL_STRIDE = 7;

interface DetailLayer {
  readonly mesh: InstancedMesh;
  /** 緊湊連續浮點陣列（每實例 28 bytes），取代大量 JS 物件與常駐 Matrix4 */
  readonly data: Float32Array;
  readonly state: Uint8Array;
  readonly deformedOrig: Map<number, Float32Array>;
  readonly maxCount: number;
  readonly flattenOnRim: boolean;
  readonly counts: Readonly<Record<QualityLevel, number>>;
}

// 4 色野花（奶白、淡紫、暖黃、柔粉）、碎石、秋落葉、林間細蘑菇色盤
const FLOWER_COLORS = ['#fff8ea', '#cbb0f4', '#f8d85a', '#f2a8c4'] as const;
const PEBBLE_COLORS = ['#a29eb0', '#8d8b9e', '#b2adc0', '#838092'] as const;
const LEAF_COLORS = ['#dc863c', '#cf643c', '#e6b84e', '#a89640', '#c47238'] as const;
const MUSHROOM_COLORS = ['#dc6e52', '#ecae5e', '#f0e2c8', '#ce5c62'] as const;

/**
 * 地面微觀細節散佈管理器（4 個 InstancedMesh = 4 Draw Calls）：
 * 細花叢（4 色：白／淡紫／黃／粉，約 10–20 cm 成叢聚生，近遠距淡出＋花瓣透光）、稜角碎石、微捲落葉、林間細蘑菇；
 * 全層以緊湊 TypedArray 儲存，並響應 TerrainDeformer 打窿。
 */
export class GroundDetailsField {
  readonly group = new Group();
  private readonly geos: BufferGeometry[] = [];
  private readonly mats: MeshStandardMaterial[] = [];
  private readonly layers: DetailLayer[] = [];
  private readonly timeUniform = { value: 0 };
  private readonly sunDirUniform = { value: new Vector3(-0.35, 0.45, -0.82).normalize() };
  private maxFlowerHeight = 0;
  private readonly tmpPos = new Vector3();
  private readonly tmpNorm = new Vector3();
  private readonly tmpScale = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpYawQ = new Quaternion();
  private readonly tmpMat = new Matrix4();
  private readonly upAxis = new Vector3(0, 1, 0);
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);

  constructor(seed = 20261211, initialQuality: QualityLevel = 'medium') {
    this.group.name = 'groundDetailsField';
    const rand = createSeededRng(seed);

    const flowerGeo = buildFlowerClusterGeo();
    const pebbleGeo = buildPebbleGeo();
    const leafGeo = buildFallenLeavesGeo();
    const mushGeo = buildMushroomClusterGeo();
    this.geos.push(flowerGeo, pebbleGeo, leafGeo, mushGeo);

    const flowerMat = createSwayDetailMaterial(
      't12c-detail-flowers-v3', 0.036, 2.1, this.timeUniform, 2.2, 0.16, this.sunDirUniform, 46.0,
    );
    const leafMat = createSwayDetailMaterial(
      't12c-detail-leaves-v3', 0.018, 2.9, this.timeUniform, 1.4, 0.14, this.sunDirUniform, 42.0,
    );
    const mushMat = createSwayDetailMaterial(
      't12c-detail-mushrooms-v3', 0.012, 1.6, this.timeUniform, 1.6, 0.16, this.sunDirUniform, 40.0,
    );
    const pebbleMat = new MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.90, metalness: 0.03 });
    applyStandardStoneShader(pebbleMat, {
      cacheKey: 't10b-detail-pebbles-v1', worldScale: 1.4, mossStrength: 0.35, edgeStrength: 0.32, sunsetRim: 0.25, creviceInk: 0.28,
    });
    this.mats.push(flowerMat, leafMat, mushMat, pebbleMat);

    // 1) 細花叢：成簇聚生於草地與石路交界（白／淡紫／黃／粉 4 色，每叢約 10–20 cm）
    this.addLayer('groundFlowers', flowerGeo, flowerMat, true, { low: 180, medium: 540, high: 840 }, 840, (out) => {
      const centers: [number, number, string][] = [];
      for (let c = 0; c < 110; c++) {
        const a = rand() * Math.PI * 2;
        const r = 4.2 + Math.sqrt(rand()) * (islandEdgeRadius(a) - 6.8);
        const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
        if (curvedStonePathFactor(cx, cz) > 0.34 || isInsideBuildingFootprint(cx, cz, 0.3)) continue;
        centers.push([cx, cz, FLOWER_COLORS[c % FLOWER_COLORS.length]!]);
      }
      for (let i = 0; i < 840 && centers.length > 0; i++) {
        const [cx, cz, colHex] = centers[i % centers.length]!;
        // 聚生分佈（越近叢心越密），形成一叢叢自然野花群
        const spreadA = rand() * Math.PI * 2;
        const spreadR = Math.pow(rand(), 0.72) * 1.65;
        const x = cx + Math.cos(spreadA) * spreadR;
        const z = cz + Math.sin(spreadA) * spreadR;
        if (Math.hypot(x, z) > islandEdgeRadius(Math.atan2(z, x)) - 1.6) continue;
        if (curvedStonePathFactor(x, z) > 0.42 || isInsideBuildingFootprint(x, z, 0.2)) continue;
        const s = 0.72 + rand() * 0.36;
        const sy = s * (0.86 + rand() * 0.22); // 最大 sy ≈ 1.16 → 0.19 * 1.16 ≈ 0.22 m（約 10–20 cm 正常野花）
        const worldH = FLOWER_CLUSTER_MAX_HEIGHT * sy;
        if (worldH > this.maxFlowerHeight) this.maxFlowerHeight = worldH;
        out(x, z, -0.01, s, sy, s, colHex, 0.12);
      }
    }, rand);

    // 2) 碎石：集中於石路兩旁、殘石縫隙、建築腳與懸崖邊
    this.addLayer('groundPebbles', pebbleGeo, pebbleMat, false, { low: 140, medium: 400, high: 620 }, 620, (out) => {
      for (let tries = 0; tries < 2800; tries++) {
        const a = rand() * Math.PI * 2;
        const edge = islandEdgeRadius(a);
        const r = 3.2 + Math.sqrt(rand()) * (edge - 4.8);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (isInsideBuildingFootprint(x, z, -0.3)) continue;
        const pf = curvedStonePathFactor(x, z);
        const nearPath = pf >= 0.03 && pf <= 0.52;
        const nearRim = r > edge - 5.5;
        if (!nearPath && !nearRim && rand() > 0.18) continue;
        const s = 0.55 + rand() * 1.15;
        out(x, z, 0.02, s * (0.9 + rand() * 0.4), s * (0.7 + rand() * 0.4), s * (0.9 + rand() * 0.4),
          PEBBLE_COLORS[Math.floor(rand() * PEBBLE_COLORS.length)]!, 0.35);
      }
    }, rand);

    // 3) 落葉：散落於石路邊、草地低窪處（低畫質關閉）
    this.addLayer('groundFallenLeaves', leafGeo, leafMat, false, { low: 0, medium: 340, high: 520 }, 520, (out) => {
      for (let tries = 0; tries < 1800; tries++) {
        const a = rand() * Math.PI * 2;
        const r = 3.5 + Math.sqrt(rand()) * (islandEdgeRadius(a) - 6.0);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (isInsideBuildingFootprint(x, z, 0.1)) continue;
        const s = 0.8 + rand() * 0.75;
        out(x, z, 0.015, s, s, s, LEAF_COLORS[Math.floor(rand() * LEAF_COLORS.length)]!, 0.08);
      }
    }, rand);

    // 4) 細蘑菇：陰涼草叢、石路苔邊與建築腳（低畫質關閉）
    this.addLayer('groundMushrooms', mushGeo, mushMat, true, { low: 0, medium: 140, high: 220 }, 220, (out) => {
      for (let tries = 0; tries < 1200; tries++) {
        const a = rand() * Math.PI * 2;
        const r = 6.0 + Math.sqrt(rand()) * (islandEdgeRadius(a) - 8.5);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (curvedStonePathFactor(x, z) > 0.30 || isInsideBuildingFootprint(x, z, 0.2)) continue;
        const s = 0.85 + rand() * 0.65;
        out(x, z, -0.01, s, s * (0.85 + rand() * 0.35), s,
          MUSHROOM_COLORS[Math.floor(rand() * MUSHROOM_COLORS.length)]!, 0.14);
      }
    }, rand);

    this.applyQuality(initialQuality);
  }

  private addLayer(
    name: string, geo: BufferGeometry, mat: MeshStandardMaterial, flattenOnRim: boolean,
    counts: Readonly<Record<QualityLevel, number>>, cap: number,
    populate: (emit: (x: number, z: number, yOff: number, sx: number, sy: number, sz: number, hex: string, tilt: number) => void) => void,
    rand: () => number,
  ): void {
    // 暫存平鋪數值，建立 InstancedMesh 後即刻清空以釋放記憶體
    const raw: number[] = [];
    const RAW_STRIDE = 13;
    const tmpCol = new Color();

    populate((x, z, yOff, sx, sy, sz, hex, tilt) => {
      if (raw.length / RAW_STRIDE >= cap) return;
      const y = sampleIslandHeight(x, z) + yOff;
      const yaw = rand() * Math.PI * 2;
      const tx = (rand() - 0.5) * tilt;
      const tz = (rand() - 0.5) * tilt;
      tmpCol.set(hex).offsetHSL((rand() - 0.5) * 0.02, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.06);
      raw.push(x, y, z, yOff, sx, sy, sz, yaw, tx, tz, tmpCol.r, tmpCol.g, tmpCol.b);
    });

    const count = raw.length / RAW_STRIDE;
    const mesh = new InstancedMesh(geo, mat, Math.max(1, count));
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    const data = new Float32Array(count * DETAIL_STRIDE);
    const state = new Uint8Array(count);
    const e = new Euler();

    for (let i = 0; i < count; i++) {
      const s = i * RAW_STRIDE;
      const x = raw[s]!, y = raw[s + 1]!, z = raw[s + 2]!, yOff = raw[s + 3]!;
      const sx = raw[s + 4]!, sy = raw[s + 5]!, sz = raw[s + 6]!, yaw = raw[s + 7]!;
      e.set(raw[s + 8]!, yaw, raw[s + 9]!);
      this.tmpQuat.setFromEuler(e);
      this.tmpPos.set(x, y, z);
      this.tmpScale.set(sx, sy, sz);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      mesh.setMatrixAt(i, this.tmpMat);
      tmpCol.setRGB(raw[s + 10]!, raw[s + 11]!, raw[s + 12]!);
      mesh.setColorAt(i, tmpCol);
      const d = i * DETAIL_STRIDE;
      data[d] = x;
      data[d + 1] = z;
      data[d + 2] = yOff;
      data[d + 3] = sx;
      data[d + 4] = sy;
      data[d + 5] = sz;
      data[d + 6] = yaw;
    }
    raw.length = 0;
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.frustumCulled = true;
    this.layers.push({ mesh, data, state, deformedOrig: new Map(), maxCount: count, flattenOnRim, counts });
    this.group.add(mesh);
  }

  setSunDirection(dir: Vector3): void {
    this.sunDirUniform.value.copy(dir).normalize();
  }

  applyQuality(level: QualityLevel): void {
    for (const l of this.layers) {
      const target = Math.min(l.maxCount, l.counts[level]);
      l.mesh.count = target;
      l.mesh.visible = target > 0;
    }
  }

  getStats(): { flowers: number; pebbles: number; fallenLeaves: number; mushrooms: number } {
    return {
      flowers: this.layers[0]?.mesh.visible ? this.layers[0].mesh.count : 0,
      pebbles: this.layers[1]?.mesh.visible ? this.layers[1].mesh.count : 0,
      fallenLeaves: this.layers[2]?.mesh.visible ? this.layers[2].mesh.count : 0,
      mushrooms: this.layers[3]?.mesh.visible ? this.layers[3].mesh.count : 0,
    };
  }

  /** 回傳地面細花叢最大實際世界高度（公尺） */
  getMaxFlowerHeight(): number {
    return this.maxFlowerHeight;
  }

  /** 估算細節層常駐 JS TypedArray 記憶體大小（bytes） */
  estimateHeapBytes(): number {
    let bytes = 0;
    for (const l of this.layers) {
      bytes += l.data.byteLength + l.state.byteLength + l.mesh.instanceMatrix.array.byteLength;
      if (l.mesh.instanceColor) bytes += l.mesh.instanceColor.array.byteLength;
      bytes += l.deformedOrig.size * 64;
    }
    return bytes;
  }

  applyDeformation(ev: TerrainDeformEvent): void {
    const breakR = ev.radius * 0.96;
    const rimR = ev.radius * 1.48;
    for (const l of this.layers) {
      let dirty = false;
      const matArr = l.mesh.instanceMatrix.array as Float32Array;
      for (let i = 0; i < l.maxCount; i++) {
        if (l.state[i] === 1) continue;
        const off = i * DETAIL_STRIDE;
        const x = l.data[off]!;
        const z = l.data[off + 1]!;
        if (x < ev.bounds.minX || x > ev.bounds.maxX || z < ev.bounds.minZ || z > ev.bounds.maxZ) continue;
        const d = distToDeformStamp(x, z, ev);
        if (d > rimR) continue;
        if (!l.deformedOrig.has(i)) {
          l.deformedOrig.set(i, matArr.slice(i * 16, i * 16 + 16));
        }
        if (d < breakR) {
          l.state[i] = 1;
          l.mesh.setMatrixAt(i, this.zeroMat);
        } else {
          l.state[i] = 2;
          const newY = sampleIslandHeight(x, z) + l.data[off + 2]!;
          sampleTerrainNormal(x, z, this.tmpNorm);
          this.tmpQuat.setFromUnitVectors(this.upAxis, this.tmpNorm);
          this.tmpYawQ.setFromAxisAngle(this.upAxis, l.data[off + 6]!);
          this.tmpQuat.multiply(this.tmpYawQ);
          this.tmpPos.set(x, newY, z);
          const sy = l.data[off + 4]!;
          this.tmpScale.set(l.data[off + 3]!, l.flattenOnRim ? sy * 0.42 : sy, l.data[off + 5]!);
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
          l.mesh.setMatrixAt(i, this.tmpMat);
        }
        dirty = true;
      }
      if (dirty) l.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  reset(): void {
    for (const l of this.layers) {
      if (l.deformedOrig.size === 0) continue;
      const matArr = l.mesh.instanceMatrix.array as Float32Array;
      for (const [idx, orig] of l.deformedOrig) {
        matArr.set(orig, idx * 16);
        l.state[idx] = 0;
      }
      l.deformedOrig.clear();
      l.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  update(dt: number): void {
    this.timeUniform.value += Math.min(0.05, Math.max(0, dt));
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
