import {
  AdditiveBlending, DoubleSide, FrontSide, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry, type IUniform,
} from 'three';
import { createSeededRng } from './CastChargeConfig';

/** 共用蓄力 Uniform 介面（由 CastCharge 統一每幀同步，零額外配置） */
export interface SharedChargeUniforms {
  readonly uTime: IUniform<number>;
  readonly uProgress: IUniform<number>;
  readonly uBeat: IUniform<number>;
  readonly uCompress: IUniform<number>;
  readonly uRelease: IUniform<number>;
  readonly uReleaseAge: IUniform<number>;
  readonly uAlpha: IUniform<number>;
  readonly uElement: IUniform<number>;
  readonly uDetail: IUniform<number>;
  readonly uRadius: IUniform<number>;
  readonly uSuctionRadius: IUniform<number>;
  readonly uOrbRadius: IUniform<number>;
  readonly uHandOffset: IUniform<import('three').Vector3>;
  readonly uPrimary: IUniform<import('three').Color>;
  readonly uInlay: IUniform<import('three').Color>;
  readonly uHotCore: IUniform<import('three').Color>;
  readonly uDarkInk: IUniform<import('three').Color>;
}

const NOISE_GLSL = /* glsl */ `
const float PI = 3.14159265359;
const float TAU = 6.28318530718;
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hash31(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise21(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + 1.0), f.x), f.y);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}
`;

/** 1) 手心／法杖核心能量球（darkchain-orb-body 技法：不透明寫深度＋3D 噪聲湧動＋行進波輪廓＋抖色溶解） */
export function buildFocusOrbMesh(u: SharedChargeUniforms): Mesh {
  const geo = new SphereGeometry(1, 32, 20);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      uniform float uTime, uOrbRadius, uBeat;
      uniform vec3 uHandOffset;
      varying vec3 vLocal, vN, vV;
      void main() {
        vLocal = position;
        float warp = 1.0 + (0.09 + uBeat * 0.06) * sin(position.y * 6.5 + uTime * 5.2) * sin(position.x * 5.0 - position.z * 4.5);
        vec3 p = uHandOffset + position * uOrbRadius * warp;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: NOISE_GLSL + /* glsl */ `
      uniform float uTime, uBeat, uAlpha, uCompress;
      uniform vec3 uPrimary, uInlay, uHotCore, uDarkInk;
      varying vec3 vLocal, vN, vV;
      void main() {
        if (uAlpha < 0.01 || hash21(gl_FragCoord.xy) > uAlpha) discard;
        vec3 p = normalize(vLocal);
        float t = uTime;
        float turn = -t * 1.4;
        p.xz = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * p.xz;
        vec3 churn = vec3(sin(p.y * 3.2 + t * 2.6), sin(p.z * 2.9 - t * 2.1), cos(p.x * 3.4 + t * 2.3)) * 0.25;
        float field = noise3(p * 2.6 + churn + vec3(t * 0.28, t * 0.45, -t * 0.31));
        float fine = noise3(p * 5.2 - churn * 0.6 + vec3(3.1, t * 0.35, -t * 0.4));
        field += (fine - 0.5) * 0.10;
        float boundary = abs(field - 0.50);
        float aa = max(fwidth(field), 0.002);
        float edge = 1.0 - smoothstep(0.005, 0.018 + aa, boundary);
        float diff = exp(-boundary * 26.0);
        float facing = abs(dot(normalize(vN), normalize(vV)));
        float rim = pow(1.0 - facing, 2.2);
        vec3 base = mix(uDarkInk, uPrimary, 0.28 + diff * 0.65);
        vec3 col = base + uInlay * (edge * (0.9 + uBeat * 0.6) + rim * (0.65 + uCompress * 0.5));
        col = mix(col, uHotCore, clamp(pow(facing, 1.8) * (0.35 + uCompress * 0.45) + uBeat * 0.25, 0.0, 0.9));
        gl_FragColor = vec4((1.0 - exp(-col * 1.45)) * 1.55, 1.0);
      }
    `,
    transparent: false,
    depthWrite: true,
    side: FrontSide,
    toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-focus-orb';
  m.frustumCulled = false;
  m.renderOrder = 3;
  return m;
}

/** 2) 手心光暈日冕＋四芒星耀斑（同時支援普攻 0.08 s 手閃與釋放強閃，1 draw call） */
export function buildFocusCoronaMesh(u: SharedChargeUniforms): Mesh {
  const geo = new PlaneGeometry(2, 2);
  const mat = new ShaderMaterial({
    uniforms: { ...u, uAlpha: { value: 0 }, uFlashBoost: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform float uTime, uOrbRadius, uBeat, uFlashBoost;
      uniform vec3 uHandOffset;
      varying vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        float radius = max(0.28, uOrbRadius * (3.8 + uBeat * 0.85)) * (1.0 + uFlashBoost * 1.45);
        float spin = uTime * 1.65;
        mat2 r2 = mat2(cos(spin), -sin(spin), sin(spin), cos(spin));
        vec4 mv = modelViewMatrix * vec4(uHandOffset, 1.0);
        float sc = length(modelViewMatrix[0].xyz);
        mv.xy += (r2 * position.xy) * radius * sc;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: NOISE_GLSL + /* glsl */ `
      uniform float uTime, uBeat, uAlpha, uFlashBoost;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vUv;
      void main() {
        float r = length(vUv);
        if (r > 1.0 || uAlpha < 0.003) discard;
        vec2 q = abs(vUv);
        // 銳利四芒星耀斑（starblade-cataclysm 技法）＋ 柔光日冕環
        float star = pow(max(0.0, 1.0 - pow(q.x, 0.46) - pow(q.y, 0.46)), 0.42);
        float diag = pow(max(0.0, 1.0 - pow(abs(vUv.x + vUv.y) * 0.707, 0.5) - pow(abs(vUv.x - vUv.y) * 0.707, 0.5)), 0.55) * 0.45;
        float core = exp(-r * r * 18.0);
        float corona = exp(-pow((r - 0.42) / 0.16, 2.0)) * (0.45 + 0.55 * noise21(vUv * 4.2 + uTime * 1.8));
        float halo = exp(-r * r * 3.8) * (1.0 - smoothstep(0.68, 1.0, r));
        float a = (core * 0.95 + (star + diag) * (0.58 + uFlashBoost * 0.55) + corona * 0.48 + halo * 0.38) * uAlpha;
        if (a < 0.004) discard;
        vec3 tint = mix(uPrimary, uInlay, clamp(star + corona * 0.5, 0.0, 1.0));
        vec3 col = mix(tint, uHotCore, clamp(core * 0.85 + star * 0.5 + uBeat * 0.25 + uFlashBoost * 0.5, 0.0, 0.95));
        gl_FragColor = vec4((1.0 - exp(-col * (1.5 + uFlashBoost * 1.4))) * (1.55 + uFlashBoost * 0.9), clamp(a, 0.0, 0.98));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-focus-corona';
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

/** 輔助：將一般平面／條帶幾何包成帶 aSeed 的 InstancedBufferGeometry */
export function makeSeededInstanced(base: PlaneGeometry, count: number, seedVal: number): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.index = base.index ? base.index.clone() : null;
  for (const [k, attr] of Object.entries(base.attributes)) g.setAttribute(k, attr.clone());
  base.dispose();
  const rng = createSeededRng(seedVal);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = (i + rng() * 0.65) / count;
    seeds[i * 4 + 1] = rng();
    seeds[i * 4 + 2] = rng();
    seeds[i * 4 + 3] = rng();
  }
  g.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
  g.instanceCount = count;
  return g;
}

/** 3) 4–8 m 外螺旋內吸魔力光帶（darkchain inkTrail 技法：透視修正切線展開＋筆觸邊緣，1 draw call） */
export function buildInwardRibbonsMesh(u: SharedChargeUniforms, maxCount = 20): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(1, 1, 20, 1), maxCount, 71821);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uCompress, uSuctionRadius;
      uniform vec3 uHandOffset;
      varying vec2 vUv;
      varying float vSeed, vFade;

      vec3 ribbonPoint(float q, vec4 s) {
        float pull = 0.24 * q + 0.76 * q * q;
        float turns = mix(0.85, 1.75, s.z);
        float ang = s.x * 6.2831853 + 6.2831853 * (0.15 * q + (turns - 0.15) * q * q);
        float startR = uSuctionRadius * mix(0.68, 1.08, s.w);
        float r = mix(startR, 0.16, pull);
        float lat = (s.y * 2.0 - 1.0) * 0.62;
        float tilt = 0.22 + s.w * 0.30;
        float elev = lat * cos(tilt) + sqrt(max(0.0, 1.0 - lat * lat)) * sin(tilt) * sin(ang + s.z * 6.2831853);
        float side = sqrt(max(0.0, 1.0 - elev * elev));
        vec3 offset = vec3(cos(ang) * side * r, max(-uHandOffset.y + 0.12, elev * r * 0.72), sin(ang) * side * r);
        return uHandOffset + offset;
      }

      void main() {
        vUv = uv;
        vSeed = aSeed.z;
        // 每個光帶錯開起步與循環，確保整個蓄力期間持續從遠處捲入手心
        float headQ = fract(uProgress * (1.25 + uCompress * 0.35) + aSeed.x * 0.65);
        float span = mix(0.24, 0.36, aSeed.w);
        float q = clamp(headQ - (1.0 - uv.x) * span, 0.0, 1.0);
        vec3 pos = ribbonPoint(q, aSeed);
        vec3 ahead = ribbonPoint(min(1.0, q + 0.004), aSeed);
        vec3 behind = ribbonPoint(max(0.0, q - 0.004), aSeed);
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vec4 mvA = modelViewMatrix * vec4(ahead, 1.0);
        vec4 mvB = modelViewMatrix * vec4(behind, 1.0);
        vec3 vel = mvA.xyz - mvB.xyz;
        vec2 tan2 = normalize(vel.xy - mv.xy * (vel.z / min(mv.z, -0.05)) + vec2(1e-5, 0.0));
        float taper = pow(max(0.0, sin(uv.x * 3.14159265)), 0.72);
        float width = (0.065 + aSeed.w * 0.055) * taper * (1.0 + uCompress * 0.35);
        mv.xy += vec2(-tan2.y, tan2.x) * (uv.y - 0.5) * width * 2.0 * length(modelViewMatrix[0].xyz);
        vFade = smoothstep(0.02, 0.16, uProgress) * smoothstep(0.0, 0.15, headQ) * (1.0 - smoothstep(0.86, 1.0, headQ));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: NOISE_GLSL + /* glsl */ `
      uniform float uTime, uBeat, uAlpha;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vUv;
      varying float vSeed, vFade;
      void main() {
        float across = abs(vUv.y * 2.0 - 1.0);
        float grain = noise21(vec2(vUv.x * 14.0 - uTime * 3.5, vSeed * 29.0));
        float edge = (0.86 + grain * 0.14);
        float core = 1.0 - smoothstep(0.25, 0.72, across / edge);
        float halo = exp(-across * across * 3.2) * (1.0 - smoothstep(0.75, 1.0, across));
        float tip = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
        float a = (core * 0.85 + halo * 0.48) * tip * vFade * uAlpha;
        if (a < 0.004) discard;
        vec3 col = mix(uPrimary, uInlay, clamp(vUv.x * 0.65 + core * 0.45, 0.0, 1.0));
        col = mix(col, uHotCore, clamp(core * 0.55 * vUv.x + uBeat * 0.25, 0.0, 0.9));
        gl_FragColor = vec4((1.0 - exp(-col * 1.5)) * (1.45 + uBeat * 0.4), clamp(a, 0.0, 0.92));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-inward-ribbons';
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}

/** 4) 4–8 m 外向內匯聚星光粒子（astral-convergence + darkchain 速度拉伸星粒，1 draw call） */
export function buildInwardParticlesMesh(u: SharedChargeUniforms, maxCount = 160): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(1, 1), maxCount, 91457);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uCompress, uSuctionRadius;
      uniform vec3 uHandOffset;
      varying vec2 vUv;
      varying float vFade, vHot;
      void main() {
        vUv = uv;
        float speedMul = 1.35 + aSeed.w * 0.65 + uCompress * 0.6;
        float q = fract(uProgress * speedMul + aSeed.x);
        float ang = aSeed.y * 6.2831853 + (1.0 - q) * (2.6 + aSeed.z * 1.6);
        float startR = uSuctionRadius * mix(0.42, 1.05, aSeed.z);
        float r = mix(startR, 0.06, pow(q, 0.85));
        float h = (aSeed.w - 0.35) * 3.4 * (1.0 - q * 0.92);
        vec3 pos = uHandOffset + vec3(cos(ang) * r, max(-uHandOffset.y + 0.08, h), sin(ang) * r);
        float dr = -(startR - 0.06) * 0.85 * pow(max(q, 0.005), -0.15);
        vec3 vel = vec3(cos(ang) * dr + sin(ang) * r * 2.6, -(aSeed.w - 0.35) * 3.1, sin(ang) * dr - cos(ang) * r * 2.6);
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vec3 viewVel = (modelViewMatrix * vec4(vel, 0.0)).xyz;
        vec2 head = normalize(viewVel.xy - mv.xy * (viewVel.z / min(mv.z, -0.05)) + vec2(1e-5, 0.0));
        vec2 side = vec2(-head.y, head.x);
        // uProgress 可能 >1（普攻長按蓄力用持續增加嘅進度推動循環），尺寸同熱度只取 0..1
        float sz = (0.045 + aSeed.z * 0.075) * (0.75 + min(uProgress, 1.0) * 0.45);
        float streak = 1.5 + q * 2.4 + uCompress * 1.2;
        mv.xy += (side * position.x * 0.65 + head * position.y * streak) * sz * length(modelViewMatrix[0].xyz);
        vHot = pow(q, 2.2) * (0.5 + 0.5 * min(uProgress, 1.0));
        vFade = smoothstep(0.02, 0.14, uProgress) * smoothstep(0.0, 0.14, q) * (1.0 - smoothstep(0.86, 1.0, q));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha, uBeat;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vUv;
      varying float vFade, vHot;
      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        float d = abs(q.x) + abs(q.y);
        float core = 1.0 - smoothstep(0.25, 0.82, d);
        float halo = exp(-dot(q, q) * 3.8) * (1.0 - smoothstep(0.75, 1.0, length(q)));
        float a = (core * 0.92 + halo * 0.48) * vFade * uAlpha;
        if (a < 0.004) discard;
        vec3 col = mix(uPrimary, uInlay, clamp(0.35 + vHot * 0.65, 0.0, 1.0));
        col = mix(col, uHotCore, clamp(core * 0.72 + vHot * 0.35 + uBeat * 0.25, 0.0, 0.95));
        gl_FragColor = vec4((1.0 - exp(-col * 1.5)) * 1.55, clamp(a, 0.0, 0.95));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-inward-particles';
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}
