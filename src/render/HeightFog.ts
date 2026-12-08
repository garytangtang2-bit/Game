import { ShaderChunk } from 'three';

export interface HeightFogParams {
  /** 距離霧密度（FogExp2 density），負責遠景的大氣透視 */
  density: number;
  /** 高度霧在 heightBase 處的密度 */
  heightDensity: number;
  /** 高度霧隨高度衰減的速率（越大霧越貼地） */
  heightFalloff: number;
  /** 高度霧基準高度（公尺） */
  heightBase: number;
  /** 太陽方位角（弧度，0 = +Z、90° = +X） */
  sunAzimuth: number;
  /** 地平線顏色表：以太陽方位為 0，沿天空貼圖 u 增加方向每 2π/N 一格（線性 HDR，已乘上天空亮度） */
  horizon: readonly (readonly [number, number, number])[];
  /** 高仰角（約 30°）的天空平均色 */
  upper: readonly [number, number, number];
  /** 霧色亮度上限：太陽方向的地平線極亮，全數加到遠景會把剪影洗白 */
  maxLuminance: number;
  /**
   * 無霧距離（公尺）：此距離內空氣視為透明，之後才開始累積光學深度（連續、無分界線）。
   * 霧的密度是為百米外的遠景調的；若從鏡頭就開始累積，逆光時十幾公尺外的對岸也會蒙上一層亮橘色。
   */
  start: number;
}

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : n.toPrecision(6));
const v3 = (c: readonly number[]): string => `vec3(${f(c[0] ?? 0)}, ${f(c[1] ?? 0)}, ${f(c[2] ?? 0)})`;

/**
 * 全域替換 three.js 的霧 shader chunk：距離霧 ＋ 解析式高度霧 ＋ 依方位取天空地平線色。
 *
 * 霧色直接取自背景天空的地平線色（建置時從 HDRI 統計的方位表），
 * 因此遠景會融入它背後那一片天空：朝夕陽處偏金、背光處偏紫灰，不會出現「灰色霧牆」。
 *
 * 高度霧使用指數密度 d(h) = a·e^(-b(h-base)) 沿視線積分的解析解（Íñigo Quílez 的公式），
 * 成本只有幾個 exp，比 ray-march 便宜得多，適合 M1 Air。
 * 參數以常數寫入 shader（不佔 uniform），必須在任何材質編譯前呼叫一次。
 * 所有使用 fog 的材質（含 InstancedMesh、粒子、水面）自動獲得同一套霧。
 */
export function installHeightFog(p: HeightFogParams): void {
  const n = p.horizon.length;
  ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogWorldPos;
#endif`;
  // mvPosition 在 project_vertex 中已計算（含 instancing）；
  // viewMatrix 為剛體變換，逆旋轉 = 轉置，故以 (p - t) * mat3(V) 還原世界座標，免去矩陣求逆
  ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogWorldPos = (mvPosition.xyz - viewMatrix[3].xyz) * mat3(viewMatrix);
#endif`;
  ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying vec3 vFogWorldPos;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  const float HF_A = ${f(p.heightDensity)};
  const float HF_B = ${f(p.heightFalloff)};
  const float HF_BASE = ${f(p.heightBase)};
  const float FOG_SUN_AZ = ${f(p.sunAzimuth)};
  const float FOG_MAX_LUM = ${f(p.maxLuminance)};
  const float FOG_START = ${f(p.start)};
  const vec3 FOG_UPPER = ${v3(p.upper)};
  const vec3 FOG_HZ[${n}] = vec3[${n}](
    ${p.horizon.map(v3).join(',\n    ')}
  );
  vec3 fogHorizon(vec3 dir) {
    // 與天空貼圖一致：u 隨方位角反向增加
    float rel = fract(-(atan(dir.x, dir.z) - FOG_SUN_AZ) / 6.28318530718) * ${f(n)};
    int i0 = int(floor(rel)) % ${n};
    int i1 = (i0 + 1) % ${n};
    vec3 c = mix(FOG_HZ[i0], FOG_HZ[i1], fract(rel));
    c = mix(c, FOG_UPPER, smoothstep(0.08, 0.6, dir.y));
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return c * min(1.0, FOG_MAX_LUM / max(lum, 1e-4));
  }
#endif`;
  ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  vec3 fogRay = vFogWorldPos - cameraPosition;
  float fogDist = length(fogRay);
  vec3 fogDir = fogRay / max(fogDist, 1e-4);
  // 只計算無霧距離之後那一段視線
  float fogStart = min(FOG_START, fogDist);
  float fogD = fogDist - fogStart;
  #ifdef FOG_EXP2
    float fogOptical = fogDensity * fogDensity * fogD * fogD;
  #else
    float fogOptical = -log(1.0 - clamp(smoothstep(fogNear, fogFar, fogDist), 0.0, 0.999));
  #endif
  // 高度霧解析積分（由該段起點 y0 起）：∫ a·e^(-b(y0 + t·dy - base)) dt，dy→0 時取極限避免除以零
  float fogDy = fogDir.y * fogD;
  float fogH = HF_A * exp(-HF_B * (cameraPosition.y + fogDir.y * fogStart - HF_BASE));
  float fogInt = abs(fogDy) > 1e-3 ? (1.0 - exp(-HF_B * fogDy)) / (HF_B * fogDy) : 1.0;
  fogOptical += fogH * fogInt * fogD;
  float fogFactor = 1.0 - exp(-fogOptical);
  // 薰衣草粉紫夕陽高度霧：朝太陽方向微帶暖金散射，其餘與中景塔樓維持清澈冷粉紫
  vec3 sunFwd = vec3(sin(FOG_SUN_AZ), 0.22, cos(FOG_SUN_AZ));
  float sunScatter = pow(max(dot(fogDir, normalize(sunFwd)), 0.0), 3.4);
  vec3 tintFog = mix(fogColor, mix(fogColor, vec3(1.0, 0.84, 0.66), 0.42), sunScatter * 0.48);
  tintFog = mix(tintFog, fogHorizon(fogDir), 0.08);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, tintFog, fogFactor);
#endif`;
}
