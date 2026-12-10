import {
  AdditiveBlending, BufferGeometry, Color, DoubleSide, FrontSide, Group, HalfFloatType,
  IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending,
  PlaneGeometry, ShaderMaterial, Vector3, WebGLRenderTarget,
  type Camera, type Scene, type WebGLRenderer,
} from 'three';
import type { QualityLevel } from '../render/Quality';

const QUALITY_DENSITY: Readonly<Record<QualityLevel, number>> = { low: 0.45, medium: 0.75, high: 1.0 };
const STOP_FADE_SEC = 0.35;

interface UltShowUniforms {
  readonly [key: string]: { value: unknown };
  readonly uTime: { value: number };
  readonly uProgress: { value: number };
  readonly uAlpha: { value: number };
  readonly uImplode: { value: number };
  readonly uPrimary: { value: Color };
  readonly uSecondary: { value: Color };
  readonly uHotCore: { value: Color };
}

interface InstancedDensityItem {
  readonly geo: InstancedBufferGeometry;
  readonly maxCount: number;
}

/** 固定種子 LCG（mulberry32），確保每次施法粒子與碎石軌跡決定性重現 */
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 將基礎幾何升級為附帶決定性 vec4 aSeed 的 InstancedBufferGeometry */
function buildInstancedSeeded(base: BufferGeometry, count: number, seed: number): InstancedBufferGeometry {
  const geo = new InstancedBufferGeometry();
  geo.index = base.index;
  for (const k of Object.keys(base.attributes)) {
    geo.setAttribute(k, base.attributes[k]!);
  }
  const rng = makeRng(seed);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count * 4; i++) seeds[i] = rng();
  geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = count;
  return geo;
}

/**
 * 魔法陣共用 GLSL（承襲 darkchain-detonation fwidth 反鋸齒線、sacred-relic-descent 多層符環、
 * arcane-matrix 方格符文陣列、astral-gate 星門旋渦）：零外部貼圖、純程式 SDF 繪製。
 */
const ULT_SIGIL_COMMON = /* glsl */ `
const float PI = 3.14159265359;
const float TAU = 6.28318530718;

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 v = b - a;
  return length(p - a - v * clamp(dot(p - a, v) / max(dot(v, v), 1e-6), 0.0, 1.0));
}

float traceSeg(vec2 p, vec2 a, vec2 b, float g) {
  if (g <= 0.001) return 10.0;
  return sdSeg(p, a, mix(a, b, clamp(g, 0.0, 1.0)));
}

vec2 sigilLine(float d, float w, float px) {
  float aa = max(px, 0.0007);
  float ad = abs(d);
  return vec2(1.0 - smoothstep(w, w + aa * 1.15, ad), exp(-pow(ad / (w * 3.8 + aa * 2.0), 1.45)));
}

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

// 8 種星界符文筆劃，支援逐筆展開 prog (0..1)
float runeGlyph(vec2 q, float id, float prog) {
  float k = mod(floor(id), 8.0);
  float s1 = clamp(prog * 2.1, 0.0, 1.0);
  float s2 = clamp(prog * 2.1 - 0.55, 0.0, 1.0);
  float s3 = clamp(prog * 2.1 - 1.05, 0.0, 1.0);
  float d = 10.0;
  if (k < 1.0) {
    d = min(d, traceSeg(q, vec2(0.0, -0.78), vec2(0.0, 0.78), s1));
    d = min(d, traceSeg(q, vec2(-0.5, 0.35), vec2(0.5, -0.35), s2));
    d = min(d, traceSeg(q, vec2(-0.42, 0.72), vec2(0.42, 0.72), s3));
  } else if (k < 2.0) {
    d = min(d, traceSeg(q, vec2(-0.48, -0.7), vec2(0.0, 0.78), s1));
    d = min(d, traceSeg(q, vec2(0.0, 0.78), vec2(0.48, -0.7), s2));
    d = min(d, traceSeg(q, vec2(-0.45, -0.05), vec2(0.45, -0.05), s3));
  } else if (k < 3.0) {
    d = min(d, traceSeg(q, vec2(-0.5, 0.72), vec2(0.5, 0.72), s1));
    d = min(d, traceSeg(q, vec2(0.5, 0.72), vec2(-0.5, -0.72), s2));
    d = min(d, traceSeg(q, vec2(-0.5, -0.72), vec2(0.5, -0.72), s3));
  } else if (k < 4.0) {
    d = min(d, abs(length(q) - 0.44) + (1.0 - s1) * 4.0);
    d = min(d, traceSeg(q, vec2(0.0, -0.78), vec2(0.0, 0.78), s2));
    d = min(d, traceSeg(q, vec2(-0.52, 0.0), vec2(0.52, 0.0), s3));
  } else if (k < 5.0) {
    d = min(d, traceSeg(q, vec2(-0.48, -0.75), vec2(-0.48, 0.75), s1));
    d = min(d, traceSeg(q, vec2(0.48, -0.75), vec2(0.48, 0.75), s2));
    d = min(d, traceSeg(q, vec2(-0.48, 0.25), vec2(0.48, -0.25), s3));
  } else if (k < 6.0) {
    d = min(d, traceSeg(q, vec2(0.0, 0.78), vec2(0.48, 0.0), s1));
    d = min(d, traceSeg(q, vec2(0.48, 0.0), vec2(0.0, -0.78), s2));
    d = min(d, traceSeg(q, vec2(-0.48, 0.0), vec2(0.0, 0.78), s3));
  } else if (k < 7.0) {
    d = min(d, traceSeg(q, vec2(-0.5, 0.68), vec2(0.0, 0.0), s1));
    d = min(d, traceSeg(q, vec2(0.5, 0.68), vec2(0.0, 0.0), s2));
    d = min(d, traceSeg(q, vec2(0.0, 0.0), vec2(0.0, -0.78), s3));
  } else {
    d = min(d, traceSeg(q, vec2(-0.5, 0.62), vec2(0.5, 0.62), s1));
    d = min(d, traceSeg(q, vec2(-0.36, 0.0), vec2(0.36, 0.0), s2));
    d = min(d, traceSeg(q, vec2(-0.5, -0.62), vec2(0.5, -0.62), s3));
  }
  return d;
}
`;

const SIGIL_DISC_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 層模式 uLayer：0=腳下巨型外陣(8.6m)、1=中層逆轉符文環(6.4m)、2=內層矩陣星劍陣(4.2m)、3=天上倒轉星穹大陣(24m高)
const SIGIL_DISC_FRAG = ULT_SIGIL_COMMON + /* glsl */ `
uniform float uTime, uProgress, uAlpha, uImplode, uLayer;
uniform vec3 uPrimary, uSecondary, uHotCore;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.02) discard;
  float px = fwidth(r);
  float layerDelay = uLayer < 0.5 ? 0.0 : (uLayer < 1.5 ? 0.16 : (uLayer < 2.5 ? 0.30 : 0.08));
  float lp = clamp((uProgress - layerDelay) / max(0.08, 1.0 - layerDelay), 0.0, 1.0);
  if (lp <= 0.001) discard;

  // 臨近 p=1 時整體向內緊縮聚能
  float shrink = 1.0 - uImplode * (uLayer > 2.5 ? 0.22 : 0.16);
  vec2 q = p / max(0.2, shrink);
  float rq = length(q);
  float spinDir = mod(uLayer, 2.0) < 0.5 ? 1.0 : -1.0;
  float speed = (0.42 + uProgress * 0.95) * (uLayer > 2.5 ? 0.65 : 1.0);
  vec2 rp = rot2(uTime * speed * spinDir) * q;
  vec2 cp = rot2(-uTime * speed * 1.45 * spinDir) * q;
  float a = atan(rp.y, rp.x);
  float ac = atan(cp.y, cp.x);

  float ink = 0.0;
  float glow = 0.0;

  // 外圈雙框＋細刻度（sacred-relic-descent）
  float ringGrow = smoothstep(0.0, 0.32, lp);
  vec2 lOuter = sigilLine(rq - 0.94, 0.0085, px);
  vec2 lInner = sigilLine(rq - 0.78, 0.0065, px);
  float tickA = mod(a + PI / 36.0, TAU / 36.0) - PI / 36.0;
  float tickD = max(abs(tickA * rq), abs(rq - 0.895) - 0.032);
  vec2 lTick = sigilLine(tickD, 0.0045, px);
  ink += (lOuter.x + lInner.x * 0.9 + lTick.x * 0.7) * ringGrow;
  glow += (lOuter.y * 0.65 + lInner.y * 0.5 + lTick.y * 0.25) * ringGrow;

  // 符文環（外層 32 枚、中層 24 枚、天陣 36 枚，逐枚亮起）
  float runeCount = uLayer > 2.5 ? 36.0 : (uLayer < 0.5 ? 32.0 : 24.0);
  float cellAngle = TAU / runeCount;
  float runeIdx = floor((ac + PI) / cellAngle);
  float runeLocalA = mod(ac + PI, cellAngle) - cellAngle * 0.5;
  float runeReveal = clamp((lp - 0.14) * 1.85 - (runeIdx / runeCount) * 0.45, 0.0, 1.0);
  if (rq > 0.78 && rq < 0.94 && runeReveal > 0.01) {
    vec2 gUv = vec2(runeLocalA * rq / 0.055, (rq - 0.86) / 0.058);
    float gd = runeGlyph(gUv, runeIdx + uLayer * 3.0, runeReveal);
    vec2 lg = sigilLine(gd, 0.095, px * 16.0);
    ink += lg.x * 1.1;
    glow += lg.y * 0.55;
  }

  // 各層專屬幾何結構
  float geoReveal = smoothstep(0.22, 0.72, lp);
  if (uLayer < 0.5 || uLayer > 2.5) {
    // 12 頂點神聖星芒幾何網（腳下外陣與天上倒陣呼應）
    float segT = mod(a + PI / 6.0, TAU / 6.0) - PI / 6.0;
    vec2 sv = vec2(cos(abs(segT)), sin(abs(segT))) * rq;
    float starD = traceSeg(sv, vec2(0.76, 0.0), vec2(cos(PI / 6.0), sin(PI / 6.0)) * 0.36, geoReveal);
    float hexD = traceSeg(sv, vec2(0.68, 0.0), vec2(cos(PI / 6.0), sin(PI / 6.0)) * 0.68, geoReveal);
    vec2 ls = sigilLine(min(starD, hexD), 0.006, px);
    vec2 lMid = sigilLine(rq - 0.52, 0.0055, px);
    ink += (ls.x + lMid.x * 0.85) * geoReveal;
    glow += (ls.y * 0.5 + lMid.y * 0.4) * geoReveal;
  } else if (uLayer < 1.5) {
    // 中層：6 枚軌道徽章小環＋雙六角星
    float orbA = mod(a + PI / 6.0, TAU / 3.0) - PI / 6.0;
    vec2 orbCenter = vec2(cos(a - orbA), sin(a - orbA)) * 0.62;
    vec2 lo = sigilLine(length(rp - orbCenter) - 0.13, 0.0065, px);
    vec2 lc = sigilLine(rq - 0.46, 0.006, px);
    ink += (lo.x + lc.x) * geoReveal;
    glow += (lo.y * 0.55 + lc.y * 0.45) * geoReveal;
  } else {
    // 內層：arcane-matrix 浮符方格矩陣＋八芒星劍徽章
    vec2 mp = rot2(PI * 0.25) * rp;
    float sq1 = max(abs(rp.x), abs(rp.y)) - 0.54;
    float sq2 = max(abs(mp.x), abs(mp.y)) - 0.54;
    float grid = min(abs(fract(rp.x * 5.0 + 0.5) - 0.5), abs(fract(rp.y * 5.0 + 0.5) - 0.5)) / 5.0;
    float gridMask = smoothstep(0.56, 0.50, max(abs(rp.x), abs(rp.y)));
    vec2 lsq = sigilLine(min(sq1, sq2), 0.007, px);
    vec2 lgr = sigilLine(grid, 0.0038, px);
    ink += (lsq.x + lgr.x * gridMask * 0.55) * geoReveal;
    glow += (lsq.y * 0.6 + lgr.y * gridMask * 0.25) * geoReveal;
  }

  // 天上倒轉魔法陣額外加星界旋渦膜（astral-gate 門內星光流動）
  vec3 vortexAdd = vec3(0.0);
  if (uLayer > 2.5) {
    float sw = a + 3.8 / (rq + 0.35) - uTime * 1.4;
    float n1 = noise2(vec2(cos(sw), sin(sw)) * (rq * 4.2 + 0.5) + uTime * 0.35);
    float n2 = noise2(rp * 7.5 - uTime * 0.55);
    float portalMask = smoothstep(0.92, 0.22, rq) * lp;
    float stars = smoothstep(0.76, 0.96, n2) * portalMask;
    float eye = exp(-rq * rq * 12.0) * (0.65 + 0.65 * uImplode);
    vortexAdd = mix(uSecondary, uPrimary, n1) * portalMask * (0.35 + 0.55 * n1)
      + uHotCore * (stars * 0.9 + eye * 1.5);
  }

  float energy = clamp(ink * 1.25 + glow * 0.55, 0.0, 2.2);
  vec3 col = mix(uSecondary, uPrimary, clamp(glow * 0.7 + lp * 0.4, 0.0, 1.0)) * glow * 0.85
    + mix(uPrimary, uHotCore, clamp(ink * 0.8 + uImplode * 0.6, 0.0, 1.0)) * ink * 1.35
    + vortexAdd;
  // 防過曝壓縮（1 - exp(-x)）同時保留 Bloom 爆發力
  col = (vec3(1.0) - exp(-col * 1.15)) * (1.55 + uImplode * 0.9);
  float alpha = clamp((energy * 0.88 + length(vortexAdd) * 0.42) * uAlpha * smoothstep(1.02, 0.92, r), 0.0, 1.0);
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

function createSigilMesh(u: UltShowUniforms, layer: number, radius: number, y: number, faceDown: boolean, name: string): Mesh {
  const geo = new PlaneGeometry(radius * 2, radius * 2, 1, 1);
  geo.rotateX(faceDown ? Math.PI * 0.5 : -Math.PI * 0.5);
  const mat = new ShaderMaterial({
    name: `UltChargeSigil_${layer}`,
    uniforms: { ...u, uLayer: { value: layer } },
    vertexShader: SIGIL_DISC_VERT,
    fragmentShader: SIGIL_DISC_FRAG,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = name;
  m.position.y = y;
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

/** 6 根連接地陣與天陣的通天光柱（1 draw call） */
function createSkyPillarsMesh(u: UltShowUniforms, count = 6): Mesh {
  const geo = buildInstancedSeeded(new PlaneGeometry(1.15, 24.0, 1, 12), count, 71011);
  const mat = new ShaderMaterial({
    name: 'UltChargePillars',
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uImplode;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vUv = uv;
        float idx = floor(aSeed.x * 6.0);
        float ang = (idx / 6.0) * 6.2831853 + uTime * 0.28;
        float rad = (7.4 - uImplode * 2.2) * (1.0 - uv.y * 0.12);
        vec3 center = vec3(cos(ang) * rad, uv.y * 24.0, sin(ang) * rad);
        vec3 toCam = normalize(vec3(cameraPosition.x - center.x, 0.0, cameraPosition.z - center.z) + vec3(1e-4, 0.0, 0.0));
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
        float w = (0.45 + 0.55 * sin(uv.y * 3.14159265)) * (0.65 + uProgress * 0.55);
        vec3 wp = center + right * position.x * w;
        vFade = smoothstep(0.18, 0.48, uProgress) * sin(uv.y * 3.14159265);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime, uAlpha, uImplode;
      uniform vec3 uPrimary, uSecondary, uHotCore;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        float edge = abs(vUv.x * 2.0 - 1.0);
        float core = exp(-edge * edge * 14.0);
        float flow = 0.6 + 0.4 * sin(vUv.y * 26.0 - uTime * 11.0);
        float a = (1.0 - smoothstep(0.15, 0.98, edge)) * flow * vFade * uAlpha * 0.42;
        if (a < 0.008) discard;
        vec3 col = mix(uSecondary, mix(uPrimary, uHotCore, core), 0.55 + uImplode * 0.4);
        gl_FragColor = vec4((vec3(1.0) - exp(-col * 1.4)) * 1.35, a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'ult-charge-pillars';
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

/** 四周螺旋匯聚光帶（參考 astral-convergence 星軌捲入，1 draw call） */
function createConvergenceRibbons(u: UltShowUniforms, count = 24): { mesh: Mesh; geo: InstancedBufferGeometry } {
  const geo = buildInstancedSeeded(new PlaneGeometry(1, 1, 22, 1), count, 72019);
  const mat = new ShaderMaterial({
    name: 'UltChargeRibbons',
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uImplode;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vUv = uv;
        float s = uv.x;
        float cyc = fract(uTime * (0.58 + aSeed.w * 0.45) + aSeed.x);
        float head = clamp(cyc * 1.25 - s * 0.38, 0.0, 1.0);
        float ang = aSeed.y * 6.2831853 + head * (4.4 + aSeed.z * 2.0) - uTime * (1.8 + aSeed.w * 1.1);
        float startR = (9.5 + aSeed.z * 7.5) * (1.0 - uImplode * 0.52);
        float r = mix(startR, 0.35, pow(head, 1.35));
        float startY = aSeed.w > 0.45 ? (0.4 + aSeed.z * 4.5) : (16.0 + aSeed.z * 8.0);
        float y = mix(startY, 2.2, pow(head, 1.15)) + sin(head * 9.0 + aSeed.x * 6.28) * 0.35 * (1.0 - head);
        float width = (0.14 + (1.0 - head) * 0.24) * sin(s * 3.14159265);
        float across = (uv.y - 0.5) * 2.0;
        vec3 p = vec3(cos(ang) * r, y + across * width, sin(ang) * r);
        vFade = smoothstep(0.05, 0.24, uProgress) * sin(head * 3.14159265) * sin(s * 3.14159265);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha, uImplode;
      uniform vec3 uPrimary, uSecondary, uHotCore;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        float d = abs(vUv.y * 2.0 - 1.0);
        float core = exp(-d * d * 10.0);
        float a = (1.0 - smoothstep(0.25, 0.98, d)) * vFade * uAlpha * 0.85;
        if (a < 0.008) discard;
        vec3 col = mix(uSecondary, mix(uPrimary, uHotCore, core), 0.5 + uImplode * 0.45);
        gl_FragColor = vec4((vec3(1.0) - exp(-col * 1.5)) * (1.55 + uImplode * 0.7), a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const mesh = new Mesh(geo, mat);
  mesh.name = 'ult-charge-ribbons';
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return { mesh, geo };
}

/** 四周星芒能量粒子匯聚（沿速度方向拉長做 streak，1 draw call） */
function createConvergenceParticles(u: UltShowUniforms, count = 220): { mesh: Mesh; geo: InstancedBufferGeometry } {
  const geo = buildInstancedSeeded(new PlaneGeometry(1, 1), count, 73037);
  const mat = new ShaderMaterial({
    name: 'UltChargeParticles',
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uImplode;
      varying vec2 vUv;
      varying float vFade, vWarm;
      void main() {
        vUv = uv;
        vWarm = aSeed.w;
        float cyc = fract(uTime * (0.72 + aSeed.z * 0.65) + aSeed.x);
        float ang = aSeed.y * 6.2831853 + cyc * 3.8 - uTime * (1.2 + aSeed.w);
        float rad = mix(14.5 * (0.45 + aSeed.z * 0.65), 0.25, pow(cyc, 1.45)) * (1.0 - uImplode * 0.45);
        float y = mix(0.25 + aSeed.w * 11.5, 2.15, pow(cyc, 1.25));
        vec3 p = vec3(cos(ang) * rad, y, sin(ang) * rad);
        vec3 vel = normalize(vec3(-cos(ang) * 1.4 - sin(ang) * 0.8, (2.15 - y) * 0.4, -sin(ang) * 1.4 + cos(ang) * 0.8) + vec3(1e-4));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vec2 vDir = normalize((mat3(modelViewMatrix) * vel).xy + vec2(1e-4, 0.0));
        vec2 vPerp = vec2(-vDir.y, vDir.x);
        float sz = (0.09 + aSeed.z * 0.11) * (1.0 + uImplode * 0.45);
        float stretch = 2.6 + cyc * 3.8;
        mv.xy += vDir * position.x * sz * stretch + vPerp * position.y * sz;
        vFade = smoothstep(0.04, 0.22, uProgress) * sin(cyc * 3.14159265);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha, uImplode;
      uniform vec3 uPrimary, uSecondary, uHotCore;
      varying vec2 vUv;
      varying float vFade, vWarm;
      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        float d = length(q);
        float star = exp(-d * d * 7.5);
        float a = star * vFade * uAlpha;
        if (a < 0.01) discard;
        vec3 base = mix(uSecondary, uPrimary, vWarm);
        vec3 col = mix(base, uHotCore, clamp(star * 0.7 + uImplode * 0.45, 0.0, 1.0));
        gl_FragColor = vec4((vec3(1.0) - exp(-col * 1.5)) * 1.65, a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const mesh = new Mesh(geo, mat);
  mesh.name = 'ult-charge-particles';
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return { mesh, geo };
}

/** 地面裂起懸浮碎石（不透明 cel/rim 岩塊，無新增燈，1 draw call） */
function createFloatingDebris(u: UltShowUniforms, count = 44): { mesh: Mesh; geo: InstancedBufferGeometry } {
  const base = new IcosahedronGeometry(0.24, 0);
  const geo = buildInstancedSeeded(base, count, 74051);
  base.dispose();
  const mat = new ShaderMaterial({
    name: 'UltChargeFloatingRocks',
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uImplode;
      varying vec3 vNormalW;
      varying float vRimBoost, vFade;
      void main() {
        float delay = aSeed.x * 0.35;
        float lp = clamp((uProgress - delay) / max(0.12, 1.0 - delay), 0.0, 1.0);
        float ang = aSeed.y * 6.2831853 + uTime * (0.28 + aSeed.z * 0.35) * lp;
        float rad = (2.6 + aSeed.z * 6.8) * (1.0 - uImplode * 0.25);
        float lift = pow(lp, 1.4) * (1.1 + aSeed.w * 4.4) + sin(uTime * (1.8 + aSeed.z * 2.0) + aSeed.x * 6.28) * 0.28 * lp;
        float spin = uTime * (1.4 + aSeed.w * 2.6) + aSeed.y * 6.28;
        float c = cos(spin), s = sin(spin);
        vec3 center = vec3(cos(ang) * rad, lift, sin(ang) * rad);
        // 近鏡縮細：大招運鏡會貼住主角繞行，碎石離鏡頭 2.4 m 內逐粒縮細、0.9 m 內縮到冇，避免一嚿石遮滿畫面
        // 🐞 12-10：鏡頭改 6.6 m 後碎石軌道（2.6–9.4 m）會喺鏡頭前 2.5–4 m 經過，原大遮住主角 → 縮細範圍 2.4 → 4.5 m
        float nearK = smoothstep(1.5, 4.5, distance((modelMatrix * vec4(center, 1.0)).xyz, cameraPosition));
        vec3 sc = position * vec3(0.75 + aSeed.z * 0.9, 0.55 + aSeed.w * 0.85, 0.7 + aSeed.x * 0.8) * smoothstep(0.0, 0.14, lp) * nearK;
        vec3 rotP = vec3(sc.x * c - sc.z * s, sc.y, sc.x * s + sc.z * c);
        vec3 rotN = normalize(vec3(normal.x * c - normal.z * s, normal.y, normal.x * s + normal.z * c));
        vec3 wp = rotP + center;
        vNormalW = normalize(mat3(modelMatrix) * rotN);
        vRimBoost = lp * (0.6 + uImplode * 0.8);
        vFade = smoothstep(0.0, 0.12, lp);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      uniform vec3 uPrimary, uSecondary;
      varying vec3 vNormalW;
      varying float vRimBoost, vFade;
      void main() {
        if (vFade * uAlpha < 0.05) discard;
        vec3 n = normalize(vNormalW);
        float ndl = clamp(dot(n, normalize(vec3(0.3, 0.85, 0.4))) * 0.5 + 0.5, 0.0, 1.0);
        vec3 darkRock = vec3(0.11, 0.08, 0.15);
        vec3 litRock = vec3(0.32, 0.24, 0.34);
        vec3 col = mix(darkRock, litRock, smoothstep(0.35, 0.65, ndl));
        // 下方與邊緣映照法陣金紫魔光
        float underGlow = smoothstep(0.25, -0.75, n.y) * vRimBoost;
        col += mix(uSecondary, uPrimary, 0.55) * underGlow * 0.72;
        gl_FragColor = vec4(col, vFade * uAlpha);
      }
    `,
    transparent: true, depthWrite: true, blending: NormalBlending, side: FrontSide,
  });
  const mesh = new Mesh(geo, mat);
  mesh.name = 'ult-charge-debris';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, geo };
}

/** 進度接近 1 時的強光收縮環與白金核心爆閃（1 draw call） */
function createPeakImplosionMesh(u: UltShowUniforms): Mesh {
  const geo = new PlaneGeometry(1, 1);
  const mat = new ShaderMaterial({
    name: 'UltChargePeakImplosion',
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      uniform float uImplode;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(0.0, 2.2, 0.0, 1.0);
        float sz = mix(11.5, 2.2, smoothstep(0.0, 0.78, uImplode)) + smoothstep(0.78, 1.0, uImplode) * 7.5;
        mv.xy += position.xy * sz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha, uImplode;
      uniform vec3 uPrimary, uSecondary, uHotCore;
      varying vec2 vUv;
      void main() {
        if (uImplode < 0.01) discard;
        vec2 q = vUv * 2.0 - 1.0;
        float r = length(q);
        if (r > 1.0) discard;
        // 外環急速向中心收縮，最後 20% 化作十字星芒強光爆閃
        float ringR = mix(0.86, 0.08, smoothstep(0.0, 0.80, uImplode));
        float ring = exp(-pow((r - ringR) / 0.07, 2.0)) * (1.0 - smoothstep(0.78, 0.98, uImplode));
        float burst = smoothstep(0.72, 1.0, uImplode);
        float star = exp(-abs(q.x) * 14.0) * exp(-abs(q.y) * 2.2) + exp(-abs(q.y) * 14.0) * exp(-abs(q.x) * 2.2);
        float core = exp(-r * r * mix(18.0, 5.5, burst)) * (0.45 + burst * 1.85);
        vec3 col = mix(uSecondary, uPrimary, 0.5) * ring * 1.8 + mix(uPrimary, uHotCore, 0.78) * (core + star * burst * 1.45);
        col = (vec3(1.0) - exp(-col * 1.3)) * 2.2;
        float a = clamp((ring + core + star * burst) * uAlpha * smoothstep(0.0, 0.15, uImplode), 0.0, 1.0);
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'ult-charge-implosion';
  m.frustumCulled = false;
  m.renderOrder = 8;
  return m;
}

/**
 * 大招「星劍焚界」儲能魔法陣與能量匯聚特效：
 * - 參考 00GameDevs `arcane-matrix`、`astral-gate`、`astral-convergence`、`sacred-relic-descent`；
 * - 腳下三層逆向旋轉巨型魔法陣（半徑 8.6 / 6.4 / 4.2 m）＋天上 24 m 倒轉星界大陣（半徑 13 m）；
 * - 6 根通天符文光柱、24 條螺旋匯聚光帶、220 粒星芒能量粒子、44 塊浮起碎石、滿能強光收縮；
 * - 由外部在慢動作期間以真實時間 `update(realDt)` 驅動，確保主角與儲能特效維持原速；
 * - 全層預建構、零新增燈、每幀零配置、支援 `prewarm()` 零首次卡頓。
 */
export class UltChargeShow {
  readonly group = new Group();
  private readonly u: UltShowUniforms;
  private readonly meshes: Mesh[] = [];
  private readonly densityItems: InstancedDensityItem[] = [];
  private active = false;
  private stopping = false;
  private stopAge = 0;
  private elapsed = 0;
  private progress = 0;

  constructor() {
    this.group.name = 'ultChargeShow';
    this.group.visible = false;
    this.u = {
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uAlpha: { value: 0 },
      uImplode: { value: 0 },
      uPrimary: { value: new Color('#ffd268') },
      uSecondary: { value: new Color('#b84dff') },
      uHotCore: { value: new Color('#fff8e6') },
    };

    const sigilOuter = createSigilMesh(this.u, 0, 8.6, 0.09, false, 'ult-sigil-ground-outer');
    const sigilMid = createSigilMesh(this.u, 1, 6.4, 0.58, false, 'ult-sigil-ground-mid');
    const sigilInner = createSigilMesh(this.u, 2, 4.2, 1.12, false, 'ult-sigil-ground-inner');
    const sigilSky = createSigilMesh(this.u, 3, 13.0, 24.0, true, 'ult-sigil-sky-inverted');
    const pillars = createSkyPillarsMesh(this.u, 6);
    const ribbons = createConvergenceRibbons(this.u, 24);
    const particles = createConvergenceParticles(this.u, 220);
    const debris = createFloatingDebris(this.u, 44);
    const implosion = createPeakImplosionMesh(this.u);

    this.meshes.push(
      sigilOuter, sigilMid, sigilInner, sigilSky,
      pillars, ribbons.mesh, particles.mesh, debris.mesh, implosion,
    );
    this.densityItems.push(
      { geo: ribbons.geo, maxCount: 24 },
      { geo: particles.geo, maxCount: 220 },
      { geo: debris.geo, maxCount: 44 },
    );
    for (const m of this.meshes) this.group.add(m);
  }

  /** 開始於施法者腳下座標播放大招儲能魔法陣與能量匯聚 */
  start(casterPos: Vector3): void {
    this.group.position.copy(casterPos);
    this.active = true;
    this.stopping = false;
    this.stopAge = 0;
    this.elapsed = 0;
    this.progress = 0;
    this.group.visible = true;
    this.syncUniforms();
  }

  /** 更新錨點位置（主角浮空或水平微移時可選同步腳下座標） */
  setPosition(casterPos: Vector3): void {
    this.group.position.copy(casterPos);
  }

  /** 設定儲能進度（0..1），進度靠近 1 時觸發強光收縮 */
  setProgress(p: number): void {
    this.progress = Math.max(0, Math.min(1, p));
    if (this.active) this.syncUniforms();
  }

  /** 以真實時間 realDt 推進特效（慢動作期間照常速度旋轉與匯聚） */
  update(realDt: number): void {
    if (!this.active || realDt <= 0) return;
    this.elapsed += realDt;
    if (this.stopping) {
      this.stopAge += realDt;
      if (this.stopAge >= STOP_FADE_SEC) {
        this.reset();
        return;
      }
    }
    this.syncUniforms();
  }

  /** 決定性跳轉至指定時間與進度（預熱與截圖除錯用） */
  seek(t: number, progress?: number): void {
    this.elapsed = Math.max(0, t);
    if (progress !== undefined) this.progress = Math.max(0, Math.min(1, progress));
    this.syncUniforms();
  }

  /** 平滑結束儲能展示（0.35 s 淡出，不硬切） */
  stop(): void {
    if (!this.active || this.stopping) return;
    this.stopping = true;
    this.stopAge = 0;
  }

  /** 立即重置並隱藏 */
  reset(): void {
    this.active = false;
    this.stopping = false;
    this.stopAge = 0;
    this.elapsed = 0;
    this.progress = 0;
    this.group.visible = false;
    this.u.uAlpha.value = 0;
    this.u.uProgress.value = 0;
    this.u.uImplode.value = 0;
  }

  /** 依畫質調整實例化粒子、光帶與浮起碎石數量（不重建幾何） */
  applyQuality(level: QualityLevel): void {
    const scale = QUALITY_DENSITY[level];
    for (const item of this.densityItems) {
      item.geo.instanceCount = Math.max(4, Math.round(item.maxCount * scale));
    }
  }

  /** 開局預熱全部 9 層材質，消除首次開大招編譯卡頓 */
  prewarm(renderer: WebGLRenderer, camera: Camera, scene?: Scene): void {
    const scratch = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const renderRoot = scene ?? this.group;
    try {
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(scratch);
      renderer.autoClear = true;
      this.start(new Vector3(0, 0, -6));
      for (const p of [0.45, 0.96]) {
        this.seek(p * 1.4, p);
        this.group.updateWorldMatrix(true, true);
        renderer.compile(this.group, camera, scene);
        renderer.render(renderRoot, camera);
      }
    } finally {
      this.reset();
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      renderer.xr.enabled = prevXr;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      scratch.dispose();
    }
  }

  getActiveDrawCalls(): number {
    return this.group.visible ? this.meshes.length : 0;
  }

  dispose(): void {
    this.reset();
    for (const m of this.meshes) {
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
    }
    this.meshes.length = 0;
    this.group.removeFromParent();
    this.group.clear();
  }

  private syncUniforms(): void {
    const fadeIn = Math.min(1, this.progress / 0.12 + this.elapsed / 0.18);
    const fadeOut = this.stopping ? Math.max(0, 1 - this.stopAge / STOP_FADE_SEC) : 1;
    // 進度 0.82..1.0 觸發強光收縮（p = 1 達到峰值）
    const implode = Math.max(0, Math.min(1, (this.progress - 0.82) / 0.18));
    this.u.uTime.value = this.elapsed;
    this.u.uProgress.value = this.progress;
    this.u.uAlpha.value = fadeIn * fadeOut;
    this.u.uImplode.value = implode;
  }
}
