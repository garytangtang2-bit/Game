import { ShaderChunk, Vector3 } from 'three';

export interface HeightFogParams {
  /** 距離霧密度（FogExp2 density），負責遠景的大氣透視 */
  density: number;
  /** 高度霧在 heightBase 處的密度 */
  heightDensity: number;
  /** 高度霧隨高度衰減的速率（越大霧越貼地） */
  heightFalloff: number;
  /** 高度霧基準高度（公尺） */
  heightBase: number;
  /** 霧色向太陽方向偏暖的集中程度 */
  sunPower: number;
  sunColor: readonly [number, number, number];
  sunDirection: Vector3;
}

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/**
 * 全域替換 three.js 的霧 shader chunk：距離霧 ＋ 解析式高度霧 ＋ 太陽方向散射。
 *
 * 高度霧使用指數密度 d(h) = a·e^(-b(h-base)) 沿視線積分的解析解（Íñigo Quílez 的公式），
 * 成本只有幾個 exp，比 ray-march 便宜得多，適合 M1 Air。
 * 參數以常數寫入 shader（不佔 uniform），必須在任何材質編譯前呼叫一次。
 * 所有使用 fog 的材質（含 InstancedMesh、粒子）自動獲得同一套霧。
 */
export function installHeightFog(p: HeightFogParams): void {
  const sd = p.sunDirection.clone().normalize();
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
  const vec3 FOG_SUN_DIR = vec3(${f(sd.x)}, ${f(sd.y)}, ${f(sd.z)});
  const vec3 FOG_SUN_COLOR = vec3(${p.sunColor.map(f).join(', ')});
  const float FOG_SUN_POW = ${f(p.sunPower)};
#endif`;
  ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  vec3 fogRay = vFogWorldPos - cameraPosition;
  float fogDist = length(fogRay);
  vec3 fogDir = fogRay / max(fogDist, 1e-4);
  #ifdef FOG_EXP2
    float fogOptical = fogDensity * fogDensity * fogDist * fogDist;
  #else
    float fogOptical = -log(1.0 - clamp(smoothstep(fogNear, fogFar, fogDist), 0.0, 0.999));
  #endif
  // 高度霧解析積分：∫ a·e^(-b(y0 + t·dy - base)) dt，dy→0 時取極限避免除以零
  float fogDy = fogDir.y * fogDist;
  float fogH = HF_A * exp(-HF_B * (cameraPosition.y - HF_BASE));
  float fogInt = abs(fogDy) > 1e-3 ? (1.0 - exp(-HF_B * fogDy)) / (HF_B * fogDy) : 1.0;
  fogOptical += fogH * fogInt * fogDist;
  float fogFactor = 1.0 - exp(-fogOptical);
  // 朝太陽方向的霧偏暖：夕陽的前向散射
  float fogSun = pow(max(dot(fogDir, FOG_SUN_DIR), 0.0), FOG_SUN_POW);
  vec3 fogCol = mix(fogColor, FOG_SUN_COLOR, fogSun * 0.75);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogCol, fogFactor);
#endif`;
}
