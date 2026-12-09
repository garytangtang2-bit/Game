import type { Material, MeshStandardMaterial } from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';

const DIRT_GLSL_HELPERS = /* glsl */ `
float gdHash2(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float gdNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(gdHash2(i), gdHash2(i + vec2(1.0, 0.0)), f.x),
    mix(gdHash2(i + vec2(0.0, 1.0)), gdHash2(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float gdFbm2(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * gdNoise2(p);
    p = p * 2.07 + vec2(9.3, 14.1);
    a *= 0.48;
  }
  return v;
}
`;

/**
 * 為浮空島頂面（islandTop）串接程序化泥地微細節著色器（0 額外 draw call）：
 * - 經由 addShaderPatch 串接於 DeformableTerrainMaterial 之後，保留 100% 隕石坑、裂地與熔岩餘熱
 * - 於草地底下加入泥色斑、細碎石點、低窪潮濕暗土與自然微顆粒
 * - 隨鏡頭距離（18–44 m）平滑淡出高頻碎石與泥粒，避免遠處閃爍走樣
 */
export function applyGroundDirtShader(mat: Material | Material[]): void {
  const target = Array.isArray(mat) ? mat[0] : mat;
  if (!target || target.userData.t15bDirtPatched === true) return;
  target.userData.t15bDirtPatched = true;

  addShaderPatch(
    target as MeshStandardMaterial,
    (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
${DIRT_GLSL_HELPERS}`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
float gdDampMask = 0.0;
{
  vec2 xz = vTopWorldPos.xz;
  float camDist = distance(vTopWorldPos, cameraPosition);
  // 遠處淡出高頻細石與泥粒，杜絕遠景閃爍
  float detailFade = 1.0 - smoothstep(18.0, 44.0, camDist);

  // 1) 草下泥色斑（暖褐腐殖土＋深潮濕泥斑）
  float soilMottle = gdFbm2(xz * 0.42 + vec2(5.2, 11.8));
  float soilPatch = smoothstep(0.46, 0.78, gdFbm2(xz * 0.85 + vec2(soilMottle * 1.3)));
  vec3 warmLoam = vec3(0.36, 0.28, 0.18);
  vec3 dampEarth = vec3(0.19, 0.15, 0.11);

  // 2) 低窪位深色潮濕泥土（依世界高度 y 與局部凹陷噪聲判定）
  float lowDip = 1.0 - smoothstep(-0.35, 0.48, vTopWorldPos.y + (soilMottle - 0.5) * 0.35);
  gdDampMask = clamp(lowDip * (0.55 + 0.45 * soilPatch), 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, warmLoam, soilPatch * 0.24);
  diffuseColor.rgb = mix(diffuseColor.rgb, dampEarth, gdDampMask * 0.32);

  // 3) 細碎石點與泥土粗粒（近中距清晰，遠處淡出防閃爍）
  float microDirt = (gdNoise2(xz * 12.5) - 0.5) * detailFade;
  float speckA = smoothstep(0.83, 0.94, gdNoise2(xz * 19.0 + vec2(4.7, 13.2))) * detailFade;
  float speckB = smoothstep(0.86, 0.96, gdNoise2(xz * 27.5 + vec2(21.1, 6.4))) * detailFade;
  // 淺色碎石要壓暗：0.56 喺夕陽下會變白點似紙碎（Claude 驗收調整）
  vec3 pebbleLight = vec3(0.40, 0.35, 0.29);
  vec3 pebbleDark = vec3(0.24, 0.21, 0.20);
  diffuseColor.rgb *= (1.0 + microDirt * 0.12);
  diffuseColor.rgb = mix(diffuseColor.rgb, pebbleLight, speckA * 0.22);
  diffuseColor.rgb = mix(diffuseColor.rgb, pebbleDark, speckB * 0.30);
}`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor - gdDampMask * 0.10, 0.74, 0.98);`,
        );
    },
    't15b-ground-dirt-v1',
  );
}
