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

/** 僅供片元著色器使用之微分抗鋸齒色階、島嶼軟交界與螢幕抖色（嚴禁注入頂點著色器） */
export const CLOUD_FRAG_UTILS_GLSL = /* glsl */ `
// 參考 smoke-column.js 的 styleStep：加入可調柔邊係數，使 cel 分層細碎柔和不僵硬（僅限片元）
float softCelStep(float edge, float value, float softness) {
  float aa = max(clamp(fwidth(value) * 1.35, 0.016, 0.055), softness);
  return smoothstep(edge - aa, edge + aa, value);
}

// 螢幕空間交錯梯度雜訊（兼用於邊緣蓬鬆抖色柔化與極遠邊界淡出）
float screenDither(vec2 fragCoord) {
  return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
}

// 依視線與太陽方向計算夕陽大氣透視目標色（對應 SunsetSky.ts 四段夕陽色盤）
vec3 sunsetAerialColor(vec3 viewDir, vec3 sunDir, vec3 fogColor) {
  float up = max(viewDir.y, 0.0);
  float sunFwd = max(dot(viewDir, sunDir), 0.0);
  vec3 coolSky = mix(fogColor, vec3(0.54, 0.44, 0.78), smoothstep(0.02, 0.36, up));
  vec3 warmHorizon = mix(vec3(0.98, 0.68, 0.72), vec3(1.0, 0.84, 0.62), pow(sunFwd, 1.6));
  return mix(coolSky, warmHorizon, pow(sunFwd, 1.35) * 0.68 + (1.0 - smoothstep(0.0, 0.26, up)) * 0.26);
}

// 解析式主島與三座衛星島軟交界遮罩（模擬 soft-particle depth fade，避免雲體與懸崖切出硬線）
float islandSoftMask(vec3 wp, float pad) {
  float ang = atan(wp.z, wp.x);
  float edgeR = 36.0 + cos(ang * 4.0) * 2.4 + sin(ang * 3.0 + 0.5) * 1.7 + cos(ang * 7.0 - 0.8) * 1.15;
  // 懸崖隨深度內縮成錐底，令雲海可輕輕貼近島底但絕不穿出硬邊
  float taper = smoothstep(-24.0, -3.5, wp.y);
  float rEff = edgeR * mix(0.58, 1.0, taper);
  float rMain = length(wp.xz);
  float mainTop = smoothstep(-21.0, -4.5, wp.y);
  float mainFade = smoothstep(rEff - 2.0, rEff + pad, rMain);
  float c = mix(1.0, mainFade, mainTop);

  float satTop = smoothstep(-16.0, -3.0, wp.y);
  float d1 = length(wp.xz - vec2(-34.0, -47.0));
  float d2 = length(wp.xz - vec2(33.0, -47.0));
  float d3 = length(wp.xz - vec2(57.0, -3.0));
  float satFade = smoothstep(11.5, 11.5 + pad * 0.9, min(d1, min(d2, d3)));
  return c * mix(1.0, satFade, satTop);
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

// 強低頻脊狀位移（大瓣）＋中頻圓捲＋高頻細小凸起與捲邊（絕不含任何微分函數）
vec3 cloudSurface(vec3 dir, float seed, float dispAmp, float flatBottom, float flowT, out float reliefOut) {
  vec3 driftOff = vec3(seed * 1.7 + flowT * 0.065, -flowT * 0.038 + seed * 0.4, seed * 0.9 - flowT * 0.052);
  vec3 lowP = dir * 1.38 + driftOff;
  #ifdef CLOUD_LOW_QUALITY
    float lowRidge = ridgeFbm(lowP);
    float disp = (lowRidge - 0.44) * dispAmp * 1.15;
    reliefOut = clamp(lowRidge * 1.18, 0.0, 1.0);
  #else
    float lowRidge = ridgeFbm(lowP);
    float midPuff = billowNoise(dir * 2.65 + driftOff * 1.25 + vec3(3.1, -2.4, 5.7));
    float fineCurl = noise3(dir * 5.20 - driftOff * 1.65 + vec3(-4.7, 6.2, 1.9));
    float combined = lowRidge * 0.58 + midPuff * 0.28 + fineCurl * 0.14;
    float disp = (combined - 0.46) * dispAmp * 1.32;
    reliefOut = clamp(lowRidge * 0.62 + midPuff * 0.26 + fineCurl * 0.22, 0.0, 1.0);
  #endif

  // 底部減少位移幅度並略壓平、微外展，保留平底積雲結構但不僵硬
  float underWeight = smoothstep(-0.06, -0.76, dir.y) * flatBottom;
  float effDisp = disp * (1.0 - underWeight * 0.48);
  vec3 p = dir * (1.0 + effDisp);
  float flatFloor = -0.34;
  float squashedY = flatFloor + (p.y - flatFloor) * (1.0 - flatBottom * 0.68);
  p.y = mix(p.y, squashedY, underWeight);
  p.xz *= 1.0 + underWeight * 0.14;
  return p;
}

void main() {
  vParams = aCloudParams;
  vMeta = aCloudMeta;
  vForm = aCloudForm;
  float seed = aCloudParams.z;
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

  // 雲團本體保持穩定不整團飄移，僅由雲面噪聲隨時間輕微流動
  vec4 wp = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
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
uniform float uUltWeight;
uniform float uUltTime;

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

// 改用共用解析式島嶼軟交界（islandSoftMask）於片元內做漸進噪聲柔化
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

  // 遠距平滑降頻，無 TAA 下零閃爍且輪廓自然柔和
  float detailLod = 1.0 - smoothstep(110.0, 310.0, camDist);
  float flowT = uTime * max(0.05, uSpeed);
  vec3 drift = vec3(seed * 0.65 + flowT * 0.055, -flowT * 0.032, seed * 0.42 - flowT * 0.042);
  vec3 lowP = vLocalPos * 1.65 + drift;
  float lowRidge = ridgeFbm(lowP);
  #ifdef CLOUD_LOW_QUALITY
    float fineWisp = 0.5;
    float formField = lowRidge;
    float microCrevice = lowRidge;
  #else
    float finePuff = billowNoise(vLocalPos * 3.45 + drift * 1.35 + vec3(5.2, -3.1, 2.7));
    float fineWisp = noise3(vLocalPos * 6.40 - drift * 1.85 + vec3(-2.3, 4.1, 6.8));
    float formField = mix(lowRidge, lowRidge * 0.54 + finePuff * 0.30 + fineWisp * 0.16, 0.35 + 0.65 * detailLod);
    // 沿太陽方向差分取樣脊狀雜訊，雕出細小凸起與捲邊光影
    float litStep = ridgeFbm(lowP + L * 0.22);
    float microCrevice = clamp(lowRidge * 0.72 + fineWisp * 0.28 + (litStep - lowRidge) * 1.05 * detailLod, 0.0, 1.0);
  #endif

  // 1) T11a 順滑邊緣柔化：改以純 3D 空間噪聲自然侵蝕（參考 meteor-strike.js toonCloudFrag），
  //    徹底移除近景螢幕抖色（screenDither）discard，外緣柔散改由真半透明 CLOUD_HALO 外殼承接
  float ndotv = abs(dot(N, V));
  float dither = screenDither(gl_FragCoord.xy);
  float clearMask = islandSoftMask(vWorldPos, 9.5);
  float edgeThin = pow(max(1.0 - ndotv, 0.0), 1.85);
  float farMask = 1.0 - smoothstep(maxFadeDist * 0.80, maxFadeDist, camDist);
  float nearMask = smoothstep(6.0, 13.5, camDist);
  float dissolve = baseErosion * (0.20 + 0.78 * edgeThin)
    + edgeThin * 0.24
    + (1.0 - clearMask) * 0.90
    + (1.0 - nearMask) * 0.88
    + (1.0 - farMask) * 0.92;
  if (dissolve > 0.04 && formField < dissolve) discard;

  // 真實太陽方向（sunDiscDirection）受光＋柔和天光包裹，令暗面維持通透淡紫而非死黑
  vec3 Ltop = normalize(L + vec3(0.0, 0.34, 0.0));
  float ndl = dot(N, L);
  float ndlTop = dot(N, Ltop);
  float sunWrap = clamp(ndlTop * 0.58 + 0.42, 0.0, 1.0);
  float directSun = smoothstep(-0.24, 0.72, ndl);

  // 柔和假閉塞：保留雲瓣層次但大幅減輕過暗的塑膠感陰影
  float bottomOcc = smoothstep(-0.74, 0.54, vLocalDir.y);
  float clusterShade = mix(0.46, 1.0, clusterOcc * 0.58 + heightNorm * 0.42);
  float creviceOcc = smoothstep(0.14, 0.84, microCrevice * 0.58 + vRelief * 0.42);
  float ao = clamp(clusterShade * mix(0.62, 1.0, bottomOcc) * mix(0.72, 1.0, creviceOcc), 0.28, 1.0);

  // 2) 細碎 5 階 cel 分層（4 道斷點＋高頻噪聲邊界擾動，徹底打破大塊平色）
  float lightVal = (sunWrap * 0.58 + directSun * 0.26 + clamp(N.y * 0.5 + 0.5, 0.0, 1.0) * 0.16) * mix(0.56, 1.08, ao);
  lightVal += (microCrevice - 0.48) * 0.22 * detailLod;
  float bandJitter = (fineWisp - 0.5) * 0.13 * detailLod + (formField - 0.5) * 0.08;
  float jitteredLight = clamp(lightVal + bandJitter, 0.0, 1.0);

  // 目標圖夕陽蓬鬆雲色盤：暗面淡紫 → 次暗薰衣草粉 → 中間調暖白 → 暖粉桃金 → 頂冠粉金亮面
  vec3 softViolet = mix(vec3(0.42, 0.34, 0.62), uColorLow * 0.92, 0.42);
  vec3 mistyMauve = mix(vec3(0.62, 0.49, 0.76), uColorLow * 1.12, 0.36);
  vec3 warmCream  = mix(vec3(0.96, 0.88, 0.89), uColorHigh * 1.04, 0.24);
  vec3 peachGold  = mix(vec3(1.00, 0.76, 0.66), uColorHigh, 0.30);
  vec3 pinkGold   = mix(vec3(1.00, 0.86, 0.70), vec3(1.00, 0.92, 0.78), warmth);

  float bMauve = softCelStep(0.24, jitteredLight, 0.055);
  float bCream = softCelStep(0.43, jitteredLight + warmth * 0.04, 0.062);
  float bPeach = softCelStep(0.62, jitteredLight + warmth * 0.07, 0.058);
  float bGold  = softCelStep(0.79, jitteredLight + warmth * 0.10, 0.050);

  vec3 col = mix(softViolet, mistyMauve, bMauve);
  col = mix(col, warmCream, bCream);
  col = mix(col, peachGold, bPeach * (0.68 + 0.32 * warmth));
  col = mix(col, pinkGold, bGold * (0.72 + 0.28 * warmth));

  // 輕柔雲底淡紫壓色（唔再壓成深黑紫塑膠塊）
  float underTint = smoothstep(0.08, -0.62, N.y) * (1.0 - directSun * 0.52);
  col = mix(col, softViolet * 0.88, clamp(underTint * (0.42 - tier * 0.12), 0.0, 0.46));

  // 向陽面粉金色輪廓光（rim，方向用 sunDiscDirection，加前向銀邊散射令雲緣發亮蓬鬆）
  float sunFwd = max(dot(-V, L), 0.0);
  float softRim = pow(max(1.0 - ndotv, 0.0001), 2.15);
  float sunSide = smoothstep(-0.28, 0.62, ndl + 0.18);
  float rimMask = smoothstep(0.14, 0.84, softRim) * sunSide * (0.42 + 0.58 * pow(sunFwd, 1.35));
  vec3 pinkGoldRim = mix(vec3(1.0, 0.78, 0.66), uColorSunRim, 0.48);
  vec3 rimGlow = pinkGoldRim * rimMask * (0.85 + 0.52 * warmth) * (0.75 + 0.35 * formField);
  col += (vec3(1.0) - col) * (vec3(1.0) - exp(-rimGlow));

  // 雲緣輕度空氣提亮（配合真半透明 CLOUD_HALO 外殼，令輪廓順滑融入霧氣無網點）
  float airHalo = smoothstep(0.26, 0.90, pow(max(1.0 - ndotv, 0.0001), 1.75)) * (0.48 + 0.52 * formField);
  vec3 skyTarget = sunsetAerialColor(-V, L, uFogColor);
  col = mix(col, mix(skyTarget, pinkGoldRim, sunSide * 0.48), airHalo * 0.42);
  if (!gl_FrontFacing) col *= 0.86;

  // 3) 近、中、遠三層大氣層次（近層清晰蓬鬆 → 中層暖粉薄霧 → 遠層柔和融入天色）
  float midLayer = smoothstep(105.0, 235.0, camDist);
  float farLayer = smoothstep(235.0, 445.0, camDist);
  float aerialMix = midLayer * 0.30 + farLayer * 0.44;
  float silhouetteKeep = mix(0.90, 1.06, bCream);
  col = mix(col, skyTarget * silhouetteKeep, clamp(aerialMix, 0.0, 0.74));

  // 線性 HDR 動態範圍壓縮（保持柔亮空氣感，低於 Bloom 門檻 0.96 不爆白）
  col = (vec3(1.0) - exp(-col * 1.24)) * 0.78;
  // 大招天地變色：雲體轉暗紫紅、壓暗亮部、雲隙偶發冷紫電光閃爍
  float uw = clamp(uUltWeight, 0.0, 1.0);
  if (uw > 0.001) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 ultDark = mix(vec3(0.055, 0.020, 0.115), vec3(0.24, 0.068, 0.22), clamp(luma * 1.15, 0.0, 1.0));
    // 雲瓣裂隙（低 microCrevice / 邊緣槽溝）電光閃爍
    float cellT = floor(uUltTime * 6.5);
    vec2 flashGrid = floor(vWorldPos.xz * 0.045);
    float fHash = hash31(vec3(flashGrid, cellT));
    float fPulse = smoothstep(0.82, 0.99, fHash) * pow(1.0 - fract(uUltTime * 6.5), 2.4);
    float crevice = (1.0 - smoothstep(0.18, 0.52, microCrevice)) * smoothstep(0.20, 0.65, formField);
    vec3 bolt = vec3(0.92, 0.56, 1.0) * crevice * fPulse * 1.35;
    col = mix(col, ultDark + bolt, uw);
  }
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
uniform float uUltWeight;
uniform float uUltTime;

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

  // 極遠邊緣（450..555 m）以大氣天色平滑融合並於最外緣裁切，無螢幕抖色網點
  float radial = length(vWorldPos.xz);
  float farMask = 1.0 - smoothstep(450.0, 555.0, radial);
  float dither = screenDither(gl_FragCoord.xy);
  if (farMask < 0.015) discard;

  // 片元雙層滾動雲浪場＋高頻捲邊＋沿太陽方向斜率差分，雕出蓬鬆雲枕細節
  float detailLod = 1.0 - smoothstep(115.0, 350.0, camDist);
  float flowT = uTime * max(0.05, uSpeed);
  vec3 wPos = vec3(vWorldPos.x * 0.026 + flowT * 0.020, flowT * 0.012, vWorldPos.z * 0.026 + flowT * 0.010);
  float macroRidge = ridgeFbm(wPos);
  #ifdef CLOUD_LOW_QUALITY
    float fineWisp = 0.5;
    float billowHeight = vCrest * 0.60 + macroRidge * 0.40;
    float sunSlope = 0.0;
  #else
    float fineBillow = billowNoise(wPos * 2.25 + vec3(4.3, -2.1, 7.9));
    float fineWisp = noise3(wPos * 4.80 - vec3(2.1, -3.5, 5.4));
    float billowHeight = vCrest * 0.44 + macroRidge * 0.34 + mix(0.5, fineBillow * 0.72 + fineWisp * 0.28, detailLod) * 0.22;
    vec3 sunStep = vec3(L.x, 0.0, L.z) * 0.30;
    float aheadRidge = ridgeFbm(wPos + sunStep);
    float sunSlope = (macroRidge - aheadRidge) * 1.35 * (0.45 + 0.55 * detailLod);
  #endif

  vec3 Ltop = normalize(L + vec3(0.0, 0.36, 0.0));
  float ndlTop = dot(N, Ltop);
  float wrapSun = clamp(ndlTop * 0.58 + 0.42, 0.0, 1.0);
  float sunFwd = max(dot(-V, L), 0.0);

  // 柔和波谷壓色＋噪聲擾動 5 階細碎色帶（與積雲一致：淡紫暗面 → 暖白中間調 → 粉金波峰）
  float valleyAo = smoothstep(0.14, 0.80, billowHeight);
  float lightVal = (wrapSun * 0.44 + billowHeight * 0.56) * mix(0.58, 1.06, valleyAo) + sunSlope * 0.28;
  float jitteredLight = clamp(lightVal + (fineWisp - 0.5) * 0.13 * detailLod, 0.0, 1.0);

  vec3 softViolet = mix(vec3(0.40, 0.32, 0.60), uColorLow * 0.90, 0.42);
  vec3 mistyMauve = mix(vec3(0.60, 0.47, 0.74), uColorLow * 1.12, 0.38);
  vec3 warmCream  = mix(vec3(0.95, 0.87, 0.89), uColorHigh * 1.04, 0.26);
  vec3 peachWave  = mix(vec3(1.00, 0.75, 0.66), uColorHigh, 0.32);
  vec3 pinkGold   = mix(vec3(1.00, 0.85, 0.68), vec3(1.00, 0.92, 0.76), pow(sunFwd, 1.4));

  float bMauve = softCelStep(0.25, jitteredLight, 0.058);
  float bCream = softCelStep(0.45, jitteredLight + pow(sunFwd, 1.6) * 0.05, 0.065);
  float bPeach = softCelStep(0.64, jitteredLight + pow(sunFwd, 1.6) * 0.08, 0.060);
  float bGold  = softCelStep(0.81, jitteredLight + pow(sunFwd, 1.6) * 0.12, 0.052);

  vec3 col = mix(softViolet, mistyMauve, bMauve);
  col = mix(col, warmCream, bCream);
  col = mix(col, peachWave, bPeach * (0.65 + 0.35 * pow(sunFwd, 1.2)));
  col = mix(col, pinkGold, bGold * (0.70 + 0.30 * pow(sunFwd, 1.3)));

  // 波峰向陽處點綴粉金輪廓反光
  float crestRim = smoothstep(0.56, 0.88, billowHeight) * pow(sunFwd, 2.0) * smoothstep(-0.05, 0.45, sunSlope + 0.22);
  vec3 pinkGoldRim = mix(vec3(1.0, 0.78, 0.66), uColorSunRim, 0.48);
  vec3 sunGlint = pinkGoldRim * (crestRim * 0.58 + pow(sunFwd, 7.0) * 0.24 * bCream);
  col += (vec3(1.0) - col) * (vec3(1.0) - exp(-sunGlint));

  // 近、中、遠三層距離感：中段漸帶暖粉薄霧，遠方柔和融入夕陽天色
  float midLayer = smoothstep(115.0, 250.0, radial);
  float farLayer = smoothstep(250.0, 515.0, radial);
  vec3 hzCol = sunsetAerialColor(-V, L, uFogColor);
  col = mix(col, hzCol * mix(0.88, 1.06, bCream), clamp(midLayer * 0.26 + farLayer * 0.52, 0.0, 0.78));

  col = (vec3(1.0) - exp(-col * 1.22)) * 0.76;
  // 大招天地變色：雲海深底層轉暗紫，波谷裂隙透出紫白電光閃爍
  float uw = clamp(uUltWeight, 0.0, 1.0);
  if (uw > 0.001) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 ultBed = mix(vec3(0.042, 0.015, 0.095), vec3(0.22, 0.058, 0.21), clamp(luma * 1.15, 0.0, 1.0));
    float cellT = floor(uUltTime * 6.0);
    vec2 flashCell = floor(vWorldPos.xz * 0.032);
    float fHash = hash31(vec3(flashCell, cellT));
    float fPulse = smoothstep(0.80, 0.99, fHash) * pow(1.0 - fract(uUltTime * 6.0), 2.2);
    float valley = (1.0 - smoothstep(0.18, 0.48, billowHeight)) * smoothstep(25.0, 260.0, radial) * (1.0 - smoothstep(260.0, 440.0, radial));
    vec3 bolt = vec3(0.88, 0.50, 1.0) * valley * fPulse * 1.45;
    col = mix(col, ultBed + bolt, uw);
  }
  col += (dither - 0.5) * (0.8 / 255.0);
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;
