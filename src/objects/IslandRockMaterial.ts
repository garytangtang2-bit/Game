import { Color, MeshStandardMaterial, Vector3, Vector4 } from 'three';
import { KEY_LIGHT_DIR } from '../arena/destruction/StoneSurfacePatch';
import { addShaderPatch } from '../render/ShaderPatches';

export interface IslandRockUniforms {
  readonly uTime: { value: number };
  readonly uSunDir: { value: Vector3 };
  readonly uRimColor: { value: Color };
}

export interface IslandRockMaterialBundle {
  readonly cliffMaterial: MeshStandardMaterial;
  readonly topMaterial: MeshStandardMaterial;
  readonly uniforms: IslandRockUniforms;
  setSunDirection(dir: Vector3): void;
  update(elapsed: number): void;
  dispose(): void;
}

const CLIFF_FRAG_HEAD = /* glsl */ `
varying vec3 vRockWorldPos;
varying vec3 vRockWorldNorm;
varying vec2 vRockSurf;
uniform vec3 uSunDir;
uniform vec3 uRimColor;

float rkHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.23, 0.37));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float rkNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(rkHash(i), rkHash(i + vec3(1, 0, 0)), f.x),
        mix(rkHash(i + vec3(0, 1, 0)), rkHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(rkHash(i + vec3(0, 0, 1)), rkHash(i + vec3(1, 0, 1)), f.x),
        mix(rkHash(i + vec3(0, 1, 1)), rkHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
`;

const CLIFF_FRAG_COLOR = /* glsl */ `
#include <color_fragment>
{
  vec3 wp = vRockWorldPos;
  vec3 wn = normalize(vRockWorldNorm);
  float isRoot = step(0.5, vRockSurf.x);
  float camDist = length(cameraPosition - wp);
  float detailLod = 1.0 - smoothstep(18.0, 68.0, camDist);

  // 岩面顆粒與水彩紙紋（參考 00GameDevs stone-arch.js / angular-rock.js createWatercolorMaterial）
  float grain = rkNoise(wp * 1.8) * 0.65 + rkNoise(wp * 5.2) * 0.35;
  float fine = mix(0.5, rkNoise(wp * 11.5), detailLod);
  // 水平傾斜地層紋理＋深啡色岩層凹縫（取代冷深藍縫）
  float strataCoord = wp.y * 0.82 + sin(wp.x * 0.14 + wp.z * 0.11) * 1.15 + rkNoise(wp * 0.28) * 1.4;
  float strataBand = sin(strataCoord * 3.14159);
  float strataCrevice = 1.0 - smoothstep(0.0, 0.22, abs(fract(strataCoord * 0.5) - 0.5));
  // 垂直水漬與風化暗斑
  float stain = rkNoise(vec3(wp.x * 0.42, wp.y * 0.08, wp.z * 0.42));

  // T11a：將岩壁底色校準至低飽和暖灰微帶淡紫（抵消紫調環境光疊加，與塔身屬同一石系）
  float rockPatch = rkNoise(wp * 0.32 + vec3(4.2, 1.7, 9.1));
  vec3 targetStone = mix(vec3(0.46, 0.44, 0.43), vec3(0.58, 0.55, 0.52), rockPatch);
  vec3 rockRgb = mix(diffuseColor.rgb, targetStone, 0.58);
  rockRgb *= 0.92 + 0.15 * grain + 0.06 * (fine - 0.5);
  rockRgb *= 0.93 + 0.08 * strataBand;
  rockRgb *= mix(1.0, 0.82, smoothstep(0.58, 0.85, stain));
  rockRgb = mix(rockRgb, vec3(0.15, 0.10, 0.09), strataCrevice * 0.48);

  // 純 fragment shader fwidth 岩稜磨損高光（帶距離衰減防閃爍）
  float ridgeEdge = smoothstep(0.10, 0.44, length(fwidth(wn))) * detailLod;
  rockRgb = mix(rockRgb, rockRgb * 1.18 + vec3(0.07, 0.06, 0.06), ridgeEdge * 0.36);

  // 朝上面青苔＋細草紋理（世界法線 y + 噪聲遮罩，崖唇與岩階覆蓋更明顯）
  float upMask = smoothstep(0.38, 0.76, wn.y) * smoothstep(-14.0, -0.2, wp.y);
  float mossNoise = rkNoise(wp * 0.62 + vec3(11.3, 3.7, 5.9));
  float mossMask = upMask * smoothstep(0.28, 0.72, mossNoise);
  vec3 mossCol = mix(vec3(0.22, 0.34, 0.15), vec3(0.38, 0.50, 0.21), grain);
  // 朝上面細草斑點（暖橄欖草尖）
  float grassTuft = smoothstep(0.56, 0.84, wn.y) * smoothstep(0.42, 0.78, rkNoise(wp * 3.6)) * detailLod;
  vec3 grassCol = mix(vec3(0.34, 0.48, 0.19), vec3(0.54, 0.62, 0.24), fine);
  rockRgb = mix(rockRgb, mossCol, mossMask * 0.76);
  rockRgb = mix(rockRgb, grassCol, grassTuft * 0.48);

  // 垂掛樹根：深樹皮紋理與縱向纖維
  float bark = rkNoise(vec3(wp.x * 9.0, wp.y * 2.2, wp.z * 9.0));
  vec3 rootRgb = diffuseColor.rgb * (0.82 + 0.34 * bark);
  diffuseColor.rgb = mix(rockRgb, rootRgb, isRoot);
}
`;

const CLIFF_FRAG_RIM = /* glsl */ `
#include <emissivemap_fragment>
{
  vec3 wn = normalize(vRockWorldNorm);
  vec3 vd = normalize(cameraPosition - vRockWorldPos);
  vec3 sDir = normalize(uSunDir);
  float fresnel = pow(1.0 - clamp(dot(wn, vd), 0.0, 1.0), 2.8);
  float sunWrap = smoothstep(-0.25, 0.65, dot(wn, sDir));
  float topMask = smoothstep(-32.0, -2.0, vRockWorldPos.y);
  // 夕陽暖金輪廓光（於線性光照階段加入，受色調映射與遠距霧自然衰減）
  totalEmissiveRadiance += uRimColor * fresnel * sunWrap * topMask * 0.28;
  // T11a 暗面低飽和暖灰反彈補光（抵消冷紫天光令岩石過紫，暗面落於 #4a3d55 暖灰淡紫帶）
  float shadowSide = 1.0 - smoothstep(-0.18, 0.48, dot(wn, sDir));
  vec3 rockBounce = mix(vec3(0.22, 0.21, 0.19), vec3(0.20, 0.19, 0.21), wn.y * 0.5 + 0.5);
  totalEmissiveRadiance += diffuseColor.rgb * rockBounce * shadowSide * 0.28;
}
`;

/**
 * 建立主浮空島懸崖與頂面材質（00GameDevs 標準 onBeforeCompile）：
 * - 懸崖：顆粒、傾斜地層線、頂面青苔、風化水漬、墨色凹縫、夕陽暖金邊緣光、樹根風擺；
 * - 頂面：保留現有草地／石縫頂點色，疊加細緻手繪顆粒與柔暖輪廓。
 */
export function createIslandRockMaterials(sunDir: Vector3): IslandRockMaterialBundle {
  const uniforms: IslandRockUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uRimColor: { value: new Color('#ffab66') },
  };

  const cliffMaterial = new MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
    metalness: 0.01,
  });
  cliffMaterial.customProgramCacheKey = () => 't10a-island-cliff-v2';
  cliffMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `attribute vec2 surf;\nuniform float uTime;\nvarying vec3 vRockWorldPos;\nvarying vec3 vRockWorldNorm;\nvarying vec2 vRockSurf;\n` +
      shader.vertexShader
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vRockSurf = surf;
          if (surf.x > 0.5 && surf.y > 0.001) {
            float ph = position.x * 0.37 + position.z * 0.29;
            float w = sin(uTime * 1.7 + ph) * 0.16 + sin(uTime * 3.1 + ph * 1.7) * 0.05;
            transformed.x += w * surf.y * surf.y;
            transformed.z += cos(uTime * 1.35 + ph) * 0.09 * surf.y * surf.y;
          }`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 rkWp = modelMatrix * vec4(transformed, 1.0);
          vRockWorldPos = rkWp.xyz;
          vRockWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
        );
    shader.fragmentShader =
      CLIFF_FRAG_HEAD +
      shader.fragmentShader
        .replace('#include <color_fragment>', CLIFF_FRAG_COLOR)
        .replace('#include <emissivemap_fragment>', CLIFF_FRAG_RIM);
  };

  const topMaterial = new MeshStandardMaterial({
    vertexColors: true,
    flatShading: false,
    roughness: 0.92,
    metalness: 0.02,
  });
  topMaterial.customProgramCacheKey = () => 't9f-island-top-v1';
  topMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader =
      `varying vec3 vTopWorldPos;\n` +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvTopWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader =
      `varying vec3 vTopWorldPos;
      float tpHash(vec3 p){p=fract(p*0.3183099+vec3(0.1,0.2,0.3));p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
      float tpNoise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(mix(tpHash(i),tpHash(i+vec3(1,0,0)),f.x),mix(tpHash(i+vec3(0,1,0)),tpHash(i+vec3(1,1,0)),f.x),f.y),mix(mix(tpHash(i+vec3(0,0,1)),tpHash(i+vec3(1,0,1)),f.x),mix(tpHash(i+vec3(0,1,1)),tpHash(i+vec3(1,1,1)),f.x),f.y),f.z);}\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float tpBroad = tpNoise(vTopWorldPos * 0.55);
        float tpGrain = tpNoise(vTopWorldPos * 4.5);
        diffuseColor.rgb *= 0.91 + 0.14 * tpBroad + 0.08 * (tpGrain - 0.5);`,
      );
  };

  return {
    cliffMaterial,
    topMaterial,
    uniforms,
    setSunDirection(dir: Vector3): void {
      uniforms.uSunDir.value.copy(dir).normalize();
    },
    update(elapsed: number): void {
      uniforms.uTime.value = elapsed;
    },
    dispose(): void {
      cliffMaterial.dispose();
      topMaterial.dispose();
    },
  };
}

/** T10a2 統一石材精修參數（供 lib-angular-rock、石燈、彈坑碎石共用） */
export interface UnifiedStoneOptions {
  readonly cacheKey: string;
  /** 底色向暖灰淡紫石色融合比例（預設 0.48） */
  readonly colorMix?: number;
  /** 朝上面青苔強度（預設 1.0） */
  readonly mossStrength?: number;
  /** 朝上面細草斑點強度（預設 0.50） */
  readonly grassStrength?: number;
  /** fwidth 稜線磨損高光強度（預設 0.34） */
  readonly edgeWear?: number;
  /** 暗面暖紫灰反彈補光強度（預設 0.36） */
  readonly bounceStrength?: number;
  /** 夕陽暖金邊緣光強度（預設 0.24） */
  readonly rimStrength?: number;
}

const UST_FRAG_HEAD = /* glsl */ `
uniform vec3 uUstKeyDir;
uniform vec4 uUstParamsA;
uniform vec4 uUstParamsB;
varying vec3 vUstWorldPos;
varying vec3 vUstWorldNorm;
varying vec3 vUstInstId;

float ustHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.23, 0.37));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float ustNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(ustHash(i), ustHash(i + vec3(1, 0, 0)), f.x),
        mix(ustHash(i + vec3(0, 1, 0)), ustHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(ustHash(i + vec3(0, 0, 1)), ustHash(i + vec3(1, 0, 1)), f.x),
        mix(ustHash(i + vec3(0, 1, 1)), ustHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
`;

const UST_FRAG_COLOR = /* glsl */ `
#include <color_fragment>
{
  vec3 wp = vUstWorldPos;
  vec3 wn = normalize(vUstWorldNorm);
  float camDist = length(cameraPosition - wp);
  float detailLod = 1.0 - smoothstep(16.0, 62.0, camDist);

  // 1) T11a 低飽和暖灰石色校準＋逐件 hash 色差（先將偏紫底色去飽和，再混入暖灰石色以抵消紫調天光）
  vec3 cell = floor(vUstInstId * 0.9 + vec3(0.5));
  float ih1 = ustHash(cell + vec3(3.1, 7.9, 5.3));
  float ih2 = ustHash(cell + vec3(13.7, 2.9, 11.1));
  float grain = ustNoise(wp * 2.1) * 0.65 + ustNoise(wp * 6.0) * 0.35;
  float fine = mix(0.5, ustNoise(wp * 13.0), detailLod);
  float patchN = ustNoise(wp * 0.45 + vec3(4.2, 1.7, 9.1));
  // 線性空間暖灰石基色（略提高 G、壓低 B 以中和場景紫調環境光，令暗面呈低飽和暖灰淡紫約 #4a3d55）
  vec3 warmStone = mix(vec3(0.40, 0.39, 0.36), vec3(0.52, 0.50, 0.45), patchN * 0.65 + ih1 * 0.35);
  float isGreenAccent = smoothstep(0.04, 0.14, diffuseColor.g - diffuseColor.r);
  float baseLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  vec3 desatBase = mix(diffuseColor.rgb, vec3(baseLuma * 1.02, baseLuma * 1.00, baseLuma * 0.94), 0.72 * (1.0 - isGreenAccent));
  float mixAmt = clamp(uUstParamsA.x + 0.18, 0.0, 0.78) * (1.0 - isGreenAccent * 0.70);
  vec3 rgb = mix(desatBase, warmStone, mixAmt);
  rgb *= (0.90 + ih2 * 0.16) * (0.93 + 0.14 * grain + 0.06 * (fine - 0.5));

  // 2) 深啡色岩縫與風化暗斑（取代冷深藍陰影縫）
  float strata = wp.y * 1.15 + sin(wp.x * 0.25 + wp.z * 0.21) * 0.9 + ustNoise(wp * 0.55) * 1.3;
  float crevice = 1.0 - smoothstep(0.0, 0.20, abs(fract(strata * 0.55) - 0.5));
  float stain = ustNoise(vec3(wp.x * 0.65, wp.y * 0.18, wp.z * 0.65));
  rgb *= mix(1.0, 0.85, smoothstep(0.58, 0.86, stain));
  rgb = mix(rgb, vec3(0.16, 0.11, 0.09), crevice * 0.42 * detailLod);

  // 3) 純 fragment shader fwidth 稜線磨損高光（帶距離衰減防閃點）
  float ridge = smoothstep(0.10, 0.46, length(fwidth(wn))) * detailLod * uUstParamsA.w;
  rgb = mix(rgb, rgb * 1.18 + vec3(0.07, 0.06, 0.06), clamp(ridge, 0.0, 0.40));

  // 4) 朝上面青苔＋細草斑點（世界法線 y + 噪聲遮罩）
  float upMoss = smoothstep(0.36, 0.78, wn.y);
  float mossN = ustNoise(wp * 0.95 + vec3(11.3, 3.7, 5.9));
  float mossMask = upMoss * smoothstep(0.28, 0.72, mossN) * uUstParamsA.y;
  vec3 mossCol = mix(vec3(0.21, 0.33, 0.14), vec3(0.37, 0.49, 0.20), grain);
  float grassTuft = smoothstep(0.54, 0.84, wn.y) * smoothstep(0.40, 0.76, ustNoise(wp * 3.8)) * detailLod * uUstParamsA.z;
  vec3 grassCol = mix(vec3(0.34, 0.48, 0.19), vec3(0.54, 0.62, 0.24), fine);
  rgb = mix(rgb, mossCol, clamp(mossMask * 0.74, 0.0, 0.78));
  rgb = mix(rgb, grassCol, clamp(grassTuft * 0.52, 0.0, 0.56));

  diffuseColor.rgb = rgb;
}
`;

const UST_FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
{
  // Specular anti-aliasing：按法線螢幕導數提升粗糙度，防高光走樣白色細閃點
  float nVar = clamp(length(fwidth(normalize(vUstWorldNorm))) * 0.35, 0.0, 0.18);
  roughnessFactor = clamp(max(roughnessFactor, 0.90) + nVar, 0.90, 0.99);
}
`;

const UST_FRAG_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
{
  vec3 wnB = normalize(vUstWorldNorm);
  vec3 vdB = normalize(cameraPosition - vUstWorldPos);
  float ndl = dot(wnB, uUstKeyDir);
  // 5) 暗面暖灰反彈補光（去除偏紫增益，與塔身暗面屬同一暖灰微紫石材家族）
  float shadowSide = 1.0 - smoothstep(-0.18, 0.48, ndl);
  float hemiUp = wnB.y * 0.5 + 0.5;
  vec3 bounceCol = mix(vec3(0.24, 0.22, 0.19), vec3(0.21, 0.20, 0.21), hemiUp);
  totalEmissiveRadiance += diffuseColor.rgb * bounceCol * shadowSide * (uUstParamsB.x * 0.72);
  // 夕陽暖金邊緣光
  float fresnel = pow(1.0 - clamp(dot(wnB, vdB), 0.0, 1.0), 2.8);
  float sunWrap = smoothstep(-0.22, 0.62, ndl);
  totalEmissiveRadiance += vec3(1.0, 0.67, 0.40) * fresnel * sunWrap * uUstParamsB.y;
}
`;

/**
 * T10a2 統一石材細節修補（經 addShaderPatch 串接，不覆蓋既有 onBeforeCompile）：
 * 參考 00GameDevs stone-arch.js / angular-rock.js createWatercolorMaterial 與 T10a applyT10aStoneRefinement，
 * 為岩石、石燈與彈坑碎石加上暖紫灰石色、深啡岩縫、朝上面青苔／細草斑點、fwidth 稜線與暗面暖紫灰反彈光。
 */
export function applyUnifiedStoneRefinement(
  mat: MeshStandardMaterial,
  opts: UnifiedStoneOptions,
): void {
  const keyDir = KEY_LIGHT_DIR.clone().normalize();
  const paramsA = new Vector4(
    opts.colorMix ?? 0.48,
    opts.mossStrength ?? 1.0,
    opts.grassStrength ?? 0.50,
    opts.edgeWear ?? 0.34,
  );
  const paramsB = new Vector4(
    opts.bounceStrength ?? 0.36,
    opts.rimStrength ?? 0.24,
    0,
    0,
  );
  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms.uUstKeyDir = { value: keyDir };
      shader.uniforms.uUstParamsA = { value: paramsA };
      shader.uniforms.uUstParamsB = { value: paramsB };
      shader.vertexShader =
        `varying vec3 vUstWorldPos;\nvarying vec3 vUstWorldNorm;\nvarying vec3 vUstInstId;\n` +
        shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          mat4 ustModel = modelMatrix;
          #ifdef USE_INSTANCING
            ustModel = modelMatrix * instanceMatrix;
            vUstInstId = instanceMatrix[3].xyz;
          #else
            vUstInstId = floor((modelMatrix * vec4(transformed, 1.0)).xyz * 0.5);
          #endif
          vUstWorldPos = (ustModel * vec4(transformed, 1.0)).xyz;
          vUstWorldNorm = normalize(mat3(ustModel) * objectNormal);`,
        );
      shader.fragmentShader =
        UST_FRAG_HEAD +
        shader.fragmentShader
          .replace('#include <color_fragment>', UST_FRAG_COLOR)
          .replace('#include <roughnessmap_fragment>', UST_FRAG_ROUGH)
          .replace('#include <emissivemap_fragment>', UST_FRAG_EMISSIVE);
    },
    opts.cacheKey,
  );
}
