import {
  Color, DodecahedronGeometry, Euler, Group, InstancedMesh, Matrix4,
  MeshStandardMaterial, Quaternion, Vector2, Vector3,
} from 'three';
import { createSeededRng } from '../destruction/generators';
import { applyPainterlyDetailShader, applyStandardStoneShader } from '../destruction/StoneSurfacePatch';
import { sampleIslandHeight, stonePathFactor } from '../islandGeo';
import { buildBeveledSlabGeo, getStoneTextures } from '../ProceduralStoneTex';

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
export class FlagstoneFloor {
  readonly group = new Group();
  private readonly geos: { dispose: () => void }[] = [];
  private readonly mats: MeshStandardMaterial[] = [];

  constructor(seed = 20260409) {
    this.group.name = 'standardFlagstoneFloor';
    const rand = createSeededRng(seed);

    const slabMatrices: Matrix4[] = [];
    const slabColors: Color[] = [];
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
            e.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
            q.setFromEuler(e);
            p.set(x, y + sy * 0.24 - 0.02, z);
            sc.set(sx, sy, sz);
            curbMatrices.push(new Matrix4().compose(p, q, sc));
            const cc = new Color(CURB_PALETTE[Math.floor(rand() * CURB_PALETTE.length)] ?? '#b4b0c5');
            const tone = 0.88 + rand() * 0.22;
            cc.multiplyScalar(tone);
            curbColors.push(cc);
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
        e.set((rand() - 0.5) * 0.055, (rand() - 0.5) * 0.20, (rand() - 0.5) * 0.055);
        q.setFromEuler(e);
        p.set(x, y + sy * 0.24 + (rand() - 0.5) * 0.025, z);
        sc.set(sx, sy, sz);
        slabMatrices.push(new Matrix4().compose(p, q, sc));

        const base = new Color(FLAGSTONE_PALETTE[Math.floor(rand() * FLAGSTONE_PALETTE.length)] ?? '#d2cee0');
        // 00GameDevs assembleObject 逐塊 tone 差異（0.87..1.11）＋微幅冷暖偏移
        const tone = 0.87 + rand() * 0.24;
        base.multiplyScalar(tone);
        base.offsetHSL((rand() - 0.5) * 0.022, (rand() - 0.5) * 0.03, (rand() - 0.5) * 0.04);
        if (isOuter && rand() < 0.34) base.lerp(mossLerpTarget, 0.18 + rand() * 0.18);
        slabColors.push(base);

        if (rand() < (isOuter ? 0.26 : 0.055)) {
          mossSpots.push({ x: x + step * 0.44, z: z + step * 0.40, edge: isOuter });
        }
      }
    }

    const tex = getStoneTextures();
    const slabGeo = buildBeveledSlabGeo();
    this.geos.push(slabGeo);

    // 1) 主倒角石板 InstancedMesh（1 Draw Call）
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

    const slabMesh = new InstancedMesh(slabGeo, slabMat, Math.max(1, slabMatrices.length));
    slabMesh.name = 'groundFlagstones';
    slabMesh.receiveShadow = true;
    for (let i = 0; i < slabMatrices.length; i++) {
      slabMesh.setMatrixAt(i, slabMatrices[i]!);
      slabMesh.setColorAt(i, slabColors[i]!);
    }
    slabMesh.instanceMatrix.needsUpdate = true;
    if (slabMesh.instanceColor) slabMesh.instanceColor.needsUpdate = true;
    this.group.add(slabMesh);

    // 2) 走道邊緣磨損路緣石 InstancedMesh（1 Draw Call）
    const curbGeo = buildBeveledSlabGeo();
    this.geos.push(curbGeo);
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

    const curbMesh = new InstancedMesh(curbGeo, curbMat, Math.max(1, curbMatrices.length));
    curbMesh.name = 'groundCurbStones';
    curbMesh.receiveShadow = true;
    curbMesh.castShadow = false;
    for (let i = 0; i < curbMatrices.length; i++) {
      curbMesh.setMatrixAt(i, curbMatrices[i]!);
      curbMesh.setColorAt(i, curbColors[i]!);
    }
    curbMesh.instanceMatrix.needsUpdate = true;
    if (curbMesh.instanceColor) curbMesh.instanceColor.needsUpdate = true;
    this.group.add(curbMesh);

    // 3) 石板縫隙與路緣青苔簇 InstancedMesh（1 Draw Call）
    // 冇青苔點時至少放一個中心點，避免空陣列取值出錯
    if (mossSpots.length === 0) mossSpots.push({ x: 0, z: 0, edge: false });
    const mossCount = Math.min(420, mossSpots.length);
    const mossGeo = new DodecahedronGeometry(0.16, 0);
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
      e.set(0, rand() * Math.PI * 2, 0);
      q.setFromEuler(e);
      sc.set((0.46 + rand() * 0.68) * mul, (0.14 + rand() * 0.16) * mul, (0.46 + rand() * 0.68) * mul);
      p.set(sp.x, y + sc.y * 0.22 + 0.012, sp.z);
      mossMesh.setMatrixAt(i, new Matrix4().compose(p, q, sc));
      mossMesh.setColorAt(i, mossCols[i % mossCols.length]!);
    }
    mossMesh.instanceMatrix.needsUpdate = true;
    if (mossMesh.instanceColor) mossMesh.instanceColor.needsUpdate = true;
    this.group.add(mossMesh);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
