import { Color, Matrix4, Quaternion, Vector3 } from 'three';
import { islandEdgeRadius, sampleIslandHeight, stonePathFactor } from '../arena/islandGeo';
import type { PropExclusion } from '../arena/IslandProps';

export interface PlacedItem {
  readonly matrix: Matrix4;
  readonly tint?: Color;
}

export interface IslandPropLayout {
  readonly rocks: PlacedItem[];
  readonly trees: PlacedItem[];
  readonly bushes: PlacedItem[];
  readonly grass: PlacedItem[];
  readonly flowers: PlacedItem[];
  readonly crates: PlacedItem[];
  readonly barrels: PlacedItem[];
  readonly fences: PlacedItem[];
  readonly lanterns: PlacedItem[];
  readonly banners: PlacedItem[];
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function nearAny(x: number, z: number, pad: number, excl: readonly PropExclusion[]): boolean {
  for (const e of excl) {
    if (Math.hypot(x - e.x, z - e.z) < e.radius + pad) return true;
  }
  return false;
}

function nearPlaced(x: number, z: number, minDist: number, pts: readonly [number, number][]): boolean {
  for (const p of pts) {
    if (Math.hypot(x - p[0], z - p[1]) < minDist) return true;
  }
  return false;
}

const UP = new Vector3(0, 1, 0);
function composeAt(x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, tilt = 0): Matrix4 {
  const q = new Quaternion().setFromAxisAngle(UP, yaw);
  if (tilt !== 0) q.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt));
  return new Matrix4().compose(new Vector3(x, y, z), q, new Vector3(sx, sy, sz));
}

/** 依固定種子產生全島道具佈局（避開排除區、石板主路與北向古堡視線） */
export function generateIslandPropLayout(exclusions: readonly PropExclusion[]): IslandPropLayout {
  const rand = createRng(20261209);
  const rocks: PlacedItem[] = [];
  const trees: PlacedItem[] = [];
  const bushes: PlacedItem[] = [];
  const grass: PlacedItem[] = [];
  const flowers: PlacedItem[] = [];
  const crates: PlacedItem[] = [];
  const barrels: PlacedItem[] = [];
  const fences: PlacedItem[] = [];
  const lanterns: PlacedItem[] = [];
  const banners: PlacedItem[] = [];
  const treePts: [number, number][] = [];
  const rockPts: [number, number][] = [];
  const lanternPts: [number, number][] = [];
  const bannerPts: [number, number][] = [];

  // 1) 島緣剝落岩群（18 處，緊貼懸崖外緣並避開拱橋與建築）
  for (let t = 0; t < 480 && rocks.length < 18; t++) {
    const a = rand() * Math.PI * 2;
    const edge = islandEdgeRadius(a);
    const r = (0.85 + rand() * 0.09) * edge;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (stonePathFactor(x, z) > 0.12 || nearAny(x, z, 2.2, exclusions) || nearPlaced(x, z, 5.2, rockPts)) continue;
    const s = 0.85 + rand() * 0.95;
    rocks.push({
      matrix: composeAt(x, sampleIslandHeight(x, z) - 0.16 * s, z, rand() * Math.PI * 2, s * (0.9 + rand() * 0.35), s * (0.7 + rand() * 0.45), s * (0.9 + rand() * 0.35), (rand() - 0.5) * 0.18),
      tint: new Color('#ffffff').offsetHSL((rand() - 0.5) * 0.02, 0, (rand() - 0.5) * 0.08),
    });
    rockPts.push([x, z]);
  }
  // 1b) 草坡與廢墟旁散落稜角岩（12 處）
  for (let t = 0; t < 360 && rocks.length < 30; t++) {
    const a = rand() * Math.PI * 2;
    const r = (0.26 + rand() * 0.52) * islandEdgeRadius(a);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (stonePathFactor(x, z) > 0.18 || nearAny(x, z, 2.2, exclusions) || nearPlaced(x, z, 4.5, rockPts)) continue;
    const s = 0.65 + rand() * 0.72;
    rocks.push({
      matrix: composeAt(x, sampleIslandHeight(x, z) - 0.10 * s, z, rand() * Math.PI * 2, s * 1.05, s * 0.78, s * 0.95),
      tint: new Color('#ffffff').offsetHSL((rand() - 0.5) * 0.02, 0, (rand() - 0.5) * 0.08),
    });
    rockPts.push([x, z]);
  }

  // 2) 南側與兩翼圓冠樹（8 棵，絕不擋北面古堡／拱橋／夕陽雲海構圖）
  for (let t = 0; t < 450 && trees.length < 8; t++) {
    const a = rand() * Math.PI * 2;
    if (Math.sin(a) < 0.08) continue;
    const r = (0.54 + rand() * 0.28) * islandEdgeRadius(a);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (stonePathFactor(x, z) > 0.14 || nearAny(x, z, 4.2, exclusions) || nearPlaced(x, z, 6.2, treePts)) continue;
    const s = 0.85 + rand() * 0.42;
    trees.push({
      matrix: composeAt(x, sampleIslandHeight(x, z) - 0.12, z, rand() * Math.PI * 2, s, s * (0.92 + rand() * 0.22), s),
      tint: new Color('#ffffff').offsetHSL((rand() - 0.5) * 0.03, 0, (rand() - 0.5) * 0.07),
    });
    treePts.push([x, z]);
  }

  // 3) 風吹灌木（26 叢）
  for (let t = 0; t < 460 && bushes.length < 26; t++) {
    const a = rand() * Math.PI * 2;
    const r = (0.28 + rand() * 0.58) * islandEdgeRadius(a);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (stonePathFactor(x, z) > 0.18 || nearAny(x, z, 2.0, exclusions)) continue;
    const s = 0.78 + rand() * 0.62;
    bushes.push({
      matrix: composeAt(x, sampleIslandHeight(x, z) - 0.06, z, rand() * Math.PI * 2, s * 1.1, s * 0.92, s),
      tint: new Color('#ffffff').offsetHSL((rand() - 0.5) * 0.04, 0, (rand() - 0.5) * 0.10),
    });
  }

  // 4) 點綴草叢與花叢（各 22 叢）
  // GR3：花色加飽和（原本淡粉色溶入草地睇唔到）：白、金黃、桃紅、紫
  const flowerTints = [new Color('#ffffff'), new Color('#ffd23c'), new Color('#ff7eb0'), new Color('#c48cff')];
  for (let t = 0; t < 420 && grass.length < 22; t++) {
    const a = rand() * Math.PI * 2;
    const r = (0.30 + rand() * 0.60) * islandEdgeRadius(a);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (stonePathFactor(x, z) > 0.22 || nearAny(x, z, 1.4, exclusions)) continue;
    const s = 0.9 + rand() * 0.65;
    grass.push({
      matrix: composeAt(x, sampleIslandHeight(x, z) - 0.05, z, rand() * Math.PI * 2, s, s * (0.85 + rand() * 0.35), s),
      tint: new Color('#ffffff').offsetHSL((rand() - 0.5) * 0.03, 0, (rand() - 0.5) * 0.08),
    });
  }
  for (let t = 0; t < 420 && flowers.length < 22; t++) {
    const a = rand() * Math.PI * 2;
    const r = (0.24 + rand() * 0.56) * islandEdgeRadius(a);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (stonePathFactor(x, z) > 0.20 || nearAny(x, z, 1.6, exclusions)) continue;
    // GR3（Gary 12-10：間中一兩朵花點綴）：00GameDevs flower-clump 原尺寸 1.1 m 闊太大，縮到約 0.6 倍
    // （約 0.6–1.0 m 闊、0.45–0.75 m 高，冒出草面）；保留同一 rand 消耗，唔影響之後木箱等擺位
    const s = (0.85 + rand() * 0.55) * 0.6;
    flowers.push({
      matrix: composeAt(x, sampleIslandHeight(x, z) - 0.03, z, rand() * Math.PI * 2, s, s, s),
      tint: flowerTints[flowers.length % flowerTints.length]!.clone(),
    });
  }

  // 5) 建築周邊木箱、木桶、木柵欄（僅繞主島 6 座古堡外緣擺放，避開建築碰撞與石道）
  const buildingAnchors = exclusions.slice(1, 7);
  for (let i = 0; i < buildingAnchors.length; i++) {
    const b = buildingAnchors[i]!;
    const inward = Math.atan2(-b.z, -b.x);
    const dist = b.radius + 1.35;
    const tryPlace = (angOff: number, radOff: number, list: PlacedItem[], sc: number, yawOff: number): void => {
      const a = inward + angOff;
      const x = b.x + Math.cos(a) * (dist + radOff), z = b.z + Math.sin(a) * (dist + radOff);
      if (Math.hypot(x, z) > islandEdgeRadius(Math.atan2(z, x)) - 3.2) return;
      if (stonePathFactor(x, z) > 0.24 || nearAny(x, z, 0.75, exclusions)) return;
      list.push({ matrix: composeAt(x, sampleIslandHeight(x, z) - 0.03, z, a + yawOff, sc, sc, sc) });
    };
    tryPlace(0.42, 0.2, crates, 1.15, 0.3);
    if (i % 2 === 0) tryPlace(0.62, 0.9, crates, 0.96, -0.5);
    tryPlace(-0.45, 0.25, barrels, 1.12, 0.2);
    if (i % 2 === 1) tryPlace(-0.62, 0.75, barrels, 1.02, 1.1);
    tryPlace(1.12, 0.5, fences, 1.08, Math.PI * 0.5);
    if (i < 3) tryPlace(-1.12, 0.5, fences, 1.08, Math.PI * 0.5);
  }

  // 6) 沿石板路兩側擺放石燈（10 座）與古堡入口紅金旗柱（8 枝）
  for (let t = 0; t < 500 && lanterns.length < 10; t++) {
    const a = rand() * Math.PI * 2;
    const r = (0.18 + rand() * 0.56) * islandEdgeRadius(a);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const pf = stonePathFactor(x, z);
    if (pf < 0.04 || pf > 0.28 || nearAny(x, z, 2.0, exclusions) || nearPlaced(x, z, 7.2, lanternPts)) continue;
    lanterns.push({ matrix: composeAt(x, sampleIslandHeight(x, z) - 0.04, z, Math.atan2(-x, -z), 1.0, 1.0, 1.0) });
    lanternPts.push([x, z]);
  }
  for (let i = 0; i < buildingAnchors.length && banners.length < 8; i++) {
    const b = buildingAnchors[i]!;
    const inward = Math.atan2(-b.z, -b.x);
    for (const side of i < 2 ? [-0.35, 0.35] : [0.0]) {
      if (banners.length >= 8) break;
      const a = inward + side;
      const x = b.x + Math.cos(a) * (b.radius + 1.8), z = b.z + Math.sin(a) * (b.radius + 1.8);
      if (stonePathFactor(x, z) > 0.26 || nearAny(x, z, 1.0, exclusions) || nearPlaced(x, z, 5.5, bannerPts)) continue;
      banners.push({ matrix: composeAt(x, sampleIslandHeight(x, z) - 0.05, z, Math.atan2(-x, -z), 1.05, 1.05, 1.05) });
      bannerPts.push([x, z]);
    }
  }

  // GR3：另用獨立種子加點綴花（唔改動上面所有道具嘅隨機序列）
  //  ① 主戰區（(0,4) 半徑 24 m）草地內稀疏單叢，同其他花最少相隔 2.2 m
  //  ② 石罅：石路外圈（石板邊）細叢，似由石縫長出嚟
  const frand = createRng(20261210);
  const flowerPts: [number, number][] = [];
  for (let t = 0; t < 900 && flowers.length < 52; t++) {
    const a = frand() * Math.PI * 2;
    const r = 3 + Math.sqrt(frand()) * 24;
    const x = Math.cos(a) * r, z = 4 + Math.sin(a) * r;
    if (Math.hypot(x, z) > islandEdgeRadius(Math.atan2(z, x)) - 2.5) continue;
    if (stonePathFactor(x, z) > 0.20 || nearAny(x, z, 1.4, exclusions) || nearPlaced(x, z, 2.2, flowerPts)) continue;
    const s = 0.62 + frand() * 0.2; // 約 0.55–0.7 m 高，高過草（0.27–0.47 m）
    flowerPts.push([x, z]);
    flowers.push({
      matrix: composeAt(x, sampleIslandHeight(x, z) - 0.03, z, frand() * Math.PI * 2, s, s, s),
      tint: flowerTints[flowers.length % flowerTints.length]!.clone(),
    });
  }
  for (let t = 0; t < 1600 && flowers.length < 70; t++) {
    const a = frand() * Math.PI * 2;
    const r = Math.sqrt(frand()) * 28;
    const x = Math.cos(a) * r, z = 4 + Math.sin(a) * r;
    const pf = stonePathFactor(x, z);
    if (pf < 0.46 || pf > 0.62 || nearAny(x, z, 1.0, exclusions) || nearPlaced(x, z, 3.0, flowerPts)) continue;
    const s = 0.32 + frand() * 0.08;
    flowerPts.push([x, z]);
    flowers.push({
      matrix: composeAt(x, sampleIslandHeight(x, z) + 0.02, z, frand() * Math.PI * 2, s, s * 0.9, s),
      tint: flowerTints[flowers.length % flowerTints.length]!.clone(),
    });
  }

  return { rocks, trees, bushes, grass, flowers, crates, barrels, fences, lanterns, banners };
}
