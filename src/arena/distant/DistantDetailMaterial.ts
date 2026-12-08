import { Color, MeshStandardMaterial, Vector3, type WebGLProgramParametersWithUniforms } from 'three';

/** 遠景組裝物件的 6 種材質分層（每材質分層合併為單一 draw call，承襲 assembleObject） */
export type DistantMaterialRole = 'rock' | 'grass' | 'stone' | 'slate' | 'accent' | 'window';

export const DISTANT_MATERIAL_ROLES: readonly DistantMaterialRole[] = [
  'rock', 'grass', 'stone', 'slate', 'accent', 'window',
];

const ROLE_INDEX: Readonly<Record<DistantMaterialRole, number>> = {
  rock: 0,
  grass: 1,
  stone: 2,
  slate: 3,
  accent: 4,
  window: 5,
};

interface SharedDistantUniforms {
  uTime: { value: number };
  uSunDir: { value: Vector3 };
  uSunRim: { value: Color };
  uFogColor: { value: Color };
  uFogDensity: { value: number };
}

export interface DistantMaterialPalette {
  readonly materials: Readonly<Record<DistantMaterialRole, MeshStandardMaterial>>;
  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void;
  update(elapsed: number): void;
  dispose(): void;
}

/**
 * 參考 stone-arch.js 的 createWatercolorMaterial（onBeforeCompile 零貼圖程序化細節）
 * 並改寫為夕陽奇幻色板（絕非白紙底）：
 * - 3D 物件空間雜訊洗染（暖砂金受光洗色＋冷紫灰暗部色斑＋裂縫沉積污漬）
 * - 依材質角色分流：岩石水平節理與頂面青苔、石砌磚縫與邊緣磨損、青藍瓦脊、旗布／樹根纖維
 * - 頂點內建浮空島緩慢浮沉（aBob.xy）與旗幟微風擺動（aBob.z，承襲 pine-tree.js windAt）
 * - 夕陽逆光暖金輪廓邊與多層大氣透視，令遠島自然融入天空霞色
 */
const DETAIL_NOISE_GLSL = /* glsl */ `
varying vec3 vDetailPos;
varying vec3 vDetailWorldPos;
varying vec3 vDetailNormalW;
uniform float uRoleId;
uniform vec3 uSunDir;
uniform vec3 uSunRim;
uniform vec3 uFogColor;
uniform float uFogDensity;

float dtHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float dtNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(dtHash(i), dtHash(i + vec3(1, 0, 0)), f.x), mix(dtHash(i + vec3(0, 1, 0)), dtHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(dtHash(i + vec3(0, 0, 1)), dtHash(i + vec3(1, 0, 1)), f.x), mix(dtHash(i + vec3(0, 1, 1)), dtHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z
  );
}

float dtDither(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5;
}
`;

const DETAIL_COLOR_CHUNK = /* glsl */ `
#include <color_fragment>
{
  float dtDist = length(vDetailWorldPos - cameraPosition);
  float dtLod = 1.0 - smoothstep(65.0, 215.0, dtDist);
  vec3 dtN = normalize(vDetailNormalW);
  vec3 p = vDetailPos * 0.42;

  // 承襲 createWatercolorMaterial 的有機漫流與顏料沉積脊線，改配夕陽暖砂／冷紫陰影
  float drift = dtNoise(p * 0.72) * 1.85;
  float pool = dtNoise(p + vec3(drift, drift * 0.55, 0.0));
  float bloom = smoothstep(0.28, 0.78, pool);
  float ridge = 1.0 - smoothstep(0.025, 0.12, abs(pool - 0.49));
  float grain = mix(0.5, dtNoise(p * 7.5), dtLod);
  float fibre = mix(0.5, dtNoise(p * vec3(4.5, 16.0, 5.5)), dtLod);

  if (uRoleId < 4.5) {
    // 暖夕陽砂岩受光洗色（取代原本白紙 paperColor）與暗部污漬沉積
    vec3 warmWash = uRoleId < 0.5
      ? vec3(0.68, 0.56, 0.54)
      : (uRoleId < 1.5 ? vec3(0.62, 0.72, 0.34) : vec3(0.84, 0.74, 0.72));
    diffuseColor.rgb = mix(diffuseColor.rgb, warmWash, 0.18 * bloom);
    diffuseColor.rgb *= 1.0 - (ridge * 0.16 + (1.0 - pool) * 0.22);
    diffuseColor.rgb *= 1.0 + ((grain - 0.5) * 0.26 + (fibre - 0.5) * 0.12) * dtLod;
  }

  // 角色專屬表面細節：岩層節理＋頂面青苔（rock）、暖灰淡紫石砌＋深啡磚縫與邊角磨損（stone）、瓦脊（slate）
  if (uRoleId < 0.5) {
    // T10a：與近景岩石統一為暖灰淡紫石色，消除深藍偏色
    vec3 distRockTone = mix(vec3(0.58, 0.50, 0.56), vec3(0.68, 0.60, 0.63), bloom);
    diffuseColor.rgb = mix(diffuseColor.rgb, distRockTone, 0.42);
    float side = 1.0 - abs(dtN.y);
    float strata = sin(vDetailPos.y * 1.18 + sin(vDetailPos.x * 0.16 + vDetailPos.z * 0.16) * 1.7);
    diffuseColor.rgb *= 1.0 + strata * 0.10 * side * (0.35 + 0.65 * dtLod);
    // 深啡色岩縫＋向上岩階滋生夕陽橄欖青苔
    float rockSeam = smoothstep(0.72, 0.94, ridge) * dtLod;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.11, 0.10), rockSeam * 0.36);
    float moss = smoothstep(0.42, 0.82, dtN.y) * smoothstep(0.32, 0.68, pool);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.44, 0.20), moss * 0.62);
  } else if (uRoleId > 1.5 && uRoleId < 2.5) {
    // T10a：遠景古堡石牆統一暖灰淡紫底色＋深啡磚縫＋頂面微苔＋fwidth 稜線磨損
    vec3 distStoneTone = mix(vec3(0.64, 0.56, 0.60), vec3(0.72, 0.64, 0.64), bloom);
    diffuseColor.rgb = mix(diffuseColor.rgb, distStoneTone, 0.44);
    float course = abs(fract(vDetailPos.y * 0.85) - 0.5);
    float mortar = smoothstep(0.43, 0.49, course) * dtLod;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.12, 0.10), mortar * 0.42);
    float edgeWear = smoothstep(0.12, 0.48, length(fwidth(dtN))) * 0.16 * dtLod;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.14 + vec3(0.05, 0.04, 0.04), edgeWear);
    float topMoss = smoothstep(0.48, 0.85, dtN.y) * smoothstep(0.36, 0.72, pool);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.28, 0.40, 0.18), topMoss * 0.45);
  } else if (uRoleId > 2.5 && uRoleId < 3.5) {
    // 深青藍尖頂屋瓦斜紋與雨水鏽斑
    float shingle = sin(vDetailPos.y * 4.5 + vDetailPos.x * 1.8) * 0.07 * dtLod;
    diffuseColor.rgb *= 1.0 + shingle - (1.0 - pool) * 0.10;
  }
}
`;

const DETAIL_AERIAL_CHUNK = /* glsl */ `
#include <fog_fragment>
{
  vec3 dtN = normalize(vDetailNormalW);
  vec3 dtS = normalize(uSunDir);
  vec3 toCam = cameraPosition - vDetailWorldPos;
  float camDist = length(toCam);
  vec3 dtV = toCam / max(camDist, 1e-4);

  // 夕陽逆光暖金輪廓邊（令塔尖、城垛、拱橋與懸崖輪廓在遠方紫霧中清晰可辨）
  float fresnel = pow(max(1.0 - max(dot(dtN, dtV), 0.0), 0.0), 2.4);
  float sunBack = 0.30 + 0.70 * max(dot(-dtV, dtS), 0.0);
  float isWindow = step(4.5, uRoleId);
  vec3 rimEnergy = uSunRim * fresnel * sunBack * (0.42 + 0.36 * max(dtN.y, 0.0)) * (1.0 - isWindow);
  gl_FragColor.rgb += (vec3(1.0) - exp(-rimEnergy)) * 0.42;

  // 多層夕陽大氣透視：越遠越自然融入背景天空色（背陽薰衣草紫、向陽蜜桃金、雲海底部薄霧）
  float d = max(0.0, camDist - 54.0);
  float expFog = 1.0 - exp(-uFogDensity * uFogDensity * d * d * 1.42);
  float lowMist = smoothstep(7.5, -24.0, vDetailWorldPos.y) * smoothstep(38.0, 125.0, camDist) * 0.48;
  float hazeFactor = clamp(expFog * 0.80 + lowMist * (1.0 - expFog * 0.42), 0.0, 0.86);

  float sunFacing = pow(max(dot(-dtV, dtS), 0.0), 2.4);
  vec3 skyViolet = mix(uFogColor, vec3(0.60, 0.48, 0.84), 0.36);
  vec3 skyPeach = vec3(0.99, 0.75, 0.70);
  vec3 aerialCol = mix(skyViolet, skyPeach, sunFacing * 0.58) * 0.62;
  // 發光拱窗保留較強穿透力，極遠古堡仍可見溫暖點點窗燈
  gl_FragColor.rgb = mix(gl_FragColor.rgb, aerialCol, hazeFactor * (1.0 - isWindow * 0.48));
  gl_FragColor.rgb += dtDither(gl_FragCoord.xy) * (0.75 / 255.0);
}
`;

const DETAIL_VERT_PARS = /* glsl */ `
attribute vec3 aBob; // x: 浮沉相位, y: 浮沉振幅, z: 旗幟風動權重
uniform float uTime;
varying vec3 vDetailPos;
varying vec3 vDetailWorldPos;
varying vec3 vDetailNormalW;

// 承襲 pine-tree.js painterlyWindGLSL 的微風波形
vec2 distantWindAt(vec2 root, float phase) {
  float wave = sin(dot(root, vec2(1.1, 0.7)) - uTime * 1.85);
  float gust = 0.5 + 0.5 * sin(dot(root, vec2(0.48, -0.31)) - uTime * 0.78);
  float flutter = sin(uTime * 3.6 + phase) * 0.09;
  return vec2(0.14 + wave * 0.14 + gust * 0.14, 0.05 + wave * 0.06 + flutter);
}
`;

const DETAIL_VERT_BEGIN = /* glsl */ `
#include <begin_vertex>
vDetailPos = position;
transformed.y += sin(uTime * 0.32 + aBob.x) * aBob.y;
if (aBob.z > 0.001) {
  vec2 bw = distantWindAt(position.xz * 0.09, aBob.x + position.y * 0.35);
  transformed.xz += bw * aBob.z * 0.95;
}
`;

const DETAIL_VERT_PROJECT = /* glsl */ `
#include <project_vertex>
vec4 dtWorldPos = modelMatrix * vec4(transformed, 1.0);
vDetailWorldPos = dtWorldPos.xyz;
vDetailNormalW = normalize(mat3(modelMatrix) * objectNormal);
`;

function createRoleMaterial(role: DistantMaterialRole, shared: SharedDistantUniforms): MeshStandardMaterial {
  const isWindow = role === 'window';
  const mat = new MeshStandardMaterial({
    name: `DistantAssembled_${role}`,
    color: '#ffffff',
    vertexColors: true,
    roughness: role === 'slate' ? 0.78 : role === 'window' ? 0.32 : role === 'accent' ? 0.84 : 0.95,
    metalness: role === 'slate' ? 0.12 : role === 'accent' ? 0.06 : 0.01,
    emissive: isWindow ? new Color('#ffbe58') : new Color('#000000'),
    emissiveIntensity: isWindow ? 1.55 : 0.0,
    fog: false,
  });

  const roleUniform = { value: ROLE_INDEX[role] };
  mat.customProgramCacheKey = () => `distant-sunset-detail-v2-${role}`;
  mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms['uTime'] = shared.uTime;
    shader.uniforms['uSunDir'] = shared.uSunDir;
    shader.uniforms['uSunRim'] = shared.uSunRim;
    shader.uniforms['uFogColor'] = shared.uFogColor;
    shader.uniforms['uFogDensity'] = shared.uFogDensity;
    shader.uniforms['uRoleId'] = roleUniform;

    shader.vertexShader = DETAIL_VERT_PARS + '\n' + shader.vertexShader
      .replace('#include <begin_vertex>', DETAIL_VERT_BEGIN)
      .replace('#include <project_vertex>', DETAIL_VERT_PROJECT);

    shader.fragmentShader = DETAIL_NOISE_GLSL + '\n' + shader.fragmentShader
      .replace('#include <color_fragment>', DETAIL_COLOR_CHUNK)
      .replace('#include <fog_fragment>', DETAIL_AERIAL_CHUNK);
  };
  return mat;
}

/** 建立 6 種遠景組裝細節材質色盤，並回傳統一大氣與時間更新介面 */
export function createDistantMaterialPalette(sunDir: Vector3): DistantMaterialPalette {
  const shared: SharedDistantUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uSunRim: { value: new Color('#ffd499') },
    uFogColor: { value: new Color('#b98fd4') },
    uFogDensity: { value: 0.0020 },
  };

  const materials: Record<DistantMaterialRole, MeshStandardMaterial> = {
    rock: createRoleMaterial('rock', shared),
    grass: createRoleMaterial('grass', shared),
    stone: createRoleMaterial('stone', shared),
    slate: createRoleMaterial('slate', shared),
    accent: createRoleMaterial('accent', shared),
    window: createRoleMaterial('window', shared),
  };

  return {
    materials,
    setAtmosphere(dir: Vector3, fogColor: string, fogDensity: number): void {
      shared.uSunDir.value.copy(dir).normalize();
      shared.uFogColor.value.set(fogColor);
      shared.uFogDensity.value = fogDensity;
    },
    update(elapsed: number): void {
      shared.uTime.value = elapsed;
    },
    dispose(): void {
      for (const role of DISTANT_MATERIAL_ROLES) {
        materials[role].dispose();
      }
    },
  };
}
