import { sampleIslandHeight } from '../islandGeo';
import { generateRoundTower } from './generators';
import { generateClockTower, generateStoneBridge, generateWallWithArch } from './generatorsExtra';
import type { BuildingData } from './types';

/** 建築排除半徑（供草叢與環境道具避讓用） */
export interface BuildingFootprint {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** 透過石拱橋與主浮空島相連的 3 座近景衛星浮空島規格 */
export interface SatelliteIslandSpec {
  readonly id: string;
  readonly x: number;
  readonly topY: number;
  readonly z: number;
  readonly radius: number;
  readonly depth: number;
  readonly waterfall: { readonly offsetX: number; readonly offsetZ: number; readonly width: number; readonly height: number; readonly yaw: number };
}

/** 3 座由石拱橋連通的近景衛星浮空島（含可通行平台與落入雲海的島邊瀑布） */
export const SATELLITE_ISLANDS: readonly SatelliteIslandSpec[] = [
  {
    id: 'nw-sat', x: -36, topY: -1.3, z: -69, radius: 15.5, depth: 22,
    waterfall: { offsetX: 8.5, offsetZ: 10.5, width: 2.6, height: 34, yaw: 0.65 },
  },
  {
    id: 'ne-sat', x: 38, topY: -1.1, z: -67, radius: 16.5, depth: 24,
    waterfall: { offsetX: -9.0, offsetZ: 11.2, width: 2.8, height: 36, yaw: -0.62 },
  },
  {
    id: 'east-sat', x: 75, topY: -1.3, z: -4, radius: 15.0, depth: 21,
    waterfall: { offsetX: -7.5, offsetZ: 10.5, width: 2.4, height: 32, yaw: -0.5 },
  },
];

/** 主島上可破壞古堡建築與橋頭的佔地排除區 */
export const DESTRUCTIBLE_FOOTPRINTS: readonly BuildingFootprint[] = [
  { x: 11, z: -33, radius: 6.0 },
  { x: -11, z: -32, radius: 8.2 },
  { x: 30, z: -6, radius: 8.0 },
  { x: -30, z: -8, radius: 8.0 },
  { x: 25, z: 24, radius: 5.5 },
  { x: -25, z: 24, radius: 5.5 },
  { x: -26, z: -52, radius: 8.0 },
  { x: 28, z: -51, radius: 8.0 },
  { x: 57, z: -3.5, radius: 8.0 },
];

/**
 * 生成全部 11 座近景可破壞古堡廢墟建築（共用同 3 個磚塊 InstancedMesh）：
 * - 主島北面主鐘樓方塔＋帶拱門雉堞城牆走道、東西翼殘破城牆、東南／西南廢墟塔
 * - 3 條跨空石拱橋（西北、東北、正東）連接 3 座衛星浮空島
 * - 衛星島上之紅旗方塔與雉堞城牆，全部可轟塌並與主島同步破壞
 */
export function buildArenaBuildings(): BuildingData[] {
  const ground = (x: number, z: number): number => sampleIslandHeight(x, z) - 0.35;
  return [
    // 主島北面古堡主群（開局正前方視覺焦點）
    generateClockTower(0, 'north-keep', 11, ground(11, -33), -33, -0.18, 5.6, 15.6),
    generateWallWithArch(1, 'north-wall', -11, ground(-11, -32), -32, 0.14, 13.4, 6.2, 2.0),
    // 東西翼城牆走道（包夾對戰廣場）
    generateWallWithArch(2, 'east-wall', 30, ground(30, -6), -6, Math.PI * 0.5 + 0.14, 12.6, 5.8, 2.0),
    generateWallWithArch(3, 'west-wall', -30, ground(-30, -8), -8, Math.PI * 0.5 - 0.14, 12.6, 5.8, 2.0),
    // 南側廢墟雙塔
    generateClockTower(4, 'se-tower', 25, ground(25, 24), 24, 0.42, 4.6, 11.4),
    generateRoundTower(5, 'sw-tower', -25, ground(-25, 24), 24, -0.38, 2.75, 11.8, true),
    // 3 條主島邊緣跨空石拱橋（連接 3 座衛星浮空島，全部可轟斷）
    generateStoneBridge(6, 'nw-bridge', -26.5, -5.2, -52.5, Math.atan2(15, -9), 17.5, 4.0, 3.6),
    generateStoneBridge(7, 'ne-bridge', 28.0, -5.0, -51.0, Math.atan2(14, 10), 17.5, 4.0, 3.6),
    generateStoneBridge(8, 'east-bridge', 57.5, -5.2, -3.5, Math.atan2(1, 15), 16.5, 4.0, 3.6),
    // 3 座衛星浮空島上的可破壞古堡方塔與城牆（附紅旗與塔側瀑布）
    generateClockTower(9, 'nw-sat-tower', -37, -1.6, -71, 0.35, 5.4, 14.5),
    generateClockTower(10, 'ne-sat-tower', 41, -1.4, -70, -0.35, 5.0, 13.6),
    generateWallWithArch(11, 'ne-sat-wall', 32, -1.4, -65, 0.52, 10.6, 5.4, 1.9),
    generateClockTower(12, 'east-sat-tower', 77, -1.6, -5, -1.35, 4.8, 12.6),
  ];
}
