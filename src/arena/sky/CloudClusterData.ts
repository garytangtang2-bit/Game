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
  /** 邊緣雜訊侵蝕門檻（越高越蓬鬆縷空） */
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
  readonly minQuality: QualityLevel;
}

export interface TieredLobeSet {
  /** 已依 low → medium → high 排序之全部實例，切換畫質只需調整 InstancedMesh.count */
  readonly lobes: readonly CloudLobeSpec[];
  readonly counts: Readonly<Record<QualityLevel, number>>;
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

/** 生成一朵多瓣 3D 實心積雲（厚重平底主核＋兩翼雲肩＋拱起受光雲冠） */
function pushCumulusCluster(
  out: CloudLobeSpec[],
  rand: () => number,
  cx: number,
  cy: number,
  cz: number,
  baseScale: number,
  lobeCount: number,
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

  for (let i = 0; i < lobeCount; i++) {
    const isCore = i === 0;
    const frac = lobeCount > 1 ? (i - 1) / Math.max(1, lobeCount - 2) : 0.5;
    const localX = isCore ? 0 : (frac - 0.5) * 1.65 + (rand() - 0.5) * 0.34;
    const localZ = isCore ? 0 : (rand() - 0.5) * 0.88;
    // 中心雲冠高聳、兩翼漸低，還原動畫風雕塑積雲輪廓
    const archY = isCore
      ? 0.24 + rand() * 0.14
      : (1 - Math.min(1, Math.abs(localX) * 0.78)) * 0.30 + (rand() - 0.38) * 0.18;
    const sizeK = isCore
      ? 0.92 + rand() * 0.22
      : (0.56 + (1 - Math.min(1, Math.abs(localX) * 0.65)) * 0.44) * (0.84 + rand() * 0.28);

    const wx = cx + (localX * cosY - localZ * sinY) * baseScale * 0.88;
    const wz = cz + (localX * sinY + localZ * cosY) * baseScale * 0.88;
    const wy = cy + archY * baseScale * 0.52;
    const rH = baseScale * sizeK * (0.86 + rand() * 0.28);
    const rV = baseScale * sizeK * (0.54 + rand() * 0.20);

    // 同一叢集核心瓣保留於目前品質、外圍裝飾小瓣僅於更高品質顯示
    const lobeQuality: QualityLevel =
      isCore || i <= 2 ? minQuality : minQuality === 'low' ? 'medium' : 'high';

    out.push({
      x: wx,
      y: wy,
      z: wz,
      rx: (rand() - 0.5) * 0.35,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.35,
      sx: rH * (1.05 + rand() * 0.22),
      sy: rV,
      sz: rH * (0.88 + rand() * 0.22),
      warmth: Math.max(0, Math.min(1, warmth + (isCore ? 0.08 : (rand() - 0.5) * 0.18))),
      erosion: Math.max(0.04, Math.min(0.55, erosion + (isCore ? -0.05 : rand() * 0.10))),
      seed: rand() * 80 + 1.5,
      driftAmp,
      phase: clusterPhase + (rand() - 0.5) * 0.22,
      dispAmp: 0.36 + rand() * 0.16,
      tier,
      maxFadeDist,
      minQuality: lobeQuality,
    });
  }
}

/**
 * 生成 4 層 3D 實心積雲叢集（共約 210 顆 3D 球瓣；低畫質 ~76 顆、中畫質 ~146 顆、高畫質全部）：
 * 1) 懸崖與拱橋底近景翻湧積雲帶（緊抱主島與 3 座衛星島基座）
 * 2) 中景浮空古堡島間厚實雕塑積雲群
 * 3) 地平線夕陽雄偉高積雲壁（襯托遠景古堡與落日走廊）
 * 4) 高空暖桃薄雲團（輕度雜訊侵蝕，銜接天空高層卷雲）
 */
export function buildCumulusLobes(): TieredLobeSet {
  const rand = createMulberry32(7720261);
  const out: CloudLobeSpec[] = [];

  const rings: readonly {
    count: number;
    rMin: number;
    rMax: number;
    yMin: number;
    yMax: number;
    scaleMin: number;
    scaleMax: number;
    lobesPer: number;
    warmth: number;
    erosion: number;
    driftAmp: number;
    tier: number;
    maxFadeDist: number;
  }[] = [
    {
      count: 14, rMin: 44, rMax: 74, yMin: -11.5, yMax: -4.8,
      scaleMin: 7.5, scaleMax: 12.2, lobesPer: 5, warmth: 0.48, erosion: 0.16,
      driftAmp: 1.8, tier: 0.25, maxFadeDist: 280,
    },
    {
      count: 14, rMin: 92, rMax: 168, yMin: -8.5, yMax: 9.0,
      scaleMin: 12.5, scaleMax: 19.5, lobesPer: 5, warmth: 0.62, erosion: 0.18,
      driftAmp: 2.8, tier: 0.55, maxFadeDist: 380,
    },
    {
      count: 11, rMin: 195, rMax: 315, yMin: 8.0, yMax: 34.0,
      scaleMin: 19.5, scaleMax: 30.0, lobesPer: 5, warmth: 0.82, erosion: 0.20,
      driftAmp: 3.6, tier: 0.80, maxFadeDist: 490,
    },
    {
      count: 7, rMin: 185, rMax: 300, yMin: 44.0, yMax: 72.0,
      scaleMin: 18.0, scaleMax: 26.0, lobesPer: 4, warmth: 0.78, erosion: 0.34,
      driftAmp: 3.4, tier: 1.0, maxFadeDist: 480,
    },
  ];

  // 太陽方向單位 XZ（azimuth 214° → 負 X、負 Z 象限）
  const sunX = -0.559;
  const sunZ = -0.829;

  for (const ring of rings) {
    for (let i = 0; i < ring.count; i++) {
      const angle = (i / ring.count) * Math.PI * 2 + (rand() - 0.5) * 0.24;
      const r = ring.rMin + rand() * (ring.rMax - ring.rMin);
      const cx = Math.cos(angle) * r;
      const cz = Math.sin(angle) * r;
      const sunAlign = Math.max(0, (cx / r) * sunX + (cz / r) * sunZ);
      // 太陽正前方保留清晰日盤視線走廊（略壓低正中雲高，兩側雲冠更高）
      let cy = ring.yMin + rand() * (ring.yMax - ring.yMin);
      if (ring.tier >= 0.75 && sunAlign > 0.92) {
        cy -= 14.0;
      }
      const scale = ring.scaleMin + rand() * (ring.scaleMax - ring.scaleMin);
      const localWarmth = Math.min(1, ring.warmth + sunAlign * 0.28);
      const minQuality: QualityLevel = i % 2 === 0 ? 'low' : 'medium';

      pushCumulusCluster(
        out, rand, cx, cy, cz, scale, ring.lobesPer, localWarmth,
        ring.erosion, ring.driftAmp, ring.tier, ring.maxFadeDist, minQuality,
      );
    }
  }
  return sortByQualityTier(out);
}

/**
 * 生成 3D 實心翻湧雲海波枕群（平展寬厚重疊雲丘，取代舊版透明貼圖卡片雲海）：
 * - 低畫質 ~96 顆、中畫質 ~178 顆、高畫質 ~240 顆（detail = 2，單顆 320 三角形）
 * - 完全不透明寫深度，在主島、拱橋與衛星島腳下滾滾翻湧至遠方地平線。
 */
export function buildCloudSeaBillows(): TieredLobeSet {
  const rand = createMulberry32(9910421);
  const out: CloudLobeSpec[] = [];
  const sunX = -0.559;
  const sunZ = -0.829;

  const belts: readonly {
    count: number;
    rMin: number;
    rMax: number;
    yBase: number;
    yJitter: number;
    sxMin: number;
    sxMax: number;
    syMin: number;
    syMax: number;
    driftAmp: number;
  }[] = [
    // 主島正下方深層厚雲墊（避開可踏區，墊在 -18..-22 m）
    { count: 16, rMin: 12, rMax: 44, yBase: -19.5, yJitter: 3.5, sxMin: 16, sxMax: 24, syMin: 5.5, syMax: 8.5, driftAmp: 1.5 },
    // 內圈緊環主島與拱橋下方的飽滿立體雲枕（46..98 m）
    { count: 44, rMin: 46, rMax: 98, yBase: -13.5, yJitter: 4.5, sxMin: 18, sxMax: 29, syMin: 6.5, syMax: 11.0, driftAmp: 2.0 },
    // 中圈包夾浮空城堡島群的綿延雲浪（102..195 m）
    { count: 72, rMin: 102, rMax: 195, yBase: -14.0, yJitter: 6.0, sxMin: 26, sxMax: 42, syMin: 9.0, syMax: 15.0, driftAmp: 2.8 },
    // 外圈遠景地平線巨型雲海波丘（200..365 m）
    { count: 108, rMin: 200, rMax: 365, yBase: -15.5, yJitter: 8.0, sxMin: 38, sxMax: 64, syMin: 12.0, syMax: 21.0, driftAmp: 3.6 },
  ];

  for (const belt of belts) {
    for (let i = 0; i < belt.count; i++) {
      const a = (i / belt.count) * Math.PI * 2 + (rand() - 0.5) * (Math.PI / belt.count) * 1.4;
      const r = belt.rMin + rand() * (belt.rMax - belt.rMin);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const sunAlign = Math.max(0, (x / Math.max(1, r)) * sunX + (z / Math.max(1, r)) * sunZ);
      const sx = belt.sxMin + rand() * (belt.sxMax - belt.sxMin);
      const sz = sx * (0.78 + rand() * 0.36);
      const sy = belt.syMin + rand() * (belt.syMax - belt.syMin);

      // 約 40% 低畫質、74% 中畫質、100% 高畫質
      const mod = i % 10;
      const minQuality: QualityLevel = mod < 4 ? 'low' : mod < 7 || mod === 8 ? 'medium' : 'high';

      out.push({
        x,
        y: belt.yBase + (rand() - 0.5) * belt.yJitter,
        z,
        rx: (rand() - 0.5) * 0.22,
        ry: rand() * Math.PI * 2,
        rz: (rand() - 0.5) * 0.22,
        sx,
        sy,
        sz,
        warmth: Math.min(1, 0.38 + sunAlign * 0.52 + (rand() - 0.5) * 0.14),
        erosion: 0.08 + rand() * 0.08,
        seed: rand() * 120 + 2.0,
        driftAmp: belt.driftAmp,
        phase: rand() * Math.PI * 2,
        dispAmp: 0.32 + rand() * 0.14,
        tier: 0.0,
        maxFadeDist: 520,
        minQuality,
      });
    }
  }
  return sortByQualityTier(out);
}
