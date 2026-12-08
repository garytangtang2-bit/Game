import { AdditiveBlending, DoubleSide, NormalBlending, ShaderMaterial } from 'three';

const FLAT_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const PILLAR_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

// 天空 20 m 巨型金白神聖法陣（三層符文環＋雙反向星陣＋中心降臨光核）
const SKY_CIRCLE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  if (uOpacity <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);

  float r1 = smoothstep(0.028, 0.006, abs(r - 0.94));
  float r2 = smoothstep(0.024, 0.006, abs(r - 0.80));
  float r3 = smoothstep(0.022, 0.005, abs(r - 0.56));
  float r4 = smoothstep(0.024, 0.006, abs(r - 0.30));
  float runes1 = step(0.18, sin(a * 28.0 + uTime * 2.6)) * smoothstep(0.055, 0.01, abs(r - 0.87));
  float runes2 = step(0.28, cos(a * 18.0 - uTime * 3.4)) * smoothstep(0.05, 0.01, abs(r - 0.68));
  float starA = smoothstep(0.036, 0.007, abs(r - (0.42 + 0.14 * cos(a * 8.0 + uTime * 1.9))));
  float starB = smoothstep(0.030, 0.007, abs(r - (0.38 + 0.12 * sin(a * 6.0 - uTime * 2.4))));
  float rays = pow(0.5 + 0.5 * cos(a * 12.0 + uTime * 1.5), 6.0) * smoothstep(0.95, 0.25, r) * 0.45;
  float core = exp(-r * 3.2) * (0.85 + 0.25 * sin(uTime * 12.0));

  float mask = clamp(r1 + r2 * 0.9 + r3 * 0.85 + r4 + runes1 + runes2 * 0.8 + starA * 0.9 + starB * 0.75 + rays + core, 0.0, 2.2);
  float alpha = mask * uOpacity * smoothstep(1.0, 0.90, r);
  if (alpha < 0.015) discard;
  vec3 gold = vec3(2.25, 1.52, 0.42);
  vec3 white = vec3(3.10, 2.95, 2.45);
  vec3 col = mix(gold, white, clamp(core + r1 * 0.7 + r4 * 0.8, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

// 天空雲層裂開環（外圍厚重暗雲被撕開，內緣泛起強烈金白聖光）
const CLOUD_RIFT_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uOpen;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  if (uOpacity <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float n = noise(vec2(ang * 4.0 + uTime * 0.4, r * 6.0)) * 0.55 + noise(p * 7.0 - uTime * 0.6) * 0.45;
  float riftEdge = 0.22 + uOpen * 0.34 + (n - 0.5) * 0.14;
  float cloudBody = smoothstep(riftEdge - 0.05, riftEdge + 0.16, r) * smoothstep(1.0, 0.62, r);
  float rimGlow = smoothstep(0.16, 0.0, abs(r - riftEdge - 0.03)) * (0.7 + 0.4 * n);
  float alpha = clamp((cloudBody * 0.76 + rimGlow * 0.65) * uOpacity, 0.0, 0.92);
  if (alpha < 0.015) discard;
  vec3 darkCloud = vec3(0.14, 0.11, 0.20);
  vec3 goldRim = vec3(2.45, 1.85, 0.85);
  vec3 col = mix(darkCloud, goldRim, clamp(rimGlow * 1.15, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

// 光柱本體（核心白／外層金：垂直高速流動能量紋＋Fresnel 光邊）
const PILLAR_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uCore;
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewPos;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  if (uOpacity <= 0.005) discard;
  float ndv = clamp(abs(dot(normalize(vNormal), normalize(vViewPos))), 0.0, 1.0);
  float s1 = noise(vec2(vUv.x * 10.0 + uTime * 1.8, vUv.y * 5.0 + uTime * 8.5));
  float s2 = noise(vec2(vUv.x * 18.0 - uTime * 2.4, vUv.y * 9.0 + uTime * 13.0));
  float streak = s1 * 0.6 + s2 * 0.4;
  float ends = smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
  float profile = mix(pow(ndv, 1.1) * (0.55 + 0.65 * streak), pow(ndv, 0.65), uCore);
  float alpha = clamp(profile * ends * uOpacity, 0.0, 0.96);
  if (alpha < 0.015) discard;
  vec3 goldOuter = mix(vec3(2.2, 1.25, 0.22), vec3(3.0, 2.4, 1.1), streak);
  vec3 whiteCore = vec3(3.3, 3.15, 2.65);
  vec3 col = mix(goldOuter, whiteCore, clamp(uCore + pow(ndv, 2.2) * 0.45, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

// 旋轉光環 3 圈（金白高光能量環）
const RING_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  if (uOpacity <= 0.005) discard;
  float pulse = 0.72 + 0.28 * sin(vUv.x * 18.8495 - uTime * 9.0);
  float alpha = clamp(pulse * uOpacity, 0.0, 0.95);
  vec3 col = mix(vec3(2.35, 1.55, 0.35), vec3(3.3, 3.1, 2.3), pulse * 0.65);
  gl_FragColor = vec4(col, alpha);
}
`;

// 地面熔化發光 12 m 光圈（熾熱金白核心＋龜裂熔融紋＋亮金邊圈）
const MOLTEN_GROUND_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  if (uOpacity <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float n = noise(p * 6.5 + vec2(uTime * 0.4, -uTime * 0.5));
  float cracks = pow(1.0 - abs(noise(vec2(a * 3.5, r * 7.0) + n * 1.4) * 2.0 - 1.0), 3.0);
  float outerRim = smoothstep(0.065, 0.01, abs(r - 0.93));
  float innerRim = smoothstep(0.055, 0.01, abs(r - 0.52));
  float meltPool = smoothstep(1.0, 0.15, r) * (0.45 + 0.55 * cracks) + exp(-r * 2.6) * 0.95;
  float mask = clamp(meltPool + outerRim * 1.3 + innerRim * 0.85, 0.0, 2.0);
  float alpha = mask * uOpacity * smoothstep(1.0, 0.88, r);
  if (alpha < 0.015) discard;
  vec3 col = mix(vec3(2.25, 1.05, 0.18), vec3(3.35, 3.10, 2.25), clamp(exp(-r * 2.2) + outerRim * 0.7, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

// 尾段衝擊波光環（擴至 20 m+）與 1 秒落點預警圈
const ULT_WAVE_FRAG = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;
void main() {
  if (uOpacity <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ring = smoothstep(0.075, 0.010, abs(r - 0.91));
  float core = smoothstep(0.028, 0.004, abs(r - 0.91));
  float tail = smoothstep(0.16, 0.02, abs(r - 0.78)) * 0.42;
  float alpha = clamp((ring * 1.2 + tail) * uOpacity, 0.0, 0.96);
  if (alpha < 0.015) discard;
  vec3 col = mix(vec3(2.3, 1.48, 0.32), vec3(3.4, 3.25, 2.55), clamp(core * 0.9 + ring * 0.4, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

const ULT_WARN_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uProgress;
uniform float uHostile;
varying vec2 vUv;
void main() {
  if (uOpacity <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float pulse = 0.72 + 0.28 * sin(uTime * (10.0 + uProgress * 16.0));
  float outer = smoothstep(0.052, 0.010, abs(r - 0.95));
  float dash = step(0.18, sin(a * 24.0 + uTime * 4.0)) * smoothstep(0.045, 0.010, abs(r - 0.86));
  float shrinkR = clamp(1.0 - uProgress * 0.92, 0.08, 0.95);
  float shrinkRing = smoothstep(0.048, 0.008, abs(r - shrinkR)) * 1.25;
  float fill = smoothstep(1.0, 0.25, r) * (0.14 + uProgress * 0.24) * pulse;
  float alpha = clamp((outer * 1.3 + dash * 0.8 + shrinkRing + fill) * uOpacity, 0.0, 0.92);
  if (alpha < 0.015) discard;
  vec3 friendly = mix(vec3(2.15, 1.45, 0.35), vec3(3.2, 2.9, 1.9), shrinkRing * 0.8);
  vec3 hostile = mix(vec3(2.15, 0.16, 0.08), vec3(3.0, 1.15, 0.28), shrinkRing * 0.85);
  gl_FragColor = vec4(mix(friendly, hostile, uHostile), alpha);
}
`;

export function createUltSkyCircleMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: FLAT_VERT, fragmentShader: SKY_CIRCLE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
  });
}

export function createUltCloudRiftMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: FLAT_VERT, fragmentShader: CLOUD_RIFT_FRAG,
    transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uOpen: { value: 0 } },
  });
}

export function createUltPillarMaterial(isCore: boolean): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: PILLAR_VERT, fragmentShader: PILLAR_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uCore: { value: isCore ? 1.0 : 0.0 } },
  });
}

export function createUltRingMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: FLAT_VERT, fragmentShader: RING_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
  });
}

export function createUltMoltenGroundMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: FLAT_VERT, fragmentShader: MOLTEN_GROUND_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
  });
}

export function createUltShockwaveMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: FLAT_VERT, fragmentShader: ULT_WAVE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uOpacity: { value: 0 } },
  });
}

export function createUltWarningMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: FLAT_VERT, fragmentShader: ULT_WARN_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uProgress: { value: 0 }, uHostile: { value: 0 } },
  });
}
