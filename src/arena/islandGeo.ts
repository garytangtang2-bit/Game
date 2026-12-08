import { BufferAttribute, BufferGeometry, Color } from 'three';

/** 主浮空島基準半徑（直徑約 72 m，令邊緣懸崖與下方雲海自然入鏡） */
export const ISLAND_RADIUS = 36;

/** 計算指定角度處的懸崖不規則半徑（約 30.5–40 m，於拱橋間留出觀雲海缺口） */
export function islandEdgeRadius(angle: number): number {
  return (
    ISLAND_RADIUS +
    Math.cos(angle * 4) * 2.4 +
    Math.sin(angle * 3 + 0.5) * 1.7 +
    Math.cos(angle * 7 - 0.8) * 1.15 +
    Math.sin(angle * 11 + 1.4) * 0.55
  );
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** 計算 (x, z) 落在窄身石板走道（寬約 3.8–5.2 m）上的權重（0..1） */
export function stonePathFactor(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const edge = islandEdgeRadius(Math.atan2(z, x));
  if (r > edge - 1.5) return 0;

  // 1) 中央小小石磚交會圓台（半徑約 4.4 m，而非填滿整個廣場）
  const hub = 1 - smoothstep(3.8, 5.2, r);
  // 2) 南北主對戰石板走道（寬 ~4.8 m，貫通開局位至北鐘樓／拱橋）
  const nsX = Math.sin(z * 0.085) * 1.1;
  const nsDist = Math.abs(x - nsX);
  const nsPath = (1 - smoothstep(2.15, 2.95, nsDist)) * (1 - smoothstep(edge - 4.5, edge - 1.2, Math.abs(z)));
  // 3) 東西向城牆走道（寬 ~3.8 m）
  const ewZ = -3 + Math.sin(x * 0.09) * 1.2;
  const ewDist = Math.abs(z - ewZ);
  const ewPath = (1 - smoothstep(1.65, 2.35, ewDist)) * (1 - smoothstep(edge - 4.5, edge - 1.2, Math.abs(x)));
  // 4) 往西北與東北跨空拱橋的斜向石板引道（寬 ~3.8 m）
  const nwDist = z < -4 && x < 2 ? Math.abs((x + 4) * 0.78 - (z + 4) * 0.62) : 99;
  const neDist = z < -4 && x > -2 ? Math.abs((x - 4) * 0.78 + (z + 4) * 0.62) : 99;
  const diagPath = (1 - smoothstep(1.65, 2.35, Math.min(nwDist, neDist))) * smoothstep(3.0, 7.0, r);

  return Math.max(hub, nsPath, ewPath, diagPath);
}

/**
 * 主浮空島頂面高度函數：石板主走道略高如城牆脊道，兩側緩落為草坡、碎石與雲海懸崖。
 */
export function sampleIslandHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const edge = islandEdgeRadius(angle);
  const t = Math.min(1, r / Math.max(1, edge));

  const pf = stonePathFactor(x, z);
  // 主石板走道與中央高台略微墊高（+1.15 m），令玩家站於走道上時俯瞰兩側草坡與雲海
  const ridge = pf * 1.15 * (1 - smoothstep(0.76, 0.96, t));
  const centerDome = Math.max(0, 1 - (r / 20) * (r / 20)) * 0.45;
  const blend = smoothstep(5, 16, r) * (1 - smoothstep(edge - 6, edge, r));
  const hills =
    (Math.sin(x * 0.10 + 0.4) * Math.cos(z * 0.09 - 0.3) * 1.05 +
      Math.sin((x + z) * 0.075) * 0.65 +
      Math.cos((x - z) * 0.14 + 1.1) * 0.35) *
    blend *
    (1 - pf * 0.72);
  // 懸崖外緣微降，自然過渡至雲海與石拱橋頭
  const cliffDrop = smoothstep(0.80, 0.92, t) * -0.95 + smoothstep(0.92, 1.0, t) * -1.45;
  return ridge + centerDome + hills + cliffDrop;
}

// 冷紫灰石縫泥灰與飽和橄欖草地基色：石縫保留立體對比、草地對抗低仰角暖光仍呈飽和綠金
const COL_MORTAR_DARK = new Color('#564c6e');
const COL_MORTAR_WARM = new Color('#766a8e');
const COL_STONE_MOSS = new Color('#548a34');
const COL_DIRT_WARM = new Color('#8a7358');
const COL_GRASS_DEEP = new Color('#3a6e22');
const COL_GRASS_FRESH = new Color('#5eb02c');
const COL_GRASS_GOLD = new Color('#9ab836');
const COL_CLIFF_TOP = new Color('#96887e');

/** 依石板走道、泥土碎石斑塊與草地計算頂點色（全部低飽和暖灰／自然草泥色） */
function sampleSurfaceColor(x: number, z: number, y: number, out: Color): void {
  const angle = Math.atan2(z, x);
  const edge = islandEdgeRadius(angle);
  const t = Math.hypot(x, z) / edge;

  // 自然草地與裸露泥土碎石斑塊
  const patch1 = 0.5 + 0.5 * Math.sin(x * 0.14 + Math.cos(z * 0.12) * 1.5);
  const patch2 = 0.5 + 0.5 * Math.cos(z * 0.17 - x * 0.09 + 0.8);
  const dirtNoise = 0.5 + 0.5 * Math.sin(x * 0.21 - z * 0.19 + Math.cos(x * 0.08) * 1.4);
  const sunWarm = smoothstep(-0.4, 1.6, y) * 0.5 + patch2 * 0.5;

  out.copy(COL_GRASS_DEEP).lerp(COL_GRASS_FRESH, patch1);
  out.lerp(COL_GRASS_GOLD, smoothstep(0.45, 0.95, sunWarm) * 0.44);
  // 僅少量點綴乾燥泥地與碎石斑塊，避免整片草坡被泥土洗灰
  out.lerp(COL_DIRT_WARM, smoothstep(0.62, 0.92, dirtNoise) * 0.28);

  // 石板路底下為深暖灰石縫泥土＋青苔縫
  const pf = stonePathFactor(x, z);
  if (pf > 0.01) {
    const seam = 0.5 + 0.5 * Math.sin(x * 1.2 + Math.cos(z * 1.1) * 1.3);
    const mortar = COL_MORTAR_DARK.clone().lerp(COL_MORTAR_WARM, seam * 0.65);
    mortar.lerp(COL_STONE_MOSS, smoothstep(0.55, 0.92, patch1) * 0.36);
    out.lerp(mortar, Math.min(1, pf * 1.05));
  }
  if (t > 0.76) out.lerp(COL_CLIFF_TOP, smoothstep(0.76, 0.95, t));

  out.multiplyScalar(0.94 + Math.max(-0.08, Math.min(0.12, y * 0.03)));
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
    { scale: 1.0, depth: 0, color: new Color('#857a70') },
    { scale: 0.98, depth: -3.0, color: new Color('#796e65') },
    { scale: 0.88, depth: -7.0, color: new Color('#6a6059') },
    { scale: 0.74, depth: -12.5, color: new Color('#5a524e') },
    { scale: 0.52, depth: -19.5, color: new Color('#4c4544') },
    { scale: 0.28, depth: -27.0, color: new Color('#3f3a3d') },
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
