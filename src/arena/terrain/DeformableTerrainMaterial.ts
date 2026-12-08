import { type DataTexture, MeshStandardMaterial, Vector3 } from 'three';
import { TERRAIN_GRID_SIZE, TERRAIN_WORLD_SIZE } from './TerrainField';

export interface DeformableTerrainMaterialHandle {
  readonly material: MeshStandardMaterial;
  setSunDirection(dir: Vector3): void;
  update(elapsed: number): void;
  dispose(): void;
}

const VERT_HEAD = /* glsl */ `
uniform sampler2D uDeformTex;
uniform float uWorldSize;
uniform float uGridSize;
varying vec3 vTopWorldPos;
varying vec2 vDeformUv;
varying float vDeformOffset;
varying float vCraterSlope;

float tdSampleOffset(vec2 uv) {
  vec2 c = clamp(uv, vec2(0.002), vec2(0.998));
  return texture2D(uDeformTex, c).r;
}
`;

const VERT_NORMAL = /* glsl */ `
#include <beginnormal_vertex>
vec2 tdUv = position.xz / uWorldSize + 0.5;
float tdTexel = 1.0 / uGridSize;
float tdStep = uWorldSize / uGridSize;
float tdH = tdSampleOffset(tdUv);
float tdHL = tdSampleOffset(tdUv - vec2(tdTexel, 0.0));
float tdHR = tdSampleOffset(tdUv + vec2(tdTexel, 0.0));
float tdHD = tdSampleOffset(tdUv - vec2(0.0, tdTexel));
float tdHU = tdSampleOffset(tdUv + vec2(0.0, tdTexel));
float tdDx = (tdHL - tdHR) / (2.0 * tdStep);
float tdDz = (tdHD - tdHU) / (2.0 * tdStep);
// 結合原始地形法線與變形場中央有限差分梯度，令坑壁受光與陰影立體可讀
objectNormal = normalize(vec3(objectNormal.x + tdDx, objectNormal.y, objectNormal.z + tdDz));
vCraterSlope = clamp(length(vec2(tdDx, tdDz)), 0.0, 1.5);
`;

const VERT_POS = /* glsl */ `
#include <begin_vertex>
transformed.y += tdH;
vDeformUv = tdUv;
vDeformOffset = tdH;
`;

const FRAG_HEAD = /* glsl */ `
uniform sampler2D uDeformTex;
uniform sampler2D uHeatTex;
uniform float uTime;
uniform vec3 uSunDir;
varying vec3 vTopWorldPos;
varying vec2 vDeformUv;
varying float vDeformOffset;
varying float vCraterSlope;

float tpHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float tpNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(tpHash(i), tpHash(i + vec3(1, 0, 0)), f.x),
        mix(tpHash(i + vec3(0, 1, 0)), tpHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(tpHash(i + vec3(0, 0, 1)), tpHash(i + vec3(1, 0, 1)), f.x),
        mix(tpHash(i + vec3(0, 1, 1)), tpHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float tdHash2(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
// 參考 meteor-strike.js voronoiEdge：高頻世界空間岩縫細裂紋，近鏡不模糊
float tdVoronoiCrack(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float md1 = 8.0;
  float md2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = vec2(tdHash2(n + g), tdHash2(n + g + vec2(37.2, 17.9)));
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md1) { md2 = md1; md1 = d; }
      else if (d < md2) { md2 = d; }
    }
  }
  return sqrt(md2) - sqrt(md1);
}
`;

const FRAG_COLOR = /* glsl */ `
#include <color_fragment>
float tdGlassyVal = 0.0;
vec3 tdMoltenEmissive = vec3(0.0);
{
  // 保留原島頂手繪顆粒紋理（對齊 IslandRockMaterial topMaterial）
  float tpBroad = tpNoise(vTopWorldPos * 0.55);
  float tpGrain = tpNoise(vTopWorldPos * 4.5);
  diffuseColor.rgb *= 0.91 + 0.14 * tpBroad + 0.08 * (tpGrain - 0.5);

  vec4 def = texture2D(uDeformTex, clamp(vDeformUv, vec2(0.002), vec2(0.998)));
  vec4 heat = texture2D(uHeatTex, clamp(vDeformUv, vec2(0.002), vec2(0.998)));
  float offset = def.r;
  float scorch = def.g;
  float crackField = def.b;
  float glassy = def.a;
  float rimHeat = heat.r;
  float coreHeat = heat.g;
  float rimDust = heat.b;
  float ultTint = heat.a;
  tdGlassyVal = glassy;

  float impactMask = clamp(scorch * 1.15 + smoothstep(-0.08, -0.55, offset) + rimDust * 0.65, 0.0, 1.0);
  if (impactMask > 0.005 || crackField > 0.02 || rimHeat > 0.01) {
    // 裸露坑壁玄武岩與地層紋理（參考 meteor-strike.js 三階岩色 + 細碎顆粒）
    float strata = sin(vTopWorldPos.y * 5.2 + tpBroad * 3.8) * 0.5 + 0.5;
    float rockTone = mix(0.68, 1.08, step(0.46, tpGrain * 0.65 + strata * 0.35));
    vec3 rimEarth = vec3(0.40, 0.34, 0.31) * (0.85 + 0.25 * tpGrain);
    vec3 craterRock = vec3(0.18, 0.15, 0.19) * rockTone;
    vec3 charRock = vec3(0.075, 0.065, 0.085) * (0.85 + 0.25 * tpBroad);
    vec3 glassObsidian = vec3(0.055, 0.05, 0.085);

    // 高頻 Voronoi 髮絲裂縫與變形場巨觀裂紋疊合
    float vEdge = tdVoronoiCrack(vTopWorldPos.xz * 1.15 + vec2(tpBroad * 0.8));
    float fineCrack = 1.0 - smoothstep(0.02, 0.11, vEdge);
    float crackMask = clamp(crackField * (0.65 + 0.65 * fineCrack) + fineCrack * smoothstep(-0.22, -1.2, offset) * 0.55, 0.0, 1.0);

    // 隆起坑緣翻土 → 坑壁斷層岩 → 焦黑坑底 → 大招玻璃化黑曜坑底
    float bowlT = smoothstep(-0.08, -0.85, offset);
    float steepWall = smoothstep(0.28, 0.85, vCraterSlope) * bowlT;
    vec3 deformedRgb = mix(diffuseColor.rgb, rimEarth, clamp(rimDust * 0.85, 0.0, 0.92));
    deformedRgb = mix(deformedRgb, craterRock, clamp(bowlT * 0.9 + steepWall * 0.4, 0.0, 0.96));
    deformedRgb = mix(deformedRgb, charRock, clamp(scorch * 0.88, 0.0, 0.94));
    deformedRgb = mix(deformedRgb, glassObsidian, clamp(glassy * 0.85, 0.0, 0.9));
    // 裂縫深墨溝槽（冷卻後永久殘留）
    deformedRgb = mix(deformedRgb, vec3(0.03, 0.025, 0.04), clamp(crackMask * 0.88, 0.0, 0.92));
    diffuseColor.rgb = deformedRgb;

    // 熔岩餘熱發光：3 階熱度色（深紅 → 烈橙 → 奶油金白），大招偏向金白星焰，隨 6 秒冷卻熄滅
    float breathe = 0.86 + 0.14 * sin(uTime * 4.8 + tpBroad * 5.2 + vTopWorldPos.x * 0.7);
    float crackGlow = crackMask * (0.35 + rimHeat * 1.35) * smoothstep(0.02, 0.2, rimHeat);
    float poolGlow = coreHeat * (0.32 + 0.68 * smoothstep(0.28, 0.78, tpBroad * 0.6 + fineCrack * 0.5));
    float rimGlow = rimHeat * smoothstep(0.05, 0.35, offset) * 0.38;
    float lava = clamp((crackGlow + poolGlow * 0.85 + rimGlow) * breathe, 0.0, 1.6);

    if (lava > 0.02) {
      vec3 cMid = mix(vec3(1.15, 0.18, 0.04), vec3(1.15, 0.58, 0.14), ultTint);
      vec3 cBright = mix(vec3(1.85, 0.62, 0.10), vec3(1.95, 1.38, 0.42), ultTint);
      vec3 cCore = mix(vec3(2.4, 1.95, 1.15), vec3(2.6, 2.45, 2.0), ultTint);
      vec3 glowCol = mix(cMid, cBright, smoothstep(0.22, 0.58, lava));
      glowCol = mix(glowCol, cCore, smoothstep(0.68, 1.15, lava));
      // 遵循 VISUAL_STANDARD 防過曝壓縮 1 - exp(-x)
      vec3 compressed = vec3(1.0) - exp(-glowCol * clamp(lava * 1.15, 0.0, 1.8));
      tdMoltenEmissive = compressed * (1.45 + 0.55 * ultTint);
    }
  }
}
`;

const FRAG_ROUGHNESS = /* glsl */ `
#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.22, clamp(tdGlassyVal * 0.9, 0.0, 0.88));
`;

const FRAG_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += tdMoltenEmissive;
`;

/**
 * 建立主浮空島可變形頂面材質（00GameDevs 標準 onBeforeCompile）：
 * - 頂點著色器依 uDeformTex 位移高度並以中央有限差分即時重算法線；
 * - 片段著色器渲染斷層玄武岩、玻璃態熔底、高頻裂紋與 6 秒冷卻熔岩餘光。
 */
export function createDeformableTopMaterial(
  sunDir: Vector3,
  deformTex: DataTexture,
  heatTex: DataTexture,
): DeformableTerrainMaterialHandle {
  const uniforms = {
    uDeformTex: { value: deformTex },
    uHeatTex: { value: heatTex },
    uWorldSize: { value: TERRAIN_WORLD_SIZE },
    uGridSize: { value: TERRAIN_GRID_SIZE },
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
  };

  const material = new MeshStandardMaterial({
    vertexColors: true,
    flatShading: false,
    roughness: 0.92,
    metalness: 0.03,
  });
  material.customProgramCacheKey = () => 't9h-deformable-island-top-v1';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      VERT_HEAD +
      shader.vertexShader
        .replace('#include <beginnormal_vertex>', VERT_NORMAL)
        .replace('#include <begin_vertex>', VERT_POS)
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>\nvTopWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
        );
    shader.fragmentShader =
      FRAG_HEAD +
      shader.fragmentShader
        .replace('#include <color_fragment>', FRAG_COLOR)
        .replace('#include <roughnessmap_fragment>', FRAG_ROUGHNESS)
        .replace('#include <emissivemap_fragment>', FRAG_EMISSIVE);
  };

  return {
    material,
    setSunDirection(dir: Vector3): void {
      uniforms.uSunDir.value.copy(dir).normalize();
    },
    update(elapsed: number): void {
      uniforms.uTime.value = elapsed;
    },
    dispose(): void {
      material.dispose();
    },
  };
}
