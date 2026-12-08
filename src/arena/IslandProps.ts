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

  // 1) 走道邊緣破舊石欄塊與散落碎石（沿窄身石板路兩側與廢墟周邊點綴）
  const stoneTex = getStoneTextures();
  const curbGeo = buildBeveledSlabGeo();
  const curbMat = new MeshStandardMaterial({
    color: '#ffffff',
    map: stoneTex.albedo,
    normalMap: stoneTex.normal,
    normalScale: new Vector2(1.15, 1.15),
    roughnessMap: stoneTex.roughness,
    roughness: 0.94,
    metalness: 0.03,
  });
  const curbMats: Matrix4[] = [];
  const curbCols: Color[] = [];
  const curbBase = [new Color('#c4bed6'), new Color('#cfc9df'), new Color('#b8b0cc')];
  for (let i = 0; i < 650 && curbMats.length < 180; i++) {
    const a = rand() * Math.PI * 2;
    const edge = islandEdgeRadius(a);
    const r = (0.14 + rand() * 0.72) * edge;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const pf = stonePathFactor(x, z);
    // 集中在石板路外緣（0.08..0.38）形成殘缺石護邊與散落碎磚塊
    if (pf < 0.06 || pf > 0.36 || isNearExclusion(x, z, 0.8, exclusions)) continue;
    const y = sampleIslandHeight(x, z);
    const isCurb = rand() < 0.42;
    const sx = isCurb ? 0.55 + rand() * 0.42 : 0.24 + rand() * 0.26;
    const sy = isCurb ? 0.22 + rand() * 0.18 : 0.12 + rand() * 0.12;
    const sz = isCurb ? 0.32 + rand() * 0.24 : 0.22 + rand() * 0.24;
    q.setFromAxisAngle(up, (rand() - 0.5) * Math.PI);
    p.set(x, y + sy * 0.36, z);
    sc.set(sx, sy, sz);
    curbMats.push(new Matrix4().compose(p, q, sc));
    curbCols.push(curbBase[curbMats.length % curbBase.length]!.clone().offsetHSL((rand() - 0.5) * 0.02, 0, (rand() - 0.5) * 0.07));
  }
  const curbs = new InstancedMesh(curbGeo, curbMat, Math.max(1, curbMats.length));
  curbs.castShadow = true;
  curbs.receiveShadow = true;
  curbMats.forEach((mat, i) => {
    curbs.setMatrixAt(i, mat);
    curbs.setColorAt(i, curbCols[i]!);
  });
  curbs.instanceMatrix.needsUpdate = true;
  if (curbs.instanceColor) curbs.instanceColor.needsUpdate = true;
  group.add(curbs);

  // 2) 散落低多邊形石頭與碎石群（150 塊，暖灰石色，點綴草坡、廢墟旁與崖邊）
  const rockGeo = new DodecahedronGeometry(1, 0);
  const rockMat = new MeshStandardMaterial({ color: '#aba2a8', flatShading: true, roughness: 0.92, metalness: 0.04 });
  const rockCount = 150;
  const rocks = new InstancedMesh(rockGeo, rockMat, rockCount);
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  let ri = 0;
  for (let tries = 0; tries < 700 && ri < rockCount; tries++) {
    const angle = rand() * Math.PI * 2;
    const edge = islandEdgeRadius(angle);
    const r = (rand() < 0.52 ? 0.65 + rand() * 0.28 : 0.18 + rand() * 0.52) * edge;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (stonePathFactor(x, z) > 0.22 || isNearExclusion(x, z, 1.5, exclusions)) continue;
    const y = sampleIslandHeight(x, z);
    const small = rand() < 0.62;
    const sx = small ? 0.22 + rand() * 0.42 : 0.55 + rand() * 1.15;
    const sy = small ? 0.16 + rand() * 0.28 : 0.35 + rand() * 0.72;
    const sz = small ? 0.22 + rand() * 0.42 : 0.50 + rand() * 1.05;
    q.setFromAxisAngle(new Vector3(rand() - 0.5, 1, rand() - 0.5).normalize(), rand() * Math.PI * 2);
    p.set(x, y + sy * 0.25, z);
    sc.set(sx, sy, sz);
    m.compose(p, q, sc);
    rocks.setMatrixAt(ri, m);
    col.set('#aaa1a8').offsetHSL((rand() - 0.5) * 0.025, (rand() - 0.5) * 0.03, (rand() - 0.5) * 0.09);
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

  const treeCount = 10;
  const bushCount = 34;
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

  const treePalette = [new Color('#d4a238'), new Color('#6cb034'), new Color('#8cc43e'), new Color('#c4983a')];
  let ti = 0;
  let fi = 0;
  for (let tries = 0; tries < 500 && ti < treeCount; tries++) {
    const angle = rand() * Math.PI * 2;
    // 避開整個北向與前側懸崖扇區，絕不擋住拱橋、古堡與雲海視線
    if (Math.sin(angle) < 0.12) continue;
    const edge = islandEdgeRadius(angle);
    const r = (0.50 + rand() * 0.32) * edge;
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

  // 低矮灌木（32 叢，飽和橄欖綠至黃綠，對抗夕陽暖光不發灰）
  const bushPalette = [new Color('#4ca328'), new Color('#6db832'), new Color('#a6c93a')];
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
