import { Color } from 'three';
import type { ObjectAssembler } from './ObjectAssembler';

export interface IslandGeoParams {
  /** 島頂水平半徑（公尺） */
  readonly radius: number;
  /** 懸崖至底部尖錐總深度（公尺） */
  readonly depth: number;
  /** 確定性隨機種子（確保每座島形狀獨一無二） */
  readonly seed: number;
  /** 細節階數（遠景層使用較精簡分段控制三角形預算） */
  readonly detail: 'high' | 'medium' | 'low';
  /** 是否為近景可踏衛星島（維持 y = 0 頂面平整密合可破壞建築與 Rapier 碰撞圓柱） */
  readonly isSatellite?: boolean;
}

const COL_GRASS_TOP = new Color('#62a838');
const COL_GRASS_SUN = new Color('#8ec242');
const COL_GRASS_RIM = new Color('#3f7228');
const COL_STRATA_WARM = new Color('#968276');
const COL_STRATA_MID = new Color('#776c7a');
const COL_STRATA_COOL = new Color('#5c546c');
const COL_STRATA_DEEP = new Color('#423c58');
const COL_ROCK_OUTCROP = new Color('#847472');
const COL_ROOT = new Color('#5e453b');
const COL_VINE = new Color('#3c6830');

function makeRng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 計算角度處不規則自然岩緣半徑倍率（避免圓盤與單調正多邊形） */
function sampleRimNoise(angle: number, seed: number, isSatellite: boolean): number {
  const amp = isSatellite ? 0.08 : 0.21;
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
 * 承襲 angular-rock.js 與 assembleObject 的多零件浮空岩島建構器：
 * 合併水平階梯岩層、外突稜角岩架（rock()）、外懸草帽、懸吊岩刺、曲線垂根（curve()）與飄浮碎岩，
 * 依材質角色（rock / grass / accent）各自輸出，每零件皆具獨立頂點明暗 tone。
 */
export function appendFloatingIsland(asm: ObjectAssembler, params: IslandGeoParams): void {
  const { radius, depth, seed, detail } = params;
  const isSat = Boolean(params.isSatellite);
  const rand = makeRng(seed);
  const segs = detail === 'high' ? 22 : detail === 'medium' ? 16 : 12;
  const tmpCol = new Color();

  const strata: readonly {
    tDepth: number;
    rScale: number;
    ledgeBoost: number;
    color: Color;
  }[] = [
    { tDepth: 0.00, rScale: 0.96, ledgeBoost: 0.00, color: COL_STRATA_WARM },
    { tDepth: 0.09, rScale: 0.91, ledgeBoost: -0.05, color: COL_STRATA_MID },
    { tDepth: 0.18, rScale: 0.98, ledgeBoost: 0.08, color: COL_STRATA_WARM },
    { tDepth: 0.30, rScale: 0.83, ledgeBoost: -0.07, color: COL_STRATA_MID },
    { tDepth: 0.43, rScale: 0.86, ledgeBoost: 0.06, color: COL_STRATA_COOL },
    { tDepth: 0.57, rScale: 0.67, ledgeBoost: -0.06, color: COL_STRATA_COOL },
    { tDepth: 0.73, rScale: 0.50, ledgeBoost: 0.05, color: COL_STRATA_DEEP },
    { tDepth: 0.88, rScale: 0.26, ledgeBoost: -0.04, color: COL_STRATA_DEEP },
  ];

  // 底部岩尖刻意偏心，打破對稱倒圓錐感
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

  // 1) 多層階梯懸崖岩壁與偏心底部岩尖（rock 角色）
  for (let li = 0; li < rings.length - 1; li++) {
    const r0 = rings[li]!;
    const r1 = rings[li + 1]!;
    const st = strata[li]!;
    const nextSt = strata[li + 1]!;
    const isUnderLedge = nextSt.rScale < st.rScale * 0.94;
    for (let si = 0; si < segs; si++) {
      const nxt = (si + 1) % segs;
      const shade = (isUnderLedge ? 0.85 : 1.03) + 0.08 * Math.sin(si * 1.7 + li);
      tmpCol.copy(st.color).lerp(nextSt.color, 0.35);
      asm.addQuad(...r0[si]!, ...r0[nxt]!, ...r1[nxt]!, ...r1[si]!, 'rock', tmpCol, shade);
    }
  }
  const lastRing = rings[rings.length - 1]!;
  const tip: [number, number, number] = [tipOffX, -depth * (1.04 + rand() * 0.12), tipOffZ];
  for (let si = 0; si < segs; si++) {
    const nxt = (si + 1) % segs;
    asm.addTri(...lastRing[si]!, ...lastRing[nxt]!, ...tip, 'rock', COL_STRATA_DEEP, 0.82);
  }

  // 2) 懸崖外突稜角岩塊與岩棚（承襲 angular-rock.js rock() 拼砌立體山岩節理）
  const shelfCount = detail === 'high' ? 12 : detail === 'medium' ? 8 : 5;
  const rockDetail = detail === 'high' ? 1 : 0;
  for (let i = 0; i < shelfCount; i++) {
    const a = (i / shelfCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const rim = sampleRimNoise(a, seed, isSat);
    const tierFrac = 0.12 + rand() * 0.42;
    const rOut = radius * rim * (0.96 - tierFrac * 0.45);
    const sx = radius * (0.14 + rand() * 0.14);
    const sy = depth * (0.08 + rand() * 0.11);
    const sz = radius * (0.13 + rand() * 0.12);
    asm.rock(
      [sx, sy, sz],
      [Math.cos(a) * rOut, -tierFrac * depth, Math.sin(a) * rOut],
      'rock',
      i % 2 === 0 ? COL_ROCK_OUTCROP : COL_STRATA_MID,
      seed + i * 17,
      rockDetail,
      [(rand() - 0.5) * 0.3, a, (rand() - 0.5) * 0.35],
    );
  }

  appendGrassCapAndUnderDetails(asm, params, segs, rings, rand);
}

/** 建立外懸草帽、苔緣草墊、懸吊岩刺、Catmull-Rom 曲線垂根／藤蔓與飄浮稜角碎岩 */
function appendGrassCapAndUnderDetails(
  asm: ObjectAssembler,
  params: IslandGeoParams,
  segs: number,
  rings: readonly [number, number, number][][],
  rand: () => number,
): void {
  const { radius, depth, seed, detail } = params;
  const isSat = Boolean(params.isSatellite);
  const tmpCol = new Color();

  // 1) 外懸草帽：中心高台 → 內坡 → 外懸唇緣 → 垂掛苔唇（grass 角色）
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
    const rOver = radius * rim * (1.05 + 0.045 * Math.sin(a * 5 + seed));
    const hill = isSat ? 0.0 : Math.sin(a * 3 + seed) * radius * 0.028;
    const lipDrop = -(0.6 + 0.48 * (0.5 + 0.5 * Math.sin(a * 7 + seed * 1.4))) * Math.min(1.6, depth * 0.09);

    innerRing.push([ca * rIn, isSat ? 0.0 : centerY * 0.55 + hill, sa * rIn]);
    outerRing.push([ca * rOut, isSat ? 0.0 : 0.14 + hill * 0.4, sa * rOut]);
    overhangRing.push([ca * rOver, isSat ? -0.14 : -0.12 + hill * 0.2, sa * rOver]);
    lipBottomRing.push([ca * (rOver * 0.94), lipDrop, sa * (rOver * 0.94)]);
  }

  for (let si = 0; si < segs; si++) {
    const nxt = (si + 1) % segs;
    const sunPatch = 0.5 + 0.5 * Math.sin(si * 1.3 + seed);
    tmpCol.copy(COL_GRASS_TOP).lerp(COL_GRASS_SUN, sunPatch * 0.48);
    asm.addTri(0, centerY, 0, ...innerRing[nxt]!, ...innerRing[si]!, 'grass', tmpCol, 1.04);
    asm.addQuad(...innerRing[si]!, ...innerRing[nxt]!, ...outerRing[nxt]!, ...outerRing[si]!, 'grass', tmpCol, 1.0);
    tmpCol.copy(COL_GRASS_TOP).lerp(COL_GRASS_RIM, 0.45);
    asm.addQuad(...outerRing[si]!, ...outerRing[nxt]!, ...overhangRing[nxt]!, ...overhangRing[si]!, 'grass', tmpCol, 0.96);
    asm.addQuad(...overhangRing[si]!, ...overhangRing[nxt]!, ...lipBottomRing[nxt]!, ...lipBottomRing[si]!, 'grass', COL_GRASS_RIM, 0.84);
  }

  // 2) 底部懸吊岩刺與石筍（rock 角色）
  const spikeCount = detail === 'high' ? 8 : detail === 'medium' ? 6 : 4;
  for (let i = 0; i < spikeCount; i++) {
    const a = (i / spikeCount) * Math.PI * 2 + rand() * 0.45;
    const r = radius * (0.26 + rand() * 0.45);
    const sx = Math.cos(a) * r;
    const sz = Math.sin(a) * r;
    const startY = -depth * (0.24 + rand() * 0.34);
    const spikeLen = depth * (0.26 + rand() * 0.34);
    const spikeRad = radius * (0.09 + rand() * 0.08);
    asm.cylinder(
      sx, startY - spikeLen, sz,
      0.04, spikeRad, spikeLen, 6, rand() * 3,
      'rock', COL_STRATA_COOL,
      (rand() - 0.5) * 0.16, (rand() - 0.5) * 0.16,
    );
  }

  // 3) 懸崖外緣 Catmull-Rom 曲線垂掛老根與隨風輕晃藤蔓（承襲 angular-rock.js curve()）
  if (detail !== 'low') {
    const rootCount = detail === 'high' ? 9 : 5;
    const rimRing = rings[1] ?? rings[0]!;
    for (let i = 0; i < rootCount; i++) {
      const idx = Math.floor(rand() * segs);
      const pt = rimRing[idx]!;
      const isVine = rand() > 0.45;
      const len = depth * (0.24 + rand() * 0.36);
      const rad = Math.max(0.16, radius * (0.015 + rand() * 0.014));
      const swayX = (rand() - 0.5) * radius * 0.14;
      const swayZ = (rand() - 0.5) * radius * 0.14;
      asm.curve(
        [
          [pt[0], pt[1] + 0.3, pt[2]],
          [pt[0] + swayX * 0.55, pt[1] - len * 0.34, pt[2] + swayZ * 0.55],
          [pt[0] - swayX * 0.35, pt[1] - len * 0.68, pt[2] + swayZ * 0.85],
          [pt[0] + swayX * 0.45, pt[1] - len, pt[2] - swayZ * 0.25],
        ],
        rad,
        isVine ? 'grass' : 'accent',
        isVine ? COL_VINE : COL_ROOT,
        detail === 'high' ? 8 : 5,
        4,
        isVine ? 0.55 : 0.18,
      );
    }
  }

  // 4) 島底周邊飄浮稜角碎岩塊（承襲 angular-rock.js rock()，呼應概念圖浮空碎礫）
  const shardCount = detail === 'high' ? 6 : detail === 'medium' ? 3 : 1;
  for (let i = 0; i < shardCount; i++) {
    const a = (i / Math.max(1, shardCount)) * Math.PI * 2 + rand() * 0.8;
    const dist = radius * (0.58 + rand() * 0.55);
    const sy = -depth * (0.48 + rand() * 0.56);
    const sz = radius * (0.075 + rand() * 0.07);
    asm.rock(
      [sz * 0.95, sz * 1.35, sz * 0.88],
      [Math.cos(a) * dist, sy, Math.sin(a) * dist],
      'rock',
      i % 2 === 0 ? COL_STRATA_MID : COL_STRATA_DEEP,
      seed + 300 + i * 29,
      detail === 'high' ? 1 : 0,
      [rand() * 1.4, rand() * 3.1, rand() * 1.4],
    );
  }
}
