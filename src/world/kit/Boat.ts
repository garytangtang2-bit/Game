import { Matrix4, Vector3 } from 'three';
import { mulberry32 } from '../Noise';
import { chamferBox, gridSurface, TransformedSink, type AddOptions, type GeoSink } from './Geo';

/**
 * 所有構件都用 boatWood／mat 兩種材質：兩者共用同一個起伏 shader，整艘船才會一起浮動。
 *
 * 烏篷船（紹興一帶的小木船）：尖頭窄身、桐油黑船殼、中段兩三節竹篾篷、船尾長櫓。
 * 區域座標：船身沿 X（+X 為船頭），船寬沿 Z，y=0 為水線。
 */
export interface BoatSpec {
  length: number;
  beam: number;
  /** 篷的節數（0 = 無篷的貨船） */
  awnings: number;
  seed: number;
}

const FREEBOARD = 0.32;
const DEPTH = 0.55;

/** 船殼曲面：s 由船頭（0）到船尾（1），t 由左舷舷緣經龍骨到右舷舷緣 */
function hullPoint(spec: BoatSpec, s: number, t: number, inset: number, out: Vector3): void {
  const L = spec.length;
  const sinS = Math.sin(Math.PI * s);
  // 半寬：兩端收尖，中段飽滿
  const halfBeam = Math.max(0.03, (spec.beam / 2) * Math.pow(sinS, 0.55)) - inset;
  // 舷弧：兩端上翹（船頭更高）
  const end = Math.abs(2 * s - 1);
  const sheer = FREEBOARD + 0.28 * Math.pow(end, 3) + (s < 0.5 ? 0.06 * Math.pow(end, 4) : 0);
  const depth = DEPTH * (0.35 + 0.65 * Math.pow(sinS, 0.5)) - inset;
  const ang = Math.PI * t;
  out.set((0.5 - s) * L, sheer - Math.max(0, depth) * Math.pow(Math.sin(ang), 0.6), -Math.cos(ang) * Math.max(0.01, halfBeam));
}

export function buildBoat(target: GeoSink, spec: BoatSpec, m: Matrix4): void {
  const sink = new TransformedSink(target, m);
  const rnd = mulberry32(spec.seed);
  const center = new Vector3().setFromMatrixPosition(m);
  const aux = (): [number, number] => [center.x, center.z];
  const wood: AddOptions = { aux, tint: [0.75, 0.72, 0.7] };

  // 外殼（s 增加時 x 減少，故 t 反向才使 du×dv 朝外）
  const outer = gridSurface(28, 8, (s, t, p) => {
    hullPoint(spec, s, 1 - t, 0, p);
    return [s * spec.length, t * 1.6];
  });
  sink.add('boatWood', outer, null, wood);
  // 內殼（法線朝內），稍微內縮
  const inner = gridSurface(28, 8, (s, t, p) => {
    hullPoint(spec, s, t, 0.045, p);
    return [s * spec.length, t * 1.6];
  });
  sink.add('boatWood', inner, null, { aux, tint: [0.5, 0.45, 0.42] });
  // 舷緣：連接內外殼頂端的窄條
  for (const side of [0, 1]) {
    const rim = gridSurface(28, 1, (s, t, p) => {
      const a = new Vector3();
      const b = new Vector3();
      hullPoint(spec, s, side, 0, a);
      hullPoint(spec, s, side, 0.045, b);
      p.copy(side === 0 ? a.lerp(b, t) : b.lerp(a, t));
      p.y += 0.012;
      return [s * spec.length, t * 0.05];
    });
    sink.add('boatWood', rim, null, { aux, tint: [0.9, 0.85, 0.8] });
  }
  // 艙底板與橫樑（座板）
  const L = spec.length;
  sink.add('boatWood', chamferBox(L * 0.62, 0.04, spec.beam * 0.62, 0.01), new Matrix4().makeTranslation(0, FREEBOARD - DEPTH + 0.16, 0), { aux, tint: [0.55, 0.47, 0.4] });
  for (const x of [-0.32, -0.05, 0.22, 0.38]) {
    const p = new Vector3();
    hullPoint(spec, 0.5 - x, 0, 0.04, p);
    sink.add('boatWood', chamferBox(0.12, 0.05, Math.abs(p.z) * 2 + 0.04, 0.01), new Matrix4().makeTranslation(x * L, FREEBOARD - 0.04, 0), { aux });
  }

  // 竹篾篷：中段數節拱形篷，前後節略高可套疊
  const nA = spec.awnings;
  const span = L * 0.17;
  for (let k = 0; k < nA; k++) {
    const xc = (k - (nA - 1) / 2) * span * 0.96 - L * 0.02;
    const grow = 1 + (k === Math.floor(nA / 2) ? 0 : 0.05);
    const p = new Vector3();
    hullPoint(spec, 0.5 - xc / L, 0, 0, p);
    const half = Math.abs(p.z) * grow + 0.03;
    const archH = 0.72 * grow;
    const arch = gridSurface(6, 12, (s, t, q) => {
      const ang = Math.PI * t;
      q.set(xc - span / 2 + s * span, FREEBOARD + Math.sin(ang) * archH, -Math.cos(ang) * half);
      return [s * span, t * (Math.PI * half)];
    });
    sink.add('mat', arch, null, { aux, shade: (_x, y) => 0.75 + 0.25 * Math.min(1, (y - FREEBOARD) / archH) });
    // 篷邊竹骨
    for (const e of [-1, 1]) {
      const x = xc + e * span / 2;
      for (let i = 0; i < 12; i++) {
        const a0 = (Math.PI * i) / 12;
        const a1 = (Math.PI * (i + 1)) / 12;
        const y0 = FREEBOARD + Math.sin(a0) * archH;
        const y1 = FREEBOARD + Math.sin(a1) * archH;
        const z0 = -Math.cos(a0) * half;
        const z1 = -Math.cos(a1) * half;
        const len = Math.hypot(y1 - y0, z1 - z0);
        const rot = Math.atan2(y1 - y0, z1 - z0);
        sink.add('boatWood', chamferBox(0.035, 0.03, len + 0.01, 0.008), new Matrix4().makeTranslation(x, (y0 + y1) / 2, (z0 + z1) / 2).multiply(new Matrix4().makeRotationX(-rot)), { aux, tint: [0.22, 0.2, 0.18] });
      }
    }
  }

  // 船尾長櫓：斜插入水
  const oarLen = 3.2;
  const oarM = new Matrix4()
    .makeTranslation(-L * 0.5 - 0.6, FREEBOARD + 0.05, 0.25 + rnd() * 0.2)
    .multiply(new Matrix4().makeRotationY(0.25 + rnd() * 0.3))
    .multiply(new Matrix4().makeRotationZ(0.32));
  sink.add('boatWood', chamferBox(oarLen, 0.06, 0.07, 0.015), oarM, { aux, tint: [0.6, 0.52, 0.45] });
  sink.add('boatWood', chamferBox(0.7, 0.025, 0.16, 0.008), oarM.clone().multiply(new Matrix4().makeTranslation(-oarLen / 2 + 0.3, 0, 0)), { aux, tint: [0.6, 0.52, 0.45] });
}
