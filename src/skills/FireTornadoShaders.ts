import { AdditiveBlending, DoubleSide, NormalBlending, ShaderMaterial } from 'three';

const TORNADO_VERT = /* glsl */ `
uniform float uTime;
uniform float uTwist;
varying vec2 vUv;
varying float vHeight;

void main() {
  vUv = uv;
  vHeight = uv.y;
  vec3 p = position;
  // 隨高度增加螺旋扭轉與微幅左右擺動，營造活火焰動態感
  float ang = uv.y * uTwist - uTime * 7.5;
  float ca = cos(ang);
  float sa = sin(ang);
  p.xz = mat2(ca, -sa, sa, ca) * p.xz;
  float wobble = sin(uv.y * 5.0 - uTime * 9.0) * 0.22 * uv.y;
  p.x += wobble;
  p.z += cos(uv.y * 4.5 - uTime * 8.0) * 0.22 * uv.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const TORNADO_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uLayer;
varying vec2 vUv;
varying float vHeight;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p *= 2.05;
    a *= 0.5;
  }
  return v;
}

void main() {
  // 域扭曲（domain-warped）高頻螺旋火舌噪聲：營造翻捲撕裂火焰舌尖與白熱內絲
  vec2 suv = vec2(vUv.x * 5.2 + vUv.y * 3.2 - uTime * 2.6, vUv.y * 4.6 - uTime * 4.8);
  vec2 warp = vec2(fbm(suv + vec2(1.4, -uTime * 1.6)), fbm(suv * 1.35 + vec2(5.2, uTime * 1.4)));
  float n1 = fbm(suv + warp * 1.15);
  float n2 = fbm(suv * 2.6 + warp * 0.8 + vec2(3.7, -uTime * 3.8));
  // 尖銳火舌絲條細節
  float tongues = smoothstep(0.32, 0.86, n2) * 0.55 + n1 * 0.65;
  float edgeFade = smoothstep(0.0, 0.10, vHeight) * smoothstep(1.0, 0.66, vHeight);
  float cutLow = 0.22 + uLayer * 0.15;
  float cut = smoothstep(cutLow, cutLow + 0.32, tongues) * edgeFade;
  if (cut < 0.03) discard;

  // 目標圖配色：焦暗紅邊 → 濃烈深橙紅 → 炙熱亮橙金 → 白黃核心火絲
  vec3 cChar = vec3(0.18, 0.02, 0.01);
  vec3 cDark = vec3(0.95, 0.14, 0.02);
  vec3 cMid = vec3(1.58, 0.46, 0.04);
  vec3 cCore = vec3(2.05, 1.56, 0.62);
  float heat = clamp(tongues * 1.24 - vHeight * 0.22 - uLayer * 0.26, 0.0, 1.0);
  vec3 col = mix(cChar, cDark, smoothstep(0.04, 0.26, heat));
  col = mix(col, cMid, smoothstep(0.26, 0.62, heat));
  col = mix(col, cCore, smoothstep(0.64, 0.94, heat));
  // 細亮火花絲點綴高溫波峰
  float filament = smoothstep(0.78, 0.96, n2) * (1.0 - uLayer * 0.4);
  col += vec3(1.6, 1.2, 0.45) * filament * 0.55;
  float alpha = clamp(cut * uOpacity, 0.0, 0.95);
  gl_FragColor = vec4(col, alpha);
}
`;

const RIBBON_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
varying float vHeight;

void main() {
  // 目標圖外圍高速旋捲的亮白金氣流弧線（雙層錯開螺旋帶）
  float b1 = fract(vUv.y * 4.5 + vUv.x * 2.0 - uTime * 3.4);
  float b2 = fract(vUv.y * 7.2 + vUv.x * 3.0 - uTime * 4.6 + 0.35);
  float s1 = smoothstep(0.03, 0.08, b1) * smoothstep(0.15, 0.09, b1);
  float s2 = smoothstep(0.02, 0.06, b2) * smoothstep(0.11, 0.065, b2) * 0.7;
  float streak = clamp(s1 + s2, 0.0, 1.0);
  float fade = smoothstep(0.04, 0.18, vHeight) * smoothstep(1.0, 0.76, vHeight);
  float alpha = streak * fade * uOpacity;
  if (alpha < 0.02) discard;
  vec3 col = mix(vec3(1.55, 0.82, 0.28), vec3(2.15, 1.85, 1.25), streak);
  gl_FragColor = vec4(col, alpha);
}
`;

const HEAT_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
varying float vHeight;

void main() {
  float wave = sin(vUv.y * 22.0 - uTime * 16.0 + sin(vUv.x * 12.0 + uTime * 8.0));
  float rim = smoothstep(0.0, 0.2, vHeight) * smoothstep(1.0, 0.7, vHeight);
  float a = (0.35 + 0.65 * (0.5 + 0.5 * wave)) * rim * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(1.3, 0.72, 0.35, a);
}
`;

/** 建立火龍捲火焰層 ShaderMaterial（NormalBlending 保留厚重飽和橙紅與黑紅焦邊，不致過曝變白） */
export function createFlameMaterial(layer: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TORNADO_VERT,
    fragmentShader: TORNADO_FRAG,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uTwist: { value: layer === 0 ? 5.2 : 3.8 },
      uOpacity: { value: layer === 0 ? 0.90 : 0.78 },
      uLayer: { value: layer },
    },
  });
}

/** 建立外圍細暖金氣流螺旋帶 ShaderMaterial（低不透明度僅作點綴） */
export function createWindRibbonMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TORNADO_VERT,
    fragmentShader: RIBBON_FRAG,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uTwist: { value: 4.6 }, uOpacity: { value: 0.26 } },
  });
}

/** 建立半透明熱浪波動外殼 ShaderMaterial */
export function createHeatShimmerMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TORNADO_VERT,
    fragmentShader: HEAT_FRAG,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: { uTime: { value: 0 }, uTwist: { value: 2.2 }, uOpacity: { value: 0.12 } },
  });
}
