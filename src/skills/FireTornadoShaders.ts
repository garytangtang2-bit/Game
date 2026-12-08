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
  // 螺旋 UV 滾動：模擬高速旋轉上升火焰帶
  vec2 suv = vec2(vUv.x * 4.0 + vUv.y * 2.6 - uTime * 2.1, vUv.y * 3.6 - uTime * 3.8);
  float n1 = fbm(suv);
  float n2 = fbm(suv * 1.9 + vec2(3.7, -uTime * 2.4));
  float flame = n1 * 0.65 + n2 * 0.45;
  float edgeFade = smoothstep(0.0, 0.14, vHeight) * smoothstep(1.0, 0.72, vHeight);
  float cut = smoothstep(0.28 + uLayer * 0.14, 0.78, flame) * edgeFade;
  if (cut < 0.02) discard;

  // 白黃核心 → 鮮橙紅中層 → 暗紅外緣（HDR > 1.0 觸發 Bloom）
  vec3 cDark = vec3(0.95, 0.12, 0.02);
  vec3 cMid = vec3(2.35, 0.72, 0.10);
  vec3 cCore = vec3(2.85, 2.35, 1.25);
  float heat = clamp(flame * 1.15 - vHeight * 0.28 - uLayer * 0.25, 0.0, 1.0);
  vec3 col = mix(cDark, cMid, smoothstep(0.12, 0.58, heat));
  col = mix(col, cCore, smoothstep(0.55, 0.92, heat));
  gl_FragColor = vec4(col, cut * uOpacity);
}
`;

const RIBBON_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
varying float vHeight;

void main() {
  // 圍繞火柱高速旋轉的白金色螺旋氣流絲帶
  float band = fract(vUv.y * 3.5 + vUv.x * 2.0 - uTime * 2.6);
  float streak = smoothstep(0.08, 0.22, band) * smoothstep(0.42, 0.24, band);
  float fade = smoothstep(0.0, 0.15, vHeight) * smoothstep(1.0, 0.8, vHeight);
  float alpha = streak * fade * uOpacity;
  if (alpha < 0.02) discard;
  vec3 col = mix(vec3(2.2, 1.2, 0.45), vec3(2.8, 2.6, 2.1), streak);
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

/** 建立火龍捲火焰層 ShaderMaterial（layer 0 = 熾熱內核、1 = 外層火幕） */
export function createFlameMaterial(layer: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TORNADO_VERT,
    fragmentShader: TORNADO_FRAG,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uTwist: { value: layer === 0 ? 5.0 : 3.6 },
      uOpacity: { value: layer === 0 ? 0.92 : 0.72 },
      uLayer: { value: layer },
    },
  });
}

/** 建立外圍白金氣流螺旋帶 ShaderMaterial */
export function createWindRibbonMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TORNADO_VERT,
    fragmentShader: RIBBON_FRAG,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uTwist: { value: 4.4 }, uOpacity: { value: 0.7 } },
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
