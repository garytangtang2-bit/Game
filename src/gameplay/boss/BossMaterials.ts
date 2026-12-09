import { Color, MeshStandardMaterial, Vector3 } from 'three';
import { getStoneTextures } from '../../arena/ProceduralStoneTex';
import { addShaderPatch } from '../../render/ShaderPatches';
import { patchBossCoreShader } from './BossCoreShader';
import { BOSS_NOISE_GLSL } from './BossStoneRunesGlsl';
import { patchBossStoneShader } from './BossStoneShader';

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
  /** 元素命中狀態（BossElementStatus 寫入）：顏色、強度 0..1、模式（1 火 2 冰 3 雷 4 風 5 土 6 大招）、中心世界座標、半徑 */
  readonly uElemColor: { value: Color };
  readonly uElemAmt: { value: number };
  readonly uElemMode: { value: number };
  readonly uElemPos: { value: Vector3 };
  readonly uElemRadius: { value: number };
  /** 受擊閃光顏色（按元素染色，以前一律白色） */
  readonly uHitTint: { value: Color };
}

/** 巨型石魔像全套共享材質（維持 4 種材質，0 額外 draw calls，確保全體 draw calls ≤ 25） */
export interface BossMaterialSet {
  readonly stoneRune: MeshStandardMaterial;
  readonly mossDecor: MeshStandardMaterial;
  readonly coreGlow: MeshStandardMaterial;
  readonly debrisRock: MeshStandardMaterial;
  readonly uniforms: BossMaterialUniforms;
  dispose(): void;
}

/** 暖橙金符文色（常態，#ffb24a）與狂暴血紅符文色 */
export const RUNE_COLOR_NORMAL = new Color('#ffb24a');
export const RUNE_COLOR_ENRAGED = new Color('#ff2214');

/** 建立巨型石魔像共用材質（T12b：層次石材＋凹槽分叉符文＋嵌入式分層核心＋金屬護片鎖鏈） */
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
    uElemColor: { value: new Color(1, 0.4, 0.1) },
    uElemAmt: { value: 0 },
    uElemMode: { value: 0 },
    uElemPos: { value: new Vector3() },
    uElemRadius: { value: 1 },
    uHitTint: { value: new Color(0.95, 0.92, 0.86) },
  };

  const stoneRune = new MeshStandardMaterial({
    color: new Color('#ffffff'),
    normalMap: stoneTex.normal,
    roughnessMap: stoneTex.roughness,
    roughness: 0.92,
    metalness: 0.04,
    vertexColors: true,
  });
  stoneRune.normalScale.set(0.72, 0.72);
  patchBossStoneShader(stoneRune, uniforms);

  const mossDecor = new MeshStandardMaterial({
    color: new Color('#ffffff'),
    roughness: 0.88,
    metalness: 0.04,
    vertexColors: true,
  });
  patchMossDecorShader(mossDecor, uniforms);

  const coreGlow = new MeshStandardMaterial({
    color: new Color('#261208'),
    emissive: new Color('#ff9a2e'),
    emissiveIntensity: 1.0,
    roughness: 0.36,
    metalness: 0.08,
    vertexColors: true,
  });
  patchBossCoreShader(coreGlow, uniforms);

  const debrisRock = new MeshStandardMaterial({
    color: new Color('#ffffff'),
    normalMap: stoneTex.normal,
    roughnessMap: stoneTex.roughness,
    roughness: 0.93,
    metalness: 0.04,
    vertexColors: true,
  });
  debrisRock.normalScale.set(0.65, 0.65);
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

/** 肩背斷柱／碎石（kind 0）、多層深淺碎邊苔蘚草藤（kind 1）與古代金屬護片鎖鏈（kind 2） */
function patchMossDecorShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aWindWeight;
attribute float aDecorKind;
uniform float uBossTime;
varying vec3 vDecorWorldPos, vDecorNormal;
varying float vDecorKind;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vDecorKind = aDecorKind;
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
varying float vDecorKind;
${BOSS_NOISE_GLSL}`)
      .replace('#include <color_fragment>', DECOR_COLOR_FRAG)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
if (vDecorKind > 1.5) roughnessFactor = 0.44;
else if (vDecorKind > 0.5) roughnessFactor = 0.86;
else roughnessFactor = 0.93;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
if (vDecorKind > 1.5) metalnessFactor = 0.72;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec3 wn = normalize(vDecorNormal);
  vec3 vd = normalize(cameraPosition - vDecorWorldPos);
  float fr = pow(1.0 - clamp(dot(wn, vd), 0.0, 1.0), 3.0);
  float sunFace = smoothstep(-0.15, 0.85, dot(wn, uSunDir));
  totalEmissiveRadiance += vec3(0.95, 0.50, 0.18) * fr * (0.25 + 0.75 * sunFace) * 0.14;
}`);
  }, 'boss-moss-decor-v3');
}

const DECOR_COLOR_FRAG = /* glsl */ `
#include <color_fragment>
{
  vec3 wp = vDecorWorldPos;
  vec3 wn = normalize(vDecorNormal);
  float wash = bFbm3(wp * 1.45);
  float grain = bNoise3(wp * 12.0);
  float fwEdge = smoothstep(0.10, 0.45, length(fwidth(wn)));
  if (vDecorKind > 1.5) {
    // 古代風化青銅護片／鐵鎖鏈：凹處銅綠銹漬＋稜邊古銅磨亮高光
    float patina = smoothstep(0.56, 0.80, bNoise3(wp * 3.8 + vec3(4.1, 1.7, 2.3))) * (1.0 - fwEdge * 0.7);
    diffuseColor.rgb *= 0.84 + wash * 0.28 + (grain - 0.5) * 0.12;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.36, 0.30), patina * 0.42);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.63, 0.42), fwEdge * 0.42);
  } else if (vDecorKind > 0.5) {
    // 苔蘚／灌木／草簇：深淺明暗分層＋高頻碎邊侵蝕（去除圓滾球邊緣感）
    vec3 vdF = normalize(cameraPosition - wp);
    float edgeSil = 1.0 - abs(dot(wn, vdF));
    float ragged = bNoise3(wp * 11.5 + vec3(1.3, 4.7, 2.9));
    if (edgeSil > 0.74 && ragged < 0.42) discard;
    float shadeBand = 0.72 + 0.38 * smoothstep(0.25, 0.78, wash + wn.y * 0.28);
    diffuseColor.rgb *= shadeBand * (0.88 + grain * 0.24);
  } else {
    // 斷柱與肩背碎石：石層細紋＋fwidth 崩角磨白
    float strata = sin(wp.y * 2.2 + bNoise3(wp * 0.9) * 1.4);
    diffuseColor.rgb *= (0.86 + wash * 0.24 + strata * 0.06 + (grain - 0.5) * 0.12);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.22 + vec3(0.06), fwEdge * 0.36);
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.92, 0.86), uHitFlash * 0.34);
}
`;

/** 碎片池石塊修補（對齊主石體色差＋fwidth 崩角高光，支援 InstancedMesh） */
function patchDebrisShader(mat: MeshStandardMaterial, u: BossMaterialUniforms): void {
  addShaderPatch(mat, (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aStoneMeta;
attribute vec4 aRockTone;
varying vec4 vDebrisMeta, vDebrisTone;
varying vec3 vDebrisWorldNorm;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vDebrisMeta = aStoneMeta;
vDebrisTone = aRockTone;
mat3 dMat = mat3(modelMatrix);
#ifdef USE_INSTANCING
  dMat = dMat * mat3(instanceMatrix);
#endif
vDebrisWorldNorm = normalize(dMat * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec4 vDebrisMeta, vDebrisTone;
varying vec3 vDebrisWorldNorm;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float dEdge = smoothstep(0.10, 0.45, length(fwidth(normalize(vDebrisWorldNorm))));
diffuseColor.rgb *= 0.86 + 0.22 * vDebrisTone.y;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.57, 0.50), clamp(vDebrisMeta.x * 0.25 + dEdge * 0.28, 0.0, 0.45));`);
  }, 'boss-debris-v3');
}
