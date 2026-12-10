import { BufferAttribute, Color, type Group, Mesh } from 'three';
import { islandEdgeRadius } from '../islandGeo';
import { applyGroundDirtShader } from './GroundDirtShader';
import { curvedStonePathFactor } from './GroundPathField';

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// 陽光黃綠草地底色盤（維持原本 #806c2f 附近平均明度，同時增強大尺度色塊、苔蘚斑與草根陰影層次）
const COL_GRASS_SHADE = new Color('#466326');
const COL_GRASS_MID = new Color('#729438');
const COL_GRASS_BRIGHT = new Color('#9cb448');
const COL_GRASS_WARM = new Color('#b9c452');
const COL_GRASS_COOL = new Color('#4f7c3c');
/** GR1：草叢底下嘅草根暗綠（對齊 GroundMeadowField 草葉中段色） */
const COL_GRASS_UNDER = new Color('#5f8a2e');
// 三葉草與苔蘚斑塊色（略帶深翠／青苔冷綠，打破均一黃綠）
const COL_CLOVER_PATCH = new Color('#47783a');
const COL_MOSS_PATCH = new Color('#588434');
// 草叢底部根部陰影與草下泥土色斑（打破均一黃綠，帶自然腐殖土、低窪濕泥與踩踏泥徑）
const COL_ROOT_AO = new Color('#364d1d');
const COL_SOIL_LOAM = new Color('#6d583c');
const COL_SOIL_DAMP = new Color('#423626');
const COL_FOOTPATH_DIRT = new Color('#7f694b');
// 石路兩旁暖泥土與青苔過渡帶（路邊泥邊帶）
const COL_SHOULDER_DIRT = new Color('#766045');
const COL_SHOULDER_DARK = new Color('#524333');
const COL_SHOULDER_MOSS = new Color('#5d7e32');
// 石板底下深泥縫與暗線陰影色
const COL_MORTAR_DARK = new Color('#382f28');
const COL_MORTAR_LIGHT = new Color('#54483d');
const COL_CLIFF_RIM = new Color('#8f8478');

/**
 * 重刷主浮空島頂面（islandTop）頂點色並串接程序化泥地細節著色器：
 * - 不修改 src/arena/terrain/**，零額外 draw call，完全保留彈坑變形與熔岩餘熱著色器
 * - 草地底加入泥色斑、踩踏泥徑、低窪深色濕土與細碎石點（遠處淡出防閃爍）
 * - 石路兩旁具自然泥邊過渡帶；石板底下改為深泥土與暗線陰影縫
 */
export function applyGroundBaseTint(terrainGroup: Group): void {
  const topObj = terrainGroup.getObjectByName('islandTop');
  if (!(topObj instanceof Mesh)) return;
  applyGroundDirtShader(topObj.material);
  const geo = topObj.geometry;
  if (geo.userData.t15bBaseTinted === true) return;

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

    // 1) 大尺度深淺色塊（陽光照亮暖坡 vs 陰涼深橄欖草坡）
    const macro = 0.5 + 0.5 * Math.sin(x * 0.085 + Math.cos(z * 0.075) * 1.9 + 0.4);
    const p1 = 0.5 + 0.5 * Math.sin(x * 0.14 + Math.cos(z * 0.12) * 1.6);
    const p2 = 0.5 + 0.5 * Math.cos(z * 0.21 - x * 0.13 + 0.7);
    const p3 = 0.5 + 0.5 * Math.sin((x + z) * 0.28 + Math.sin(x * 0.10) * 1.8);
    // 2) 三葉草與苔蘚群聚斑塊（中頻帶皺摺邊緣，唔會成塊均一）
    const cloverField = (0.5 + 0.5 * Math.sin(x * 0.44 + Math.sin(z * 0.38) * 1.5))
      * (0.5 + 0.5 * Math.cos(z * 0.51 - x * 0.33 + 1.2));
    const mossField = (0.5 + 0.5 * Math.cos(x * 0.36 + z * 0.29 + p1 * 1.7))
      * (0.5 + 0.5 * Math.sin(x * 0.62 - z * 0.54));
    // 3) 草叢底部根部陰影斑（高頻點狀暗紋，令草根同地面自然咬合）
    const rootWave = (0.5 + 0.5 * Math.sin(x * 1.35 + Math.cos(z * 1.25) * 1.4))
      * (0.5 + 0.5 * Math.sin(z * 1.52 - x * 1.18 + p2 * 2.2));
    const micro = 0.5 + 0.5 * Math.sin(x * 0.72 - z * 0.64 + p1 * 2.1);

    out.copy(COL_GRASS_SHADE).lerp(COL_GRASS_MID, p1 * 0.65 + macro * 0.28);
    out.lerp(COL_GRASS_BRIGHT, smoothstep(0.26, 0.82, p2 * 0.68 + macro * 0.32) * 0.66);
    out.lerp(COL_GRASS_WARM, smoothstep(0.40, 0.90, p3 * 0.62 + smoothstep(-0.2, 1.4, y) * 0.38) * 0.48);
    out.lerp(COL_GRASS_COOL, smoothstep(0.62, 0.94, 1 - macro) * 0.28);
    // 疊加三葉草／苔蘚斑塊
    out.lerp(COL_CLOVER_PATCH, smoothstep(0.46, 0.78, cloverField) * 0.42);
    out.lerp(COL_MOSS_PATCH, smoothstep(0.50, 0.82, mossField) * 0.34);

    // 自然彎曲石路與路旁泥土過渡帶
    const pf = curvedStonePathFactor(x, z);
    // 非石路區：草叢底下加入泥色斑、細腳印泥徑、低窪潮濕暗土與草根陰影
    if (pf < 0.42) {
      const grassArea = 1 - smoothstep(0.08, 0.42, pf);
      const rootShadow = smoothstep(0.42, 0.82, rootWave) * grassArea;
      out.lerp(COL_ROOT_AO, rootShadow * 0.30);

      // 泥色斑（中頻腐殖土斑塊）
      const dirtPatch = smoothstep(0.52, 0.84,
        (0.5 + 0.5 * Math.sin(x * 0.31 + Math.cos(z * 0.27) * 1.8))
        * (0.5 + 0.5 * Math.cos(z * 0.42 + x * 0.19 - 0.6)));
      // GR1：草地加密後泥斑由 0.42 → 0.15（向鏡頭嘅斜坡由上望落去，大片泥斑似「冇草」，Gary 12-10 截圖）
      out.lerp(COL_SOIL_LOAM, dirtPatch * grassArea * 0.15);

      // 腳印小泥徑（草地中蜿蜒淺踩踏痕跡）
      const trailWave = Math.abs(Math.sin(x * 0.17 + z * 0.13 + Math.sin(z * 0.24) * 1.4));
      const trailMask = (1 - smoothstep(0.04, 0.18, trailWave)) * smoothstep(5.5, 11.0, r) * (1 - smoothstep(24.0, 31.0, r));
      out.lerp(COL_FOOTPATH_DIRT, trailMask * grassArea * 0.15);

      // 低窪位深色潮濕泥土
      const lowDip = 1 - smoothstep(-0.35, 0.45, y + (p1 - 0.5) * 0.32);
      out.lerp(COL_SOIL_DAMP, lowDip * grassArea * 0.36);

      // GR1：草底色向草葉中段綠（#5f8a2e）靠攏 45% 並壓暗 12%：
      // 由上望落去（向鏡頭斜坡）草葉之間見到嘅係「草根暗綠」而唔係亮黃綠光地
      out.lerp(COL_GRASS_UNDER, grassArea * 0.45);
      out.multiplyScalar(1 - grassArea * 0.12);
    }
    out.multiplyScalar(0.92 + micro * 0.16);

    if (pf > 0.01) {
      // 路緣泥邊過渡帶（pf ∈ 0.02..0.50，混入深泥邊與苔斑）
      const shoulderMask = smoothstep(0.02, 0.20, pf) * (1 - smoothstep(0.36, 0.64, pf));
      if (shoulderMask > 0.005) {
        shoulder.copy(COL_SHOULDER_DIRT).lerp(COL_SHOULDER_DARK, smoothstep(0.35, 0.80, p3) * 0.52);
        shoulder.lerp(COL_SHOULDER_MOSS, smoothstep(0.45, 0.85, p2) * 0.34);
        out.lerp(shoulder, shoulderMask * 0.84);
      }
      // 石板底下深泥土縫與暗線陰影
      const stoneMask = smoothstep(0.24, 0.58, pf);
      if (stoneMask > 0.005) {
        const seam = 0.5 + 0.5 * Math.sin(x * 1.45 + Math.cos(z * 1.3) * 1.5);
        mortar.copy(COL_MORTAR_DARK).lerp(COL_MORTAR_LIGHT, seam * 0.58);
        mortar.lerp(COL_SHOULDER_MOSS, smoothstep(0.54, 0.92, p1) * 0.28);
        out.lerp(mortar, stoneMask * 0.95);
      }
    }

    // 懸崖外緣過渡至岩邊暖灰
    if (t > 0.80) {
      out.lerp(COL_CLIFF_RIM, smoothstep(0.80, 0.97, t) * 0.82);
    }

    colAttr.setXYZ(i, out.r, out.g, out.b);
  }

  colAttr.needsUpdate = true;
  geo.userData.t15bBaseTinted = true;
}
