import { Matrix4 } from 'three';
import { box, chamferBox, cylinder, withConstUV, TransformedSink, type GeoSink } from './Geo';
import { buildRoof } from './Roof';

/**
 * 巷口門樓：一段粉牆，中間一道關著的石庫門，牆頂雙坡瓦帽，門上一個小門罩。
 * 用來封住巷口與場地邊界（實體牆，不是隱形牆）。
 * 區域座標：牆沿 X、正面朝 +Z、地面 y=0；回傳牆的半尺寸（碰撞用）。
 */
export function buildGateWall(target: GeoSink, width: number, height: number, m: Matrix4, detail: 'geo' | 'flat'): { halfX: number; halfY: number; halfZ: number } {
  const sink = new TransformedSink(target, m);
  const T = 0.36;
  const g0 = m.elements[13] ?? 0;
  const dw = 1.5;
  const dh = 2.5;
  // 牆身分三塊（門洞左、右、上），門洞寬含石框
  const aux = (_x: number, wy: number): [number, number] => [wy - g0 - 0.45, g0 + height - wy];
  const hole = dw / 2 + 0.24;
  const side = width / 2 - hole;
  for (const s of [-1, 1]) {
    sink.add('plaster', box(side, height, T), new Matrix4().makeTranslation(s * (hole + side / 2), height / 2, 0), { aux });
  }
  const topH = height - (dh + 0.34);
  sink.add('plaster', box(hole * 2, topH, T), new Matrix4().makeTranslation(0, dh + 0.34 + topH / 2, 0), { aux });
  for (const s of [-1, 1]) {
    sink.add('stone', box(side + 0.02, 0.45, T + 0.04), new Matrix4().makeTranslation(s * (hole + side / 2), 0.225, 0));
  }
  // 門檻
  sink.add('bluestone', chamferBox(dw, 0.2, T, 0.02), new Matrix4().makeTranslation(0, 0.1, 0));
  // 牆頂墨線與瓦帽
  sink.add('plaster', box(width + 0.02, 0.18, T + 0.04), new Matrix4().makeTranslation(0, height - 0.09, 0), { tint: [0.22, 0.22, 0.23] });
  buildRoof(sink, {
    length: width + 0.1, run: 0.34, rise: 0.13, sides: 2, detail, overhang: 0, ridge: false, gableOverhang: 0, ridgeCurl: false, trim: false,
  }, new Matrix4().makeTranslation(0, height + 0.02, 0));
  sink.add('ridge', withConstUV(chamferBox(width + 0.1, 0.1, 0.12, 0.03), 0.03, 0.1), new Matrix4().makeTranslation(0, height + 0.17, 0));

  // 石庫門：石框、黑漆雙扇門、門環、門罩
  const zf = T / 2;
  for (const s of [-1, 1]) {
    sink.add('bluestone', chamferBox(0.24, dh, 0.42, 0.02), new Matrix4().makeTranslation(s * (dw / 2 + 0.12), dh / 2, 0));
    sink.add('woodDark', chamferBox(dw / 2 - 0.01, dh - 0.1, 0.07, 0.01), new Matrix4().makeTranslation((s * dw) / 4, dh / 2, 0), { tint: [0.16, 0.14, 0.13] });
    sink.add('iron', cylinder(0.05, 0.05, 0.02, 10), new Matrix4().makeTranslation(s * 0.14, 1.35, 0.05).multiply(new Matrix4().makeRotationX(Math.PI / 2)));
  }
  sink.add('bluestone', chamferBox(dw + 0.72, 0.34, 0.44, 0.03), new Matrix4().makeTranslation(0, dh + 0.17, 0));
  sink.add('bluestone', chamferBox(dw + 0.6, 0.16, 0.7, 0.02), new Matrix4().makeTranslation(0, 0.08, zf + 0.1));
  buildRoof(sink, {
    length: dw + 1.2, run: 0.62, rise: 0.26, sides: 1, detail, overhang: 0.62, ridge: false, gableOverhang: 0, ridgeCurl: false, trim: true,
  }, new Matrix4().makeTranslation(0, dh + 0.62, zf));
  return { halfX: width / 2, halfY: height / 2 + 0.3, halfZ: T / 2 + 0.05 };
}
