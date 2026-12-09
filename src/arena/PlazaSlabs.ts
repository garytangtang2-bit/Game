import {
  Color, DodecahedronGeometry, Euler, Group, InstancedMesh, Matrix4, MeshStandardMaterial,
  Quaternion, Vector3,
} from 'three';
import { buildChippedSlabGeo } from './ground/ChippedSlabGeo';
import { createFlagstoneMaterial, pickFlagstoneColor } from './ground/FlagstoneSurfaceShader';
import { sampleIslandHeight, stonePathFactor } from './islandGeo';

/** 3 種不規則石板尺寸型態（0.35–0.60 m，混合錯落取代整齊大瓷磚） */
const SLAB_TYPES: readonly (readonly [number, number])[] = [
  [0.54, 0.42], // 橫向長石板
  [0.42, 0.48], // 近方塊磨損石板
  [0.37, 0.35], // 細小補縫方石
];

/**
 * 窄身石板走道與路緣殘石／青苔（2 個 InstancedMesh = 2 draw calls）：
 * - 與 FlagstoneFloor 共用同一套 T15b 程序化石面著色器、不規則缺角倒角幾何與暖冷／帶啡石色盤
 * - 走道外緣加上磨損石欄邊石與碎石，石縫塞入深色青苔簇
 */
export function buildPlazaSlabs(rand: () => number): Group {
  const group = new Group();
  group.name = 'plazaSlabs';

  const matrices: Matrix4[] = [];
  const colors: Color[] = [];
  const seamSpots: { x: number; z: number; edge: boolean }[] = [];
  const p = new Vector3();
  const q = new Quaternion();
  const e = new Euler();
  const sc = new Vector3();

  // 以 0.52 m 細格沿石板走道取樣（僅在 stonePathFactor > 0.32 處鋪石板）
  const step = 0.52;
  const maxGrid = 64;
  for (let row = -maxGrid; row <= maxGrid; row++) {
    const gz = row * step;
    const shift = (row & 1) * (step * 0.47);
    for (let colIdx = -maxGrid; colIdx <= maxGrid; colIdx++) {
      const x = colIdx * step + shift + (rand() - 0.5) * 0.08;
      const z = gz + (rand() - 0.5) * 0.08;
      if (Math.hypot(x, z) > 34.5) continue;
      const pf = stonePathFactor(x, z);
      if (pf < 0.24) continue;

      const isEdge = pf < 0.44;
      // 走道外緣自然破缺殘落；內側偶留裂縫長青苔
      if (isEdge && rand() < 0.52) {
        if (rand() < 0.35) seamSpots.push({ x, z, edge: true });
        continue;
      }
      if (!isEdge && rand() < 0.06) {
        seamSpots.push({ x, z, edge: false });
        continue;
      }

      const kind = SLAB_TYPES[Math.floor(rand() * SLAB_TYPES.length)]!;
      const sx = kind[0] * (0.86 + rand() * 0.24);
      const sz = kind[1] * (0.86 + rand() * 0.24);
      const sy = isEdge ? 0.14 + rand() * 0.09 : 0.09 + rand() * 0.05;
      const y = sampleIslandHeight(x, z);
      e.set((rand() - 0.5) * 0.08, (rand() - 0.5) * 0.26, (rand() - 0.5) * 0.08);
      q.setFromEuler(e);
      p.set(x, y + sy * 0.28 + (rand() - 0.5) * 0.035, z);
      sc.set(sx, sy, sz);
      matrices.push(new Matrix4().compose(p, q, sc));

      // 與 FlagstoneFloor 共用逐塊暖灰／冷灰／帶啡色差與外緣泥苔沾染
      colors.push(pickFlagstoneColor(rand, isEdge, new Color()));

      if (rand() < (isEdge ? 0.24 : 0.045)) {
        seamSpots.push({ x: x + step * 0.42, z: z + step * 0.38, edge: isEdge });
      }
    }
  }

  // 與 FlagstoneFloor 共用同一套缺角倒角幾何與程序化石面著色器（同 cacheKey 零額外 program）
  const slabGeo = buildChippedSlabGeo();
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
  const slabMesh = new InstancedMesh(slabGeo, slabMat, Math.max(1, matrices.length));
  slabMesh.receiveShadow = true;
  for (let i = 0; i < matrices.length; i++) {
    slabMesh.setMatrixAt(i, matrices[i]!);
    slabMesh.setColorAt(i, colors[i]!);
  }
  slabMesh.instanceMatrix.needsUpdate = true;
  if (slabMesh.instanceColor) slabMesh.instanceColor.needsUpdate = true;
  group.add(slabMesh);

  // 石縫與走道邊緣深綠青苔簇
  const mossCount = Math.min(340, Math.max(1, seamSpots.length));
  const mossGeo = new DodecahedronGeometry(0.17, 0);
  const mossMat = new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.92, metalness: 0.02 });
  const mossMesh = new InstancedMesh(mossGeo, mossMat, mossCount);
  mossMesh.receiveShadow = true;
  const mossCols = [new Color('#447d28'), new Color('#5c9432'), new Color('#386922'), new Color('#78a638')];
  for (let i = 0; i < mossCount; i++) {
    const sp = seamSpots[Math.floor((i / mossCount) * seamSpots.length)]!;
    const y = sampleIslandHeight(sp.x, sp.z);
    const mul = sp.edge ? 1.15 : 0.62;
    e.set(0, rand() * Math.PI * 2, 0);
    q.setFromEuler(e);
    sc.set((0.42 + rand() * 0.65) * mul, (0.14 + rand() * 0.18) * mul, (0.42 + rand() * 0.65) * mul);
    p.set(sp.x, y + sc.y * 0.25 + 0.015, sp.z);
    mossMesh.setMatrixAt(i, new Matrix4().compose(p, q, sc));
    mossMesh.setColorAt(i, mossCols[i % mossCols.length]!);
  }
  mossMesh.instanceMatrix.needsUpdate = true;
  if (mossMesh.instanceColor) mossMesh.instanceColor.needsUpdate = true;
  group.add(mossMesh);

  return group;
}
