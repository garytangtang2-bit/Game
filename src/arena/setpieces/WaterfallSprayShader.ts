/**
 * 瀑布頂部水唇小水花與底部翻捲水霧著色器（皆採不透明 depthWrite = true + noise discard）：
 * - 參考 assets-src/vfx-ref/effects/area/meteor-strike.js（toonCloudVert / toonCloudFrag 實體煙球）
 * - 參考 assets-src/vfx-ref/effects/smoke/smoke-column.js（styleStep 三階柔邊色帶）
 * - 參考 assets-src/vfx-ref/effects/smoke/ground-fog.js（雲霧受光與貼底翻捲）
 */
const MIST_NOISE_GLSL = /* glsl */ `
float mHash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float mNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(mHash3(i), mHash3(i + vec3(1,0,0)), u.x),
        mix(mHash3(i + vec3(0,1,0)), mHash3(i + vec3(1,1,0)), u.x), u.y),
    mix(mix(mHash3(i + vec3(0,0,1)), mHash3(i + vec3(1,0,1)), u.x),
        mix(mHash3(i + vec3(0,1,1)), mHash3(i + vec3(1,1,1)), u.x), u.y),
    u.z
  );
}
float mRidge3(vec3 p) {
  float n0 = 1.0 - abs(mNoise3(p) * 2.0 - 1.0);
  float n1 = 1.0 - abs(mNoise3(p * 2.07 + vec3(13.1, 7.7, 19.3)) * 2.0 - 1.0);
  return n0 * n0 * 0.64 + n1 * n1 * 0.36;
}
`;

export const WATERFALL_MIST_VERT = /* glsl */ `
attribute vec4 aMistParams; // x: seed, y: phase, z: kind(0=底部翻捲水霧, 1=頂部水唇浪花), w: churnAmp
attribute vec2 aMistBob;    // x: bobPhase, y: bobAmp

uniform float uTime;

varying vec3 vNormalW;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vViewDir;
varying vec4 vMistParams;
varying float vCycle;

${MIST_NOISE_GLSL}

void main() {
  vMistParams = aMistParams;
  float seed = aMistParams.x;
  float phase = aMistParams.y;
  float isLip = aMistParams.z;
  float churn = aMistParams.w;

  // 緩慢週期性翻捲（0..1 循環上升與外散，頂部水花節奏較明快）
  float rate = mix(0.24, 1.35, isLip);
  float cyc = fract(uTime * rate + phase);
  vCycle = cyc;

  // 參考 meteor-strike.js toonCloudVert：底部為 3D 翻捲霧球，頂部水唇改為細長扁平碎浪花
  vec3 flow = vec3(seed * 2.3, -uTime * mix(0.55, 2.8, isLip), seed * 1.4);
  float dispN = mRidge3(position * mix(1.75, 2.9, isLip) + flow);
  float grow = isLip > 0.5
    ? (0.72 + 0.26 * sin(cyc * 3.14159))
    : (0.76 + 0.36 * sin(cyc * 3.14159));
  float dispScale = mix(0.42, 0.24, isLip);
  vec3 pos = (position + normal * ((dispN - 0.45) * dispScale)) * grow;

  // 底部水霧緩慢貼雲面翻湧，頂部水花僅作細微貼唇翻捲與飛濺跳動（不鼓成大團）
  if (isLip > 0.5) {
    pos.y += sin(cyc * 3.14159) * 0.22 * churn;
    pos.z += cyc * 0.42 * churn;
  } else {
    pos.y += (cyc - 0.42) * 0.85 * churn;
    pos.x += sin(uTime * 0.45 + seed * 5.0) * 0.30 * churn;
    pos.z += cos(uTime * 0.38 + seed * 3.7) * 0.30 * churn;
  }

  vLocalPos = pos;
  vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
  if (aMistBob.y > 0.001) {
    wp.y += sin(uTime * 0.32 + aMistBob.x) * aMistBob.y;
  }
  vWorldPos = wp.xyz;

  mat3 instN = mat3(modelMatrix) * mat3(instanceMatrix);
  vNormalW = normalize(instN * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const WATERFALL_MIST_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec3 vNormalW;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vViewDir;
varying vec4 vMistParams;
varying float vCycle;

${MIST_NOISE_GLSL}

float styleStep(float edge, float val) {
  float aa = clamp(fwidth(val) * 1.2, 0.014, 0.048);
  return smoothstep(edge - aa, edge + aa, val);
}

void main() {
  float seed = vMistParams.x;
  float isLip = vMistParams.z;

  // 週期尾端與邊緣以 3D 脊狀雜訊做不透明 discard 侵蝕；頂部浪花採更高頻門檻切出細碎飛沫
  float lifeDissolve = smoothstep(0.62, 1.0, vCycle) * 0.58 + (1.0 - smoothstep(0.0, 0.14, vCycle)) * 0.32;
  float freq = mix(1.85, 3.25, isLip);
  float erode = mRidge3(vLocalPos * freq + vec3(seed * 1.3, -uTime * mix(0.45, 2.4, isLip), seed * 0.9));
  float threshold = lifeDissolve + mix(0.16, 0.32, isLip);
  if (erode < threshold) discard;

  vec3 N = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);
  float ndotl = dot(N, L) * 0.5 + 0.5;
  float upLight = N.y * 0.35 + 0.5;
  float lum = ndotl * 0.62 + upLight * 0.38;

  // 3 階 Cel 水霧／浪花色板（淡紫影 / 淡冰藍中調 / 亮白泡沫高光）
  vec3 shadowCol = mix(vec3(0.54, 0.50, 0.76), vec3(0.60, 0.66, 0.86), isLip);
  vec3 midCol    = mix(vec3(0.80, 0.87, 0.97), vec3(0.84, 0.93, 1.00), isLip);
  vec3 hiCol     = vec3(0.99, 0.97, 0.98);

  vec3 col = mix(shadowCol, midCol, styleStep(0.42, lum));
  col = mix(col, hiCol, styleStep(0.72, lum + isLip * 0.18));

  // 夕陽掠過暖金邊光
  float fresnel = pow(max(1.0 - abs(dot(N, V)), 0.0001), 2.3);
  col += vec3(1.0, 0.85, 0.70) * fresnel * 0.24 * smoothstep(-0.2, 0.8, dot(N, L));
  if (!gl_FrontFacing) col *= 0.85;

  float camDist = length(vWorldPos - cameraPosition);
  float d = max(0.0, camDist - 55.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d * 0.8);
  col = mix(col, uFogColor * 0.84, clamp(fogF * 0.68, 0.0, 0.76));

  gl_FragColor = vec4(col, 1.0);
}
`;
