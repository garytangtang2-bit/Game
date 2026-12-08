import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, ShaderMaterial,
} from 'three';

const DRAGON_BODY_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DRAGON_BODY_FRAG = /* glsl */ `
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
  // vUv.x：由龍尾 (0) 到龍頭 (1)；vUv.y：帶寬橫向 (0..1)
  float across = abs(vUv.y * 2.0 - 1.0);
  float n1 = noise(vec2(vUv.x * 12.0 - uTime * 16.0, vUv.y * 4.5 + uTime * 3.0));
  float n2 = noise(vec2(vUv.x * 26.0 - uTime * 28.0, vUv.y * 8.0 - uTime * 5.0));
  float jag = (n1 - 0.5) * 0.42 + (n2 - 0.5) * 0.24;
  float dist = abs(across + jag * 0.55);

  float core = exp(-dist * dist * 13.0);
  float halo = exp(-dist * dist * 2.8);
  // 高頻電弧脈衝閃爍，令龍身呈現活電流動感（對照目標圖主角左手紫電）
  float flicker = 0.78 + 0.34 * sin(uTime * 38.0 + vUv.x * 18.0) * (0.65 + 0.35 * n2);
  float tailFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.94, vUv.x * 0.98);
  float scaleRib = 0.85 + 0.22 * sin(vUv.x * 42.0 - uTime * 22.0);

  vec3 electricViolet = vec3(0.95, 0.22, 2.35) * halo;
  vec3 whiteCore = vec3(2.35, 1.95, 3.15) * core;
  vec3 col = (electricViolet + whiteCore) * flicker * scaleRib;
  float alpha = clamp(halo * 1.15 * tailFade * uOpacity, 0.0, 1.0);
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

const DRAGON_HEAD_VERT = /* glsl */ `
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

const DRAGON_HEAD_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec3 vNormal;
varying vec3 vViewPos;
varying vec3 vLocal;

void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewPos);
  float fresnel = pow(1.0 - max(dot(abs(n), v), 0.0), 2.1);
  float pulse = 0.86 + 0.24 * sin(uTime * 34.0 + vLocal.z * 6.0);
  // 眼部區域與鼻尖電核高亮
  float eyeZone = smoothstep(0.26, 0.06, length(vec2(abs(vLocal.x) - 0.34, vLocal.y - 0.14)))
    * smoothstep(0.32, 0.06, abs(vLocal.z - 0.28));
  vec3 baseCol = mix(vec3(0.65, 0.20, 1.85), vec3(2.3, 1.85, 3.1), fresnel * 0.8 + 0.22);
  vec3 eyeCol = vec3(3.2, 2.9, 3.8) * eyeZone;
  gl_FragColor = vec4((baseCol * pulse + eyeCol) * uOpacity, clamp((0.68 + fresnel * 0.32) * uOpacity, 0.0, 1.0));
}
`;

/** 建立雷龍龍身 additive 紫白電光噪聲閃爍材質 */
export function createDragonBodyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: DRAGON_BODY_VERT,
    fragmentShader: DRAGON_BODY_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}

/** 建立低多邊形發光龍頭材質 */
export function createDragonHeadMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: DRAGON_HEAD_VERT,
    fragmentShader: DRAGON_HEAD_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
  });
}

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

  // 放射狀鋸齒電紋裂縫＋中心灼電環
  float jag1 = sin(r * 22.0 + sin(ang * 7.0) * 2.4) * 0.14;
  float raysA = pow(max(0.0, cos((ang + jag1) * 9.0)), 14.0);
  float jag2 = cos(r * 34.0 - cos(ang * 5.0) * 1.9) * 0.12;
  float raysB = pow(max(0.0, sin((ang + jag2) * 13.0)), 18.0);
  float ring = smoothstep(0.06, 0.01, abs(r - 0.56)) * 0.7;
  float core = exp(-r * 3.8);
  float radialFade = smoothstep(1.0, 0.18, r);
  float flicker = 0.75 + 0.25 * sin(uTime * 28.0 + r * 14.0);

  float mask = clamp((raysA + raysB * 0.85) * radialFade + ring * radialFade + core, 0.0, 1.8);
  float alpha = mask * vAlpha * smoothstep(1.0, 0.82, r);
  if (alpha < 0.015) discard;
  vec3 col = mix(vec3(0.85, 0.22, 2.25), vec3(2.45, 2.05, 3.25), clamp(core + raysA * 0.65, 0.0, 1.0));
  gl_FragColor = vec4(col * flicker, alpha);
}
`;

const CHAIN_VERT = /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vUv = uv;
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CHAIN_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vAlpha;
void main() {
  if (vAlpha <= 0.01) discard;
  float across = abs(vUv.y * 2.0 - 1.0);
  float core = exp(-across * across * 12.0);
  float halo = exp(-across * across * 2.6);
  vec3 col = vec3(0.95, 0.24, 2.55) * halo + vec3(2.6, 2.25, 3.5) * core;
  float alpha = halo * vAlpha;
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

/** 建立地面放射狀電紋貼花材質 */
export function createElectricDecalMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: DECAL_VERT,
    fragmentShader: DECAL_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: { uTime: { value: 0 } },
  });
}

/** 建立連鎖閃電立體電弧帶材質 */
export function createChainBoltMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: CHAIN_VERT,
    fragmentShader: CHAIN_FRAG,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
}

/**
 * 建置簡潔低多邊形雷龍龍頭幾何（朝 +Z 方向：修長龍吻、雙側角冠與下顎，約 28 三角形）。
 */
export function buildDragonHeadGeometry(): BufferGeometry {
  const verts: number[] = [];
  const tri = (a: readonly [number, number, number], b: readonly [number, number, number], c: readonly [number, number, number]): void => {
    verts.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  // 上吻部與頭蓋（朝 +Z 伸出）
  const tip: [number, number, number] = [0, 0.05, 1.35];
  const browL: [number, number, number] = [-0.46, 0.34, 0.22];
  const browR: [number, number, number] = [0.46, 0.34, 0.22];
  const cheekL: [number, number, number] = [-0.56, -0.06, 0.12];
  const cheekR: [number, number, number] = [0.56, -0.06, 0.12];
  const crown: [number, number, number] = [0, 0.46, -0.45];
  const neckL: [number, number, number] = [-0.44, 0.08, -0.68];
  const neckR: [number, number, number] = [0.44, 0.08, -0.68];
  const jawTip: [number, number, number] = [0, -0.34, 0.96];
  const chin: [number, number, number] = [0, -0.36, -0.42];
  // 雙側向後伸展的閃電龍角
  const hornL: [number, number, number] = [-0.95, 0.82, -1.25];
  const hornR: [number, number, number] = [0.95, 0.82, -1.25];

  tri(tip, browR, browL); tri(tip, cheekR, browR); tri(tip, browL, cheekL);
  tri(browL, browR, crown); tri(browL, crown, neckL); tri(browR, neckR, crown);
  tri(cheekL, browL, neckL); tri(browR, cheekR, neckR);
  tri(jawTip, cheekL, cheekR); tri(jawTip, chin, cheekL); tri(jawTip, cheekR, chin);
  tri(chin, neckL, cheekL); tri(chin, cheekR, neckR);
  // 左角與右角三角錐面
  tri(browL, crown, hornL); tri(browL, hornL, neckL); tri(crown, neckL, hornL);
  tri(browR, hornR, crown); tri(browR, neckR, hornR); tri(crown, hornR, neckR);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
  geo.computeVertexNormals();
  return geo;
}
