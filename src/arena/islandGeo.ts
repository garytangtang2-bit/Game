import { BufferAttribute, BufferGeometry, Color, Vector3 } from 'three';
import { curvedStonePathFactor } from './ground/GroundPathField';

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

/** 地形變形偏移取樣器（由 TerrainDeformer 註冊，令所有高度查詢自動跟隨彈坑與溝槽） */
export type TerrainOffsetSampler = (x: number, z: number) => number;

let activeOffsetSampler: TerrainOffsetSampler | null = null;

/** 註冊或清除全域主島高度偏移取樣器（null 表示還原為原始地形） */
export function setTerrainDeformationSampler(sampler: TerrainOffsetSampler | null): void {
  activeOffsetSampler = sampler;
}

/**
 * 主浮空島未變形之原始頂面高度函數：石板主走道略高如城牆脊道，兩側緩落為草坡、碎石與雲海懸崖。
 */
export function sampleBaseIslandHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const edge = islandEdgeRadius(angle);
  const t = Math.min(1, r / Math.max(1, edge));

  // GR2c（Gary 12-10 截圖：路邊同岔口露泥、「石未夠多」）：墊高路脊原本跟舊版直路（stonePathFactor），
  // 但石板同草跟新版彎路（curvedStonePathFactor）擺 → 舊路脊陡邊處地形網格高過高度函數，石板同草被埋，
  // 露出大片泥窪；改為跟新版彎路墊高，地形、石板、草、角色腳底全部用同一條路線
  const pf = curvedStonePathFactor(x, z);
  // 主石板走道與中央高台略微墊高（+1.15 m），令玩家站於走道上時俯瞰兩側草坡與雲海
  // GR2c：跟新彎路後由 1.15 → 0.5 m，路邊斜坡變緩（1.15 m 會變成兩邊陡泥坡嘅堤道）
  const ridge = pf * 0.5 * (1 - smoothstep(0.76, 0.96, t));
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

/**
 * 主浮空島頂面即時高度函數：回傳原始高度加上當前地形變形偏移量。
 * 所有既有呼叫者（角色移動、AI、道具、瞄準、碎片）無需改動即自動貼合彈坑地形。
 */
export function sampleIslandHeight(x: number, z: number): number {
  const base = sampleBaseIslandHeight(x, z);
  return activeOffsetSampler ? base + activeOffsetSampler(x, z) : base;
}

/**
 * 以中央有限差分計算主浮空島地表單位法線（自動納入彈坑坡度與隆起坑緣）。
 */
export function sampleTerrainNormal(x: number, z: number, out = new Vector3()): Vector3 {
  const eps = 0.35;
  const hL = sampleIslandHeight(x - eps, z);
  const hR = sampleIslandHeight(x + eps, z);
  const hD = sampleIslandHeight(x, z - eps);
  const hU = sampleIslandHeight(x, z + eps);
  return out.set(hL - hR, 2 * eps, hD - hU).normalize();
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

/** 建立圓盤狀頂面網格（法線嚴格朝 +Y；外圈貼齊 TOP_SEGS 多邊形以與懸崖無縫接合） */
function buildTopDisc(rings: number, segs: number, withColors: boolean): BufferGeometry {
  const vertCount = 1 + rings * segs;
  const pos = new Float32Array(vertCount * 3);
  const col = withColors ? new Float32Array(vertCount * 3) : null;
  const c = new Color();

  const cy = sampleBaseIslandHeight(0, 0);
  pos[0] = 0; pos[1] = cy; pos[2] = 0;
  if (col) {
    sampleSurfaceColor(0, 0, cy, c);
    col[0] = c.r; col[1] = c.g; col[2] = c.b;
  }

  // 預先取樣 TOP_SEGS 崖頂多邊形，確保當 segs 為 TOP_SEGS 整倍數時最外圈與懸崖第 0 圈逐點重合
  const sub = segs % TOP_SEGS === 0 ? segs / TOP_SEGS : 0;
  const rimEdge: [number, number, number][] | null = sub > 1 ? [] : null;
  if (rimEdge) {
    for (let i = 0; i < TOP_SEGS; i++) {
      const a = (i / TOP_SEGS) * Math.PI * 2;
      const r = islandEdgeRadius(a);
      const ex = Math.cos(a) * r;
      const ez = Math.sin(a) * r;
      rimEdge.push([ex, sampleBaseIslandHeight(ex, ez), ez]);
    }
  }

  for (let ri = 1; ri <= rings; ri++) {
    const frac = ri / rings;
    const isOuterAligned = ri === rings && rimEdge !== null;
    for (let si = 0; si < segs; si++) {
      let x: number;
      let y: number;
      let z: number;
      if (isOuterAligned && rimEdge) {
        const i0 = Math.floor(si / sub);
        const f = (si % sub) / sub;
        const p0 = rimEdge[i0]!;
        const p1 = rimEdge[(i0 + 1) % TOP_SEGS]!;
        x = p0[0] + (p1[0] - p0[0]) * f;
        y = p0[1] + (p1[1] - p0[1]) * f;
        z = p0[2] + (p1[2] - p0[2]) * f;
      } else {
        const angle = (si / segs) * Math.PI * 2;
        const r = islandEdgeRadius(angle) * frac;
        x = Math.cos(angle) * r;
        z = Math.sin(angle) * r;
        y = sampleBaseIslandHeight(x, z);
      }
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

/** 懸崖細節等級：high（中／高畫質）、low（低畫質：較少分段、無懸垂樹根） */
export type IslandDetail = 'high' | 'low';

/** 頂面圓盤外圈分段（懸崖第 0 圈逐點沿用此多邊形，確保頂面與岩壁無縫） */
const TOP_SEGS = 128;

/** 建立可變形高細分頂面幾何體（中／高畫質 84×256 足以刻劃 6–8 m 隕石坑與坑緣；低畫質 64×128） */
export function buildIslandTopGeometry(detail: IslandDetail = 'high'): BufferGeometry {
  return detail === 'low' ? buildTopDisc(64, TOP_SEGS, true) : buildTopDisc(84, TOP_SEGS * 2, true);
}

/** 建立主浮空島幾何體（高細節渲染頂面 + 輕量碰撞頂面 + 分層岩壁懸崖岩底） */
export function buildMainIslandGeometries(detail: IslandDetail = 'high'): IslandGeoResult {
  const topGeometry = buildIslandTopGeometry(detail);
  const collisionGeometry = buildTopDisc(24, 48, false);
  const undersideGeometry = buildIslandCliffGeometry(detail);
  return { topGeometry, collisionGeometry, undersideGeometry };
}

// ───────────────────────── 懸崖岩壁：噪聲工具 ─────────────────────────

/** 整數雜湊（固定種子，每次載入外形一致） */
function ihash(x: number, y: number, z: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 三維數值噪聲（0..1） */
function vnoise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  const x00 = lerp(ihash(xi, yi, zi), ihash(xi + 1, yi, zi), u);
  const x10 = lerp(ihash(xi, yi + 1, zi), ihash(xi + 1, yi + 1, zi), u);
  const x01 = lerp(ihash(xi, yi, zi + 1), ihash(xi + 1, yi, zi + 1), u);
  const x11 = lerp(ihash(xi, yi + 1, zi + 1), ihash(xi + 1, yi + 1, zi + 1), u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}

/** 三層分形噪聲（0..1） */
function fbm(x: number, y: number, z: number): number {
  return (vnoise(x, y, z) * 0.5 + vnoise(x * 2.03, y * 2.03, z * 2.03) * 0.25 + vnoise(x * 4.1, y * 4.1, z * 4.1) * 0.125) / 0.875;
}

/** 固定種子 LCG */
function cliffRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ───────────────────────── 懸崖岩壁：剖面規格 ─────────────────────────

/** 一圈岩壁頂點的剖面規格（深度、相對半徑、凹縫程度、所屬地層） */
interface CliffRow {
  /** 由崖頂往下的深度（m） */
  readonly depth: number;
  /** 相對島緣半徑的比例（未加噪聲） */
  readonly scale: number;
  /** 凹縫暗度 0..1（寫入頂點色：墨色裂縫） */
  readonly cavity: number;
  /** 地層編號（決定冷暖層色與傾斜） */
  readonly stratum: number;
  /** 噪聲剝落幅度（m） */
  readonly chip: number;
  /** 底部垂岩尖刺權重 0..1 */
  readonly spike: number;
}

interface CliffLayout {
  readonly rows: CliffRow[];
  readonly strataTones: number[];
  readonly bottomDepth: number;
  readonly tipDepth: number;
}

/** 平均崖頂高度（作深層岩體的基準，避免頂部起伏一路傳到底） */
const RIM_AVG_Y = -2.2;

/** 岩體錐形收窄曲線（深度 → 半徑比例） */
function cliffTaper(depth: number): number {
  const t = Math.min(1, Math.max(0, depth / 34));
  return 1 - 0.7 * Math.pow(t, 1.5);
}

/** 依深度生成分層剖面：崖唇 → 多層地層（凹縫／凸出岩簷／岩面）→ 錐底垂岩 */
function buildCliffLayout(lowDetail: boolean): CliffLayout {
  const rand = cliffRng(0x7f19);
  const rows: CliffRow[] = [];
  const strataTones: number[] = [];
  // 1) 崖唇：比草地外緣略突出，形成剝落岩邊與小小懸挑
  rows.push({ depth: 0.32, scale: 1.014, cavity: 0.05, stratum: 0, chip: 0.22, spike: 0 });
  rows.push({ depth: 0.95, scale: 1.006, cavity: 0.25, stratum: 0, chip: 0.4, spike: 0 });
  // 2) 地層：每層 4 圈（A 凹縫、B 岩簷外緣、C 岩面、D 下緣），層與層之間形成懸挑與墨色凹縫
  let d = 1.6;
  let k = 0;
  while (d < 30.5) {
    const th = 2.1 + rand() * 1.5 + d * 0.035;
    const mid = cliffTaper(d + th * 0.5);
    strataTones.push(rand());
    const crevice = 0.94 - rand() * 0.02;
    if (lowDetail) {
      rows.push({ depth: d, scale: mid * crevice, cavity: 1, stratum: k, chip: 0.6, spike: 0 });
      rows.push({ depth: d + th * 0.18, scale: mid * 1.02, cavity: 0, stratum: k, chip: 0.85, spike: 0 });
      rows.push({ depth: d + th * 0.8, scale: mid * 0.98, cavity: 0.3, stratum: k, chip: 0.85, spike: 0 });
    } else {
      rows.push({ depth: d, scale: mid * crevice, cavity: 1, stratum: k, chip: 0.55, spike: 0 });
      rows.push({ depth: d + th * 0.12, scale: mid * 1.022, cavity: 0, stratum: k, chip: 0.8, spike: 0 });
      rows.push({ depth: d + th * 0.5, scale: mid * 1.0, cavity: 0.12, stratum: k, chip: 0.95, spike: 0 });
      rows.push({ depth: d + th * 0.86, scale: mid * 0.982, cavity: 0.35, stratum: k, chip: 0.85, spike: 0 });
    }
    d += th;
    k++;
  }
  const bottomDepth = d;
  strataTones.push(rand());
  // 3) 錐底：急速收窄並垂下不規則岩刺
  rows.push({ depth: d + 1.4, scale: 0.25, cavity: 0.55, stratum: k, chip: 0.6, spike: 0.35 });
  rows.push({ depth: d + 4.2, scale: 0.16, cavity: 0.3, stratum: k, chip: 0.5, spike: 0.75 });
  rows.push({ depth: d + 7.2, scale: 0.075, cavity: 0.4, stratum: k, chip: 0.3, spike: 1 });
  return { rows, strataTones, bottomDepth, tipDepth: d + 13.5 };
}

/** 22 條垂直節理裂縫（角度、寬度、深度範圍） */
interface CliffCrack {
  readonly angle: number;
  readonly width: number;
  readonly d0: number;
  readonly d1: number;
  readonly depth: number;
}

function buildCracks(): CliffCrack[] {
  const rand = cliffRng(0x51c3);
  const cracks: CliffCrack[] = [];
  for (let i = 0; i < 22; i++) {
    const d0 = rand() * 12;
    cracks.push({
      angle: (i / 22) * Math.PI * 2 + (rand() - 0.5) * 0.25,
      width: 0.35 + rand() * 0.6,
      d0,
      d1: d0 + 5 + rand() * 16,
      depth: 0.035 + rand() * 0.035,
    });
  }
  return cracks;
}

/** 地層邊界沿角度的傾斜與起伏（令地層線呈自然傾斜而非水平圈） */
function strataTilt(angle: number, depth: number): number {
  return Math.sin(angle + 0.7) * 0.55 * Math.min(1, depth / 4) + (vnoise(Math.cos(angle) * 2.2 + 5, depth * 0.08, Math.sin(angle) * 2.2) - 0.5) * 0.7;
}

/** 計算剖面 row 在角度 angle 的頂點位置 */
function cliffVertex(row: CliffRow, angle: number, rimY: number, cracks: readonly CliffCrack[], out: [number, number, number]): void {
  const edge = islandEdgeRadius(angle);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  // 地層半徑隨角度起伏 ±5%（不同層錯開，形成凹凸岩簷）
  const strataWobble = 1 + (fbm(ca * 1.6 + row.stratum * 3.1, row.stratum * 0.77, sa * 1.6) - 0.5) * 0.1;
  let crack = 0;
  for (const c of cracks) {
    if (row.depth < c.d0 || row.depth > c.d1) continue;
    let da = Math.abs(angle - c.angle);
    if (da > Math.PI) da = Math.PI * 2 - da;
    const arc = (da * edge) / c.width;
    if (arc < 3) crack -= c.depth * Math.exp(-arc * arc);
  }
  const y = rimY + (RIM_AVG_Y - rimY) * Math.min(1, row.depth / 14) - row.depth - strataTilt(angle, row.depth);
  const px = ca * edge, pz = sa * edge;
  // 噪聲剝落：大尺度凹凸 + 小尺度碎裂
  const chip = (fbm(px * 0.16, y * 0.22, pz * 0.16) - 0.5) * 2 * row.chip + (vnoise(px * 0.85, y * 0.9, pz * 0.85) - 0.5) * 0.4 * row.chip;
  const r = Math.max(0.4, edge * row.scale * strataWobble * (1 + crack) + chip);
  // 底部垂岩：沿角度的尖刺額外下垂
  const spikeShape = Math.pow(Math.max(0, Math.sin(angle * 5 + 1.3) * 0.5 + Math.sin(angle * 3 - 0.4) * 0.5), 2.2);
  const spikeDrop = row.spike * (spikeShape * 7 + vnoise(ca * 4, 3.3, sa * 4) * 2.2);
  out[0] = ca * r;
  out[1] = y - spikeDrop;
  out[2] = sa * r;
}

// ───────────────────────── 懸崖岩壁：頂點色 ─────────────────────────

const ROCK_WARM = new Color('#938175');
const ROCK_COOL = new Color('#7d6f88');
const ROCK_DEEP = new Color('#4b4057');
const ROCK_BOTTOM = new Color('#2f2839');
const ROCK_INK = new Color('#241d2e');
const ROCK_MOSS = new Color('#5d7c34');
const ROOT_BARK = new Color('#4a3428');
const ROOT_BARK_LIGHT = new Color('#6e5038');

/** 岩壁頂點色：按深度由暖灰紫過渡到深墨紫，地層冷暖交替，凹縫壓暗為墨色 */
function cliffColor(row: CliffRow, tone: number, out: Color): void {
  const depthT = Math.min(1, row.depth / 30);
  out.copy(ROCK_WARM).lerp(ROCK_COOL, tone * 0.85);
  out.lerp(ROCK_DEEP, Math.min(1, depthT * 1.15) * 0.8);
  if (row.depth > 30) out.lerp(ROCK_BOTTOM, Math.min(1, (row.depth - 30) / 10));
  // 崖唇帶青苔
  if (row.depth < 1.2) out.lerp(ROCK_MOSS, 0.45 * (1 - row.depth / 1.2) + 0.1);
  out.lerp(ROCK_INK, row.cavity * 0.62);
}

// ───────────────────────── 懸崖岩壁：網格輸出 ─────────────────────────

/** 非索引三角形累加器（每面獨立法線＝稜角剝落感；每面色調微調） */
class CliffMeshWriter {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly surf: number[] = [];
  private face = 0;

  /** 寫入一個三角形；kind 0＝岩石、1＝懸垂樹根；sway 為各頂點擺動權重 */
  tri(
    a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>,
    ca: Color, cb: Color, cc: Color,
    kind: number, swayA = 0, swayB = 0, swayC = 0,
  ): void {
    // 每面色調 ±9%：手繪岩面的塊面明暗
    const tone = 0.91 + ihash(this.face, 17, 3) * 0.18;
    this.face++;
    this.pos.push(a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, c[0]!, c[1]!, c[2]!);
    this.col.push(ca.r * tone, ca.g * tone, ca.b * tone, cb.r * tone, cb.g * tone, cb.b * tone, cc.r * tone, cc.g * tone, cc.b * tone);
    this.surf.push(kind, swayA, kind, swayB, kind, swayC);
  }

  build(): BufferGeometry {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    geo.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    geo.setAttribute('surf', new BufferAttribute(new Float32Array(this.surf), 2));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
}

/**
 * 浮空島懸崖岩體（取代舊 6 圈階梯錐）：
 * - 第 0 圈逐點沿用頂面外緣多邊形 → 與頂面無縫；
 * - 崖唇剝落、10+ 層地層（凹縫／岩簷懸挑／岩面）、22 條垂直節理裂縫；
 * - 錐底不規則垂岩尖刺 + 獨立垂掛石筍；
 * - 懸垂樹根（surf.x = 1，於 shader 隨風輕擺）。
 * 全部合併為 1 個非索引幾何體（1 draw call），頂點色帶每面色調、凹縫墨色。
 */
export function buildIslandCliffGeometry(detail: IslandDetail = 'high'): BufferGeometry {
  const low = detail === 'low';
  const segs = low ? TOP_SEGS : TOP_SEGS * 3;
  const sub = segs / TOP_SEGS;
  const layout = buildCliffLayout(low);
  const cracks = buildCracks();
  const writer = new CliffMeshWriter();

  // 頂面外緣多邊形（與 buildTopDisc 最外圈完全相同的取樣）
  const topEdge: [number, number, number][] = [];
  for (let i = 0; i < TOP_SEGS; i++) {
    const a = (i / TOP_SEGS) * Math.PI * 2;
    const r = islandEdgeRadius(a);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    topEdge.push([x, sampleBaseIslandHeight(x, z), z]);
  }

  // 每圈頂點（位置 + 顏色）
  const ringPos: Float32Array[] = [];
  const ringCol: Color[][] = [];
  const rimY: number[] = [];
  const ring0 = new Float32Array(segs * 3);
  const ring0Col: Color[] = [];
  const lipColor = new Color('#6f7a45');
  for (let s = 0; s < segs; s++) {
    const i0 = Math.floor(s / sub), f = (s % sub) / sub;
    const p0 = topEdge[i0]!, p1 = topEdge[(i0 + 1) % TOP_SEGS]!;
    ring0[s * 3] = p0[0] + (p1[0] - p0[0]) * f;
    ring0[s * 3 + 1] = p0[1] + (p1[1] - p0[1]) * f;
    ring0[s * 3 + 2] = p0[2] + (p1[2] - p0[2]) * f;
    rimY.push(ring0[s * 3 + 1]!);
    ring0Col.push(lipColor.clone().offsetHSL(0, 0, (ihash(s, 5, 9) - 0.5) * 0.08));
  }
  ringPos.push(ring0);
  ringCol.push(ring0Col);

  const v: [number, number, number] = [0, 0, 0];
  for (const row of layout.rows) {
    const arr = new Float32Array(segs * 3);
    const cols: Color[] = [];
    const tone = layout.strataTones[Math.min(row.stratum, layout.strataTones.length - 1)] ?? 0.5;
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      cliffVertex(row, a, rimY[s]!, cracks, v);
      arr[s * 3] = v[0]; arr[s * 3 + 1] = v[1]; arr[s * 3 + 2] = v[2];
      const c = new Color();
      cliffColor(row, tone, c);
      // 沿角度的大塊冷暖斑（風化與日照差異）
      c.multiplyScalar(0.9 + fbm(Math.cos(a) * 3 + row.stratum, row.depth * 0.05, Math.sin(a) * 3) * 0.2);
      cols.push(c);
    }
    ringPos.push(arr);
    ringCol.push(cols);
  }

  // 相鄰兩圈三角化（外向繞序：上 i、上 next、下 next / 上 i、下 next、下 i）
  for (let r = 0; r < ringPos.length - 1; r++) {
    const up = ringPos[r]!, dn = ringPos[r + 1]!;
    const cu = ringCol[r]!, cd = ringCol[r + 1]!;
    for (let s = 0; s < segs; s++) {
      const n = (s + 1) % segs;
      const ui = up.subarray(s * 3, s * 3 + 3), un = up.subarray(n * 3, n * 3 + 3);
      const di = dn.subarray(s * 3, s * 3 + 3), dnn = dn.subarray(n * 3, n * 3 + 3);
      writer.tri(ui, un, dnn, cu[s]!, cu[n]!, cd[n]!, 0);
      writer.tri(ui, dnn, di, cu[s]!, cd[n]!, cd[s]!, 0);
    }
  }
  // 錐底尖端
  const last = ringPos[ringPos.length - 1]!, lastCol = ringCol[ringCol.length - 1]!;
  const tip = [0.8, RIM_AVG_Y - layout.tipDepth, -0.6];
  const tipCol = ROCK_BOTTOM.clone().multiplyScalar(0.8);
  for (let s = 0; s < segs; s++) {
    const n = (s + 1) % segs;
    writer.tri(last.subarray(s * 3, s * 3 + 3), last.subarray(n * 3, n * 3 + 3), tip, lastCol[s]!, lastCol[n]!, tipCol, 0);
  }

  addHangingSpires(writer, layout, low ? 5 : 9);
  if (!low) addHangingRoots(writer, layout, cracks, rimY, segs);
  return writer.build();
}

/** 指定水平半徑處岩體底面的大約高度（供石筍與底部樹根附著） */
function undersideYAt(radius: number, layout: CliffLayout): number {
  const s = radius / ISLAND_RADIUS;
  let depth: number;
  if (s >= 0.3) depth = 34 * Math.pow(Math.max(0, (1 - s) / 0.7), 1 / 1.5);
  else depth = layout.bottomDepth + 4 * (1 - s / 0.3);
  return RIM_AVG_Y - Math.min(depth, layout.bottomDepth + 6);
}

/** 浮島底部垂掛石筍（不規則 7 邊錐，頂端埋入岩體） */
function addHangingSpires(writer: CliffMeshWriter, layout: CliffLayout, count: number): void {
  const rand = cliffRng(0x2a77);
  const sides = 7, rings = 6;
  const cTop = new Color(), cBot = new Color();
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + rand() * 0.6;
    const rr = 7 + rand() * 15;
    const cx = Math.cos(ang) * rr, cz = Math.sin(ang) * rr;
    const topY = undersideYAt(rr, layout) + 1.6;
    const len = 6 + rand() * 8;
    const r0 = 1.3 + rand() * 1.6;
    const lean = (rand() - 0.5) * 0.25;
    const pts: number[][][] = [];
    for (let k = 0; k <= rings; k++) {
      const t = k / rings;
      const ring: number[][] = [];
      const rad = r0 * Math.pow(1 - t, 1.15) * (1 - 0.25 * Math.sin(t * 9 + i));
      for (let j = 0; j < sides; j++) {
        const a = (j / sides) * Math.PI * 2 + i;
        const jag = 0.75 + vnoise(j * 1.7 + i * 3, k * 1.3, i) * 0.5;
        ring.push([cx + Math.cos(a) * rad * jag + lean * t * len, topY - t * len, cz + Math.sin(a) * rad * jag]);
      }
      pts.push(ring);
    }
    const tipP = [cx + lean * len * 1.05, topY - len * 1.08, cz];
    for (let k = 0; k < rings; k++) {
      const tA = k / rings, tB = (k + 1) / rings;
      cTop.copy(ROCK_DEEP).lerp(ROCK_BOTTOM, tA).lerp(ROCK_INK, (k % 2) * 0.25);
      cBot.copy(ROCK_DEEP).lerp(ROCK_BOTTOM, tB).lerp(ROCK_INK, ((k + 1) % 2) * 0.25);
      for (let j = 0; j < sides; j++) {
        const n = (j + 1) % sides;
        const ui = pts[k]![j]!, un = pts[k]![n]!, di = pts[k + 1]![j]!, dn = pts[k + 1]![n]!;
        // 由外側看（從錐軸往外）保持與岩壁一致的外向繞序
        writer.tri(ui, un, dn, cTop, cTop, cBot, 0);
        writer.tri(ui, dn, di, cTop, cBot, cBot, 0);
      }
    }
    const lastRing = pts[rings]!;
    for (let j = 0; j < sides; j++) {
      const n = (j + 1) % sides;
      writer.tri(lastRing[j]!, lastRing[n]!, tipP, cBot, cBot, ROCK_INK, 0);
    }
  }
}

/** 由崖唇凹縫與岩底垂下的樹根（5 邊細管，末端可隨風擺動） */
function addHangingRoots(
  writer: CliffMeshWriter, layout: CliffLayout, cracks: readonly CliffCrack[], rimY: readonly number[], segs: number,
): void {
  const rand = cliffRng(0x90d1);
  const sides = 5;
  const v: [number, number, number] = [0, 0, 0];
  const colA = new Color(), colB = new Color();

  const emitTube = (path: number[][], r0: number, swayStart: number): void => {
    const rings: number[][][] = [];
    const n = path.length;
    for (let k = 0; k < n; k++) {
      const p = path[k]!;
      const q = path[Math.min(n - 1, k + 1)]!, o = path[Math.max(0, k - 1)]!;
      // 以前後點估切線，建立管身截面
      let tx = q[0]! - o[0]!, ty = q[1]! - o[1]!, tz = q[2]! - o[2]!;
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      let ux = ty * 0 - tz * 1, uy = tz * 0 - tx * 0, uz = tx * 1 - ty * 0;
      const ul = Math.hypot(ux, uy, uz);
      if (ul < 1e-3) { ux = 1; uy = 0; uz = 0; } else { ux /= ul; uy /= ul; uz /= ul; }
      const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
      const rad = r0 * (1 - (k / (n - 1)) * 0.8);
      const ring: number[][] = [];
      for (let j = 0; j < sides; j++) {
        const a = (j / sides) * Math.PI * 2;
        const c = Math.cos(a) * rad, s = Math.sin(a) * rad;
        ring.push([p[0]! + ux * c + wx * s, p[1]! + uy * c + wy * s, p[2]! + uz * c + wz * s]);
      }
      rings.push(ring);
    }
    for (let k = 0; k < n - 1; k++) {
      const swA = Math.max(0, (k - swayStart) / (n - 1 - swayStart));
      const swB = Math.max(0, (k + 1 - swayStart) / (n - 1 - swayStart));
      colA.copy(ROOT_BARK).lerp(ROOT_BARK_LIGHT, (k % 3) / 3);
      colB.copy(ROOT_BARK).lerp(ROOT_BARK_LIGHT, ((k + 1) % 3) / 3);
      for (let j = 0; j < sides; j++) {
        const m = (j + 1) % sides;
        const ai = rings[k]![j]!, am = rings[k]![m]!, bi = rings[k + 1]![j]!, bm = rings[k + 1]![m]!;
        // 管身外向繞序：切線朝下時 (bm - ai) x (bi - ai) 朝外
        writer.tri(ai, bm, bi, colA, colB, colB, 1, swA, swB, swB);
        writer.tri(ai, am, bm, colA, colA, colB, 1, swA, swA, swB);
      }
    }
  };

  // 1) 崖唇與上層地層凹縫垂下的樹根（掛在岩簷外，不穿入下層岩面）
  const upperRows = layout.rows.filter((r) => r.depth < 14);
  for (let i = 0; i < 38; i++) {
    const s = Math.floor(rand() * segs);
    const a = (s / segs) * Math.PI * 2;
    // 起點：崖唇或第 1、2 層凹縫
    const startRow = upperRows[Math.floor(rand() * Math.min(upperRows.length, 7))]!;
    cliffVertex(startRow, a, rimY[s]!, cracks, v);
    const start = [v[0], v[1], v[2]];
    const len = 2.2 + rand() * 5.5;
    // 樹根所經深度範圍內岩壁的最大半徑（確保垂下時不穿入岩面）
    let maxR = Math.hypot(start[0]!, start[2]!);
    for (const row of layout.rows) {
      if (row.depth < startRow.depth || row.depth > startRow.depth + len + 1) continue;
      cliffVertex(row, a, rimY[s]!, cracks, v);
      maxR = Math.max(maxR, Math.hypot(v[0], v[2]));
    }
    const outR = maxR + 0.18 + rand() * 0.15;
    const ca = Math.cos(a), sa = Math.sin(a);
    const path: number[][] = [start, [ca * outR, start[1]! - 0.25, sa * outR]];
    const steps = 7;
    const curl = (rand() - 0.5) * 0.8;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const drift = Math.sin(t * 3 + i) * 0.25;
      path.push([
        ca * (outR + t * 0.15) - sa * (curl * t + drift),
        start[1]! - 0.25 - t * len,
        sa * (outR + t * 0.15) + ca * (curl * t + drift),
      ]);
    }
    emitTube(path, 0.05 + rand() * 0.05, 1);
  }
  // 2) 岩底垂下的長樹根
  for (let i = 0; i < 12; i++) {
    const a = rand() * Math.PI * 2;
    const rr = 9 + rand() * 13;
    const y0 = undersideYAt(rr, layout) + 0.4;
    const len = 4 + rand() * 6;
    const cx = Math.cos(a) * rr, cz = Math.sin(a) * rr;
    const path: number[][] = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      path.push([cx + Math.sin(t * 4 + i) * 0.3 * t, y0 - t * len, cz + Math.cos(t * 3 + i) * 0.3 * t]);
    }
    emitTube(path, 0.07 + rand() * 0.05, 0);
  }
}
