import {
  AdditiveBlending, DoubleSide, FrontSide, LatheGeometry, NormalBlending, ShaderMaterial, Vector2,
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

const NOISE3D = /* glsl */ `
float hash3(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}
float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n00 = mix(hash3(i), hash3(i + vec3(1.0, 0.0, 0.0)), u.x);
  float n10 = mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), u.x);
  float n01 = mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), u.x);
  float n11 = mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(n00, n10, u.y), mix(n01, n11, u.y), u.z);
}
float fbm3(vec3 p) {
  float v = 0.0; float a = 0.54;
  for (int i = 0; i < 3; i++) { v += a * noise3(p); p *= 2.04; a *= 0.5; }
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
varying vec3 vLocal;
varying float vBump;
${NOISE3D}
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vProgress = aProgress;
  vec3 dir = normalize(position);
  vLocal = dir;
  // 3D 多重翻滾噪聲鼓包位移，呈現真實氣體翻騰邊緣而非平色多邊形
  vec3 flow = dir * 2.8 + vec3(0.0, -uTime * 1.65 - aProgress * 1.4, uTime * 0.45);
  float b1 = fbm3(flow);
  float b2 = noise3(dir * 5.6 - vec3(uTime * 0.9, uTime * 2.4, 0.0));
  float env = smoothstep(0.0, 0.24, max(0.0, dir.y));
  float bump = ((b1 - 0.46) * 0.30 + (b2 - 0.5) * 0.12) * env;
  vBump = bump;
  vec3 p = position * (1.0 + bump);
  vec3 nPerturb = normalize(normal + vec3(b2 - 0.5, (b1 - 0.5) * 0.5, b1 - 0.5) * 0.42);
  vNormal = normalize(normalMatrix * mat3(instanceMatrix) * nPerturb);
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

// 隕石落地體積感火球：中心亮黃白 → 飽和橙 → Fresnel 深紅邊緣 → 翻滾噪聲轉深灰啡煙
const FIREBALL_OUTER_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
varying float vBump;
${NOISE3D}
void main() {
  if (vAlpha <= 0.01) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float ndv = clamp(dot(n, v), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 1.55);

  // 3D 域扭曲翻滾噪聲：無接縫氣團膨脹＋細裂紋火光
  vec3 sampleP = vLocal * 3.4 + vec3(0.0, -uTime * 1.45 - vProgress * 1.6, uTime * 0.35);
  float w = fbm3(sampleP * 1.2 + vec3(2.1, -uTime * 0.9, 1.4));
  float f = fbm3(sampleP + vec3(w * 0.85, -w * 0.55, w * 0.65));
  float detail = noise3(sampleP * 2.8 - vec3(0.0, uTime * 2.2, 0.0));

  // 噪聲翻滾軟邊緣＋深度／Fresnel 漸變，消除硬多邊形剪影
  float erode = smoothstep(vProgress * 0.92 - 0.18, vProgress * 0.92 + 0.16, f * 0.88 + detail * 0.24 + 0.32 * (1.0 - vProgress));
  float rimSoft = smoothstep(0.03, 0.38, ndv + (f - 0.45) * 0.48);
  if (erode * rimSoft < 0.04) discard;

  // 體積明暗溫度場：中心面對鏡頭與凹縫最炙熱（亮黃白），鼓包外側與 Fresnel 邊緣急降為深紅→深灰啡煙
  float coreMask = pow(ndv, 1.25) * (1.0 - vProgress * 0.78);
  float billowCool = clamp(vBump * 2.1 + 0.28, 0.0, 1.0);
  float smokePhase = smoothstep(0.22, 0.86, vProgress);
  float heat = clamp(
    coreMask * 0.72 + (1.0 - billowCool) * 0.36 + (f - 0.35) * 0.55
    - fresnel * 0.68 - smokePhase * 0.86,
    0.0, 1.15
  );

  // 體積光暗色階：深灰啡煙（帶太陽方向受光層次）→ 深紅邊 → 濃橙 → 中心亮黃白
  float sunLit = clamp(dot(n, normalize(vec3(-0.52, 0.68, 0.50))) * 0.5 + 0.5, 0.0, 1.0);
  vec3 cSmokeDark = vec3(0.06, 0.045, 0.042);
  vec3 cSmokeWarm = vec3(0.22, 0.16, 0.13);
  vec3 cSmoke = mix(cSmokeDark, cSmokeWarm, sunLit * 0.65 + detail * 0.35);
  vec3 cDeepRed = vec3(0.76, 0.065, 0.014);
  vec3 cOrange = vec3(1.92, 0.54, 0.045);
  vec3 cYellowWhite = vec3(2.95, 2.48, 1.25);

  vec3 col = mix(cSmoke, cDeepRed, smoothstep(0.08, 0.28, heat));
  col = mix(col, cOrange, smoothstep(0.30, 0.62, heat));
  col = mix(col, cYellowWhite, smoothstep(0.66, 0.96, heat));

  // 底部貼地柔和過渡（模擬深度漸變，避免火球與地面硬切線）
  float groundGrad = smoothstep(0.0, 0.15, max(0.0, vLocal.y));
  float alpha = clamp(erode * rimSoft * groundGrad * vAlpha * 0.96, 0.0, 0.96);
  gl_FragColor = vec4(col, alpha);
}
`;

// 隕石落地火球中心亮黃白核（前段短促耀眼核心，快速讓位予深紅翻滾與灰啡濃煙）
const FIREBALL_CORE_FRAG = /* glsl */ `
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
void main() {
  if (vAlpha <= 0.01) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float facing = pow(clamp(dot(n, v), 0.0, 1.0), 3.6);
  float baseFade = smoothstep(0.0, 0.12, max(0.0, vLocal.y));
  vec3 col = mix(vec3(2.35, 1.05, 0.18), vec3(3.2, 2.85, 1.75), clamp(1.0 - vProgress * 2.0, 0.0, 1.0));
  float alpha = clamp(facing * baseFade * vAlpha, 0.0, 0.90);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// 外層 Additive 光暈殼（Fresnel 柔光輝暈＋微噪聲翻湧，令火球周圍泛出立體熱光而不洗白本體）
const FIREBALL_HALO_FRAG = /* glsl */ `
uniform float uTime;
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;
${NOISE3D}
void main() {
  if (vAlpha <= 0.01) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
  // 中間微亮、外緣平滑衰減至 0 的柔和氣態光暈，絕無硬邊
  float halo = pow(ndv, 1.65) * (0.65 + 0.35 * fbm3(vLocal * 2.6 - vec3(0.0, uTime * 1.8, 0.0)));
  float baseFade = smoothstep(0.0, 0.14, max(0.0, vLocal.y));
  vec3 col = mix(vec3(1.15, 0.20, 0.03), vec3(2.15, 0.95, 0.24), clamp(1.0 - vProgress * 1.45, 0.0, 1.0));
  float alpha = clamp(halo * baseFade * vAlpha * 0.42, 0.0, 0.55);
  if (alpha < 0.01) discard;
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
  // 深灰啡濃厚火山煙團＋僅在煙柱底部映照餘燼火光，拉出鮮明明暗反差
  vec3 darkAsh = vec3(0.055, 0.042, 0.042);
  vec3 midSmoke = vec3(0.20, 0.14, 0.12);
  vec3 smokeCol = mix(darkAsh, midSmoke, sunLit * 0.62 + f * 0.38);
  float underGlow = smoothstep(0.42, 0.03, vLocal.y) * (1.0 - vProgress * 0.88) * (0.4 + 0.6 * f);
  vec3 emberLight = vec3(1.75, 0.45, 0.05) * underGlow * 0.80;

  float capFade = smoothstep(0.0, 0.05, vLocal.y);
  float alpha = clamp(dissolve * capFade * vAlpha * 0.94, 0.0, 0.95);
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
    transparent: true, depthWrite: false, blending: NormalBlending, side: FrontSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createFireballCoreMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: DOME_VERT, fragmentShader: FIREBALL_CORE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: FrontSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createFireballHaloMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: DOME_VERT, fragmentShader: FIREBALL_HALO_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: FrontSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createMushroomCloudMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: MUSHROOM_VERT, fragmentShader: MUSHROOM_FRAG,
    transparent: true, depthWrite: true, blending: NormalBlending, side: FrontSide,
    uniforms: { uTime: { value: 0 } },
  });
}
