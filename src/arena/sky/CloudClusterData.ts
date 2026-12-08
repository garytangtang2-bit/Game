import type { QualityLevel } from '../../render/Quality';

/** 單顆 3D 實體雲球實例參數（全數為開局靜態種子，絕不隨移動位置重算） */
export interface CloudLobeSpec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  /** 夕陽暖度（0 = 冷薰衣草側、1 = 朝陽杏金側） */
  readonly warmth: number;
  /** 邊緣雜訊侵蝕門檻（僅用於高空薄雲或避島，積雲主體保持扎實不破洞） */
  readonly erosion: number;
  /** 靜態雜訊種子 */
  readonly seed: number;
  /** 連續微風飄移振幅（公尺） */
  readonly driftAmp: number;
  /** 飄移初始相位 */
  readonly phase: number;
  /** 頂點法向脊狀位移振幅 */
  readonly dispAmp: number;
  /** 雲層高度階層（0 = 雲海、0.5 = 中景積雲、1 = 高空霞雲） */
  readonly tier: number;
  /** 遠距抖色淡出極限距離（公尺） */
  readonly maxFadeDist: number;
  /** 叢集中心／底層假閉塞露出度（0 = 深處強陰影、1 = 外露亮瓣） */
  readonly clusterOcc: number;
  /** 瓣體於所屬叢集內之相對高度（0 = 寬大平底基座、1 = 小巧高聳頂冠） */
  readonly heightNorm: number;
  /** 底部壓平權重（0 = 圓球頂瓣、1 = 平底積雲基座） */
  readonly flatBottom: number;
  /** 距叢集中心歸一化半徑（0 = 核心、1 = 外翼） */
  readonly radialPos: number;
  readonly minQuality: QualityLevel;
}

export interface TieredLobeSet {
  /** 已依 low → medium → high 排序之全部實例，切換畫質只需調整 InstancedMesh.count */
  readonly lobes: readonly CloudLobeSpec[];
  readonly counts: Readonly<Record<QualityLevel, number>>;
}

/** 瀑布（±12°）與石拱橋（±15°）方位避讓扇區（與 WaterfallData / BridgeConfig 對齊） */
const SETPIECE_CLEAR_SECTORS: readonly { readonly angle: number; readonly halfSpan: number }[] = [
  // 主島 5 條瀑布（每條 ±12° ≈ 0.210 rad）
  { angle: -2.35, halfSpan: 0.210 }, // wf-main-nw
  { angle: -0.78, halfSpan: 0.210 }, // wf-main-ne
  { angle: -1.58, halfSpan: 0.210 }, // wf-main-n
  { angle: 2.68, halfSpan: 0.210 },  // wf-main-sw
  { angle: 0.40, halfSpan: 0.210 },  // wf-main-se
  // 兩座多拱石橋／水道（每座 ±15° ≈ 0.262 rad，取橋軸中線角度）
  { angle: -2.49, halfSpan: 0.262 }, // bridge-west-aqueduct
  { angle: -0.63, halfSpan: 0.262 }, // bridge-east-viaduct
];
const CLEAR_FEATHER_RAD = 0.08;

/** 計算指定方位角是否位於瀑布或石橋避讓扇區內（回傳 0..1，1 表示完全在扇區內） */
export function computeSetpieceSectorClearance(angleRad: number): number {
  let maxClear = 0;
  for (const s of SETPIECE_CLEAR_SECTORS) {
    let diff = Math.abs(angleRad - s.angle);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    if (diff <= s.halfSpan) return 1;
    if (diff < s.halfSpan + CLEAR_FEATHER_RAD) {
      const t = 1 - (diff - s.halfSpan) / CLEAR_FEATHER_RAD;
      const smooth = t * t * (3 - 2 * t);
      if (smooth > maxClear) maxClear = smooth;
    }
  }
  return maxClear;
}

/** 參考 meteor-strike.js 的 createMulberry32 確定性隨機種子產生器 */
function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 將實例依低／中／高畫質階層排列，方便零重建調整 instanceCount */
function sortByQualityTier(raw: readonly CloudLobeSpec[]): TieredLobeSet {
  const low: CloudLobeSpec[] = [];
  const med: CloudLobeSpec[] = [];
  const high: CloudLobeSpec[] = [];
  for (const item of raw) {
    if (item.minQuality === 'low') low.push(item);
    else if (item.minQuality === 'medium') med.push(item);
    else high.push(item);
  }
  const lobes = [...low, ...med, ...high];
  return {
    lobes,
    counts: {
      low: low.length,
      medium: low.length + med.length,
      high: lobes.length,
    },
  };
}

/**
 * 生成一朵多瓣 3D 實心夕陽積雲（參考 meteor-strike.js mushroomSeeds 的底座＋層疊冠瓣種子設計）：
 * - isTower = true：高聳花椰菜積雲塔（2 顆大平底基座瓣 → 2 顆錯落中肩瓣 → 1~2 顆小巧圓頂冠瓣）
 * - isTower = false：平底寬展積雲堤（2~3 顆寬大平底基座瓣橫向排布 → 2~3 顆飽滿上瓣疊脊）
 */
function pushCumulusCluster(
  out: CloudLobeSpec[],
  rand: () => number,
  cx: number,
  cy: number,
  cz: number,
  baseScale: number,
  lobeCount: number,
  isTower: boolean,
  warmth: number,
  erosion: number,
  driftAmp: number,
  tier: number,
  maxFadeDist: number,
  minQuality: QualityLevel,
): void {
  const clusterPhase = rand() * Math.PI * 2;
  const clusterYaw = rand() * Math.PI * 2;
  const cosY = Math.cos(clusterYaw);
  const sinY = Math.sin(clusterYaw);
  const baseCount = Math.max(2, Math.floor(lobeCount * 0.42));
  const midCount = Math.max(1, Math.floor(lobeCount * 0.36));

  for (let i = 0; i < lobeCount; i++) {
    const isBase = i < baseCount;
    const isMid = !isBase && i < baseCount + midCount;
    const isCrown = !isBase && !isMid;

    let lx = 0;
    let ly = 0;
    let lz = 0;
    let sizeK = 1;
    let aspectY = 0.72;
    let heightNorm = 0.1;
    let flatBottom = 0.75;
    let radialPos = 0.25;

    if (isBase) {
      // 寬大平底基座瓣：橫向拉開並略前後錯開，形成穩重平底雲座
      const u = baseCount > 1 ? i / (baseCount - 1) - 0.5 : 0;
      const spreadX = isTower ? 1.15 : 1.95;
      lx = u * spreadX + (rand() - 0.5) * 0.28;
      lz = (rand() - 0.5) * (isTower ? 0.65 : 0.80);
      ly = (rand() - 0.5) * 0.08;
      sizeK = (i === 0 ? 1.14 : 0.96) + rand() * 0.18;
      aspectY = isTower ? 0.62 + rand() * 0.10 : 0.56 + rand() * 0.10;
      heightNorm = 0.05 + rand() * 0.12;
      flatBottom = 0.78 + rand() * 0.16;
      radialPos = Math.min(1, Math.hypot(lx, lz) * 0.72);
    } else if (isMid) {
      // 中段肩瓣：明顯抬升並偏向兩側／前緣，令每顆圓瓣彼此分離而非單一大球
      const mIdx = i - baseCount;
      const side = mIdx % 2 === 0 ? -1 : 1;
      lx = side * (0.34 + rand() * 0.44) + (isTower ? 0 : (rand() - 0.5) * 0.55);
      lz = (rand() - 0.5) * 0.78;
      ly = (isTower ? 0.46 : 0.34) + rand() * 0.22;
      sizeK = 0.72 + rand() * 0.20;
      aspectY = isTower ? 0.84 + rand() * 0.14 : 0.76 + rand() * 0.14;
      heightNorm = 0.48 + rand() * 0.20;
      flatBottom = 0.24 + rand() * 0.16;
      radialPos = Math.min(1, 0.35 + Math.hypot(lx, lz) * 0.55);
    } else {
      // 頂冠小瓣：較小近球形、高聳突出於主核之上，承接最強夕陽暖桃金頂光
      const cIdx = i - baseCount - midCount;
      lx = (cIdx === 0 ? (rand() - 0.5) * 0.36 : (rand() - 0.5) * 0.85);
      lz = (rand() - 0.5) * 0.52;
      ly = (isTower ? 0.96 : 0.66) + cIdx * 0.22 + rand() * 0.20;
      sizeK = (cIdx === 0 ? 0.58 : 0.46) + rand() * 0.14;
      aspectY = 0.92 + rand() * 0.16;
      heightNorm = Math.min(1, 0.82 + cIdx * 0.10 + rand() * 0.12);
      flatBottom = 0.08 + rand() * 0.10;
      radialPos = Math.min(1, 0.22 + Math.hypot(lx, lz) * 0.65);
    }

    const wx = cx + (lx * cosY - lz * sinY) * baseScale * 0.86;
    const wz = cz + (lx * sinY + lz * cosY) * baseScale * 0.86;
    let wy = cy + ly * baseScale * (isTower ? 0.74 : 0.58);
    const rH = baseScale * sizeK * (0.90 + rand() * 0.18);
    let rV = baseScale * sizeK * aspectY;
    const dispAmpVal = (isBase ? 0.42 : 0.48) + rand() * 0.14;

    // 瀑布與石橋方位扇區內：將近島雲團頂部壓低至主島崖唇以下至少 6 m（頂 ≤ -7.2 m），
    // 保留島底雲海包圍感但完全露出橋拱與瀑布水簾
    const radialDist = Math.hypot(wx, wz);
    if (radialDist < 130) {
      const clear = computeSetpieceSectorClearance(Math.atan2(wz, wx));
      if (clear > 0.001) {
        rV *= 1 - 0.24 * clear * (radialDist < 95 ? 1 : 0.5);
        const maxTopY = radialDist < 95 ? -7.2 : -7.2 + ((radialDist - 95) / 35) * 5.2;
        const estTop = wy + rV * (1 + dispAmpVal * 0.55);
        if (estTop > maxTopY) {
          wy -= (estTop - maxTopY) * clear;
        }
      }
    }

    // 假閉塞露出度：核心底部壓暗（0.28..0.48），外肩中度（0.62..0.80），頂冠最敞亮（0.86..1.0）
    const clusterOcc = isCrown
      ? 0.86 + rand() * 0.14
      : isMid
        ? 0.60 + radialPos * 0.22 + rand() * 0.08
        : 0.28 + radialPos * 0.28 + rand() * 0.08;

    // 品質分級：核心基座＋主頂冠進 low/minQuality，次肩瓣進 medium，裝飾小瓣進 high
    let lobeQuality: QualityLevel;
    if (i === 0 || (isCrown && i === baseCount + midCount)) {
      lobeQuality = minQuality;
    } else if (i < lobeCount - 1) {
      lobeQuality = minQuality === 'low' ? 'medium' : 'medium';
    } else {
      lobeQuality = 'high';
    }

    out.push({
      x: wx,
      y: wy,
      z: wz,
      rx: (rand() - 0.5) * 0.22,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.22,
      sx: rH * (1.02 + rand() * 0.16),
      sy: rV,
      sz: rH * (0.88 + rand() * 0.18),
      warmth: Math.max(0, Math.min(1, warmth + (isCrown ? 0.14 : isBase ? -0.10 : 0.02) + (rand() - 0.5) * 0.12)),
      erosion: Math.max(0.0, Math.min(0.42, erosion + (isCrown ? 0.03 : -0.02))),
      seed: rand() * 96 + 1.5,
      driftAmp,
      phase: clusterPhase + (rand() - 0.5) * 0.18,
      dispAmp: dispAmpVal,
      tier,
      maxFadeDist,
      clusterOcc: Math.max(0.15, Math.min(1, clusterOcc)),
      heightNorm,
      flatBottom,
      radialPos,
      minQuality: lobeQuality,
    });
  }
}

/** 取得太陽水平方向單位分量（與 SunsetSky.ts 的 sunDiscDirection 對齊） */
function resolveSunXZ(sunDir?: { readonly x: number; readonly z: number }): readonly [number, number] {
  if (!sunDir) return [-0.559, -0.829];
  const len = Math.hypot(sunDir.x, sunDir.z);
  if (len < 1e-4) return [-0.559, -0.829];
  return [sunDir.x / len, sunDir.z / len];
}

/**
 * 生成 4 層 3D 實心夕陽積雲叢集（塔狀高積雲＋平底積雲堤，共 234 顆瓣體；
 * 低畫質 ~48 顆、中畫質 ~191 顆、高畫質 234 顆）：
 * 1) 懸崖與拱橋外圍平底積雲堤（飽滿分瓣，緊抱主島與衛星島）
 * 2) 中景浮空古堡島間雕塑積雲塔（大基座＋多段肩瓣＋受光小頂冠）
 * 3) 地平線夕陽雄偉高積雲塔壁（保留太陽圓盤走廊，兩側堆疊高聳雲塔）
 * 4) 高空晚霞孤峰薄雲（輕微侵蝕，呼應天空卷雲）
 */
export function buildCumulusLobes(sunDir?: { readonly x: number; readonly z: number }): TieredLobeSet {
  const rand = createMulberry32(7720261);
  const out: CloudLobeSpec[] = [];
  const [sunX, sunZ] = resolveSunXZ(sunDir);

  const rings: readonly {
    count: number;
    rMin: number;
    rMax: number;
    yMin: number;
    yMax: number;
    scaleMin: number;
    scaleMax: number;
    lobesPer: number;
    towerRatio: number;
    warmth: number;
    erosion: number;
    driftAmp: number;
    tier: number;
    maxFadeDist: number;
  }[] = [
    {
      count: 12, rMin: 46, rMax: 78, yMin: -11.8, yMax: -4.2,
      scaleMin: 7.4, scaleMax: 11.8, lobesPer: 5, towerRatio: 0.35, warmth: 0.50, erosion: 0.03,
      driftAmp: 1.5, tier: 0.25, maxFadeDist: 320,
    },
    {
      count: 13, rMin: 94, rMax: 168, yMin: -8.5, yMax: 10.5,
      scaleMin: 12.2, scaleMax: 19.2, lobesPer: 6, towerRatio: 0.70, warmth: 0.64, erosion: 0.04,
      driftAmp: 2.3, tier: 0.55, maxFadeDist: 420,
    },
    {
      count: 12, rMin: 192, rMax: 312, yMin: 6.5, yMax: 32.0,
      scaleMin: 18.5, scaleMax: 29.0, lobesPer: 6, towerRatio: 0.85, warmth: 0.84, erosion: 0.05,
      driftAmp: 3.0, tier: 0.80, maxFadeDist: 520,
    },
    {
      count: 6, rMin: 190, rMax: 305, yMin: 44.0, yMax: 70.0,
      scaleMin: 17.5, scaleMax: 25.0, lobesPer: 4, towerRatio: 0.40, warmth: 0.80, erosion: 0.22,
      driftAmp: 3.0, tier: 1.0, maxFadeDist: 510,
    },
  ];

  for (const ring of rings) {
    for (let i = 0; i < ring.count; i++) {
      const angle = (i / ring.count) * Math.PI * 2 + (rand() - 0.5) * 0.22;
      const r = ring.rMin + rand() * (ring.rMax - ring.rMin);
      const cx = Math.cos(angle) * r;
      const cz = Math.sin(angle) * r;
      const sunAlign = Math.max(0, (cx / r) * sunX + (cz / r) * sunZ);
      // 太陽正前方保留日盤通道，兩翼積雲塔略抬升形成經典夕陽構圖
      let cy = ring.yMin + rand() * (ring.yMax - ring.yMin);
      if (ring.tier >= 0.75 && sunAlign > 0.91) {
        cy -= 15.0;
      } else if (ring.tier >= 0.75 && sunAlign > 0.55 && sunAlign <= 0.91) {
        cy += 6.0;
      }
      const scale = ring.scaleMin + rand() * (ring.scaleMax - ring.scaleMin);
      const localWarmth = Math.min(1, ring.warmth + sunAlign * 0.30);
      const isTower = rand() < ring.towerRatio;
      const minQuality: QualityLevel = i % 2 === 0 ? 'low' : 'medium';

      pushCumulusCluster(
        out, rand, cx, cy, cz, scale, ring.lobesPer, isTower, localWarmth,
        ring.erosion, ring.driftAmp, ring.tier, ring.maxFadeDist, minQuality,
      );
    }
  }
  return sortByQualityTier(out);
}

/**
 * 生成 3D 實心翻湧雲海波枕叢集（滾滾積雲浪群，杜絕白片感）：
 * - 每組由 1 顆圓厚大基座波枕＋1~2 顆錯落疊升的圓潤雲冠瓣組成，呈現明確的波峰受光與深紫波谷陰影。
 * - 高畫質 288 顆、中畫質 ~222 顆（detail 2 = 92 頂點）、低畫質 ~108 顆（detail 1 = 42 頂點）。
 */
export function buildCloudSeaBillows(sunDir?: { readonly x: number; readonly z: number }): TieredLobeSet {
  const rand = createMulberry32(9910421);
  const out: CloudLobeSpec[] = [];
  const [sunX, sunZ] = resolveSunXZ(sunDir);

  const belts: readonly {
    clusters: number;
    lobesPer: number;
    rMin: number;
    rMax: number;
    yBase: number;
    yJitter: number;
    sxMin: number;
    sxMax: number;
    syRatioMin: number;
    syRatioMax: number;
    driftAmp: number;
  }[] = [
    // 主島正下方深層翻湧雲墊（避開可踏區，墊在 -18..-22 m）
    { clusters: 10, lobesPer: 2, rMin: 14, rMax: 42, yBase: -19.2, yJitter: 3.4, sxMin: 13, sxMax: 19, syRatioMin: 0.48, syRatioMax: 0.64, driftAmp: 1.3 },
    // 內圈緊環主島懸崖與拱橋下方的飽滿立體雲浪群（開局畫面下方最顯眼）
    { clusters: 24, lobesPer: 3, rMin: 44, rMax: 98, yBase: -13.6, yJitter: 4.8, sxMin: 14, sxMax: 23, syRatioMin: 0.52, syRatioMax: 0.72, driftAmp: 1.8 },
    // 中圈包夾浮空城堡島群的滾湧積雲海（102..196 m）
    { clusters: 34, lobesPer: 3, rMin: 102, rMax: 196, yBase: -14.2, yJitter: 6.4, sxMin: 20, sxMax: 33, syRatioMin: 0.48, syRatioMax: 0.68, driftAmp: 2.4 },
    // 外圈遠景地平線巨型雲浪群（200..368 m）
    { clusters: 47, lobesPer: 2, rMin: 200, rMax: 368, yBase: -15.6, yJitter: 7.8, sxMin: 30, sxMax: 50, syRatioMin: 0.44, syRatioMax: 0.62, driftAmp: 3.2 },
  ];

  for (const belt of belts) {
    for (let i = 0; i < belt.clusters; i++) {
      const a = (i / belt.clusters) * Math.PI * 2 + (rand() - 0.5) * (Math.PI / belt.clusters) * 1.35;
      const r = belt.rMin + rand() * (belt.rMax - belt.rMin);
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      const cy = belt.yBase + (rand() - 0.5) * belt.yJitter;
      const sunAlign = Math.max(0, (cx / Math.max(1, r)) * sunX + (cz / Math.max(1, r)) * sunZ);
      const baseSx = belt.sxMin + rand() * (belt.sxMax - belt.sxMin);
      const baseSy = baseSx * (belt.syRatioMin + rand() * (belt.syRatioMax - belt.syRatioMin));
      const cPhase = rand() * Math.PI * 2;
      const cYaw = rand() * Math.PI * 2;

      for (let k = 0; k < belt.lobesPer; k++) {
        const isBase = k === 0;
        const subAng = cYaw + k * 2.35 + (rand() - 0.5) * 0.6;
        const offR = isBase ? 0 : baseSx * (0.42 + rand() * 0.34);
        const sx = isBase ? baseSx : baseSx * (0.52 + rand() * 0.22);
        const sz = sx * (0.82 + rand() * 0.28);
        // 上層副波瓣更圓潤（近球形），突出於基底波枕上方造成清晰起伏與瓣間縫隙
        const sy = isBase ? baseSy : sx * (0.64 + rand() * 0.24);
        const yOff = isBase ? 0 : baseSy * (0.42 + (k - 1) * 0.22 + rand() * 0.25);

        // 品質分級：主波枕進 low（每隔一組進 medium），第一副瓣進 medium，第二副瓣進 high
        let minQuality: QualityLevel;
        if (isBase) {
          minQuality = i % 10 < 7 ? 'low' : 'medium';
        } else if (k === 1) {
          minQuality = i % 4 === 0 ? 'low' : 'medium';
        } else {
          minQuality = 'high';
        }

        const lx = cx + Math.cos(subAng) * offR;
        const lz = cz + Math.sin(subAng) * offR;
        let ly = cy + yOff;
        let finalSy = sy;
        const billowDisp = (isBase ? 0.40 : 0.48) + rand() * 0.14;
        // 瀑布與石橋扇區內：壓低近島翻湧波枕頂部至主島崖唇以下 ≥ 6 m（頂 ≤ -7.4 m）
        const billowR = Math.hypot(lx, lz);
        if (billowR < 115) {
          const clear = computeSetpieceSectorClearance(Math.atan2(lz, lx));
          if (clear > 0.001) {
            finalSy *= 1 - 0.18 * clear * (billowR < 90 ? 1 : 0.5);
            const maxTopY = billowR < 90 ? -7.4 : -7.4 + ((billowR - 90) / 25) * 3.4;
            const estTop = ly + finalSy * (1 + billowDisp * 0.55);
            if (estTop > maxTopY) {
              ly -= (estTop - maxTopY) * clear;
            }
          }
        }

        out.push({
          x: lx,
          y: ly,
          z: lz,
          rx: (rand() - 0.5) * 0.20,
          ry: rand() * Math.PI * 2,
          rz: (rand() - 0.5) * 0.20,
          sx,
          sy: finalSy,
          sz,
          warmth: Math.min(1, (isBase ? 0.32 : 0.48) + sunAlign * 0.48 + (rand() - 0.5) * 0.12),
          erosion: 0.0,
          seed: rand() * 140 + 2.0,
          driftAmp: belt.driftAmp,
          phase: cPhase + (rand() - 0.5) * 0.20,
          dispAmp: billowDisp,
          tier: 0.0,
          maxFadeDist: 530,
          clusterOcc: isBase ? 0.38 + rand() * 0.16 : 0.78 + rand() * 0.20,
          heightNorm: isBase ? 0.15 + rand() * 0.15 : 0.72 + rand() * 0.25,
          flatBottom: isBase ? 0.46 : 0.18,
          radialPos: isBase ? 0.2 : 0.75,
          minQuality,
        });
      }
    }
  }
  return sortByQualityTier(out);
}
