/**
 * 島邊淡霧著色器（沿主島懸崖外緣貼合雲海緩慢流動，絕不遮擋玩家視線）：
 * - 參考 assets-src/vfx-ref/effects/smoke/ground-fog.js（貼地薄霧流動與受光）
 * - 參考 assets-src/vfx-ref/effects/smoke/interactive-ground-fog.js（雙層噪聲絮狀薄霧）
 * - 參考 assets-src/vfx-ref/effects/area/meteor-strike.js（不透明 discard 實體霧團）
 */
export const EDGE_MIST_VEIL_VERT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vRadialDir;

void main() {
  vUv = uv;
  vec3 pos = position;
  float ang = uv.x * 6.2831853;
  // 霧帶隨時間緩慢上下起伏如潮汐氣流
  float wave = sin(ang * 5.0 + uTime * 0.35 + uv.y * 3.1) * 0.55
             + cos(ang * 9.0 - uTime * 0.24) * 0.28;
  pos.y += wave * sin(uv.y * 3.14159);
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vRadialDir = normalize(vec3(wp.x, 0.0, wp.z) + vec3(1e-5, 0.0, 0.0));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const EDGE_MIST_VEIL_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vRadialDir;

float emHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
float emNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(emHash(i), emHash(i + vec2(1.0, 0.0)), u.x),
    mix(emHash(i + vec2(0.0, 1.0)), emHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float emFbm(vec2 p) {
  float v = 0.0;
  v += 0.54 * emNoise(p);
  v += 0.30 * emNoise(p * 2.07 + vec2(7.3, 13.1));
  v += 0.16 * emNoise(p * 4.11 + vec2(19.4, 5.7));
  return v;
}

void main() {
  // 環島緩慢順時針飄流（使用圓柱空間角度＋半徑避免接縫）
  vec2 p = vec2(vWorldPos.x * 0.055 + uTime * 0.032, vWorldPos.z * 0.055 - uTime * 0.024);
  float warp = emNoise(p * 1.4 + vec2(uTime * 0.018, -uTime * 0.015));
  float wisp = emFbm(p * 1.65 + vec2(warp * 0.85, -warp * 0.55));
  float detail = emNoise(p * 3.8 + vec2(-uTime * 0.045, uTime * 0.03));

  // 內緣緊貼懸崖外柔和淡入、外緣自然融進雲海（絕不形成硬邊）
  float radialFade = smoothstep(0.0, 0.28, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y));
  float density = smoothstep(0.28, 0.82, wisp * 0.72 + detail * 0.28) * radialFade;
  float alpha = density * uOpacity;
  if (alpha < 0.015) discard;

  // 朝夕陽側呈暖蜜桃金、背陽側呈薰衣草淡紫霧色
  vec3 L = normalize(uSunDir);
  float sunFace = dot(normalize(vRadialDir), normalize(vec3(L.x, 0.0, L.z))) * 0.5 + 0.5;
  vec3 coolMist = mix(uFogColor * 0.92, vec3(0.76, 0.72, 0.94), 0.45);
  vec3 warmMist = vec3(1.00, 0.84, 0.78);
  vec3 col = mix(coolMist, warmMist, smoothstep(0.22, 0.86, sunFace) * 0.72);
  col = mix(col, vec3(0.98, 0.95, 1.00), smoothstep(0.55, 0.90, wisp) * 0.28);

  gl_FragColor = vec4(col, alpha);
}
`;

/** 外圈雲海交界不透明 discard 翻捲霧團（與雲海風格一致、零排序閃爍） */
export const EDGE_MIST_PUFF_VERT = /* glsl */ `
attribute vec4 aPuffData; // x: seed, y: phase, z: driftAmp, w: angSpeed
uniform float uTime;
varying vec3 vNormalW;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec4 vPuffData;

void main() {
  vPuffData = aPuffData;
  float seed = aPuffData.x;
  float ph = aPuffData.y;
  float disp = sin(position.x * 3.1 + uTime * 0.5 + seed * 6.28)
             * cos(position.z * 2.8 - uTime * 0.4 + ph * 6.28) * 0.16;
  vec3 pos = position + normal * disp;
  vLocalPos = pos;
  vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
  wp.y += sin(uTime * 0.35 + ph * 6.2831) * aPuffData.z;
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const EDGE_MIST_PUFF_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
varying vec3 vNormalW;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec4 vPuffData;

float pHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float pNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(pHash(i), pHash(i + vec3(1,0,0)), u.x), mix(pHash(i + vec3(0,1,0)), pHash(i + vec3(1,1,0)), u.x), u.y),
    mix(mix(pHash(i + vec3(0,0,1)), pHash(i + vec3(1,0,1)), u.x), mix(pHash(i + vec3(0,1,1)), pHash(i + vec3(1,1,1)), u.x), u.y),
    u.z
  );
}

void main() {
  float seed = vPuffData.x;
  float n = pNoise(vLocalPos * 2.1 + vec3(uTime * 0.22 + seed * 5.0, -uTime * 0.14, seed * 3.0));
  if (n < 0.30) discard;

  vec3 N = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 L = normalize(uSunDir);
  float lum = dot(N, L) * 0.45 + N.y * 0.35 + 0.5;
  float aa = clamp(fwidth(lum) * 1.2, 0.015, 0.05);
  vec3 shadow = mix(uFogColor * 0.72, vec3(0.55, 0.48, 0.74), 0.5);
  vec3 mid    = vec3(0.84, 0.80, 0.94);
  vec3 hi     = vec3(0.99, 0.92, 0.90);
  vec3 col = mix(shadow, mid, smoothstep(0.42 - aa, 0.42 + aa, lum));
  col = mix(col, hi, smoothstep(0.74 - aa, 0.74 + aa, lum));
  gl_FragColor = vec4(col, 1.0);
}
`;
