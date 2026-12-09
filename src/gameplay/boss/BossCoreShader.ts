import { DoubleSide, type MeshStandardMaterial } from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';
import type { BossMaterialUniforms } from './BossMaterials';

/**
 * 胸口分層弱點核心＋狹窄雙眼縫 GLSL 著色器修補：
 * 參考 00GameDevs `effects/burst/energy-burst`（核心熱度層次＋1-exp(-x) 防過曝）、
 * `effects/portal/astral-gate` 與 `effects/area/dark-gravity-sphere`（旋轉符文環＋fwidth 描線）。
 *
 * `aCoreMeta` 編碼：
 * - x = layerId：-1 = 雙眼縫；0 = 凹陷燒灼內壁；1 = 熱白小內核；2 = 橙金中層能量殼；3 = 外圈旋轉符文環
 * - y = u（環角 0..1 或極角）
 * - z = v（徑向 0..1）
 * - w = 旋轉方向／隨機相位（+1 順時針、-1 逆時針）
 */
const CORE_GLSL_HELPERS = /* glsl */ `
float cHash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float cNoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(cHash2(i), cHash2(i + vec2(1.0, 0.0)), f.x),
    mix(cHash2(i + vec2(0.0, 1.0)), cHash2(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float cSegDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}
// 8 種簡潔古岩符文筆劃（供外圈旋轉符文環 fragment 繪製）
float coreRuneSdf(vec2 q, float id) {
  float k = mod(floor(id), 8.0);
  float d = 10.0;
  if (k < 1.0) {
    d = min(d, cSegDist(q, vec2(0.0, -0.38), vec2(0.0, 0.38)));
    d = min(d, cSegDist(q, vec2(-0.30, 0.24), vec2(0.0, 0.02)));
    d = min(d, cSegDist(q, vec2(0.30, -0.18), vec2(0.0, 0.02)));
  } else if (k < 2.0) {
    d = min(d, cSegDist(q, vec2(-0.28, -0.34), vec2(0.0, 0.36)));
    d = min(d, cSegDist(q, vec2(0.0, 0.36), vec2(0.28, -0.34)));
    d = min(d, cSegDist(q, vec2(-0.22, -0.06), vec2(0.22, -0.06)));
  } else if (k < 3.0) {
    d = min(d, cSegDist(q, vec2(-0.26, 0.32), vec2(0.26, 0.32)));
    d = min(d, cSegDist(q, vec2(0.26, 0.32), vec2(-0.26, -0.32)));
    d = min(d, cSegDist(q, vec2(-0.26, -0.32), vec2(0.26, -0.32)));
  } else if (k < 4.0) {
    d = min(d, cSegDist(q, vec2(-0.28, -0.34), vec2(-0.28, 0.34)));
    d = min(d, cSegDist(q, vec2(0.28, -0.34), vec2(0.28, 0.34)));
    d = min(d, cSegDist(q, vec2(-0.28, 0.08), vec2(0.28, -0.08)));
  } else if (k < 5.0) {
    d = min(d, abs(length(q) - 0.26));
    d = min(d, cSegDist(q, vec2(0.0, -0.38), vec2(0.0, 0.38)));
  } else if (k < 6.0) {
    d = min(d, cSegDist(q, vec2(-0.30, 0.28), vec2(0.0, -0.04)));
    d = min(d, cSegDist(q, vec2(0.30, 0.28), vec2(0.0, -0.04)));
    d = min(d, cSegDist(q, vec2(0.0, -0.04), vec2(0.0, -0.38)));
  } else if (k < 7.0) {
    d = min(d, cSegDist(q, vec2(-0.26, -0.32), vec2(0.26, 0.32)));
    d = min(d, cSegDist(q, vec2(-0.26, 0.32), vec2(0.26, -0.32)));
  } else {
    d = min(d, cSegDist(q, vec2(-0.28, 0.30), vec2(0.28, 0.30)));
    d = min(d, cSegDist(q, vec2(0.0, 0.30), vec2(0.0, -0.34)));
    d = min(d, cSegDist(q, vec2(-0.20, -0.10), vec2(0.20, -0.10)));
  }
  return d;
}
`;

export function patchBossCoreShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  mat.side = DoubleSide;
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aCoreMeta;
uniform float uBossTime, uEnrageFactor, uCoreCharge;
varying vec4 vCoreMeta;
varying vec3 vCoreLocal, vCoreWorldPos, vCoreWorldNorm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vCoreMeta = aCoreMeta;
if (aCoreMeta.x > 2.5) {
  // 外圈旋轉符文環：繞局部 Z 軸雙向緩慢旋轉（狂暴與蓄力時加速）
  float speed = mix(0.42, 1.15, uEnrageFactor) + uCoreCharge * 0.9;
  float ang = uBossTime * speed * aCoreMeta.w;
  float c = cos(ang), s = sin(ang);
  vec2 rp = vec2(transformed.x * c - transformed.y * s, transformed.x * s + transformed.y * c);
  transformed.xy = rp;
  objectNormal.xy = vec2(objectNormal.x * c - objectNormal.y * s, objectNormal.x * s + objectNormal.y * c);
} else if (aCoreMeta.x > 0.5 && aCoreMeta.x < 2.5) {
  // 內核與中層緩慢呼吸脈動（幅度克制，保持嵌入胸口石槽內）
  float breath = 1.0 + 0.045 * sin(uBossTime * mix(1.9, 4.4, uEnrageFactor) + aCoreMeta.x * 1.3);
  vec3 pivot = vec3(0.0, 0.0, 0.22);
  transformed = pivot + (transformed - pivot) * breath;
}
vCoreLocal = transformed;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vCoreWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vCoreWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uBossTime, uRunePower, uHitFlash, uWeakPointFlash, uCoreCharge, uEnrageFactor, uDeathSweep;
uniform vec3 uRuneColor;
varying vec4 vCoreMeta;
varying vec3 vCoreLocal, vCoreWorldPos, vCoreWorldNorm;
${CORE_GLSL_HELPERS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// 壓低基礎漫反射，令核心層次完全由自發光漸層主導，避免受直射光疊加而爆白
diffuseColor.rgb *= (vCoreMeta.x < 0.5 && vCoreMeta.x > -0.5) ? 0.14 : 0.10;`)
      .replace('#include <emissivemap_fragment>', CORE_EMISSIVE_GLSL);
  }, 'boss-core-layered-v4');
}

const CORE_EMISSIVE_GLSL = /* glsl */ `
#include <emissivemap_fragment>
{
  vec3 wn = normalize(vCoreWorldNorm);
  vec3 vd = normalize(cameraPosition - vCoreWorldPos);
  float ndv = clamp(abs(dot(wn, vd)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.35);
  float layer = vCoreMeta.x;
  float breath = 0.84 + 0.16 * sin(uBossTime * mix(1.85, 4.5, uEnrageFactor));
  float deathFade = uDeathSweep < 0.0 ? 1.0 : smoothstep(13.5, 9.5, uDeathSweep);
  float aliveMul = uRunePower * deathFade;
  float chargeGain = 1.0 + uCoreCharge * 0.85;
  float flashGain = uHitFlash * 0.55 + uWeakPointFlash * 1.45;

  // 熱色盤：深焦紅 → 橙金中層 → 熱白核心（狂暴偏向血紅熾橙）
  vec3 colDeep = mix(vec3(0.45, 0.10, 0.02), vec3(0.48, 0.04, 0.02), uEnrageFactor);
  vec3 colMid  = mix(vec3(1.00, 0.48, 0.09), vec3(1.00, 0.16, 0.06), uEnrageFactor);
  vec3 colGold = mix(vec3(1.00, 0.78, 0.30), vec3(1.00, 0.42, 0.16), uEnrageFactor);
  vec3 colHot  = mix(vec3(1.00, 0.96, 0.84), vec3(1.00, 0.78, 0.62), uEnrageFactor);

  vec3 emit = vec3(0.0);
  if (layer < -0.5) {
    // 狹窄雙眼縫：中央暖金亮芯＋外緣焦橙暗邊（非平白）
    float slitCore = 1.0 - smoothstep(0.15, 0.95, abs(vCoreMeta.z * 2.0 - 1.0));
    vec3 eyeCol = mix(colMid, colHot, slitCore * 0.65);
    emit = eyeCol * (0.55 + 0.75 * slitCore) * breath * aliveMul;
  } else if (layer < 0.5) {
    // Layer 0：胸口凹槽深焦黑曜內壁，僅內圈帶緩慢脈動熔岩裂縫（不計入高亮度過曝）
    float rad = vCoreMeta.z;
    float swirl = cNoise2(vec2(vCoreMeta.y * 10.0, rad * 5.0 - uBossTime * 0.25));
    float vein = smoothstep(0.66, 0.90, 1.0 - abs(swirl * 2.0 - 1.0)) * (1.0 - rad * 0.65);
    float innerHeat = pow(clamp(1.0 - rad, 0.0, 1.0), 2.4) * 0.32;
    emit = mix(colDeep, colMid, vein) * (innerHeat + vein * 0.42) * breath * aliveMul;
  } else if (layer < 1.5) {
    // Layer 1：熱白細內核（僅中心極小熱點亮白，邊緣迅速過渡到橙金，防過曝）
    float centerHot = pow(ndv, 1.65);
    float n = cNoise2(vCoreLocal.xy * 5.2 + vec2(uBossTime * 0.55, -uBossTime * 0.35));
    vec3 c = mix(colMid, colGold, smoothstep(0.15, 0.65, centerHot + n * 0.18));
    c = mix(c, colHot, smoothstep(0.62, 0.96, centerHot + uCoreCharge * 0.15));
    float raw = (0.72 + centerHot * 0.68) * breath * chargeGain * aliveMul;
    emit = c * (1.0 - exp(-raw * 1.15)) * 1.38;
  } else if (layer < 2.5) {
    // Layer 2：橙金中層能量殼（能量流紋＋鏤空窗口露熱白內核＋Fresnel 邊光）
    vec2 flowUv = vec2(vCoreMeta.y * 6.0 + uBossTime * 0.24, vCoreMeta.z * 4.5 - uBossTime * 0.38);
    float f1 = cNoise2(flowUv);
    float f2 = cNoise2(flowUv * 2.3 + vec2(-uBossTime * 0.3, f1 * 1.2));
    float band = f1 * 0.6 + f2 * 0.4;
    // 中央區域依噪聲鏤空，令內層熱白細核心可清楚穿透呈現立體層次
    float cutThresh = mix(0.56, 0.18, fresnel);
    if (band < cutThresh) discard;
    float edgeGlow = 1.0 - smoothstep(0.0, 0.14, band - cutThresh);
    vec3 c = mix(colDeep, colMid, smoothstep(0.25, 0.72, band));
    c = mix(c, colGold, clamp(fresnel * 0.85 + edgeGlow * 0.55, 0.0, 1.0));
    float raw = (0.34 + fresnel * 0.85 + edgeGlow * 0.45) * breath * chargeGain * aliveMul;
    emit = c * (1.0 - exp(-raw * 1.05)) * 1.18;
  } else {
    // Layer 3：外圈旋轉符文環（細框線＋12 個古符文刻字，其餘 discard 保持透明感與零排序誤差）
    float u = vCoreMeta.y;
    float v = vCoreMeta.z;
    float px = max(fwidth(v), 0.012);
    float rimThin = (1.0 - smoothstep(0.04, 0.04 + px * 1.8, abs(v - 0.10)))
                  + (1.0 - smoothstep(0.04, 0.04 + px * 1.8, abs(v - 0.90)));
    float glyphSlots = vCoreMeta.w > 0.0 ? 12.0 : 8.0;
    float cellId = floor(u * glyphSlots);
    vec2 cellUv = vec2(fract(u * glyphSlots) - 0.5, (v - 0.5) * 1.25);
    float dGlyph = coreRuneSdf(cellUv, cellId + (vCoreMeta.w > 0.0 ? 0.0 : 3.0));
    float glyphStroke = 1.0 - smoothstep(0.065, 0.065 + px * 1.6, dGlyph);
    // 符文間斷能量流波
    float arcDash = smoothstep(0.22, 0.48, sin(u * 6.283185 * 3.0 + uBossTime * 1.6 * vCoreMeta.w) * 0.5 + 0.5);
    float mask = clamp(max(glyphStroke, rimThin * (0.35 + 0.65 * arcDash)), 0.0, 1.0);
    if (mask < 0.18) discard;
    vec3 c = mix(colMid, colGold, glyphStroke * 0.75 + 0.25 * arcDash);
    float raw = (0.55 + glyphStroke * 0.55) * breath * chargeGain * aliveMul;
    emit = c * (1.0 - exp(-raw * 1.05)) * 1.12;
  }

  totalEmissiveRadiance = emit + colHot * flashGain * 0.85;
}
`;
