import type { MeshStandardMaterial } from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';
import type { BossMaterialUniforms } from './BossMaterials';
import { BOSS_NOISE_GLSL, BOSS_RUNE_CARVE_GLSL } from './BossStoneRunesGlsl';

/**
 * 主石體＋刻入凹槽符文著色器修補（T12b）：
 * 參考 `objects/nature/angular-rock`、`objects/building/stone-arch` 與 `IslandRockMaterial.ts`（applyUnifiedStoneRefinement）：
 * - 石層紋、雙層細裂紋、純 fragment fwidth 崩角高光、底部偏暗頂部偏亮、3 級 cel 分層光；
 * - 逐塊石色差（aRockTone）、深淺分明且邊緣破碎的頂部苔蘚與細草斑點；
 * - 刻入石面的斷續分叉凹槽符文（受擊 uHitFlash / uWeakPointFlash 瞬間熾亮閃光）與胸口核心燒熱橙邊。
 */
export function patchBossStoneShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aStoneMeta;
attribute vec4 aRockTone;
varying vec4 vStoneMeta, vRockTone;
varying vec3 vBossLocalPos, vBossWorldPos, vBossWorldNormal;
varying vec2 vRuneUv;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vStoneMeta = aStoneMeta;
vRockTone = aRockTone;
vBossLocalPos = position;
vRuneUv = uv;
vec4 bWp = modelMatrix * vec4(transformed, 1.0);
vBossWorldPos = bWp.xyz;
vBossWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uBossTime, uRunePower, uHitFlash, uWeakPointFlash, uFistBoost, uCoreCharge, uEnrageFactor, uDeathSweep, uBossBaseY;
uniform vec3 uRuneColor, uSunDir;
uniform vec3 uElemColor, uElemPos, uHitTint;
uniform float uElemAmt, uElemMode, uElemRadius;
varying vec4 vStoneMeta, vRockTone;
varying vec3 vBossLocalPos, vBossWorldPos, vBossWorldNormal;
varying vec2 vRuneUv;
${BOSS_NOISE_GLSL}
${BOSS_RUNE_CARVE_GLSL}
// 元素命中狀態範圍：以命中點為中心、邊緣用噪聲打散，強度隨時間由 TS 端遞減
float bossElemMask(vec3 wp) {
  if (uElemAmt <= 0.001) return 0.0;
  float d = distance(wp, uElemPos) + (bNoise3(wp * 2.3) - 0.5) * uElemRadius * 0.6;
  return uElemAmt * (1.0 - smoothstep(uElemRadius * 0.3, uElemRadius, d));
}`)
      .replace('#include <color_fragment>', STONE_COLOR_FRAG)
      .replace('#include <roughnessmap_fragment>', STONE_ROUGH_FRAG)
      .replace('#include <lights_fragment_end>', STONE_CEL_LIGHTS_FRAG)
      .replace('#include <emissivemap_fragment>', STONE_EMISSIVE_FRAG);
  }, 'boss-stone-rune-v4');
}

const STONE_COLOR_FRAG = /* glsl */ `
#include <color_fragment>
vec2 bossRuneRes = vec2(0.0);
{
  vec3 lp = vBossLocalPos * 1.15;
  vec3 wp = vBossWorldPos;
  vec3 wn = normalize(vBossWorldNormal);
  float camDist = length(cameraPosition - wp);
  float detailLod = 1.0 - smoothstep(18.0, 62.0, camDist);

  // 1) 水彩暈染與微礦顆粒＋逐塊石材色差（暖灰／冷頁岩／風化砂岩，對齊 T10a 主島石系）
  float drift = bNoise3(lp * 0.85) * 1.5;
  float pool = bFbm3(lp + vec3(drift * 0.42, drift * 0.28, -drift * 0.25));
  float grain = bNoise3(lp * 14.0) * 0.65 + bNoise3(lp * 30.0) * 0.35;
  vec3 tintCold = vec3(0.42, 0.44, 0.46);
  vec3 tintWarm = vec3(0.56, 0.50, 0.43);
  vec3 chunkTint = mix(tintCold, tintWarm, clamp(vRockTone.x, 0.0, 1.0));
  vec3 rgb = mix(diffuseColor.rgb, chunkTint, 0.32) * (0.86 + 0.24 * vRockTone.y);
  rgb *= 0.89 + pool * 0.22 + (grain - 0.5) * 0.16 * detailLod;

  // 2) 傾斜石層紋＋深啡岩層凹縫（跟 IslandRockMaterial strata 寫法）
  float strataC = lp.y * 1.65 + sin(lp.x * 0.55 + lp.z * 0.48) * 0.72 + bNoise3(lp * 0.7) * 1.15;
  float strataBand = sin(strataC * 3.14159);
  float strataCrev = (1.0 - smoothstep(0.0, 0.19, abs(fract(strataC * 0.52) - 0.5))) * detailLod;
  rgb *= 0.93 + 0.08 * strataBand;
  rgb = mix(rgb, vec3(0.11, 0.08, 0.07), strataCrev * 0.46);

  // 3) 雙尺度細裂紋（結構深裂＋微髮絲裂）
  float cMain = 1.0 - abs(bNoise3(lp * 2.5 + vec3(3.1, 1.7, 5.2)) * 2.0 - 1.0);
  float cFine = 1.0 - abs(bNoise3(lp * 6.8 - vec3(1.4, 4.1, 2.9)) * 2.0 - 1.0);
  float cracks = (smoothstep(0.84, 0.96, cMain) * 0.58 + smoothstep(0.89, 0.98, cFine) * 0.38 * detailLod);
  rgb = mix(rgb, vec3(0.06, 0.05, 0.055), clamp(cracks, 0.0, 0.76));

  // 4) 底部偏暗、頂部偏亮（整體身高＋法線朝上雙重層次）
  float heightT = clamp((wp.y - uBossBaseY) / 14.0, 0.0, 1.0);
  rgb *= (0.78 + 0.28 * heightT) * (0.90 + 0.18 * clamp(wn.y * 0.5 + 0.5, 0.0, 1.0));

  // 5) 純 fragment fwidth 崩角高光（結合倒角權重與碎缺噪聲，帶距離衰減防閃爍）
  float chipN = bNoise3(lp * 5.4 + vec3(9.1, 2.7, 4.3));
  float ridgeFw = smoothstep(0.09, 0.44, length(fwidth(wn))) * detailLod;
  float edgeWear = clamp((ridgeFw * 0.82 + vStoneMeta.x * 0.45) * smoothstep(0.22, 0.78, chipN), 0.0, 1.0);
  rgb = mix(rgb, rgb * 1.24 + vec3(0.08, 0.075, 0.068), edgeWear * 0.48);

  // 6) 朝上面與肩膊多層苔蘚＋細草斑點（深淺分明、高頻邊緣碎裂不模糊）＋乾燥地衣
  float upMask = smoothstep(0.36, 0.78, wn.y);
  float mossBroad = bFbm3(lp * 1.45 + vec3(2.3, 0.0, 5.1));
  float mossBreak = bNoise3(lp * 9.5 + vec3(7.1, 3.3, 1.9));
  float mossEdge = smoothstep(0.38, 0.56, mossBroad + (mossBreak - 0.5) * 0.34);
  float mossAmt = clamp(upMask * mossEdge * (0.42 + 0.58 * vStoneMeta.w), 0.0, 0.86);
  vec3 mossCol = mix(vec3(0.13, 0.23, 0.08), vec3(0.31, 0.44, 0.15), clamp(mossBroad * 0.7 + grain * 0.45, 0.0, 1.0));
  float grassMask = smoothstep(0.56, 0.85, wn.y) * smoothstep(0.48, 0.74, bNoise3(lp * 4.8)) * detailLod * mossAmt;
  vec3 grassCol = mix(vec3(0.34, 0.49, 0.16), vec3(0.52, 0.62, 0.21), mossBreak);
  float lichen = smoothstep(0.70, 0.83, bNoise3(lp * 7.2 + vec3(1.5, 3.7, 2.2))) * (1.0 - upMask * 0.7);
  rgb = mix(rgb, vec3(0.45, 0.49, 0.38), lichen * 0.34);
  rgb = mix(rgb, mossCol, mossAmt * 0.80);
  rgb = mix(rgb, grassCol, grassMask * 0.55);

  // 7) 胸口核心石框燒灼邊緣壓黑＋刻入石面凹槽符文壓暗
  rgb = mix(rgb, vec3(0.08, 0.05, 0.04), clamp(vRockTone.z * 0.82, 0.0, 0.85));
  bossRuneRes = evalCarvedRune(lp, vRuneUv, vStoneMeta.y, vRockTone.w, uBossTime);
  rgb = mix(rgb, vec3(0.045, 0.032, 0.028), bossRuneRes.x * 0.90);
  // 8) 元素命中狀態：火燒焦、冰結霜、土沾泥塵（雷／風只有自發光紋路）
  {
    float em = bossElemMask(vBossWorldPos);
    if (em > 0.0) {
      if (uElemMode < 1.5) {
        rgb = mix(rgb, rgb * vec3(0.22, 0.17, 0.15), em * 0.82);
      } else if (uElemMode < 2.5) {
        float crystal = smoothstep(0.35, 0.75, bNoise3(vBossWorldPos * 6.5));
        rgb = mix(rgb, vec3(0.86, 0.95, 1.0), em * (0.58 + crystal * 0.36));
      } else if (uElemMode > 4.5 && uElemMode < 5.5) {
        rgb = mix(rgb, vec3(0.46, 0.37, 0.27), em * 0.55);
      }
    }
  }
  // R2-1（第 2 次面試官評審：命中成隻變白、似鬼魂冇輪廓）：底色只輕微偏暖，主要閃光改喺輪廓邊緣
  rgb = mix(rgb, uHitTint, uHitFlash * 0.12);
  diffuseColor.rgb = rgb;
}
`;

const STONE_ROUGH_FRAG = /* glsl */ `
#include <roughnessmap_fragment>
{
  float nVar = clamp(length(fwidth(normalize(vBossWorldNormal))) * 0.32, 0.0, 0.16);
  roughnessFactor = clamp(max(roughnessFactor, 0.88) + nVar, 0.88, 0.99);
}
`;

const STONE_CEL_LIGHTS_FRAG = /* glsl */ `
#include <lights_fragment_end>
{
  // 3 級手繪 cel 分層光（以 fwidth 柔化邊界，保留場景平行光與 CSM 陰影互動）
  vec3 wnC = normalize(vBossWorldNormal);
  float ndl = dot(wnC, uSunDir);
  float fw = clamp(abs(fwidth(ndl)) * 1.2 + 0.04, 0.04, 0.14);
  float celLo = smoothstep(0.14 - fw, 0.14 + fw, ndl);
  float celHi = smoothstep(0.58 - fw, 0.58 + fw, ndl);
  float celGain = 0.72 + celLo * 0.28 + celHi * 0.18;
  reflectedLight.directDiffuse *= mix(1.0, celGain, 0.55);
  // 暗面微弱暖灰反彈補光（位於間接漫反射，無燈時自然歸零，不膨脹 glow ratio）
  float shadowSide = 1.0 - smoothstep(-0.20, 0.45, ndl);
  reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.22, 0.20, 0.19) * shadowSide * 0.35;
}
`;

const STONE_EMISSIVE_FRAG = /* glsl */ `
#include <emissivemap_fragment>
{
  float relH = vBossWorldPos.y - uBossBaseY;
  float deathMask = uDeathSweep < 0.0 ? 1.0 : smoothstep(uDeathSweep - 0.8, uDeathSweep + 1.6, relH);
  float pulseSpd = mix(1.9, 5.0, uEnrageFactor);
  float wave = 0.76 + 0.24 * sin(uBossTime * pulseSpd + vBossLocalPos.y * 1.8 + vBossLocalPos.x * 1.1);
  float fistCharge = vStoneMeta.z * uFistBoost * 1.35;
  float hitSurge = uHitFlash * 1.65 + uWeakPointFlash * 2.4;

  // 刻入凹槽符文自發光（受擊時沿凹槽與分叉瞬間閃亮）
  // V5（面試官評審：Boss 石頭質感平、冇發光裂紋）：符文基礎亮度提高，核心蓄力（光束）時全身符文一齊變亮，
  // 玩家由 Boss 身體都睇得出佢準備出大招
  float runeRaw = bossRuneRes.y * (1.15 + fistCharge + hitSurge + uCoreCharge * 1.4) * wave * uRunePower * deathMask;
  vec3 warmPeak = mix(vec3(1.0, 0.84, 0.48), vec3(1.0, 0.40, 0.20), uEnrageFactor);
  vec3 hitHot = uHitTint;
  vec3 runeCol = mix(uRuneColor, warmPeak, clamp(runeRaw * 0.25, 0.0, 0.42));
  runeCol = mix(runeCol, hitHot, clamp(hitSurge * 0.38, 0.0, 0.72));
  vec3 runeLight = runeCol * (1.0 - exp(-runeRaw * 1.10)) * 1.55;

  // 胸口石框被核心燒熱的橙色邊緣（隨核心呼吸與蓄力緩慢明滅）
  float scorchPulse = (0.78 + 0.22 * sin(uBossTime * 1.85)) * (1.0 + uCoreCharge * 0.85);
  float scorchAmt = vRockTone.z * scorchPulse * uRunePower * deathMask;
  vec3 scorchCol = mix(vec3(1.0, 0.36, 0.06), vec3(1.0, 0.14, 0.04), uEnrageFactor);
  vec3 scorchGlow = scorchCol * (1.0 - exp(-scorchAmt * 1.15)) * 0.72;

  // 輕量夕陽暖輪廓光（控制低於 glow 門檻，不造成誤判）
  vec3 wnE = normalize(vBossWorldNormal);
  vec3 vdE = normalize(cameraPosition - vBossWorldPos);
  float fr = pow(1.0 - clamp(dot(wnE, vdE), 0.0, 1.0), 3.2);
  float sunFace = smoothstep(-0.15, 0.85, dot(wnE, uSunDir));
  vec3 sunsetRim = vec3(0.95, 0.50, 0.18) * fr * (0.25 + 0.75 * sunFace) * 0.15;

  // 元素命中自發光：火＝裂縫餘燼閃爍、冰＝霜面閃點加冷光邊、雷＝跳動電紋、風＝橫向流紋、大招＝金光脈動
  vec3 elemGlow = vec3(0.0);
  {
    float em = bossElemMask(vBossWorldPos);
    if (em > 0.0) {
      vec3 wp = vBossWorldPos;
      if (uElemMode < 1.5) {
        // 燒紅裂紋脈絡（噪聲等值線）＋上升火星點
        float vein = 1.0 - smoothstep(0.0, 0.055, abs(bNoise3(wp * 2.6) - 0.5));
        float vein2 = 1.0 - smoothstep(0.0, 0.04, abs(bNoise3(wp * 5.3 + vec3(3.1)) - 0.5));
        float ember = step(0.9, bNoise3(wp * 14.0 + vec3(0.0, -uBossTime * 2.2, 0.0)));
        float flick = 0.78 + 0.22 * sin(uBossTime * 23.0 + wp.x * 7.0);
        vec3 hotCol = mix(uElemColor, vec3(1.0, 0.85, 0.45), vein * 0.4);
        elemGlow = hotCol * em * (vein * 4.8 + vein2 * 2.2 * em + ember * 2.4 + 0.1) * flick;
      } else if (uElemMode < 2.5) {
        float spark = step(0.92, bNoise3(wp * 26.0 + vdE * 3.0));
        elemGlow = uElemColor * em * (fr * 2.4 + spark * 2.6 + 0.16);
      } else if (uElemMode < 3.5) {
        float t = floor(uBossTime * 22.0);
        float n = bNoise3(wp * 3.4 + vec3(t * 1.7, t * 0.9, -t * 1.3));
        float line = 1.0 - smoothstep(0.0, 0.045, abs(n - 0.5));
        elemGlow = uElemColor * em * line * 3.2;
      } else if (uElemMode < 4.5) {
        float sw = sin(wp.y * 16.0 + bNoise3(wp * 2.0) * 4.0 - uBossTime * 26.0);
        elemGlow = uElemColor * em * smoothstep(0.82, 1.0, sw) * 1.4;
      } else if (uElemMode > 5.5) {
        elemGlow = uElemColor * em * (0.6 + 0.4 * sin(uBossTime * 14.0)) * 1.6;
      }
    }
  }

  // R4-6：受擊全身底光 0.1 → 0.32（第 4 次評審：Boss 命中冇閃白），邊緣光照舊
  totalEmissiveRadiance += runeLight + scorchGlow + sunsetRim + uHitTint * uHitFlash * (0.32 + fr * 2.6) + elemGlow * deathMask;
}
`;
