import type { QualityLevel } from '../../render/Quality';
import { CLOUD_ATLAS_COLS, CLOUD_ATLAS_ROWS } from './CloudTextureAtlas';

export interface CloudPuffSpec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly sx: number;
  readonly sy: number;
  readonly uOff: number;
  readonly vOff: number;
  readonly flipX: number;
  readonly rotRad: number;
  readonly warmth: number;
  readonly opacity: number;
  readonly phase: number;
  readonly driftAmp: number;
}

export interface CloudClusterSpec {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  /** 最低畫質是否保留（用於低畫質平滑降級） */
  readonly minQuality: QualityLevel;
  readonly puffs: readonly CloudPuffSpec[];
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 依畫質篩選啟用的雲團叢集 */
export function filterClustersForQuality(
  clusters: readonly CloudClusterSpec[],
  level: QualityLevel,
): CloudClusterSpec[] {
  if (level === 'high') return [...clusters];
  if (level === 'medium') return clusters.filter((c) => c.minQuality !== 'high');
  return clusters.filter((c) => c.minQuality === 'low');
}

/** 建立單組多瓣體積積雲叢集（底部厚重陰影瓣 → 上層蓬鬆受光冠，預排序防內部閃爍） */
function makeCluster(
  rand: () => number,
  cx: number,
  cy: number,
  cz: number,
  baseScale: number,
  puffCount: number,
  warmth: number,
  opacity: number,
  driftAmp: number,
  minQuality: QualityLevel,
): CloudClusterSpec {
  const puffs: CloudPuffSpec[] = [];
  const uStep = 1 / CLOUD_ATLAS_COLS;
  const vStep = 1 / CLOUD_ATLAS_ROWS;

  for (let i = 0; i < puffCount; i++) {
    const frac = puffCount > 1 ? i / (puffCount - 1) : 0.5;
    const isCore = i === Math.floor(puffCount * 0.5);
    const spreadX = isCore ? (rand() - 0.5) * 0.18 : (frac - 0.5) * 1.45 + (rand() - 0.5) * 0.25;
    const spreadZ = (rand() - 0.5) * 0.72;
    // 中央略拱、兩翼略伏，呈現自然積雲山丘輪廓
    const archY = (1 - Math.abs(spreadX) * 0.72) * 0.34 + (rand() - 0.35) * 0.16;
    const scaleMul = (0.72 + (1 - Math.abs(spreadX) * 0.55) * 0.48) * (0.88 + rand() * 0.24);

    const tile = Math.floor(rand() * (CLOUD_ATLAS_COLS * CLOUD_ATLAS_ROWS));
    const col = tile % CLOUD_ATLAS_COLS;
    const row = Math.floor(tile / CLOUD_ATLAS_COLS);

    puffs.push({
      x: cx + spreadX * baseScale * 1.05,
      y: cy + archY * baseScale * 0.55,
      z: cz + spreadZ * baseScale * 0.85,
      sx: baseScale * scaleMul * (1.28 + rand() * 0.24),
      sy: baseScale * scaleMul * (0.72 + rand() * 0.18),
      uOff: col * uStep,
      vOff: row * vStep,
      flipX: rand() > 0.5 ? 1 : -1,
      rotRad: (rand() - 0.5) * 0.24,
      warmth: Math.max(0, Math.min(1, warmth + (rand() - 0.5) * 0.16)),
      opacity: opacity * (0.86 + rand() * 0.20),
      phase: rand() * Math.PI * 2,
      driftAmp,
    });
  }

  // 叢集內部預先由低到高排列，讓明亮雲冠自然蓋在陰影雲腹之前
  puffs.sort((a, b) => a.y - b.y);
  return { cx, cy, cz, minQuality, puffs };
}

/**
 * 生成 4 層立體夕陽積雲叢集：
 * 1) 主島懸崖與拱橋底雲帶（緊裹主島基座，呼應目標圖右下與左側湧動雲海）
 * 2) 中景浮空島間翻湧積雲帶
 * 3) 地平線夕陽霞雲厚層（襯托遠景城堡與太陽走廊）
 * 4) 高空柔和薄積雲（暖桃／薰衣草層次，不遮擋主視線）
 */
export function buildCloudClusters(): readonly CloudClusterSpec[] {
  const rand = createRng(20261209);
  const clusters: CloudClusterSpec[] = [];

  const rings: readonly {
    count: number;
    rMin: number;
    rMax: number;
    yMin: number;
    yMax: number;
    scaleMin: number;
    scaleMax: number;
    puffsPer: number;
    warmth: number;
    opacity: number;
    driftAmp: number;
  }[] = [
    // 1) 包圍主島底部與石拱橋下方的蓬鬆雲帶（半徑 42..72 m，高度 -13.5..-6.2 m）
    { count: 18, rMin: 42, rMax: 72, yMin: -13.5, yMax: -6.2, scaleMin: 13, scaleMax: 20, puffsPer: 6, warmth: 0.46, opacity: 0.86, driftAmp: 2.2 },
    // 2) 中景浮空島群之間的厚實雲海積雲（半徑 86..162 m，高度 -12..+4 m）
    { count: 20, rMin: 86, rMax: 162, yMin: -12.0, yMax: 4.0, scaleMin: 21, scaleMax: 33, puffsPer: 7, warmth: 0.58, opacity: 0.84, driftAmp: 3.4 },
    // 3) 地平線暖金夕陽雲壁（半徑 185..310 m，高度 4..34 m，豐富背景雲層深度）
    { count: 16, rMin: 185, rMax: 310, yMin: 4.0, yMax: 34.0, scaleMin: 34, scaleMax: 52, puffsPer: 7, warmth: 0.78, opacity: 0.80, driftAmp: 4.5 },
    // 4) 高空散落柔和霞雲（半徑 175..295 m，高度 42..74 m）
    { count: 10, rMin: 175, rMax: 295, yMin: 42.0, yMax: 74.0, scaleMin: 32, scaleMax: 46, puffsPer: 5, warmth: 0.72, opacity: 0.56, driftAmp: 4.0 },
  ];

  for (const ring of rings) {
    for (let i = 0; i < ring.count; i++) {
      const angle = (i / ring.count) * Math.PI * 2 + (rand() - 0.5) * 0.24;
      const r = ring.rMin + rand() * (ring.rMax - ring.rMin);
      const cx = Math.cos(angle) * r;
      const cz = Math.sin(angle) * r;
      const cy = ring.yMin + rand() * (ring.yMax - ring.yMin);
      const scale = ring.scaleMin + rand() * (ring.scaleMax - ring.scaleMin);
      // 決定畫質階層：約 32% 為 low，72% 為 medium，100% 為 high
      const minQuality: QualityLevel = i % 3 === 0 ? 'low' : i % 4 === 3 ? 'high' : 'medium';
      clusters.push(
        makeCluster(rand, cx, cy, cz, scale, ring.puffsPer, ring.warmth, ring.opacity, ring.driftAmp, minQuality),
      );
    }
  }
  return clusters;
}
