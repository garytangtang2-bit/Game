import { AdditiveBlending, DoubleSide, ShaderMaterial } from 'three';

const WIND_VERT = /* glsl */ `
uniform float uTime;
uniform float uTwist;
varying vec2 vUv;
varying float vHeight;
varying vec3 vNormal;
varying vec3 vViewPos;

void main() {
  vUv = uv;
  vHeight = uv.y;
  vec3 p = position;
  // 高速旋轉青白風刃螺旋扭曲與微幅前傾氣流擺動
  float ang = uv.y * uTwist - uTime * 15.0;
  float ca = cos(ang);
  float sa = sin(ang);
  p.xz = mat2(ca, -sa, sa, ca) * p.xz;
  float sway = sin(uv.y * 6.0 - uTime * 14.0) * 0.14 * uv.y;
  p.x += sway;
  p.z += cos(uv.y * 5.2 - uTime * 12.5) * 0.14 * uv.y;
  vNormal = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const WIND_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uLayer;
varying vec2 vUv;
varying float vHeight;
varying vec3 vNormal;
varying vec3 vViewPos;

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

void main() {
  // 螺旋青白氣流帶＋銳利風刃弧線（Additive 噪聲著色器，#8ff5ff -> #e8ffff）
  float spiralFreq = 3.2 + uLayer * 1.4;
  vec2 suv = vec2(vUv.x * 4.2 + vUv.y * spiralFreq - uTime * 4.8, vUv.y * 5.2 - uTime * 7.6);
  float n1 = fbm(suv);
  float n2 = noise(suv * 2.4 + vec2(n1 * 1.4, -uTime * 5.2));
  float bandPhase = fract(vUv.y * (3.5 + uLayer * 1.8) + vUv.x * 2.0 - uTime * (4.2 + uLayer * 0.9) + n1 * 0.35);
  float ribbon = smoothstep(0.04, 0.14, bandPhase) * smoothstep(0.42 - uLayer * 0.05, 0.16, bandPhase);
  float blade = smoothstep(0.02, 0.06, bandPhase) * smoothstep(0.12, 0.065, bandPhase) * (0.6 + 0.4 * n2);

  float vFade = smoothstep(0.0, 0.12, vHeight) * smoothstep(1.0, 0.72, vHeight);
  float ndv = abs(dot(normalize(vNormal), normalize(vViewPos)));
  float fresnel = 0.45 + 0.55 * pow(1.0 - ndv, 1.3);
  float mask = (ribbon * (0.55 + n1 * 0.65) + blade * 1.15) * vFade * fresnel;
  float alpha = clamp(mask * uOpacity, 0.0, 0.95);
  if (alpha < 0.015) discard;

  // 青白漸層：#8ff5ff (0.56, 0.96, 1.0) -> #e8ffff (0.91, 1.0, 1.0)
  vec3 cCyan = vec3(0.56, 0.96, 1.05) * 1.15;
  vec3 cWhite = vec3(0.95, 1.05, 1.08) * 1.65;
  vec3 col = mix(cCyan, cWhite, clamp(blade * 1.1 + n2 * 0.45 + (1.0 - uLayer * 0.25) * 0.2, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

const TRACK_VERT = /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const TRACK_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.008) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  // 地面掃過風痕：長條氣流刮紋＋螺旋掃地圈
  float streaks = pow(0.5 + 0.5 * sin(p.x * 18.0 + sin(p.y * 6.0) * 1.6), 3.0);
  float swirl = smoothstep(0.14, 0.02, abs(r - 0.72 + 0.06 * sin(atan(p.y, p.x) * 4.0 - uTime * 9.0)));
  float mask = (streaks * 0.72 + swirl * 0.55) * smoothstep(1.0, 0.28, r);
  float alpha = clamp(mask * vAlpha * 0.62, 0.0, 0.75);
  if (alpha < 0.015) discard;
  vec3 col = mix(vec3(0.62, 0.96, 1.0), vec3(0.95, 1.0, 1.0), swirl * 0.7 + streaks * 0.3) * 1.25;
  gl_FragColor = vec4(col, alpha);
}
`;

/** 建立風刃旋風第 layer 層（0..3）半透明青白 Additive 噪聲氣流材質 */
export function createWindLayerMaterial(layer: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: WIND_VERT,
    fragmentShader: WIND_FRAG,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uTwist: { value: 4.5 + layer * 1.3 },
      uOpacity: { value: 0.75 - layer * 0.12 },
      uLayer: { value: layer },
    },
  });
}

/** 建立地面風痕貼花材質 */
export function createWindTrackMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: TRACK_VERT,
    fragmentShader: TRACK_FRAG,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
  });
}
