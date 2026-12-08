import { AdditiveBlending, DoubleSide, ShaderMaterial } from 'three';

const ALPHA_VERT = /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 龍身四周游動閃電分支 Billboard 帶材質（#9b5cff 紫電光暈＋白熱核心）
const BRANCH_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.01) discard;
  float across = abs(vUv.y * 2.0 - 1.0);
  float core = exp(-across * across * 14.0);
  float halo = exp(-across * across * 2.6);
  vec3 purple = vec3(0.95, 0.34, 2.65) * halo;
  vec3 whiteCore = vec3(2.95, 2.55, 3.95) * core;
  float alpha = halo * vAlpha;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(purple + whiteCore, alpha);
}
`;

const INST_ALPHA_VERT = /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vNormal = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vViewPos = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

// 落點由天而降 2 m 粗閃電柱（白熱主電柱＋外層 #9b5cff 高壓電氣與縱向鋸齒閃爍）
const PILLAR_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  if (vAlpha <= 0.01) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float facing = pow(max(abs(dot(n, v)), 0.0), 0.65);
  float jag = sin(vUv.y * 26.0 - uTime * 55.0) * 0.16 + cos(vUv.y * 48.0 + uTime * 72.0) * 0.10;
  float core = pow(clamp(facing + jag * 0.35, 0.0, 1.0), 2.4);
  float halo = clamp(facing * 1.25, 0.0, 1.0);
  float vFade = smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
  float pulse = 0.85 + 0.30 * sin(uTime * 60.0 + vUv.y * 18.0);
  vec3 col = (vec3(0.95, 0.36, 2.75) * halo + vec3(3.4, 3.0, 4.4) * core) * pulse;
  float alpha = halo * vFade * vAlpha;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// 落點紫白半球爆閃（擴張至 8.8 m 半徑，佔 15 m 過肩畫面高度 ≥ 35%）
const DOME_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  if (vAlpha <= 0.01) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float ndv = max(abs(dot(n, v)), 0.0);
  float fresnel = pow(1.0 - ndv, 1.65);
  float h = vUv.y;
  float bolts = pow(max(0.0, sin(vUv.x * 38.0 + sin(h * 14.0 - uTime * 28.0) * 2.5)), 8.0);
  float ring = smoothstep(0.18, 0.0, abs(h - 0.18));
  float baseFade = smoothstep(0.0, 0.08, h);
  vec3 purple = vec3(0.98, 0.38, 2.75) * (0.45 + fresnel * 1.45 + ring * 0.8);
  vec3 whiteHot = vec3(3.2, 2.85, 4.2) * (fresnel * 0.75 + bolts * 1.1 + pow(vAlpha, 1.8) * 0.85);
  float alpha = clamp((0.35 + fresnel * 0.85 + bolts * 0.55 + ring * 0.45) * baseFade * vAlpha, 0.0, 1.0);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(purple + whiteHot, alpha);
}
`;

const DECAL_VERT = /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

// 落點加大版地面放射電紋貼花（#9b5cff 電光脈衝＋多道放射鋸齒閃電裂紋＋中心灼環）
const DECAL_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);

  float jag1 = sin(r * 24.0 + sin(ang * 7.0) * 2.6) * 0.16;
  float raysA = pow(max(0.0, cos((ang + jag1) * 9.0)), 10.0);
  float jag2 = cos(r * 36.0 - cos(ang * 5.0) * 2.2) * 0.14;
  float raysB = pow(max(0.0, sin((ang + jag2) * 14.0)), 14.0);
  float ring1 = smoothstep(0.075, 0.012, abs(r - 0.62)) * 0.85;
  float ring2 = smoothstep(0.055, 0.010, abs(r - 0.36)) * 0.70;
  float core = exp(-r * 3.1) * 1.25;
  float radialFade = smoothstep(1.0, 0.14, r);
  float flicker = 0.78 + 0.28 * sin(uTime * 30.0 + r * 14.0);

  float mask = clamp((raysA * 1.2 + raysB * 0.95) * radialFade + (ring1 + ring2) * radialFade + core, 0.0, 2.2);
  float alpha = mask * vAlpha * smoothstep(1.0, 0.80, r);
  if (alpha < 0.015) discard;
  vec3 col = mix(vec3(0.95, 0.34, 2.65), vec3(2.95, 2.55, 3.85), clamp(core * 0.7 + raysA * 0.75, 0.0, 1.0));
  gl_FragColor = vec4(col * flicker, alpha);
}
`;

export function createBranchRibbonMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: ALPHA_VERT, fragmentShader: BRANCH_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
  });
}

export function createSkyPillarMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: INST_ALPHA_VERT, fragmentShader: PILLAR_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createLightningDomeMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: INST_ALPHA_VERT, fragmentShader: DOME_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createElectricDecalMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: DECAL_VERT, fragmentShader: DECAL_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createChainBoltMaterial(): ShaderMaterial {
  return createBranchRibbonMaterial();
}
