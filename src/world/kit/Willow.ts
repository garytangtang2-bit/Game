import { Vector3 } from 'three';
import { mulberry32 } from '../Noise';
import { GeoData, type GeoSink } from './Geo';

/**
 * 垂柳：彎曲樹幹、數條上揚後下垂的主枝，主枝外段掛滿長短不一的柳條。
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
  const crownH = spec.height * 0.55;

  // ─── 樹幹：略呈 S 形，向水面傾斜 ───
  const top = B.clone().add(new Vector3(0, crownH, 0)).addScaledVector(lean, spec.lean);
  const mid = B.clone().add(new Vector3(0, crownH * 0.5, 0)).addScaledVector(lean, spec.lean * 0.15);
  const trunkPts = bezier(B.clone().add(new Vector3(0, -0.3, 0)), mid, top, 9);
  const r0 = 0.3;
  const trunkR = trunkPts.map((_, i) => {
    const t = i / (trunkPts.length - 1);
    // 根部外擴、往上漸細
    return r0 * (1 - 0.45 * t) * (1 + 0.5 * Math.max(0, 0.15 - t) / 0.15);
  });
  sink.add('bark', tube(trunkPts, trunkR, 10), null, { shade: (_x, y) => 0.55 + 0.45 * Math.min(1, Math.max(0, (y - B.y) / 2)) });

  // ─── 主枝：自樹頂放射，上揚後向外下彎 ───
  const branches: Vector3[][] = [];
  const nb = 6;
  for (let i = 0; i < nb; i++) {
    const a = spec.leanAngle + (i / nb) * Math.PI * 2 + (rnd() - 0.5) * 0.6;
    const out = new Vector3(Math.cos(a), 0, Math.sin(a));
    // 偏向傾斜方向的主枝較長（樹冠向水面伸展）
    const reach = (2.2 + rnd() * 1.4) * (1 + 0.35 * Math.max(0, out.dot(lean)));
    const start = top.clone().addScaledVector(out, 0.12).add(new Vector3(0, (rnd() - 0.5) * 0.4, 0));
    const ctrl = start.clone().addScaledVector(out, reach * 0.45).add(new Vector3(0, spec.height * 0.38, 0));
    const end = start.clone().addScaledVector(out, reach).add(new Vector3(0, spec.height * 0.22 + rnd() * 0.5, 0));
    const pts = bezier(start, ctrl, end, 7);
    branches.push(pts);
    const radii = pts.map((_, k) => 0.14 * (1 - (k / (pts.length - 1)) * 0.75));
    sink.add('bark', tube(pts, radii, 7), null);
  }

  // ─── 柳條 ───
  for (let i = 0; i < spec.strands; i++) {
    const br = branches[Math.floor(rnd() * branches.length)] ?? [];
    // 掛點：主枝外側 60%（越外側越多）
    const t = 0.4 + Math.sqrt(rnd()) * 0.6;
    const fi = t * (br.length - 1);
    const i0 = Math.floor(fi);
    const pa = br[i0] ?? top;
    const pb = br[Math.min(br.length - 1, i0 + 1)] ?? pa;
    const attach = pa.clone().lerp(pb, fi - i0).add(new Vector3((rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.5));
    const maxLen = Math.max(0.8, attach.y - spec.minY);
    const len = Math.min(maxLen, 1.8 + rnd() * 4.2);
    const phi = rnd() * Math.PI;
    const side = new Vector3(Math.cos(phi), 0, Math.sin(phi));
    const outward = attach.clone().sub(top).setY(0).normalize();
    const w = 0.2 + rnd() * 0.08;
    const segs = 6;
    const g = new GeoData();
    // 帶狀面：寬方向為 side，往下垂並微微外張
    const nrm = side.clone().cross(new Vector3(0, -1, 0)).normalize();
    for (let k = 0; k <= segs; k++) {
      const s = (k / segs) * len;
      const c = attach.clone().add(new Vector3(0, -s, 0)).addScaledVector(outward, 0.12 * s * (1 - s / (len * 2)));
      for (const sw of [-0.5, 0.5]) {
        const p = c.clone().addScaledVector(side, sw * w);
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
      // 樹冠內側的柳條較暗（互相遮蔽）
      shade: (x, _y, z) => {
        const d = Math.hypot(x - top.x, z - top.z);
        return 0.6 + 0.4 * Math.min(1, d / 3);
      },
      aux: (_x, y) => [ay - y, phase],
    });
  }
  return { trunkBase: B.clone(), trunkRadius: r0 + 0.05, trunkHeight: crownH };
}
