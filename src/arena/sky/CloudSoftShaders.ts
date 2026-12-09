/**
 * 雲海與積雲半透明蓬鬆外殼（Soft Halo Shell）及近島薄霧（Island Mist）著色器：
 * - 外殼參考 billowing-airburst.js 的柔邊光暈與 smoke-column.js 的 Fresnel 邊緣散開
 * - 近島薄霧參考 ground-fog.js / interactive-ground-fog.js 的多頻緩流薄霧與軟邊交界衰減
 * - 嚴守規範：所有頂點著色器僅注入 CLOUD_NOISE_COMMON_GLSL，絕不含 fwidth / dFdx / dFdy
 */
import { CLOUD_FRAG_UTILS_GLSL, CLOUD_NOISE_COMMON_GLSL } from './CloudShaders';

/** 蓬鬆雲團半透明外殼頂點著色器（沿表面法向微膨脹並保留細捲噪聲流動） */
export const CLOUD_HALO_VERT = /* glsl */ `
attribute vec4 aCloudParams; // x: warmth, y: erosion, z: seed, w: driftAmp
attribute vec4 aCloudMeta;   // x: phase, y: dispAmp, z: tier, w: maxFadeDist
attribute vec4 aCloudForm;   // x: clusterOcc, y: heightNorm, z: flatBottom, w: radialPos

uniform float uTime;
uniform float uSpeed;
uniform float uShellExpand;

varying vec3 vNormalW;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec4 vParams;
varying vec4 vMeta;

${CLOUD_NOISE_COMMON_GLSL}

void main() {
  vParams = aCloudParams;
  vMeta = aCloudMeta;
  float seed = aCloudParams.z;
  float dispAmp = aCloudMeta.y;
  float flatBottom = aCloudForm.z;
  float flowT = uTime * max(0.05, uSpeed);

  vec3 dir = normalize(position);
  vec3 driftOff = vec3(seed * 1.7 + flowT * 0.065, -flowT * 0.038 + seed * 0.4, seed * 0.9 - flowT * 0.052);
  float lowRidge = ridgeFbm(dir * 1.38 + driftOff);
  float fineCurl = noise3(dir * 4.40 - driftOff * 1.45 + vec3(2.9, -4.1, 3.7));
  float disp = (lowRidge * 0.68 + fineCurl * 0.32 - 0.44) * dispAmp * 1.30;

  float underWeight = smoothstep(-0.06, -0.76, dir.y) * flatBottom;
  vec3 p = dir * (uShellExpand + disp * (1.0 - underWeight * 0.45));
  float flatFloor = -0.34 * uShellExpand;
  p.y = mix(p.y, flatFloor + (p.y - flatFloor) * (1.0 - flatBottom * 0.66), underWeight);
  p.xz *= 1.0 + underWeight * 0.14;

  vLocalPos = p;
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;

  mat3 instMat = mat3(modelMatrix) * mat3(instanceMatrix);
  vec3 sx = vec3(dot(instMat[0], instMat[0]), dot(instMat[1], instMat[1]), dot(instMat[2], instMat[2]));
  vec3 invScale = 1.0 / max(sqrt(sx), vec3(1e-4));
  mat3 normMat = mat3(
    instMat[0] * invScale.x * invScale.x,
    instMat[1] * invScale.y * invScale.y,
    instMat[2] * invScale.z * invScale.z
  );
  vNormalW = normalize(normMat * dir);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/** 蓬鬆雲團半透明外殼片元著色器（鐘形 Fresnel 輪廓散開＋噪聲捲邊＋島嶼軟交界＋粉金 rim） */
export const CLOUD_HALO_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSpeed;
uniform vec3 uSunDir;
uniform vec3 uColorHigh;
uniform vec3 uColorLow;
uniform vec3 uColorSunRim;
uniform vec3 uFogColor;
uniform float uGlobalOpacity;
uniform float uUltWeight;
uniform float uUltTime;

varying vec3 vNormalW;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec4 vParams;
varying vec4 vMeta;

${CLOUD_NOISE_COMMON_GLSL}
${CLOUD_FRAG_UTILS_GLSL}

void main() {
  if (uGlobalOpacity < 0.04) discard;
  float warmth = vParams.x;
  float seed = vParams.z;
  float maxFadeDist = vMeta.w;

  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 1e-4);
  vec3 N = normalize(vNormalW);
  vec3 L = normalize(uSunDir);

  float flowT = uTime * max(0.05, uSpeed);
  vec3 drift = vec3(seed * 0.65 + flowT * 0.06, -flowT * 0.035, seed * 0.42 - flowT * 0.045);
  float wispA = billowNoise(vLocalPos * 2.65 + drift);
  float wispB = noise3(vLocalPos * 5.60 - drift * 1.55 + vec3(4.1, -2.7, 3.3));
  float fluff = smoothstep(0.26, 0.86, wispA * 0.65 + wispB * 0.35);

  // 鐘形 Fresnel：避開球心實心區域、於輪廓周圍柔散成霧，最外切線邊再歸 0 絕無硬外框
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnelShell = smoothstep(0.02, 0.28, ndotv) * pow(1.0 - ndotv, 1.45);

  // 島嶼與地形軟交界淡出（soft-particle intersection fade）與遠近距離柔化（真半透明柔邊，無抖色網點）
  float islandFade = islandSoftMask(vWorldPos, 11.5);
  float nearFade = smoothstep(8.0, 18.0, camDist);
  float farFade = 1.0 - smoothstep(maxFadeDist * 0.55, maxFadeDist * 0.92, camDist);
  float alpha = fresnelShell * fluff * islandFade * nearFade * farFade * 0.50 * uGlobalOpacity;
  if (alpha < 0.01) discard;

  float ndl = dot(N, L);
  float sunSide = smoothstep(-0.30, 0.65, ndl + 0.16);
  float sunFwd = max(dot(-V, L), 0.0);
  vec3 shadeCol = mix(vec3(0.64, 0.52, 0.80), uColorLow * 1.15, 0.36);
  vec3 warmCol = mix(vec3(0.98, 0.88, 0.88), vec3(1.0, 0.80, 0.68), sunSide * (0.55 + 0.45 * warmth));
  vec3 col = mix(shadeCol, warmCol, 0.38 + 0.62 * sunSide);

  vec3 rimTint = mix(vec3(1.0, 0.80, 0.66), uColorSunRim, 0.5);
  col += rimTint * sunSide * (0.30 + 0.45 * pow(sunFwd, 1.4)) * (1.0 - ndotv);

  vec3 skyTarget = sunsetAerialColor(-V, L, uFogColor);
  float aerial = smoothstep(100.0, 320.0, camDist);
  col = mix(col, skyTarget, aerial * 0.58);
  col = (vec3(1.0) - exp(-col * 1.20)) * 0.78;
  float uw = clamp(uUltWeight, 0.0, 1.0);
  if (uw > 0.001) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 ultHalo = mix(vec3(0.075, 0.025, 0.145), vec3(0.32, 0.095, 0.28), clamp(luma, 0.0, 1.0));
    col = mix(col, ultHalo, uw);
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), clamp(alpha, 0.0, 0.62));
}
`;

/** 近島薄霧環頂點著色器（參考 ground-fog.js 的輕微起伏薄霧面，絕不含微分函數） */
export const CLOUD_MIST_VERT = /* glsl */ `
uniform float uTime;
uniform float uSpeed;

varying vec3 vWorldPos;
varying vec2 vMistUv;

${CLOUD_NOISE_COMMON_GLSL}

void main() {
  vMistUv = uv;
  float flowT = uTime * max(0.05, uSpeed);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float swell = noise3(vec3(wp.x * 0.045 + flowT * 0.05, flowT * 0.025, wp.z * 0.045 - flowT * 0.04));
  wp.y += (swell - 0.5) * 1.8;
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/** 近島薄霧環片元著色器（多層緩流噪聲＋徑向與地形軟交界淡出＋向陽粉金散射） */
export const CLOUD_MIST_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSpeed;
uniform vec3 uSunDir;
uniform vec3 uColorHigh;
uniform vec3 uColorLow;
uniform vec3 uColorSunRim;
uniform vec3 uFogColor;
uniform float uGlobalOpacity;
uniform float uUltWeight;
uniform float uUltTime;

varying vec3 vWorldPos;
varying vec2 vMistUv;

${CLOUD_NOISE_COMMON_GLSL}
${CLOUD_FRAG_UTILS_GLSL}

void main() {
  if (uGlobalOpacity < 0.04) discard;
  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 1e-4);
  vec3 L = normalize(uSunDir);

  float flowT = uTime * max(0.05, uSpeed);
  vec3 p1 = vec3(vWorldPos.x * 0.038 + flowT * 0.042, vWorldPos.y * 0.08 + flowT * 0.015, vWorldPos.z * 0.038 - flowT * 0.032);
  vec3 p2 = vec3(vWorldPos.x * 0.082 - flowT * 0.030, vWorldPos.y * 0.11, vWorldPos.z * 0.082 + flowT * 0.036);
  float n1 = billowNoise(p1);
  float n2 = noise3(p2 + vec3(3.7, -1.9, 6.2));
  float mistPattern = smoothstep(0.24, 0.88, n1 * 0.65 + n2 * 0.35);

  // 內外緣與視角掠射柔化，令薄霧貼抱懸崖邊緣卻毫無硬交線
  float radialBell = sin(clamp(vMistUv.y, 0.0, 1.0) * 3.14159265);
  radialBell = pow(max(radialBell, 0.0), 1.35);
  float viewSoft = smoothstep(0.03, 0.28, abs(V.y));
  float nearCamFade = smoothstep(7.0, 18.0, camDist);
  float islandSoft = smoothstep(0.0, 0.62, islandSoftMask(vWorldPos, 10.0) + 0.18);

  float alpha = mistPattern * radialBell * viewSoft * nearCamFade * islandSoft * 0.34 * uGlobalOpacity;
  if (alpha < 0.01) discard;

  float sunFwd = max(dot(-V, L), 0.0);
  float sunSide = smoothstep(-0.35, 0.65, dot(normalize(vec3(vWorldPos.x, 0.25, vWorldPos.z)), L));
  vec3 mauveMist = mix(vec3(0.70, 0.58, 0.84), uColorLow * 1.18, 0.35);
  vec3 warmMist = mix(vec3(0.98, 0.86, 0.84), uColorSunRim, 0.45);
  vec3 col = mix(mauveMist, warmMist, clamp(sunSide * 0.55 + pow(sunFwd, 1.6) * 0.45, 0.0, 1.0));
  vec3 skyTarget = sunsetAerialColor(-V, L, uFogColor);
  col = mix(col, skyTarget, 0.25);
  col = (vec3(1.0) - exp(-col * 1.18)) * 0.78;
  // 大招天地變色：近島薄霧轉暗紫紅並帶微弱電光脈衝
  float uw = clamp(uUltWeight, 0.0, 1.0);
  if (uw > 0.001) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 ultMist = mix(vec3(0.085, 0.026, 0.16), vec3(0.30, 0.082, 0.26), clamp(luma, 0.0, 1.0));
    float flicker = 0.5 + 0.5 * sin(uUltTime * 9.0 + vWorldPos.x * 0.18 + vWorldPos.z * 0.15);
    ultMist += vec3(0.32, 0.12, 0.45) * smoothstep(0.86, 1.0, flicker) * mistPattern * 0.45;
    col = mix(col, ultMist, uw);
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), clamp(alpha, 0.0, 0.42));
}
`;
