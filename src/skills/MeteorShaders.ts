import {
  AdditiveBlending, CylinderGeometry, DoubleSide, IcosahedronGeometry, NormalBlending,
  ShaderMaterial,
} from 'three';

const METEOR_ROCK_VERT = /* glsl */ `
varying vec3 vNormal;
varying vec3 vLocal;
void main() {
  vLocal = normalize(position);
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const METEOR_ROCK_FRAG = /* glsl */ `
uniform float uTime;
varying vec3 vNormal;
varying vec3 vLocal;

float hash3(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n00 = mix(hash3(i), hash3(i + vec3(1.0, 0.0, 0.0)), f.x);
  float n10 = mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x);
  float n01 = mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x);
  float n11 = mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x);
  return mix(mix(n00, n10, f.y), mix(n01, n11, f.y), f.z);
}

void main() {
  // 低多邊形 5.6 m 深色玄武岩＋銳利發光熔岩裂紋，確保落地前 0.6 秒高對比清晰可見
  float nA = noise3(vLocal * 4.2 + vec3(0.0, uTime * 0.2, 0.0));
  float nB = noise3(vLocal * 9.5 - vec3(uTime * 0.35, 0.0, 0.0));
  float ridge = 1.0 - abs(nA * 2.0 - 1.0);
  float crack = smoothstep(0.75, 0.92, ridge + (nB - 0.5) * 0.22);
  float deepCrack = smoothstep(0.86, 0.97, ridge + (nB - 0.5) * 0.14);

  vec3 keyDir = normalize(vec3(-0.62, 0.56, 0.55));
  float ndl = max(dot(normalize(vNormal), keyDir), 0.0);
  // 深灰黑火山岩體（強剪影反差，唔會被橘紅尾焰洗淡）
  vec3 rockCol = mix(vec3(0.035, 0.025, 0.032), vec3(0.15, 0.095, 0.085), ndl);
  float pulse = 0.90 + 0.18 * sin(uTime * 10.0 + nA * 7.0);
  vec3 lavaCol = mix(vec3(2.35, 0.45, 0.03), vec3(3.6, 2.35, 0.55), deepCrack) * pulse;

  vec3 col = mix(rockCol, lavaCol, crack);
  gl_FragColor = vec4(col, 1.0);
}
`;

const TAIL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const TAIL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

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

void main() {
  // vUv.y = 0 接 5.6 m 隕石火球，vUv.y = 1 拉長至 21 m 尾端（橙紅 → 炙橙 → 黃白漸變）
  float n1 = noise(vec2(vUv.x * 7.5 + vUv.y * 2.2, vUv.y * 5.5 - uTime * 11.0));
  float n2 = noise(vec2(vUv.x * 15.0 + 3.1, vUv.y * 11.0 - uTime * 17.5));
  float flame = n1 * 0.62 + n2 * 0.38;
  float lenFade = pow(1.0 - vUv.y, 1.25);
  float mask = smoothstep(0.16, 0.72, flame * 0.78 + lenFade * 0.74) * lenFade;
  float heat = clamp(lenFade * 1.18 + (flame - 0.4) * 0.38, 0.0, 1.0);
  vec3 cCrimson = vec3(1.35, 0.18, 0.02);
  vec3 cOrange = vec3(2.25, 0.72, 0.08);
  vec3 cYellowWhite = vec3(3.35, 2.75, 1.45);
  vec3 col = mix(cCrimson, cOrange, smoothstep(0.05, 0.48, heat));
  col = mix(col, cYellowWhite, smoothstep(0.50, 0.95, heat));
  float alpha = clamp(mask * uOpacity * 0.94, 0.0, 0.96);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

/** 建置直徑約 5.6 m（5–6 m 級）的低多邊形崎嶇隕石巨岩幾何 */
export function buildMeteorRockGeometry(): IcosahedronGeometry {
  const geo = new IcosahedronGeometry(2.8, 1);
  const pos = geo.attributes['position']!;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // 以座標決定確定性凹凸，確保共頂點接縫不裂開
    const s = 0.88 + 0.22 * Math.sin(x * 1.8 + y * 1.6) * Math.cos(z * 1.7 - x * 1.1);
    pos.setXYZ(i, x * s, y * s, z * s);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 建立闊大 20 m 外層火焰尾錐幾何（由岩石後方延伸，避免遮擋前方深色岩體） */
export function buildMeteorTailGeometry(): CylinderGeometry {
  const geo = new CylinderGeometry(0.45, 2.55, 20.0, 16, 8, true);
  geo.translate(0, 11.8, 0);
  return geo;
}

/** 建立內層白黃高熱尾焰芯（由岩石後方延伸，與外層組成橙到黃白漸變火尾） */
export function buildMeteorTailCoreGeometry(): CylinderGeometry {
  const geo = new CylinderGeometry(0.18, 1.72, 15.5, 14, 6, true);
  geo.translate(0, 9.6, 0);
  return geo;
}

export function createMeteorRockMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: METEOR_ROCK_VERT,
    fragmentShader: METEOR_ROCK_FRAG,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createMeteorTailMaterial(additive = false): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TAIL_VERT,
    fragmentShader: TAIL_FRAG,
    transparent: true,
    depthWrite: false,
    blending: additive ? AdditiveBlending : NormalBlending,
    side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}

const INST_ALPHA_VERT = /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const METEOR_CIRCLE_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);

  // 巨型金橙色旋轉召喚法陣（半徑 6 m）：三層符文環＋雙反向六芒星＋中心聚能渦流
  float ring1 = smoothstep(0.032, 0.008, abs(r - 0.94));
  float ring2 = smoothstep(0.025, 0.006, abs(r - 0.80));
  float ring3 = smoothstep(0.026, 0.006, abs(r - 0.50));
  float runesOut = step(0.22, sin(a * 24.0 + uTime * 3.2)) * smoothstep(0.06, 0.012, abs(r - 0.87));
  float runesMid = step(0.32, cos(a * 14.0 - uTime * 4.0)) * smoothstep(0.055, 0.012, abs(r - 0.64));
  float star1 = smoothstep(0.042, 0.009, abs(r - (0.36 + 0.14 * cos(a * 6.0 + uTime * 2.2))));
  float star2 = smoothstep(0.036, 0.009, abs(r - (0.32 + 0.12 * sin(a * 6.0 - uTime * 2.6))));
  float core = exp(-r * 3.0) * (0.55 + 0.25 * sin(uTime * 10.0));

  float mask = clamp(ring1 + ring2 * 0.9 + ring3 * 0.85 + runesOut + runesMid * 0.8 + star1 * 0.85 + star2 * 0.7 + core, 0.0, 2.0);
  float alpha = mask * vAlpha * smoothstep(1.0, 0.90, r);
  if (alpha < 0.015) discard;
  vec3 col = mix(vec3(1.65, 0.56, 0.08), vec3(2.55, 1.85, 0.58), clamp(ring1 + core + star1 * 0.5, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

const SHOCKWAVE_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  // 清晰單條高光衝擊波外圈＋緊隨其後的暖橙塵帶，輪廓分明不糊成一片霧
  float mainRing = smoothstep(0.055, 0.009, abs(r - 0.92));
  float coreLine = smoothstep(0.022, 0.004, abs(r - 0.92));
  float dustWake = smoothstep(0.11, 0.015, abs(r - 0.82)) * 0.42;
  float alpha = clamp((mainRing * 1.15 + dustWake) * vAlpha, 0.0, 0.96);
  if (alpha < 0.015) discard;
  vec3 wakeCol = vec3(1.15, 0.42, 0.08);
  vec3 ringCol = vec3(2.85, 2.15, 0.95);
  vec3 whitePeak = vec3(3.4, 3.0, 2.0);
  vec3 col = mix(wakeCol, ringCol, clamp(mainRing * 1.1, 0.0, 1.0));
  col = mix(col, whitePeak, coreLine * 0.85);
  gl_FragColor = vec4(col, alpha);
}
`;

const CRATER_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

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

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);

  // 焦黑大坑基底＋放射熔岩裂紋（發光 5 秒緩緩冷卻）
  float edge = smoothstep(1.0, 0.30, r + (noise(p * 5.0) - 0.5) * 0.16);
  float jag = (noise(vec2(ang * 3.0, r * 7.0)) - 0.5) * 0.32;
  float spokes = pow(max(0.0, cos((ang + jag) * 7.0)), 14.0);
  float rings = pow(max(0.0, sin(r * 16.0 + noise(p * 6.0) * 3.0)), 12.0) * smoothstep(0.9, 0.2, r);
  float lavaMask = clamp((spokes * 1.15 + rings * 0.75) * smoothstep(0.95, 0.12, r) + exp(-r * 3.8) * 0.9, 0.0, 1.4);

  float pulse = 0.86 + 0.18 * sin(uTime * 6.0 + r * 6.0);
  vec3 charCol = vec3(0.05, 0.035, 0.045);
  vec3 lavaCol = mix(vec3(2.10, 0.42, 0.04), vec3(3.25, 2.15, 0.58), clamp(lavaMask - 0.25, 0.0, 1.0)) * pulse;
  // vAlpha 同時承載 5 秒餘燼衰減（前期熔岩熾熱發光、尾段焦黑大坑緩淡）
  float glowAmt = clamp(lavaMask * vAlpha * 1.35, 0.0, 1.0);
  vec3 col = mix(charCol, lavaCol, glowAmt);
  float alpha = edge * min(1.0, vAlpha * 1.55) * 0.92;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

export function createMeteorCircleMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: INST_ALPHA_VERT, fragmentShader: METEOR_CIRCLE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createShockwaveMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: INST_ALPHA_VERT, fragmentShader: SHOCKWAVE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
  });
}

export function createCraterMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: INST_ALPHA_VERT, fragmentShader: CRATER_FRAG,
    transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

// 隕石下落周圍空氣熱扭曲光暈（面向鏡頭 Billboard，以動態高溫折射波環代替昂貴螢幕折射）
const HEAT_HALO_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float wave1 = sin(r * 24.0 - uTime * 22.0 + sin(ang * 5.0 + uTime * 7.0) * 1.6);
  float wave2 = cos(r * 16.0 - uTime * 16.0 - cos(ang * 7.0 - uTime * 5.0) * 1.2);
  float shimmer = 0.55 + 0.45 * (wave1 * 0.6 + wave2 * 0.4);
  // 外圍氣壓激波環＋中心高熱橙金光暈
  float ring = smoothstep(0.18, 0.0, abs(r - 0.72 + wave1 * 0.045));
  float corona = exp(-r * 2.35) * 0.95;
  float edge = smoothstep(1.0, 0.55, r);
  float mask = (corona + ring * 0.72) * shimmer * edge;
  float alpha = clamp(mask * uOpacity * 0.78, 0.0, 0.88);
  if (alpha < 0.015) discard;
  vec3 col = mix(vec3(1.95, 0.58, 0.08), vec3(3.15, 2.35, 1.05), clamp(corona + ring * 0.5, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

export function createMeteorHeatHaloMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TAIL_VERT, fragmentShader: HEAT_HALO_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}
