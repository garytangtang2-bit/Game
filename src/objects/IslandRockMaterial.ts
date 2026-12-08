import { Color, MeshStandardMaterial, Vector3 } from 'three';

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

  // T10a：將偏深藍岩壁底色校準至暖灰淡紫石色（亮面 ~#a8949a、暗面 ~#4a3d55）
  float rockPatch = rkNoise(wp * 0.32 + vec3(4.2, 1.7, 9.1));
  vec3 targetStone = mix(vec3(0.58, 0.50, 0.56), vec3(0.70, 0.62, 0.64), rockPatch);
  vec3 rockRgb = mix(diffuseColor.rgb, targetStone, 0.52);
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
  // T10a 暗面暖紫灰反彈補光（消除岩石背光面深藍膠感，亮面自然衰減為 0）
  float shadowSide = 1.0 - smoothstep(-0.18, 0.48, dot(wn, sDir));
  vec3 rockBounce = mix(vec3(0.24, 0.18, 0.23), vec3(0.22, 0.19, 0.28), wn.y * 0.5 + 0.5);
  totalEmissiveRadiance += diffuseColor.rgb * rockBounce * shadowSide * 0.32;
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
