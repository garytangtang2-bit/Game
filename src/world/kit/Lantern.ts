import { Matrix4, Vector3 } from 'three';
import { cylinder, lathe, type GeoSink } from './Geo';

/** 燈籠竹骨數 */
const RIBS = 14;
/** 燈籠紙透光的 HDR 紅（> 1，交給 bloom 發光） */
const LANTERN_RED: [number, number, number] = [3.4, 0.62, 0.24];
/** 吊繩與流蘇：鐵件材質的底色很暗，乘上色調變成暗紅絲繩 */
const CORD: [number, number, number] = [2.1, 0.55, 0.45];
const TASSEL: [number, number, number] = [3.4, 0.9, 0.7];

/**
 * 紅燈籠：橢球燈身（竹骨起伏）、上下木蓋、流蘇、吊繩。
 * (x, top, z) 為吊點；回傳燈身中心（點光源位置）。
 */
export function addLantern(batch: GeoSink, x: number, top: number, z: number, cordLength: number, scale = 1): Vector3 {
  const r = 0.21 * scale;
  const h = 0.36 * scale;
  const cy = top - cordLength - 0.05 * scale - h / 2;
  // 燈身輪廓：上下收口的橢球
  const prof: [number, number][] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = -Math.PI / 2 + t * Math.PI;
    prof.push([Math.max(0.06 * scale, Math.cos(a) * r), Math.sin(a) * (h / 2)]);
  }
  const body = lathe(prof, 18, (ang) => 1 - 0.045 * (0.5 - 0.5 * Math.cos(RIBS * ang)));
  // 頂點色（燈身自身座標）：中段最亮、上下與竹骨處較暗（燈芯在中央，光透過紙）
  const localShade = (lx: number, ly: number, lz: number): number => {
    const dy = ly / (h / 2);
    const rib = 0.5 - 0.5 * Math.cos(RIBS * Math.atan2(lx, lz));
    return (1 - 0.62 * dy * dy) * (0.72 + 0.28 * rib);
  };
  // 燈身與店內暖光共用不受光照的 glow 材質，HDR 紅色寫在頂點色
  batch.add('glow', body, new Matrix4().makeTranslation(x, cy, z), { localShade, tint: LANTERN_RED });

  // 上下蓋（深色漆木）
  const cap = cylinder(0.085 * scale, 0.075 * scale, 0.05 * scale, 12, true);
  batch.add('woodDark', cap, new Matrix4().makeTranslation(x, cy + h / 2 - 0.01 * scale, z), { tint: [0.35, 0.14, 0.1] });
  batch.add('woodDark', cap, new Matrix4().makeTranslation(x, cy - h / 2 - 0.04 * scale, z), { tint: [0.35, 0.14, 0.1] });

  // 吊繩
  const cord = cylinder(0.006, 0.006, cordLength, 4, false);
  batch.add('iron', cord, new Matrix4().makeTranslation(x, cy + h / 2 + 0.04 * scale, z), { tint: CORD });

  // 流蘇：細繩 + 散開的穗
  const tasselTop = cy - h / 2 - 0.04 * scale;
  batch.add('iron', cylinder(0.005, 0.005, 0.08 * scale, 4, false), new Matrix4().makeTranslation(x, tasselTop - 0.08 * scale, z), { tint: CORD });
  const tassel = lathe([[0.004, -0.24 * scale], [0.035 * scale, -0.2 * scale], [0.028 * scale, -0.04 * scale], [0.012 * scale, 0]], 8);
  batch.add('iron', tassel, new Matrix4().makeTranslation(x, tasselTop - 0.08 * scale, z), { tint: TASSEL });
  return new Vector3(x, cy, z);
}
