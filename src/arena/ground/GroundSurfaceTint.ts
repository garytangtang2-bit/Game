import { BufferAttribute, Color, type Group, Mesh } from 'three';
import { islandEdgeRadius } from '../islandGeo';
import { curvedStonePathFactor } from './GroundPathField';

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// 陽光黃綠草地底色盤（對照目標圖：受光亮面約 #9bb04a、陰影暗面約 #4f6b2e，抗 ACES 與 N8AO 不發黑）
const COL_GRASS_SHADE = new Color('#527430');
const COL_GRASS_MID = new Color('#769b3c');
const COL_GRASS_BRIGHT = new Color('#9ab64a');
const COL_GRASS_WARM = new Color('#b8c958');
const COL_GRASS_COOL = new Color('#5e8840');
// 石路兩旁暖泥土與青苔過渡色
const COL_SHOULDER_DIRT = new Color('#927d5e');
const COL_SHOULDER_MOSS = new Color('#6e913a');
// 石板底下暖灰紫泥縫色
const COL_MORTAR_DARK = new Color('#5b526e');
const COL_MORTAR_LIGHT = new Color('#7a718c');
const COL_CLIFF_RIM = new Color('#8f8478');

/**
 * 重刷主浮空島頂面（islandTop）頂點色：
 * - 不修改 src/arena/terrain/** 與材質檔，零額外 draw call，完全保留彈坑變形與熔岩餘熱著色器
 * - 草地底色改為有自然色斑變化的深淺綠＋微暖黃綠（消除原本偏泥啡 #6b4816 的問題）
 * - 石路改對齊 curvedStonePathFactor，兩旁具柔和泥土＋青苔過渡帶
 */
export function applyGroundBaseTint(terrainGroup: Group): void {
  const topObj = terrainGroup.getObjectByName('islandTop');
  if (!(topObj instanceof Mesh)) return;
  const geo = topObj.geometry;
  if (geo.userData.t10bf1BaseTinted === true) return;

  const posAttr = geo.getAttribute('position');
  let colAttr = geo.getAttribute('color');
  if (!(posAttr instanceof BufferAttribute)) return;
  if (!(colAttr instanceof BufferAttribute)) {
    colAttr = new BufferAttribute(new Float32Array(posAttr.count * 3), 3);
    geo.setAttribute('color', colAttr);
  }

  const out = new Color();
  const mortar = new Color();
  const shoulder = new Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const r = Math.hypot(x, z);
    const edge = islandEdgeRadius(Math.atan2(z, x));
    const t = r / Math.max(1, edge);

    // 多尺度低／中頻草地色斑（黃綠、深綠、陰涼藍綠交替，遠看不再是一塊平綠色）
    const p1 = 0.5 + 0.5 * Math.sin(x * 0.13 + Math.cos(z * 0.11) * 1.6);
    const p2 = 0.5 + 0.5 * Math.cos(z * 0.19 - x * 0.12 + 0.7);
    const p3 = 0.5 + 0.5 * Math.sin((x + z) * 0.27 + Math.sin(x * 0.09) * 1.8);
    const micro = 0.5 + 0.5 * Math.sin(x * 0.65 - z * 0.58 + p1 * 2.1);

    out.copy(COL_GRASS_SHADE).lerp(COL_GRASS_MID, p1 * 0.72 + 0.18);
    out.lerp(COL_GRASS_BRIGHT, smoothstep(0.28, 0.84, p2) * 0.68);
    out.lerp(COL_GRASS_WARM, smoothstep(0.42, 0.92, p3 * 0.65 + smoothstep(-0.2, 1.4, y) * 0.35) * 0.46);
    out.lerp(COL_GRASS_COOL, smoothstep(0.66, 0.96, 1 - p1) * 0.24);
    out.multiplyScalar(0.95 + micro * 0.12);

    // 自然彎曲石路與路旁泥土過渡帶
    const pf = curvedStonePathFactor(x, z);
    if (pf > 0.01) {
      // 路緣泥土過渡帶（pf ∈ 0.02..0.44 達到峰值）
      const shoulderMask = smoothstep(0.02, 0.22, pf) * (1 - smoothstep(0.34, 0.62, pf));
      if (shoulderMask > 0.005) {
        shoulder.copy(COL_SHOULDER_DIRT).lerp(COL_SHOULDER_MOSS, 0.28 + p2 * 0.42);
        out.lerp(shoulder, shoulderMask * 0.72);
      }
      // 石板底下深暖灰紫石縫與縫隙青苔
      const stoneMask = smoothstep(0.26, 0.60, pf);
      if (stoneMask > 0.005) {
        const seam = 0.5 + 0.5 * Math.sin(x * 1.35 + Math.cos(z * 1.2) * 1.4);
        mortar.copy(COL_MORTAR_DARK).lerp(COL_MORTAR_LIGHT, seam * 0.65);
        mortar.lerp(COL_SHOULDER_MOSS, smoothstep(0.5, 0.9, p1) * 0.34);
        out.lerp(mortar, stoneMask * 0.92);
      }
    }

    // 懸崖外緣過渡至岩邊暖灰
    if (t > 0.80) {
      out.lerp(COL_CLIFF_RIM, smoothstep(0.80, 0.97, t) * 0.82);
    }

    colAttr.setXYZ(i, out.r, out.g, out.b);
  }

  colAttr.needsUpdate = true;
  geo.userData.t10bf1BaseTinted = true;
}
