import {
  Color, CylinderGeometry, DodecahedronGeometry, Group, IcosahedronGeometry, InstancedMesh,
  Matrix4, MeshStandardMaterial, Quaternion, Vector2, Vector3,
} from 'three';
import { islandEdgeRadius, sampleIslandHeight, stonePathFactor } from './islandGeo';
import { buildPlazaSlabs } from './PlazaSlabs';
import { buildBeveledSlabGeo, getStoneTextures } from './ProceduralStoneTex';

export interface PropExclusion {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** 固定種子隨機數（確保每次載入地形道具一致） */
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function isNearExclusion(x: number, z: number, pad: number, excl: readonly PropExclusion[]): boolean {
  for (const e of excl) {
    if (Math.hypot(x - e.x, z - e.z) < e.radius + pad) return true;
  }
  return false;
}

/**
 * 浮空島環境道具（全部以 InstancedMesh 繪製，僅 6 個 draw call）：
 * - 石板小路（~140 塊）
 * - 散落低多邊形石頭（~65 塊）
 * - 低多邊形樹（28 棵：樹幹 + 雙層暖金／鮮綠樹冠）
 * - 灌木（32 叢，與樹冠共用材質或獨立低矮樹冠）
 * - 花叢（180 朵粉白／暖黃／淡紫小花）
 */
export function buildIslandProps(exclusions: readonly PropExclusion[]): Group {
  const group = new Group();
  group.name = 'islandProps';
  const rand = createRng(20261208);
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const sc = new Vector3();
  const up = new Vector3(0, 1, 0);
  const col = new Color();

  // 1) 石板小路細塊立體倒角石（沿 4 條主路鋪設，與廣場質感統一）
  const stoneTex = getStoneTextures();
  const slabGeo = buildBeveledSlabGeo();
  const slabMat = new MeshStandardMaterial({
    color: '#ffffff',
    map: stoneTex.albedo,
    normalMap: stoneTex.normal,
    normalScale: new Vector2(0.8, 0.8),
    roughnessMap: stoneTex.roughness,
    roughness: 0.9,
    metalness: 0.04,
  });
  const slabMatrices: Matrix4[] = [];
  const slabColors: Color[] = [];
  const addPathSlabs = (axis: 'north' | 'south' | 'east' | 'west'): void => {
    for (let dist = 13.8; dist <= 45; dist += 1.05) {
      const sign = axis === 'north' || axis === 'west' ? -1 : 1;
      for (let lane = -1; lane <= 1; lane++) {
        if (lane === 0 && rand() < 0.2) continue;
        const lateral = lane * 0.92 + (rand() - 0.5) * 0.25;
        let x = 0;
        let z = 0;
        if (axis === 'north' || axis === 'south') {
          z = sign * dist;
          x = Math.sin(z * 0.105) * (axis === 'north' ? 1.8 : 2.1) + lateral;
        } else {
          x = sign * dist;
          z = -2 + Math.sin(x * 0.1) * 1.6 + lateral;
        }
        if (isNearExclusion(x, z, 0.6, exclusions)) continue;
        const y = sampleIslandHeight(x, z) + 0.04;
        q.setFromAxisAngle(up, (rand() - 0.5) * 0.35);
        sc.set(0.70 + rand() * 0.28, 0.13 + rand() * 0.05, 0.68 + rand() * 0.26);
        p.set(x, y, z);
        slabMatrices.push(new Matrix4().compose(p, q, sc));
        slabColors.push(new Color('#ab9db8').offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.1));
      }
    }
  };
  addPathSlabs('north');
  addPathSlabs('south');
  addPathSlabs('east');
  addPathSlabs('west');

  const slabs = new InstancedMesh(slabGeo, slabMat, slabMatrices.length);
  slabs.receiveShadow = true;
  slabMatrices.forEach((mat, i) => {
    slabs.setMatrixAt(i, mat);
    slabs.setColorAt(i, slabColors[i]!);
  });
  slabs.instanceMatrix.needsUpdate = true;
  if (slabs.instanceColor) slabs.instanceColor.needsUpdate = true;
  group.add(slabs);

  // 2) 散落低多邊形石頭（68 塊，偏愛懸崖邊與山坡）
  const rockGeo = new DodecahedronGeometry(1, 0);
  const rockMat = new MeshStandardMaterial({ color: '#8d828d', flatShading: true, roughness: 0.9, metalness: 0.05 });
  const rockCount = 68;
  const rocks = new InstancedMesh(rockGeo, rockMat, rockCount);
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  let ri = 0;
  for (let tries = 0; tries < 400 && ri < rockCount; tries++) {
    const angle = rand() * Math.PI * 2;
    const edge = islandEdgeRadius(angle);
    const r = (rand() < 0.6 ? 0.72 + rand() * 0.24 : 0.30 + rand() * 0.45) * edge;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (stonePathFactor(x, z) > 0.25 || isNearExclusion(x, z, 2.2, exclusions)) continue;
    const y = sampleIslandHeight(x, z);
    const sx = 0.45 + rand() * 1.45;
    const sy = 0.35 + rand() * 0.95;
    const sz = 0.45 + rand() * 1.35;
    q.setFromAxisAngle(new Vector3(rand() - 0.5, 1, rand() - 0.5).normalize(), rand() * Math.PI * 2);
    p.set(x, y + sy * 0.28, z);
    sc.set(sx, sy, sz);
    m.compose(p, q, sc);
    rocks.setMatrixAt(ri, m);
    col.set('#8f8491').offsetHSL((rand() - 0.5) * 0.04, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.14);
    rocks.setColorAt(ri, col);
    ri++;
  }
  rocks.count = ri;
  rocks.instanceMatrix.needsUpdate = true;
  if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  group.add(rocks);

  addTreesAndFlowers(group, rand, exclusions);
  group.add(buildPlazaSlabs(rand));
  return group;
}

/** 加入 28 棵低多邊形樹（樹幹＋雙層暖金／鮮綠樹冠）、32 叢灌木與 180 朵花叢 */
function addTreesAndFlowers(group: Group, rand: () => number, exclusions: readonly PropExclusion[]): void {
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const sc = new Vector3();
  const up = new Vector3(0, 1, 0);
  const col = new Color();

  const treeCount = 14;
  const bushCount = 28;
  const trunkGeo = new CylinderGeometry(0.14, 0.28, 2.5, 6);
  trunkGeo.translate(0, 1.25, 0);
  const trunkMat = new MeshStandardMaterial({ color: '#695350', flatShading: true, roughness: 0.92, metalness: 0.02 });
  const trunks = new InstancedMesh(trunkGeo, trunkMat, treeCount);
  trunks.castShadow = true;
  trunks.receiveShadow = true;

  // 樹冠與灌木共用低多邊形球體（收斂比例與色調，讓位給古堡建築與夕陽構圖）
  const foliageGeo = new IcosahedronGeometry(1, 1);
  const foliageMat = new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.84, metalness: 0.02 });
  const foliage = new InstancedMesh(foliageGeo, foliageMat, treeCount * 2 + bushCount);
  foliage.castShadow = false;
  foliage.receiveShadow = true;

  const treePalette = [new Color('#c9954c'), new Color('#7fa64e'), new Color('#95b254'), new Color('#b58958')];
  let ti = 0;
  let fi = 0;
  for (let tries = 0; tries < 500 && ti < treeCount; tries++) {
    const angle = rand() * Math.PI * 2;
    // 避開正前方（-Z 古堡與拱橋主視線扇區）
    if (Math.sin(angle) < -0.55 && Math.abs(Math.cos(angle)) < 0.65) continue;
    const edge = islandEdgeRadius(angle);
    const r = (0.56 + rand() * 0.34) * edge;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (stonePathFactor(x, z) > 0.15 || isNearExclusion(x, z, 4.5, exclusions)) continue;
    const y = sampleIslandHeight(x, z);
    const scale = 0.68 + rand() * 0.52;
    const yaw = rand() * Math.PI * 2;

    q.setFromAxisAngle(up, yaw);
    p.set(x, y - 0.15, z);
    sc.set(scale, scale * (0.9 + rand() * 0.3), scale);
    m.compose(p, q, sc);
    trunks.setMatrixAt(ti, m);

    const baseCol = treePalette[ti % treePalette.length]!;
    // 下層主樹冠（略扁寬，具夕陽浮空島風格）
    p.set(x, y + 2.6 * scale, z);
    sc.set(1.75 * scale, 1.05 * scale, 1.75 * scale);
    m.compose(p, q, sc);
    foliage.setMatrixAt(fi, m);
    col.copy(baseCol).offsetHSL((rand() - 0.5) * 0.03, 0, (rand() - 0.5) * 0.08);
    foliage.setColorAt(fi++, col);

    // 上層副樹冠（偏亮暖金）
    p.set(x + Math.cos(yaw) * 0.45 * scale, y + 3.55 * scale, z + Math.sin(yaw) * 0.45 * scale);
    sc.set(1.25 * scale, 0.8 * scale, 1.25 * scale);
    m.compose(p, q, sc);
    foliage.setMatrixAt(fi, m);
    col.copy(baseCol).offsetHSL(0.01, 0.05, 0.08);
    foliage.setColorAt(fi++, col);
    ti++;
  }
  trunks.count = ti;
  trunks.instanceMatrix.needsUpdate = true;

  // 低矮灌木（32 叢）
  const bushPalette = [new Color('#5e9638'), new Color('#7eb344'), new Color('#a6bd48')];
  let bi = 0;
  for (let tries = 0; tries < 400 && bi < bushCount; tries++) {
    const angle = rand() * Math.PI * 2;
    const edge = islandEdgeRadius(angle);
    const r = (0.30 + rand() * 0.58) * edge;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (stonePathFactor(x, z) > 0.2 || isNearExclusion(x, z, 2.8, exclusions)) continue;
    const y = sampleIslandHeight(x, z);
    const s = 0.55 + rand() * 0.55;
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    p.set(x, y + s * 0.42, z);
    sc.set(s * 1.25, s * 0.72, s * 1.15);
    m.compose(p, q, sc);
    foliage.setMatrixAt(fi, m);
    col.copy(bushPalette[bi % bushPalette.length]!).offsetHSL(0, 0, (rand() - 0.5) * 0.08);
    foliage.setColorAt(fi++, col);
    bi++;
  }
  foliage.count = fi;
  foliage.instanceMatrix.needsUpdate = true;
  if (foliage.instanceColor) foliage.instanceColor.needsUpdate = true;
  group.add(trunks, foliage);

  // 花叢（180 朵，粉白／金黃／淡紫小花點綴草地）
  const flowerCount = 180;
  const flowerGeo = new DodecahedronGeometry(0.14, 0);
  const flowerMat = new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.6, metalness: 0.0 });
  const flowers = new InstancedMesh(flowerGeo, flowerMat, flowerCount);
  const flowerPalette = [new Color('#fff6d6'), new Color('#ffd570'), new Color('#ffb5d6'), new Color('#d9b8ff')];
  let fli = 0;
  for (let tries = 0; tries < 900 && fli < flowerCount; tries++) {
    const angle = rand() * Math.PI * 2;
    const edge = islandEdgeRadius(angle);
    const r = (0.28 + rand() * 0.56) * edge;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (stonePathFactor(x, z) > 0.2 || isNearExclusion(x, z, 2.0, exclusions)) continue;
    const y = sampleIslandHeight(x, z);
    const s = 0.7 + rand() * 0.85;
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    p.set(x, y + 0.16 * s, z);
    sc.set(s * 1.1, s * 0.65, s * 1.1);
    m.compose(p, q, sc);
    flowers.setMatrixAt(fli, m);
    flowers.setColorAt(fli, flowerPalette[fli % flowerPalette.length]!);
    fli++;
  }
  flowers.count = fli;
  flowers.instanceMatrix.needsUpdate = true;
  if (flowers.instanceColor) flowers.instanceColor.needsUpdate = true;
  group.add(flowers);
}
