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

const DOME_VERT = /* glsl */ `
uniform float uTime;
attribute float aAlpha;
attribute float aProgress;
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vViewPos;
varying float vBump;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vProgress = aProgress;
  // 明顯翻滾鼓包噪聲位移，塑造有實感的立體火球輪廓邊緣
  float rollA = sin(position.x * 6.5 + uTime * 8.0) * cos(position.z * 6.5 - uTime * 7.2) * sin(position.y * 5.2 - uTime * 6.0);
  float rollB = sin((position.x - position.z) * 11.0 + uTime * 12.0) * cos((position.y + position.x) * 9.0 - uTime * 9.5);
  float env = smoothstep(0.0, 0.22, uv.y);
  float bump = (rollA * 0.15 + rollB * 0.075) * env;
  vBump = bump;
  vec3 p = position * (1.0 + bump);
  vNormal = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

// 隕石落地實感半球火球（白黃核心 → 飽和橙 → 深紅邊 → 翻滾轉為深灰啡濃煙，明暗對比強烈）
const FIREBALL_OUTER_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying float vProgress;
varying vec3 vNormal;
varying vec3 vViewPos;
varying float vBump;
${NOISE2D}
void main() {
  if (vAlpha <= 0.01) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float ndv = max(abs(dot(n, v)), 0.0);
  float edgeTerm = pow(1.0 - ndv, 1.45);

  vec2 uv = vec2(vUv.x * 6.5, vUv.y * 4.8 - uTime * 2.6);
  float warp = fbm(uv * 1.35 + vec2(0.0, -uTime * 1.4));
  float f = fbm(uv + vec2(warp * 1.15, -uTime * 1.9));
  // 翻滾噪聲邊緣裁切：後期自外圍翻捲破散成濃煙塊
  float cut = smoothstep(vProgress * 0.88 - 0.16, vProgress * 0.88 + 0.12, f + 0.34 * (1.0 - vProgress) + vBump * 0.6);
  if (cut < 0.08) discard;

  // 隨時間與輪廓邊緣降溫：前期白黃→橙→深紅，中後期轉為深灰啡濃煙與內裂火光對比
  float cool = smoothstep(0.18, 0.78, vProgress) * 0.82 + edgeTerm * 0.42;
  float heat = clamp(f * 1.05 + (1.0 - vProgress) * 0.55 + vBump * 0.8 - cool, 0.0, 1.15);

  float sunLit = max(dot(n, normalize(vec3(-0.55, 0.65, 0.52))), 0.0);
  vec3 cDarkSmoke = mix(vec3(0.055, 0.042, 0.040), vec3(0.19, 0.135, 0.11), sunLit * 0.65 + f * 0.35);
  vec3 cDeepRed = vec3(1.05, 0.11, 0.015);
  vec3 cOrange = vec3(2.25, 0.74, 0.06);
  vec3 cWhiteYellow = vec3(3.15, 2.55, 1.05);

  vec3 col = mix(cDarkSmoke, cDeepRed, smoothstep(0.10, 0.32, heat));
  col = mix(col, cOrange, smoothstep(0.32, 0.64, heat));
  col = mix(col, cWhiteYellow, smoothstep(0.66, 0.98, heat));

  float baseFade = smoothstep(0.0, 0.05, vUv.y);
  float alpha = clamp(smoothstep(0.08, 0.38, cut) * baseFade * vAlpha * 0.98, 0.0, 0.98);
  gl_FragColor = vec4(col, alpha);
}
`;

// 隕石落地火球中心白黃熱核高光（僅聚焦正中央小範圍並於 0.25 秒收束，保留外圍橙紅與深煙邊緣）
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
  float facing = pow(max(abs(dot(n, v)), 0.0), 3.4);
  float baseFade = smoothstep(0.0, 0.08, vUv.y);
  vec3 col = mix(vec3(2.55, 1.15, 0.16), vec3(3.35, 2.85, 1.45), clamp(1.0 - vProgress * 2.2, 0.0, 1.0));
  float alpha = clamp(facing * baseFade * vAlpha, 0.0, 0.92);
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
    transparent: true, depthWrite: true, blending: NormalBlending, side: FrontSide,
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

export function createMushroomCloudMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: MUSHROOM_VERT, fragmentShader: MUSHROOM_FRAG,
    transparent: true, depthWrite: true, blending: NormalBlending, side: FrontSide,
    uniforms: { uTime: { value: 0 } },
  });
}
