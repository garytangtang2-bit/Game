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
  // 低多邊形玄武岩表面熔岩裂紋：雙頻條帶噪聲拉出銳利熾熱裂縫
  float nA = noise3(vLocal * 4.2 + vec3(0.0, uTime * 0.25, 0.0));
  float nB = noise3(vLocal * 9.5 - vec3(uTime * 0.4, 0.0, 0.0));
  float ridge = 1.0 - abs(nA * 2.0 - 1.0);
  float crack = smoothstep(0.76, 0.95, ridge + (nB - 0.5) * 0.24);
  float deepCrack = smoothstep(0.88, 0.99, ridge + (nB - 0.5) * 0.16);

  // 配合 T7e 暖金受光與冷紫背光陰影
  vec3 keyDir = normalize(vec3(-0.62, 0.56, 0.55));
  float ndl = max(dot(normalize(vNormal), keyDir), 0.0);
  vec3 rockCol = mix(vec3(0.11, 0.08, 0.14), vec3(0.32, 0.21, 0.16), ndl);
  float pulse = 0.88 + 0.16 * sin(uTime * 9.0 + nA * 6.0);
  vec3 lavaCol = mix(vec3(1.85, 0.42, 0.05), vec3(2.85, 1.95, 0.55), deepCrack) * pulse;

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
  // vUv.y = 0 接隕石火球，vUv.y = 1 尾端拉長消散
  float n1 = noise(vec2(vUv.x * 7.0, vUv.y * 5.0 - uTime * 9.5));
  float n2 = noise(vec2(vUv.x * 14.0 + 3.1, vUv.y * 10.0 - uTime * 15.0));
  float flame = n1 * 0.65 + n2 * 0.35;
  float lenFade = pow(1.0 - vUv.y, 1.45);
  float mask = smoothstep(0.18, 0.78, flame * 0.8 + lenFade * 0.65) * lenFade;
  vec3 col = mix(vec3(1.55, 0.30, 0.04), vec3(2.55, 1.65, 0.45), clamp(lenFade * 1.15, 0.0, 1.0));
  float alpha = mask * uOpacity * 0.92;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

/** 建置直徑約 3 m 的低多邊形崎嶇隕石幾何（平坦切面利於呈現岩石稜角） */
export function buildMeteorRockGeometry(): IcosahedronGeometry {
  const geo = new IcosahedronGeometry(1.5, 1);
  const pos = geo.attributes['position']!;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // 以座標決定確定性凹凸，確保共頂點接縫不裂開
    const s = 0.86 + 0.24 * Math.sin(x * 3.1 + y * 2.7) * Math.cos(z * 2.9 - x * 1.7);
    pos.setXYZ(i, x * s, y * s, z * s);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 建立隕石尾焰錐幾何（開口錐體，+Y 方向拖尾） */
export function buildMeteorTailGeometry(): CylinderGeometry {
  const geo = new CylinderGeometry(0.18, 1.55, 9.5, 14, 6, true);
  geo.translate(0, 4.75, 0);
  return geo;
}

export function createMeteorRockMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: METEOR_ROCK_VERT,
    fragmentShader: METEOR_ROCK_FRAG,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createMeteorTailMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TAIL_VERT,
    fragmentShader: TAIL_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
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
  float band = smoothstep(0.18, 0.0, abs(r - 0.86));
  float innerRim = smoothstep(0.08, 0.0, abs(r - 0.72)) * 0.55;
  float mask = band + innerRim;
  float alpha = mask * vAlpha;
  if (alpha < 0.015) discard;
  vec3 col = mix(vec3(1.85, 0.58, 0.10), vec3(2.8, 2.25, 1.05), band);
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

  float pulse = 0.85 + 0.15 * sin(uTime * 5.5 + r * 6.0);
  vec3 charCol = vec3(0.07, 0.05, 0.06);
  vec3 lavaCol = mix(vec3(1.65, 0.34, 0.04), vec3(2.55, 1.65, 0.42), clamp(lavaMask - 0.35, 0.0, 1.0)) * pulse;
  // vAlpha 同時承載 5 秒餘燼衰減（尾段焦坑淡出、前期熔岩熾熱）
  float glowAmt = clamp(lavaMask * vAlpha * 1.25, 0.0, 1.0);
  vec3 col = mix(charCol, lavaCol, glowAmt);
  float alpha = edge * min(1.0, vAlpha * 1.45) * 0.86;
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
