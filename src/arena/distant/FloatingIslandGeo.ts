import { Color } from 'three';
import type { MeshBuilder } from './MeshBuilder';

export interface IslandGeoParams {
  /** 島頂水平半徑（公尺） */
  readonly radius: number;
  /** 懸崖至底部尖錐總深度（公尺） */
  readonly depth: number;
  /** 確定性隨機種子（確保每座島形狀獨一無二） */
  readonly seed: number;
  /** 細節階數（遠景層可用較少分段省三角形） */
  readonly detail: 'high' | 'medium' | 'low';
  /** 是否為近景可踏衛星島（保持 y = 0 頂面平整以密合可破壞建築與碰撞體） */
  readonly isSatellite?: boolean;
}

const COL_GRASS_TOP = new Color('#5da236');
const COL_GRASS_SUN = new Color('#84b83e');
const COL_GRASS_RIM = new Color('#3f7228');
const COL_STRATA_WARM = new Color('#8f7d74');
const COL_STRATA_MID = new Color('#736976');
const COL_STRATA_COOL = new Color('#5a5368');
const COL_STRATA_DEEP = new Color('#413b56');
const COL_ROOT = new Color('#5a433c');
const COL_VINE = new Color('#3d6630');

function makeRng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 計算角度處不規則自然岩緣半徑倍率（避免圓盤與單調正多邊形） */
function sampleRimNoise(angle: number, seed: number, isSatellite: boolean): number {
  const amp = isSatellite ? 0.08 : 0.20;
  const p1 = seed * 1.73;
  const p2 = seed * 3.19;
  const p3 = seed * 5.41;
  return (
    1.0 +
    Math.sin(angle * 2 + p1) * amp * 0.55 +
    Math.cos(angle * 3 - p2) * amp * 0.48 +
    Math.sin(angle * 5 + p3) * amp * 0.34 +
    Math.cos(angle * 7 - p1 * 0.7) * amp * 0.22
  );
}

/**
 * 將具水平岩層節理、垂掛草緣、懸吊岩刺與垂根的寫實風格化浮空島寫入 MeshBuilder。
 * 島頂中心位於 (0, 0, 0)，向下延伸至約 -depth。
 */
export function appendFloatingIsland(mb: MeshBuilder, params: IslandGeoParams): void {
  const { radius, depth, seed, detail } = params;
  const isSat = Boolean(params.isSatellite);
  const rand = makeRng(seed);
  const segs = detail === 'high' ? 22 : detail === 'medium' ? 18 : 14;
  const tmpCol = new Color();

  // 水平岩層階梯規格：[深度比例, 半徑收縮, 凸出節理量, 岩色]
  const strata: readonly {
    tDepth: number;
    rScale: number;
    ledgeBoost: number;
    color: Color;
  }[] = [
    { tDepth: 0.00, rScale: 0.96, ledgeBoost: 0.00, color: COL_STRATA_WARM },
    { tDepth: 0.08, rScale: 0.92, ledgeBoost: -0.05, color: COL_STRATA_MID },
    { tDepth: 0.17, rScale: 0.97, ledgeBoost: 0.07, color: COL_STRATA_WARM },
    { tDepth: 0.28, rScale: 0.84, ledgeBoost: -0.07, color: COL_STRATA_MID },
    { tDepth: 0.40, rScale: 0.86, ledgeBoost: 0.06, color: COL_STRATA_COOL },
    { tDepth: 0.54, rScale: 0.68, ledgeBoost: -0.06, color: COL_STRATA_COOL },
    { tDepth: 0.70, rScale: 0.52, ledgeBoost: 0.05, color: COL_STRATA_DEEP },
    { tDepth: 0.86, rScale: 0.28, ledgeBoost: -0.04, color: COL_STRATA_DEEP },
  ];

  // 底部岩尖故意偏心，徹底打破「倒立圓錐」對稱呆板感
  const tipOffX = (rand() - 0.5) * radius * (isSat ? 0.16 : 0.34);
  const tipOffZ = (rand() - 0.5) * radius * (isSat ? 0.16 : 0.34);

  const rings: [number, number, number][][] = [];
  for (let li = 0; li < strata.length; li++) {
    const st = strata[li]!;
    const ring: [number, number, number][] = [];
    const drift = st.tDepth * st.tDepth;
    for (let si = 0; si < segs; si++) {
      const a = (si / segs) * Math.PI * 2;
      const baseRim = sampleRimNoise(a, seed, isSat);
      // 每個岩層有獨立的水平節理凹凸與角向裂隙
      const strataJitter =
        1.0 +
        st.ledgeBoost +
        Math.sin(a * 6 + li * 2.1 + seed) * 0.075 +
        Math.cos(a * 11 - li * 1.7 + seed * 0.6) * 0.04;
      const r = radius * baseRim * st.rScale * strataJitter;
      const yWave = li === 0 ? -0.18 : Math.sin(a * 4 + li * 1.9 + seed) * depth * 0.028;
      ring.push([
        Math.cos(a) * r + tipOffX * drift,
        -st.tDepth * depth + yWave,
        Math.sin(a) * r + tipOffZ * drift,
      ]);
    }
    rings.push(ring);
  }

  // 繪製多層階梯岩壁與底部不規則尖岩收尾
  for (let li = 0; li < rings.length - 1; li++) {
    const r0 = rings[li]!;
    const r1 = rings[li + 1]!;
    const st = strata[li]!;
    const nextSt = strata[li + 1]!;
    const isUnderLedge = nextSt.rScale < st.rScale * 0.94;
    for (let si = 0; si < segs; si++) {
      const nxt = (si + 1) % segs;
      const shade = (isUnderLedge ? 0.86 : 1.02) + 0.08 * Math.sin(si * 1.7 + li);
      tmpCol.copy(st.color).lerp(nextSt.color, 0.35);
      // 外向逆時針驗證：(r0[nxt]-r0[si]) × (r1[nxt]-r0[si]) 嚴格朝外 (+X, +Z)
      mb.addQuad(...r0[si]!, ...r0[nxt]!, ...r1[nxt]!, ...r1[si]!, tmpCol, 0, shade);
    }
  }
  const lastRing = rings[rings.length - 1]!;
  const tip: [number, number, number] = [tipOffX, -depth * (1.03 + rand() * 0.12), tipOffZ];
  for (let si = 0; si < segs; si++) {
    const nxt = (si + 1) % segs;
    mb.addTri(...lastRing[si]!, ...lastRing[nxt]!, ...tip, COL_STRATA_DEEP, 0, 0.82);
  }

  appendGrassCapAndDetails(mb, params, segs, rings, rand);
}

/** 建立柔邊外懸草帽、下垂苔唇、懸吊岩刺、垂掛根蔓與底側碎浮石 */
function appendGrassCapAndDetails(
  mb: MeshBuilder,
  params: IslandGeoParams,
  segs: number,
  rings: readonly [number, number, number][][],
  rand: () => number,
): void {
  const { radius, depth, seed, detail } = params;
  const isSat = Boolean(params.isSatellite);
  const tmpCol = new Color();

  // 1) 外懸草帽：由中心高台 → 內坡 → 外懸唇緣 → 垂掛下擺（自然覆蓋上層岩壁）
  const centerY = isSat ? 0.0 : Math.min(1.6, radius * 0.065);
  const innerRing: [number, number, number][] = [];
  const outerRing: [number, number, number][] = [];
  const overhangRing: [number, number, number][] = [];
  const lipBottomRing: [number, number, number][] = [];

  for (let si = 0; si < segs; si++) {
    const a = (si / segs) * Math.PI * 2;
    const rim = sampleRimNoise(a, seed, isSat);
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const rIn = radius * rim * 0.56;
    const rOut = radius * rim * 0.96;
    const rOver = radius * rim * (1.045 + 0.04 * Math.sin(a * 5 + seed));
    const hill = isSat ? 0.0 : Math.sin(a * 3 + seed) * radius * 0.028;
    const lipDrop = -(0.55 + 0.45 * (0.5 + 0.5 * Math.sin(a * 7 + seed * 1.4))) * Math.min(1.5, depth * 0.085);

    innerRing.push([ca * rIn, isSat ? 0.0 : centerY * 0.55 + hill, sa * rIn]);
    outerRing.push([ca * rOut, isSat ? 0.0 : 0.14 + hill * 0.4, sa * rOut]);
    overhangRing.push([ca * rOver, isSat ? -0.14 : -0.12 + hill * 0.2, sa * rOver]);
    lipBottomRing.push([ca * (rOver * 0.94), lipDrop, sa * (rOver * 0.94)]);
  }

  for (let si = 0; si < segs; si++) {
    const nxt = (si + 1) % segs;
    const sunPatch = 0.5 + 0.5 * Math.sin(si * 1.3 + seed);
    tmpCol.copy(COL_GRASS_TOP).lerp(COL_GRASS_SUN, sunPatch * 0.48);
    // 頂面向上法線驗證：(inner[nxt]-center) × (inner[si]-center) 朝 +Y
    mb.addTri(0, centerY, 0, ...innerRing[nxt]!, ...innerRing[si]!, tmpCol, 0, 1.04);
    mb.addQuad(...innerRing[si]!, ...innerRing[nxt]!, ...outerRing[nxt]!, ...outerRing[si]!, tmpCol, 0, 1.0);
    // 外懸草緣柔圓弧垂邊
    tmpCol.copy(COL_GRASS_TOP).lerp(COL_GRASS_RIM, 0.45);
    mb.addQuad(...outerRing[si]!, ...outerRing[nxt]!, ...overhangRing[nxt]!, ...overhangRing[si]!, tmpCol, 0, 0.96);
    mb.addQuad(...overhangRing[si]!, ...overhangRing[nxt]!, ...lipBottomRing[nxt]!, ...lipBottomRing[si]!, COL_GRASS_RIM, 0, 0.84);
  }

  // 2) 底部懸吊岩刺與石筍（於中下層岩階向下突出，強化浮空山岩輪廓）
  const spikeCount = detail === 'high' ? 8 : detail === 'medium' ? 6 : 4;
  for (let i = 0; i < spikeCount; i++) {
    const a = (i / spikeCount) * Math.PI * 2 + rand() * 0.45;
    const r = radius * (0.28 + rand() * 0.44);
    const sx = Math.cos(a) * r;
    const sz = Math.sin(a) * r;
    const startY = -depth * (0.24 + rand() * 0.34);
    const spikeLen = depth * (0.26 + rand() * 0.34);
    const spikeRad = radius * (0.09 + rand() * 0.08);
    const leanX = Math.cos(a) * spikeRad * 0.5;
    const leanZ = Math.sin(a) * spikeRad * 0.5;
    // 倒立棱柱（底尖 rBot = 0，頂粗 rTop = spikeRad），法線朝外向下
    mb.addPrism(sx + leanX, startY - spikeLen, sz + leanZ, 0, spikeRad, spikeLen, 6, rand() * 3, COL_STRATA_COOL, true, false, -leanX, -leanZ);
  }

  // 3) 懸崖外緣與底部垂掛樹根／藤蔓（僅高中細節繪製）
  if (detail !== 'low') {
    const rootCount = detail === 'high' ? 8 : 5;
    const rimRing = rings[1] ?? rings[0]!;
    for (let i = 0; i < rootCount; i++) {
      const idx = Math.floor(rand() * segs);
      const pt = rimRing[idx]!;
      const isVine = rand() > 0.45;
      const len = depth * (0.22 + rand() * 0.32);
      const rad = Math.max(0.18, radius * (0.018 + rand() * 0.016));
      const rootCol = isVine ? COL_VINE : COL_ROOT;
      const midOffX = (rand() - 0.5) * rad * 3.5;
      const midOffZ = (rand() - 0.5) * rad * 3.5;
      // 兩段微彎垂根：上段貼岩壁、下段向尖端收細
      mb.addPrism(pt[0] + midOffX, pt[1] - len * 0.55, pt[2] + midOffZ, rad * 0.55, rad, len * 0.55, 5, i, rootCol, false, false, -midOffX, -midOffZ);
      mb.addPrism(pt[0] + midOffX * 1.4, pt[1] - len, pt[2] + midOffZ * 1.4, 0, rad * 0.55, len * 0.45, 5, i + 1, rootCol, false, false, -midOffX * 0.4, -midOffZ * 0.4);
    }
  }

  // 4) 島底周邊微懸浮碎岩塊（呼應目標圖浮空島下方的飄浮礫岩）
  const shardCount = detail === 'high' ? 4 : detail === 'medium' ? 2 : 0;
  for (let i = 0; i < shardCount; i++) {
    const a = rand() * Math.PI * 2;
    const dist = radius * (0.55 + rand() * 0.52);
    const sy = -depth * (0.52 + rand() * 0.52);
    const sz = radius * (0.07 + rand() * 0.06);
    const sx = Math.cos(a) * dist;
    const szPos = Math.sin(a) * dist;
    mb.addPrism(sx, sy, szPos, sz * 0.85, sz * 0.45, sz * 0.9, 5, rand() * 3, COL_STRATA_MID, true, false);
    mb.addPrism(sx, sy - sz * 1.25, szPos, 0, sz * 0.85, sz * 1.25, 5, rand() * 3, COL_STRATA_DEEP, false, false);
  }
}
