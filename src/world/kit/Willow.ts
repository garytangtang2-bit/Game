import { Vector3 } from 'three';
import { mulberry32 } from '../Noise';
import { GeoData, type GeoSink } from './Geo';

/**
 * 垂柳：粗短樹幹分出主幹與細枝，撐起半球形樹冠，整個樹冠垂下長短不一的柳條。
 * 柳條是窄長的帶狀面（alphaTest 貼圖），隨機朝向，從遠處看形成一片垂簾；
 * 每條柳條的頂點帶 aux（距掛點距離、相位），由材質 shader 做風動。
 */
export interface WillowSpec {
  /** 樹幹基部（世界座標） */
  base: Vector3;
  /** 樹幹傾斜方向（弧度，0 = +X） */
  leanAngle: number;
  /** 傾斜量（樹頂水平偏移，公尺） */
  lean: number;
  height: number;
  strands: number;
  seed: number;
  /** 柳條最低可垂到的高度（世界 y），避免穿過地面或水面 */
  minY: number;
}

export interface WillowResult {
  trunkBase: Vector3;
  trunkRadius: number;
  trunkHeight: number;
}

/**
 * 沿折線建立圓管（樹幹、枝條）。radii 與 points 一一對應。
 * 以平行移動標架避免扭轉；UV：u = 圓周公尺，v = 沿長度公尺。
 */
function tube(points: Vector3[], radii: number[], seg: number): GeoData {
  const g = new GeoData();
  const n = points.length;
  let prevNormal = new Vector3(1, 0, 0);
  let acc = 0;
  const rings: number[][] = [];
  for (let i = 0; i < n; i++) {
    const p = points[i] ?? new Vector3();
    const a = points[Math.max(0, i - 1)] ?? p;
    const b = points[Math.min(n - 1, i + 1)] ?? p;
    const t = b.clone().sub(a).normalize();
    // 平行移動：把上一圈的法線投影到新切線的垂直面
    const nrm = prevNormal.clone().addScaledVector(t, -prevNormal.dot(t));
    if (nrm.lengthSq() < 1e-6) nrm.set(0, 0, 1).addScaledVector(t, -t.z);
    nrm.normalize();
    prevNormal = nrm;
    const bin = t.clone().cross(nrm).normalize();
    if (i > 0) acc += p.distanceTo(points[i - 1] ?? p);
    const r = radii[i] ?? 0.1;
    const ring: number[] = [];
    for (let k = 0; k <= seg; k++) {
      const ang = (k / seg) * Math.PI * 2;
      const dir = nrm.clone().multiplyScalar(Math.cos(ang)).addScaledVector(bin, Math.sin(ang));
      const q = p.clone().addScaledVector(dir, r);
      ring.push(g.vertex(q.x, q.y, q.z, dir.x, dir.y, dir.z, ang * 0.25, acc));
    }
    rings.push(ring);
  }
  for (let i = 0; i + 1 < rings.length; i++) {
    const r0 = rings[i] ?? [];
    const r1 = rings[i + 1] ?? [];
    for (let k = 0; k < seg; k++) g.quad(r0[k] ?? 0, r1[k] ?? 0, r1[k + 1] ?? 0, r0[k + 1] ?? 0);
  }
  return g;
}

/** 二次貝茲取樣 */
function bezier(a: Vector3, c: Vector3, b: Vector3, n: number): Vector3[] {
  const out: Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push(new Vector3(
      u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      u * u * a.y + 2 * u * t * c.y + t * t * b.y,
      u * u * a.z + 2 * u * t * c.z + t * t * b.z,
    ));
  }
  return out;
}

export function buildWillow(sink: GeoSink, spec: WillowSpec): WillowResult {
  const rnd = mulberry32(spec.seed);
  const B = spec.base;
  const lean = new Vector3(Math.cos(spec.leanAngle), 0, Math.sin(spec.leanAngle));
  // 垂柳的樹形：粗短樹幹在約 2/5 樹高處分成數條主幹，主幹再分出許多細枝，
  // 細枝上揚撐出一個半球形樹冠，柳條從整個樹冠（不只枝梢）垂下，形成一整片垂簾。
  const trunkH = spec.height * 0.38;

  // ─── 樹幹：略呈 S 形，向水面傾斜 ───
  const top = B.clone().add(new Vector3(0, trunkH, 0)).addScaledVector(lean, spec.lean * 0.55);
  const mid = B.clone().add(new Vector3(0, trunkH * 0.5, 0)).addScaledVector(lean, spec.lean * 0.1);
  const trunkPts = bezier(B.clone().add(new Vector3(0, -0.3, 0)), mid, top, 8);
  const r0 = 0.34;
  const trunkR = trunkPts.map((_, i) => {
    const t = i / (trunkPts.length - 1);
    // 根部外擴、往上漸細
    return r0 * (1 - 0.35 * t) * (1 + 0.55 * Math.max(0, 0.15 - t) / 0.15);
  });
  sink.add('bark', tube(trunkPts, trunkR, 10), null, { shade: (_x, y) => 0.55 + 0.45 * Math.min(1, Math.max(0, (y - B.y) / 2)) });

  // 樹冠：中心偏向水面，水平半徑大、垂直半徑小的半橢球
  const crown = top.clone().add(new Vector3(0, spec.height * 0.3, 0)).addScaledVector(lean, spec.lean * 0.45);
  const RH = spec.height * 0.46;
  const RV = spec.height * 0.3;
  const domePoint = (az: number, el: number): Vector3 =>
    crown.clone().add(new Vector3(Math.cos(az) * Math.cos(el) * RH, Math.sin(el) * RV, Math.sin(az) * Math.cos(el) * RH));

  // ─── 主幹（3–4 條）與細枝（每條主幹 4–5 條）───
  const twigs: Vector3[][] = [];
  const nLimb = 3 + Math.floor(rnd() * 2);
  for (let i = 0; i < nLimb; i++) {
    const az = spec.leanAngle + (i / nLimb) * Math.PI * 2 + (rnd() - 0.5) * 0.7;
    const out = new Vector3(Math.cos(az), 0, Math.sin(az));
    const limbEnd = top.clone().addScaledVector(out, RH * (0.32 + rnd() * 0.12)).add(new Vector3(0, spec.height * (0.2 + rnd() * 0.06), 0));
    const limbCtrl = top.clone().addScaledVector(out, RH * 0.08).add(new Vector3(0, spec.height * 0.14, 0));
    const limb = bezier(top.clone().addScaledVector(out, 0.06), limbCtrl, limbEnd, 5);
    sink.add('bark', tube(limb, limb.map((_, k) => 0.2 * (1 - (k / (limb.length - 1)) * 0.5)), 8), null);
    const nTwig = 4 + Math.floor(rnd() * 2);
    for (let j = 0; j < nTwig; j++) {
      // 細枝末端落在樹冠表面上（上半球），方位圍繞主幹方向散開
      const taz = az + (j / (nTwig - 1) - 0.5) * 1.9 + (rnd() - 0.5) * 0.3;
      const tel = 0.15 + rnd() * 0.75;
      const tip = domePoint(taz, tel);
      const from = limb[Math.max(2, limb.length - 1 - Math.floor(rnd() * 2))] ?? limbEnd;
      // 控制點抬高：細枝先上揚，再向外彎到樹冠表面
      const ctrl = from.clone().lerp(tip, 0.4).add(new Vector3(0, RV * 0.45, 0));
      const twig = bezier(from, ctrl, tip, 5);
      twigs.push(twig);
      sink.add('bark', tube(twig, twig.map((_, k) => 0.075 * (1 - (k / (twig.length - 1)) * 0.75)), 5), null);
    }
  }

  // ─── 柳條：沿每條細枝全長掛（越外側越密），加上散佈在樹冠表面的掛點 ───
  const strand = (attach: Vector3, len: number): void => {
    const phi = rnd() * Math.PI;
    const side = new Vector3(Math.cos(phi), 0, Math.sin(phi));
    const outward = attach.clone().sub(crown).setY(0);
    if (outward.lengthSq() < 1e-4) outward.copy(lean);
    outward.normalize();
    const w = 0.24 + rnd() * 0.14;
    const segs = 6;
    const g = new GeoData();
    // 帶狀面：寬方向為 side；先向外拱出一點再垂直落下（柳條的弧線）
    const nrm = side.clone().cross(new Vector3(0, -1, 0)).normalize();
    for (let k = 0; k <= segs; k++) {
      const f = k / segs;
      const s = f * len;
      const bulge = 0.35 * Math.sin(Math.min(1, f * 2.2) * Math.PI * 0.5) * (1 - f * 0.4);
      const c = attach.clone().add(new Vector3(0, -s, 0)).addScaledVector(outward, bulge);
      for (const sw of [-0.5, 0.5]) {
        const p = c.clone().addScaledVector(side, sw * w * (1 - f * 0.35));
        g.vertex(p.x, p.y, p.z, nrm.x, nrm.y, nrm.z, sw + 0.5, s);
      }
    }
    for (let k = 0; k < segs; k++) {
      const a = k * 2;
      g.quad(a, a + 1, a + 3, a + 2);
    }
    const hue = rnd();
    const tint: [number, number, number] = [0.85 + hue * 0.3, 0.95 + hue * 0.1, 0.7 + hue * 0.15];
    const phase = rnd();
    const ay = attach.y;
    sink.add('willow', g, null, {
      tint,
      // 樹冠內側、下半部的柳條較暗（互相遮蔽）
      shade: (x, y, z) => {
        const d = Math.hypot(x - crown.x, z - crown.z) / RH;
        const h = Math.min(1, Math.max(0, (y - B.y) / (crown.y - B.y)));
        return (0.45 + 0.4 * Math.min(1, d)) * (0.7 + 0.3 * h);
      },
      aux: (_x, y) => [ay - y, phase],
    });
  };
  const lengthFor = (attach: Vector3): number => {
    const maxLen = Math.max(0.8, attach.y - spec.minY - 0.15);
    // 外圍的柳條垂得最長（幾乎及地或及水），內側較短
    const outer = Math.min(1, Math.hypot(attach.x - crown.x, attach.z - crown.z) / RH);
    return Math.min(maxLen, (attach.y - B.y) * (0.45 + 0.45 * outer) + (rnd() - 0.5) * 1.2);
  };
  for (let i = 0; i < spec.strands; i++) {
    let attach: Vector3;
    if (i % 4 === 3) {
      // 四分之一掛在樹冠表面隨機位置，填滿細枝之間的空隙
      attach = domePoint(rnd() * Math.PI * 2, Math.asin(rnd() * 0.95));
    } else {
      const tw = twigs[Math.floor(rnd() * twigs.length)] ?? [];
      const t = 0.3 + Math.sqrt(rnd()) * 0.7;
      const fi = t * (tw.length - 1);
      const i0 = Math.floor(fi);
      const pa = tw[i0] ?? crown;
      const pb = tw[Math.min(tw.length - 1, i0 + 1)] ?? pa;
      attach = pa.clone().lerp(pb, fi - i0);
    }
    attach.add(new Vector3((rnd() - 0.5) * 0.45, (rnd() - 0.5) * 0.25, (rnd() - 0.5) * 0.45));
    strand(attach, Math.max(0.6, lengthFor(attach)));
  }
  return { trunkBase: B.clone(), trunkRadius: r0 + 0.05, trunkHeight: trunkH };
}
