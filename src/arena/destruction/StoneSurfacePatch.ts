import { Vector3, type MeshStandardMaterial } from 'three';
import atmosphereData from '../../data/atmosphere.json';
import { addShaderPatch } from '../../render/ShaderPatches';

/** 依仰角／方位角（度；0° = +Z、90° = +X）計算方向，公式同 render/Atmosphere.ts */
function dirFromAngles(elevationDeg: number, azimuthDeg: number): Vector3 {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  return new Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
}

/** 天空夕陽方向（地平線左前方低角度暖陽）：用嚟計逆光暖金輪廓光 */
export const DEFAULT_SUN_DIR = dirFromAngles(
  atmosphereData.sunDiscDir.elevationDeg, atmosphereData.sunDiscDir.azimuthDeg,
);
/** 場景主平行光方向（實際照亮建築同角色）：用嚟計 3D 煙塵嘅色階受光 */
export const KEY_LIGHT_DIR = dirFromAngles(
  atmosphereData.keyLightDir.elevationDeg, atmosphereData.keyLightDir.azimuthDeg,
);

/** 00GameDevs 標準水彩石材著色修補參數 */
export interface StandardStoneOptions {
  /** 材質細分識別鍵（避免 shader 快取衝突） */
  readonly cacheKey: string;
  /** 世界空間噪聲縮放（越大顆粒越細，預設 0.65） */
  readonly worldScale?: number;
  /** 青苔強度（0–1，用於縫隙、朝上面與牆基低處） */
  readonly mossStrength?: number;
  /** 青苔集中低位高度閾值（世界 Y，預設 2.2） */
  readonly mossHeight?: number;
  /** 窗下雨水煙燻直條污漬強度（0–1） */
  readonly stainStrength?: number;
  /** 邊緣磨損高光與崩角強度（0–1） */
  readonly edgeStrength?: number;
  /** 暖夕陽輪廓光強度（0–1） */
  readonly sunsetRim?: number;
  /** 墨暗深縫壓暗強度（0–1） */
  readonly creviceInk?: number;
  /** 僅保留外壁風化、內部斷面（aInner > 0.5）減弱青苔與污漬 */
  readonly respectInnerFace?: boolean;
  /** 自訂太陽方向 */
  readonly sunDir?: Vector3;
}

const GLSL_NOISE_HELPERS = /* glsl */ `
float stdHash3(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float stdNoise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(stdHash3(i + vec3(0,0,0)), stdHash3(i + vec3(1,0,0)), f.x),
        mix(stdHash3(i + vec3(0,1,0)), stdHash3(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(stdHash3(i + vec3(0,0,1)), stdHash3(i + vec3(1,0,1)), f.x),
        mix(stdHash3(i + vec3(0,1,1)), stdHash3(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
float stdFbm3(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * stdNoise3(p);
    p = p * 2.07 + vec3(13.1, 7.7, 5.3);
    a *= 0.48;
  }
  return v;
}
`;

/**
 * 套用 00GameDevs 標準建築／石板水彩著色修補（參考 stone-arch.js createWatercolorMaterial）：
 * - 世界空間三維水彩顏料暈染（pigment pool）、石粒顆粒（grain）與崩角微缺口（chips）
 * - 縫隙與低位／朝上面青苔（moss in crevices）
 * - 垂直雨水煙燻污漬（soot / rain streaks）
 * - 倒角邊緣磨白高光（edge highlight）
 * - 墨暗深縫（ink-dark crevices）與夕陽暖金輪廓光（warm sunset rim）
 */
export function applyStandardStoneShader(
  mat: MeshStandardMaterial,
  opts: StandardStoneOptions,
): void {
  const worldScale = opts.worldScale ?? 0.65;
  const mossStrength = opts.mossStrength ?? 0.34;
  const mossHeight = opts.mossHeight ?? 2.4;
  const stainStrength = opts.stainStrength ?? 0.28;
  const edgeStrength = opts.edgeStrength ?? 0.26;
  const sunsetRim = opts.sunsetRim ?? 0.36;
  const creviceInk = opts.creviceInk ?? 0.30;
  const sun = (opts.sunDir ?? DEFAULT_SUN_DIR).clone().normalize();

  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms.uStdSunDir = { value: sun };
      shader.uniforms.uStdParamsA = {
        value: new Vector3(worldScale, mossStrength, mossHeight),
      };
      shader.uniforms.uStdParamsB = {
        value: new Vector3(stainStrength, edgeStrength, creviceInk),
      };
      shader.uniforms.uStdRim = { value: sunsetRim };

      const innerDecl = opts.respectInnerFace
        ? 'attribute float aInner;\nvarying float vStdInner;\n'
        : '';
      const innerAssign = opts.respectInnerFace ? 'vStdInner = aInner;\n' : '';

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vStdWorldPos;
varying vec3 vStdWorldNormal;
varying vec3 vStdLocalPos;
${innerDecl}`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
vStdLocalPos = position;
vec4 stdWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  stdWp = instanceMatrix * stdWp;
#endif
stdWp = modelMatrix * stdWp;
vStdWorldPos = stdWp.xyz;
vec3 stdWn = objectNormal;
#ifdef USE_INSTANCING
  mat3 stdIm = mat3(instanceMatrix);
  vec3 stdS2 = vec3(dot(stdIm[0], stdIm[0]), dot(stdIm[1], stdIm[1]), dot(stdIm[2], stdIm[2]));
  stdWn = stdIm * (stdWn / max(stdS2, vec3(1e-5)));
#endif
vStdWorldNormal = normalize(mat3(modelMatrix) * stdWn);
${innerAssign}`,
        );

      const innerVaryingFrag = opts.respectInnerFace ? 'varying float vStdInner;\n' : '';
      const innerFactorExpr = opts.respectInnerFace ? 'step(0.5, vStdInner)' : '0.0';

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uStdSunDir;
uniform vec3 uStdParamsA;
uniform vec3 uStdParamsB;
uniform float uStdRim;
varying vec3 vStdWorldPos;
varying vec3 vStdWorldNormal;
varying vec3 vStdLocalPos;
${innerVaryingFrag}
${GLSL_NOISE_HELPERS}`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  float stdInner = ${innerFactorExpr};
  float wScale = uStdParamsA.x;
  vec3 wp = vStdWorldPos * wScale;
  vec3 wn = normalize(vStdWorldNormal);

  // 1) 00GameDevs createWatercolorMaterial 風格：三維域扭曲顏料暈染＋粗石微粒＋崩角微凹
  float drift = (stdNoise3(wp * 1.45) - 0.5) * 0.55;
  float pool = stdFbm3(wp * 0.95 + vec3(drift, drift * 0.65, -drift * 0.4));
  float grain = stdNoise3(vStdWorldPos * 14.5) - 0.5;
  float ridge = 1.0 - abs(stdNoise3(wp * 2.4 + vec3(4.1, 1.9, 7.3)) * 2.0 - 1.0);
  float chipNoise = stdNoise3(vStdWorldPos * 5.2 + vec3(9.3, 2.7, 6.1));

  // 邊角檢測（修正以第二大軸座標取真正塊邊，而非主面恆為 0.5 的最大值；加距離淡出防閃爍）
  float camDistS = length(cameraPosition - vStdWorldPos);
  float nearFadeS = 1.0 - smoothstep(14.0, 48.0, camDistS);
  vec3 lpAbs = abs(vStdLocalPos);
  float lpMin = min(lpAbs.x, min(lpAbs.y, lpAbs.z));
  float lpMax = max(lpAbs.x, max(lpAbs.y, lpAbs.z));
  float lpSecond = lpAbs.x + lpAbs.y + lpAbs.z - lpMin - lpMax;
  float localEdge = smoothstep(0.34, 0.48, lpSecond);
  float bevelSlope = 1.0 - max(max(abs(wn.x), abs(wn.y)), abs(wn.z));
  float edgeMask = clamp(localEdge * 0.65 + smoothstep(0.08, 0.36, bevelSlope) * 0.75, 0.0, 1.0);
  float chipCut = smoothstep(0.70, 0.88, chipNoise) * edgeMask * (0.25 + 0.75 * nearFadeS);

  // 顏料濃淡、高光紙紋與崩角暗影
  vec3 stoneTint = diffuseColor.rgb;
  stoneTint = mix(stoneTint, vec3(0.90, 0.86, 0.79), stdInner * 0.82);
  stoneTint *= (0.87 + pool * 0.25 + grain * 0.09 * nearFadeS);
  stoneTint *= (1.0 - chipCut * 0.24 * (1.0 - stdInner));

  // 倒角磨白高光（石角受日照風化微泛暖白）
  float edgeHi = edgeMask * (1.0 - chipCut) * uStdParamsB.y * (1.0 - stdInner * 0.5) * (0.30 + 0.70 * nearFadeS);
  stoneTint = mix(stoneTint, stoneTint * 1.24 + vec3(0.06, 0.05, 0.03), edgeHi * 0.55);

  // 2) 縫隙與低位／朝上面青苔（moss in crevices）
  float crevice = smoothstep(0.72, 0.95, ridge) * 0.65 + (1.0 - smoothstep(0.0, 0.22, localEdge)) * 0.25;
  float lowBias = 1.0 - smoothstep(-0.4, uStdParamsA.z, vStdWorldPos.y);
  float upBias = smoothstep(0.28, 0.86, wn.y);
  float mossPatch = smoothstep(0.42, 0.76, stdFbm3(wp * 1.35 + vec3(19.2, 3.1, 8.4)));
  float mossAmt = clamp((lowBias * 0.72 + upBias * 0.55 + crevice * 0.55) * mossPatch * uStdParamsA.y, 0.0, 0.72);
  mossAmt *= (1.0 - stdInner);
  vec3 mossCol = mix(vec3(0.16, 0.27, 0.13), vec3(0.32, 0.42, 0.18), pool);
  stoneTint = mix(stoneTint, mossCol, mossAmt);

  // 3) 窗下與牆簷雨水／煙燻直條污漬（soot / rain streaks）
  float streakNoise = stdNoise3(vec3(vStdWorldPos.x * 1.9, vStdWorldPos.y * 0.26, vStdWorldPos.z * 1.9));
  float streakMask = smoothstep(0.56, 0.86, streakNoise) * (1.0 - abs(wn.y)) * smoothstep(1.2, 6.5, vStdWorldPos.y);
  float sootAmt = streakMask * uStdParamsB.x * (1.0 - stdInner);
  stoneTint = mix(stoneTint, vec3(0.11, 0.09, 0.12), sootAmt * 0.58);

  // 4) 墨暗深縫（ink-dark crevices：暗紫墨影強化立體石縫）
  float inkCrevice = clamp((smoothstep(0.76, 0.96, ridge) * 0.55 + chipCut * 0.65) * uStdParamsB.z, 0.0, 0.55);
  stoneTint = mix(stoneTint, vec3(0.07, 0.06, 0.10), inkCrevice);

  diffuseColor.rgb = stoneTint;
}`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
{
  // 5) 夕陽暖金輪廓光（warm sunset rim）＋ 陰影面冷墨反差
  vec3 wnR = normalize(vStdWorldNormal);
  vec3 viewDirW = normalize(cameraPosition - vStdWorldPos);
  float fresnel = pow(1.0 - clamp(dot(wnR, viewDirW), 0.0, 1.0), 2.7);
  float sunAlign = smoothstep(-0.25, 0.75, dot(wnR, uStdSunDir));
  float sunBack = smoothstep(-0.15, 0.85, dot(-viewDirW, uStdSunDir));
  float rimAmt = fresnel * (0.45 + 0.55 * max(sunAlign, sunBack)) * uStdRim;
  totalEmissiveRadiance += vec3(0.95, 0.44, 0.16) * rimAmt * 0.42;
}`,
        );
    },
    opts.cacheKey,
  );
}

/**
 * 建築附屬材質（石板瓦、橡木門、鍛鐵支架、常春藤）專用 00GameDevs 水彩細節修補：
 * 提供世界空間筆觸顆粒、暖夕陽輪廓光、墨暗溝槽與可選常春藤微風擺動。
 */
export function applyPainterlyDetailShader(
  mat: MeshStandardMaterial,
  opts: {
    readonly cacheKey: string;
    readonly grainScale?: number;
    readonly washStrength?: number;
    readonly sunsetRim?: number;
    readonly creviceInk?: number;
    readonly windUniform?: { value: number };
    readonly sunDir?: Vector3;
  },
): void {
  const grainScale = opts.grainScale ?? 1.8;
  const washStrength = opts.washStrength ?? 0.22;
  const sunsetRim = opts.sunsetRim ?? 0.34;
  const creviceInk = opts.creviceInk ?? 0.24;
  const sun = (opts.sunDir ?? DEFAULT_SUN_DIR).clone().normalize();
  const hasWind = Boolean(opts.windUniform);

  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms.uDetSunDir = { value: sun };
      shader.uniforms.uDetParams = {
        value: new Vector3(grainScale, washStrength, creviceInk),
      };
      shader.uniforms.uDetRim = { value: sunsetRim };
      if (opts.windUniform) {
        shader.uniforms.uDetTime = opts.windUniform;
      }

      const windVertDecl = hasWind ? 'uniform float uDetTime;\n' : '';
      const windTransform = hasWind
        ? `
// 常春藤葉串微風輕擺（越靠下端越隨風搖曳，上端緊貼石縫固定）
float ivyFlex = clamp((0.5 - position.y), 0.0, 1.0);
float ivyPhase = uDetTime * 2.1 + transformed.y * 2.4;
#ifdef USE_INSTANCING
  ivyPhase += instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.5;
#endif
transformed.x += sin(ivyPhase) * 0.055 * ivyFlex;
transformed.z += cos(ivyPhase * 0.82 + 1.1) * 0.045 * ivyFlex;
`
        : '';

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
${windVertDecl}
varying vec3 vDetWorldPos;
varying vec3 vDetWorldNormal;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
${windTransform}`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
vec4 detWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  detWp = instanceMatrix * detWp;
#endif
detWp = modelMatrix * detWp;
vDetWorldPos = detWp.xyz;
vec3 detWn = objectNormal;
#ifdef USE_INSTANCING
  mat3 detIm = mat3(instanceMatrix);
  vec3 detS2 = vec3(dot(detIm[0], detIm[0]), dot(detIm[1], detIm[1]), dot(detIm[2], detIm[2]));
  detWn = detIm * (detWn / max(detS2, vec3(1e-5)));
#endif
vDetWorldNormal = normalize(mat3(modelMatrix) * detWn);`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uDetSunDir;
uniform vec3 uDetParams;
uniform float uDetRim;
varying vec3 vDetWorldPos;
varying vec3 vDetWorldNormal;
${GLSL_NOISE_HELPERS}`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  vec3 wp = vDetWorldPos * uDetParams.x;
  float wash = stdFbm3(wp);
  float grain = stdNoise3(wp * 6.5) - 0.5;
  float ridge = 1.0 - abs(stdNoise3(wp * 2.3 + vec3(2.1, 6.4, 3.3)) * 2.0 - 1.0);
  diffuseColor.rgb *= (1.0 + (wash - 0.5) * uDetParams.y + grain * 0.08);
  float ink = smoothstep(0.76, 0.96, ridge) * uDetParams.z;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.05, 0.09), ink);
}`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
{
  vec3 wn = normalize(vDetWorldNormal);
  vec3 vd = normalize(cameraPosition - vDetWorldPos);
  float fr = pow(1.0 - clamp(dot(wn, vd), 0.0, 1.0), 2.5);
  float sunFace = smoothstep(-0.2, 0.8, dot(wn, uDetSunDir));
  totalEmissiveRadiance += vec3(0.95, 0.46, 0.18) * fr * (0.4 + 0.6 * sunFace) * uDetRim * 0.36;
}`,
        );
    },
    opts.cacheKey,
  );
}
