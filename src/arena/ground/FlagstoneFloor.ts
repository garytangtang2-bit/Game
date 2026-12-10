import {
  type BufferGeometry, type Camera, Color, Euler, Group, InstancedMesh, Matrix4,
  MeshStandardMaterial, OctahedronGeometry, Quaternion, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import { createSeededRng } from '../destruction/generators';
import { applyPainterlyDetailShader } from '../destruction/StoneSurfacePatch';
import { sampleIslandHeight, sampleTerrainNormal } from '../islandGeo';
import { buildSimpleSlabGeo } from '../ProceduralStoneTex';
import type { TerrainDeformEvent } from '../terrain/types';
import { buildChippedSlabGeo, buildGravelClusterGeo } from './ChippedSlabGeo';
import {
  CURB_STONE_PALETTE, createFlagstoneMaterial, pickFlagstoneColor,
} from './FlagstoneSurfaceShader';
import { curvedStonePathFactor, distToDeformStamp, isInsideBuildingFootprint } from './GroundPathField';

/** 破裂地磚轉為物理碎塊的回呼（由 DestructionSystem 承接，重用既有 Voronoi 碎片池，零額外 draw call） */
export type TileDebrisSpawner = (
  x: number, y: number, z: number,
  sx: number, sy: number, sz: number,
  yaw: number, colorHex: number,
  vx: number, vy: number, vz: number,
) => void;

/** 單塊石板／青苔在 Float32Array 中的步幅：[x, y, z, sx, sy, sz, yaw] */
const TILE_STRIDE = 7;

/** 緊湊 TypedArray 儲存實例變形資料，免除數千個 JS 物件與常駐 Matrix4 佔用 V8 Heap */
interface TileStore {
  readonly data: Float32Array;
  readonly colors: Uint32Array;
  /** 0 = 完好，1 = 已炸碎隱藏，2 = 隨坑緣傾斜抬升 */
  readonly state: Uint8Array;
  /** 僅於地形打窿時按需保存受影響實例之原始 16-float 矩陣 */
  readonly deformedOrig: Map<number, Float32Array>;
  readonly count: number;
}

function createTileStore(count: number): TileStore {
  return {
    data: new Float32Array(count * TILE_STRIDE),
    colors: new Uint32Array(count),
    state: new Uint8Array(count),
    deformedOrig: new Map(),
    count,
  };
}

/** 計算 (x, z) 到地形印記中心（或溝槽／地裂線段）的水平距離 */
const distToStamp = distToDeformStamp;

/** 不規則石板尺寸型態（長方主石板、近方石板、補縫小方石） */
const FLAGSTONE_KINDS: readonly (readonly [number, number])[] = [
  [0.64, 0.48],
  [0.50, 0.54],
  [0.42, 0.38],
  [0.58, 0.38],
];

const MOSS_PALETTE: readonly string[] = [
  '#3e6e24',
  '#52852d',
  '#335c1e',
  '#6c9634',
];

const GRAVEL_PALETTE: readonly string[] = [
  '#9e958a',
  '#8c8894',
  '#a69882',
  '#7e7569',
  '#aba498',
];

/**
 * 00GameDevs 標準競技場倒角石板地面（共 3 Draw Calls：主石板＋路緣磨損石＋石縫青苔簇）：
 * - 逐塊石板透過 instanceColor 賦予 0.86–1.12 tone 色差，並疊加倒角頂點色磨白邊緣
 * - 套用 applyStandardStoneShader（水彩石粒、崩角、縫隙青苔、暖夕陽輪廓光、墨暗石縫）
 */
interface SlabQuadPatch {
  readonly mesh: InstancedMesh;
  readonly center: Vector3;
  readonly store: TileStore;
}

export class FlagstoneFloor {
  readonly group = new Group();
  private readonly geos: { dispose: () => void }[] = [];
  private readonly mats: MeshStandardMaterial[] = [];
  private readonly slabGeoBeveled: BufferGeometry;
  private readonly slabGeoSimple: BufferGeometry;
  private readonly slabPatches: SlabQuadPatch[] = [];
  private readonly curbMesh: InstancedMesh;
  private readonly curbStore: TileStore;
  private readonly gravelMesh: InstancedMesh;
  private readonly gravelStore: TileStore;
  private readonly maxGravelCount: number;
  private readonly mossMesh: InstancedMesh;
  private readonly mossStore: TileStore;
  private readonly maxMossCount: number;
  private quality: QualityLevel = 'medium';
  private readonly tmpCamPos = new Vector3();
  private readonly tmpPos = new Vector3();
  private readonly tmpNorm = new Vector3();
  private readonly tmpScale = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpYawQ = new Quaternion();
  private readonly tmpMat = new Matrix4();
  private readonly upAxis = new Vector3(0, 1, 0);
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);

  constructor(seed = 20260409) {
    this.group.name = 'standardFlagstoneFloor';
    const rand = createSeededRng(seed);

    // 暫存平鋪數值陣列 [x, y, z, sx, sy, sz, yaw, tx, tz, colorHex]，建構 InstancedMesh 後即刻清空
    const RAW_STRIDE = 10;
    const quadRaw: number[][] = [[], [], [], []];
    const curbRaw: number[] = [];
    const gravelRaw: number[] = [];
    const mossSpots: number[] = []; // 平鋪 [x, z, edgeFlag]

    const tmpCol = new Color();

    // 以 0.58 m 錯縫網格沿自然彎曲石路與中心廣場鋪設缺角倒角石板（半徑 35 m 內）
    // GR2b（Gary 12-10 截圖：「石未夠多」，路邊同岔口露泥）：網格 0.58 → 0.50 m（約多 35% 石板），maxGrid 跟住加到 72 保持 36 m 範圍
    const step = 0.50;
    const maxGrid = 72;
    for (let row = -maxGrid; row <= maxGrid; row++) {
      const gz = row * step;
      const shift = (row & 1) * (step * 0.46);
      for (let colIdx = -maxGrid; colIdx <= maxGrid; colIdx++) {
        // GR2（Gary 12-10：石路要似真路）：位置抖動 0.13 → 0.06 m，石縫闊窄一致似人手鋪
        const x = colIdx * step + shift + (rand() - 0.5) * 0.06;
        const z = gz + (rand() - 0.5) * 0.06;
        if (Math.hypot(x, z) > 35.0) continue;
        if (isInsideBuildingFootprint(x, z, -0.4)) continue;

        // 路邊不規則波浪擾動，打破石板路與草地一刀切嘅人工邊界
        const edgeJitter = (Math.sin(x * 1.45 + z * 1.15) * 0.055) + (Math.cos(x * 2.6 - z * 2.1) * 0.035);
        const pf = curvedStonePathFactor(x, z) + edgeJitter;
        if (pf < 0.04) continue;

        // 交界泥邊帶（pf ∈ [0.04, 0.46]）每格散落少量小碎石叢，自然過渡入草地
        if (pf < 0.46 && rand() < (pf < 0.24 ? 0.24 : 0.14)) {
          const gx = x + (rand() - 0.5) * 0.42;
          const gz2 = z + (rand() - 0.5) * 0.42;
          const gy = sampleIslandHeight(gx, gz2);
          const gs = 0.72 + rand() * 0.78;
          const gsy = gs * (0.75 + rand() * 0.45);
          const gyaw = rand() * Math.PI * 2;
          const gtx = (rand() - 0.5) * 0.22;
          const gtz = (rand() - 0.5) * 0.22;
          pickFlagstoneColor(rand, true, tmpCol, GRAVEL_PALETTE);
          gravelRaw.push(gx, gy + 0.015, gz2, gs, gsy, gs * (0.85 + rand() * 0.3), gyaw, gtx, gtz, tmpCol.getHex());
        }

        if (pf < 0.10) continue;

        // 最外圈（GR2b：pf ∈ [0.10, 0.20]，原本 [0.15, 0.31]）布置厚重磨損路緣殘石（curb stones）與碎石青苔；
        // 石板向外鋪多一圈蓋住路邊泥帶，石邊直接駁入草地
        if (pf < 0.20) {
          // GR2：路緣石 32% → 78%，令條路有清楚邊界（原本全島得 23 塊）
          if (rand() < 0.78) {
            const y = sampleIslandHeight(x, z);
            const sx = 0.36 + rand() * 0.38;
            const sy = 0.15 + rand() * 0.12;
            const sz = 0.30 + rand() * 0.32;
            const yaw = rand() * Math.PI * 2;
            const tx = (rand() - 0.5) * 0.18;
            const tz = (rand() - 0.5) * 0.18;
            const py = y + sy * 0.22 - 0.025 + (rand() - 0.5) * 0.04;
            pickFlagstoneColor(rand, true, tmpCol, CURB_STONE_PALETTE);
            curbRaw.push(x, py, z, sx, sy, sz, yaw, tx, tz, tmpCol.getHex());
          } else if (rand() < 0.42) {
            mossSpots.push(x, z, 1);
          }
          continue;
        }

        const isOuter = pf < 0.50;
        // GR2：外圈留空 48% → 12%、路中 9% → 1.5%（原本石與石之間大片泥地，睇唔出係條路）
        if (isOuter && rand() < 0.12) {
          if (rand() < 0.54) mossSpots.push(x, z, 1);
          continue;
        }
        if (!isOuter && rand() < 0.015) {
          mossSpots.push(x, z, 0);
          continue;
        }

        const kind = FLAGSTONE_KINDS[Math.floor(rand() * FLAGSTONE_KINDS.length)]!;
        // GR2：石板放大 0.80–1.10 → 1.02–1.16 倍（格距 0.58 m），石縫收窄到約 3–8 cm
        // GR2b：格距 0.50 m 下石板 0.92–1.04 倍（石縫約 2–6 cm）
        const sx = kind[0] * (0.92 + rand() * 0.12);
        const sz = kind[1] * (0.92 + rand() * 0.12);
        const sy = isOuter ? 0.14 + rand() * 0.08 : 0.10 + rand() * 0.055;
        const y = sampleIslandHeight(x, z);
        const yaw = Math.floor(rand() * 4) * (Math.PI * 0.5) + (rand() - 0.5) * 0.32;
        const unevenLift = rand() < 0.24 ? (rand() * 0.052 - 0.012) : (rand() - 0.5) * 0.026;
        const tx = (rand() - 0.5) * 0.085;
        const tz = (rand() - 0.5) * 0.085;
        const py = y + sy * 0.24 + unevenLift;
        const qi = (x >= 0 ? 1 : 0) | (z >= 0 ? 2 : 0);

        pickFlagstoneColor(rand, isOuter, tmpCol);
        quadRaw[qi]!.push(x, py, z, sx, sy, sz, yaw, tx, tz, tmpCol.getHex());

        if (rand() < (isOuter ? 0.34 : 0.10)) {
          mossSpots.push(x + step * 0.44, z + step * 0.40, isOuter ? 1 : 0);
        }
      }
    }

    this.slabGeoBeveled = buildChippedSlabGeo();
    this.slabGeoSimple = buildSimpleSlabGeo();
    const gravelGeo = buildGravelClusterGeo();
    this.geos.push(this.slabGeoBeveled, gravelGeo);

    // 1) 主倒角石板：共用 T15b 程序化石面著色器，按 4 空間象限分塊自動視錐剔除與 LOD
    const slabMat = createFlagstoneMaterial({
      cacheKey: 't15b-flagstones-main-v1',
      roughness: 0.85,
      normalScale: 1.45,
      mossStrength: 0.30,
      wearStrength: 0.90,
      dirtJointStrength: 0.92,
      edgeHighlight: 0.58,
      sunsetRim: 0.28,
    });
    this.mats.push(slabMat);

    const euler = new Euler();
    const fillFromRaw = (mesh: InstancedMesh, raw: number[]): TileStore => {
      const n = raw.length / RAW_STRIDE;
      const store = createTileStore(n);
      for (let i = 0; i < n; i++) {
        const s = i * RAW_STRIDE;
        const x = raw[s]!, y = raw[s + 1]!, z = raw[s + 2]!;
        const sx = raw[s + 3]!, sy = raw[s + 4]!, sz = raw[s + 5]!;
        const yaw = raw[s + 6]!, tx = raw[s + 7]!, tz = raw[s + 8]!;
        const hex = raw[s + 9]!;
        euler.set(tx, yaw, tz);
        this.tmpQuat.setFromEuler(euler);
        this.tmpPos.set(x, y, z);
        this.tmpScale.set(sx, sy, sz);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        mesh.setMatrixAt(i, this.tmpMat);
        tmpCol.setHex(hex);
        mesh.setColorAt(i, tmpCol);
        const d = i * TILE_STRIDE;
        store.data[d] = x;
        store.data[d + 1] = y;
        store.data[d + 2] = z;
        store.data[d + 3] = sx;
        store.data[d + 4] = sy;
        store.data[d + 5] = sz;
        store.data[d + 6] = yaw;
        store.colors[i] = hex;
      }
      raw.length = 0;
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.frustumCulled = true;
      return store;
    };

    const quadNames = ['NW', 'NE', 'SW', 'SE'];
    for (let qi = 0; qi < 4; qi++) {
      const raw = quadRaw[qi]!;
      const n = raw.length / RAW_STRIDE;
      if (n === 0) continue;
      const mesh = new InstancedMesh(this.slabGeoBeveled, slabMat, n);
      mesh.name = `groundFlagstones_${quadNames[qi]}`;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      const store = fillFromRaw(mesh, raw);
      const center = mesh.boundingSphere ? mesh.boundingSphere.center.clone() : new Vector3();
      this.slabPatches.push({ mesh, center, store });
      this.group.add(mesh);
    }

    // 2) 走道邊緣磨損路緣石 InstancedMesh（1 Draw Call，與碎石共用材質不增 shader program）
    const curbMat = createFlagstoneMaterial({
      cacheKey: 't15b-flagstones-curb-v1',
      roughness: 0.91,
      normalScale: 1.48,
      mossStrength: 0.48,
      wearStrength: 0.25,
      dirtJointStrength: 0.95,
      edgeHighlight: 0.46,
      sunsetRim: 0.30,
    });
    this.mats.push(curbMat);

    const curbCount = curbRaw.length / RAW_STRIDE;
    const curbMesh = new InstancedMesh(this.slabGeoSimple, curbMat, Math.max(1, curbCount));
    curbMesh.name = 'groundCurbStones';
    curbMesh.receiveShadow = true;
    curbMesh.castShadow = false;
    this.curbStore = fillFromRaw(curbMesh, curbRaw);
    this.curbMesh = curbMesh;
    this.group.add(curbMesh);

    // 2b) 路邊交界散落碎石 InstancedMesh（1 Draw Call，共用 curbMat；先洗牌再截斷，確保低／中畫質全島均勻分佈）
    const totalGravel = gravelRaw.length / RAW_STRIDE;
    for (let i = totalGravel - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      if (i === j) continue;
      const a = i * RAW_STRIDE;
      const b = j * RAW_STRIDE;
      for (let k = 0; k < RAW_STRIDE; k++) {
        const tmp = gravelRaw[a + k]!;
        gravelRaw[a + k] = gravelRaw[b + k]!;
        gravelRaw[b + k] = tmp;
      }
    }
    const gravelCount = Math.min(720, totalGravel);
    if (gravelRaw.length > gravelCount * RAW_STRIDE) {
      gravelRaw.length = gravelCount * RAW_STRIDE;
    }
    this.maxGravelCount = gravelCount;
    const gravelMesh = new InstancedMesh(gravelGeo, curbMat, Math.max(1, gravelCount));
    gravelMesh.name = 'groundRoadsideGravel';
    gravelMesh.receiveShadow = true;
    gravelMesh.castShadow = false;
    this.gravelStore = fillFromRaw(gravelMesh, gravelRaw);
    this.gravelMesh = gravelMesh;
    this.group.add(gravelMesh);

    // 3) 石板縫隙與路緣青苔簇 InstancedMesh（改用 8 面八面體省 78% 三角形）
    if (mossSpots.length === 0) mossSpots.push(0, 0, 0);
    const totalMossSpots = mossSpots.length / 3;
    const mossCount = Math.min(420, totalMossSpots);
    this.maxMossCount = mossCount;
    const mossGeo = new OctahedronGeometry(0.16, 0);
    this.geos.push(mossGeo);
    const mossMat = new MeshStandardMaterial({
      color: '#ffffff',
      flatShading: true,
      roughness: 0.90,
      metalness: 0.02,
    });
    applyPainterlyDetailShader(mossMat, {
      cacheKey: 'std-ground-grout-moss',
      grainScale: 2.2,
      washStrength: 0.28,
      sunsetRim: 0.32,
      creviceInk: 0.24,
    });
    this.mats.push(mossMat);

    const mossMesh = new InstancedMesh(mossGeo, mossMat, mossCount);
    mossMesh.name = 'groundGroutMoss';
    mossMesh.receiveShadow = true;
    mossMesh.castShadow = false;
    const mossCols = MOSS_PALETTE.map((hex) => new Color(hex));
    const mossStore = createTileStore(mossCount);
    for (let i = 0; i < mossCount; i++) {
      const spIdx = Math.floor((i / mossCount) * totalMossSpots) * 3;
      const sx0 = mossSpots[spIdx]!, sz0 = mossSpots[spIdx + 1]!, isEdge = mossSpots[spIdx + 2]! > 0.5;
      const y = sampleIslandHeight(sx0, sz0);
      const mul = isEdge ? 1.18 : 0.64;
      const yaw = rand() * Math.PI * 2;
      euler.set(0, yaw, 0);
      this.tmpQuat.setFromEuler(euler);
      const scx = (0.46 + rand() * 0.68) * mul;
      const scy = (0.14 + rand() * 0.16) * mul;
      const scz = (0.46 + rand() * 0.68) * mul;
      const py = y + scy * 0.22 + 0.012;
      this.tmpPos.set(sx0, py, sz0);
      this.tmpScale.set(scx, scy, scz);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      mossMesh.setMatrixAt(i, this.tmpMat);
      const mCol = mossCols[i % mossCols.length]!;
      mossMesh.setColorAt(i, mCol);
      const d = i * TILE_STRIDE;
      mossStore.data[d] = sx0;
      mossStore.data[d + 1] = py;
      mossStore.data[d + 2] = sz0;
      mossStore.data[d + 3] = scx;
      mossStore.data[d + 4] = scy;
      mossStore.data[d + 5] = scz;
      mossStore.data[d + 6] = yaw;
      mossStore.colors[i] = mCol.getHex();
    }
    mossSpots.length = 0;
    mossMesh.instanceMatrix.needsUpdate = true;
    if (mossMesh.instanceColor) mossMesh.instanceColor.needsUpdate = true;
    mossMesh.computeBoundingSphere();
    mossMesh.frustumCulled = true;
    this.mossStore = mossStore;
    this.mossMesh = mossMesh;
    this.group.add(mossMesh);
  }

  /** 依畫質調整石板倒角幾何、路邊碎石與青苔密度 */
  applyQuality(level: QualityLevel): void {
    this.quality = level;
    this.curbMesh.geometry = level === 'high' ? this.slabGeoBeveled : this.slabGeoSimple;
    this.mossMesh.count = level === 'low' ? Math.round(this.maxMossCount * 0.45) : this.maxMossCount;
    const gravelFrac = level === 'low' ? 0.35 : level === 'medium' ? 0.75 : 1.0;
    this.gravelMesh.count = Math.round(this.maxGravelCount * gravelFrac);
    this.gravelMesh.visible = this.gravelMesh.count > 0;
    if (level === 'low') {
      for (const p of this.slabPatches) p.mesh.geometry = this.slabGeoSimple;
    } else if (level === 'high') {
      for (const p of this.slabPatches) p.mesh.geometry = this.slabGeoBeveled;
    }
  }

  /** 中畫質依鏡頭距離切換各象限石板 LOD：近鏡保持完整倒角、遠象限切精簡幾何 */
  update(camera?: Camera): void {
    if (this.quality !== 'medium' || !camera) return;
    this.tmpCamPos.setFromMatrixPosition(camera.matrixWorld);
    for (const p of this.slabPatches) {
      const d = this.tmpCamPos.distanceTo(p.center);
      const targetGeo = d < 25 ? this.slabGeoBeveled : this.slabGeoSimple;
      if (p.mesh.geometry !== targetGeo) p.mesh.geometry = targetGeo;
    }
  }

  /** 地形變形反應：坑內石板炸碎轉為物理碎片落入坑底，坑緣石板隨隆起坡面傾斜，青苔同步清除 */
  applyDeformation(ev: TerrainDeformEvent, spawnTileDebris?: TileDebrisSpawner): void {
    const breakR = ev.kind === 'crater' ? ev.radius * 0.94 : ev.kind === 'fissure' ? ev.radius * 0.78 : ev.radius * 0.82;
    const rimR = ev.radius * 1.48;
    const canBreak = ev.depth >= 0.22;
    let debrisBudget = ev.kind === 'crater' ? (this.quality === 'low' ? 12 : 22) : 8;
    let breakCursor = 0;

    const processSet = (mesh: InstancedMesh, store: TileStore, allowDebris: boolean): void => {
      let dirty = false;
      const matArr = mesh.instanceMatrix.array as Float32Array;
      for (let i = 0; i < store.count; i++) {
        if (store.state[i] === 1) continue;
        const off = i * TILE_STRIDE;
        const x = store.data[off]!, y = store.data[off + 1]!, z = store.data[off + 2]!;
        if (x < ev.bounds.minX || x > ev.bounds.maxX || z < ev.bounds.minZ || z > ev.bounds.maxZ) continue;
        const d = distToStamp(x, z, ev);
        if (d > rimR) continue;
        if (!store.deformedOrig.has(i)) {
          store.deformedOrig.set(i, matArr.slice(i * 16, i * 16 + 16));
        }
        const sx = store.data[off + 3]!, sy = store.data[off + 4]!, sz = store.data[off + 5]!, yaw = store.data[off + 6]!;

        if (canBreak && d < breakR) {
          store.state[i] = 1;
          mesh.setMatrixAt(i, this.zeroMat);
          dirty = true;
          if (allowDebris && spawnTileDebris && debrisBudget > 0) {
            breakCursor++;
            const stride = ev.kind === 'crater' ? 2 : 3;
            if (breakCursor % stride === 0) {
              debrisBudget--;
              const dx = x - ev.center.x;
              const dz = z - ev.center.z;
              const hLen = Math.hypot(dx, dz) || 1;
              const popSpd = Math.min(7.5, 1.8 + ev.depth * 1.35) * (0.45 + 0.55 * (d / Math.max(0.5, breakR)));
              const upSpd = 2.2 + Math.min(5.2, ev.depth * 1.45) * (1 - 0.35 * (d / Math.max(0.5, breakR)));
              spawnTileDebris(
                x, y + 0.14, z, sx, Math.max(0.14, sy), sz, yaw, store.colors[i] ?? 0xd2cee0,
                (dx / hLen) * popSpd, upSpd, (dz / hLen) * popSpd,
              );
            }
          }
        } else {
          store.state[i] = 2;
          const newY = sampleIslandHeight(x, z);
          sampleTerrainNormal(x, z, this.tmpNorm);
          this.tmpQuat.setFromUnitVectors(this.upAxis, this.tmpNorm);
          this.tmpYawQ.setFromAxisAngle(this.upAxis, yaw);
          this.tmpQuat.multiply(this.tmpYawQ);
          this.tmpPos.set(x, newY + sy * 0.24, z);
          this.tmpScale.set(sx, sy, sz);
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
          mesh.setMatrixAt(i, this.tmpMat);
          dirty = true;
        }
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
    };

    for (const p of this.slabPatches) processSet(p.mesh, p.store, true);
    processSet(this.curbMesh, this.curbStore, true);
    processSet(this.gravelMesh, this.gravelStore, false);

    // 青苔：彈坑內直接移除，坑緣貼合新地面
    let mossDirty = false;
    const mossBreakR = ev.radius * 1.08;
    const ms = this.mossStore;
    const mossArr = this.mossMesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < ms.count; i++) {
      if (ms.state[i] === 1) continue;
      const off = i * TILE_STRIDE;
      const x = ms.data[off]!, z = ms.data[off + 2]!;
      if (x < ev.bounds.minX || x > ev.bounds.maxX || z < ev.bounds.minZ || z > ev.bounds.maxZ) continue;
      const d = distToStamp(x, z, ev);
      if (d > rimR) continue;
      if (!ms.deformedOrig.has(i)) {
        ms.deformedOrig.set(i, mossArr.slice(i * 16, i * 16 + 16));
      }
      if (d < mossBreakR) {
        ms.state[i] = 1;
        this.mossMesh.setMatrixAt(i, this.zeroMat);
      } else {
        ms.state[i] = 2;
        const sy = ms.data[off + 4]!;
        this.tmpQuat.setFromAxisAngle(this.upAxis, ms.data[off + 6]!);
        this.tmpPos.set(x, sampleIslandHeight(x, z) + sy * 0.22 + 0.012, z);
        this.tmpScale.set(ms.data[off + 3]!, sy, ms.data[off + 5]!);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.mossMesh.setMatrixAt(i, this.tmpMat);
      }
      mossDirty = true;
    }
    if (mossDirty) this.mossMesh.instanceMatrix.needsUpdate = true;
  }

  /** 對局重開時還原所有受損或傾斜的石板、路緣石與青苔 */
  reset(): void {
    const restoreSet = (mesh: InstancedMesh, store: TileStore): void => {
      if (store.deformedOrig.size === 0) return;
      const matArr = mesh.instanceMatrix.array as Float32Array;
      for (const [idx, orig] of store.deformedOrig) {
        matArr.set(orig, idx * 16);
        store.state[idx] = 0;
      }
      store.deformedOrig.clear();
      mesh.instanceMatrix.needsUpdate = true;
    };
    for (const p of this.slabPatches) restoreSet(p.mesh, p.store);
    restoreSet(this.curbMesh, this.curbStore);
    restoreSet(this.gravelMesh, this.gravelStore);
    restoreSet(this.mossMesh, this.mossStore);
  }

  /** 回傳石板、路緣石、路邊碎石與石縫青苔實例數量 */
  getStats(): { flagstones: number; curbs: number; roadsideGravel: number; moss: number } {
    let flagstones = 0;
    for (const p of this.slabPatches) flagstones += p.mesh.count;
    return {
      flagstones,
      curbs: this.curbMesh.count,
      roadsideGravel: this.gravelMesh.visible ? this.gravelMesh.count : 0,
      moss: this.mossMesh.count,
    };
  }

  /** 估算石板／路緣石／路邊碎石／青苔常駐 JS TypedArray 記憶體大小（bytes） */
  estimateHeapBytes(): number {
    const measure = (mesh: InstancedMesh, s: TileStore): number =>
      s.data.byteLength + s.colors.byteLength + s.state.byteLength
      + mesh.instanceMatrix.array.byteLength
      + (mesh.instanceColor ? mesh.instanceColor.array.byteLength : 0)
      + s.deformedOrig.size * 64;
    let total = measure(this.curbMesh, this.curbStore)
      + measure(this.gravelMesh, this.gravelStore)
      + measure(this.mossMesh, this.mossStore);
    for (const p of this.slabPatches) total += measure(p.mesh, p.store);
    return total;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
