import {
  AdditiveBlending, DoubleSide, LatheGeometry, NormalBlending, ShaderMaterial, Vector2,
} from 'three';

const WARN_VERT = /* glsl */ `
attribute float aAlpha;
attribute float aProgress;
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vProgress = aProgress;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

// 地面紅色預警圈（清晰紅框＋內縮倒數收斂環＋危險脈衝填充，提示玩家與對手閃避）
const WARN_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);

  float pulseRate = 8.0 + vProgress * 18.0;
  float pulse = 0.72 + 0.28 * sin(uTime * pulseRate);
  float outerRing = smoothstep(0.055, 0.012, abs(r - 0.95));
  float dashed = step(0.15, sin(a * 24.0 - uTime * 3.5)) * smoothstep(0.045, 0.010, abs(r - 0.87));
  // 隨落石時間由外向中心急速收斂的倒數進度環
  float progR = clamp(1.0 - vProgress * 0.92, 0.08, 0.95);
  float progRing = smoothstep(0.048, 0.008, abs(r - progR)) * 1.15;
  float fill = smoothstep(1.0, 0.25, r) * (0.16 + vProgress * 0.24) * pulse;
  float crossMark = (smoothstep(0.025, 0.005, abs(p.x)) + smoothstep(0.025, 0.005, abs(p.y)))
    * smoothstep(0.28, 0.06, r) * 0.75;

  float mask = clamp(outerRing * 1.35 + dashed * 0.85 + progRing + fill + crossMark, 0.0, 2.0);
  float alpha = clamp(mask * vAlpha, 0.0, 0.92);
  if (alpha < 0.015) discard;
  vec3 redBase = vec3(1.85, 0.14, 0.08);
  vec3 hotCore = vec3(2.85, 0.72, 0.24);
  vec3 col = mix(redBase, hotCore, clamp(progRing * 0.8 + outerRing * 0.45, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

const NOISE2D = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float fbm(vec2 p) {
  float v = 0.0; float a = 0.52;
  for (int i = 0; i < 3; i++) { v += a * noise(p); p *= 2.08; a *= 0.5; }
  return v;
}
`;

const DOME_VERT = /* glsl */ `
uniform float uTime;
attribute float aAlpha;
attribute float aProgress;
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vProgress = aProgress;
  // 爆炸火球表面翻騰鼓包形變，營造真實高溫氣團膨脹感
  float bump = sin(position.x * 7.0 + uTime * 11.0) * cos(position.z * 7.0 - uTime * 9.0) * 0.075 * sin(uv.y * 3.14159);
  vec3 p = position * (1.0 + bump);
  vNormal = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

// 隕石落地巨大半球火球外殼（NormalBlending：橙黃熾烈燃燒 → 尾段翻捲焦煙消散，0.6 秒）
const FIREBALL_OUTER_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vViewPos;
${NOISE2D}
void main() {
  if (vAlpha <= 0.01) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float ndv = max(abs(dot(n, v)), 0.0);
  float fresnel = pow(1.0 - ndv, 1.6);

  vec2 uv = vec2(vUv.x * 6.0, vUv.y * 4.5 - uTime * 2.8);
  float f = fbm(uv + vec2(fbm(uv * 1.4 - uTime * 1.2), -uTime * 1.8));
  float dissolve = smoothstep(vProgress * 0.92 - 0.14, vProgress * 0.92 + 0.24, f + 0.35 * (1.0 - vProgress));
  if (dissolve < 0.04) discard;

  // 高溫白黃芯 → 飽和亮橙 → 烈焰深紅 → 焦黑煙邊
  float heat = clamp(f * 1.25 + (1.0 - vProgress) * 0.65 - fresnel * 0.25, 0.0, 1.2);
  vec3 cSmoke = vec3(0.16, 0.05, 0.03);
  vec3 cRed = vec3(1.55, 0.26, 0.03);
  vec3 cOrange = vec3(2.45, 0.98, 0.12);
  vec3 cWhite = vec3(3.45, 2.75, 1.25);
  vec3 col = mix(cSmoke, cRed, smoothstep(0.08, 0.36, heat));
  col = mix(col, cOrange, smoothstep(0.34, 0.72, heat));
  col = mix(col, cWhite, smoothstep(0.72, 1.08, heat));
  col += vec3(1.85, 0.62, 0.08) * fresnel * (1.0 - vProgress) * 0.75;

  float baseFade = smoothstep(0.0, 0.06, vUv.y);
  float alpha = clamp(dissolve * baseFade * vAlpha * 0.95, 0.0, 0.96);
  gl_FragColor = vec4(col, alpha);
}
`;

// 隕石落地火球內層白熱核心（Additive，觸發強 Bloom 閃光）
const FIREBALL_CORE_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  if (vAlpha <= 0.01) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float facing = pow(max(abs(dot(n, v)), 0.0), 0.9);
  float baseFade = smoothstep(0.0, 0.08, vUv.y);
  vec3 col = mix(vec3(2.85, 1.35, 0.25), vec3(3.85, 3.25, 1.85), clamp(1.0 - vProgress, 0.0, 1.0));
  float alpha = clamp(facing * baseFade * vAlpha, 0.0, 1.0);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// 蘑菇雲煙柱（升到 15 m、3 秒緩散：濃暗翻捲火山煙團＋底部熔岩橙紅反照）
const MUSHROOM_VERT = /* glsl */ `
uniform float uTime;
attribute float aAlpha;
attribute float aProgress;
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vLocal;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vProgress = aProgress;
  vLocal = position;
  // 煙柱與傘冠翻捲膨脹形變
  float billow = sin(position.y * 8.5 - uTime * 3.8 + position.x * 5.0)
    * cos(position.z * 5.0 + uTime * 3.1) * (0.06 + vProgress * 0.11);
  vec3 p = position + normalize(vec3(position.x, 0.25, position.z) + vec3(0.0001)) * billow;
  vNormal = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
}
`;

const MUSHROOM_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vLocal;
${NOISE2D}
void main() {
  if (vAlpha <= 0.01) discard;
  vec2 suv = vec2(vUv.x * 5.0, vUv.y * 4.5 - uTime * 0.75);
  float f = fbm(suv + vec2(0.0, -vProgress * 1.4));
  float dissolve = smoothstep(vProgress * 0.78 - 0.12, vProgress * 0.78 + 0.30, f + 0.32 * (1.0 - vProgress));
  if (dissolve < 0.05) discard;

  vec3 n = normalize(vNormal);
  float sunLit = max(dot(n, normalize(vec3(-0.55, 0.65, 0.52))), 0.0);
  // 濃煙冷暗底色＋夕陽暖邊＋底部火山熔岩橙紅照亮煙肚
  vec3 darkAsh = vec3(0.11, 0.08, 0.12);
  vec3 midSmoke = vec3(0.32, 0.23, 0.25);
  vec3 smokeCol = mix(darkAsh, midSmoke, sunLit * 0.65 + f * 0.35);
  float underGlow = smoothstep(0.72, 0.04, vLocal.y) * (1.0 - vProgress * 0.85) * (0.45 + 0.55 * f);
  vec3 emberLight = vec3(2.15, 0.68, 0.10) * underGlow * 0.95;

  float capFade = smoothstep(0.0, 0.05, vLocal.y);
  float alpha = clamp(dissolve * capFade * vAlpha * 0.88, 0.0, 0.92);
  gl_FragColor = vec4(smokeCol + emberLight, alpha);
}
`;

/** 建置歸一化高度 0..1 的立體蘑菇雲煙柱幾何（底部氣浪裙擺 → 煙柱 → 寬闊蘑菇傘冠） */
export function buildMushroomCloudGeometry(): LatheGeometry {
  const pts: Vector2[] = [
    new Vector2(0.42, 0.00),
    new Vector2(0.36, 0.07),
    new Vector2(0.20, 0.16),
    new Vector2(0.16, 0.36),
    new Vector2(0.19, 0.56),
    new Vector2(0.34, 0.68),
    new Vector2(0.56, 0.76),
    new Vector2(0.62, 0.86),
    new Vector2(0.48, 0.95),
    new Vector2(0.22, 1.00),
    new Vector2(0.01, 1.01),
  ];
  return new LatheGeometry(pts, 18);
}

export function createWarningCircleMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: WARN_VERT, fragmentShader: WARN_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createFireballOuterMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: DOME_VERT, fragmentShader: FIREBALL_OUTER_FRAG,
    transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createFireballCoreMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: DOME_VERT, fragmentShader: FIREBALL_CORE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createMushroomCloudMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: MUSHROOM_VERT, fragmentShader: MUSHROOM_FRAG,
    transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}
