import {
  type BufferGeometry, type Camera, Color, Euler, Group, InstancedMesh, Matrix4,
  MeshStandardMaterial, OctahedronGeometry, Quaternion, Vector2, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';
import { createSeededRng } from '../destruction/generators';
import { applyPainterlyDetailShader, applyStandardStoneShader } from '../destruction/StoneSurfacePatch';
import { sampleIslandHeight, sampleTerrainNormal, stonePathFactor } from '../islandGeo';
import { buildBeveledSlabGeo, buildSimpleSlabGeo, getStoneTextures } from '../ProceduralStoneTex';
import type { TerrainDeformEvent } from '../terrain/types';

/** 破裂地磚轉為物理碎塊的回呼（由 DestructionSystem 承接，重用既有 Voronoi 碎片池，零額外 draw call） */
export type TileDebrisSpawner = (
  x: number, y: number, z: number,
  sx: number, sy: number, sz: number,
  yaw: number, colorHex: number,
  vx: number, vy: number, vz: number,
) => void;

interface TileInstanceMeta {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly yaw: number;
  readonly colorHex: number;
  readonly origMat: Matrix4;
  /** 0 = 完好，1 = 已炸碎隱藏，2 = 隨坑緣傾斜抬升 */
  state: 0 | 1 | 2;
}

/** 計算 (x, z) 到地形印記中心（或溝槽／地裂線段）的水平距離 */
function distToStamp(x: number, z: number, ev: TerrainDeformEvent): number {
  const dx = x - ev.center.x;
  const dz = z - ev.center.z;
  if (ev.length <= 0.01) return Math.hypot(dx, dz);
  const halfLen = ev.length * 0.5;
  const along = Math.max(-halfLen, Math.min(halfLen, dx * ev.dirX + dz * ev.dirZ));
  return Math.hypot(dx - ev.dirX * along, dz - ev.dirZ * along);
}

/** 不規則石板尺寸型態（長方主石板、近方石板、補縫小方石） */
const FLAGSTONE_KINDS: readonly (readonly [number, number])[] = [
  [0.64, 0.48],
  [0.50, 0.54],
  [0.42, 0.38],
  [0.58, 0.38],
];

/** 夕陽冷暖平衡古堡石板色盤（配合 00GameDevs 水彩著色器產生自然冷紫陰影與暖金受光面） */
const FLAGSTONE_PALETTE: readonly string[] = [
  '#cbc8dd',
  '#d2cee0',
  '#d6d1dc',
  '#c7c5da',
  '#dcd5d2',
];

const CURB_PALETTE: readonly string[] = [
  '#b4b0c5',
  '#bfb9c9',
  '#c8c0c8',
];

const MOSS_PALETTE: readonly string[] = [
  '#3e6e24',
  '#52852d',
  '#335c1e',
  '#6c9634',
];

/**
 * 00GameDevs 標準競技場倒角石板地面（共 3 Draw Calls：主石板＋路緣磨損石＋石縫青苔簇）：
 * - 逐塊石板透過 instanceColor 賦予 0.86–1.12 tone 色差，並疊加倒角頂點色磨白邊緣
 * - 套用 applyStandardStoneShader（水彩石粒、崩角、縫隙青苔、暖夕陽輪廓光、墨暗石縫）
 */
interface SlabQuadPatch {
  readonly mesh: InstancedMesh;
  readonly center: Vector3;
  readonly metas: TileInstanceMeta[];
}

export class FlagstoneFloor {
  readonly group = new Group();
  private readonly geos: { dispose: () => void }[] = [];
  private readonly mats: MeshStandardMaterial[] = [];
  private readonly slabGeoBeveled: BufferGeometry;
  private readonly slabGeoSimple: BufferGeometry;
  private readonly slabPatches: SlabQuadPatch[] = [];
  private readonly curbMesh: InstancedMesh;
  private readonly curbMetas: TileInstanceMeta[] = [];
  private readonly mossMesh: InstancedMesh;
  private readonly mossMetas: TileInstanceMeta[] = [];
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

    const quadMats: Matrix4[][] = [[], [], [], []];
    const quadCols: Color[][] = [[], [], [], []];
    const quadMetas: TileInstanceMeta[][] = [[], [], [], []];
    const curbMatrices: Matrix4[] = [];
    const curbColors: Color[] = [];
    const mossSpots: { x: number; z: number; edge: boolean }[] = [];

    const p = new Vector3();
    const q = new Quaternion();
    const e = new Euler();
    const sc = new Vector3();
    const mossLerpTarget = new Color('#58703b');

    // 以 0.56 m 錯縫網格沿石板走道與廣場鋪設倒角石板（半徑 35 m 內）
    const step = 0.56;
    const maxGrid = 62;
    for (let row = -maxGrid; row <= maxGrid; row++) {
      const gz = row * step;
      const shift = (row & 1) * (step * 0.48);
      for (let colIdx = -maxGrid; colIdx <= maxGrid; colIdx++) {
        const x = colIdx * step + shift + (rand() - 0.5) * 0.07;
        const z = gz + (rand() - 0.5) * 0.07;
        if (Math.hypot(x, z) > 35.0) continue;

        const pf = stonePathFactor(x, z);
        if (pf < 0.19) continue;

        // 最外圈（pf ∈ [0.19, 0.31]）布置厚重磨損路緣石（curb stones）與碎石青苔
        if (pf < 0.31) {
          if (rand() < 0.32) {
            const y = sampleIslandHeight(x, z);
            const sx = 0.44 + rand() * 0.34;
            const sy = 0.18 + rand() * 0.11;
            const sz = 0.38 + rand() * 0.28;
            const yaw = rand() * Math.PI * 2;
            e.set((rand() - 0.5) * 0.14, yaw, (rand() - 0.5) * 0.14);
            q.setFromEuler(e);
            p.set(x, y + sy * 0.24 - 0.02, z);
            sc.set(sx, sy, sz);
            const mat = new Matrix4().compose(p, q, sc);
            curbMatrices.push(mat);
            const cc = new Color(CURB_PALETTE[Math.floor(rand() * CURB_PALETTE.length)] ?? '#b4b0c5');
            const tone = 0.88 + rand() * 0.22;
            cc.multiplyScalar(tone);
            curbColors.push(cc);
            this.curbMetas.push({ x, y: p.y, z, sx, sy, sz, yaw, colorHex: cc.getHex(), origMat: mat, state: 0 });
          } else if (rand() < 0.38) {
            mossSpots.push({ x, z, edge: true });
          }
          continue;
        }

        const isOuter = pf < 0.46;
        if (isOuter && rand() < 0.42) {
          if (rand() < 0.45) mossSpots.push({ x, z, edge: true });
          continue;
        }
        if (!isOuter && rand() < 0.05) {
          mossSpots.push({ x, z, edge: false });
          continue;
        }

        const kind = FLAGSTONE_KINDS[Math.floor(rand() * FLAGSTONE_KINDS.length)]!;
        const sx = kind[0] * (0.88 + rand() * 0.22);
        const sz = kind[1] * (0.88 + rand() * 0.22);
        const sy = isOuter ? 0.14 + rand() * 0.07 : 0.10 + rand() * 0.04;
        const y = sampleIslandHeight(x, z);
        const yaw = (rand() - 0.5) * 0.20;
        e.set((rand() - 0.5) * 0.055, yaw, (rand() - 0.5) * 0.055);
        q.setFromEuler(e);
        p.set(x, y + sy * 0.24 + (rand() - 0.5) * 0.025, z);
        sc.set(sx, sy, sz);
        const qi = (x >= 0 ? 1 : 0) | (z >= 0 ? 2 : 0);
        const mat = new Matrix4().compose(p, q, sc);
        quadMats[qi]!.push(mat);

        const base = new Color(FLAGSTONE_PALETTE[Math.floor(rand() * FLAGSTONE_PALETTE.length)] ?? '#d2cee0');
        // 00GameDevs assembleObject 逐塊 tone 差異（0.87..1.11）＋微幅冷暖偏移
        const tone = 0.87 + rand() * 0.24;
        base.multiplyScalar(tone);
        base.offsetHSL((rand() - 0.5) * 0.022, (rand() - 0.5) * 0.03, (rand() - 0.5) * 0.04);
        if (isOuter && rand() < 0.34) base.lerp(mossLerpTarget, 0.18 + rand() * 0.18);
        quadCols[qi]!.push(base);
        quadMetas[qi]!.push({ x, y: p.y, z, sx, sy, sz, yaw, colorHex: base.getHex(), origMat: mat, state: 0 });

        if (rand() < (isOuter ? 0.26 : 0.055)) {
          mossSpots.push({ x: x + step * 0.44, z: z + step * 0.40, edge: isOuter });
        }
      }
    }

    const tex = getStoneTextures();
    this.slabGeoBeveled = buildBeveledSlabGeo();
    this.slabGeoSimple = buildSimpleSlabGeo();
    this.geos.push(this.slabGeoBeveled);

    // 1) 主倒角石板：按 4 空間象限分塊，自動視錐剔除身後地磚並依距離切換倒角／精簡 LOD
    const slabMat = new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: tex.albedo,
      normalMap: tex.normal,
      normalScale: new Vector2(1.32, 1.32),
      roughnessMap: tex.roughness,
      roughness: 0.87,
      metalness: 0.03,
    });
    applyStandardStoneShader(slabMat, {
      cacheKey: 'std-ground-flagstones',
      worldScale: 0.55,
      mossStrength: 0.30,
      mossHeight: 1.4,
      stainStrength: 0.08,
      edgeStrength: 0.44,
      sunsetRim: 0.30,
      creviceInk: 0.36,
    });
    this.mats.push(slabMat);

    const quadNames = ['NW', 'NE', 'SW', 'SE'];
    for (let qi = 0; qi < 4; qi++) {
      const mats = quadMats[qi]!;
      const cols = quadCols[qi]!;
      if (mats.length === 0) continue;
      const mesh = new InstancedMesh(this.slabGeoBeveled, slabMat, mats.length);
      mesh.name = `groundFlagstones_${quadNames[qi]}`;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      for (let i = 0; i < mats.length; i++) {
        mesh.setMatrixAt(i, mats[i]!);
        mesh.setColorAt(i, cols[i]!);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.frustumCulled = true;
      const center = mesh.boundingSphere ? mesh.boundingSphere.center.clone() : new Vector3();
      this.slabPatches.push({ mesh, center, metas: quadMetas[qi]! });
      this.group.add(mesh);
    }

    // 2) 走道邊緣磨損路緣石 InstancedMesh（1 Draw Call，中／低畫質改用精簡石板幾何）
    const curbMat = new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: tex.albedo,
      normalMap: tex.normal,
      normalScale: new Vector2(1.4, 1.4),
      roughnessMap: tex.roughness,
      roughness: 0.92,
      metalness: 0.03,
    });
    applyStandardStoneShader(curbMat, {
      cacheKey: 'std-ground-curbs',
      worldScale: 0.68,
      mossStrength: 0.52,
      mossHeight: 1.8,
      stainStrength: 0.12,
      edgeStrength: 0.38,
      sunsetRim: 0.36,
      creviceInk: 0.42,
    });
    this.mats.push(curbMat);

    const curbMesh = new InstancedMesh(this.slabGeoSimple, curbMat, Math.max(1, curbMatrices.length));
    curbMesh.name = 'groundCurbStones';
    curbMesh.receiveShadow = true;
    curbMesh.castShadow = false;
    for (let i = 0; i < curbMatrices.length; i++) {
      curbMesh.setMatrixAt(i, curbMatrices[i]!);
      curbMesh.setColorAt(i, curbColors[i]!);
    }
    curbMesh.count = curbMatrices.length;
    curbMesh.instanceMatrix.needsUpdate = true;
    if (curbMesh.instanceColor) curbMesh.instanceColor.needsUpdate = true;
    curbMesh.computeBoundingSphere();
    curbMesh.frustumCulled = true;
    this.curbMesh = curbMesh;
    this.group.add(curbMesh);

    // 3) 石板縫隙與路緣青苔簇 InstancedMesh（改用 8 面八面體省 78% 三角形）
    if (mossSpots.length === 0) mossSpots.push({ x: 0, z: 0, edge: false });
    const mossCount = Math.min(420, mossSpots.length);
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
    const mossCols = MOSS_PALETTE.map((hex) => new Color(hex));
    for (let i = 0; i < mossCount; i++) {
      const sp = mossSpots[Math.floor((i / mossCount) * mossSpots.length)]!;
      const y = sampleIslandHeight(sp.x, sp.z);
      const mul = sp.edge ? 1.18 : 0.64;
      const yaw = rand() * Math.PI * 2;
      e.set(0, yaw, 0);
      q.setFromEuler(e);
      sc.set((0.46 + rand() * 0.68) * mul, (0.14 + rand() * 0.16) * mul, (0.46 + rand() * 0.68) * mul);
      p.set(sp.x, y + sc.y * 0.22 + 0.012, sp.z);
      const mMat = new Matrix4().compose(p, q, sc);
      mossMesh.setMatrixAt(i, mMat);
      const mCol = mossCols[i % mossCols.length]!;
      mossMesh.setColorAt(i, mCol);
      this.mossMetas.push({ x: sp.x, y: p.y, z: sp.z, sx: sc.x, sy: sc.y, sz: sc.z, yaw, colorHex: mCol.getHex(), origMat: mMat, state: 0 });
    }
    mossMesh.instanceMatrix.needsUpdate = true;
    if (mossMesh.instanceColor) mossMesh.instanceColor.needsUpdate = true;
    mossMesh.computeBoundingSphere();
    mossMesh.frustumCulled = true;
    mossMesh.castShadow = false;
    this.mossMesh = mossMesh;
    this.group.add(mossMesh);
  }

  /** 依畫質調整石板倒角幾何與青苔密度 */
  applyQuality(level: QualityLevel): void {
    this.quality = level;
    this.curbMesh.geometry = level === 'high' ? this.slabGeoBeveled : this.slabGeoSimple;
    this.mossMesh.count = level === 'low' ? Math.round(this.maxMossCount * 0.45) : this.maxMossCount;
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

    const processSet = (mesh: InstancedMesh, metas: TileInstanceMeta[], allowDebris: boolean): void => {
      let dirty = false;
      for (let i = 0; i < metas.length; i++) {
        const m = metas[i]!;
        if (m.state === 1) continue;
        if (m.x < ev.bounds.minX || m.x > ev.bounds.maxX || m.z < ev.bounds.minZ || m.z > ev.bounds.maxZ) continue;
        const d = distToStamp(m.x, m.z, ev);
        if (d > rimR) continue;

        if (canBreak && d < breakR) {
          m.state = 1;
          mesh.setMatrixAt(i, this.zeroMat);
          dirty = true;
          if (allowDebris && spawnTileDebris && debrisBudget > 0) {
            breakCursor++;
            // 均勻抽樣生成物理碎塊（避免密集地磚一次生成過多剛體造成卡頓）
            const stride = ev.kind === 'crater' ? 2 : 3;
            if (breakCursor % stride === 0) {
              debrisBudget--;
              const dx = m.x - ev.center.x;
              const dz = m.z - ev.center.z;
              const hLen = Math.hypot(dx, dz) || 1;
              const popSpd = Math.min(7.5, 1.8 + ev.depth * 1.35) * (0.45 + 0.55 * (d / Math.max(0.5, breakR)));
              const upSpd = 2.2 + Math.min(5.2, ev.depth * 1.45) * (1 - 0.35 * (d / Math.max(0.5, breakR)));
              spawnTileDebris(
                m.x, m.y + 0.14, m.z,
                m.sx, Math.max(0.14, m.sy), m.sz,
                m.yaw, m.colorHex,
                (dx / hLen) * popSpd, upSpd, (dz / hLen) * popSpd,
              );
            }
          }
        } else {
          // 坑緣石板隨隆起與坡度法線傾斜抬升
          m.state = 2;
          const newY = sampleIslandHeight(m.x, m.z);
          sampleTerrainNormal(m.x, m.z, this.tmpNorm);
          this.tmpQuat.setFromUnitVectors(this.upAxis, this.tmpNorm);
          this.tmpYawQ.setFromAxisAngle(this.upAxis, m.yaw);
          this.tmpQuat.multiply(this.tmpYawQ);
          this.tmpPos.set(m.x, newY + m.sy * 0.24, m.z);
          this.tmpScale.set(m.sx, m.sy, m.sz);
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
          mesh.setMatrixAt(i, this.tmpMat);
          dirty = true;
        }
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
    };

    for (const p of this.slabPatches) processSet(p.mesh, p.metas, true);
    processSet(this.curbMesh, this.curbMetas, true);

    // 青苔：彈坑內直接移除，坑緣貼合新地面
    let mossDirty = false;
    const mossBreakR = ev.radius * 1.08;
    for (let i = 0; i < this.mossMetas.length; i++) {
      const m = this.mossMetas[i]!;
      if (m.state === 1) continue;
      if (m.x < ev.bounds.minX || m.x > ev.bounds.maxX || m.z < ev.bounds.minZ || m.z > ev.bounds.maxZ) continue;
      const d = distToStamp(m.x, m.z, ev);
      if (d > rimR) continue;
      if (d < mossBreakR) {
        m.state = 1;
        this.mossMesh.setMatrixAt(i, this.zeroMat);
      } else {
        m.state = 2;
        const newY = sampleIslandHeight(m.x, m.z);
        this.tmpQuat.setFromAxisAngle(this.upAxis, m.yaw);
        this.tmpPos.set(m.x, newY + m.sy * 0.22 + 0.012, m.z);
        this.tmpScale.set(m.sx, m.sy, m.sz);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.mossMesh.setMatrixAt(i, this.tmpMat);
      }
      mossDirty = true;
    }
    if (mossDirty) this.mossMesh.instanceMatrix.needsUpdate = true;
  }

  /** 對局重開時還原所有受損或傾斜的石板、路緣石與青苔 */
  reset(): void {
    const restoreSet = (mesh: InstancedMesh, metas: TileInstanceMeta[]): void => {
      let dirty = false;
      for (let i = 0; i < metas.length; i++) {
        const m = metas[i]!;
        if (m.state === 0) continue;
        m.state = 0;
        mesh.setMatrixAt(i, m.origMat);
        dirty = true;
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
    };
    for (const p of this.slabPatches) restoreSet(p.mesh, p.metas);
    restoreSet(this.curbMesh, this.curbMetas);
    restoreSet(this.mossMesh, this.mossMetas);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
