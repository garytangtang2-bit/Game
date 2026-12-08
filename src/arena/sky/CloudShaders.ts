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
// 參考 smoke-column.js 的 styleStep：清脆 fwidth 抗鋸齒色階邊界（僅限片元著色器）
float styleStep(float edge, float value) {
  float aa = clamp(fwidth(value) * 1.15, 0.012, 0.045);
  return smoothstep(edge - aa, edge + aa, value);
}

// 螢幕空間交錯梯度雜訊（兼用於防色帶與極遠邊界不透明抖色溶解）
float screenDither(vec2 fragCoord) {
  return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
}

// 依視線與太陽方向計算夕陽大氣透視目標色（對應 SunsetSky.ts 四段夕陽色盤）
vec3 sunsetAerialColor(vec3 viewDir, vec3 sunDir, vec3 fogColor) {
  float up = max(viewDir.y, 0.0);
  float sunFwd = max(dot(viewDir, sunDir), 0.0);
  vec3 coolSky = mix(fogColor, vec3(0.46, 0.36, 0.72), smoothstep(0.02, 0.36, up));
  vec3 warmHorizon = mix(vec3(0.96, 0.62, 0.68), vec3(1.0, 0.80, 0.56), pow(sunFwd, 1.8));
  return mix(coolSky, warmHorizon, pow(sunFwd, 1.4) * 0.68 + (1.0 - smoothstep(0.0, 0.24, up)) * 0.22);
}
`;

/** 3D 實體積雲與雲枕頂點著色器（雙層低頻脊狀＋細層位移、平底積雲壓縮、切線差分重算法線） */
export const TOON_CLOUD_VERT = /* glsl */ `
attribute vec4 aCloudParams; // x: warmth(0..1), y: erosion(0..1), z: seed, w: driftAmp
attribute vec4 aCloudMeta;   // x: phase, y: dispAmp, z: tier(0=sea, 0.5=mid, 1=high), w: maxFadeDist
attribute vec4 aCloudForm;   // x: clusterOcc, y: heightNorm, z: flatBottom, w: radialPos

uniform float uTime;
uniform float uSpeed;

varying vec3 vNormalW;
varying vec3 vLocalPos;
varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vViewDir;
varying vec4 vParams;
varying vec4 vMeta;
varying vec4 vForm;
varying float vRelief;

${CLOUD_NOISE_COMMON_GLSL}

// 強低頻脊狀位移（塑造分瓣凹凸）＋細層次膨脹＋平底壓縮（絕不含任何微分函數）
vec3 cloudSurface(vec3 dir, float seed, float dispAmp, float flatBottom, float flowT, out float reliefOut) {
  vec3 driftOff = vec3(seed * 1.7 + flowT * 0.12, -flowT * 0.08 + seed * 0.4, seed * 0.9 - flowT * 0.09);
  vec3 lowP = dir * 1.32 + driftOff;
  #ifdef CLOUD_LOW_QUALITY
    // 低畫質單八度低頻脊狀位移（每點 3 次 noise3）
    float lowRidge = ridgeFbm(lowP);
    float disp = (lowRidge - 0.44) * dispAmp * 1.15;
    reliefOut = clamp(lowRidge * 1.18, 0.0, 1.0);
  #else
    // 中／高畫質：強低頻脊狀大瓣（2 八度）＋高頻細瓣（1 八度）
    float lowRidge = ridgeFbm(lowP);
    float finePuff = noise3(dir * 2.85 + driftOff * 1.35 + vec3(3.1, -2.4, 5.7));
    float combined = lowRidge * 0.74 + finePuff * 0.26;
    float disp = (combined - 0.45) * dispAmp * 1.24;
    reliefOut = clamp(lowRidge * 0.78 + finePuff * 0.32, 0.0, 1.0);
  #endif

  // 底部減少位移幅度並明顯壓平、微外展，形成經典平底積雲底部輪廓
  float underWeight = smoothstep(-0.08, -0.78, dir.y) * flatBottom;
  float effDisp = disp * (1.0 - underWeight * 0.55);
  vec3 p = dir * (1.0 + effDisp);
  float flatFloor = -0.34;
  float squashedY = flatFloor + (p.y - flatFloor) * (1.0 - flatBottom * 0.72);
  p.y = mix(p.y, squashedY, underWeight);
  p.xz *= 1.0 + underWeight * 0.14;
  return p;
}

void main() {
  vParams = aCloudParams;
  vMeta = aCloudMeta;
  vForm = aCloudForm;
  float seed = aCloudParams.z;
  float driftAmp = aCloudParams.w;
  float phase = aCloudMeta.x;
  float dispAmp = aCloudMeta.y;
  float flatBottom = aCloudForm.z;
  float flowT = uTime * max(0.05, uSpeed);

  // 切線差分計算真實位移後表面法線（承襲 billowing-airburst.js volumeVertex）
  vec3 dir = normalize(position);
  vLocalDir = dir;
  float reliefCenter = 0.5;
  vec3 displaced = cloudSurface(dir, seed, dispAmp, flatBottom, flowT, reliefCenter);
  vec3 upRef = abs(dir.y) > 0.96 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 tangent = normalize(cross(upRef, dir));
  vec3 bitangent = cross(dir, tangent);
  float eps = 0.042;
  float rDummy = 0.0;
  vec3 pT = cloudSurface(normalize(dir + tangent * eps), seed, dispAmp, flatBottom, flowT, rDummy);
  vec3 pB = cloudSurface(normalize(dir + bitangent * eps), seed, dispAmp, flatBottom, flowT, rDummy);
  vec3 rawN = cross(pT - displaced, pB - displaced);
  float rawLen = length(rawN);
  vec3 localN = rawLen > 1e-5 ? (rawN / rawLen) : dir;
  if (dot(localN, dir) < 0.0) localN = -localN;

  vLocalPos = displaced;
  vRelief = reliefCenter;

  // 柔和連續飄移（只依靜態 phase 與 uTime 正弦滑移，永不穿島或閃爍）
  float freq = 0.068 * uSpeed;
  vec3 drift = vec3(
    sin(uTime * freq + phase) * driftAmp,
    cos(uTime * freq * 0.65 + phase * 1.3) * min(0.65, driftAmp * 0.15),
    cos(uTime * freq * 0.82 - phase * 0.7) * driftAmp * 0.58
  );

  vec4 wp = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
  wp.xyz += drift;
  vWorldPos = wp.xyz;

  // 正確處理非均勻縮放（平底寬瓣）的法線逆轉置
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

/** 3D 實體體積雲片元著色器（夕陽四階色盤、叢集與底部假閉塞、內部瓣脊雕刻、太陽細亮邊、僅極遠邊界抖色淡出） */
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
varying vec3 vLocalDir;
varying vec3 vWorldPos;
varying vec3 vViewDir;
varying vec4 vParams;
varying vec4 vMeta;
varying vec4 vForm;
varying float vRelief;

${CLOUD_NOISE_COMMON_GLSL}
${CLOUD_FRAG_UTILS_GLSL}

// 主島與三座衛星島避讓距離遮罩（防止雲體穿入可踏競技場）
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
  if (uGlobalOpacity < 0.04) discard;
  float warmth = vParams.x;
  float baseErosion = vParams.y;
  float seed = vParams.z;
  float tier = vMeta.z;
  float maxFadeDist = vMeta.w;
  float clusterOcc = vForm.x;
  float heightNorm = vForm.y;

  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 1e-4);
  vec3 N = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 L = normalize(uSunDir);

  // 遠距降低高頻雜訊權重，確保無 TAA 下遠處零閃爍且輪廓乾淨
  float detailLod = 1.0 - smoothstep(120.0, 340.0, camDist);
  float flowT = uTime * max(0.05, uSpeed);
  vec3 drift = vec3(seed * 0.65 + flowT * 0.10, -flowT * 0.07, seed * 0.42);
  vec3 lowP = vLocalPos * 1.65 + drift;
  float lowRidge = ridgeFbm(lowP);
  #ifdef CLOUD_LOW_QUALITY
    float finePuff = 0.5;
    float formField = lowRidge;
    float microCrevice = lowRidge;
  #else
    float finePuff = billowNoise(vLocalPos * 3.35 + drift * 1.45 + vec3(5.2, -3.1, 2.7));
    float formField = mix(lowRidge, lowRidge * 0.68 + finePuff * 0.32, 0.35 + 0.65 * detailLod);
    // 沿太陽方向差分取樣脊狀雜訊，雕出單瓣內部的凸起與凹槽立體感
    float litStep = ridgeFbm(lowP + L * 0.24);
    float microCrevice = clamp(lowRidge + (litStep - lowRidge) * 1.15 * detailLod, 0.0, 1.0);
  #endif

  // 僅於避讓浮空島或高空薄雲（baseErosion > 0.1）做不透明侵蝕裁切，主體積雲保持扎實飽滿
  float ndotv = abs(dot(N, V));
  float clearMask = islandClearance(vWorldPos);
  float edgeThin = pow(1.0 - ndotv, 1.8);
  float dissolve = baseErosion * (0.25 + 0.90 * edgeThin) + (1.0 - clearMask) * 0.94;
  if (dissolve > 0.03 && formField < dissolve) discard;

  // 抖色淡出僅於極遠邊界（far edge）觸發，近中景全實心零點狀雜訊
  float farMask = 1.0 - smoothstep(maxFadeDist * 0.84, maxFadeDist, camDist);
  float nearMask = smoothstep(7.0, 14.0, camDist);
  float dither = screenDither(gl_FragCoord.xy);
  float edgeFade = farMask * nearMask;
  if (edgeFade < 0.995 && dither > edgeFade) discard;

  // 真實太陽方向受光＋微抬升天光（確保低仰角夕陽照亮雲冠頂面，同時保留深沉背光陰影）
  vec3 Ltop = normalize(L + vec3(0.0, 0.38, 0.0));
  float ndl = dot(N, L);
  float ndlTop = dot(N, Ltop);
  float sunWrap = clamp(ndlTop * 0.64 + 0.36, 0.0, 1.0);
  float directSun = smoothstep(-0.22, 0.72, ndl);

  // 假閉塞：朝叢集中心、底層大瓣、瓣腹下方與表面脊谷縫隙壓暗，徹底消除平白霧球感
  float bottomOcc = smoothstep(-0.72, 0.58, vLocalDir.y);
  float clusterShade = mix(0.30, 1.0, clusterOcc * 0.62 + heightNorm * 0.38);
  float creviceOcc = smoothstep(0.14, 0.82, microCrevice * 0.62 + vRelief * 0.38);
  float ao = clamp(clusterShade * mix(0.46, 1.0, bottomOcc) * mix(0.58, 1.0, creviceOcc), 0.14, 1.0);

  // 結合方向受光、內部瓣脊與假閉塞計算最終色階光值（覆蓋整個 0.08..0.98 區間）
  float lightVal = (sunWrap * 0.62 + directSun * 0.24 + clamp(N.y * 0.5 + 0.5, 0.0, 1.0) * 0.14) * mix(0.42, 1.08, ao);
  lightVal += (microCrevice - 0.48) * 0.24 * detailLod;
  lightVal = clamp(lightVal, 0.0, 1.0);

  // 四階夕陽色盤（對照 key art：深紫藍底縫 → 薰衣草紫中暗 → 暖粉桃中亮 → 暖桃金頂冠，絕非灰白）
  vec3 deepCrevice = mix(vec3(0.14, 0.11, 0.34), uColorInk * 0.88, 0.38);
  vec3 lavenderMid = mix(vec3(0.44, 0.31, 0.68), uColorLow, 0.36);
  vec3 peachMid = mix(vec3(0.95, 0.56, 0.64), uColorHigh, 0.32);
  vec3 goldCrown = mix(vec3(1.0, 0.76, 0.50), vec3(1.0, 0.91, 0.64), warmth);

  // 清脆 fwidth 抗鋸齒三道色階斷點
  float bLavender = styleStep(0.27, lightVal);
  float bPeach = styleStep(0.50, lightVal + warmth * 0.05);
  float bGold = styleStep(0.73, lightVal + warmth * 0.09);

  vec3 col = mix(deepCrevice, lavenderMid, bLavender);
  col = mix(col, peachMid, bPeach);
  col = mix(col, goldCrown, bGold * (0.72 + 0.28 * warmth));

  // 雲底平腹與叢集深縫額外冷紫藍壓暗（強化瓣間分界與體積厚度）
  float underDark = smoothstep(0.12, -0.58, N.y) * (1.0 - directSun * 0.55);
  float cavityDark = (1.0 - ao) * (1.0 - bPeach * 0.55);
  col = mix(col, deepCrevice * 0.82, clamp(underDark * (0.68 - tier * 0.16) + cavityDark * 0.38, 0.0, 0.82));

  // 太陽掠過處的纖細暖金亮邊（收窄 Fresnel 次方至 3.2，不泛白一片）
  float sunFwd = max(dot(-V, L), 0.0);
  float thinRim = pow(max(1.0 - ndotv, 0.0001), 3.2);
  float grazeMask = smoothstep(0.28, 0.86, thinRim)
    * smoothstep(-0.18, 0.55, ndl + 0.22)
    * (0.35 + 0.65 * pow(sunFwd, 1.6))
    * smoothstep(-0.35, 0.45, N.y);
  vec3 rimGlow = uColorSunRim * grazeMask * (0.78 + 0.48 * warmth);
  col += (vec3(1.0) - col) * (vec3(1.0) - exp(-rimGlow));

  // 背光輪廓極細深紫墨邊（強化多瓣重疊處的分離感）
  float backEdge = smoothstep(0.64, 0.90, pow(max(1.0 - ndotv, 0.0001), 2.4))
    * smoothstep(0.18, -0.45, ndl)
    * (1.0 - sunFwd * 0.72);
  col = mix(col, deepCrevice * 0.64, backEdge * 0.46);
  if (!gl_FrontFacing) col *= 0.76;

  // 遠景大氣透視朝夕陽天空色靠攏，但保留受光與暗部的剪影對比（不洗平）
  float aerial = smoothstep(145.0, 440.0, camDist);
  vec3 skyTarget = sunsetAerialColor(-V, L, uFogColor);
  float silhouetteKeep = mix(0.76, 1.08, bPeach);
  col = mix(col, skyTarget * silhouetteKeep, aerial * 0.46);

  // 線性 HDR 動態範圍壓縮（維持夕陽高飽和與立體反差，低於 Bloom 門檻 0.96 不爆白）
  col = (vec3(1.0) - exp(-col * 1.28)) * 0.76;
  col += (dither - 0.5) * (0.8 / 255.0);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

/**
 * 3D 實體雲海深底層頂點著色器（翻湧滾滾的積雲浪丘，絕非平坦白片）：
 * 以低頻大雲浪＋中頻圓瓣脊狀雜訊直接隆起深谷與波峰並重算世界法線，完全不透明寫入深度。
 */
export const CLOUD_BED_VERT = /* glsl */ `
uniform float uTime;
uniform float uSpeed;

varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vCrest;

${CLOUD_NOISE_COMMON_GLSL}

float bedElevation(vec2 xz, float flowT) {
  vec3 pLow = vec3(xz.x * 0.017 + flowT * 0.036, flowT * 0.020, xz.y * 0.017 + flowT * 0.018);
  #ifdef CLOUD_LOW_QUALITY
    return (ridgeFbm(pLow) - 0.44) * 12.5;
  #else
    float macroWave = ridgeFbm(pLow);
    float subBillow = noise3(vec3(xz.x * 0.040 - flowT * 0.025, flowT * 0.03, xz.y * 0.040 + flowT * 0.022));
    return (macroWave * 0.68 + subBillow * 0.32 - 0.46) * 13.5;
  #endif
}

void main() {
  float flowT = uTime * max(0.05, uSpeed);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float radial = length(wp.xz);
  float h = bedElevation(wp.xz, flowT);
  float eps = 2.4;
  float hx = bedElevation(wp.xz + vec2(eps, 0.0), flowT);
  float hz = bedElevation(wp.xz + vec2(0.0, eps), flowT);
  // 遠方地平線微下弧貼合天空，近中景保持起伏厚重感
  wp.y += h - smoothstep(280.0, 560.0, radial) * 9.5;

  vWorldPos = wp.xyz;
  vNormalW = normalize(vec3(h - hx, eps, h - hz));
  vCrest = clamp(h / 13.5 + 0.50, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/** 3D 實體雲海深底層片元著色器（滾湧波丘微雕、四階夕陽色盤、遠距大氣透視保起伏、僅極遠邊界抖色淡出） */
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
  if (uGlobalOpacity < 0.04) discard;
  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 1e-4);
  vec3 L = normalize(uSunDir);
  vec3 N = normalize(vNormalW);

  // 極遠邊緣（430..550 m）不透明螢幕空間抖色融入地平線，近中景完全實心
  float radial = length(vWorldPos.xz);
  float farMask = 1.0 - smoothstep(430.0, 550.0, radial);
  float dither = screenDither(gl_FragCoord.xy);
  if (farMask < 0.995 && dither > farMask) discard;

  // 片元雙層滾動雲浪場＋沿太陽方向斜率差分，在波谷與波峰間雕出密密麻麻的立體雲枕起伏
  float detailLod = 1.0 - smoothstep(125.0, 380.0, camDist);
  float flowT = uTime * max(0.05, uSpeed);
  vec3 wPos = vec3(vWorldPos.x * 0.026 + flowT * 0.032, flowT * 0.018, vWorldPos.z * 0.026 + flowT * 0.016);
  float macroRidge = ridgeFbm(wPos);
  #ifdef CLOUD_LOW_QUALITY
    float billowHeight = vCrest * 0.60 + macroRidge * 0.40;
    float sunSlope = 0.0;
  #else
    float fineBillow = billowNoise(wPos * 2.15 + vec3(4.3, -2.1, 7.9));
    float billowHeight = vCrest * 0.46 + macroRidge * 0.36 + mix(0.5, fineBillow, detailLod) * 0.18;
    // 沿太陽水平方向前採一步，令面向太陽的波枕斜坡亮起暖桃金、背陽波谷沉入深紫藍
    vec3 sunStep = vec3(L.x, 0.0, L.z) * 0.32;
    float aheadRidge = ridgeFbm(wPos + sunStep);
    float sunSlope = (macroRidge - aheadRidge) * 1.45 * (0.45 + 0.55 * detailLod);
  #endif

  vec3 Ltop = normalize(L + vec3(0.0, 0.36, 0.0));
  float ndlTop = dot(N, Ltop);
  float wrapSun = clamp(ndlTop * 0.62 + 0.38, 0.0, 1.0);
  float sunFwd = max(dot(-V, L), 0.0);

  // 波谷假閉塞：低谷處強壓暗成深紫藍，波峰頂處敞亮受夕陽直照
  float valleyAo = smoothstep(0.14, 0.78, billowHeight);
  float lightVal = clamp((wrapSun * 0.46 + billowHeight * 0.54) * mix(0.45, 1.06, valleyAo) + sunSlope * 0.32, 0.0, 1.0);

  // 與積雲統一的四階夕陽色盤：深紫藍波谷 → 薰衣草紫波腰 → 暖粉桃波背 → 暖桃金波峰
  vec3 deepValley = mix(vec3(0.12, 0.10, 0.32), uColorInk * 0.86, 0.40);
  vec3 lavenderSlope = mix(vec3(0.42, 0.30, 0.66), uColorLow, 0.38);
  vec3 peachWave = mix(vec3(0.94, 0.56, 0.65), uColorHigh, 0.34);
  vec3 goldCrest = mix(vec3(1.0, 0.76, 0.50), vec3(1.0, 0.90, 0.62), pow(sunFwd, 1.5));

  float bLavender = styleStep(0.28, lightVal);
  float bPeach = styleStep(0.52, lightVal + pow(sunFwd, 1.8) * 0.08);
  float bGold = styleStep(0.75, lightVal + pow(sunFwd, 1.8) * 0.14);

  vec3 col = mix(deepValley, lavenderSlope, bLavender);
  col = mix(col, peachWave, bPeach);
  col = mix(col, goldCrest, bGold * (0.68 + 0.32 * pow(sunFwd, 1.4)));

  // 波峰朝太陽處點綴纖細暖金反光，絕不過曝成白片
  float crestRim = smoothstep(0.60, 0.90, billowHeight) * pow(sunFwd, 2.4) * smoothstep(0.0, 0.45, sunSlope + 0.25);
  vec3 sunGlint = uColorSunRim * (crestRim * 0.55 + pow(sunFwd, 8.0) * 0.28 * bPeach);
  col += (vec3(1.0) - col) * (vec3(1.0) - exp(-sunGlint));

  // 遠方漸入夕陽大氣色，但拉遠起點（215..520 m）並保留波峰波谷明暗剪影
  float hz = smoothstep(215.0, 520.0, radial);
  vec3 hzCol = sunsetAerialColor(-V, L, uFogColor);
  col = mix(col, hzCol * mix(0.80, 1.06, bPeach), hz * 0.64);

  col = (vec3(1.0) - exp(-col * 1.26)) * 0.74;
  col += (dither - 0.5) * (0.8 / 255.0);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;
