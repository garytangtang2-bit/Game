import { Matrix4, Quaternion, Vector3 } from 'three';
import { mulberry32 } from '../Noise';
import { chamferBox, cylinder, gridSurface, lathe, slab, TransformedSink, type GeoSink, type VertexShade } from './Geo';
import { WATER_LEVEL } from './KitMaterials';

/**
 * 單孔石拱橋（江南常見的弧形券橋）。
 * 區域座標：橋身沿 X（跨河方向），x=0 為橋中；寬度沿 Z；路面 y=0；兩岸駁岸面在 x=±span/2。
 */
export interface BridgeSpec {
  /** 淨跨（兩岸駁岸面之間） */
  span: number;
  /** 橋面總寬（含欄板） */
  width: number;
  /** 券頂（拱腹最高點）高出起拱線的高度 */
  rise: number;
  /** 橋頂路面高（相對街面） */
  crown: number;
  /** 橋頂平台半長 */
  platform: number;
  /** 引橋落地處距橋中的距離 */
  reach: number;
  steps: number;
  seed: number;
}

export interface OrientedBox {
  center: Vector3;
  half: Vector3;
  rotation: Quaternion;
}

export interface BridgeResult {
  colliders: OrientedBox[];
  /** 橋頂中心（世界座標） */
  top: Vector3;
}

const RING = 0.5; // 券石厚
const PARAPET_H = 0.55;
const PARAPET_T = 0.24;

export function buildBridge(target: GeoSink, spec: BridgeSpec, m: Matrix4): BridgeResult {
  const sink = new TransformedSink(target, m);
  const rnd = mulberry32(spec.seed);
  const S = spec.span;
  const W = spec.width;
  const y0 = WATER_LEVEL + 0.25; // 起拱線
  const h = spec.rise;
  // 弧形拱：由跨度與矢高求半徑與圓心
  const R = (S * S / 4 + h * h) / (2 * h);
  const cy = y0 + h - R;
  const th0 = Math.asin(S / 2 / R);
  const P = spec.platform;
  const L = spec.reach;
  const crown = spec.crown;
  /** 橋面高度（台階前緣連線）：中段平台、兩側直線坡 */
  const deck = (x: number): number => {
    const a = Math.abs(x);
    return a <= P ? crown : Math.max(0, crown * (L - a) / (L - P));
  };
  const underShade: VertexShade = (_x, y) => 0.5 + 0.5 * Math.min(1, Math.max(0, (y - y0) / 4));

  // ─── 拱腹 ───
  const barrel = gridSurface(28, 1, (s, t, out) => {
    const th = -th0 + s * 2 * th0;
    out.set(R * Math.sin(th), cy + R * Math.cos(th), -W / 2 + t * W);
    return [R * th, out.z];
  });
  sink.add('stone', barrel, null, { localShade: () => 0.5 });

  // ─── 兩側間壁（拱圈以上、橋面以下的牆）＋ 引橋側牆 ───
  const outline: [number, number][] = [];
  const nTop = 24;
  for (let i = 0; i <= nTop; i++) {
    const x = -L + (2 * L * i) / nTop;
    outline.push([x, deck(x)]);
  }
  // 確保轉折點精確
  outline.push([L, 0], [S / 2, 0], [S / 2, y0]);
  for (let i = 1; i < 24; i++) {
    const th = th0 - (2 * th0 * i) / 24;
    outline.push([R * Math.sin(th), cy + R * Math.cos(th)]);
  }
  outline.push([-S / 2, y0], [-S / 2, 0], [-L, 0]);
  const sortedTop = outline.slice(0, nTop + 1);
  const rest = outline.slice(nTop + 1);
  // 加入 ±P 兩個轉折點，讓牆頂與台階線完全吻合
  const topPts = [...sortedTop, [-P, crown] as [number, number], [P, crown] as [number, number]].sort((a, b) => a[0] - b[0]);
  // 去除重複點（兩端 (±L, 0) 在頂邊與底邊各出現一次），三角化才不會產生退化三角形
  const wallOutline: [number, number][] = [];
  for (const p of [...topPts.reverse(), ...rest.reverse()]) {
    const last = wallOutline[wallOutline.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-6 && Math.abs(last[1] - p[1]) < 1e-6) continue;
    wallOutline.push(p);
  }
  const first = wallOutline[0];
  const lastPt = wallOutline[wallOutline.length - 1];
  if (first && lastPt && Math.abs(first[0] - lastPt[0]) < 1e-6 && Math.abs(first[1] - lastPt[1]) < 1e-6) wallOutline.pop();
  const faceT = 0.36;
  for (const sz of [-1, 1]) {
    const zOuter = sz * W / 2;
    // slab 由 z=0 往 +z 加厚 faceT：放在 [zOuter − faceT, zOuter] 或 [zOuter, zOuter + faceT]
    const z0 = sz > 0 ? zOuter - faceT : zOuter;
    sink.add('stone', slab(wallOutline, faceT), new Matrix4().makeTranslation(0, 0, z0), { shade: underShade });
  }

  // ─── 券石（拱圈）：兩面各一圈，略凸出牆面，龍門石（券頂）較大 ───
  const nV = 27;
  for (const sz of [-1, 1]) {
    for (let i = 0; i < nV; i++) {
      const th = -th0 + ((i + 0.5) / nV) * 2 * th0;
      const keystone = i === (nV - 1) / 2;
      const chord = (2 * th0 * R) / nV - 0.012;
      const rad = RING * (keystone ? 1.18 : 1);
      const rc = R + rad / 2;
      const depth = keystone ? 0.42 : 0.34;
      const mm = new Matrix4()
        .makeTranslation(rc * Math.sin(th), cy + rc * Math.cos(th), sz * (W / 2 - depth / 2 + (keystone ? 0.07 : 0.04)))
        .multiply(new Matrix4().makeRotationZ(-th));
      const tone = 0.9 + rnd() * 0.18;
      sink.add('bluestone', chamferBox(chord, rad, depth, 0.025), mm, { tint: [tone, tone, tone], shade: underShade });
    }
  }

  // ─── 台階與橋頂平台 ───
  const inner = W - 2 * PARAPET_T + 0.04;
  const n = spec.steps;
  const rise = crown / n;
  const tread = (L - P) / n;
  sink.add('bluestone', chamferBox(2 * P + 0.02, 0.32, inner, 0.02), new Matrix4().makeTranslation(0, crown - 0.16, 0));
  for (const sx of [-1, 1]) {
    for (let i = 0; i < n - 1; i++) {
      const top = crown - (i + 1) * rise;
      const xc = sx * (P + (i + 0.5) * tread);
      const tone = 0.88 + rnd() * 0.2;
      sink.add('bluestone', chamferBox(tread + 0.03, 0.34, inner, 0.02), new Matrix4().makeTranslation(xc, top - 0.17, (rnd() - 0.5) * 0.02), { tint: [tone, tone, tone] });
    }
  }

  // ─── 欄板：沿橋面的實心石欄，頂上壓條，端部抱鼓石 ───
  for (const sz of [-1, 1]) {
    const zc = sz * (W / 2 - PARAPET_T / 2);
    const pts: [number, number][] = [];
    const xs = [-L, -P, P, L];
    for (const x of xs) pts.push([x, deck(x) + 0.02]);
    for (const x of [...xs].reverse()) pts.push([x, deck(x) + PARAPET_H]);
    sink.add('bluestone', slab(pts, PARAPET_T), new Matrix4().makeTranslation(0, 0, zc - PARAPET_T / 2), { tint: [0.92, 0.92, 0.92] });
    // 壓條：三段（兩坡與平台）
    const segs: [number, number][] = [[-L, -P], [-P, P], [P, L]];
    for (const [xa, xb] of segs) {
      const ya = deck(xa) + PARAPET_H;
      const yb = deck(xb) + PARAPET_H;
      const len = Math.hypot(xb - xa, yb - ya);
      const ang = Math.atan2(yb - ya, xb - xa);
      const mm = new Matrix4().makeTranslation((xa + xb) / 2, (ya + yb) / 2 + 0.05, zc).multiply(new Matrix4().makeRotationZ(ang));
      sink.add('bluestone', chamferBox(len + 0.06, 0.1, PARAPET_T + 0.08, 0.03), mm);
    }
    // 望柱：橋頂兩端
    for (const x of [-P, P]) {
      sink.add('bluestone', chamferBox(0.3, 0.9, 0.3, 0.03), new Matrix4().makeTranslation(x, crown + 0.45, zc));
      sink.add('bluestone', lathe([[0.13, 0], [0.15, 0.05], [0.12, 0.12], [0.07, 0.2], [0.0, 0.25]], 10), new Matrix4().makeTranslation(x, crown + 0.9, zc));
    }
    // 抱鼓石：引橋兩端
    for (const sx of [-1, 1]) {
      const x = sx * (L - 0.25);
      sink.add('bluestone', chamferBox(0.7, 0.3, 0.3, 0.03), new Matrix4().makeTranslation(x, 0.15, zc));
      const drum = cylinder(0.32, 0.32, 0.24, 18);
      const md = new Matrix4().makeTranslation(x - sx * 0.05, 0.62, zc - 0.12).multiply(new Matrix4().makeRotationX(Math.PI / 2));
      sink.add('bluestone', drum, md);
      sink.add('bluestone', chamferBox(0.5, 0.22, 0.26, 0.04), new Matrix4().makeTranslation(x + sx * 0.12, 0.38, zc));
    }
  }

  // ─── 碰撞：橋頂平台 + 兩側斜坡 + 欄板 ───
  const colliders: OrientedBox[] = [];
  const q = new Quaternion().setFromRotationMatrix(m);
  const toWorld = (c: Vector3, half: Vector3, rotZ: number): OrientedBox => ({
    center: c.clone().applyMatrix4(m),
    half,
    rotation: q.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rotZ)),
  });
  const thick = 0.3;
  // 斜坡頂面取台階前緣連線往下半級，讓腳底誤差平均分布
  const off = rise * 0.5;
  colliders.push(toWorld(new Vector3(0, crown - thick, 0), new Vector3(P, thick, inner / 2), 0));
  for (const sx of [-1, 1]) {
    const len = Math.hypot(L - P, crown);
    const ang = Math.atan2(crown, L - P) * -sx;
    const mid = new Vector3(sx * (P + L) / 2, crown / 2 - off, 0);
    // 斜坡頂面法線：(0,1,0) 繞 Z 轉 ang
    const nrm = new Vector3(-Math.sin(ang), Math.cos(ang), 0);
    colliders.push(toWorld(mid.clone().addScaledVector(nrm, -thick), new Vector3(len / 2 + 0.3, thick, inner / 2), ang));
    for (const sz of [-1, 1]) {
      const pc = new Vector3(sx * (P + L) / 2, crown / 2 + 0.5, sz * (W / 2 - PARAPET_T / 2));
      colliders.push(toWorld(pc, new Vector3(len / 2, 0.75, PARAPET_T / 2), ang));
    }
  }
  for (const sz of [-1, 1]) {
    colliders.push(toWorld(new Vector3(0, crown + 0.5, sz * (W / 2 - PARAPET_T / 2)), new Vector3(P + 0.15, 0.75, PARAPET_T / 2), 0));
  }
  return { colliders, top: new Vector3(0, crown, 0).applyMatrix4(m) };
}
