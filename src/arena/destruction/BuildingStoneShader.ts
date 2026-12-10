import { Vector3, Vector4, type MeshStandardMaterial } from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';
import { getBuildingTriplanarTex } from '../ProceduralStoneTex';
import { DEFAULT_SUN_DIR, KEY_LIGHT_DIR } from './StoneSurfacePatch';

/**
 * T15a 建築石面統一著色器參數（參考 00GameDevs stone-arch.js createWatercolorMaterial）：
 * 全部建築石磚、拱框、石雕與破壞碎片共用同一套石面著色邏輯，僅以 uniform 區分風格與強度，
 * 讓靜止磚塊與建築部件共用單一 WebGLProgram、碎片共用單一斷面 WebGLProgram（零額外燈數）。
 */
export interface BuildingStoneOptions {
  /** 材質細分識別（同類材質共用相同 cacheKey 以收斂 WebGLProgram 數量） */
  readonly cacheKey: string;
  /** 青苔強度（0–1.6，集中於牆腳 0–1.2 m、朝上面與灰縫） */
  readonly mossStrength?: number;
  /** 牆腳 0–1.2 m 濕色／泥漬強度（0–1.2） */
  readonly wetFootStrength?: number;
  /** 牆腳 0–0.6 m 接地接觸 AO 壓暗強度（0–1.2） */
  readonly contactAoStrength?: number;
  /** 垂直雨水／煙燻直條污漬強度（0–1.0） */
  readonly rainStreakStrength?: number;
  /** 石邊崩角磨損高光強度（0–1.0） */
  readonly edgeWearStrength?: number;
  /** 磚縫凹位暗線強度（0–1.0） */
  readonly mortarStrength?: number;
  /** 夕陽逆光暖金輪廓光強度（0–1.0） */
  readonly sunsetRim?: number;
  /** 暗面暖紫灰反彈補光強度（0–0.5） */
  readonly bounceStrength?: number;
  /** 大塊平面牆身是否疊加世界座標石砌格紋（避免拉闊色斑） */
  readonly triplanarMasonry?: number;
  /** 破壞碎片啟用內部斷面屬性 aInner（斷面比外表更淺色、更粗糙、無青苔污漬） */
  readonly respectInnerFace?: boolean;
}

/** 建築石面共用著色器快取鍵（供 debugBuildingSurface 統計 program 與材質對應） */
export const BUILDING_STONE_CACHE_KEY = 't15a-bldg-stone-v1';
export const BUILDING_SHARD_CACHE_KEY = 't15a-bldg-shard-v1';

/** GLSL 雜訊與浮空島精確地表高度推算（與 islandGeo.ts sampleBaseIslandHeight 一致） */
const GLSL_BLDG_HELPERS = /* glsl */ `
float bldgHash3(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float bldgNoise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(bldgHash3(i + vec3(0,0,0)), bldgHash3(i + vec3(1,0,0)), f.x),
        mix(bldgHash3(i + vec3(0,1,0)), bldgHash3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(bldgHash3(i + vec3(0,0,1)), bldgHash3(i + vec3(1,0,1)), f.x),
        mix(bldgHash3(i + vec3(0,1,1)), bldgHash3(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float bldgFbm2(vec3 p) {
  float v = 0.64 * bldgNoise3(p);
  v += 0.36 * bldgNoise3(p * 2.13 + vec3(13.1, 7.7, 5.3));
  return v;
}

// 估算建築腳下真實地表高度（主島對齊 sampleBaseIslandHeight；衛星島平滑過渡至 -0.65）
float bldgGroundY(vec2 xz) {
  float r = length(xz);
  float ang = atan(xz.y, xz.x + 1e-6);
  float edge = 36.0
    + cos(ang * 4.0) * 2.4
    + sin(ang * 3.0 + 0.5) * 1.7
    + cos(ang * 7.0 - 0.8) * 1.15
    + sin(ang * 11.0 + 1.4) * 0.55;
  float t = min(1.0, r / max(1.0, edge));
  // 近似主石路微隆起
  float nsD = abs(xz.x - sin(xz.y * 0.085) * 1.1);
  float ewD = abs(xz.y - (-3.0 + sin(xz.x * 0.09) * 1.2));
  float pf = max(1.0 - smoothstep(2.15, 2.95, nsD), 1.0 - smoothstep(1.65, 2.35, ewD));
  pf *= (1.0 - smoothstep(edge - 4.5, edge - 1.2, max(abs(xz.x), abs(xz.y))));
  float ridge = pf * 1.15 * (1.0 - smoothstep(0.76, 0.96, t));
  float dome = max(0.0, 1.0 - (r / 20.0) * (r / 20.0)) * 0.45;
  float blend = smoothstep(5.0, 16.0, r) * (1.0 - smoothstep(edge - 6.0, edge, r));
  float hills = (
    sin(xz.x * 0.10 + 0.4) * cos(xz.y * 0.09 - 0.3) * 1.05 +
    sin((xz.x + xz.y) * 0.075) * 0.65 +
    cos((xz.x - xz.y) * 0.14 + 1.1) * 0.35
  ) * blend * (1.0 - pf * 0.72);
  float cliffDrop = smoothstep(0.80, 0.92, t) * -0.95 + smoothstep(0.92, 1.0, t) * -1.45;
  float mainH = ridge + dome + hills + cliffDrop;
  float satMix = smoothstep(edge - 1.5, edge + 3.5, r);
  return mix(mainH, -0.65, satMix);
}

// 無縫世界座標三向投影採樣（R=石紋明暗, G=微裂蝕坑, B=凹凸高度, A=局部粗糙度）
vec4 sampleTriplanarStone(sampler2D tex, vec3 wp, vec3 wn, float tileFreq) {
  vec3 aw = abs(wn);
  vec3 w = aw * aw;
  w *= w;
  w /= max(w.x + w.y + w.z, 1e-4);
  vec4 tx = texture2D(tex, wp.zy * tileFreq);
  vec4 ty = texture2D(tex, wp.xz * tileFreq);
  vec4 tz = texture2D(tex, wp.xy * tileFreq);
  return tx * w.x + ty * w.y + tz * w.z;
}
`;

/** 片元著色器主體：三向投影石紋、逐磚冷暖啡色差、崩角高光、凹縫暗影、牆腳風化與接觸 AO */
function buildFragmentColorChunk(respectInnerFace: boolean): string {
  const innerExpr = respectInnerFace ? 'step(0.5, vBldgInner)' : '0.0';
  const albedoNorm = respectInnerFace ? '1.0' : '0.80';
  return /* glsl */ `
#include <color_fragment>
float bldgFootAo = 1.0;
float bldgWetAmt = 0.0;
float bldgRoughShift = 0.0;
float bldgInnerMask = ${innerExpr};
float bldgBumpH = 0.5;
float bldgBumpStr = 0.0;
{
  vec3 wn = normalize(vBldgWorldNormal);
  vec3 wp = vBldgWorldPos;
  float camDist = length(cameraPosition - wp);
  // 近睇（2–12 m）保留銳利石紋與灰縫細節，遠距平滑淡出徹底杜絕閃爍
  float nearFade = 1.0 - smoothstep(10.0, 34.0, camDist);
  float midFade = 1.0 - smoothstep(26.0, 78.0, camDist);

  // 1) 世界座標無縫三向投影採樣（大塊平面牆身零拉闊色斑）
  vec4 triNear = sampleTriplanarStone(uBldgTriTex, wp, wn, 0.58);
  vec4 triMacro = sampleTriplanarStone(uBldgTriTex, wp + vec3(3.7, 1.9, 5.3), wn, 0.19);
  float stoneGrain = mix(0.56, triNear.r, 0.45 + 0.55 * midFade);
  float macroPool = bldgFbm2(wp * 0.42 + vec3(triMacro.r * 0.45));

  // 2) 逐磚色差（暖灰／冷紫灰／啡灰三系自然交錯，同時保留青苔磚與淺色轉角石層次）
  vec3 brickCell = floor(vBldgBrickSeed * 1.45 + vec3(0.5));
  float bh1 = bldgHash3(brickCell + vec3(3.7, 11.3, 5.1));
  float bh2 = bldgHash3(brickCell + vec3(17.9, 2.3, 13.7));
  float bh3 = bldgHash3(brickCell + vec3(9.1, 23.7, 4.3));
  vec3 warmGrey = vec3(0.56, 0.50, 0.48);
  vec3 coolGrey = vec3(0.45, 0.43, 0.53);
  vec3 brownGrey = vec3(0.50, 0.43, 0.39);
  vec3 brickPalette = mix(warmGrey, coolGrey, smoothstep(0.15, 0.85, bh1));
  brickPalette = mix(brickPalette, brownGrey, smoothstep(0.48, 0.94, bh2) * 0.65);

  vec3 baseIn = diffuseColor.rgb * ${albedoNorm};
  float lumaIn = dot(baseIn, vec3(0.299, 0.587, 0.114));
  float isMossBrick = smoothstep(0.03, 0.10, baseIn.g - max(baseIn.r, baseIn.b));
  vec3 stoneCol = mix(baseIn, brickPalette * (0.56 + lumaIn * 0.98), 0.52 * (1.0 - isMossBrick * 0.78));
  stoneCol *= (0.86 + bh3 * 0.24);
  // 疊加多層程序化與三向石紋肌理（粗礦物顆粒＋顏料濃淡暈染）
  stoneCol *= (0.78 + stoneGrain * 0.38 + (macroPool - 0.5) * 0.18);

  // 3) 真實公尺邊距計算（修正舊版 max 誤把整塊面當邊緣的問題）
  vec3 lpAbs = abs(vBldgLocalPos);
  vec3 distEdgeM = max(vec3(0.0), (vec3(0.5) - lpAbs) * vBldgScale);
  float dMin = min(distEdgeM.x, min(distEdgeM.y, distEdgeM.z));
  float dMax = max(distEdgeM.x, max(distEdgeM.y, distEdgeM.z));
  float edgeDistM = distEdgeM.x + distEdgeM.y + distEdgeM.z - dMin - dMax;
  float edgeJitter = (triNear.r - 0.5) * 0.022 + (macroPool - 0.5) * 0.014;
  float edgeJagged = edgeDistM + edgeJitter;

  // 灰縫凹位暗線（磚邊 0–3.2 cm 深縫＋底緣疊壓陰影帶）
  float mortarLine = (1.0 - smoothstep(0.0, 0.034, edgeJagged)) * (1.0 - bldgInnerMask);
  float underLip = smoothstep(-0.32, -0.49, vBldgLocalPos.y) * (1.0 - abs(wn.y)) * (1.0 - bldgInnerMask);

  // GR4（Gary 12-10：建築太唔精細）：每粒物理磚側面按真實尺寸再分細磚——約 0.30 m 一行、0.58 m 一粒、逐行錯縫，
  // 以磚自身 local 座標計（對齊磚邊；碎片飛走紋理跟住），每粒細磚獨立深淺；灰縫寬度隨距離放寬防遠處閃爍
  float faceX = step(max(lpAbs.y, lpAbs.z), lpAbs.x);
  float faceZ = step(max(lpAbs.x, lpAbs.y), lpAbs.z);
  float sideFace = clamp(faceX + faceZ, 0.0, 1.0) * (1.0 - smoothstep(0.55, 0.85, abs(wn.y)));
  float faceW = mix(vBldgScale.x, vBldgScale.z, faceX);
  float subU = (mix(vBldgLocalPos.x, vBldgLocalPos.z, faceX) + 0.5) * faceW;
  float subV = (vBldgLocalPos.y + 0.5) * vBldgScale.y;
  float subRows = max(1.0, floor(vBldgScale.y / 0.30 + 0.5));
  float subRowH = vBldgScale.y / subRows;
  float subRowF = subV / subRowH;
  float subRowIdx = floor(subRowF);
  float subCols = max(1.0, floor(faceW / 0.58 + 0.5));
  float subColW = faceW / subCols;
  float subUOff = subU / subColW + mod(subRowIdx + brickCell.x + brickCell.y, 2.0) * 0.5;
  float subColIdx = floor(subUOff);
  float subD = min(min(fract(subRowF), 1.0 - fract(subRowF)) * subRowH, min(fract(subUOff), 1.0 - fract(subUOff)) * subColW);
  float subW = 0.010 + camDist * 0.0011;
  float isSubBlock = smoothstep(0.42, 0.62, max(vBldgScale.y, faceW));
  float subMask = sideFace * isSubBlock * uBldgStyleC.x * (1.0 - bldgInnerMask);
  float triMasonrySeam = (1.0 - smoothstep(subW * 0.6, subW * 1.8, subD)) * subMask * (0.45 + 0.55 * midFade);
  float triCellHash = bldgHash3(vec3(subColIdx, subRowIdx, faceX * 13.0) + brickCell * 7.31);
  float triCellHash2 = bldgHash3(vec3(subColIdx * 1.7, subRowIdx * 2.3, 5.0) + brickCell * 3.17);
  stoneCol *= mix(1.0, 0.80 + triCellHash * 0.34, subMask);
  // 少量細磚偏暖啡／偏冷灰，打破整幅牆同一色
  stoneCol = mix(stoneCol, stoneCol * vec3(1.08, 0.97, 0.88), smoothstep(0.72, 0.95, triCellHash2) * subMask * 0.8);
  stoneCol = mix(stoneCol, stoneCol * vec3(0.90, 0.94, 1.08), smoothstep(0.05, 0.25, 0.3 - triCellHash2) * subMask * 0.6);

  float mortarMask = clamp(max(mortarLine, triMasonrySeam * 0.85), 0.0, 1.0);
  float mortarVis = mortarMask * uBldgStyleB.z * (0.35 + 0.65 * nearFade);
  vec3 mortarCol = mix(vec3(0.09, 0.075, 0.085), vec3(0.18, 0.145, 0.135), triNear.r);
  stoneCol = mix(stoneCol, mortarCol, mortarVis * 0.82);
  stoneCol *= (1.0 - underLip * 0.22 * uBldgStyleB.z * (0.3 + 0.7 * nearFade));

  // 4) 邊緣崩角高光與微缺口（倒角稜脊 2–7.5 cm＋法線斜切面）
  float bevelBand = smoothstep(0.018, 0.036, edgeDistM) * (1.0 - smoothstep(0.046, 0.092, edgeDistM));
  float bevelSlope = smoothstep(0.10, 0.42, 1.0 - max(max(abs(wn.x), abs(wn.y)), abs(wn.z)));
  float edgeRegion = clamp(bevelBand * 0.85 + bevelSlope * 0.72, 0.0, 1.0) * (1.0 - mortarMask * 0.75);
  float chipNoise = bldgNoise3(wp * 5.8 + vec3(9.3, 2.7, 6.1));
  float chipNotch = smoothstep(0.68, 0.86, chipNoise) * edgeRegion * (1.0 - bldgInnerMask);
  float wearHi = edgeRegion * (1.0 - chipNotch) * uBldgStyleB.y * (0.30 + 0.70 * nearFade);
  stoneCol *= (1.0 - chipNotch * 0.34 * (0.35 + 0.65 * nearFade));
  stoneCol = mix(stoneCol, stoneCol * 1.24 + vec3(0.08, 0.07, 0.055), clamp(wearHi * 0.62, 0.0, 0.48));

  // 5) 隨機裂紋（三向裂紋貼圖＋稀疏世界空間折裂脈）
  float crackField = bldgNoise3(wp * 0.78 + vec3(2.4, 8.1, 5.7));
  float veinRaw = clamp(1.0 - abs(bldgNoise3(wp * 2.9 + vec3(triMacro.r * 0.8, 3.1, 6.2)) * 2.0 - 1.0), 0.0, 1.0);
  float vein2 = veinRaw * veinRaw;
  float vein4 = vein2 * vein2;
  float worldCrack = (vein4 * vein4 * vein2) * smoothstep(0.46, 0.78, crackField);
  float crackMask = clamp(triNear.g * 0.78 + worldCrack * 0.5, 0.0, 1.0) * (0.28 + 0.72 * nearFade);
  // 裂紋用石色壓暗而唔係近黑：原本似黑色大理石紋（Claude 驗收調整）
  stoneCol = mix(stoneCol, stoneCol * 0.42, crackMask * 0.7 * (1.0 - bldgInnerMask * 0.45));

  // 6) 風化：牆腳 0–1.2 m 濕色／泥漬／苔蘚（朝上面更多）＋垂直雨水漬
  float gY = bldgGroundY(wp.xz);
  float relY = wp.y - gY;
  float onGround = smoothstep(-0.95, -0.22, relY);
  float hAbove = max(0.0, relY);

  // 牆腳濕色漸變（0–1.2 m）與底部泥漬濺斑（0–0.48 m）
  float wetGrad = (1.0 - smoothstep(0.0, 1.25, hAbove + (macroPool - 0.5) * 0.42)) * onGround;
  bldgWetAmt = clamp(wetGrad * uBldgStyleA.y, 0.0, 1.0) * (1.0 - bldgInnerMask);
  stoneCol *= mix(1.0, 0.64, bldgWetAmt * 0.78);
  float mudMask = (1.0 - smoothstep(0.0, 0.48, hAbove + (triNear.r - 0.5) * 0.22)) * onGround * uBldgStyleA.y * (1.0 - bldgInnerMask);
  stoneCol = mix(stoneCol, vec3(0.22, 0.17, 0.13), clamp(mudMask * 0.48, 0.0, 0.52));

  // 苔蘚（牆腳 0–1.2 m＋朝上面明顯加濃＋磚縫滋生）
  float upBias = smoothstep(0.20, 0.80, wn.y);
  float mossNoise = bldgFbm2(wp * 1.18 + vec3(19.2, 3.1, 8.4));
  float mossDrive = wetGrad * 0.78 + upBias * 0.88 + mortarMask * 0.48;
  float mossPatch = smoothstep(0.34, 0.72, mossNoise + upBias * 0.20 + wetGrad * 0.18);
  float mossAmt = clamp(mossDrive * mossPatch * 0.58 * uBldgStyleA.x, 0.0, 0.78) * (1.0 - bldgInnerMask);
  vec3 mossCol = mix(vec3(0.11, 0.20, 0.08), vec3(0.29, 0.41, 0.14), clamp(mossNoise * 0.7 + upBias * 0.35, 0.0, 1.0));
  stoneCol = mix(stoneCol, mossCol, mossAmt);

  // 垂直雨水／煙燻直條污漬（僅於垂直牆身明顯）
  float streakA = bldgNoise3(vec3(wp.x * 2.4, wp.y * 0.22, wp.z * 2.4));
  float streakB = bldgNoise3(vec3(wp.x * 5.8 + 4.1, wp.y * 0.46, wp.z * 5.8 - 2.3));
  float rainMask = smoothstep(0.52, 0.84, streakA * 0.68 + streakB * 0.32)
    * (1.0 - abs(wn.y)) * smoothstep(0.65, 3.8, hAbove + (1.0 - onGround) * 4.0);
  float rainAmt = rainMask * uBldgStyleB.x * (1.0 - bldgInnerMask);
  stoneCol = mix(stoneCol, vec3(0.11, 0.095, 0.12), rainAmt * 0.54);

  // 7) 牆腳接觸陰影 AO（底部約 0.6 m 自然壓暗，消除建築懸浮感）
  float aoMask = (1.0 - smoothstep(-0.04, 0.62, hAbove + (macroPool - 0.5) * 0.14)) * onGround;
  bldgFootAo = mix(1.0, 0.40, clamp(aoMask * uBldgStyleA.z, 0.0, 1.0) * (1.0 - bldgInnerMask * 0.65));
  stoneCol *= bldgFootAo;

  // 8) 破壞碎片內部斷面（aInner > 0.5：比外牆淺色、帶新鮮晶體劈裂肌理與極高粗糙度）
  if (bldgInnerMask > 0.5) {
    float cleave = 1.0 - abs(triNear.b * 2.0 - 1.0);
    vec3 freshLimestone = mix(vec3(0.76, 0.71, 0.65), vec3(0.92, 0.87, 0.80), clamp(cleave * 0.65 + triNear.r * 0.45, 0.0, 1.0));
    stoneCol = mix(stoneCol * 1.18, freshLimestone, 0.72);
  }

  diffuseColor.rgb = stoneCol;
  // 傳遞給法線微擾與粗糙度階段
  bldgBumpH = triNear.b - mortarMask * 0.55 - crackMask * 0.42 - chipNotch * 0.35 + bldgInnerMask * (triNear.b - 0.5) * 0.55;
  bldgBumpStr = (0.36 + bldgInnerMask * 0.28) * nearFade;
  bldgRoughShift = (triNear.a - 0.76) * 0.16 + mortarMask * 0.12 + crackMask * 0.12 - bldgWetAmt * 0.18 + bldgInnerMask * 0.14;
}
`;
}

const GLSL_ROUGHNESS_CHUNK = /* glsl */ `
#include <roughnessmap_fragment>
{
  // Specular anti-aliasing＋牆腳微濕潤光澤＋內部斷面高粗糙度（杜絕遠距白色細閃點）
  float nVar = clamp(length(fwidth(normalize(vBldgWorldNormal))) * 0.35, 0.0, 0.18);
  float baseMinR = mix(0.84, 0.72, bldgWetAmt);
  float r = clamp(roughnessFactor + bldgRoughShift + nVar, baseMinR, 0.99);
  roughnessFactor = mix(r, clamp(r + 0.08, 0.94, 0.995), bldgInnerMask);
}
`;

const GLSL_BUMP_CHUNK = /* glsl */ `
#include <normal_fragment_maps>
if (bldgBumpStr > 0.002) {
  // 螢幕空間無切線三向微凹凸法線擾動（僅於近距 2–24 m 生效，讓石紋、灰縫與裂紋真實受夕陽斜光）
  vec3 dPosX = dFdx(-vViewPosition);
  vec3 dPosY = dFdy(-vViewPosition);
  vec3 r1 = cross(dPosY, normal);
  vec3 r2 = cross(normal, dPosX);
  float det = dot(dPosX, r1);
  if (abs(det) > 1e-5) {
    float dhx = dFdx(bldgBumpH);
    float dhy = dFdy(bldgBumpH);
    vec3 surfGrad = sign(det) * (dhx * r1 + dhy * r2);
    float maxGrad = abs(det) * 0.65;
    float gLen = length(surfGrad);
    if (gLen > maxGrad && gLen > 1e-6) surfGrad *= (maxGrad / gLen);
    normal = normalize(abs(det) * normal - surfGrad * bldgBumpStr);
  }
}
`;

const GLSL_EMISSIVE_CHUNK = /* glsl */ `
#include <emissivemap_fragment>
{
  // 夕陽暖金輪廓光＋陰影面暖紫灰反彈補光（牆腳接觸 AO 同步壓抑底部反光，強化落地感）
  vec3 wnE = normalize(vBldgWorldNormal);
  vec3 vdE = normalize(cameraPosition - vBldgWorldPos);
  float fresnel = pow(max(1e-4, 1.0 - clamp(dot(wnE, vdE), 0.0, 1.0)), 2.7);
  float sunAlign = smoothstep(-0.25, 0.75, dot(wnE, uBldgSunDir));
  float sunBack = smoothstep(-0.15, 0.85, dot(-vdE, uBldgSunDir));
  float rimAmt = fresnel * (0.42 + 0.58 * max(sunAlign, sunBack)) * uBldgStyleC.y * bldgFootAo;
  totalEmissiveRadiance += vec3(0.95, 0.44, 0.16) * rimAmt * 0.40;

  float ndl = dot(wnE, uBldgKeyDir);
  float shadowSide = 1.0 - smoothstep(-0.18, 0.42, ndl);
  float hemiUp = wnE.y * 0.5 + 0.5;
  vec3 bounceCol = mix(vec3(0.26, 0.19, 0.24), vec3(0.24, 0.20, 0.30), hemiUp);
  totalEmissiveRadiance += diffuseColor.rgb * bounceCol * shadowSide * uBldgStyleC.z * bldgFootAo;
}
`;

/**
 * 套用 T15a 建築石面統一著色器（經 ShaderPatches 登記，CSM 重建時自動保留）。
 */
export function applyBuildingStoneShader(
  mat: MeshStandardMaterial,
  opts: BuildingStoneOptions,
): void {
  const triTex = getBuildingTriplanarTex();
  const sunDir = DEFAULT_SUN_DIR.clone().normalize();
  const keyDir = KEY_LIGHT_DIR.clone().normalize();

  const styleA = new Vector3(
    opts.mossStrength ?? 1.0,
    opts.wetFootStrength ?? 0.92,
    opts.contactAoStrength ?? 0.95,
  );
  const styleB = new Vector3(
    opts.rainStreakStrength ?? 0.34,
    opts.edgeWearStrength ?? 0.62,
    opts.mortarStrength ?? 0.86,
  );
  const styleC = new Vector4(
    opts.triplanarMasonry ?? 0.85,
    opts.sunsetRim ?? 0.36,
    opts.bounceStrength ?? 0.26,
    0.0,
  );
  const respectInner = Boolean(opts.respectInnerFace);
  const fragColorChunk = buildFragmentColorChunk(respectInner);

  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms['uBldgTriTex'] = { value: triTex };
      shader.uniforms['uBldgSunDir'] = { value: sunDir };
      shader.uniforms['uBldgKeyDir'] = { value: keyDir };
      shader.uniforms['uBldgStyleA'] = { value: styleA };
      shader.uniforms['uBldgStyleB'] = { value: styleB };
      shader.uniforms['uBldgStyleC'] = { value: styleC };

      const innerVertDecl = respectInner ? 'attribute float aInner;\nvarying float vBldgInner;\n' : '';
      const innerVertAssign = respectInner ? 'vBldgInner = aInner;\n' : '';
      const innerFragDecl = respectInner ? 'varying float vBldgInner;\n' : '';

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vBldgWorldPos;
varying vec3 vBldgWorldNormal;
varying vec3 vBldgLocalPos;
varying vec3 vBldgScale;
varying vec3 vBldgBrickSeed;
${innerVertDecl}`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
vBldgLocalPos = position;
vec4 bldgWp = vec4(transformed, 1.0);
vec3 bldgWn = objectNormal;
vec3 bldgSc = vec3(1.0);
#ifdef USE_INSTANCING
  bldgWp = instanceMatrix * bldgWp;
  mat3 bldgIm = mat3(instanceMatrix);
  vec3 bldgS2 = vec3(dot(bldgIm[0], bldgIm[0]), dot(bldgIm[1], bldgIm[1]), dot(bldgIm[2], bldgIm[2]));
  bldgSc = sqrt(max(bldgS2, vec3(1e-5)));
  bldgWn = bldgIm * (bldgWn / max(bldgS2, vec3(1e-5)));
  vBldgBrickSeed = instanceMatrix[3].xyz;
#else
  vBldgBrickSeed = floor((modelMatrix * bldgWp).xyz * 0.72);
#endif
bldgWp = modelMatrix * bldgWp;
vBldgWorldPos = bldgWp.xyz;
vBldgWorldNormal = normalize(mat3(modelMatrix) * bldgWn);
vBldgScale = bldgSc;
${innerVertAssign}`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D uBldgTriTex;
uniform vec3 uBldgSunDir;
uniform vec3 uBldgKeyDir;
uniform vec3 uBldgStyleA;
uniform vec3 uBldgStyleB;
uniform vec4 uBldgStyleC;
varying vec3 vBldgWorldPos;
varying vec3 vBldgWorldNormal;
varying vec3 vBldgLocalPos;
varying vec3 vBldgScale;
varying vec3 vBldgBrickSeed;
${innerFragDecl}
${GLSL_BLDG_HELPERS}`,
        )
        .replace('#include <color_fragment>', fragColorChunk)
        .replace('#include <roughnessmap_fragment>', GLSL_ROUGHNESS_CHUNK)
        .replace('#include <normal_fragment_maps>', GLSL_BUMP_CHUNK)
        .replace('#include <emissivemap_fragment>', GLSL_EMISSIVE_CHUNK);
    },
    opts.cacheKey,
  );
}
