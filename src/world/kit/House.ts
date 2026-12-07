import { Matrix4, Vector3 } from 'three';
import { mulberry32 } from '../Noise';
import {
  box, chamferBox, cylinder, GeoData, lathe, quadPts, slab, TransformedSink, withConstUV,
  type AddOptions, type GeoSink, type VertexAux, type VertexShade,
} from './Geo';
import { addLantern } from './Lantern';
import { buildRoof, roofHeightAt, type RoofSpec } from './Roof';

/**
 * 江南民居（白牆黛瓦）。區域座標：寬沿 X、深沿 Z，正面朝 +Z，地面 y=0。
 *  ground：shop = 木構店面（排門板、橫披窗、店內暖光）；wall = 粉牆、石庫門、小窗
 *  upper：lattice = 木格長窗；wall = 粉牆小窗＋窗罩
 *  gable：horse = 馬頭牆（階梯山牆＋瓦帽＋座頭）；plain = 懸山（屋面出挑、博風板）
 */
export interface HouseSpec {
  width: number;
  depth: number;
  storeys: 1 | 2;
  ground: 'shop' | 'wall';
  upper: 'lattice' | 'wall';
  gable: 'horse' | 'plain';
  /** 一二樓之間的腰簷（單坡小屋面） */
  waistEave: boolean;
  lanterns: boolean;
  detail: 'geo' | 'flat';
  seed: number;
}

export interface HouseResult {
  /** 燈籠中心（世界座標，供點光源取樣） */
  lights: Vector3[];
  /** 碰撞箱（世界座標中心、半尺寸、Y 旋轉） */
  collider: { center: Vector3; half: Vector3; rotY: number };
  eaveHeight: number;
}

const H1 = 3.3; // 一樓高
const H2 = 2.7; // 二樓高
const WALL_T = 0.3; // 山牆厚
const FRONT_T = 0.24; // 前後牆厚
const PLINTH = 0.45; // 石勒腳高
const OVERHANG = 0.75;
const COL_TINT: [number, number, number] = [0.55, 0.4, 0.32];

interface Opening {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

type AddFn = (key: string, g: GeoData, local: Matrix4, opts?: AddOptions) => void;
type BoxFn = (sx: number, sy: number, sz: number, bevel: number) => GeoData;

/**
 * 組裝用的共用狀態。cb = 構件方塊：近景（detail = geo）用倒角方塊（側光下邊緣會亮），
 * 遠景改用 12 個三角形的普通方塊，外觀在 50m 外看不出差別，三角形數約為 1/4。
 */
interface Ctx {
  sink: GeoSink;
  add: AddFn;
  cb: BoxFn;
  rnd: () => number;
}

/** 窗紙透光強度寫進 aux.x（亮窗 1、暗窗只剩一點反光），亮暗窗共用同一個材質 */
function latticeGlow(lit: boolean): AddOptions {
  const k = lit ? 1 : 0.035;
  return { aux: () => [k, 0] };
}

/**
 * 帶開口的厚牆。牆的區域座標：u 沿牆長（0..length）、y 向上、正面在 w=+t/2。
 * 以開口邊界切格，跳過開口內的格子；正反面 UV 為 (u, y) 公尺，拼接處貼圖連續。
 */
function wallGeo(length: number, height: number, t: number, openings: Opening[], y0: number): GeoData {
  const g = new GeoData();
  const xs = [...new Set([0, length, ...openings.flatMap((o) => [o.x0, o.x1])])].sort((a, b) => a - b);
  const ys = [...new Set([y0, height, ...openings.flatMap((o) => [o.y0, o.y1])])].sort((a, b) => a - b);
  const inside = (x: number, y: number): boolean => openings.some((o) => x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1);
  const hw = t / 2;
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < ys.length; j++) {
      const xa = xs[i] ?? 0;
      const xb = xs[i + 1] ?? 0;
      const ya = ys[j] ?? 0;
      const yb = ys[j + 1] ?? 0;
      if (inside((xa + xb) / 2, (ya + yb) / 2)) continue;
      const a = g.vertex(xa, ya, hw, 0, 0, 1, xa, ya);
      const b = g.vertex(xb, ya, hw, 0, 0, 1, xb, ya);
      const c = g.vertex(xb, yb, hw, 0, 0, 1, xb, yb);
      const d = g.vertex(xa, yb, hw, 0, 0, 1, xa, yb);
      g.quad(a, b, c, d);
      const e = g.vertex(xb, ya, -hw, 0, 0, -1, -xb, ya);
      const f = g.vertex(xa, ya, -hw, 0, 0, -1, -xa, ya);
      const h = g.vertex(xa, yb, -hw, 0, 0, -1, -xa, yb);
      const k = g.vertex(xb, yb, -hw, 0, 0, -1, -xb, yb);
      g.quad(e, f, h, k);
    }
  }
  const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
  g.append(quadPts(V(0, height, hw), V(length, height, hw), V(length, height, -hw), V(0, height, -hw)));
  g.append(quadPts(V(0, y0, -hw), V(0, y0, hw), V(0, height, hw), V(0, height, -hw)));
  g.append(quadPts(V(length, y0, hw), V(length, y0, -hw), V(length, height, -hw), V(length, height, hw)));
  for (const o of openings) {
    g.append(quadPts(V(o.x0, o.y0, hw), V(o.x0, o.y0, -hw), V(o.x0, o.y1, -hw), V(o.x0, o.y1, hw)));
    g.append(quadPts(V(o.x1, o.y0, -hw), V(o.x1, o.y0, hw), V(o.x1, o.y1, hw), V(o.x1, o.y1, -hw)));
    g.append(quadPts(V(o.x0, o.y1, hw), V(o.x0, o.y1, -hw), V(o.x1, o.y1, -hw), V(o.x1, o.y1, hw)));
    g.append(quadPts(V(o.x0, o.y0, -hw), V(o.x0, o.y0, hw), V(o.x1, o.y0, hw), V(o.x1, o.y0, -hw)));
  }
  return g;
}

/** 沿 X 的牆：u=0 位於 startX；facing=+1 正面朝 +z、u→+x；facing=−1 正面朝 −z、u→−x */
function alongX(startX: number, zCenter: number, facing: 1 | -1): Matrix4 {
  const m = new Matrix4().makeTranslation(startX, 0, zCenter);
  return facing === 1 ? m : m.multiply(new Matrix4().makeRotationY(Math.PI));
}

/** 沿 Z 的牆：u=0 位於 startZ；facing=+1 正面朝 +x、u→−z；facing=−1 正面朝 −x、u→+z */
function alongZ(xCenter: number, startZ: number, facing: 1 | -1): Matrix4 {
  return new Matrix4().makeTranslation(xCenter, 0, startZ).multiply(new Matrix4().makeRotationY(facing === 1 ? Math.PI / 2 : -Math.PI / 2));
}

/** 頂點遮蔽：近地面較暗（接觸陰影） */
function contactShade(groundY: number): VertexShade {
  return (_x, y) => 0.6 + 0.4 * Math.min(1, Math.max(0, (y - groundY) / 0.6));
}

/** 粉牆 aux：x = 距牆腳高度、y = 距牆頂深度（世界座標） */
function plasterAux(baseY: number, topY: number): VertexAux {
  return (_wx, wy) => [wy - baseY, topY - wy];
}

export function buildHouse(target: GeoSink, spec: HouseSpec, m: Matrix4): HouseResult {
  const rnd = mulberry32(spec.seed);
  const sink = new TransformedSink(target, m);
  const add: AddFn = (key, g, local, opts) => sink.add(key, g, local, opts);
  const cb: BoxFn = spec.detail === 'geo' ? chamferBox : (sx, sy, sz) => box(sx, sy, sz);
  const ctx: Ctx = { sink, add, cb, rnd };
  const W = spec.width;
  const D = spec.depth;
  const eaveH = spec.storeys === 2 ? H1 + H2 : H1 + 0.5;
  const run = D / 2 + OVERHANG;
  const rise = run * 0.52;
  const lights: Vector3[] = [];
  const g0 = new Vector3().setFromMatrixPosition(m).y; // 世界地面高
  const groundShade = contactShade(g0);
  const innerW = W - WALL_T * 2;
  const horse = spec.gable === 'horse';

  // ─── 屋面 ───
  const roofSpec: RoofSpec = {
    length: horse ? innerW + 0.02 : W,
    run,
    rise,
    sides: 2,
    detail: spec.detail,
    overhang: OVERHANG,
    ridge: true,
    gableOverhang: horse ? 0 : 0.45,
    ridgeCurl: !horse,
    trim: true,
  };
  buildRoof(sink, roofSpec, new Matrix4().makeTranslation(0, eaveH, 0));

  // ─── 山牆 ───
  for (const sx of [-1, 1] as const) {
    const xc = sx * (W / 2 - WALL_T / 2);
    if (horse) buildHorseGable(ctx, roofSpec, xc, sx, eaveH, D, g0, groundShade);
    else {
      const wm = sx > 0 ? alongZ(xc, D / 2, 1) : alongZ(xc, -D / 2, -1);
      add('plaster', wallGeo(D, eaveH, WALL_T, [], PLINTH), wm, { aux: plasterAux(g0 + PLINTH, g0 + eaveH + 0.8) });
      add('stone', box(D, PLINTH, WALL_T + 0.04), wm.clone().multiply(new Matrix4().makeTranslation(D / 2, PLINTH / 2, 0)), { shade: groundShade });
      // 山尖：沿屋面下方 0.18m 的多邊形（輪廓 x 為 z 座標）
      const pts: [number, number][] = [[-D / 2, eaveH], [D / 2, eaveH]];
      const n = 8;
      for (let i = n; i >= 0; i--) {
        const z = -D / 2 + (D * i) / n;
        pts.push([z, eaveH + roofHeightAt(roofSpec, Math.abs(z) / run) - 0.18]);
      }
      // slab 沿 +Z 加厚；轉 90° 後輪廓 x → −z（對稱無妨）、厚度 → +x
      const gm = new Matrix4().makeTranslation(xc - WALL_T / 2, 0, 0).multiply(new Matrix4().makeRotationY(Math.PI / 2));
      add('plaster', slab(pts, WALL_T), gm, { aux: (_x, wy) => [wy - g0 - PLINTH, 0.6 + (g0 + eaveH + rise - wy) * 0.5] });
    }
  }

  // ─── 背牆 ───
  add('plaster', wallGeo(innerW, eaveH, FRONT_T, [], PLINTH), alongX(innerW / 2, -D / 2 + FRONT_T / 2, -1), { aux: plasterAux(g0 + PLINTH, g0 + eaveH) });
  add('stone', box(innerW, PLINTH, FRONT_T + 0.04), new Matrix4().makeTranslation(0, PLINTH / 2, -D / 2 + FRONT_T / 2), { shade: groundShade });

  // ─── 正面 ───
  const bays = Math.max(2, Math.round(innerW / 3.1));
  const bayW = innerW / bays;
  const zFront = D / 2 - 0.12;
  const colXs: number[] = [];
  for (let i = 0; i <= bays; i++) colXs.push(-innerW / 2 + i * bayW);

  if (spec.ground === 'shop') {
    buildShopfront(ctx, colXs, zFront, groundShade, D);
    // 樓板樑（一二樓之間）／單層時封住額枋到簷口之間
    if (spec.storeys === 2) add('woodDark', cb(innerW, 0.22, 0.2, 0.02), new Matrix4().makeTranslation(0, H1 + 0.12, zFront), { tint: COL_TINT });
    else add('woodDark', box(innerW, eaveH - H1 + 0.05, 0.06), new Matrix4().makeTranslation(0, (eaveH + H1) / 2, zFront - 0.06), { tint: [0.45, 0.34, 0.27] });
  } else {
    buildWallFront(ctx, spec, innerW, bayW, bays, D, eaveH, g0, groundShade);
  }

  // ─── 腰簷 ───
  if (spec.storeys === 2 && spec.waistEave) {
    const waist: RoofSpec = {
      length: innerW + 0.2, run: 0.95, rise: 0.38, sides: 1, detail: spec.detail, overhang: 0.95,
      ridge: false, gableOverhang: 0, ridgeCurl: false, trim: true,
    };
    buildRoof(sink, waist, new Matrix4().makeTranslation(0, H1 + 0.22, zFront - 0.05));
    // 撐拱：柱頭斜撐到簷下
    for (const x of colXs) {
      add('woodDark', cb(0.08, 0.08, 0.95, 0.015), new Matrix4().makeTranslation(x, H1 - 0.05, zFront + 0.38).multiply(new Matrix4().makeRotationX(-0.75)), { tint: COL_TINT });
    }
  }

  // ─── 二樓正面：木格長窗（任何一樓形式皆可）；粉牆二樓在粉牆一樓時已由 buildWallFront 一併處理 ───
  if (spec.storeys === 2) {
    if (spec.upper === 'lattice') {
      buildUpperLattice(ctx, colXs, zFront - 0.06, eaveH);
    } else if (spec.ground === 'shop') {
      const openings: Opening[] = [];
      for (let i = 0; i < bays; i++) {
        const cx = (i + 0.5) * bayW;
        openings.push({ x0: cx - 0.55, x1: cx + 0.55, y0: H1 + 0.9, y1: H1 + 2.0 });
      }
      add('plaster', wallGeo(innerW, eaveH, FRONT_T, openings, H1 + 0.25), alongX(-innerW / 2, zFront - FRONT_T / 2, 1), { aux: plasterAux(g0 + H1 + 0.25, g0 + eaveH) });
      for (const o of openings) addWallWindow(ctx, o.x0 - innerW / 2, o.x1 - innerW / 2, o.y0, o.y1, zFront, rnd() < 0.6);
    }
  }

  // ─── 燈籠 ───
  if (spec.lanterns) {
    const underWaist = spec.storeys === 2 && spec.waistEave;
    const hangY = underWaist ? H1 + 0.3 : eaveH - 0.1;
    const hangZ = underWaist ? zFront + 0.62 : D / 2 + OVERHANG - 0.3;
    for (let i = 0; i < bays; i++) {
      if (rnd() < 0.2) continue;
      const x = -innerW / 2 + (i + 0.5) * bayW + (rnd() - 0.5) * 0.4;
      const c = addLantern(sink, x, hangY, hangZ, 0.22 + rnd() * 0.2, 0.9 + rnd() * 0.2);
      lights.push(c.applyMatrix4(m));
    }
  }

  const center = new Vector3(0, eaveH / 2, 0).applyMatrix4(m);
  const rotY = Math.atan2(m.elements[8] ?? 0, m.elements[10] ?? 1);
  return { lights, collider: { center, half: new Vector3(W / 2, eaveH / 2, D / 2 + 0.25), rotY }, eaveHeight: eaveH };
}

/** 馬頭牆：五段階梯（中間最高），每段牆頂有墨線、雙坡瓦帽，往下一階處有座頭與上翹鵲尾 */
function buildHorseGable(
  ctx: Ctx, roofSpec: RoofSpec,
  xc: number, sx: 1 | -1, eaveH: number, D: number, g0: number, groundShade: VertexShade,
): void {
  const { sink, add, cb } = ctx;
  const run = roofSpec.run;
  const zEnd = D / 2 + 0.25;
  const b1 = 0.8;
  const b2 = (D / 2) * 0.6;
  const hAt = (z: number): number => eaveH + roofHeightAt(roofSpec, Math.abs(z) / run) + 0.62;
  const tiers = [
    { z0: -zEnd, z1: -b2, top: hAt(b2) },
    { z0: -b2, z1: -b1, top: hAt(b1) },
    { z0: -b1, z1: b1, top: hAt(0) },
    { z0: b1, z1: b2, top: hAt(b1) },
    { z0: b2, z1: zEnd, top: hAt(b2) },
  ];
  for (const [ti, tier] of tiers.entries()) {
    const len = tier.z1 - tier.z0;
    const wm = sx > 0 ? alongZ(xc, tier.z1, 1) : alongZ(xc, tier.z0, -1);
    add('plaster', wallGeo(len, tier.top, WALL_T, [], PLINTH), wm, { aux: plasterAux(g0 + PLINTH, g0 + tier.top) });
    add('stone', box(len, PLINTH, WALL_T + 0.04), wm.clone().multiply(new Matrix4().makeTranslation(len / 2, PLINTH / 2, 0)), { shade: groundShade });
    // 墨線：瓦帽下的深灰色帶
    add('plaster', box(len + 0.02, 0.2, WALL_T + 0.05), wm.clone().multiply(new Matrix4().makeTranslation(len / 2, tier.top - 0.1, 0)), { tint: [0.22, 0.22, 0.23] });
    // 瓦帽：沿牆的雙坡小屋面
    // 牆帽在 6–9m 高處、只有 0.3m 寬：以法線模擬瓦壟即可
    const cap: RoofSpec = {
      length: len + 0.04, run: 0.3, rise: 0.12, sides: 2, detail: 'flat', overhang: 0,
      ridge: false, gableOverhang: 0, ridgeCurl: false, trim: false,
    };
    const capM = new Matrix4().makeTranslation(xc, tier.top + 0.02, (tier.z0 + tier.z1) / 2).multiply(new Matrix4().makeRotationY(Math.PI / 2));
    buildRoof(sink, cap, capM);
    add('ridge', withConstUV(cb(len + 0.04, 0.1, 0.12, 0.03), 0.03, 0.1), capM.clone().multiply(new Matrix4().makeTranslation(0, 0.15, 0)));
    // 座頭：往下一階的一端（中間階兩端都有）
    const ends = ti === 2 ? [tier.z0, tier.z1] : ti < 2 ? [tier.z0] : [tier.z1];
    for (const ze of ends) {
      const out = ze > 0 ? 1 : -1;
      add('roof', withConstUV(cb(WALL_T + 0.16, 0.3, 0.5, 0.04)), new Matrix4().makeTranslation(xc, tier.top + 0.17, ze - out * 0.18));
      const tail = new Matrix4().makeTranslation(xc, tier.top + 0.36, ze + out * 0.02).multiply(new Matrix4().makeRotationX(-out * 0.55));
      add('roof', withConstUV(cb(WALL_T + 0.1, 0.1, 0.42, 0.03)), tail);
    }
  }
}

/** 粉牆正面：一樓石庫門與小窗；兩層且二樓為粉牆時一併開二樓窗 */
function buildWallFront(
  ctx: Ctx, spec: HouseSpec,
  innerW: number, bayW: number, bays: number, D: number, eaveH: number, g0: number, groundShade: VertexShade,
): void {
  const { add, cb, rnd } = ctx;
  const doorW = 1.3;
  const doorH = 2.35;
  const openings: Opening[] = [{ x0: innerW / 2 - doorW / 2, x1: innerW / 2 + doorW / 2, y0: PLINTH, y1: doorH }];
  const windows: Opening[] = [];
  if (innerW > 5) {
    windows.push({ x0: innerW * 0.15, x1: innerW * 0.15 + 0.9, y0: 1.35, y1: 2.3 });
    windows.push({ x0: innerW * 0.85 - 0.9, x1: innerW * 0.85, y0: 1.35, y1: 2.3 });
  }
  const twoWall = spec.storeys === 2 && spec.upper === 'wall';
  if (twoWall) {
    for (let i = 0; i < bays; i++) {
      const cx = (i + 0.5) * bayW;
      windows.push({ x0: cx - 0.5, x1: cx + 0.5, y0: H1 + 0.8, y1: H1 + 1.85 });
    }
  }
  const topY = twoWall ? eaveH : spec.storeys === 2 ? H1 + 0.3 : eaveH;
  const zw = D / 2 - FRONT_T / 2;
  add('plaster', wallGeo(innerW, topY, FRONT_T, [...openings, ...windows], PLINTH), alongX(-innerW / 2, zw, 1), { aux: plasterAux(g0 + PLINTH, g0 + topY) });
  add('stone', box(innerW, PLINTH, FRONT_T + 0.04), new Matrix4().makeTranslation(0, PLINTH / 2, zw), { shade: groundShade });
  // 石庫門：石框 + 黑漆雙扇門 + 門環
  const dz = D / 2 + 0.02;
  for (const s of [-1, 1]) {
    add('stone', cb(0.22, doorH - PLINTH + 0.05, 0.3, 0.02), new Matrix4().makeTranslation(s * (doorW / 2 + 0.05), (doorH + PLINTH) / 2, dz - 0.08));
    add('woodDark', cb(doorW / 2 - 0.02, doorH - PLINTH - 0.05, 0.06, 0.01), new Matrix4().makeTranslation((s * doorW) / 4, (doorH + PLINTH) / 2, D / 2 - 0.16), { tint: [0.18, 0.16, 0.15] });
    add('iron', cylinder(0.04, 0.04, 0.02, 10), new Matrix4().makeTranslation(s * 0.12, 1.4, D / 2 - 0.12).multiply(new Matrix4().makeRotationX(Math.PI / 2)));
  }
  add('stone', cb(doorW + 0.6, 0.3, 0.34, 0.03), new Matrix4().makeTranslation(0, doorH + 0.15, dz - 0.08));
  add('stone', cb(doorW + 0.5, 0.16, 0.5, 0.02), new Matrix4().makeTranslation(0, 0.08, dz + 0.05), { shade: groundShade });
  for (const o of windows) addWallWindow(ctx, o.x0 - innerW / 2, o.x1 - innerW / 2, o.y0, o.y1, D / 2, rnd() < 0.55);
}

/** 粉牆上的窗：內縮窗格、木框、上方小瓦罩與墨線 */
function addWallWindow(ctx: Ctx, x0: number, x1: number, y0: number, y1: number, zFace: number, lit: boolean): void {
  const { sink, add, cb } = ctx;
  const w = x1 - x0;
  const h = y1 - y0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const zi = zFace - 0.1;
  add('lattice', quadPts(new Vector3(x0, y0, zi), new Vector3(x1, y0, zi), new Vector3(x1, y1, zi), new Vector3(x0, y1, zi)), new Matrix4(), latticeGlow(lit));
  const f = 0.07;
  add('woodDark', cb(w + f * 2, f, 0.1, 0.012), new Matrix4().makeTranslation(cx, y1 + f / 2, zFace - 0.03), { tint: COL_TINT });
  add('woodDark', cb(w + f * 2, f, 0.12, 0.012), new Matrix4().makeTranslation(cx, y0 - f / 2, zFace - 0.02), { tint: COL_TINT });
  add('woodDark', cb(f, h, 0.1, 0.012), new Matrix4().makeTranslation(x0 - f / 2, cy, zFace - 0.03), { tint: COL_TINT });
  add('woodDark', cb(f, h, 0.1, 0.012), new Matrix4().makeTranslation(x1 + f / 2, cy, zFace - 0.03), { tint: COL_TINT });
  // 窗罩：小單坡瓦簷
  const hood: RoofSpec = {
    length: w + 0.5, run: 0.36, rise: 0.16, sides: 1, detail: 'flat', overhang: 0.36, ridge: false, gableOverhang: 0, ridgeCurl: false, trim: false,
  };
  buildRoof(sink, hood, new Matrix4().makeTranslation(cx, y1 + 0.12, zFace));
  add('plaster', box(w + 0.5, 0.12, 0.1), new Matrix4().makeTranslation(cx, y1 + 0.16, zFace + 0.02), { tint: [0.24, 0.24, 0.25] });
}

/** 一樓店面：台階、柱礎、柱、額枋、門檻、排門板（部分卸下露出店內）、橫披窗 */
function buildShopfront(ctx: Ctx, colXs: number[], zFront: number, groundShade: VertexShade, D: number): void {
  const { add, cb, rnd } = ctx;
  const totalW = (colXs[colXs.length - 1] ?? 0) - (colXs[0] ?? 0);
  add('stone', cb(totalW + 0.4, 0.16, 0.7, 0.02), new Matrix4().makeTranslation(0, 0.08, zFront + 0.12), { shade: groundShade });
  for (const x of colXs) {
    add('stone', lathe([[0.13, 0], [0.17, 0.03], [0.18, 0.09], [0.15, 0.17], [0.12, 0.19]], 14), new Matrix4().makeTranslation(x, 0.16, zFront), { shade: groundShade });
    add('woodDark', cylinder(0.11, 0.1, H1 - 0.35, 12, false), new Matrix4().makeTranslation(x, 0.35, zFront), { tint: COL_TINT });
  }
  add('woodDark', cb(totalW + 0.3, 0.3, 0.2, 0.025), new Matrix4().makeTranslation(0, H1 - 0.2, zFront), { tint: COL_TINT });
  add('woodDark', cb(totalW + 0.3, 0.12, 0.16, 0.02), new Matrix4().makeTranslation(0, H1 - 0.85, zFront), { tint: COL_TINT });

  const doorTop = H1 - 0.91;
  const panelZ = zFront - 0.06;
  for (let i = 0; i + 1 < colXs.length; i++) {
    const xa = (colXs[i] ?? 0) + 0.11;
    const xb = (colXs[i + 1] ?? 0) - 0.11;
    const cx = (xa + xb) / 2;
    const w = xb - xa;
    add('woodDark', cb(w, 0.14, 0.14, 0.02), new Matrix4().makeTranslation(cx, 0.23, panelZ), { tint: COL_TINT });
    const lit = rnd() < 0.7;
    add('lattice', quadPts(new Vector3(xa, doorTop + 0.1, panelZ - 0.02), new Vector3(xb, doorTop + 0.1, panelZ - 0.02), new Vector3(xb, H1 - 0.35, panelZ - 0.02), new Vector3(xa, H1 - 0.35, panelZ - 0.02)), new Matrix4(), latticeGlow(lit));
    // 排門板：第二間必開，其餘隨機卸下，露出店內
    const open = i === 1 || (i > 1 && rnd() < 0.45);
    const panels = Math.max(3, Math.round(w / 0.3));
    const pw = w / panels;
    for (let p = 0; p < panels; p++) {
      if (open && p >= 1 && p < panels - 1) continue;
      const tint: [number, number, number] = [0.85 + rnd() * 0.15, 0.82 + rnd() * 0.12, 0.78 + rnd() * 0.12];
      add('woodWeathered', cb(pw - 0.012, doorTop - 0.3, 0.045, 0.012), new Matrix4().makeTranslation(xa + (p + 0.5) * pw, (doorTop + 0.3) / 2 + 0.01, panelZ), { tint });
    }
    if (open) buildInterior(ctx, xa + pw, xb - pw, panelZ - 0.05, doorTop, D);
  }
}

/** 店內：暖光盒子（不受光照的 HDR 色，靠後牆上方最亮）＋櫃台、貨架、酒罈剪影 */
function buildInterior(ctx: Ctx, x0: number, x1: number, zOpen: number, top: number, D: number): void {
  const { add, cb, rnd } = ctx;
  const depth = Math.min(2.6, D - 1.2);
  const zb = zOpen - depth;
  const cx = (x0 + x1) / 2;
  const P = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
  const g = new GeoData();
  g.append(quadPts(P(x0, 0.3, zb), P(x1, 0.3, zb), P(x1, top, zb), P(x0, top, zb)));
  g.append(quadPts(P(x0, 0.3, zOpen), P(x0, 0.3, zb), P(x0, top, zb), P(x0, top, zOpen)));
  g.append(quadPts(P(x1, 0.3, zb), P(x1, 0.3, zOpen), P(x1, top, zOpen), P(x1, top, zb)));
  g.append(quadPts(P(x0, top, zb), P(x1, top, zb), P(x1, top, zOpen), P(x0, top, zOpen)));
  g.append(quadPts(P(x0, 0.3, zOpen), P(x1, 0.3, zOpen), P(x1, 0.3, zb), P(x0, 0.3, zb)));
  add('glow', g, new Matrix4(), {
    tint: [1.35, 0.78, 0.4],
    localShade: (_x, y, z) => {
      const d = Math.hypot((y - top) * 0.8, (z - zb) * 0.7);
      return 0.35 + 0.75 / (1 + d * d * 0.35);
    },
  });
  add('woodDark', cb(Math.max(0.8, (x1 - x0) * 0.55), 0.95, 0.5, 0.02), new Matrix4().makeTranslation(cx + (rnd() - 0.5) * 0.3, 0.775, zOpen - depth * 0.45), { tint: [0.5, 0.36, 0.28] });
  const jar = lathe([[0.03, 0], [0.09, 0.04], [0.1, 0.12], [0.06, 0.2], [0.045, 0.24], [0.05, 0.26]], 10);
  for (const sy of [1.1, 1.75, 2.3]) {
    if (sy > top - 0.2) continue;
    add('woodDark', box(x1 - x0 - 0.1, 0.05, 0.32), new Matrix4().makeTranslation(cx, sy, zb + 0.18), { tint: [0.45, 0.32, 0.25] });
    const n = Math.floor((x1 - x0) / 0.28);
    for (let k = 0; k < n; k++) {
      if (rnd() < 0.3) continue;
      const c = 0.25 + rnd() * 0.2;
      add('ceramic', jar, new Matrix4().makeTranslation(x0 + 0.2 + k * 0.28, sy + 0.025, zb + 0.18), { tint: [c * 1.2, c * 0.75, c * 0.5] });
    }
  }
}

/** 二樓木格長窗：柱、窗檻、裙板、窗扇（部分點燈）、上檻 */
function buildUpperLattice(ctx: Ctx, colXs: number[], z: number, eaveH: number): void {
  const { add, cb, rnd } = ctx;
  const y0 = H1 + 0.3;
  const sillTop = H1 + 1.05;
  const winTop = eaveH - 0.4;
  const totalW = (colXs[colXs.length - 1] ?? 0) - (colXs[0] ?? 0);
  for (const x of colXs) add('woodDark', cb(0.14, eaveH - y0, 0.16, 0.02), new Matrix4().makeTranslation(x, (eaveH + y0) / 2, z), { tint: COL_TINT });
  add('woodDark', cb(totalW, 0.12, 0.18, 0.02), new Matrix4().makeTranslation(0, sillTop, z + 0.01), { tint: COL_TINT });
  add('woodDark', cb(totalW, 0.4, 0.12, 0.02), new Matrix4().makeTranslation(0, eaveH - 0.2, z - 0.01), { tint: COL_TINT });
  for (let i = 0; i + 1 < colXs.length; i++) {
    const xa = (colXs[i] ?? 0) + 0.07;
    const xb = (colXs[i + 1] ?? 0) - 0.07;
    const w = xb - xa;
    add('woodDark', box(w, sillTop - y0 - 0.06, 0.05), new Matrix4().makeTranslation((xa + xb) / 2, (y0 + sillTop) / 2 - 0.03, z - 0.04), { tint: [0.5, 0.38, 0.3] });
    const leaves = Math.max(2, Math.round(w / 0.7));
    const lw = w / leaves;
    const lit = rnd() < 0.6;
    for (let k = 0; k < leaves; k++) {
      const la = xa + k * lw;
      const lb = la + lw;
      add('lattice', quadPts(new Vector3(la + 0.03, sillTop + 0.06, z - 0.03), new Vector3(lb - 0.03, sillTop + 0.06, z - 0.03), new Vector3(lb - 0.03, winTop, z - 0.03), new Vector3(la + 0.03, winTop, z - 0.03)), new Matrix4(), latticeGlow(lit));
      if (k > 0) add('woodDark', cb(0.06, winTop - sillTop, 0.07, 0.01), new Matrix4().makeTranslation(la, (winTop + sillTop) / 2, z), { tint: COL_TINT });
    }
  }
}
