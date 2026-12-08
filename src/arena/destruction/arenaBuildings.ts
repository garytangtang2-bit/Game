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

/** 島上 6 座可破壞古堡建築的佔地半徑 */
export const DESTRUCTIBLE_FOOTPRINTS: readonly BuildingFootprint[] = [
  { x: 0, z: -32, radius: 5.8 },
  { x: 31, z: -4, radius: 8.2 },
  { x: -31, z: -4, radius: 8.2 },
  { x: 24, z: 25, radius: 5.2 },
  { x: -24, z: 25, radius: 5.2 },
  { x: 0, z: 24, radius: 6.5 },
];

/**
 * 生成浮空島上全部 6 座可破壞古堡廢墟建築：
 * - 北面方形鐘樓（15.2 m）
 * - 東／西帶拱門城牆與走道（13.5 m）
 * - 東南／西南圓塔（13.5 m / 12.6 m）
 * - 南側石拱橋（11.2 m）
 */
export function buildArenaBuildings(): BuildingData[] {
  const ground = (x: number, z: number): number => sampleIslandHeight(x, z) - 0.35;
  return [
    generateClockTower(0, 'north-clocktower', 0, ground(0, -32), -32, 0, 5.6, 15.2),
    generateWallWithArch(1, 'east-wall', 31, ground(31, -4), -4, Math.PI * 0.5 + 0.12, 13.5, 6.2, 2.0),
    generateWallWithArch(2, 'west-wall', -31, ground(-31, -4), -4, Math.PI * 0.5 - 0.12, 13.5, 6.2, 2.0),
    generateRoundTower(3, 'se-tower', 24, ground(24, 25), 25, 0.4, 3.0, 13.5, true),
    generateRoundTower(4, 'sw-tower', -24, ground(-24, 25), 25, -0.4, 2.85, 12.6, true),
    generateStoneBridge(5, 'south-bridge', 0, ground(0, 24), 24, 0, 11.2, 3.8, 3.1),
  ];
}
