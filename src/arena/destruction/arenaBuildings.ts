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

/** T15a 建築石面近距截圖驗收機位（距離牆面 2–6 m，涵蓋內側大牆、牆腳接觸 AO、拱門與圓塔） */
export interface BuildingCloseupSpot {
  readonly id: string;
  readonly label: string;
  readonly buildingName: string;
  readonly distanceM: number;
  readonly cameraPos: { readonly x: number; readonly y: number; readonly z: number };
  readonly lookAt: { readonly x: number; readonly y: number; readonly z: number };
  readonly inspectFocus: string;
}

/** 產出 5 組針對主島城牆、主鐘樓牆腳、拱門與圓塔的 2–6 m 近距截圖建議點位 */
export function getBuildingCloseupSpots(): readonly BuildingCloseupSpot[] {
  const gy = (x: number, z: number): number => sampleIslandHeight(x, z);
  const nwG = gy(-12, -26);
  const nkG = gy(10, -26);
  const wwG = gy(-25, -5);
  const ewG = gy(25, -4);
  const swG = gy(-20, 20);
  const r2 = (n: number): number => Number(n.toFixed(2));
  return [
    {
      id: 'north-wall-inner',
      label: '北城牆內側近距（石紋、灰縫與三向投影）',
      buildingName: 'north-wall',
      distanceM: 3.6,
      cameraPos: { x: -13.6, y: r2(nwG + 1.8), z: -21.6 },
      lookAt: { x: -14.4, y: r2(nwG + 1.7), z: -25.1 },
      inspectFocus: '逐磚色差、灰縫凹線、三向投影細石紋、隨機裂紋與崩角高光',
    },
    {
      id: 'north-keep-foot',
      label: '北主鐘樓牆腳（接觸 AO、0–1.2 m 濕色與苔蘚）',
      buildingName: 'north-keep',
      distanceM: 3.8,
      cameraPos: { x: 7.4, y: r2(nkG + 1.15), z: -20.8 },
      lookAt: { x: 9.2, y: r2(nkG + 0.75), z: -23.9 },
      inspectFocus: '底部 0.6 m 接地接觸 AO、0–1.2 m 濕石漸變、泥漬與朝上面青苔',
    },
    {
      id: 'west-wall-sunlit',
      label: '西城牆受光面（崩角高光、雨水漬與城垛）',
      buildingName: 'west-wall',
      distanceM: 4.1,
      cameraPos: { x: -20.1, y: r2(wwG + 2.1), z: -5.4 },
      lookAt: { x: -24.1, y: r2(wwG + 2.2), z: -5.0 },
      inspectFocus: '夕陽斜光微凹凸受光、垂直雨水漬、轉角石與城垛壓頂',
    },
    {
      id: 'east-wall-arch',
      label: '東城牆拱門與扶壁（拱券石＋碎片對照測試點）',
      buildingName: 'east-wall',
      distanceM: 4.3,
      cameraPos: { x: 19.9, y: r2(ewG + 1.9), z: -4.6 },
      lookAt: { x: 24.1, y: r2(ewG + 1.8), z: -4.0 },
      inspectFocus: '拱門楔石、斜坡扶壁、牆腳苔蘚；可用技能轟擊此處檢視碎片淺色粗糙斷面',
    },
    {
      id: 'sw-tower-masonry',
      label: '西南圓塔曲面砌石（圓弧錯縫與牆腳基石）',
      buildingName: 'sw-tower',
      distanceM: 4.6,
      cameraPos: { x: -14.8, y: r2(swG + 2.0), z: 16.4 },
      lookAt: { x: -18.5, y: r2(swG + 1.8), z: 19.0 },
      inspectFocus: '圓塔石層錯縫、扶壁朝上面青苔與遠近細節過渡無閃爍',
    },
  ];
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

/** 3 座由石拱橋連通的近景衛星浮空島（貼合 36 m 主島，讓開局即可見拱橋跨雲海連向古堡） */
export const SATELLITE_ISLANDS: readonly SatelliteIslandSpec[] = [
  {
    id: 'nw-sat', x: -34, topY: -0.6, z: -47, radius: 13.5, depth: 22,
    waterfall: { offsetX: 7.5, offsetZ: 8.8, width: 2.5, height: 34, yaw: 0.68 },
  },
  {
    id: 'ne-sat', x: 33, topY: -0.5, z: -47, radius: 14.5, depth: 23,
    waterfall: { offsetX: -7.8, offsetZ: 9.2, width: 2.8, height: 36, yaw: -0.65 },
  },
  {
    id: 'east-sat', x: 57, topY: -0.8, z: -3, radius: 13.0, depth: 21,
    waterfall: { offsetX: -6.5, offsetZ: 8.5, width: 2.4, height: 32, yaw: -0.5 },
  },
];

/** 主島上可破壞古堡建築與橋頭的佔地排除區 */
export const DESTRUCTIBLE_FOOTPRINTS: readonly BuildingFootprint[] = [
  { x: 10, z: -26, radius: 5.5 },
  { x: -12, z: -26, radius: 7.2 },
  { x: 25, z: -4, radius: 7.0 },
  { x: -25, z: -5, radius: 7.0 },
  { x: 20, z: 20, radius: 5.2 },
  { x: -20, z: 20, radius: 5.2 },
  { x: -25, z: -35, radius: 7.5 },
  { x: 24, z: -35, radius: 7.5 },
  { x: 43, z: -3, radius: 7.0 },
];

/**
 * 生成全部 13 座近景可破壞古堡廢墟建築（共用同 3 個磚塊 InstancedMesh）：
 * - 主島北面主鐘樓＋帶拱門雉堞城牆（中線留缺口望向夕陽雲海）、東西翼城牆、南側雙塔
 * - 3 條高拱石橋跨越懸崖雲海連通 3 座衛星浮空島，拱橋側面輪廓清晰可見
 * - 衛星島上紅旗方塔與雉堞城牆，全部可轟塌並與主島同步破壞
 */
export function buildArenaBuildings(): BuildingData[] {
  const ground = (x: number, z: number): number => sampleIslandHeight(x, z) - 0.35;
  return [
    // 主島北面古堡主群（鐘樓偏右、城牆偏左，中間留出觀夕陽與遠景雲海之豁口）
    generateClockTower(0, 'north-keep', 10, ground(10, -26), -26, -0.22, 5.4, 16.0),
    generateWallWithArch(1, 'north-wall', -12, ground(-12, -26), -26, 0.20, 12.2, 6.0, 2.0),
    // 東西翼城牆走道（與北牆間保留懸崖觀雲海缺口）
    generateWallWithArch(2, 'east-wall', 25, ground(25, -4), -4, Math.PI * 0.5 + 0.16, 11.4, 5.8, 2.0),
    generateWallWithArch(3, 'west-wall', -25, ground(-25, -5), -5, Math.PI * 0.5 - 0.16, 11.4, 5.8, 2.0),
    // 南側廢墟雙塔
    generateClockTower(4, 'se-tower', 20, ground(20, 20), 20, 0.42, 4.4, 11.2),
    generateRoundTower(5, 'sw-tower', -20, ground(-20, 20), 20, -0.38, 2.65, 11.4, true),
    // 3 條主島邊緣跨空石拱橋（高圓拱 deckY = 4.5 m，橋面緊貼主島與衛星島頂）
    generateStoneBridge(6, 'nw-bridge', -25.0, -5.4, -35.0, Math.atan2(13, -11), 18.0, 3.8, 4.5),
    generateStoneBridge(7, 'ne-bridge', 24.5, -5.3, -35.0, Math.atan2(13, 11), 18.0, 3.8, 4.5),
    generateStoneBridge(8, 'east-bridge', 43.0, -5.4, -3.0, 0.04, 17.5, 3.8, 4.5),
    // 3 座衛星浮空島上的可破壞古堡方塔與城牆（附紅旗與塔側瀑布）
    generateClockTower(9, 'nw-sat-tower', -35, -0.9, -49, 0.40, 5.2, 14.5),
    generateClockTower(10, 'ne-sat-tower', 36, -0.8, -50, -0.38, 5.0, 14.0),
    generateWallWithArch(11, 'ne-sat-wall', 27, -0.8, -46, 0.55, 10.2, 5.4, 1.9),
    generateClockTower(12, 'east-sat-tower', 59, -1.0, -4, -1.35, 4.6, 12.6),
  ];
}
