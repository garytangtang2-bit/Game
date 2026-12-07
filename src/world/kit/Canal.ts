import { Matrix4, Vector3 } from 'three';
import { mulberry32 } from '../Noise';
import { chamferBox, GeoData, lathe, quadPts, type GeoSink, type VertexShade } from './Geo';
import { WATER_LEVEL } from './KitMaterials';

/**
 * 河道構件：條石駁岸、壓頂石、河埠頭（下水台階）、纜船石、臨河石欄杆、青石板路面。
 * 世界座標：駁岸沿 Z 軸延伸；waterSide = 水在駁岸的 +X（1）或 −X（−1）側。
 */

/** 駁岸底（水下深處，避免從水面斜看時露出邊緣） */
const BANK_BOTTOM = WATER_LEVEL - 1.4;
const COPING_T = 0.2;

/** 近水處略暗（青苔、水漬），由材質 shader 再加濕痕 */
const bankShade: VertexShade = (_x, y) => 0.75 + 0.25 * Math.min(1, Math.max(0, (y - WATER_LEVEL) / 1.2));

export interface BankSpec {
  /** 駁岸牆面（臨水面）的 X 座標 */
  x: number;
  z0: number;
  z1: number;
  waterSide: 1 | -1;
  seed: number;
  /** 不鋪壓頂石的區段（例如橋台處），[z0, z1] */
  skip?: [number, number][];
}

/** 條石駁岸：一整片臨水牆面（貼圖本身即是條石砌法）＋ 逐塊排列的壓頂石 */
export function buildEmbankment(sink: GeoSink, spec: BankSpec): void {
  const rnd = mulberry32(spec.seed);
  const s = spec.waterSide;
  const top = -COPING_T;
  // 牆面：四點逆時針朝向水面（法線 = (p1−p0)×(p3−p0)，水在 +X 時須由 z1 往 z0 排）
  const zA = s > 0 ? spec.z1 : spec.z0;
  const zB = s > 0 ? spec.z0 : spec.z1;
  const face = quadPts(
    new Vector3(spec.x, BANK_BOTTOM, zA),
    new Vector3(spec.x, BANK_BOTTOM, zB),
    new Vector3(spec.x, top, zB),
    new Vector3(spec.x, top, zA),
  );
  sink.add('stone', face, null, { shade: bankShade });

  // 壓頂石：長短不一，微微高低錯落，外緣挑出牆面 6cm
  const skip = spec.skip ?? [];
  let z = spec.z0;
  while (z < spec.z1 - 0.05) {
    const len = Math.min(spec.z1 - z, 0.85 + rnd() * 0.65);
    const zc = z + len / 2;
    z += len;
    if (skip.some(([a, b]) => zc > a && zc < b)) continue;
    const w = 0.58;
    const m = new Matrix4()
      .makeTranslation(spec.x - s * (w / 2 - 0.06), -COPING_T / 2 + (rnd() - 0.5) * 0.012, zc)
      .multiply(new Matrix4().makeRotationY((rnd() - 0.5) * 0.012));
    const tone = 0.86 + rnd() * 0.22;
    sink.add('bluestone', chamferBox(w, COPING_T, len - 0.012, 0.025), m, { tint: [tone, tone, tone * 1.02] });
  }
}

/**
 * 河埠頭：貼著駁岸、沿岸方向往下的石階，底部一塊臨水平台。
 * along = 台階往下時沿 Z 的方向。回傳平台中心（供船隻停靠參考）。
 */
export function buildWaterSteps(sink: GeoSink, x: number, zTop: number, waterSide: 1 | -1, along: 1 | -1, seed: number): Vector3 {
  const rnd = mulberry32(seed);
  const s = waterSide;
  const width = 1.05;
  const landingY = WATER_LEVEL + 0.22;
  const rise = 0.17;
  const tread = 0.32;
  const n = Math.ceil((0 - landingY) / rise);
  const xc = x + s * (width / 2);
  for (let i = 0; i < n; i++) {
    const yTop = -i * rise - rise * 0.15;
    const zc = zTop + along * (i + 0.5) * tread;
    const h = yTop - (WATER_LEVEL - 0.6);
    const tone = 0.85 + rnd() * 0.2;
    sink.add('bluestone', chamferBox(width, h, tread + 0.02, 0.02), new Matrix4().makeTranslation(xc, yTop - h / 2, zc), { tint: [tone, tone, tone], shade: bankShade });
  }
  const zl = zTop + along * (n * tread + 0.75);
  const lh = landingY - (WATER_LEVEL - 0.6);
  sink.add('bluestone', chamferBox(width + 0.25, lh, 1.5, 0.025), new Matrix4().makeTranslation(x + s * ((width + 0.25) / 2), landingY - lh / 2, zl), { shade: bankShade });
  return new Vector3(x + s * (width + 0.25), landingY, zl);
}

/** 纜船石：嵌在駁岸上的石塊，中間一個鐵環 */
export function addMooringStone(sink: GeoSink, x: number, y: number, z: number, waterSide: 1 | -1): void {
  sink.add('bluestone', chamferBox(0.16, 0.3, 0.4, 0.03), new Matrix4().makeTranslation(x + waterSide * 0.06, y, z), { shade: bankShade });
  // 鐵環：以圓形剖面旋轉成環
  const ring: [number, number][] = [];
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    ring.push([0.075 + Math.cos(a) * 0.012, Math.sin(a) * 0.012]);
  }
  const m = new Matrix4().makeTranslation(x + waterSide * 0.15, y - 0.08, z).multiply(new Matrix4().makeRotationZ(Math.PI / 2));
  sink.add('iron', lathe(ring, 12), m);
}

export interface RailingSpec {
  /** 欄杆中線 X */
  x: number;
  z0: number;
  z1: number;
  /** 望柱間距（實際會微調使其整除） */
  bay: number;
}

/** 望柱的柱頭（蓮花苞） */
const POST_CAP = lathe([[0.095, 0], [0.11, 0.035], [0.1, 0.07], [0.07, 0.12], [0.035, 0.165], [0.0, 0.19]], 10);

/**
 * 臨河石欄杆：望柱、地栿、欄板、扶手、荷葉墩。高約 1m（足以擋住角色，不需要隱形牆）。
 * 回傳碰撞箱（中心與半尺寸）。
 */
export function buildRailing(sink: GeoSink, spec: RailingSpec): { center: Vector3; half: Vector3 } {
  const L = spec.z1 - spec.z0;
  const bays = Math.max(1, Math.round(L / spec.bay));
  const bw = L / bays;
  const tone = (i: number): [number, number, number] => {
    const t = 0.9 + ((i * 7919) % 13) / 13 * 0.16;
    return [t, t, t];
  };
  for (let i = 0; i <= bays; i++) {
    const z = spec.z0 + i * bw;
    sink.add('bluestone', chamferBox(0.21, 0.98, 0.21, 0.02), new Matrix4().makeTranslation(spec.x, 0.49, z), { tint: tone(i) });
    sink.add('bluestone', POST_CAP, new Matrix4().makeTranslation(spec.x, 0.98, z), { tint: tone(i) });
  }
  for (let i = 0; i < bays; i++) {
    const zc = spec.z0 + (i + 0.5) * bw;
    const len = bw - 0.21;
    const t = tone(i + 3);
    sink.add('bluestone', chamferBox(0.26, 0.12, len + 0.02, 0.02), new Matrix4().makeTranslation(spec.x, 0.06, zc), { tint: t });
    sink.add('bluestone', chamferBox(0.085, 0.46, len, 0.012), new Matrix4().makeTranslation(spec.x, 0.36, zc), { tint: t });
    // 欄板上的淺浮雕框（略凸出的邊框）
    for (const sx of [-1, 1]) {
      sink.add('bluestone', chamferBox(0.02, 0.36, len - 0.16, 0.006), new Matrix4().makeTranslation(spec.x + sx * 0.05, 0.36, zc), { tint: [t[0] * 1.05, t[1] * 1.05, t[2] * 1.05] });
    }
    sink.add('bluestone', chamferBox(0.11, 0.08, 0.16, 0.015), new Matrix4().makeTranslation(spec.x, 0.63, zc), { tint: t });
    sink.add('bluestone', chamferBox(0.14, 0.1, len + 0.04, 0.03), new Matrix4().makeTranslation(spec.x, 0.72, zc), { tint: t });
  }
  return { center: new Vector3(spec.x, 0.55, (spec.z0 + spec.z1) / 2), half: new Vector3(0.14, 0.55, L / 2 + 0.1) };
}

/**
 * 青石板路面：矩形區域，UV 以公尺計（材質貼圖本身是石板拼縫）。
 * 邊緣（靠牆、靠水）略暗，模擬積塵與濕氣。
 */
export function buildPaving(sink: GeoSink, x0: number, x1: number, z0: number, z1: number, slabAlong: 'x' | 'z' = 'x'): void {
  const g = new GeoData();
  // 石板貼圖的長邊沿 u；巷道的石板橫鋪（長邊垂直於行走方向）
  const uv = (x: number, z: number): [number, number] => (slabAlong === 'x' ? [x, -z] : [z, x]);
  const a = g.vertex(x0, 0, z1, 0, 1, 0, ...uv(x0, z1));
  const b = g.vertex(x1, 0, z1, 0, 1, 0, ...uv(x1, z1));
  const c = g.vertex(x1, 0, z0, 0, 1, 0, ...uv(x1, z0));
  const d = g.vertex(x0, 0, z0, 0, 1, 0, ...uv(x0, z0));
  g.quad(a, b, c, d);
  sink.add('paving', g, null);
}
