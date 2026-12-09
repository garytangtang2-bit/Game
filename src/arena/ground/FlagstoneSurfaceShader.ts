import { Color, MeshStandardMaterial, Vector2, Vector3 } from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';
import { DEFAULT_SUN_DIR } from '../destruction/StoneSurfacePatch';
import { getStoneTextures } from '../ProceduralStoneTex';

/**
 * 逐塊石板色盤：暖灰、冷灰、帶啡砂岩、風化灰褐與淡紫灰交替，
 * 消除原本整片一模一樣嘅扁平淺紫灰膠片感。
 */
export const FLAGSTONE_WARM_COOL_PALETTE: readonly string[] = [
  '#c8c0b4', // 暖灰石
  '#b6bac8', // 冷青灰石
  '#c2b49e', // 帶啡砂岩石
  '#bcb6ae', // 風化暖褐灰
  '#cdc8be', // 淺石灰岩
  '#b4b2c4', // 淡冷紫灰
  '#a9a296', // 深暖灰褐
  '#c4beb6', // 中性舊石
];

export const CURB_STONE_PALETTE: readonly string[] = [
  '#9f998f',
  '#9698a6',
  '#a89b8a',
  '#8f8b88',
];

const MOSS_TINT = new Color('#526934');
const DIRT_TINT = new Color('#6e5b44');

/** 依固定種子隨機抽取單塊石板顏色（含明顯暖冷／帶啡色差，外緣略沾泥土與青苔） */
export function pickFlagstoneColor(
  rand: () => number,
  isOuter: boolean,
  out: Color,
  palette: readonly string[] = FLAGSTONE_WARM_COOL_PALETTE,
): Color {
  const hex = palette[Math.floor(rand() * palette.length)] ?? '#c8c0b4';
  out.set(hex);
  // 逐塊明度與微色相偏移，確保相鄰石板有自然色差但唔會變彩磚
  const lumaMul = 0.84 + rand() * 0.30;
  out.multiplyScalar(lumaMul);
  out.offsetHSL((rand() - 0.5) * 0.028, (rand() - 0.5) * 0.05, (rand() - 0.5) * 0.045);
  if (isOuter) {
    if (rand() < 0.42) out.lerp(DIRT_TINT, 0.16 + rand() * 0.22);
    if (rand() < 0.34) out.lerp(MOSS_TINT, 0.14 + rand() * 0.20);
  } else if (rand() < 0.18) {
    out.lerp(DIRT_TINT, 0.08 + rand() * 0.12);
  }
  return out;
}

export interface FlagstoneMaterialOptions {
  readonly cacheKey: string;
  readonly roughness?: number;
  readonly normalScale?: number;
  readonly mossStrength?: number;
  readonly wearStrength?: number;
  readonly dirtJointStrength?: number;
  readonly edgeHighlight?: number;
  readonly sunsetRim?: number;
  readonly sunDir?: Vector3;
}

const FLAGSTONE_GLSL_HELPERS = /* glsl */ `
float fsHash2(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float fsNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fsHash2(i), fsHash2(i + vec2(1.0, 0.0)), f.x),
    mix(fsHash2(i + vec2(0.0, 1.0)), fsHash2(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fsFbm2(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * fsNoise2(p);
    p = p * 2.09 + vec2(13.7, 7.3);
    a *= 0.48;
  }
  return v;
}
`;

/**
 * 建立石板路與廣場石板共用嘅程序化石面材質（00GameDevs onBeforeCompile 風格）：
 * - 程序化石紋、礦脈與細坑（隨距離淡出避免閃爍）
 * - 邊緣磨圓暖白高光與細缺口暗角
 * - 行得多嘅路中央／廣場中段微磨亮（降低 roughness + 暖滑光澤）
 * - 石側與縫隙填泥色、暗線陰影與縫隙青苔
 */
export function createFlagstoneMaterial(opts: FlagstoneMaterialOptions): MeshStandardMaterial {
  const tex = getStoneTextures();
  const ns = opts.normalScale ?? 1.42;
  const mat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    map: tex.albedo,
    normalMap: tex.normal,
    normalScale: new Vector2(ns, ns),
    roughnessMap: tex.roughness,
    roughness: opts.roughness ?? 0.86,
    metalness: 0.03,
  });

  const sun = (opts.sunDir ?? DEFAULT_SUN_DIR).clone().normalize();
  const mossStrength = opts.mossStrength ?? 0.30;
  const wearStrength = opts.wearStrength ?? 0.85;
  const dirtJoint = opts.dirtJointStrength ?? 0.88;
  const edgeHi = opts.edgeHighlight ?? 0.56;
  const sunsetRim = opts.sunsetRim ?? 0.28;

  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms.uFsSunDir = { value: sun };
      shader.uniforms.uFsParamsA = { value: new Vector3(mossStrength, wearStrength, dirtJoint) };
      shader.uniforms.uFsParamsB = { value: new Vector3(edgeHi, sunsetRim, 0) };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vFsWorldPos;
varying vec3 vFsWorldNorm;
varying vec3 vFsLocalPos;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
vFsLocalPos = position;
vec4 fsWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  fsWp = instanceMatrix * fsWp;
#endif
fsWp = modelMatrix * fsWp;
vFsWorldPos = fsWp.xyz;
vec3 fsWn = objectNormal;
#ifdef USE_INSTANCING
  mat3 fsIm = mat3(instanceMatrix);
  vec3 fsS2 = vec3(dot(fsIm[0], fsIm[0]), dot(fsIm[1], fsIm[1]), dot(fsIm[2], fsIm[2]));
  fsWn = fsIm * (fsWn / max(fsS2, vec3(1e-5)));
#endif
vFsWorldNorm = normalize(mat3(modelMatrix) * fsWn);`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uFsSunDir;
uniform vec3 uFsParamsA;
uniform vec3 uFsParamsB;
varying vec3 vFsWorldPos;
varying vec3 vFsWorldNorm;
varying vec3 vFsLocalPos;
${FLAGSTONE_GLSL_HELPERS}`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
float fsTrafficWear = 0.0;
float fsBevelPolish = 0.0;
{
  vec2 xz = vFsWorldPos.xz;
  vec3 wn = normalize(vFsWorldNorm);
  float camDist = distance(vFsWorldPos, cameraPosition);
  // 遠處淡出高頻石粒與細坑，避免鏡頭移動時閃爍
  float detailFade = 1.0 - smoothstep(20.0, 44.0, camDist);

  // 1) 程序化石紋、礦脈與細坑
  float macroWash = fsFbm2(xz * 0.52 + vec2(3.1, 7.4));
  float veinField = 1.0 - abs(fsNoise2(xz * 2.15 + vec2(macroWash * 1.4)) * 2.0 - 1.0);
  float microGrain = (fsNoise2(xz * 15.0) - 0.5) * detailFade;
  float pitNoise = fsNoise2(xz * 11.5 + vec2(17.3, 9.2));
  float pits = smoothstep(0.76, 0.93, pitNoise) * detailFade;
  float crackLine = smoothstep(0.84, 0.97, veinField) * detailFade;

  vec3 stoneCol = diffuseColor.rgb;
  // 暖灰／冷灰水彩肌理起伏＋細坑壓暗＋微裂紋
  stoneCol *= (0.86 + macroWash * 0.26 + microGrain * 0.13);
  stoneCol = mix(stoneCol, stoneCol * 0.58 + vec3(0.04, 0.03, 0.02), pits * 0.52);
  stoneCol = mix(stoneCol, vec3(0.16, 0.13, 0.12), crackLine * 0.44);

  // 2) 邊緣磨圓高光與缺口暗影
  float radial = max(abs(vFsLocalPos.x), abs(vFsLocalPos.z));
  float bevelBand = smoothstep(0.30, 0.45, radial) * smoothstep(0.18, 0.46, vFsLocalPos.y);
  float bevelSlope = 1.0 - abs(wn.y);
  float edgeMask = clamp(bevelBand * 0.72 + smoothstep(0.12, 0.52, bevelSlope) * smoothstep(0.15, 0.42, vFsLocalPos.y) * 0.65, 0.0, 1.0);
  float chip = smoothstep(0.74, 0.90, fsNoise2(xz * 6.8 + vec2(5.4, 12.1))) * edgeMask * detailFade;
  fsBevelPolish = edgeMask * (1.0 - chip);
  stoneCol = mix(stoneCol, stoneCol * 1.26 + vec3(0.06, 0.05, 0.035), fsBevelPolish * uFsParamsB.x * 0.55);
  stoneCol *= (1.0 - chip * 0.30);

  // 3) 行得多嘅中間位磨亮少少（主南北古道中線＋中心廣場）
  float mainAxisWear = 1.0 - smoothstep(0.55, 2.35, abs(xz.x + sin(xz.y * 0.11) * 0.75));
  float plazaWear = 1.0 - smoothstep(1.8, 4.8, length(xz));
  float wearPatch = 0.65 + 0.35 * macroWash;
  fsTrafficWear = clamp(max(mainAxisWear * 0.85, plazaWear) * wearPatch * smoothstep(0.32, 0.48, vFsLocalPos.y), 0.0, 1.0) * uFsParamsA.y;
  stoneCol = mix(stoneCol, stoneCol * 1.08 + vec3(0.025, 0.02, 0.012), fsTrafficWear * 0.45);

  // 4) 石縫填泥色同暗線（石側與底部壓深泥土陰影＋縫隙青苔）
  float sideMask = 1.0 - smoothstep(0.12, 0.40, vFsLocalPos.y);
  float baseAO = 1.0 - smoothstep(-0.48, 0.24, vFsLocalPos.y);
  vec3 dirtCol = mix(vec3(0.24, 0.19, 0.14), vec3(0.36, 0.29, 0.21), macroWash);
  stoneCol = mix(stoneCol, dirtCol, sideMask * uFsParamsA.z * 0.72);
  stoneCol = mix(stoneCol, vec3(0.08, 0.065, 0.06), baseAO * uFsParamsA.z * 0.78);

  float mossPatch = smoothstep(0.46, 0.78, fsFbm2(xz * 0.95 + vec2(19.4, 6.2)));
  float mossMask = clamp((sideMask * 0.75 + (1.0 - fsTrafficWear) * 0.25) * mossPatch * uFsParamsA.x, 0.0, 0.62);
  vec3 mossCol = mix(vec3(0.16, 0.26, 0.12), vec3(0.30, 0.40, 0.17), macroWash);
  stoneCol = mix(stoneCol, mossCol, mossMask);

  diffuseColor.rgb = stoneCol;
}`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
// 磨圓邊緣與常行中段略降低粗糙度，令夕陽下呈自然石面微光；石側保持粗糙泥感
roughnessFactor = clamp(roughnessFactor - fsTrafficWear * 0.24 - fsBevelPolish * 0.10, 0.46, 0.98);`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
{
  vec3 wnR = normalize(vFsWorldNorm);
  vec3 viewDirW = normalize(cameraPosition - vFsWorldPos);
  float fresnel = pow(1.0 - clamp(dot(wnR, viewDirW), 0.0, 1.0), 2.8);
  float sunAlign = smoothstep(-0.2, 0.8, dot(wnR, uFsSunDir));
  float rimAmt = fresnel * (0.40 + 0.60 * sunAlign) * uFsParamsB.y;
  totalEmissiveRadiance += vec3(0.95, 0.46, 0.18) * rimAmt * 0.34;
}`,
        );
    },
    opts.cacheKey,
  );

  return mat;
}
