import { Matrix4, Quaternion, Vector3 } from 'three';
import layout from '../../data/signage.json';
import { mulberry32 } from '../Noise';
import { box, chamferBox, cylinder, GeoData, gridSurface, type GeoSink, type VertexAux } from './Geo';
import type { HouseFront } from './House';

/**
 * 招牌、酒旗、布篷、晾曬衣物、對聯（自製江南佈景）。
 * 貼圖由 tools/assets/build-signs.mjs 依 src/data/signage.json 烘焙成兩張圖集：
 *  - sign：匾額、豎招、石門額（顏色 + 法線 + ARM，金字有金屬感）
 *  - cloth：酒旗、對聯、福字、衣物、布篷（顏色 + alpha 輪廓，隨風擺動）
 * 所有函數的座標都在「立面座標」：x 沿立面（面向房屋由左到右）、y 向上、z 朝外，原點 = 正面牆線中點地面。
 * cloth 的 aux：x = 擺動權重（距固定邊的公尺數）、y = 相位（0..1）。
 */

type Rect = readonly [number, number, number, number];
interface Slot {
  id: string;
  rect: Rect;
}

const SIGN_S = layout.signAtlas;
const CLOTH_S = layout.clothAtlas;

function slot(list: readonly { id: string; rect: number[] }[], id: string): Slot {
  const s = list.find((e) => e.id === id);
  if (!s || s.rect.length !== 4) throw new Error(`signage.json 找不到 ${id}`);
  return { id, rect: [s.rect[0] ?? 0, s.rect[1] ?? 0, s.rect[2] ?? 0, s.rect[3] ?? 0] };
}
const rectOf = (r: number[]): Rect => [r[0] ?? 0, r[1] ?? 0, r[2] ?? 0, r[3] ?? 0];

/** 立面座標 → 世界的矩陣 */
export function frontMatrix(f: HouseFront): Matrix4 {
  const up = new Vector3(0, 1, 0);
  return new Matrix4().makeBasis(f.along, up, f.out).setPosition(f.origin);
}

/**
 * 貼圖集四邊形：p0 左下、p1 右下、p2 右上、p3 左上（由觀看者看）。
 * UV 直接是圖集座標（0..1，v 由圖頂往下），材質 tile = 1。
 */
function atlasQuad(p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3, r: Rect, S: number): GeoData {
  const g = new GeoData();
  const n = p1.clone().sub(p0).cross(p3.clone().sub(p0)).normalize();
  const u0 = r[0] / S;
  const u1 = (r[0] + r[2]) / S;
  const v0 = r[1] / S;
  const v1 = (r[1] + r[3]) / S;
  const a = g.vertex(p0.x, p0.y, p0.z, n.x, n.y, n.z, u0, v1);
  const b = g.vertex(p1.x, p1.y, p1.z, n.x, n.y, n.z, u1, v1);
  const c = g.vertex(p2.x, p2.y, p2.z, n.x, n.y, n.z, u1, v0);
  const d = g.vertex(p3.x, p3.y, p3.z, n.x, n.y, n.z, u0, v0);
  g.quad(a, b, c, d);
  return g;
}

/** 沿兩點的圓柱（竹竿）：cylinder 沿 +Y，轉到 a→b 方向 */
function rod(a: Vector3, b: Vector3, r0: number, r1: number, seg = 8): { g: GeoData; m: Matrix4 } {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize());
  return { g: cylinder(r0, r1, len, seg, true), m: new Matrix4().compose(a, q, new Vector3(1, 1, 1)) };
}

/** 竹子：舊竹偏灰黃；每 0.35m 一個竹節（稍粗的環） */
const BAMBOO: [number, number, number] = [0.92, 0.8, 0.52];
function bamboo(sink: GeoSink, m: Matrix4, a: Vector3, b: Vector3, r: number): void {
  const { g, m: rm } = rod(a, b, r, r * 0.85);
  sink.add('woodWeathered', g, m.clone().multiply(rm), { tint: BAMBOO });
  const len = a.distanceTo(b);
  for (let d = 0.35; d < len - 0.1; d += 0.35 + (d % 0.07)) {
    const p = a.clone().lerp(b, d / len);
    const nd = rod(p, p.clone().add(b.clone().sub(a).normalize().multiplyScalar(0.03)), r * 1.12, r * 1.12, 8);
    sink.add('woodWeathered', nd.g, m.clone().multiply(nd.m), { tint: [0.78, 0.66, 0.42] });
  }
}

const NO_SWAY: VertexAux = () => [0, 0];

// ───────────────────────── 匾額、豎招、門額 ─────────────────────────

/**
 * 橫匾：底板（深色木）+ 正面圖集；上緣往前傾 7°（老店匾額的掛法，從街上仰看較正）。
 * (cx, yBottom, z) 為匾額下緣中點；width 為寬（高 = 寬 / 4）。
 */
export function addPlaque(sink: GeoSink, f: Matrix4, id: string, cx: number, yBottom: number, z: number, width: number): void {
  const s = slot(layout.plaques, id);
  const h = width * (s.rect[3] / s.rect[2]);
  const lean = 0.12;
  const m = f.clone().multiply(new Matrix4().makeTranslation(cx, yBottom, z)).multiply(new Matrix4().makeRotationX(lean));
  // 底板（背面與側面看得到）
  sink.add('woodDark', chamferBox(width + 0.03, h + 0.03, 0.05, 0.01), m.clone().multiply(new Matrix4().makeTranslation(0, h / 2, 0)), { tint: [0.3, 0.22, 0.18] });
  const P = (x: number, y: number): Vector3 => new Vector3(x, y, 0.026);
  sink.add('sign', atlasQuad(P(-width / 2, 0), P(width / 2, 0), P(width / 2, h), P(-width / 2, h), s.rect, SIGN_S), m);
  // 兩個掛鉤
  for (const sx of [-1, 1]) sink.add('iron', box(0.03, 0.08, 0.03), m.clone().multiply(new Matrix4().makeTranslation(sx * width * 0.35, h + 0.03, -0.02)));
}

/** 石門額：嵌在門頭上方牆面的石刻橫額（不傾斜，略凸出牆面） */
export function addDoorInscription(sink: GeoSink, f: Matrix4, id: string, cx: number, yBottom: number, width: number): void {
  const s = slot(layout.plaques, id);
  const h = width * (s.rect[3] / s.rect[2]);
  const m = f.clone().multiply(new Matrix4().makeTranslation(cx, yBottom, 0));
  sink.add('stone', chamferBox(width + 0.08, h + 0.08, 0.06, 0.012), m.clone().multiply(new Matrix4().makeTranslation(0, h / 2, 0.03)));
  const P = (x: number, y: number): Vector3 => new Vector3(x, y, 0.063);
  sink.add('sign', atlasQuad(P(-width / 2, 0), P(width / 2, 0), P(width / 2, h), P(-width / 2, h), s.rect, SIGN_S), m);
}

/**
 * 豎招：從柱上伸出的木挑（附斜撐），招牌垂直於立面掛着，兩面都有字。
 * x：柱位；yArm：挑木高度；reach：挑出長度。招牌底不低於 1.9m（玩家走過不會撞頭）。
 */
export function addHangingBoard(sink: GeoSink, f: Matrix4, id: string, x: number, yArm: number, reach: number): void {
  const s = slot(layout.boards, id);
  const bw = 0.27;
  const bh = bw * (s.rect[3] / s.rect[2]);
  const zc = reach * 0.58;
  const top = yArm - 0.1;
  const m = f;
  // 挑木與斜撐
  sink.add('woodDark', chamferBox(0.07, 0.08, reach, 0.01), m.clone().multiply(new Matrix4().makeTranslation(x, yArm, reach / 2)), { tint: [0.45, 0.33, 0.26] });
  const brace = rod(new Vector3(x, yArm - 0.55, 0.02), new Vector3(x, yArm - 0.02, reach * 0.55), 0.025, 0.025, 6);
  sink.add('woodDark', brace.g, m.clone().multiply(brace.m), { tint: [0.45, 0.33, 0.26] });
  // 兩條短鐵鍊（以細桿代表）
  for (const dz of [-bw * 0.35, bw * 0.35]) sink.add('iron', box(0.012, 0.1, 0.012), m.clone().multiply(new Matrix4().makeTranslation(x, top + 0.05, zc + dz)));
  // 招牌板
  sink.add('woodDark', chamferBox(0.04, bh + 0.02, bw + 0.02, 0.008), m.clone().multiply(new Matrix4().makeTranslation(x, top - bh / 2, zc)), { tint: [0.28, 0.2, 0.16] });
  // 兩面：+x 面（由 +x 方向看，左 = 外 z 大）與 −x 面
  const y0 = top - bh;
  const xs = 0.021;
  sink.add('sign', atlasQuad(
    new Vector3(x + xs, y0, zc + bw / 2), new Vector3(x + xs, y0, zc - bw / 2), new Vector3(x + xs, top, zc - bw / 2), new Vector3(x + xs, top, zc + bw / 2), s.rect, SIGN_S,
  ), m);
  sink.add('sign', atlasQuad(
    new Vector3(x - xs, y0, zc - bw / 2), new Vector3(x - xs, y0, zc + bw / 2), new Vector3(x - xs, top, zc + bw / 2), new Vector3(x - xs, top, zc - bw / 2), s.rect, SIGN_S,
  ), m);
}

// ───────────────────────── 布料 ─────────────────────────

/**
 * 布面網格：在立面座標中由 pos(s, t) 決定形狀（s 0..1 左→右、t 0..1 上→下），UV 對應圖集 rect。
 * aux 由世界座標決定（擺動權重）。
 */
function clothSheet(sink: GeoSink, m: Matrix4, r: Rect, nu: number, nv: number, pos: (s: number, t: number, out: Vector3) => void, aux: VertexAux, shade = 1): void {
  const g = gridSurface(nu, nv, (s, t, out) => {
    pos(s, t, out);
    return [(r[0] + s * r[2]) / CLOTH_S, (r[1] + t * r[3]) / CLOTH_S];
  });
  sink.add('cloth', g, m, { aux, tint: [shade, shade, shade] });
}

/**
 * 酒旗竿：石夾桿 + 竹竿 + 頂端橫桿，旗面掛在橫桿下、左緣綁在竿上。
 * 旗面一律往 +x（從正面看往右）伸出，字才不會左右顛倒；所以竿要立在店面左端。
 * (x, z)：竿腳；回傳竿的中點（世界，供碰撞體）。
 */
export function addBannerPole(sink: GeoSink, f: Matrix4, id: string, x: number, z: number, height: number, seed: number): Vector3 {
  const s = slot(layout.banners, id);
  const rnd = mulberry32(seed);
  // 夾桿石
  sink.add('stone', chamferBox(0.34, 0.42, 0.26, 0.03), f.clone().multiply(new Matrix4().makeTranslation(x, 0.21, z)));
  bamboo(sink, f, new Vector3(x, 0, z), new Vector3(x + (rnd() - 0.5) * 0.06, height, z + (rnd() - 0.5) * 0.06), 0.045);
  const bw = 0.58;
  const bh = bw * (s.rect[3] / s.rect[2]);
  const yTop = height - 0.25;
  bamboo(sink, f, new Vector3(x, yTop + 0.03, z), new Vector3(x + bw + 0.12, yTop + 0.05, z), 0.022);
  const inv = f.clone().invert();
  clothSheet(sink, f, s.rect, 4, 12, (u, t, out) => {
    // 靜止時的布形：略往下垂、下緣微微向外飄
    const sag = Math.sin(t * Math.PI) * 0.02;
    out.set(x + 0.05 + u * bw, yTop - t * bh, z + sag + t * t * 0.08 * u);
  }, (wx, wy, wz) => {
    // 擺動權重：離竿越遠、離橫桿越遠越大（綁住的兩邊不動）
    const lp = new Vector3(wx, wy, wz).applyMatrix4(inv);
    return [Math.abs(lp.x - x) * (0.6 + (yTop - lp.y) * 0.35), 0.37];
  }, 0.82);
  return new Vector3(x, height / 2, z).applyMatrix4(f);
}

/**
 * 攤檔布篷：上緣釘在店面橫樑下、前緣兩根竹竿撐起，布面中間下垂。回傳兩根竿的位置。
 */
export function addAwning(sink: GeoSink, f: Matrix4, x0: number, x1: number, yWall: number, depth: number, yFront: number): Vector3[] {
  const r = rectOf(layout.awning.rect);
  const w = x1 - x0;
  const posts: Vector3[] = [];
  for (const x of [x0 + 0.08, x1 - 0.08]) {
    bamboo(sink, f, new Vector3(x, 0, depth), new Vector3(x, yFront + 0.04, depth), 0.035);
    posts.push(new Vector3(x, yFront / 2, depth).applyMatrix4(f));
  }
  bamboo(sink, f, new Vector3(x0, yFront + 0.02, depth), new Vector3(x1, yFront + 0.02, depth), 0.028);
  const inv = f.clone().invert();
  clothSheet(sink, f, r, 10, 5, (s, t, out) => {
    // t：牆 → 前緣；中間下垂（兩向的 sin 乘積）
    // 布有自重：牆邊與前緣橫竿兩條邊固定，中間下垂；左右兩側沒有支撐，垂得更多
    const sag = Math.sin(t * Math.PI) * (0.15 + 0.06 * (1 - Math.sin(s * Math.PI)));
    out.set(x0 + s * w, yWall + (yFront - yWall) * t - sag, 0.05 + t * (depth - 0.05));
  }, (wx, wy, wz) => {
    const lp = new Vector3(wx, wy, wz).applyMatrix4(inv);
    return [Math.sin(((lp.x - x0) / w) * Math.PI) * Math.sin((lp.z / depth) * Math.PI) * 0.9, 0.81];
  });
  // 前緣垂下的布邊（同一塊布的下緣色帶）
  // 前緣布邊：掛在橫竿上，下緣呈淺波浪
  clothSheet(sink, f, [r[0], r[1] + r[3] - 40, r[2], 40], 20, 2, (s, t, out) => {
    out.set(x0 + s * w, yFront - t * (0.2 + Math.sin(s * Math.PI * 9) * 0.025 * t), depth + 0.01 + t * 0.02);
  }, (wx, wy, wz) => {
    const lp = new Vector3(wx, wy, wz).applyMatrix4(inv);
    return [(yFront - lp.y) * 1.5, 0.2];
  });
  return posts;
}

/** 一件晾曬衣物：掛在竿上（上緣沿 a→b 方向），往下垂 */
type Garment = 'indigoA' | 'indigoB' | 'shirtBlue' | 'shirtWhite' | 'trousersDark' | 'trousersGrey' | 'towel' | 'redCloth';
const GARMENT_SIZE: Record<Garment, [number, number]> = {
  indigoA: [1.0, 1.0], indigoB: [0.95, 0.95], shirtBlue: [1.3, 1.3], shirtWhite: [1.25, 1.25],
  trousersDark: [0.55, 1.05], trousersGrey: [0.55, 1.0], towel: [0.4, 0.8], redCloth: [0.5, 0.95],
};

/**
 * 一件晾曬衣物：上緣沿竿（dir 為竿的方向，可帶坡度），中心在 p，布面往下垂、因重量略微鼓起。
 */
function hangGarment(sink: GeoSink, f: Matrix4, item: Garment, p: Vector3, dir: Vector3, phase: number): void {
  const s = slot(layout.laundry, item);
  const [gw, gh] = GARMENT_SIZE[item];
  const inv = f.clone().invert();
  const nrm = new Vector3().crossVectors(dir, new Vector3(0, 1, 0)).normalize();
  const bulgeSign = phase > 0.5 ? 1 : -1;
  clothSheet(sink, f, s.rect, 6, 6, (u, t, out) => {
    out.copy(p).addScaledVector(dir, (u - 0.5) * gw);
    out.y -= t * gh;
    out.addScaledVector(nrm, Math.sin(u * Math.PI) * t * 0.05 * bulgeSign);
  }, (wx, wy, wz) => {
    const lp = new Vector3(wx, wy, wz).applyMatrix4(inv);
    return [Math.max(0, p.y - lp.y) * 0.8, phase];
  });
}

/**
 * 窗口伸出的晾衣竹竿：一端架在窗台，另一端略往上翹（江南臨河人家最典型的景象）。
 * (x, y, z)：窗台處；dirX：竿往外伸時沿立面的偏斜（−1..1）。衣物由外端往內排。
 */
export function addWindowPole(sink: GeoSink, f: Matrix4, x: number, y: number, z: number, length: number, dirX: number, items: Garment[], seed: number): void {
  const rnd = mulberry32(seed);
  const a = new Vector3(x, y, z - 0.25);
  const dir = new Vector3(dirX * 0.35, 0.16, 1).normalize();
  bamboo(sink, f, a, a.clone().addScaledVector(dir, length), 0.028);
  let t = length * 0.94;
  for (const item of items) {
    const [gw] = GARMENT_SIZE[item];
    t -= gw / 2;
    if (t - gw / 2 < 0.45) break;
    hangGarment(sink, f, item, a.clone().addScaledVector(dir, t).setY(a.y + dir.y * t - 0.02), dir, rnd());
    t -= gw / 2 + 0.08;
  }
}

/**
 * 晾衣架：兩組交叉竹竿（X 形）撐起一根橫竿，橫竿上掛衣物。回傳碰撞用的中心與半寬。
 */
export function addLaundryRack(sink: GeoSink, f: Matrix4, x0: number, x1: number, z: number, height: number, items: Garment[], seed: number): { center: Vector3; half: Vector3 } {
  const rnd = mulberry32(seed);
  for (const x of [x0, x1]) {
    for (const s of [-1, 1]) bamboo(sink, f, new Vector3(x, 0, z + s * 0.45), new Vector3(x, height + 0.25, z - s * 0.1), 0.026);
  }
  const a = new Vector3(x0 - 0.15, height, z);
  const b = new Vector3(x1 + 0.15, height, z);
  bamboo(sink, f, a, b, 0.028);
  const dir = new Vector3(1, 0, 0);
  let t = x0 + 0.12;
  for (const item of items) {
    const [gw] = GARMENT_SIZE[item];
    if (t + gw > x1 - 0.08) break;
    hangGarment(sink, f, item, new Vector3(t + gw / 2, height - 0.02, z), dir, rnd());
    t += gw + 0.1 + rnd() * 0.1;
  }
  return { center: new Vector3((x0 + x1) / 2, height / 2, z).applyMatrix4(f), half: new Vector3((x1 - x0) / 2 + 0.2, height / 2, 0.45) };
}

/**
 * 對聯 + 橫批 + 門上福字：貼在石庫門兩側牆面與門楣上。上聯在右（面向門）、下聯在左。
 */
export function addCouplets(sink: GeoSink, f: Matrix4, pair: 'a' | 'b', doorW: number, doorH: number, lintelZ: number, doorZ: number): void {
  const c = layout.couplets.find((e) => e.id === pair);
  if (!c) throw new Error(`signage.json 找不到對聯 ${pair}`);
  const sw = 0.2;
  const sh = sw * ((c.rightRect[3] ?? 1) / (c.rightRect[2] ?? 1));
  const y0 = Math.max(0.6, doorH - sh - 0.05);
  const xo = doorW / 2 + 0.3;
  const z = 0.012;
  for (const [side, r] of [[1, rectOf(c.rightRect)], [-1, rectOf(c.leftRect)]] as const) {
    const x = side * xo;
    const P = (dx: number, y: number): Vector3 => new Vector3(x + dx, y, z);
    sink.add('cloth', atlasQuad(P(-sw / 2, y0), P(sw / 2, y0), P(sw / 2, y0 + sh), P(-sw / 2, y0 + sh), r, CLOTH_S), f, { aux: NO_SWAY });
  }
  const tw = 0.86;
  const th = tw * ((c.topRect[3] ?? 1) / (c.topRect[2] ?? 1));
  const ty = doorH + 0.15 - th / 2;
  const T = (x: number, y: number): Vector3 => new Vector3(x, y, lintelZ + 0.008);
  sink.add('cloth', atlasQuad(T(-tw / 2, ty), T(tw / 2, ty), T(tw / 2, ty + th), T(-tw / 2, ty + th), rectOf(c.topRect), CLOTH_S), f, { aux: NO_SWAY });
  const fr = rectOf(layout.fu.rect);
  const fs = 0.3;
  for (const sx of [-1, 1]) {
    const x = (sx * doorW) / 4;
    const F = (dx: number, y: number): Vector3 => new Vector3(x + dx, y, doorZ + 0.008);
    sink.add('cloth', atlasQuad(F(-fs / 2, 1.45), F(fs / 2, 1.45), F(fs / 2, 1.45 + fs), F(-fs / 2, 1.45 + fs), fr, CLOTH_S), f, { aux: NO_SWAY });
  }
}

export type { Garment };
