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
  // 螺旋 UV 滾動：模擬高速旋轉上升火焰帶與黑紅焦邊火舌
  vec2 suv = vec2(vUv.x * 4.5 + vUv.y * 2.8 - uTime * 2.3, vUv.y * 4.0 - uTime * 4.2);
  float n1 = fbm(suv);
  float n2 = fbm(suv * 2.1 + vec2(3.7, -uTime * 2.8));
  float flame = n1 * 0.62 + n2 * 0.48;
  float edgeFade = smoothstep(0.0, 0.12, vHeight) * smoothstep(1.0, 0.70, vHeight);
  // 內核較飽滿不透明、外層呈撕裂火舌
  float cutLow = 0.20 + uLayer * 0.14;
  float cut = smoothstep(cutLow, cutLow + 0.36, flame) * edgeFade;
  if (cut < 0.03) discard;

  // 目標圖配色：邊緣黑紅焦色 → 深橙紅外焰 → 飽和橙紅中層 → 中心白熱（控制 HDR 防 Bloom 過曝變白）
  vec3 cChar = vec3(0.16, 0.02, 0.01);
  vec3 cDark = vec3(0.88, 0.13, 0.02);
  vec3 cMid = vec3(1.42, 0.38, 0.04);
  vec3 cCore = vec3(1.78, 1.32, 0.52);
  float heat = clamp(flame * 1.18 - vHeight * 0.24 - uLayer * 0.28, 0.0, 1.0);
  vec3 col = mix(cChar, cDark, smoothstep(0.05, 0.28, heat));
  col = mix(col, cMid, smoothstep(0.28, 0.64, heat));
  col = mix(col, cCore, smoothstep(0.66, 0.95, heat));
  float alpha = clamp(cut * uOpacity, 0.0, 0.94);
  gl_FragColor = vec4(col, alpha);
}
`;

const RIBBON_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
varying float vHeight;

void main() {
  // 細長暖金氣流絲帶，只作外圍高速旋轉點綴，不搶主體橙紅
  float band = fract(vUv.y * 4.2 + vUv.x * 2.0 - uTime * 2.9);
  float streak = smoothstep(0.04, 0.11, band) * smoothstep(0.20, 0.12, band);
  float fade = smoothstep(0.04, 0.18, vHeight) * smoothstep(1.0, 0.78, vHeight);
  float alpha = streak * fade * uOpacity;
  if (alpha < 0.02) discard;
  vec3 col = mix(vec3(1.35, 0.62, 0.18), vec3(1.75, 1.45, 0.92), streak);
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
