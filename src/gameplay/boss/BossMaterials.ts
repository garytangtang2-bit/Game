import { Color, MeshStandardMaterial, Vector3 } from 'three';
import { getStoneTextures } from '../../arena/ProceduralStoneTex';
import { addShaderPatch } from '../../render/ShaderPatches';

/** Boss 材質共用著色器 uniforms（供 AI／受擊／狂暴／蓄力每幀 O(1) 驅動） */
export interface BossMaterialUniforms {
  readonly uBossTime: { value: number };
  readonly uRuneColor: { value: Color };
  readonly uRunePower: { value: number };
  readonly uHitFlash: { value: number };
  readonly uCoreCharge: { value: number };
  readonly uFistBoost: { value: number };
  readonly uEnrageFactor: { value: number };
  readonly uSunDir: { value: Vector3 };
}

/** 巨型石魔像全套共享材質（共 4 種材質，確保全體 draw calls ≤ 25） */
export interface BossMaterialSet {
  /** 主石體＋發光符文裂紋材質（沿用 ProceduralStoneTex 並疊加 00GameDevs 水彩細節＋符文發光） */
  readonly stoneRune: MeshStandardMaterial;
  /** 肩背青苔、細草、樹根與斷柱裝飾材質（隨風微擺草葉） */
  readonly mossDecor: MeshStandardMaterial;
  /** 胸口弱點核心＋雙眼熔金發光結晶材質 */
  readonly coreGlow: MeshStandardMaterial;
  /** 斷臂／死亡／投石動態岩石碎片材質 */
  readonly debrisRock: MeshStandardMaterial;
  readonly uniforms: BossMaterialUniforms;
  dispose(): void;
}

/** 夕陽配色的熔金橙符文色與狂暴血紅符文色 */
export const RUNE_COLOR_NORMAL = new Color('#ff8c1a');
export const RUNE_COLOR_ENRAGED = new Color('#ff1e12');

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
 * - 參考 00GameDevs `objects/building/stone-arch.js`（createWatercolorMaterial）與 `VISUAL_STANDARD.md` §4；
 * - 直接沿用 `src/arena/ProceduralStoneTex.ts` 程序化石紋（只讀），不引入外部貼圖；
 * - 以頂點屬性 `aRuneSeam`（x=縫隙符文權重、y=拳部蓄力權重）在 shader 中計算自發光熔金符文、受傷閃白與夕陽暖金輪廓光。
 */
export function createBossMaterials(sunDir: Vector3): BossMaterialSet {
  const stoneTex = getStoneTextures();
  const uniforms: BossMaterialUniforms = {
    uBossTime: { value: 0 },
    uRuneColor: { value: RUNE_COLOR_NORMAL.clone() },
    uRunePower: { value: 1.0 },
    uHitFlash: { value: 0 },
    uCoreCharge: { value: 0 },
    uFistBoost: { value: 0 },
    uEnrageFactor: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
  };

  const stoneRune = new MeshStandardMaterial({
    color: new Color('#9a8f96'),
    map: stoneTex.albedo,
    normalMap: stoneTex.normal,
    roughnessMap: stoneTex.roughness,
    roughness: 0.92,
    metalness: 0.06,
    vertexColors: true,
  });
  patchStoneRuneShader(stoneRune, uniforms);

  const mossDecor = new MeshStandardMaterial({
    color: new Color('#ffffff'),
    roughness: 0.88,
    metalness: 0.04,
    vertexColors: true,
  });
  patchMossDecorShader(mossDecor, uniforms);

  const coreGlow = new MeshStandardMaterial({
    color: new Color('#ffba52'),
    emissive: new Color('#ff7b18'),
    emissiveIntensity: 1.8,
    roughness: 0.28,
    metalness: 0.15,
    vertexColors: true,
  });
  patchCoreGlowShader(coreGlow, uniforms);

  const debrisRock = new MeshStandardMaterial({
    color: new Color('#8c828c'),
    map: stoneTex.albedo,
    normalMap: stoneTex.normal,
    roughnessMap: stoneTex.roughness,
    roughness: 0.94,
    metalness: 0.05,
    vertexColors: true,
  });
  patchDebrisShader(debrisRock, uniforms);

  return {
    stoneRune,
    mossDecor,
    coreGlow,
    debrisRock,
    uniforms,
    dispose(): void {
      stoneRune.dispose();
      mossDecor.dispose();
      coreGlow.dispose();
      debrisRock.dispose();
    },
  };
}

/** 主石體＋縫隙熔金符文著色器修補（水彩顏料暈染、3 級夕陽輪廓、縫隙發光符文、受傷閃白） */
function patchStoneRuneShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec2 aRuneSeam;
varying vec2 vRuneSeam;
varying vec3 vBossLocalPos;
varying vec3 vBossWorldPos;
varying vec3 vBossWorldNormal;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vRuneSeam = aRuneSeam;
vBossLocalPos = position;
vec4 bWp = modelMatrix * vec4(transformed, 1.0);
vBossWorldPos = bWp.xyz;
vBossWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uBossTime, uRunePower, uHitFlash, uFistBoost, uEnrageFactor;
uniform vec3 uRuneColor, uSunDir;
varying vec2 vRuneSeam;
varying vec3 vBossLocalPos, vBossWorldPos, vBossWorldNormal;
${BOSS_NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 lp = vBossLocalPos * 0.85;
  float drift = (bNoise3(lp * 1.4) - 0.5) * 0.55;
  float pool = bFbm3(lp + vec3(drift, drift * 0.6, -drift * 0.4));
  float grain = bNoise3(lp * 9.5) - 0.5;
  float ridge = 1.0 - abs(bNoise3(lp * 2.2 + vec3(3.1, 1.7, 5.2)) * 2.0 - 1.0);
  // 00GameDevs createWatercolorMaterial 風格：石材顏料濃淡、粗石顆粒與墨暗深縫
  diffuseColor.rgb *= (0.85 + pool * 0.28 + grain * 0.10);
  float inkCrevice = smoothstep(0.74, 0.95, ridge) * 0.34;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.05, 0.09), inkCrevice);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), uHitFlash * 0.72);
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec3 lp = vBossLocalPos * 1.15;
  float crackA = 1.0 - abs(bNoise3(lp * 1.85 + vec3(1.2, uBossTime * 0.06, 4.3)) * 2.0 - 1.0);
  float crackB = 1.0 - abs(bNoise3(lp * 3.4 - vec3(2.8, 0.9, uBossTime * 0.05)) * 2.0 - 1.0);
  float veinLine = smoothstep(0.84, 0.97, crackA) + smoothstep(0.87, 0.98, crackB) * 0.65;
  // 關節縫隙核心（vRuneSeam.x > 0.75）穩定發光；石塊表面透出脈動符文裂紋
  float seamCore = smoothstep(0.55, 0.96, vRuneSeam.x);
  float pulseSpeed = mix(2.2, 5.4, uEnrageFactor);
  float pulse = 0.78 + 0.22 * sin(uBossTime * pulseSpeed + vBossLocalPos.y * 1.4 + vBossLocalPos.x);
  float fistGlow = vRuneSeam.y * uFistBoost * 1.85;
  float runeRaw = (seamCore * 1.45 + veinLine * (0.55 + vRuneSeam.x * 0.85)) * pulse * uRunePower;
  runeRaw += (seamCore + veinLine * 0.7) * fistGlow * uRunePower;
  // 防過曝壓縮（VISUAL_STANDARD §4：1 - exp(-x)）
  vec3 runeCol = mix(uRuneColor, vec3(1.0, 0.92, 0.75), clamp(runeRaw * 0.28, 0.0, 0.65));
  vec3 runeLight = runeCol * (1.0 - exp(-runeRaw * 1.25)) * 2.6;
  // 夕陽暖金輪廓光
  vec3 wn = normalize(vBossWorldNormal);
  vec3 vd = normalize(cameraPosition - vBossWorldPos);
  float fresnel = pow(1.0 - clamp(dot(wn, vd), 0.0, 1.0), 2.6);
  float sunFace = smoothstep(-0.2, 0.8, dot(wn, uSunDir));
  vec3 sunsetRim = vec3(0.98, 0.48, 0.16) * fresnel * (0.38 + 0.62 * sunFace) * 0.52;
  totalEmissiveRadiance += runeLight + sunsetRim + vec3(0.95, 0.96, 1.0) * uHitFlash * 1.1;
}`);
  }, 'boss-stone-rune-v1');
}

/** 肩背青苔／草叢／樹根／古堡斷柱裝飾修補（細草微風搖曳＋水彩筆觸＋夕陽邊光） */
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
  float sw = sin(uBossTime * 2.3 + position.x * 2.7 + position.z * 2.1) * 0.14 * aWindWeight;
  transformed.x += sw;
  transformed.z += cos(uBossTime * 1.9 + position.y * 2.4) * 0.09 * aWindWeight;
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
  float wash = bFbm3(vDecorWorldPos * 1.1);
  diffuseColor.rgb *= (0.86 + wash * 0.28);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), uHitFlash * 0.55);
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec3 wn = normalize(vDecorNormal);
  vec3 vd = normalize(cameraPosition - vDecorWorldPos);
  float fr = pow(1.0 - clamp(dot(wn, vd), 0.0, 1.0), 2.5);
  float sunFace = smoothstep(-0.2, 0.8, dot(wn, uSunDir));
  totalEmissiveRadiance += vec3(0.95, 0.52, 0.2) * fr * (0.35 + 0.65 * sunFace) * 0.35;
}`);
  }, 'boss-moss-decor-v1');
}

/** 胸口弱點核心＋發光雙眼修補（蓄力過載、狂暴脈動、受擊閃白、死亡熄滅） */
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
uniform float uBossTime, uRunePower, uHitFlash, uCoreCharge, uEnrageFactor;
uniform vec3 uRuneColor;
varying vec3 vCoreLocal;
${BOSS_NOISE_GLSL}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float swirl = bFbm3(vCoreLocal * 2.6 + vec3(0.0, -uBossTime * 1.2, uBossTime * 0.7));
  float pulse = 0.85 + 0.15 * sin(uBossTime * mix(3.4, 7.5, uEnrageFactor));
  float power = (1.1 + uCoreCharge * 2.8) * pulse * uRunePower;
  vec3 hot = mix(uRuneColor, vec3(1.0, 0.96, 0.82), clamp(0.35 + swirl * 0.45 + uCoreCharge * 0.45, 0.0, 1.0));
  vec3 glow = hot * (1.0 - exp(-power * 1.15)) * 3.2;
  totalEmissiveRadiance = glow + vec3(1.0) * uHitFlash * 2.4;
}`);
  }, 'boss-core-glow-v1');
}

/** 碎片池石塊修補（受擊與碎裂時快速熄滅符文餘溫） */
function patchDebrisShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uSunDir;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.rgb *= 0.92;`);
  }, 'boss-debris-v1');
}
