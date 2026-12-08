import type { CastleLayoutKind } from '../DistantCastleGeo';

export interface DistantWaterfallSpec {
  readonly offsetX: number;
  readonly offsetZ: number;
  readonly width: number;
  readonly height: number;
  readonly yaw: number;
}

export interface CompanionIslandSpec {
  /** 相對於主島中心的世界偏移（公尺） */
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
  readonly radius: number;
  readonly depth: number;
  readonly layout: CastleLayoutKind;
  readonly bridgeArches: number;
  readonly bridgeWidth: number;
}

export interface DistantIslandConfig {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly depth: number;
  readonly yaw: number;
  readonly phase: number;
  readonly seed: number;
  readonly detail: 'high' | 'medium' | 'low';
  readonly layout: CastleLayoutKind;
  readonly waterfall?: DistantWaterfallSpec;
  /** 可選副島與跨島石拱橋（與主島合併為單一網格同步起伏，零接縫偏移） */
  readonly companion?: CompanionIslandSpec;
}

/**
 * 3 層遠景浮空古堡島配置（配合近景 3 座衛星島共成 4 層深度透視）：
 * - 左前方方位 ~214° 保留夕陽與雲海主視線走廊，左右與上方以多樣化古堡與跨島拱橋框景。
 */
export const DISTANT_ISLAND_CONFIGS: readonly DistantIslandConfig[] = [
  // ── 第 2 層：中近景主角浮空古堡群（90–160 m，細節最高） ──
  {
    id: 'upper-left-spire', x: -86, y: 25, z: -122, radius: 14.5, depth: 24, yaw: 0.42, phase: 0.2,
    seed: 101, detail: 'high', layout: 'fort-viaduct',
    waterfall: { offsetX: 8.5, offsetZ: 8.0, width: 2.4, height: 42, yaw: 0.62 },
  },
  {
    id: 'left-bridge-fort', x: -116, y: 5, z: -92, radius: 20.5, depth: 29, yaw: 0.52, phase: 1.0,
    seed: 203, detail: 'high', layout: 'twin-spires',
    waterfall: { offsetX: 11.0, offsetZ: 10.5, width: 3.0, height: 40, yaw: 0.72 },
    companion: { dx: 36, dy: 2.2, dz: -18, radius: 11.5, depth: 19, layout: 'bastion', bridgeArches: 3, bridgeWidth: 3.4 },
  },
  {
    id: 'center-high-citadel', x: -14, y: 15, z: -162, radius: 23.0, depth: 31, yaw: 0.14, phase: 1.8,
    seed: 307, detail: 'high', layout: 'citadel',
    waterfall: { offsetX: 6.5, offsetZ: 15.5, width: 3.4, height: 48, yaw: 0.12 },
  },
  {
    id: 'right-bridge-abbey', x: 100, y: 9, z: -102, radius: 21.5, depth: 30, yaw: -0.48, phase: 1.4,
    seed: 409, detail: 'high', layout: 'abbey',
    waterfall: { offsetX: -11.5, offsetZ: 10.5, width: 3.1, height: 44, yaw: -0.62 },
    companion: { dx: 38, dy: 2.8, dz: -24, radius: 13.0, depth: 21, layout: 'fort-viaduct', bridgeArches: 3, bridgeWidth: 3.5 },
  },

  // ── 第 3 層：中遠景雲海古堡群（170–230 m，夢幻紫霧透視） ──
  {
    id: 'midfar-nw-abbey', x: -146, y: 14, z: -178, radius: 25.0, depth: 32, yaw: 0.34, phase: 2.3,
    seed: 503, detail: 'medium', layout: 'abbey',
    waterfall: { offsetX: 12.0, offsetZ: 13.0, width: 3.0, height: 42, yaw: 0.55 },
  },
  {
    id: 'midfar-ne-twin', x: 64, y: 4, z: -176, radius: 23.5, depth: 30, yaw: -0.58, phase: 0.7,
    seed: 601, detail: 'medium', layout: 'twin-spires',
    waterfall: { offsetX: -10.5, offsetZ: 13.5, width: 2.9, height: 40, yaw: -0.42 },
  },
  {
    id: 'midfar-center-bastion', x: -58, y: -1, z: -214, radius: 25.5, depth: 31, yaw: 0.28, phase: 3.1,
    seed: 709, detail: 'medium', layout: 'bastion',
  },
  {
    id: 'flank-west-citadel', x: -146, y: 7, z: 20, radius: 21.0, depth: 27, yaw: 1.38, phase: 2.8,
    seed: 811, detail: 'medium', layout: 'citadel',
    waterfall: { offsetX: 12.5, offsetZ: -4.0, width: 2.8, height: 38, yaw: 1.4 },
  },
  {
    id: 'flank-east-twin', x: 144, y: 10, z: 32, radius: 22.0, depth: 28, yaw: -1.32, phase: 3.5,
    seed: 907, detail: 'medium', layout: 'twin-spires',
    waterfall: { offsetX: -13.0, offsetZ: -5.0, width: 2.9, height: 38, yaw: -1.3 },
  },

  // ── 第 4 層：極遠地平線史詩古堡剪影群（240–320 m，濃郁薰衣草大氣透視） ──
  {
    id: 'horizon-nw-citadel', x: -124, y: 4, z: -264, radius: 32.0, depth: 38, yaw: 0.24, phase: 3.9,
    seed: 1009, detail: 'low', layout: 'citadel',
  },
  {
    id: 'horizon-center-abbey', x: 26, y: 1, z: -268, radius: 34.0, depth: 40, yaw: -0.22, phase: 4.4,
    seed: 1103, detail: 'low', layout: 'abbey',
  },
  {
    id: 'horizon-ne-bastion', x: 142, y: 8, z: -248, radius: 31.0, depth: 36, yaw: -0.34, phase: 4.8,
    seed: 1201, detail: 'low', layout: 'bastion',
  },
  {
    id: 'rear-sw-viaduct', x: -94, y: 14, z: 158, radius: 24.5, depth: 30, yaw: 2.55, phase: 4.2,
    seed: 1301, detail: 'low', layout: 'fort-viaduct',
  },
  {
    id: 'rear-se-citadel', x: 102, y: 11, z: 150, radius: 23.5, depth: 29, yaw: -2.42, phase: 5.0,
    seed: 1409, detail: 'low', layout: 'citadel',
  },
];

/** 主島懸崖邊緣直落雲海的 5 條瀑布（貼合 36 m 主懸崖半徑） */
export const MAIN_EDGE_WATERFALLS = [
  { x: -29, y: -1.5, z: -23, width: 2.6, height: 32, yaw: 0.82 },
  { x: 29, y: -1.5, z: -23, width: 2.8, height: 34, yaw: -0.82 },
  { x: 3, y: -1.8, z: -37.5, width: 3.0, height: 36, yaw: 0.06 },
  { x: -35.5, y: -1.6, z: 4, width: 2.4, height: 30, yaw: 1.45 },
  { x: 35.5, y: -1.6, z: 2, width: 2.4, height: 30, yaw: -1.45 },
] as const;
