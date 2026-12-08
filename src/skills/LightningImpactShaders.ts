import { AdditiveBlending, DoubleSide, FrontSide, NormalBlending, ShaderMaterial } from 'three';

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
  vec3 col = (vec3(0.82, 0.26, 2.35) * halo + vec3(2.35, 1.95, 3.35) * core) * pulse;
  float alpha = halo * vFade * vAlpha;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// 落點紫白半球爆閃外殼（銳利邊緣光環＋中空深紫半透殼＋清晰雷電弧，避免白霧糊成一片）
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
  // 銳利外邊界 Fresnel 輪廓，中心刻意保持通透不霧白
  float rimSharp = smoothstep(0.18, 0.88, pow(1.0 - ndv, 2.35));
  float rimFine = pow(1.0 - ndv, 4.6);
  float h = vUv.y;
  float wave = sin(h * 18.0 - uTime * 34.0) * 1.9;
  float bolts = pow(max(0.0, sin(vUv.x * 32.0 + wave)), 12.0) * smoothstep(0.04, 0.25, h);
  float baseRing = smoothstep(0.085, 0.008, abs(h - 0.045));
  float shellFill = (0.14 + 0.16 * (1.0 - ndv)) * smoothstep(0.0, 0.12, h);

  vec3 deepPurple = vec3(0.32, 0.07, 0.92);
  vec3 electricViolet = vec3(0.95, 0.34, 2.45);
  vec3 rimWhite = vec3(2.25, 1.85, 3.10);

  vec3 col = deepPurple * shellFill
    + electricViolet * (rimSharp * 1.35 + baseRing * 1.25 + bolts * 0.85)
    + rimWhite * (rimFine * 1.25 + bolts * 0.95 + baseRing * 0.65);
  float alpha = clamp((shellFill + rimSharp * 0.82 + baseRing * 0.92 + bolts * 0.68) * vAlpha, 0.0, 0.94);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// 落點半球爆閃高能核心（緊湊集中於爆心，與外層紫色邊緣拉開清晰層次）
const DOME_CORE_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  if (vAlpha <= 0.01) discard;
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float facing = pow(max(abs(dot(n, v)), 0.0), 1.35);
  float pulse = 0.88 + 0.18 * sin(uTime * 48.0 + vUv.y * 12.0);
  vec3 col = mix(vec3(0.96, 0.38, 2.55), vec3(2.55, 2.20, 3.45), pow(facing, 1.4)) * pulse;
  float alpha = clamp(facing * vAlpha, 0.0, 0.95);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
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
    transparent: true, depthWrite: false, blending: NormalBlending, side: FrontSide,
    uniforms: { uTime: { value: 0 } },
  });
}

export function createLightningDomeCoreMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: INST_ALPHA_VERT, fragmentShader: DOME_CORE_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: FrontSide,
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
