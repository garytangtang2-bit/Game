import { DESTRUCTIBLE_FOOTPRINTS } from '../destruction/arenaBuildings';
import { islandEdgeRadius } from '../islandGeo';
import type { TerrainDeformEvent } from '../terrain/types';

/** 單條彎曲石路控制點（x, z, 半寬） */
interface PathNode {
  readonly x: number;
  readonly z: number;
  readonly halfWidth: number;
}

/** 幾條自然彎曲、寬窄不一的石路，連接中心廣場與各古堡建築／橋頭（取代人工星形放射路） */
const CURVED_PATHS: readonly (readonly PathNode[])[] = [
  // 1) 主對戰古道：南側入口 → 玩家開局位 → 中心廣場 → 緩彎向北鐘樓與北拱門之間
  [
    { x: -2.4, z: 26.5, halfWidth: 1.75 },
    { x: -1.1, z: 18.0, halfWidth: 2.10 },
    { x: -0.5, z: 9.5, halfWidth: 2.35 },
    { x: 0.4, z: 1.0, halfWidth: 2.45 },
    { x: -0.8, z: -8.5, halfWidth: 2.20 },
    { x: 0.8, z: -17.5, halfWidth: 1.95 },
    { x: 4.5, z: -23.5, halfWidth: 1.65 },
  ],
  // 2) 北城牆分支：由主道中北段緩彎連往北拱門
  [
    { x: -0.8, z: -12.0, halfWidth: 1.70 },
    { x: -5.8, z: -17.2, halfWidth: 1.55 },
    { x: -10.5, z: -22.0, halfWidth: 1.45 },
  ],
  // 3) 東曲徑：中心廣場以 S 形彎曲連向東翼城牆與東橋頭
  [
    { x: 3.4, z: -0.6, halfWidth: 1.65 },
    { x: 10.5, z: -4.8, halfWidth: 1.55 },
    { x: 17.8, z: -5.6, halfWidth: 1.40 },
    { x: 25.0, z: -3.6, halfWidth: 1.50 },
    { x: 32.0, z: -3.2, halfWidth: 1.45 },
  ],
  // 4) 西曲徑：中心廣場柔和弧線連往西翼城牆
  [
    { x: -3.5, z: 0.8, halfWidth: 1.55 },
    { x: -10.8, z: 2.4, halfWidth: 1.45 },
    { x: -17.5, z: -0.8, halfWidth: 1.35 },
    { x: -23.0, z: -4.2, halfWidth: 1.30 },
  ],
  // 5) 西南殘道：由主道南段彎往西南圓塔（寬度漸窄、邊緣殘破）
  [
    { x: -1.2, z: 11.5, halfWidth: 1.35 },
    { x: -7.5, z: 13.8, halfWidth: 1.20 },
    { x: -13.8, z: 16.5, halfWidth: 1.05 },
    { x: -17.2, z: 18.6, halfWidth: 0.95 },
  ],
  // 6) 東北古橋小徑：由主道北段斜彎連往東北拱橋頭
  [
    { x: 2.2, z: -14.5, halfWidth: 1.35 },
    { x: 9.8, z: -19.2, halfWidth: 1.30 },
    { x: 16.2, z: -24.5, halfWidth: 1.25 },
    { x: 20.5, z: -29.8, halfWidth: 1.20 },
  ],
];

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** 計算點 (x, z) 到單條折線石路的最小「正規化距離」（dist / halfWidth） */
function polylineNormDist(x: number, z: number, nodes: readonly PathNode[]): number {
  let best = 99;
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i]!;
    const b = nodes[i + 1]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    const t = lenSq > 1e-4 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lenSq)) : 0;
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const hw = a.halfWidth + (b.halfWidth - a.halfWidth) * t;
    // 沿路徑加入柔和寬窄起伏與不規則邊緣噪聲，消除人工筆直感
    const wobble = Math.sin(x * 0.42 + z * 0.37) * 0.28 + Math.cos(x * 0.85 - z * 0.68) * 0.16;
    const norm = Math.hypot(x - px, z - pz) / Math.max(0.65, hw + wobble);
    if (norm < best) best = norm;
  }
  return best;
}

/**
 * 計算 (x, z) 落在自然彎曲石路與中心古堡廣場上的權重（0..1）：
 * - > 0.44：石板主體區；0.18..0.44：殘缺石板與路緣石過渡帶；0.04..0.18：路旁泥土與高草交界帶。
 */
export function curvedStonePathFactor(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const edge = islandEdgeRadius(angle);
  if (r > edge - 1.4) return 0;

  // 不規則有機中心廣場（半徑 4.0–5.3 m 隨方位起伏）
  const hubRadius = 4.45 + Math.sin(angle * 3 + 0.6) * 0.55 + Math.cos(angle * 5 - 0.9) * 0.32;
  const hub = 1 - smoothstep(hubRadius * 0.72, hubRadius * 1.18, r);

  let bestNorm = 99;
  for (let i = 0; i < CURVED_PATHS.length; i++) {
    const n = polylineNormDist(x, z, CURVED_PATHS[i]!);
    if (n < bestNorm) bestNorm = n;
  }
  const pathVal = (1 - smoothstep(0.76, 1.24, bestNorm)) * (1 - smoothstep(edge - 3.6, edge - 1.2, r));
  return Math.max(hub, pathVal);
}

/** 長條城牆嘅實際佔地（中心、yaw、牆長、牆厚；同 arenaBuildings.buildArenaBuildings 一致） */
interface WallFootprint {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly length: number;
  readonly thickness: number;
}

/**
 * GR1（Gary 12-10 截圖：城牆前面大片地「冇草」）：三道城牆原本用半徑 6–6.2 m 圓形佔地，
 * 但道牆只係 11–12 m 長、2 m 厚嘅長條 → 牆前後幾米空地被當成建築內，石板同草都唔擺，露出光地。
 * 改用旋轉長方形（牆長 + 1.2 m、牆厚 + 1.8 m 頹垣碎石位）判斷；塔樓等其他建築維持圓形。
 */
const WALL_FOOTPRINTS: readonly WallFootprint[] = [
  { x: -12, z: -26, yaw: 0.20, length: 12.2, thickness: 2.0 },
  { x: 25, z: -4, yaw: Math.PI * 0.5 + 0.16, length: 11.4, thickness: 2.0 },
  { x: -25, z: -5, yaw: Math.PI * 0.5 - 0.16, length: 11.4, thickness: 2.0 },
];

function isWallCenter(x: number, z: number): boolean {
  for (const w of WALL_FOOTPRINTS) {
    if (Math.abs(w.x - x) < 0.01 && Math.abs(w.z - z) < 0.01) return true;
  }
  return false;
}

/** 檢查 (x, z) 是否落在任何可破壞建築底座內（pad 可加額外安全距離） */
export function isInsideBuildingFootprint(x: number, z: number, pad = 0): boolean {
  for (const w of WALL_FOOTPRINTS) {
    // 世界座標轉牆局部座標（toWorld 嘅反運算：局部 x 沿牆長、局部 z 沿牆厚）
    const dx = x - w.x;
    const dz = z - w.z;
    const c = Math.cos(w.yaw);
    const s = Math.sin(w.yaw);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    if (Math.abs(lx) < w.length * 0.5 + 0.6 + pad && Math.abs(lz) < w.thickness * 0.5 + 0.9 + pad) return true;
  }
  for (const fp of DESTRUCTIBLE_FOOTPRINTS) {
    if (isWallCenter(fp.x, fp.z)) continue;
    if (Math.hypot(x - fp.x, z - fp.z) < fp.radius * 0.86 + pad) return true;
  }
  return false;
}

/** 計算 (x, z) 到地形變形印記中心（或溝槽／地裂線段）的水平距離 */
export function distToDeformStamp(x: number, z: number, ev: TerrainDeformEvent): number {
  const dx = x - ev.center.x;
  const dz = z - ev.center.z;
  if (ev.length <= 0.01) return Math.hypot(dx, dz);
  const halfLen = ev.length * 0.5;
  const along = Math.max(-halfLen, Math.min(halfLen, dx * ev.dirX + dz * ev.dirZ));
  return Math.hypot(dx - ev.dirX * along, dz - ev.dirZ * along);
}
