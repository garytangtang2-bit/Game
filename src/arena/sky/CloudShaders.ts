/**
 * 3D 實體體積雲共用 GLSL 著色器：
 * - 頂點位移與不透明侵蝕法承襲 meteor-strike.js（toonCloudVert / toonCloudFrag）
 * - 切線差分重算法線與防過曝壓縮承襲 billowing-airburst.js（billow / volumeVertex / volumeFragment）
 * - 柔邊三階色帶 styleStep 與包裹受光承襲 smoke-column.js / ground-fog.js（smokeOptics）
 *
 * 重要：fwidth / dFdx / dFdy 只存在於片元著色器。凡注入頂點著色器之片段只可用
 * CLOUD_NOISE_COMMON_GLSL；微分函數一律放 CLOUD_FRAG_UTILS_GLSL 且只拼入 *_FRAG。
 */
import type { ShaderMaterial } from 'three';

/**
 * 切換低畫質著色器路徑（CLOUD_LOW_QUALITY：單八度雜訊、片元省略細節層）。
 * 只在狀態改變時標記 needsUpdate，避免每次 applyQuality 都重編譯程式。
 */
export function applyCloudQualityDefines(material: ShaderMaterial, low: boolean): void {
  const defines: Record<string, unknown> = material.defines ?? {};
  const isLow = 'CLOUD_LOW_QUALITY' in defines;
  if (isLow === low) return;
  if (low) defines['CLOUD_LOW_QUALITY'] = 1;
  else delete defines['CLOUD_LOW_QUALITY'];
  material.defines = defines;
  material.needsUpdate = true;
}

/** 僅含純數學 3D 雜訊之共用片段（安全注入頂點與片元著色器，絕不含 fwidth/dFdx/dFdy） */
export const CLOUD_NOISE_COMMON_GLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

// 參考 meteor-strike.js 的 ridgeFbm：低畫質走 1 八度、中／高畫質走 2 八度以兼顧 M1 效能
float ridgeFbm(vec3 p) {
  float n0 = 1.0 - abs(noise3(p) * 2.0 - 1.0);
  #ifdef CLOUD_LOW_QUALITY
    return n0 * n0 * 0.85;
  #else
    float v = 0.58 * n0 * n0;
    vec3 p1 = p * 2.06 + vec3(13.7, 29.3, 7.9);
    float n1 = 1.0 - abs(noise3(p1) * 2.0 - 1.0);
    return v + 0.30 * n1 * n1;
  #endif
}

// 參考 billowing-airburst.js 的 billow：低畫質 1 八度、中／高畫質 2 八度圓潤雲團雜訊
float billowNoise(vec3 p) {
  #ifdef CLOUD_LOW_QUALITY
    return noise3(p);
  #else
    return noise3(p) * 0.68 + noise3(p * 2.07 + 7.3) * 0.32;
  #endif
}
`;

/** 僅供片元著色器使用之微分抗鋸齒色階與螢幕空間抖色溶解（嚴禁注入頂點著色器） */
export const CLOUD_FRAG_UTILS_GLSL = /* glsl */ `
// 參考 smoke-column.js 的 styleStep：使用 fwidth 抗鋸齒柔邊色階（僅限片元著色器）
float styleStep(float edge, float value) {
  float aa = max(fwidth(value) * 1.15, 0.032);
  return smoothstep(edge - aa, edge + aa, value);
}

// 螢幕空間交錯梯度雜訊（兼用於防色帶與不透明抖色溶解）
float screenDither(vec2 fragCoord) {
  return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
}
`;

/** 3D 實體積雲與雲枕頂點著色器（靜態種子＋慢速飄移＋法向脊狀位移＋切線差分重算法線） */
export const TOON_CLOUD_VERT = /* glsl */ `
attribute vec4 aCloudParams; // x: warmth(0..1), y: erosion(0..1), z: seed, w: driftAmp
attribute vec4 aCloudMeta;   // x: phase, y: dispAmp, z: tier(0=sea, 0.5=mid, 1=high), w: maxFadeDist

uniform float uTime;
uniform float uSpeed;

varying vec3 vNormalW;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vViewDir;
varying vec4 vParams;
varying vec4 vMeta;
varying float vRelief;

${CLOUD_NOISE_COMMON_GLSL}

// 依單位球面點與靜態種子計算 3D 翻湧雲體位移表面（種子永不隨世界位置重算）
vec3 cloudSurface(vec3 dir, float seed, float dispAmp, float flowT) {
  vec3 sampleP = dir * 1.62 + vec3(seed * 1.7 + flowT * 0.16, -flowT * 0.11 + seed * 0.4, seed * 0.9 - flowT * 0.10);
  #ifdef CLOUD_LOW_QUALITY
    // 低畫質單八度脊狀位移（每頂點僅 3 次 noise3，大幅降低頂點著色器負載）
    float disp = (ridgeFbm(sampleP) - 0.42) * dispAmp;
  #else
    // 中／高畫質 2 八度脊狀＋1 八度圓潤膨脹（每頂點 9 次 noise3，較原本 18 次省一半）
    float ridge = ridgeFbm(sampleP);
    float puff = noise3(sampleP * 1.25 + vec3(3.1, -2.4, 5.7));
    float disp = ((ridge * 0.64 + puff * 0.36) - 0.46) * dispAmp;
  #endif
  // 積雲底部略收平，呈現平底蓬頂的自然積雲剪影
  float flatBottom = smoothstep(-0.22, -0.88, dir.y) * 0.16;
  vec3 p = dir * (1.0 + disp);
  p.y += flatBottom;
  return p;
}

void main() {
  vParams = aCloudParams;
  vMeta = aCloudMeta;
  float seed = aCloudParams.z;
  float driftAmp = aCloudParams.w;
  float phase = aCloudMeta.x;
  float dispAmp = aCloudMeta.y;
  float flowT = uTime * max(0.05, uSpeed);

  // 切線差分計算真實位移後表面法線（承襲 billowing-airburst.js volumeVertex）
  vec3 dir = normalize(position);
  vec3 displaced = cloudSurface(dir, seed, dispAmp, flowT);
  vec3 upRef = abs(dir.y) > 0.96 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 tangent = normalize(cross(upRef, dir));
  vec3 bitangent = cross(dir, tangent);
  float eps = 0.035;
  vec3 pT = cloudSurface(normalize(dir + tangent * eps), seed, dispAmp, flowT);
  vec3 pB = cloudSurface(normalize(dir + bitangent * eps), seed, dispAmp, flowT);
  vec3 rawN = cross(pT - displaced, pB - displaced);
  float rawLen = length(rawN);
  vec3 localN = rawLen > 1e-5 ? (rawN / rawLen) : dir;
  if (dot(localN, dir) < 0.0) localN = -localN;

  vLocalPos = displaced;
  vRelief = clamp((length(displaced) - 0.78) * 1.8, 0.0, 1.0);

  // 柔和連續飄移（只依靜態 phase 與 uTime 正弦滑移，永不穿島或閃爍）
  float freq = 0.075 * uSpeed;
  vec3 drift = vec3(
    sin(uTime * freq + phase) * driftAmp,
    cos(uTime * freq * 0.68 + phase * 1.3) * min(0.75, driftAmp * 0.18),
    cos(uTime * freq * 0.85 - phase * 0.7) * driftAmp * 0.62
  );

  vec4 wp = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
  wp.xyz += drift;
  vWorldPos = wp.xyz;

  // 正確處理非均勻縮放（寬扁雲體）的法線逆轉置近似
  mat3 instMat = mat3(modelMatrix) * mat3(instanceMatrix);
  vec3 sx = vec3(
    dot(instMat[0], instMat[0]),
    dot(instMat[1], instMat[1]),
    dot(instMat[2], instMat[2])
  );
  vec3 invScale = 1.0 / max(sqrt(sx), vec3(1e-4));
  mat3 normMat = mat3(
    instMat[0] * invScale.x * invScale.x,
    instMat[1] * invScale.y * invScale.y,
    instMat[2] * invScale.z * invScale.z
  );
  vNormalW = normalize(normMat * localN);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/** 3D 實體體積雲片元著色器（不透明 depthWrite、雜訊侵蝕 discard、抖色淡出、夕陽三階色帶與墨色雲腹） */
export const TOON_CLOUD_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSpeed;
uniform vec3 uSunDir;
uniform vec3 uColorHigh;
uniform vec3 uColorLow;
uniform vec3 uColorInk;
uniform vec3 uColorSunRim;
uniform vec3 uFogColor;
uniform float uGlobalOpacity;

varying vec3 vNormalW;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vViewDir;
varying vec4 vParams;
varying vec4 vMeta;
varying float vRelief;

${CLOUD_NOISE_COMMON_GLSL}
${CLOUD_FRAG_UTILS_GLSL}
float islandClearance(vec3 wp) {
  float rMain = length(wp.xz);
  float mainTop = smoothstep(-13.5, -5.0, wp.y);
  float mainOk = smoothstep(34.5, 42.5, rMain);
  float c = mix(1.0, mainOk, mainTop);

  float satTop = smoothstep(-13.0, -3.5, wp.y);
  float d1 = length(wp.xz - vec2(-34.0, -47.0));
  float d2 = length(wp.xz - vec2(33.0, -47.0));
  float d3 = length(wp.xz - vec2(57.0, -3.0));
  float satOk = smoothstep(12.2, 18.5, min(d1, min(d2, d3)));
  return c * mix(1.0, satOk, satTop);
}

void main() {
  float warmth = vParams.x;
  float baseErosion = vParams.y;
  float seed = vParams.z;
  float tier = vMeta.z;
  float maxFadeDist = vMeta.w;

  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 1e-4);
  vec3 N = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 L = normalize(uSunDir);

  // 遠距降低雜訊頻率，確保無 TAA 下遠處零閃爍
  float detailLod = 1.0 - smoothstep(110.0, 320.0, camDist);
  float flowT = uTime * max(0.05, uSpeed);
  vec3 nPos = vLocalPos * 1.95 + vec3(seed * 0.6 + flowT * 0.12, -flowT * 0.08, seed * 0.4);
  #ifdef CLOUD_LOW_QUALITY
    float erodeNoise = ridgeFbm(nPos) * 0.65 + billowNoise(nPos * 1.35 + vec3(5.2, -3.1, 2.7)) * 0.35;
  #else
    float erodeRidge = ridgeFbm(nPos);
    float erodeSoft = billowNoise(nPos * 1.35 + vec3(5.2, -3.1, 2.7));
    float erodeNoise = mix(erodeSoft, erodeRidge * 0.65 + erodeSoft * 0.35, 0.35 + 0.65 * detailLod);
  #endif

  // 邊緣不透明侵蝕裁切（承襲 meteor-strike.js toonCloudFrag + billowing-airburst.js）
  float ndotv = abs(dot(N, V));
  float edgeThin = pow(1.0 - ndotv, 1.55);
  float clearMask = islandClearance(vWorldPos);
  float dissolve = baseErosion * (0.28 + 0.85 * edgeThin) + (1.0 - clearMask) * 0.92;
  if (dissolve > 0.02 && erodeNoise < dissolve) discard;

  // 不透明螢幕空間抖色淡出（遠距融入地平線、近鏡避免阻擋視線、透明度拉桿相容）
  float nearFade = smoothstep(8.0, 19.0, camDist);
  float distFade = 1.0 - smoothstep(maxFadeDist * 0.72, maxFadeDist, camDist);
  float visMask = clamp(nearFade * distFade * clamp(uGlobalOpacity * 1.12, 0.0, 1.0), 0.0, 1.0);
  float dither = screenDither(gl_FragCoord.xy);
  if (visMask < 0.995 && dither > visMask) discard;

  // 包裹受光（承襲 smokeOptics 柔和半透射感）＋ 頂部天光 ＋ 雲脊起伏
  float ndl = dot(N, L);
  float wrapSun = clamp(ndl * 0.62 + 0.38, 0.0, 1.0);
  float topLight = clamp(N.y * 0.52 + 0.48, 0.0, 1.0);
  float lightVal = wrapSun * 0.56 + topLight * 0.28 + (erodeNoise * 0.55 + vRelief * 0.45) * 0.24;

  // 3 階夕陽色帶（fwidth 抗鋸齒柔邊）：墨紫雲腹 → 冷薰衣草陰影 → 暖粉桃中調 → 杏金亮冠
  float bandMid = styleStep(0.38, lightVal);
  float bandLit = styleStep(0.67, lightVal + warmth * 0.08);
  float underMask = smoothstep(0.14, -0.58, N.y) * (1.0 - wrapSun * 0.48);

  vec3 inkUnder = mix(uColorInk, uColorLow * 0.52, 0.25);
  vec3 shadowCol = mix(uColorLow, vec3(0.45, 0.37, 0.72), 0.38);
  vec3 midPeach = mix(uColorHigh, vec3(0.98, 0.68, 0.72), 0.40);
  vec3 sunCrown = mix(vec3(1.0, 0.82, 0.64), vec3(1.0, 0.93, 0.74), warmth);

  vec3 col = mix(shadowCol, midPeach, bandMid);
  col = mix(col, sunCrown, bandLit * (0.62 + 0.38 * warmth));
  // 雲底深墨紫反襯（令立體雲層體積感更扎實）
  col = mix(col, inkUnder, underMask * (0.72 - tier * 0.20));

  // 朝向太陽的暖金輪廓邊緣光＋侵蝕細邊透光銀金線（1 - exp(-x) 防過曝壓縮）
  float fresnel = pow(max(1.0 - ndotv, 0.0001), 2.1);
  float sunFwd = max(dot(-V, L), 0.0);
  float sunRimMask = smoothstep(0.18, 0.85, fresnel) * (0.28 + 0.72 * pow(sunFwd, 1.8));
  float erodeRim = (1.0 - smoothstep(0.0, 0.14, erodeNoise - dissolve)) * step(0.03, dissolve);
  vec3 rimEnergy = uColorSunRim * (sunRimMask * (0.58 + 0.42 * warmth) + erodeRim * pow(sunFwd, 1.4) * 0.42);
  col += (vec3(1.0) - col) * (vec3(1.0) - exp(-rimEnergy));

  // 背光輪廓微墨線強化（承襲 meteor-strike.js toonCloudFrag inkRim，柔和不生硬）
  float backInk = smoothstep(0.58, 0.86, fresnel) * smoothstep(0.25, -0.45, ndl) * (1.0 - sunFwd * 0.7);
  col = mix(col, uColorInk * 0.68, backInk * 0.45);
  if (!gl_FrontFacing) col *= 0.80;

  // 遠方大氣透視融入夕陽霞霧
  float haze = smoothstep(125.0, 360.0, camDist);
  vec3 hzCol = mix(uFogColor, vec3(1.0, 0.77, 0.68), pow(sunFwd, 2.2) * 0.56);
  col = mix(col, hzCol, haze * 0.54);

  // 線性 HDR 亮度校準（配合 exposure 1.04，低於 Bloom 0.96 門檻避免雲體過曝泛白）
  col = (vec3(1.0) - exp(-col * 1.12)) * 0.66;
  col += (dither - 0.5) * (0.8 / 255.0);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

/**
 * 3D 實體雲海深底層頂點著色器（與上層 3D 實心雲枕無縫銜接，填滿極遠地平線）：
 * 透過 3D 脊狀雜訊於頂點直接隆起波浪雲丘並重算世界法線，完全不透明寫入深度。
 */
export const CLOUD_BED_VERT = /* glsl */ `
uniform float uTime;
uniform float uSpeed;

varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vCrest;

${CLOUD_NOISE_COMMON_GLSL}

float bedElevation(vec2 xz, float flowT) {
  vec3 p = vec3(xz.x * 0.014 + flowT * 0.045, flowT * 0.025, xz.y * 0.014 + flowT * 0.022);
  #ifdef CLOUD_LOW_QUALITY
    return (ridgeFbm(p) - 0.42) * 9.5;
  #else
    float r = ridgeFbm(p);
    float b = noise3(p * 1.65 + vec3(4.1, 1.7, -3.3));
    return (r * 0.60 + b * 0.40 - 0.45) * 9.5;
  #endif
}

void main() {
  float flowT = uTime * max(0.05, uSpeed);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float radial = length(wp.xz);
  // 遠方地平線略微下弧貼合地球曲率與天空漸層
  float h = bedElevation(wp.xz, flowT);
  float eps = 2.8;
  float hx = bedElevation(wp.xz + vec2(eps, 0.0), flowT);
  float hz = bedElevation(wp.xz + vec2(0.0, eps), flowT);
  wp.y += h - smoothstep(260.0, 560.0, radial) * 9.0;

  vWorldPos = wp.xyz;
  vNormalW = normalize(vec3(h - hx, eps, h - hz));
  vCrest = clamp(h / 9.5 + 0.52, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/** 3D 實體雲海深底層片元著色器（3 階夕陽色帶＋太陽暖金散射＋地平線不透明抖色融入） */
export const CLOUD_BED_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSpeed;
uniform vec3 uSunDir;
uniform vec3 uColorHigh;
uniform vec3 uColorLow;
uniform vec3 uColorInk;
uniform vec3 uColorSunRim;
uniform vec3 uFogColor;
uniform float uGlobalOpacity;

varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vCrest;

${CLOUD_NOISE_COMMON_GLSL}
${CLOUD_FRAG_UTILS_GLSL}

void main() {
  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 1e-4);
  vec3 L = normalize(uSunDir);
  vec3 N = normalize(vNormalW);

  // 極遠邊緣採用螢幕空間抖色溶解（無需透明混合，杜絕一切排序閃爍）
  float radial = length(vWorldPos.xz);
  float edgeMask = (1.0 - smoothstep(370.0, 545.0, radial)) * clamp(uGlobalOpacity * 1.15, 0.0, 1.0);
  float dither = screenDither(gl_FragCoord.xy);
  if (edgeMask < 0.995 && dither > edgeMask) discard;

  float detailLod = 1.0 - smoothstep(100.0, 320.0, camDist);
  float flowT = uTime * max(0.05, uSpeed);
  #ifdef CLOUD_LOW_QUALITY
    float fine = 0.5;
  #else
    vec3 nPos = vec3(vWorldPos.x * 0.022 + flowT * 0.04, flowT * 0.02, vWorldPos.z * 0.022 + flowT * 0.02);
    float fine = detailLod > 0.04 ? mix(0.5, billowNoise(nPos), detailLod) : 0.5;
  #endif

  float wrapSun = clamp(dot(N, L) * 0.65 + 0.35, 0.0, 1.0);
  float sunFwd = max(dot(-V, L), 0.0);
  float lightVal = wrapSun * 0.50 + vCrest * 0.38 + fine * 0.16;

  float bandMid = styleStep(0.36, lightVal);
  float bandLit = styleStep(0.68, lightVal + pow(sunFwd, 2.0) * 0.14);

  vec3 valleyInk = mix(uColorInk, uColorLow * 0.62, 0.35);
  vec3 shadowCol = mix(uColorLow, vec3(0.42, 0.34, 0.68), 0.44);
  vec3 midPeach = mix(uColorHigh, vec3(0.96, 0.68, 0.72), 0.38);
  vec3 crestGold = vec3(1.0, 0.87, 0.68);

  vec3 col = mix(valleyInk, shadowCol, smoothstep(0.10, 0.42, vCrest));
  col = mix(col, midPeach, bandMid);
  col = mix(col, crestGold, bandLit * (0.48 + 0.42 * pow(sunFwd, 1.8)));

  vec3 sunGlint = uColorSunRim * (pow(sunFwd, 2.6) * 0.28 + pow(sunFwd, 9.0) * 0.36);
  col += (vec3(1.0) - col) * (vec3(1.0) - exp(-sunGlint));

  float hz = smoothstep(145.0, 445.0, radial);
  vec3 hzCol = mix(uFogColor, vec3(1.0, 0.79, 0.66), pow(sunFwd, 2.2) * 0.58);
  col = mix(col, hzCol, hz * 0.84);

  col = (vec3(1.0) - exp(-col * 1.10)) * 0.64;
  col += (dither - 0.5) * (0.8 / 255.0);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;
