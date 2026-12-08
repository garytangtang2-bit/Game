/**
 * 瀑布水簾著色器（Shader 驅動、3 階 Cel 光照、邊緣與底部 discard 侵蝕）：
 * - 參考 assets-src/vfx-ref/effects/area/meteor-strike.js（fireRibbonFrag / machConeFrag 條紋與 discard 侵蝕）
 * - 參考 assets-src/vfx-ref/effects/smoke/smoke-column.js（styleStep fwidth 抗鋸齒色階）
 * - 參考 assets-src/vfx-ref/effects/burst/tidal-surge.js（泡沫亮紋與水體分色）
 * 採用不透明 depthWrite = true + noise discard 破散，完全避免與雲海、底部水霧互相半透明排序閃爍。
 */
export const WATERFALL_CURTAIN_VERT = /* glsl */ `
attribute vec4 aWfData; // x: seed, y: speed, z: width, w: height
attribute vec2 aWfBob;  // x: bobPhase, y: bobAmp

uniform float uTime;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec4 vWfData;

void main() {
  vUv = uv;
  vWfData = aWfData;

  vec3 pos = position;
  float drop = clamp(1.0 - uv.y, 0.0, 1.0);
  float seed = aWfData.x;
  float spd = aWfData.y;

  // 瀑布隨落差輕微波動起伏（頂部貼牢崖唇、中下段受風微晃）
  float sway = sin(drop * 7.5 - uTime * (4.6 * spd) + seed * 6.2831) * 0.065 * drop;
  float ripple = cos(uv.x * 9.0 + drop * 11.0 - uTime * (6.2 * spd) + seed * 3.1) * 0.04 * smoothstep(0.08, 0.85, drop);
  pos.z += sway + ripple;
  pos.x += sin(drop * 4.2 - uTime * 2.1 + seed * 4.0) * 0.035 * drop * drop;

  vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
  // 遠景浮空島瀑布同步在 GPU 端隨島緩慢浮沉（與 DistantIslands 頻率 0.32 一致）
  if (aWfBob.y > 0.001) {
    wp.y += sin(uTime * 0.32 + aWfBob.x) * aWfBob.y;
  }
  vWorldPos = wp.xyz;

  mat3 instMat = mat3(modelMatrix) * mat3(instanceMatrix);
  vNormalW = normalize(instMat * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const WATERFALL_CURTAIN_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec4 vWfData;

float wfHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float wfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wfHash(i), wfHash(i + vec2(1.0, 0.0)), u.x),
    mix(wfHash(i + vec2(0.0, 1.0)), wfHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float wfRidge(vec2 p) {
  float n0 = 1.0 - abs(wfNoise(p) * 2.0 - 1.0);
  float n1 = 1.0 - abs(wfNoise(p * 2.13 + vec2(7.3, 11.9)) * 2.0 - 1.0);
  return n0 * n0 * 0.65 + n1 * n1 * 0.35;
}

float styleStep(float edge, float val) {
  float aa = clamp(fwidth(val) * 1.25, 0.014, 0.05);
  return smoothstep(edge - aa, edge + aa, val);
}

void main() {
  float seed = vWfData.x;
  float spd = vWfData.y;
  float drop = clamp(1.0 - vUv.y, 0.0, 1.0); // 0 = 崖頂水唇，1 = 落入雲海底部
  float flowT = uTime * (2.65 * spd);

  // 三層快速向下細流紋（粗水束 + 高頻細流絲 + 飛濺碎水絲，強化真實水流速度感）
  float warp = (wfNoise(vec2(vUv.x * 5.0 + seed * 3.1, drop * 3.5 - flowT * 0.55)) - 0.5) * 0.16;
  float streakMain = wfRidge(vec2((vUv.x + warp) * 11.5 + seed * 5.7, drop * 3.4 - flowT * 1.15));
  float streakFine = wfRidge(vec2((vUv.x - warp * 0.6) * 26.0 + seed * 9.3, drop * 5.8 - flowT * 1.78));
  float microThread = wfRidge(vec2((vUv.x + warp * 0.3) * 44.0 + seed * 13.1, drop * 9.5 - flowT * 2.35));
  float droplet = wfNoise(vec2(vUv.x * 32.0 + seed * 2.3, drop * 18.0 - flowT * 2.85));

  // 兩側與底部以拉長水絲噪聲雕刻破碎邊緣（杜絕直邊石膏布，讓水絲參差散開）
  float sideDist = abs(vUv.x * 2.0 - 1.0);
  float edgeShred = wfRidge(vec2(vUv.x * 20.0 + seed * 4.3, drop * 4.0 - flowT * 1.35));
  float bottomBreak = smoothstep(0.54, 0.98, drop);
  float sideMask = 1.0 - smoothstep(0.46 - edgeShred * 0.24, 0.98, sideDist + bottomBreak * 0.28);
  float strandMask = sideMask * (1.0 - bottomBreak * (0.72 - streakFine * 0.45 - droplet * 0.28));
  if (strandMask < 0.08) discard;

  // 頂部細長翻白浪唇帶（沿翻折處形成纖細跳動白浪線，取代肥大棉花球）
  float lipJitter = (wfNoise(vec2(vUv.x * 16.0 + seed * 7.1, uTime * 3.4)) - 0.5) * 0.035;
  float lipCrest = exp(-pow((drop - (0.065 + lipJitter)) / 0.042, 2.0)) * (0.58 + 0.42 * streakFine);
  float topFade = smoothstep(0.0, 0.035, drop);

  // 半透明藍白漸變：頂部較清透、中段多層細流紋鮮明、條紋隙縫隱約透出背後崖壁
  vec3 N = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);
  float sunWrap = dot(N, L) * 0.5 + 0.5;
  float streamRib = pow(streakMain, 1.35) * 0.56 + pow(streakFine, 1.55) * 0.44 + pow(microThread, 1.8) * 0.26;
  float midBoost = smoothstep(0.08, 0.30, drop) * (1.0 - smoothstep(0.74, 0.96, drop));
  float foamSignal = streamRib * (0.68 + 0.48 * midBoost) + lipCrest * 0.85 + smoothstep(0.70, 0.96, drop) * 0.22 + sunWrap * 0.14;

  vec3 colDeepBlue = vec3(0.24, 0.52, 0.78); // 清澈透底藍水
  vec3 colSkyBlue  = vec3(0.54, 0.82, 0.96); // 亮青藍水流中調
  vec3 colFoam     = vec3(0.96, 0.98, 1.00); // 細流白沫與翻白浪脊

  // 柔和分色＋清晰流絲亮線（避免大塊純白石膏感）
  vec3 col = mix(colDeepBlue, colSkyBlue, smoothstep(0.24, 0.62, foamSignal));
  col = mix(col, colFoam, styleStep(0.72, foamSignal) * 0.88 + lipCrest * 0.55);

  // 夕陽暖金掠光（Fresnel 水面反光與白沫受光）
  float fresnel = pow(max(1.0 - abs(dot(N, V)), 0.0001), 2.5);
  float sunAlign = smoothstep(-0.2, 0.85, dot(N, L));
  col += vec3(1.0, 0.86, 0.72) * (fresnel * 0.32 + lipCrest * 0.14) * (0.45 + 0.55 * sunAlign);
  if (!gl_FrontFacing) col *= 0.85;

  // 遠距大氣透視融入夕陽霞霧
  float camDist = length(vWorldPos - cameraPosition);
  float d = max(0.0, camDist - 56.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d * 0.82);
  col = mix(col, uFogColor * 0.86, clamp(fogF * 0.62, 0.0, 0.72));

  // 半透明層次：基底水膜 0.28..0.46（透出崖壁），細流紋與浪花脊達 0.76..0.92
  float topClear = mix(0.68, 1.0, smoothstep(0.03, 0.24, drop));
  float baseAlpha = (0.28 + 0.16 * midBoost) * topClear;
  float streakAlpha = clamp(streamRib * 0.54 + lipCrest * 0.52, 0.0, 0.64);
  float alpha = clamp((baseAlpha + streakAlpha) * strandMask * topFade, 0.0, 0.92);
  if (alpha < 0.04) discard;

  gl_FragColor = vec4(col, alpha);
}
`;
