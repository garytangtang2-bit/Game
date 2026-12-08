import { Color, MeshStandardMaterial, Vector3 } from 'three';
import { getStoneTextures } from '../../arena/ProceduralStoneTex';
import { addShaderPatch } from '../../render/ShaderPatches';

/** Boss 材質共用著色器 uniforms（供 AI／受擊／狂暴／蓄力每幀 O(1) 驅動） */
export interface BossMaterialUniforms {
  readonly uBossTime: { value: number };
  readonly uRuneColor: { value: Color };
  readonly uRunePower: { value: number };
  readonly uHitFlash: { value: number };
  readonly uWeakPointFlash: { value: number };
  readonly uCoreCharge: { value: number };
  readonly uFistBoost: { value: number };
  readonly uEnrageFactor: { value: number };
  /** 死亡符文自下而上熄滅掃描高度（相對腳底公尺；< 0 表示未死亡） */
  readonly uDeathSweep: { value: number };
  readonly uBossBaseY: { value: number };
  readonly uSunDir: { value: Vector3 };
}

/** 巨型石魔像全套共享材質（共 4 種材質，確保全體 draw calls ≤ 25） */
export interface BossMaterialSet {
  /** 主石體＋窄符文溝槽材質（深暖灰褐劈面古石＋苔蘚／地衣／邊緣磨損／墨縫／窄符文發光） */
  readonly stoneRune: MeshStandardMaterial;
  /** 肩背古堡斷柱、石環、青苔、小灌木、草簇與垂藤材質 */
  readonly mossDecor: MeshStandardMaterial;
  /** 胸口弱點核心＋雙狹窄眼縫熔金發光材質 */
  readonly coreGlow: MeshStandardMaterial;
  /** 斷臂／死亡／投石動態岩石碎片材質 */
  readonly debrisRock: MeshStandardMaterial;
  readonly uniforms: BossMaterialUniforms;
  dispose(): void;
}

/** 暖橙金符文色（常態，#ffb24a）與狂暴血紅符文色 */
export const RUNE_COLOR_NORMAL = new Color('#ffb24a');
export const RUNE_COLOR_ENRAGED = new Color('#ff2214');

const BOSS_NOISE_GLSL = /* glsl */ `
float bHash3(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float bNoise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(bHash3(i), bHash3(i + vec3(1,0,0)), f.x),
        mix(bHash3(i + vec3(0,1,0)), bHash3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(bHash3(i + vec3(0,0,1)), bHash3(i + vec3(1,0,1)), f.x),
        mix(bHash3(i + vec3(0,1,1)), bHash3(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
float bFbm3(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * bNoise3(p);
    p = p * 2.05 + vec3(7.3, 11.1, 4.7);
    a *= 0.48;
  }
  return v;
}
`;

/**
 * 建立巨型石魔像共用材質：
 * - 參考 00GameDevs `stone-arch.js`（createWatercolorMaterial）與 `angular-rock.js`；
 * - 沿用 `ProceduralStoneTex` 法線與粗糙度細節，頂點色負責深暖灰褐逐面色差；
 * - 發光嚴格限定於 `aStoneMeta.y > 0.5`（接縫窄符文溝槽與胸／臂刻線，≤ 8% 表面積），
 *   一般石面絕不出現橙色斑塊。
 */
export function createBossMaterials(sunDir: Vector3): BossMaterialSet {
  const stoneTex = getStoneTextures();
  const uniforms: BossMaterialUniforms = {
    uBossTime: { value: 0 },
    uRuneColor: { value: RUNE_COLOR_NORMAL.clone() },
    uRunePower: { value: 1.0 },
    uHitFlash: { value: 0 },
    uWeakPointFlash: { value: 0 },
    uCoreCharge: { value: 0 },
    uFistBoost: { value: 0 },
    uEnrageFactor: { value: 0 },
    uDeathSweep: { value: -2.0 },
    uBossBaseY: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
  };

  const stoneRune = new MeshStandardMaterial({
    color: new Color('#ffffff'),
    normalMap: stoneTex.normal,
    roughnessMap: stoneTex.roughness,
    roughness: 0.93,
    metalness: 0.04,
    vertexColors: true,
  });
  stoneRune.normalScale.set(0.65, 0.65);
  patchStoneRuneShader(stoneRune, uniforms);

  const mossDecor = new MeshStandardMaterial({
    color: new Color('#ffffff'),
    roughness: 0.90,
    metalness: 0.03,
    vertexColors: true,
  });
  patchMossDecorShader(mossDecor, uniforms);

  const coreGlow = new MeshStandardMaterial({
    color: new Color('#ffb24a'),
    emissive: new Color('#ff9a2e'),
    emissiveIntensity: 1.35,
    roughness: 0.28,
    metalness: 0.10,
    vertexColors: true,
  });
  patchCoreGlowShader(coreGlow, uniforms);

  const debrisRock = new MeshStandardMaterial({
    color: new Color('#ffffff'),
    normalMap: stoneTex.normal,
    roughnessMap: stoneTex.roughness,
    roughness: 0.94,
    metalness: 0.04,
    vertexColors: true,
  });
  debrisRock.normalScale.set(0.6, 0.6);
  patchDebrisShader(debrisRock, uniforms);

  return {
    stoneRune, mossDecor, coreGlow, debrisRock, uniforms,
    dispose(): void {
      stoneRune.dispose();
      mossDecor.dispose();
      coreGlow.dispose();
      debrisRock.dispose();
    },
  };
}

/**
 * 主石體＋窄符文溝槽著色器修補：
 * - 深暖灰褐古石＋水彩濃淡顆粒＋朝上面青苔＋地衣斑點＋硬稜邊緣磨損高光＋墨暗細縫；
 * - 自發光嚴格只出現於 `vStoneMeta.y > 0.5`（顯式接縫符文條與胸／前臂刻線），絕不覆蓋岩面。
 */
function patchStoneRuneShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aStoneMeta;
varying vec4 vStoneMeta;
varying vec3 vBossLocalPos;
varying vec3 vBossWorldPos;
varying vec3 vBossWorldNormal;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vStoneMeta = aStoneMeta;
vBossLocalPos = position;
vec4 bWp = modelMatrix * vec4(transformed, 1.0);
vBossWorldPos = bWp.xyz;
vBossWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uBossTime, uRunePower, uHitFlash, uFistBoost, uEnrageFactor, uDeathSweep, uBossBaseY;
uniform vec3 uRuneColor, uSunDir;
varying vec4 vStoneMeta;
varying vec3 vBossLocalPos, vBossWorldPos, vBossWorldNormal;
${BOSS_NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 lp = vBossLocalPos * 1.15;
  vec3 wn = normalize(vBossWorldNormal);
  // 1) 00GameDevs createWatercolorMaterial 風格：石材水彩暈染、微礦粒與鑿痕肌理
  float drift = bNoise3(lp * 0.9) * 1.6;
  float pool = bFbm3(lp + vec3(drift * 0.45, drift * 0.3, -drift * 0.25));
  float grain = bNoise3(lp * 16.0);
  float finePits = bNoise3(lp * 34.0);
  float bloom = smoothstep(0.32, 0.78, pool);
  vec3 warmDust = vec3(0.56, 0.50, 0.43);
  diffuseColor.rgb = mix(diffuseColor.rgb, warmDust, 0.14 * bloom);
  diffuseColor.rgb *= 0.86 + pool * 0.24 + (grain - 0.5) * 0.16 + (finePits - 0.5) * 0.08;

  // 2) 地衣斑點（lichen spots）：乾燥淺灰綠／赭白小斑塊點綴於朝外風化面
  float lichenMacro = bNoise3(lp * 1.65 + vec3(4.2, 1.9, 7.1));
  float lichenSpot = smoothstep(0.66, 0.80, bNoise3(lp * 6.8 + vec3(1.5, 3.7, 2.2)))
    * smoothstep(0.42, 0.72, lichenMacro) * (1.0 - vStoneMeta.y);
  vec3 lichenCol = vec3(0.46, 0.50, 0.39);
  diffuseColor.rgb = mix(diffuseColor.rgb, lichenCol, lichenSpot * 0.42);

  // 3) 朝上面青苔（moss on top-facing surfaces）：世界法線朝上且避開符文溝槽
  float upMask = smoothstep(0.46, 0.82, wn.y);
  float mossPatch = smoothstep(0.36, 0.70, bFbm3(lp * 1.4 + vec3(2.3, 0.0, 5.1)));
  float mossAmt = clamp(upMask * mossPatch * (0.48 + 0.52 * vStoneMeta.w), 0.0, 0.82) * (1.0 - vStoneMeta.y);
  vec3 mossCol = mix(vec3(0.16, 0.26, 0.10), vec3(0.28, 0.38, 0.14), grain);
  diffuseColor.rgb = mix(diffuseColor.rgb, mossCol, mossAmt);

  // 4) 墨暗石縫與岩紋細裂（ink-dark crevices，純深色不發光）
  float crackField = 1.0 - abs(bNoise3(lp * 2.4 + vec3(3.1, 1.7, 5.2)) * 2.0 - 1.0);
  float fineCrack = 1.0 - abs(bNoise3(lp * 5.6 - vec3(1.4, 4.1, 2.9)) * 2.0 - 1.0);
  float inkCrevice = (smoothstep(0.84, 0.96, crackField) * 0.55 + smoothstep(0.88, 0.98, fineCrack) * 0.35) * (1.0 - vStoneMeta.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.04, 0.05), clamp(inkCrevice, 0.0, 0.72));

  // 5) 稜角邊緣磨損高光（edge wear highlights）：結合幾何倒角權重與螢幕空間法線曲率
  float edgeCurv = clamp(length(fwidth(wn)) * 1.8, 0.0, 1.0);
  float wear = clamp((vStoneMeta.x * 0.65 + edgeCurv * 0.75) * (0.65 + 0.35 * grain), 0.0, 1.0)
    * (1.0 - mossAmt * 0.85) * (1.0 - vStoneMeta.y);
  vec3 wearCol = vec3(0.62, 0.56, 0.50);
  diffuseColor.rgb = mix(diffuseColor.rgb, wearCol, wear * 0.38);

  // 符文溝槽底色壓暗成暗啡石縫，邊緣自然過渡回古石色
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.055, 0.036, 0.028), smoothstep(0.15, 0.85, vStoneMeta.y) * 0.88);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), uHitFlash * 0.78);
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  // 發光僅嚴格限定於石縫中央幼符文線（vStoneMeta.y > 0.62），一般石面與石縫邊緣為 0
  float channel = smoothstep(0.62, 0.96, vStoneMeta.y);
  float pulseSpeed = mix(2.0, 5.2, uEnrageFactor);
  float wave = 0.78 + 0.22 * sin(uBossTime * pulseSpeed + vBossLocalPos.y * 1.9 + vBossLocalPos.x * 1.1);
  float crackMod = 0.80 + 0.20 * bNoise3(vBossLocalPos * 7.5);
  float fistCharge = vStoneMeta.z * uFistBoost * 1.45;
  // 死亡階段由腳底向頭頂逐段熄滅符文（smoothstep 2.2 m 過渡帶）
  float relH = vBossWorldPos.y - uBossBaseY;
  float deathMask = uDeathSweep < 0.0 ? 1.0 : smoothstep(uDeathSweep - 0.8, uDeathSweep + 1.6, relH);
  float runeRaw = channel * (0.95 + fistCharge) * wave * crackMod * uRunePower * deathMask;
  // 暖橙金符文光（狂暴自動轉血紅），避免混白過曝，HDR 強度僅令 Bloom 輕微起光
  vec3 warmPeak = mix(vec3(1.0, 0.78, 0.36), vec3(1.0, 0.34, 0.18), uEnrageFactor);
  vec3 runeCol = mix(uRuneColor, warmPeak, clamp(runeRaw * 0.22, 0.0, 0.35));
  vec3 runeLight = runeCol * (1.0 - exp(-runeRaw * 1.15)) * 1.22;

  // 夕陽暖金輪廓光（sunset rim light）
  vec3 wn = normalize(vBossWorldNormal);
  vec3 vd = normalize(cameraPosition - vBossWorldPos);
  float fresnel = pow(1.0 - clamp(dot(wn, vd), 0.0, 1.0), 3.0);
  float sunFace = smoothstep(-0.15, 0.85, dot(wn, uSunDir));
  vec3 sunsetRim = vec3(1.0, 0.52, 0.18) * fresnel * (0.28 + 0.72 * sunFace) * 0.40;
  totalEmissiveRadiance += runeLight + sunsetRim + vec3(0.96, 0.97, 1.0) * uHitFlash * 1.15;
}`);
  }, 'boss-stone-rune-v3');
}

/** 肩背古堡斷柱／石環／小灌木／草簇／垂藤修補（隨風輕擺＋水彩石紋與葉粒＋夕陽輪廓光） */
function patchMossDecorShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aWindWeight;
uniform float uBossTime;
varying vec3 vDecorWorldPos;
varying vec3 vDecorNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
if (aWindWeight > 0.01) {
  float sw = sin(uBossTime * 2.2 + position.x * 2.5 + position.z * 2.1) * 0.14 * aWindWeight;
  transformed.x += sw;
  transformed.z += cos(uBossTime * 1.85 + position.y * 2.3) * 0.09 * aWindWeight;
}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vDecorWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vDecorNormal = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uHitFlash;
uniform vec3 uSunDir;
varying vec3 vDecorWorldPos, vDecorNormal;
${BOSS_NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float wash = bFbm3(vDecorWorldPos * 1.35);
  float grain = bNoise3(vDecorWorldPos * 11.0) - 0.5;
  diffuseColor.rgb *= (0.85 + wash * 0.26 + grain * 0.10);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), uHitFlash * 0.6);
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec3 wn = normalize(vDecorNormal);
  vec3 vd = normalize(cameraPosition - vDecorWorldPos);
  float fr = pow(1.0 - clamp(dot(wn, vd), 0.0, 1.0), 2.8);
  float sunFace = smoothstep(-0.15, 0.85, dot(wn, uSunDir));
  totalEmissiveRadiance += vec3(0.98, 0.52, 0.18) * fr * (0.30 + 0.70 * sunFace) * 0.34;
}`);
  }, 'boss-moss-decor-v2');
}

/** 胸口弱點核心＋狹窄雙眼縫修補（高亮度熔金脈動、狂暴轉紅、受擊閃白、死亡熄滅） */
function patchCoreGlowShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vCoreLocal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vCoreLocal = position;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uBossTime, uRunePower, uHitFlash, uWeakPointFlash, uCoreCharge, uEnrageFactor, uDeathSweep;
uniform vec3 uRuneColor;
varying vec3 vCoreLocal;
${BOSS_NOISE_GLSL}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float swirl = bFbm3(vCoreLocal * 2.8 + vec3(0.0, -uBossTime * 1.35, uBossTime * 0.75));
  float pulse = 0.82 + 0.18 * sin(uBossTime * mix(3.2, 7.2, uEnrageFactor));
  float deathFade = uDeathSweep < 0.0 ? 1.0 : smoothstep(13.5, 9.5, uDeathSweep);
  float power = (1.15 + uCoreCharge * 2.4) * pulse * uRunePower * deathFade;
  vec3 corePeak = mix(vec3(1.0, 0.84, 0.48), vec3(1.0, 0.40, 0.20), uEnrageFactor);
  vec3 hot = mix(uRuneColor, corePeak, clamp(0.28 + swirl * 0.38 + uCoreCharge * 0.38, 0.0, 0.85));
  vec3 glow = hot * (1.0 - exp(-power * 1.1)) * 2.05;
  totalEmissiveRadiance = glow + vec3(1.0) * (uHitFlash * 2.2 + uWeakPointFlash * 4.5);
}`);
  }, 'boss-core-glow-v3');
}

/** 碎片池石塊修補（深暖灰褐稜岩＋邊緣磨損＋夕陽邊光，無橙斑） */
function patchDebrisShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aStoneMeta;
varying vec4 vDebrisMeta;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vDebrisMeta = aStoneMeta;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec4 vDebrisMeta;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb * 0.92, vec3(0.58, 0.52, 0.46), vDebrisMeta.x * 0.28);`);
  }, 'boss-debris-v2');
}
