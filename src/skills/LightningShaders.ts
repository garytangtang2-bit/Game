import { AdditiveBlending, DoubleSide, NormalBlending, ShaderMaterial } from 'three';

const TUBE_VERT = /* glsl */ `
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

const NOISE_GLSL = /* glsl */ `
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
`;

// 第一層：白熱核心（Additive，令雷龍脊髓中心發白高熱並觸發 Bloom）
const CORE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewPos;
${NOISE_GLSL}
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float facing = pow(max(abs(dot(n, v)), 0.0), 0.75);
  float n1 = noise(vec2(vUv.x * 16.0 - uTime * 22.0, vUv.y * 5.0));
  float pulse = 0.85 + 0.30 * sin(uTime * 42.0 + vUv.x * 24.0) * (0.6 + 0.4 * n1);
  float tailFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.96, vUv.x);
  vec3 col = vec3(3.2, 2.75, 4.1) * pulse * (0.7 + 0.5 * facing);
  float alpha = clamp(facing * tailFade * uOpacity, 0.0, 1.0);
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// 第二層：紫色主體 #9b5cff（NormalBlending 保留厚重飽滿紫色體積、鱗片節奏與流動電紋）
const BODY_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewPos;
${NOISE_GLSL}
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float ndv = max(abs(dot(n, v)), 0.0);
  float fresnel = pow(1.0 - ndv, 1.85);

  // 龍鱗菱形節奏（交錯網格排列，沿龍身呈現清晰鱗片肌理）
  vec2 scUv = vec2(vUv.x * 26.0 - uTime * 3.0, vUv.y * 7.0);
  scUv.y += step(0.5, fract(scUv.x * 0.5)) * 0.5;
  vec2 cell = fract(scUv) - 0.5;
  float diamond = abs(cell.x) + abs(cell.y);
  float scaleFace = smoothstep(0.52, 0.14, diamond);
  float scaleEdge = smoothstep(0.36, 0.52, diamond);

  // 表面高速流動紫白電紋（雙頻脊線噪聲）
  float nA = noise(vec2(vUv.x * 11.0 - uTime * 15.0, vUv.y * 5.0 + sin(vUv.x * 8.0) * 0.6));
  float nB = noise(vec2(vUv.x * 24.0 - uTime * 26.0, vUv.y * 10.0 - uTime * 4.0));
  float ridge = 1.0 - abs(nA * 2.0 - 1.0);
  float vein = smoothstep(0.76, 0.96, ridge + (nB - 0.5) * 0.25);

  // 飽滿深紫陰影 → 主色 #9b5cff（線性高飽和）→ 亮紫電邊與白熱電紋
  vec3 deepViolet = vec3(0.18, 0.04, 0.58);
  vec3 mainPurple = vec3(0.56, 0.22, 1.48); // 對應 #9b5cff 並微推 HDR 避免泛灰
  vec3 rimGlow = vec3(1.15, 0.58, 2.55);
  vec3 veinWhite = vec3(2.85, 2.35, 3.85);

  vec3 col = mix(deepViolet, mainPurple, 0.35 + scaleFace * 0.55 + fresnel * 0.35);
  col += rimGlow * (fresnel * 0.85 + scaleEdge * 0.32);
  col = mix(col, veinWhite, vein * 0.88);

  float tailFade = smoothstep(0.0, 0.10, vUv.x);
  float alpha = clamp((0.76 + fresnel * 0.20 + vein * 0.14) * tailFade * uOpacity, 0.0, 0.96);
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// 第三層：外層淡紫 Glow（Additive，放大體積光暈並觸發強烈 Bloom）
const AURA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewPos;
${NOISE_GLSL}
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float ndv = max(abs(dot(n, v)), 0.0);
  // 中心微透免洗白紫色鱗片，邊緣形成濃厚淡紫電氣光環
  float edgeGlow = pow(1.0 - ndv, 1.35) * smoothstep(0.02, 0.38, ndv);
  float n1 = noise(vec2(vUv.x * 10.0 - uTime * 14.0, vUv.y * 6.0 + uTime * 3.0));
  float crackle = 0.55 + 0.65 * smoothstep(0.35, 0.88, n1);
  float tailFade = smoothstep(0.0, 0.15, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
  vec3 col = mix(vec3(0.75, 0.30, 1.95), vec3(1.45, 0.92, 2.85), n1) * crackle;
  float alpha = clamp(edgeGlow * 1.15 * crackle * tailFade * uOpacity, 0.0, 0.82);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

const HEAD_VERT = /* glsl */ `
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
void main() {
  vLocal = position;
  vNormal = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

// 低多邊形龍頭主材質（NormalBlending 確保立體切面、龍角與張口剪影分明）
const HEAD_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
${NOISE_GLSL}
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float ndv = max(abs(dot(n, v)), 0.0);
  float fresnel = pow(1.0 - ndv, 2.0);
  float facet = 0.55 + 0.45 * max(dot(n, normalize(vec3(0.35, 0.78, 0.52))), 0.0);
  float nA = noise(vec2(vLocal.z * 3.8 - uTime * 7.0, vLocal.y * 4.2 + vLocal.x * 3.0));
  float crack = smoothstep(0.78, 0.96, 1.0 - abs(nA * 2.0 - 1.0));
  // 龍角尖端與口內高能發光
  float hornTip = smoothstep(0.62, 1.18, vLocal.y) * smoothstep(-0.3, -1.1, vLocal.z);
  vec3 deepP = vec3(0.16, 0.035, 0.52);
  vec3 mainP = vec3(0.58, 0.24, 1.52);
  vec3 col = mix(deepP, mainP, facet);
  col += vec3(1.15, 0.60, 2.55) * (fresnel * 0.95 + hornTip * 1.1);
  col = mix(col, vec3(2.8, 2.3, 3.8), crack * 0.78);
  gl_FragColor = vec4(col, clamp(0.95 * uOpacity, 0.0, 0.98));
}
`;

// 雙眼與口內核心材質（高亮度 Additive HDR，遠處一眼可見雙眼發光）
const EYE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
void main() {
  float pulse = 0.92 + 0.18 * sin(uTime * 36.0);
  vec3 col = vec3(3.8, 3.45, 4.6) * pulse;
  gl_FragColor = vec4(col * uOpacity, uOpacity);
}
`;

// 龍鬚與電光鬃毛飄動頂點與片段著色器
const MANE_VERT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 p = position;
  float t = uv.x;
  float phase = floor(uv.y * 0.5) * 1.7;
  // 越靠近尾端振幅越大，呈現高速游動中的飄逸龍鬚與電光鬃毛
  float amp = t * t * 0.42;
  p.x += sin(uTime * 20.0 - t * 8.5 + phase) * amp;
  p.y += cos(uTime * 17.0 - t * 7.2 + phase * 1.3) * amp * 0.85;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const MANE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float across = abs(fract(vUv.y) * 2.0 - 1.0);
  float core = exp(-across * across * 7.0);
  float tailFade = smoothstep(1.0, 0.15, vUv.x);
  float flicker = 0.78 + 0.30 * sin(uTime * 34.0 - vUv.x * 16.0);
  vec3 col = mix(vec3(0.85, 0.34, 2.35), vec3(2.8, 2.3, 3.8), core * 0.85) * flicker;
  float alpha = tailFade * (0.45 + 0.55 * core) * uOpacity;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

export function createDragonCoreMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TUBE_VERT, fragmentShader: CORE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}

export function createDragonBodyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TUBE_VERT, fragmentShader: BODY_FRAG,
    transparent: true, depthWrite: true, blending: NormalBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}

export function createDragonAuraMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TUBE_VERT, fragmentShader: AURA_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}

export function createDragonHeadMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: HEAD_VERT, fragmentShader: HEAD_FRAG,
    transparent: true, depthWrite: true, blending: NormalBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}

export function createDragonEyeMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: HEAD_VERT, fragmentShader: EYE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}

export function createDragonManeMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: MANE_VERT, fragmentShader: MANE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}
