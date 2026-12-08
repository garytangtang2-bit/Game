import { BufferAttribute, BufferGeometry, Color } from 'three';

/** 主浮空島基準半徑（直徑約 120 m） */
export const ISLAND_RADIUS = 60;

/** 計算指定角度處的懸崖不規則半徑（54–65 m） */
export function islandEdgeRadius(angle: number): number {
  return (
    ISLAND_RADIUS +
    Math.sin(angle * 3 + 0.4) * 3.0 +
    Math.cos(angle * 5 - 0.9) * 2.1 +
    Math.sin(angle * 8 + 1.7) * 1.1 +
    Math.cos(angle * 13 - 0.5) * 0.55
  );
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** 計算 (x, z) 落在 4 條石板小路上的權重（0..1），供地形著色、石板與草叢避讓共用 */
export function stonePathFactor(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r < 12.5 || r > 46) return 0;
  // 4 條微彎石板路：北（往北塔）、東（往東牆）、西（往西牆）、南（往觀景崖）
  const northDist = z < 0 ? Math.abs(x - Math.sin(z * 0.11) * 1.8) : 99;
  const southDist = z > 0 ? Math.abs(x - Math.sin(z * 0.1) * 2.1) : 99;
  const eastDist = x > 0 ? Math.abs(z + 2 - Math.sin(x * 0.1) * 1.6) : 99;
  const westDist = x < 0 ? Math.abs(z + 2 - Math.sin(x * 0.1) * 1.6) : 99;
  const d = Math.min(northDist, southDist, eastDist, westDist);
  const fadeEnd = 1 - smoothstep(38, 46, r);
  return (1 - smoothstep(1.8, 3.3, d)) * fadeEnd;
}

/**
 * 主浮空島頂面高度函數（供高模渲染、低模碰撞、道具與出生點共用）。
 */
export function sampleIslandHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const edge = islandEdgeRadius(angle);
  const t = Math.min(1, r / Math.max(1, edge));

  // 中央競技石台微拱
  const centerDome = Math.max(0, 1 - (r / 17) * (r / 17)) * 0.48;
  // 中外環自然草坡起伏（石板路處稍微壓平）
  const pathFlat = 1 - stonePathFactor(x, z) * 0.55;
  const blend = smoothstep(12, 23, r) * (1 - smoothstep(edge - 8, edge, r));
  const hills =
    (Math.sin(x * 0.08 + 0.4) * Math.cos(z * 0.07 - 0.3) * 1.9 +
      Math.sin((x + z) * 0.055) * 1.15 +
      Math.cos((x - z) * 0.12 + 1.1) * 0.65 +
      Math.sin(x * 0.21 - z * 0.17) * 0.28) *
    blend *
    pathFlat;
  // 懸崖邊緣階梯微落
  const cliffDrop = smoothstep(0.84, 0.93, t) * -0.85 + smoothstep(0.93, 1.0, t) * -1.45;
  return centerDome + hills + cliffDrop;
}

const COL_STONE_CENTER = new Color('#776d82');
const COL_STONE_RING = new Color('#5e5669');
const COL_STONE_MOSS = new Color('#527a3e');
const COL_PATH_STONE = new Color('#8c8396');
const COL_GRASS_DEEP = new Color('#4c8532');
const COL_GRASS_FRESH = new Color('#77ad3d');
const COL_GRASS_GOLD = new Color('#b8bd48');
const COL_CLIFF_TOP = new Color('#86746e');

/** 依半徑、斑塊噪聲與高度計算草地（鮮綠到金黃）、石路與暖灰褐懸崖頂點色 */
function sampleSurfaceColor(x: number, z: number, y: number, out: Color): void {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const edge = islandEdgeRadius(angle);
  const t = r / edge;

  if (r < 14.5) {
    // 廣場底層為深灰紫石縫色，外緣滲入青苔綠
    const grain = 0.5 + 0.5 * Math.sin(x * 0.9 + Math.cos(z * 0.8) * 1.4);
    out.copy(COL_STONE_CENTER).lerp(COL_STONE_RING, 0.35 + grain * 0.45);
    const mossRim = smoothstep(9.8, 14.2, r) * (0.45 + 0.55 * Math.sin(angle * 7 + x * 0.4));
    out.lerp(COL_STONE_MOSS, mossRim * 0.65);
    return;
  }

  // 多頻自然草地色塊：深綠、鮮綠、夕陽暖金黃
  const patch1 = 0.5 + 0.5 * Math.sin(x * 0.11 + Math.cos(z * 0.09) * 1.6);
  const patch2 = 0.5 + 0.5 * Math.cos(z * 0.14 - x * 0.07 + 0.8);
  const sunWarm = smoothstep(-0.6, 1.8, y) * 0.55 + patch2 * 0.45;
  out.copy(COL_GRASS_DEEP).lerp(COL_GRASS_FRESH, patch1);
  out.lerp(COL_GRASS_GOLD, smoothstep(0.42, 0.95, sunWarm) * 0.68);

  // 石板小路與中央石台過渡
  const pf = stonePathFactor(x, z);
  if (pf > 0.01) out.lerp(COL_PATH_STONE, pf * 0.92);
  if (r < 18) out.lerp(COL_STONE_RING, 1 - smoothstep(13.5, 18, r));
  // 懸崖外緣過渡到暖灰褐岩石
  if (t > 0.78) out.lerp(COL_CLIFF_TOP, smoothstep(0.78, 0.95, t));

  out.multiplyScalar(0.95 + Math.max(-0.08, Math.min(0.12, y * 0.032)));
}

export interface IslandGeoResult {
  /** 高細節渲染頂面 */
  topGeometry: BufferGeometry;
  /** 輕量頂面（供 Rapier trimesh 靜態碰撞） */
  collisionGeometry: BufferGeometry;
  /** 多層階梯懸崖與錐形岩底 */
  undersideGeometry: BufferGeometry;
}

/** 建立圓盤狀頂面網格（法線嚴格朝 +Y） */
function buildTopDisc(rings: number, segs: number, withColors: boolean): BufferGeometry {
  const vertCount = 1 + rings * segs;
  const pos = new Float32Array(vertCount * 3);
  const col = withColors ? new Float32Array(vertCount * 3) : null;
  const c = new Color();

  const cy = sampleIslandHeight(0, 0);
  pos[0] = 0; pos[1] = cy; pos[2] = 0;
  if (col) {
    sampleSurfaceColor(0, 0, cy, c);
    col[0] = c.r; col[1] = c.g; col[2] = c.b;
  }

  for (let ri = 1; ri <= rings; ri++) {
    const frac = ri / rings;
    for (let si = 0; si < segs; si++) {
      const angle = (si / segs) * Math.PI * 2;
      const r = islandEdgeRadius(angle) * frac;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const y = sampleIslandHeight(x, z);
      const idx = (1 + (ri - 1) * segs + si) * 3;
      pos[idx] = x; pos[idx + 1] = y; pos[idx + 2] = z;
      if (col) {
        sampleSurfaceColor(x, z, y, c);
        col[idx] = c.r; col[idx + 1] = c.g; col[idx + 2] = c.b;
      }
    }
  }

  const indices: number[] = [];
  for (let si = 0; si < segs; si++) {
    const next = (si + 1) % segs;
    // 中心扇形：從上方俯視為逆時針（法線朝 +Y）
    indices.push(0, 1 + next, 1 + si);
  }
  for (let ri = 1; ri < rings; ri++) {
    const r0 = 1 + (ri - 1) * segs;
    const r1 = 1 + ri * segs;
    for (let si = 0; si < segs; si++) {
      const next = (si + 1) % segs;
      // 外環四邊形：修正後的逆時針索引，確保法線全部朝 +Y
      indices.push(r0 + si, r0 + next, r1 + next, r0 + si, r1 + next, r1 + si);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  if (col) geo.setAttribute('color', new BufferAttribute(col, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** 建立主浮空島幾何體（高細節渲染頂面 + 輕量碰撞頂面 + 多層階梯懸崖岩底） */
export function buildMainIslandGeometries(): IslandGeoResult {
  const topGeometry = buildTopDisc(64, 128, true);
  const collisionGeometry = buildTopDisc(24, 48, false);
  const undersideGeometry = buildUndersideGeometry(128);
  return { topGeometry, collisionGeometry, undersideGeometry };
}

/** 浮空島底部多層階梯懸崖與錐形岩底（暖灰褐過渡至灰紫暗岩） */
function buildUndersideGeometry(segs: number): BufferGeometry {
  const layers = [
    { scale: 1.0, depth: 0, color: new Color('#86746e') },
    { scale: 0.99, depth: -3.2, color: new Color('#7c6a68') },
    { scale: 0.91, depth: -7.5, color: new Color('#6e5d61') },
    { scale: 0.78, depth: -13.5, color: new Color('#5f505a') },
    { scale: 0.56, depth: -21.5, color: new Color('#4f4352') },
    { scale: 0.30, depth: -30.0, color: new Color('#3f3548') },
  ];
  const vertCount = layers.length * segs + 1;
  const pos = new Float32Array(vertCount * 3);
  const col = new Float32Array(vertCount * 3);

  for (let li = 0; li < layers.length; li++) {
    const layer = layers[li]!;
    for (let si = 0; si < segs; si++) {
      const angle = (si / segs) * Math.PI * 2;
      const edge = islandEdgeRadius(angle);
      // 懸崖岩層凹凸與節理起伏
      const ledge = li === 0 ? 1 : 0.92 + 0.11 * Math.sin(angle * 9 + li * 1.9) + 0.05 * Math.cos(angle * 17 - li);
      const r = edge * layer.scale * ledge;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const y = li === 0 ? sampleIslandHeight(x, z) : layer.depth + Math.cos(angle * 6 + li * 1.3) * 1.35;
      const idx = (li * segs + si) * 3;
      pos[idx] = x; pos[idx + 1] = y; pos[idx + 2] = z;
      const shade = 0.92 + 0.14 * Math.sin(angle * 11 + li * 2.4);
      col[idx] = layer.color.r * shade;
      col[idx + 1] = layer.color.g * shade;
      col[idx + 2] = layer.color.b * shade;
    }
  }
  const tipIdx = layers.length * segs;
  pos[tipIdx * 3] = 0; pos[tipIdx * 3 + 1] = -39; pos[tipIdx * 3 + 2] = 0;
  col[tipIdx * 3] = 0.21; col[tipIdx * 3 + 1] = 0.18; col[tipIdx * 3 + 2] = 0.26;

  const indices: number[] = [];
  for (let li = 0; li < layers.length - 1; li++) {
    const r0 = li * segs;
    const r1 = (li + 1) * segs;
    for (let si = 0; si < segs; si++) {
      const next = (si + 1) % segs;
      indices.push(r0 + si, r0 + next, r1 + next, r0 + si, r1 + next, r1 + si);
    }
  }
  const lastRing = (layers.length - 1) * segs;
  for (let si = 0; si < segs; si++) {
    const next = (si + 1) % segs;
    indices.push(lastRing + si, lastRing + next, tipIdx);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('color', new BufferAttribute(col, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
