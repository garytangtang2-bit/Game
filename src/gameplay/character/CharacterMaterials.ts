import {
  Color, Mesh, MeshStandardMaterial, NearestFilter, type Object3D, Vector3,
} from 'three';
import { addShaderPatch } from '../../render/ShaderPatches';

/** 夕陽方向（對齊 atmosphere.json sunDiscDir: elevation 14.5°, azimuth 214°） */
export const CHARACTER_SUN_DIR = new Vector3(-0.541, 0.250, -0.803).normalize();

/** 角色材質細節與夕陽輪廓光參數 */
export interface CharacterMaterialStyle {
  readonly id: string;
  readonly rimHex: string;
  readonly rimStrength: number;
  readonly rimPower: number;
  readonly fillHex: string;
  readonly fillStrength: number;
  readonly sparkleHex: string;
  readonly gemHex: string;
}

export const PLAYER_CHAR_STYLE: CharacterMaterialStyle = {
  id: 'player_red_gold',
  rimHex: '#ffaa62',
  rimStrength: 0.34,
  rimPower: 3.1,
  fillHex: '#ffae74',
  fillStrength: 0.38,
  sparkleHex: '#fff0a8',
  gemHex: '#ff8a2b',
};

export const OPPONENT_CHAR_STYLE: CharacterMaterialStyle = {
  id: 'opp_indigo_silver',
  rimHex: '#b8d4ff',
  rimStrength: 0.30,
  rimPower: 3.5,
  fillHex: '#9cb4ff',
  fillStrength: 0.22,
  sparkleHex: '#e8f4ff',
  gemHex: '#7c6eff',
};

/** 00GameDevs stone-arch.js 風格 3D 雜訊與布紋／皮革／金飾微閃共用 GLSL 函式 */
export const CHAR_NOISE_GLSL = /* glsl */ `
float chHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float chNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(chHash(i), chHash(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(chHash(i + vec3(0.0, 1.0, 0.0)), chHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(chHash(i + vec3(0.0, 0.0, 1.0)), chHash(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(chHash(i + vec3(0.0, 1.0, 1.0)), chHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}
float chClothWeave(vec3 p) {
  float warp = sin(p.x * 115.0 + sin(p.y * 28.0) * 0.6);
  float weft = sin(p.y * 115.0 + p.z * 45.0);
  float fibre = chNoise(p * vec3(24.0, 96.0, 32.0)) - 0.5;
  return (warp * weft) * 0.055 + fibre * 0.11;
}
float chLeatherGrain(vec3 p) {
  float cell = chNoise(p * 44.0);
  float fine = chNoise(p * 96.0);
  return (cell - 0.5) * 0.22 + (fine - 0.5) * 0.14;
}
float chGoldSparkle(vec3 p, vec3 nrm, vec3 viewDir, vec3 sunDir) {
  vec3 cell = floor(p * 68.0);
  float rnd = chHash(cell);
  vec3 h = normalize(viewDir + sunDir);
  float spec = pow(max(dot(nrm, h), 0.0), 22.0);
  float glint = smoothstep(0.76, 0.98, rnd) * (0.35 + spec * 1.45);
  return glint;
}
`;

/** 產生 KayKit 8×4 圖集分區辨識 GLSL：精準區分布料(0)、金銀飾(1)、皮革(2)、膚色(3) */
const KAYKIT_ROLE_GLSL = /* glsl */ `
float detectKayKitRole(vec2 uv) {
  vec2 c = floor(uv * vec2(8.0, 4.0));
  if (c.y < 0.5 && (abs(c.x - 5.0) < 0.5 || abs(c.x - 3.0) < 0.5)) return 1.0;
  if (c.y < 0.5 && c.x < 2.5) return 3.0;
  if ((c.y < 0.5 && c.x > 5.5) || (abs(c.y - 1.0) < 0.5 && c.x > 6.5) || (abs(c.y - 2.0) < 0.5 && (abs(c.x - 3.0) < 0.5 || abs(c.x - 5.0) < 0.5))) return 2.0;
  return 0.0;
}
`;

/**
 * 為 KayKit 基礎角色材質注入 00GameDevs 標準表面細節著色器（免新貼圖）：
 * - 布料區：織紋、水彩濃淡褶皺、邊緣磨損
 * - 金銀飾區：拉絲金屬質感、降粗糙度、夕陽高光微閃（sparkle）
 * - 皮革區：壓紋顆粒與縫線磨邊
 * - 夕陽方向性輪廓光＋視空間跟隨暖／冷補光（經 1-exp(-x) 壓縮防過曝）
 */
export function patchKayKitDetailMaterial(
  mat: MeshStandardMaterial,
  style: CharacterMaterialStyle,
): void {
  const rimCol = new Color(style.rimHex);
  const fillCol = new Color(style.fillHex);
  const sparkleCol = new Color(style.sparkleHex);
  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms['uRimColor'] = { value: rimCol };
      shader.uniforms['uRimStrength'] = { value: style.rimStrength };
      shader.uniforms['uRimPower'] = { value: style.rimPower };
      shader.uniforms['uFillColor'] = { value: fillCol };
      shader.uniforms['uFillStrength'] = { value: style.fillStrength };
      shader.uniforms['uSparkleColor'] = { value: sparkleCol };
      shader.uniforms['uSunDir'] = { value: CHARACTER_SUN_DIR };
      shader.vertexShader =
        `varying vec3 vCharLocal;\nvarying vec3 vCharWorldN;\nvarying vec3 vCharWorldV;\n` +
        shader.vertexShader
          .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>\nvCharWorldN = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>\nvCharLocal = position;`)
          .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvCharWorldV = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader =
        `varying vec3 vCharLocal;\nvarying vec3 vCharWorldN;\nvarying vec3 vCharWorldV;\nuniform vec3 uRimColor, uFillColor, uSparkleColor, uSunDir;\nuniform float uRimStrength, uRimPower, uFillStrength;\n${CHAR_NOISE_GLSL}\n${KAYKIT_ROLE_GLSL}\n` +
        shader.fragmentShader
          .replace('#include <color_fragment>', `#include <color_fragment>
            float chRole = 0.0;
            #ifdef USE_MAP
              chRole = detectKayKitRole(vMapUv);
            #endif
            vec3 chP = vCharLocal * 2.1;
            float chDrift = chNoise(chP * 1.1) * 1.4;
            float chPool = chNoise(chP * 2.2 + vec3(chDrift, chDrift * 0.5, 0.0));
            float chRidge = 1.0 - smoothstep(0.03, 0.14, abs(chPool - 0.5));
            if (chRole < 0.5) {
              float weave = chClothWeave(chP);
              float fold = (chPool - 0.5) * 0.24 - chRidge * 0.10;
              float edgeWear = smoothstep(0.45, 0.92, chNoise(chP * 6.5)) * 0.08;
              diffuseColor.rgb *= 1.0 + weave + fold;
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.18 + vec3(0.04, 0.03, 0.02), edgeWear);
            } else if (chRole < 1.5) {
              float brush = sin(chP.y * 90.0 + chP.x * 35.0) * 0.05;
              diffuseColor.rgb *= 1.06 + brush + (chPool - 0.5) * 0.12;
            } else if (chRole < 2.5) {
              float grain = chLeatherGrain(chP);
              diffuseColor.rgb *= 1.0 + grain - chRidge * 0.08;
            }`)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
            if (chRole > 0.5 && chRole < 1.5) roughnessFactor = min(roughnessFactor, 0.28);
            else if (chRole > 1.5 && chRole < 2.5) roughnessFactor = mix(roughnessFactor, 0.54, 0.55);`)
          .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
            if (chRole > 0.5 && chRole < 1.5) metalnessFactor = max(metalnessFactor, 0.78);`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            vec3 chN = normalize(normal);
            vec3 chV = normalize(vViewPosition);
            vec3 chWN = normalize(vCharWorldN);
            float ndv = clamp(abs(dot(chN, chV)), 0.0, 1.0);
            float sunBias = 0.32 + 0.68 * clamp(dot(chWN, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
            float rimF = pow(1.0 - ndv, uRimPower) * sunBias;
            float skinDamp = chRole > 2.5 ? 0.35 : 1.0;
            vec3 extraGlow = uRimColor * rimF * uRimStrength * skinDamp;
            if (uFillStrength > 0.001 && chRole < 2.5) {
              vec3 fillDir = normalize(vec3(-0.42, 0.48, 0.77));
              float fillNdl = max(dot(chN, fillDir), 0.0) * 0.65 + 0.35;
              float peak = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
              extraGlow += diffuseColor.rgb * uFillColor * (fillNdl * (uFillStrength / (peak + 0.16)));
            }
            if (chRole > 0.5 && chRole < 1.5) {
              float spk = chGoldSparkle(vCharLocal * 2.1, chWN, normalize(vCharWorldV), uSunDir);
              extraGlow += uSparkleColor * spk * 0.85;
            }
            totalEmissiveRadiance += vec3(1.0) - exp(-extraGlow);`);
    },
    `char_kaykit_detail_v2_${style.id}`,
  );
}

/** 套用細節著色器至 KayKit 模型並隱藏原本僵硬的靜態 Rogue_Cape（改由 ShaderCloth 取代防穿模） */
export function styleKayKitCharacter(root: Object3D, style: CharacterMaterialStyle): void {
  const patched = new Set<MeshStandardMaterial>();
  root.traverse((obj) => {
    if (obj.name === 'Rogue_Cape') {
      obj.visible = false;
      return;
    }
    if (!(obj instanceof Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!(m instanceof MeshStandardMaterial) || patched.has(m)) continue;
      patched.add(m);
      if (m.map) {
        m.map.magFilter = NearestFilter;
        m.map.needsUpdate = true;
      }
      m.roughness = Math.max(0.68, m.roughness);
      patchKayKitDetailMaterial(m, style);
    }
  });
}

/**
 * 配件共用細節材質（依頂點屬性 aPartRole 區分 0=布料、1=金銀飾微閃、2=皮革壓紋、3=法杖魔晶發光）：
 * 讓 assembleObject 風格拼合的多零件（肩披、衣擺、腰包、兜帽金邊、法杖）共用同一材質，壓低 draw call。
 */
export function createAccessoryDetailMaterial(
  style: CharacterMaterialStyle,
): { material: MeshStandardMaterial; timeUniform: { value: number } } {
  const mat = new MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.08,
  });
  const rimCol = new Color(style.rimHex);
  const fillCol = new Color(style.fillHex);
  const sparkleCol = new Color(style.sparkleHex);
  const gemCol = new Color(style.gemHex);
  const timeUniform = { value: 0 };

  addShaderPatch(
    mat,
    (shader) => {
      shader.uniforms['uRimColor'] = { value: rimCol };
      shader.uniforms['uRimStrength'] = { value: style.rimStrength };
      shader.uniforms['uRimPower'] = { value: style.rimPower };
      shader.uniforms['uFillColor'] = { value: fillCol };
      shader.uniforms['uFillStrength'] = { value: style.fillStrength * 0.75 };
      shader.uniforms['uSparkleColor'] = { value: sparkleCol };
      shader.uniforms['uGemColor'] = { value: gemCol };
      shader.uniforms['uSunDir'] = { value: CHARACTER_SUN_DIR };
      shader.uniforms['uTime'] = timeUniform;
      shader.vertexShader =
        `attribute float aPartRole;\nvarying float vPartRole;\nvarying vec3 vAccLocal;\nvarying vec3 vAccWorldN;\nvarying vec3 vAccWorldV;\n` +
        shader.vertexShader
          .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>\nvAccWorldN = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>\nvPartRole = aPartRole;\nvAccLocal = position;`)
          .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvAccWorldV = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader =
        `varying float vPartRole;\nvarying vec3 vAccLocal;\nvarying vec3 vAccWorldN;\nvarying vec3 vAccWorldV;\nuniform vec3 uRimColor, uFillColor, uSparkleColor, uGemColor, uSunDir;\nuniform float uRimStrength, uRimPower, uFillStrength, uTime;\n${CHAR_NOISE_GLSL}\n` +
        shader.fragmentShader
          .replace('#include <color_fragment>', `#include <color_fragment>
            vec3 accP = vAccLocal * 2.8;
            float accPool = chNoise(accP * 2.4 + vec3(chNoise(accP) * 1.2));
            float accRidge = 1.0 - smoothstep(0.03, 0.14, abs(accPool - 0.5));
            if (vPartRole < 0.5) {
              diffuseColor.rgb *= 1.0 + chClothWeave(accP) + (accPool - 0.5) * 0.22 - accRidge * 0.09;
            } else if (vPartRole < 1.5) {
              diffuseColor.rgb *= 1.05 + sin(accP.y * 85.0 + accP.x * 32.0) * 0.06 + (accPool - 0.5) * 0.10;
            } else if (vPartRole < 2.5) {
              diffuseColor.rgb *= 1.0 + chLeatherGrain(accP) - accRidge * 0.08;
            } else {
              diffuseColor.rgb = mix(diffuseColor.rgb, uGemColor * 1.25, 0.55);
            }`)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
            if (vPartRole > 0.5 && vPartRole < 1.5) roughnessFactor = 0.26;
            else if (vPartRole > 1.5 && vPartRole < 2.5) roughnessFactor = 0.54;
            else if (vPartRole >= 2.5) roughnessFactor = 0.16;`)
          .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
            if (vPartRole > 0.5 && vPartRole < 1.5) metalnessFactor = 0.82;
            else if (vPartRole >= 2.5) metalnessFactor = 0.15;`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            vec3 accN = normalize(normal);
            vec3 accV = normalize(vViewPosition);
            vec3 accWN = normalize(vAccWorldN);
            float ndv = clamp(abs(dot(accN, accV)), 0.0, 1.0);
            float sunBias = 0.34 + 0.66 * clamp(dot(accWN, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
            vec3 accGlow = uRimColor * pow(1.0 - ndv, uRimPower) * uRimStrength * sunBias;
            if (uFillStrength > 0.001 && vPartRole < 2.5) {
              float fillNdl = max(dot(accN, normalize(vec3(-0.42, 0.48, 0.77))), 0.0) * 0.62 + 0.38;
              accGlow += diffuseColor.rgb * uFillColor * (fillNdl * uFillStrength * 0.48);
            }
            if (vPartRole > 0.5 && vPartRole < 1.5) {
              accGlow += uSparkleColor * chGoldSparkle(vAccLocal * 2.8, accWN, normalize(vAccWorldV), uSunDir) * 0.92;
            } else if (vPartRole >= 2.5) {
              float pulse = 0.82 + 0.28 * sin(uTime * 3.8 + vAccLocal.y * 6.0);
              accGlow += uGemColor * (1.25 + (1.0 - ndv) * 1.1) * pulse;
            }
            totalEmissiveRadiance += vec3(1.0) - exp(-accGlow);`);
    },
    `char_acc_detail_v2_${style.id}`,
  );
  return { material: mat, timeUniform };
}
