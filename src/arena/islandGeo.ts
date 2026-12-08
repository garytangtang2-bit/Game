import { BufferAttribute, BufferGeometry, Color } from 'three';

/** 主浮空島基準半徑（直徑約 120 m） */
export const ISLAND_RADIUS = 60;

/** 計算指定角度處的懸崖不規則半徑（55–64 m） */
export function islandEdgeRadius(angle: number): number {
  return (
    ISLAND_RADIUS +
    Math.sin(angle * 3 + 0.4) * 2.8 +
    Math.cos(angle * 5 - 0.9) * 1.9 +
    Math.sin(angle * 8 + 1.7) * 0.9
  );
}

/**
 * 主浮空島頂面高度函數（供幾何、建築佔位與出生點共用）。
 * - 中心 r < 15 m：微拱競技石台
 * - 中環 15–48 m：柔和草地起伏（坡度平緩，方便自由跑跳）
 * - 外緣 48–60 m：略微收低的懸崖石緣
 */
export function sampleIslandHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const edge = islandEdgeRadius(angle);
  const t = Math.min(1, r / Math.max(1, edge));

  // 中央平台平滑微拱
  const centerDome = Math.max(0, 1 - (r / 18) * (r / 18)) * 0.45;
  // 中外環柔和起伏，中央壓平
  const blend = smoothstep(13, 24, r) * (1 - smoothstep(edge - 8, edge, r));
  const hills =
    (Math.sin(x * 0.085 + 0.4) * Math.cos(z * 0.075 - 0.3) * 1.4 +
      Math.sin((x + z) * 0.055) * 0.85 +
      Math.cos((x - z) * 0.11 + 1.1) * 0.45) *
    blend;
  // 懸崖邊緣微落
  const cliffDrop = smoothstep(0.88, 1.0, t) * -1.4;
  return centerDome + hills + cliffDrop;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** 依半徑與高度計算風格化頂點顏色（石地、草地、懸崖岩） */
function sampleSurfaceColor(x: number, z: number, y: number, out: Color): void {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const edge = islandEdgeRadius(angle);
  const t = r / edge;

  const stoneCenter = new Color('#b8ad9b');
  const stoneRing = new Color('#9c9184');
  const grassA = new Color('#628f49');
  const grassB = new Color('#84a653');
  const cliff = new Color('#665850');

  if (r < 14.5) {
    // 中心石台帶柔和暖灰漸層
    out.copy(stoneCenter).lerp(stoneRing, r / 14.5);
    return;
  }
  const grassMix = 0.5 + 0.5 * Math.sin(x * 0.13 + z * 0.11);
  out.copy(grassA).lerp(grassB, grassMix);
  // 中央石台過渡到草地
  if (r < 19) out.lerp(stoneRing, 1 - smoothstep(14.5, 19, r));
  // 懸崖外緣過渡到灰棕岩石
  if (t > 0.78) out.lerp(cliff, smoothstep(0.78, 0.94, t));
  // 略依高度微調明暗增加立體感
  out.multiplyScalar(0.94 + Math.max(-0.08, Math.min(0.1, y * 0.03)));
}

export interface IslandGeoResult {
  /** 頂面（同時用於渲染與 Rapier trimesh 靜態碰撞） */
  topGeometry: BufferGeometry;
  /** 浮空島下半懸崖與錐形岩底（僅渲染） */
  undersideGeometry: BufferGeometry;
}

/** 建立主浮空島幾何體（低多邊形風格化 + 頂點顏色） */
export function buildMainIslandGeometries(): IslandGeoResult {
  const rings = 24;
  const segs = 48;
  const vertCount = 1 + rings * segs;
  const pos = new Float32Array(vertCount * 3);
  const col = new Float32Array(vertCount * 3);
  const c = new Color();

  // 中心點
  const cy = sampleIslandHeight(0, 0);
  pos[0] = 0; pos[1] = cy; pos[2] = 0;
  sampleSurfaceColor(0, 0, cy, c);
  col[0] = c.r; col[1] = c.g; col[2] = c.b;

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
      sampleSurfaceColor(x, z, y, c);
      col[idx] = c.r; col[idx + 1] = c.g; col[idx + 2] = c.b;
    }
  }

  const indices: number[] = [];
  for (let si = 0; si < segs; si++) {
    const next = (si + 1) % segs;
    indices.push(0, 1 + next, 1 + si);
  }
  for (let ri = 1; ri < rings; ri++) {
    const r0 = 1 + (ri - 1) * segs;
    const r1 = 1 + ri * segs;
    for (let si = 0; si < segs; si++) {
      const next = (si + 1) % segs;
      // 從上方俯視為逆時針（法線朝 +Y）
      indices.push(r0 + si, r1 + next, r0 + next, r0 + si, r1 + si, r1 + next);
    }
  }

  const topGeometry = new BufferGeometry();
  topGeometry.setAttribute('position', new BufferAttribute(pos, 3));
  topGeometry.setAttribute('color', new BufferAttribute(col, 3));
  topGeometry.setIndex(indices);
  topGeometry.computeVertexNormals();

  return { topGeometry, undersideGeometry: buildUndersideGeometry(segs) };
}

/** 浮空島底部多層岩錐（4 圈收束至尖底） */
function buildUndersideGeometry(segs: number): BufferGeometry {
  const layers = [
    { scale: 1.0, depth: 0, color: new Color('#665850') },
    { scale: 0.93, depth: -6.5, color: new Color('#574a48') },
    { scale: 0.68, depth: -16.5, color: new Color('#473c44') },
    { scale: 0.34, depth: -27.5, color: new Color('#38303e') },
  ];
  const vertCount = layers.length * segs + 1;
  const pos = new Float32Array(vertCount * 3);
  const col = new Float32Array(vertCount * 3);

  for (let li = 0; li < layers.length; li++) {
    const layer = layers[li]!;
    for (let si = 0; si < segs; si++) {
      const angle = (si / segs) * Math.PI * 2;
      const edge = islandEdgeRadius(angle);
      const jitter = li === 0 ? 1 : 0.92 + 0.14 * Math.sin(angle * 7 + li * 2.1);
      const r = edge * layer.scale * jitter;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const y = li === 0 ? sampleIslandHeight(x, z) : layer.depth + Math.cos(angle * 5 + li) * 1.4;
      const idx = (li * segs + si) * 3;
      pos[idx] = x; pos[idx + 1] = y; pos[idx + 2] = z;
      col[idx] = layer.color.r; col[idx + 1] = layer.color.g; col[idx + 2] = layer.color.b;
    }
  }
  const tipIdx = layers.length * segs;
  pos[tipIdx * 3] = 0; pos[tipIdx * 3 + 1] = -36; pos[tipIdx * 3 + 2] = 0;
  col[tipIdx * 3] = 0.18; col[tipIdx * 3 + 1] = 0.15; col[tipIdx * 3 + 2] = 0.22;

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
