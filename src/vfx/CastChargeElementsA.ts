import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage,
  FrontSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending,
  PlaneGeometry, ShaderMaterial,
} from 'three';
import { createSeededRng } from './CastChargeConfig';
import { makeSeededInstanced, type SharedChargeUniforms } from './CastChargeCoreLayers';

const FLAVOUR_NOISE = /* glsl */ `
const float PI = 3.14159265359;
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + 1.0), f.x), f.y);
}
float toonStep(float edge, float v) {
  float w = max(fwidth(v), 0.015);
  return smoothstep(edge - w, edge + w, v);
}
`;

/** 火元素：捲曲升騰火舌（14 股，3 階熱度色＋侵蝕邊緣，1 draw call） */
export function buildFireTonguesMesh(u: SharedChargeUniforms, count = 14): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(1, 1, 2, 10), count, 20113);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uCompress, uRadius;
      varying vec2 vUv;
      varying float vSeed, vFade;
      void main() {
        vUv = uv;
        vSeed = aSeed.z;
        float h = uv.y;
        float grow = smoothstep(0.05, 0.42, uProgress);
        float ang = aSeed.x * 6.2831853 + uTime * (1.1 + aSeed.w * 0.65) + h * (1.2 + aSeed.y * 0.8);
        float baseR = uRadius * (0.42 + aSeed.y * 0.48) * (1.0 - uCompress * 0.25);
        float curlR = baseR * (1.0 - h * 0.42) + sin(h * 5.2 - uTime * 6.5 + aSeed.z * 9.0) * 0.16 * h;
        float height = (0.95 + aSeed.w * 0.95) * grow * (0.65 + 0.5 * uProgress);
        vec3 center = vec3(cos(ang) * curlR, 0.04 + h * height, sin(ang) * curlR);
        vec3 tangent = vec3(-sin(ang), 0.0, cos(ang));
        float w = (0.22 + aSeed.z * 0.18) * pow(max(0.0, sin(h * 3.14159265)), 0.65) * grow;
        vec3 p = center + tangent * (uv.x - 0.5) * w * 2.0;
        vFade = grow * smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(0.72, 1.0, h));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: FLAVOUR_NOISE + /* glsl */ `
      uniform float uTime, uBeat, uAlpha;
      uniform vec3 uPrimary, uInlay, uHotCore, uDarkInk;
      varying vec2 vUv;
      varying float vSeed, vFade;
      void main() {
        float across = abs(vUv.x * 2.0 - 1.0);
        float n = noise2(vec2(vUv.x * 4.5 + vSeed * 11.0, vUv.y * 6.5 - uTime * 4.2));
        float shape = (1.0 - across) * 0.65 + n * 0.55 - vUv.y * 0.38;
        float alpha = smoothstep(0.18, 0.34, shape) * vFade * uAlpha;
        if (alpha < 0.008) discard;
        // 3 階熱度色：暗紅 → 熾橙 → 金白核心（VISUAL_STANDARD §4）
        float heat = clamp(shape * 0.85 + (1.0 - vUv.y) * 0.35 + uBeat * 0.2, 0.0, 1.0);
        vec3 c = mix(uDarkInk + uPrimary * 0.45, uPrimary * 1.15, toonStep(0.36, heat));
        c = mix(c, mix(uInlay, uHotCore, 0.45), toonStep(0.68, heat));
        gl_FragColor = vec4((1.0 - exp(-c * 1.45)) * 1.6, alpha * 0.92);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-fire-tongues';
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}

/** 火元素：升騰火星餘燼（64 顆螺旋火花，1 draw call） */
export function buildFireEmbersMesh(u: SharedChargeUniforms, count = 64): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(1, 1), count, 20441);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uRadius;
      varying vec2 vUv;
      varying float vFade, vHot;
      void main() {
        vUv = uv;
        float cyc = fract(uProgress * (1.4 + aSeed.w * 0.9) + aSeed.x);
        float ang = aSeed.y * 6.2831853 + cyc * (3.2 + aSeed.z * 2.5);
        float r = uRadius * (0.25 + aSeed.z * 0.85) * (1.0 - cyc * 0.35);
        vec3 p = vec3(cos(ang) * r, 0.06 + cyc * (1.8 + aSeed.w * 1.9), sin(ang) * r);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float sz = (0.04 + aSeed.w * 0.055) * sin(cyc * 3.14159265);
        mv.xy += position.xy * vec2(0.7, 1.8) * sz * length(modelViewMatrix[0].xyz);
        vHot = 1.0 - cyc * 0.65;
        vFade = smoothstep(0.04, 0.2, uProgress) * sin(cyc * 3.14159265);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vUv;
      varying float vFade, vHot;
      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        float a = exp(-dot(q, q) * 5.2) * vFade * uAlpha;
        if (a < 0.005) discard;
        vec3 c = mix(uPrimary, mix(uInlay, uHotCore, 0.6), vHot);
        gl_FragColor = vec4((1.0 - exp(-c * 1.6)) * 1.7, a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-fire-embers';
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

/** 建立單根六角晶柱幾何（供冰晶生長 InstancedBufferGeometry 使用） */
function createHexCrystalBase(): BufferGeometry {
  const pts: number[] = [];
  const norms: number[] = [];
  const sides = 6;
  const rMid = 0.14;
  const yMid = 0.42;
  const yTip = 1.0;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const x0 = Math.cos(a0) * rMid; const z0 = Math.sin(a0) * rMid;
    const x1 = Math.cos(a1) * rMid; const z1 = Math.sin(a1) * rMid;
    const nx = Math.cos((a0 + a1) * 0.5); const nz = Math.sin((a0 + a1) * 0.5);
    // 下半柱體
    pts.push(x0 * 0.85, 0, z0 * 0.85, x1 * 0.85, 0, z1 * 0.85, x1, yMid, z1);
    pts.push(x0 * 0.85, 0, z0 * 0.85, x1, yMid, z1, x0, yMid, z0);
    for (let k = 0; k < 6; k++) norms.push(nx, 0.1, nz);
    // 上半尖錐
    pts.push(x0, yMid, z0, x1, yMid, z1, 0, yTip, 0);
    for (let k = 0; k < 3; k++) norms.push(nx * 0.85, 0.52, nz * 0.85);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pts), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(norms), 3));
  return g;
}

/** 冰元素：沿法陣生長的立體霜晶簇（16 根，切面高光＋內部晶裂紋，1 draw call） */
export function buildIceCrystalsMesh(u: SharedChargeUniforms, count = 16): Mesh {
  const base = createHexCrystalBase();
  const geo = new InstancedBufferGeometry();
  for (const [k, attr] of Object.entries(base.attributes)) geo.setAttribute(k, attr.clone());
  base.dispose();
  const rng = createSeededRng(30217);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = (i + rng() * 0.45) / count;
    seeds[i * 4 + 1] = rng();
    seeds[i * 4 + 2] = rng();
    seeds[i * 4 + 3] = rng();
  }
  geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = count;

  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uProgress, uCompress, uRadius;
      varying vec3 vN, vV, vLocal;
      varying float vFade;
      void main() {
        float delay = aSeed.x * 0.42;
        float grow = smoothstep(delay, min(0.95, delay + 0.34), uProgress);
        float pop = 1.0 - pow(1.0 - grow, 3.0);
        float ang = aSeed.x * 6.2831853;
        float rad = uRadius * (0.48 + aSeed.y * 0.46) * (1.0 - uCompress * 0.14);
        float h = (0.42 + aSeed.z * 0.72) * pop;
        float w = (0.65 + aSeed.w * 0.65) * pop;
        float tilt = 0.22 + aSeed.y * 0.42;
        vec3 p = position * vec3(w, h, w);
        // 向外微傾的霜晶角度
        float c = cos(tilt), s = sin(tilt);
        p = vec3(p.x * c + p.y * s, -p.x * s + p.y * c, p.z);
        float ca = cos(ang), sa = sin(ang);
        vec3 worldP = vec3(p.x * ca - p.z * sa + ca * rad, p.y, p.x * sa + p.z * ca + sa * rad);
        vec3 n = vec3(normal.x * c + normal.y * s, -normal.x * s + normal.y * c, normal.z);
        n = vec3(n.x * ca - n.z * sa, n.y, n.x * sa + n.z * ca);
        vec4 mv = modelViewMatrix * vec4(worldP, 1.0);
        vLocal = position;
        vN = normalize(normalMatrix * n);
        vV = -mv.xyz;
        vFade = grow;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: FLAVOUR_NOISE + /* glsl */ `
      uniform float uAlpha, uBeat;
      uniform vec3 uPrimary, uInlay, uHotCore, uDarkInk;
      varying vec3 vN, vV, vLocal;
      varying float vFade;
      void main() {
        if (vFade * uAlpha < 0.01) discard;
        vec3 n = normalize(vN);
        float lit = 0.28 + max(0.0, dot(n, normalize(vec3(-0.4, 0.85, 0.45)))) * 0.72;
        float rim = pow(1.0 - abs(dot(n, normalize(vV))), 2.2);
        float crack = 1.0 - smoothstep(0.03, 0.12, abs(sin(vLocal.y * 18.0 + vLocal.x * 24.0)));
        vec3 c = mix(uDarkInk + uPrimary * 0.45, uPrimary, toonStep(0.38, lit));
        c = mix(c, uInlay, toonStep(0.68, lit + rim * 0.45));
        c += uHotCore * (rim * 0.55 + crack * 0.35 + uBeat * 0.25);
        gl_FragColor = vec4((1.0 - exp(-c * 1.35)) * 1.4, vFade * uAlpha * 0.88);
      }
    `,
    transparent: true, depthWrite: false, blending: NormalBlending, side: FrontSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-ice-crystals';
  m.frustumCulled = false;
  m.renderOrder = 3;
  return m;
}

/** 冰元素：貼地寒霧翻湧（28 團漩渦冷霧，1 draw call） */
export function buildIceMistMesh(u: SharedChargeUniforms, count = 28): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(1, 1), count, 30559);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uRadius;
      varying vec2 vUv;
      varying float vSeed, vFade;
      void main() {
        vUv = uv;
        vSeed = aSeed.z;
        float cyc = fract(uProgress * 0.95 + aSeed.x);
        float ang = aSeed.y * 6.2831853 - uTime * (0.85 + aSeed.w * 0.5);
        float r = uRadius * (0.3 + aSeed.z * 0.75) * (1.0 - cyc * 0.35);
        vec3 p = vec3(cos(ang) * r, 0.14 + cyc * 0.55, sin(ang) * r);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float sz = (0.55 + aSeed.w * 0.55) * (0.5 + 0.5 * sin(cyc * 3.14159265));
        mv.xy += position.xy * vec2(1.3, 0.75) * sz * length(modelViewMatrix[0].xyz);
        vFade = smoothstep(0.05, 0.22, uProgress) * sin(cyc * 3.14159265);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: FLAVOUR_NOISE + /* glsl */ `
      uniform float uTime, uAlpha;
      uniform vec3 uPrimary, uInlay;
      varying vec2 vUv;
      varying float vSeed, vFade;
      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        float n = noise2(q * 2.8 + vec2(vSeed * 19.0, -uTime * 0.65));
        float d = length(q) + (n - 0.5) * 0.34;
        float a = (1.0 - smoothstep(0.45, 0.96, d)) * smoothstep(0.22, 0.58, n) * vFade * uAlpha * 0.42;
        if (a < 0.004) discard;
        vec3 c = mix(uPrimary * 0.72, uInlay, n * 0.65 + 0.25);
        gl_FragColor = vec4(c, a);
      }
    `,
    transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-ice-mist';
  m.frustumCulled = false;
  m.renderOrder = 2;
  return m;
}

/**
 * 雷元素：法陣與垂直符環間跳躍的分形閃電弧池（1 draw call）。
 * 完整移植 electric-magic-arrow-strike 的 fracture() 中點位移分形演算法與種子雜湊，
 * 每個時間片（每 55 ms）決定性重算折線與分叉，完全支援 seek(t)。
 */
export class ChargeLightningArcs {
  readonly mesh: Mesh;
  private readonly segs = 16;
  private readonly channels = 6;
  private readonly forks = 1;
  private readonly totalPaths: number;
  private readonly pts: Float32Array;
  private readonly posAttr: BufferAttribute;
  private readonly tanAttr: BufferAttribute;
  private readonly widthAttr: BufferAttribute;
  private readonly powerAttr: BufferAttribute;
  private lastTick = -1;

  constructor(u: SharedChargeUniforms) {
    this.totalPaths = this.channels * (this.forks + 1);
    this.pts = new Float32Array((this.segs + 1) * 3);
    const verts = this.totalPaths * (this.segs + 1) * 2;
    const indices: number[] = [];
    const uvs = new Float32Array(verts * 2);
    for (let p = 0; p < this.totalPaths; p++) {
      const base = p * (this.segs + 1) * 2;
      for (let i = 0; i <= this.segs; i++) {
        uvs[(base + i * 2) * 2] = i / this.segs;
        uvs[(base + i * 2) * 2 + 1] = -1;
        uvs[(base + i * 2 + 1) * 2] = i / this.segs;
        uvs[(base + i * 2 + 1) * 2 + 1] = 1;
      }
      for (let i = 0; i < this.segs; i++) {
        const a = base + i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const geo = new BufferGeometry();
    this.posAttr = new BufferAttribute(new Float32Array(verts * 3), 3).setUsage(DynamicDrawUsage);
    this.tanAttr = new BufferAttribute(new Float32Array(verts * 3), 3).setUsage(DynamicDrawUsage);
    this.widthAttr = new BufferAttribute(new Float32Array(verts), 1).setUsage(DynamicDrawUsage);
    this.powerAttr = new BufferAttribute(new Float32Array(verts), 1).setUsage(DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aTangent', this.tanAttr);
    geo.setAttribute('aWidth', this.widthAttr);
    geo.setAttribute('aPower', this.powerAttr);
    geo.setAttribute('uv', new BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const mat = new ShaderMaterial({
      uniforms: { ...u },
      vertexShader: /* glsl */ `
        attribute vec3 aTangent;
        attribute float aWidth, aPower;
        varying float vAcross, vPower;
        void main() {
          vAcross = uv.y;
          vPower = aPower;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec2 t2 = (modelViewMatrix * vec4(aTangent, 0.0)).xy;
          vec2 side = normalize(vec2(-t2.y, t2.x) + vec2(1e-5, 0.0));
          mv.xy += side * uv.y * aWidth * length(modelViewMatrix[0].xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uAlpha, uBeat;
        uniform vec3 uPrimary, uInlay, uHotCore;
        varying float vAcross, vPower;
        void main() {
          float q = abs(vAcross);
          float core = exp(-q * 7.5);
          float halo = pow(max(0.0, 1.0 - q), 2.8);
          float a = (core * 0.95 + halo * 0.38) * vPower * uAlpha;
          if (a < 0.005) discard;
          vec3 c = mix(uPrimary, uInlay, halo * 0.65);
          c = mix(c, uHotCore, clamp(core * 0.85 + uBeat * 0.2, 0.0, 0.96));
          gl_FragColor = vec4((1.0 - exp(-c * 1.7)) * 1.85, clamp(a, 0.0, 0.98));
        }
      `,
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
    });
    this.mesh = new Mesh(geo, mat);
    this.mesh.name = 'charge-lightning-arcs';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  /** 依目前時間與進度決定性更新分形閃電（每 55 ms 跳換一次，支援 seek） */
  sync(time: number, progress: number, radius: number, handY: number): void {
    const tick = Math.floor(time / 0.055);
    if (tick === this.lastTick) return;
    this.lastTick = tick;
    const n = this.segs;
    const hHash = (key: number, salt: number): number => {
      let x = (41207 ^ Math.imul(key + 1, 2654435761) ^ Math.imul(salt + 1, 2246822507)) >>> 0;
      x = Math.imul(x ^ (x >>> 16), 2146121005);
      x = Math.imul(x ^ (x >>> 15), 2221713035);
      return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
    };
    const fracture = (s: readonly [number, number, number], e: readonly [number, number, number], key: number, amp: number): void => {
      const p = this.pts;
      p[0] = s[0]; p[1] = s[1]; p[2] = s[2];
      p[n * 3] = e[0]; p[n * 3 + 1] = e[1]; p[n * 3 + 2] = e[2];
      for (let stride = n; stride > 1; stride >>= 1) {
        const half = stride >> 1;
        const a = amp * Math.pow(stride / n, 0.72);
        for (let i = half; i < n; i += stride) {
          for (let c = 0; c < 3; c++) {
            p[i * 3 + c] = (p[(i - half) * 3 + c]! + p[(i + half) * 3 + c]!) * 0.5 + (hHash(key, i * 3 + c) - 0.5) * 2 * a;
          }
        }
      }
    };
    const upload = (pathIdx: number, width: number, power: number): void => {
      const base = pathIdx * (n + 1) * 2;
      const p = this.pts;
      for (let i = 0; i <= n; i++) {
        const b = Math.max(0, i - 1) * 3;
        const a = Math.min(n, i + 1) * 3;
        const tx = p[a]! - p[b]!; const ty = p[a + 1]! - p[b + 1]!; const tz = p[a + 2]! - p[b + 2]!;
        const inv = 1 / (Math.hypot(tx, ty, tz) || 1);
        const w = width * (1 - (i / n) * 0.65);
        for (let side = 0; side < 2; side++) {
          const v = base + i * 2 + side;
          this.posAttr.setXYZ(v, p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
          this.tanAttr.setXYZ(v, tx * inv, ty * inv, tz * inv);
          this.widthAttr.setX(v, w);
          this.powerAttr.setX(v, power);
        }
      }
    };

    const strength = Math.min(1, progress / 0.16);
    for (let c = 0; c < this.channels; c++) {
      const key = c * 701 + tick * 47;
      const a0 = (c / this.channels) * Math.PI * 2 + hHash(key, 1) * 0.9;
      const a1 = a0 + 0.65 + hHash(key, 2) * 1.1;
      const r0 = radius * (0.45 + hHash(key, 3) * 0.45);
      const r1 = c % 2 === 0 ? 0.35 : radius * (0.55 + hHash(key, 4) * 0.3);
      const y0 = 0.08 + (c % 3) * 0.48;
      const y1 = c % 2 === 0 ? handY : y0 + 0.75 + hHash(key, 5) * 0.75;
      const sPt: [number, number, number] = [Math.cos(a0) * r0, y0, Math.sin(a0) * r0];
      const ePt: [number, number, number] = [Math.cos(a1) * r1, y1, Math.sin(a1) * r1];
      fracture(sPt, ePt, key, 0.34);
      const pwr = strength * (0.72 + hHash(key, 6) * 0.48);
      upload(c * 2, 0.095, pwr);
      const rootIdx = 4 + Math.floor(hHash(key, 7) * 8);
      const fStart: [number, number, number] = [this.pts[rootIdx * 3]!, this.pts[rootIdx * 3 + 1]!, this.pts[rootIdx * 3 + 2]!];
      const fa = hHash(key, 8) * Math.PI * 2;
      const fEnd: [number, number, number] = [fStart[0] + Math.cos(fa) * 0.65, fStart[1] + (hHash(key, 9) - 0.3) * 0.55, fStart[2] + Math.sin(fa) * 0.65];
      fracture(fStart, fEnd, key + 151, 0.18);
      upload(c * 2 + 1, 0.048, pwr * 0.58);
    }
    this.posAttr.needsUpdate = true;
    this.tanAttr.needsUpdate = true;
    this.widthAttr.needsUpdate = true;
    this.powerAttr.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}

/** 雷元素：環周電弧火花（44 道瞬閃電絲，1 draw call） */
export function buildLightningSparksMesh(u: SharedChargeUniforms, count = 44): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(1, 1), count, 41593);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uRadius;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vUv = uv;
        float stepT = floor(uTime * 16.0 + aSeed.x * 11.0);
        float ang = aSeed.y * 6.2831853 + stepT * 1.7;
        float r = uRadius * (0.35 + aSeed.z * 0.65);
        vec3 p = vec3(cos(ang) * r, 0.15 + aSeed.w * 2.1, sin(ang) * r);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float rot = aSeed.x * 6.283 + stepT * 2.3;
        mat2 m2 = mat2(cos(rot), -sin(rot), sin(rot), cos(rot));
        mv.xy += (m2 * (position.xy * vec2(0.032, 0.24 + aSeed.z * 0.22))) * length(modelViewMatrix[0].xyz);
        float flash = step(0.42, fract(sin(stepT * 12.989 + aSeed.x * 78.233) * 43758.5));
        vFade = smoothstep(0.04, 0.18, uProgress) * (0.35 + 0.65 * flash);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        float a = exp(-q.x * q.x * 14.0) * (1.0 - smoothstep(0.55, 1.0, abs(q.y))) * vFade * uAlpha;
        if (a < 0.006) discard;
        vec3 c = mix(uPrimary, mix(uInlay, uHotCore, 0.7), 1.0 - abs(q.x));
        gl_FragColor = vec4((1.0 - exp(-c * 1.8)) * 1.9, a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-lightning-sparks';
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}
