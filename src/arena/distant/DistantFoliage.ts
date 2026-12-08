import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../../render/Quality';

/** 單棵遠景松樹放置規格（綁定所屬浮空島浮沉參數，零漂移脫離） */
export interface DistantTreePlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly seed: number;
  readonly bobPhase: number;
  readonly bobAmp: number;
  readonly minQuality: QualityLevel;
}

export interface DistantFoliageHandle {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  readonly triangleCount: number;
  applyQuality(level: QualityLevel): void;
  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void;
  update(elapsed: number): void;
  dispose(): void;
}

const hashF = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * 承襲 pine-tree.js 的 assembleVegetation 幾何建構：
 * 以不透明針葉刷筆印章（kind=8 梳狀針葉裁切）＋錐形樹幹（kind=0）拼砌每棵遠景松樹，
 * 全部松樹依低／中／高畫質順序合併入單一 BufferGeometry（1 draw call，切換畫質只改 drawRange）。
 */
function buildPineGeometry(placements: readonly DistantTreePlacement[]): {
  geometry: BufferGeometry;
  vertexCounts: Record<QualityLevel, number>;
} {
  const low: DistantTreePlacement[] = [];
  const med: DistantTreePlacement[] = [];
  const high: DistantTreePlacement[] = [];
  for (const p of placements) {
    if (p.minQuality === 'low') low.push(p);
    else if (p.minQuality === 'medium') med.push(p);
    else high.push(p);
  }
  const ordered = [...low, ...med, ...high];

  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const brush: number[] = []; // kind, seed, shade, windWeight
  const root: number[] = [];  // plantRoot xz
  const bob: number[] = [];   // bobPhase, bobAmp

  const pushVert = (
    px: number, py: number, pz: number,
    nx: number, ny: number, nz: number,
    u: number, v: number,
    kind: number, seed: number, shade: number, windW: number,
    rx: number, rz: number, bPhase: number, bAmp: number,
  ): void => {
    pos.push(px, py, pz);
    norm.push(nx, ny, nz);
    uv.push(u, v);
    brush.push(kind, seed, shade, windW);
    root.push(rx, rz);
    bob.push(bPhase, bAmp);
  };

  const addTree = (t: DistantTreePlacement): void => {
    const s = t.scale;
    const h = 3.8 * s;

    // 1) 四面錐形樹幹（kind = 0，帶樹皮溝紋著色）
    const trunkR0 = 0.24 * s;
    const trunkR1 = 0.05 * s;
    for (let i = 0; i < 4; i++) {
      const a0 = (i / 4) * Math.PI * 2 + t.seed;
      const a1 = ((i + 1) / 4) * Math.PI * 2 + t.seed;
      const c0 = Math.cos(a0); const s0 = Math.sin(a0);
      const c1 = Math.cos(a1); const s1 = Math.sin(a1);
      const nx = (c0 + c1) * 0.5; const nz = (s0 + s1) * 0.5;
      const b0: [number, number, number] = [t.x + c0 * trunkR0, t.y - 0.35 * s, t.z + s0 * trunkR0];
      const b1: [number, number, number] = [t.x + c1 * trunkR0, t.y - 0.35 * s, t.z + s1 * trunkR0];
      const u0: [number, number, number] = [t.x + c0 * trunkR1, t.y + h * 0.92, t.z + s0 * trunkR1];
      const u1: [number, number, number] = [t.x + c1 * trunkR1, t.y + h * 0.92, t.z + s1 * trunkR1];
      const quad: readonly (readonly [readonly [number, number, number], number, number, number])[] = [
        [b0, i / 4, 0, 0],
        [b1, (i + 1) / 4, 0, 0],
        [u0, i / 4, 1, 0.35],
        [b1, (i + 1) / 4, 0, 0],
        [u1, (i + 1) / 4, 1, 0.35],
        [u0, i / 4, 1, 0.35],
      ];
      for (const [pt, uu, vv, ww] of quad) {
        pushVert(pt[0], pt[1], pt[2], nx, 0.15, nz, uu, vv, 0, t.seed, 0.5, ww, t.x, t.z, t.bobPhase, t.bobAmp);
      }
    }

    // 2) 4 層放射狀針葉枝叢印章（承襲 pine-tree.js stamp kind = 8）
    const corners: readonly (readonly [number, number])[] = [
      [-1, -1], [1, -1], [-1, 1],
      [1, -1], [1, 1], [-1, 1],
    ];
    for (let layer = 0; layer < 4; layer++) {
      const yFrac = 0.24 + layer * 0.21;
      const ly = t.y + h * yFrac;
      const spread = (1.18 - layer * 0.24) * s;
      const arms = layer < 3 ? 4 : 3;
      for (let arm = 0; arm < arms; arm++) {
        const n = t.seed * 73 + layer * 31 + arm * 13;
        const az = (arm / arms) * Math.PI * 2 + layer * 1.15 + hashF(n) * 0.35;
        const tilt = 0.72 + layer * 0.12;
        const wHalf = (0.58 - layer * 0.08) * s;
        const lHalf = (0.85 - layer * 0.12) * s;
        const cx = t.x + Math.cos(az) * spread * 0.45;
        const cz = t.z + Math.sin(az) * spread * 0.45;

        const ux = -Math.sin(az);
        const uz = Math.cos(az);
        const vx = Math.cos(az) * Math.sin(tilt);
        const vy = Math.cos(tilt);
        const vz = Math.sin(az) * Math.sin(tilt);
        const shade = 0.28 + layer * 0.18 + hashF(n + 5) * 0.24;
        const windW = yFrac * yFrac;
        const sd = hashF(n + 11);

        for (const [qx, qy] of corners) {
          const px = cx + ux * qx * wHalf + vx * (qy + 0.35) * lHalf;
          const py = ly + vy * (qy + 0.35) * lHalf;
          const pz = cz + uz * qx * wHalf + vz * (qy + 0.35) * lHalf;
          pushVert(
            px, py, pz,
            Math.cos(az) * 0.35, 0.88, Math.sin(az) * 0.35,
            (qx + 1) * 0.5, (qy + 1) * 0.5,
            8, sd, shade, windW, t.x, t.z, t.bobPhase, t.bobAmp,
          );
        }
      }
    }
  };

  let lowEnd = 0;
  let medEnd = 0;
  for (let i = 0; i < ordered.length; i++) {
    addTree(ordered[i]!);
    if (i === low.length - 1) lowEnd = pos.length / 3;
    if (i === low.length + med.length - 1) medEnd = pos.length / 3;
  }
  const highEnd = pos.length / 3;
  if (low.length === 0) lowEnd = 0;
  if (med.length === 0) medEnd = lowEnd;

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(norm), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('brushData', new BufferAttribute(new Float32Array(brush), 4));
  geometry.setAttribute('plantRoot', new BufferAttribute(new Float32Array(root), 2));
  geometry.setAttribute('aBob', new BufferAttribute(new Float32Array(bob), 2));
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) geometry.boundingSphere.radius += 2.0;

  return { geometry, vertexCounts: { low: lowEnd, medium: medEnd, high: highEnd } };
}

const PINE_VERT = /* glsl */ `
attribute vec4 brushData;
attribute vec2 plantRoot;
attribute vec2 aBob;

uniform float uTime;

varying vec2 vUv;
varying vec4 vBrush;
varying vec3 vWorldPos;
varying vec3 vNormalW;

// 承襲 pine-tree.js painterlyWindGLSL 的微風擺動函數
vec2 windAt(vec2 root, float phase) {
  float wave = sin(dot(root * 0.14, vec2(1.1, 0.7)) - uTime * 1.45);
  float gust = 0.5 + 0.5 * sin(dot(root * 0.14, vec2(0.48, -0.31)) - uTime * 0.63);
  float flutter = sin(uTime * 2.6 + phase + root.x * 0.35) * 0.03;
  return vec2(0.12 + wave * 0.11 + gust * 0.13, 0.035 + wave * 0.045 + flutter);
}

void main() {
  vUv = uv;
  vBrush = brushData;
  vec3 p = position;
  p.y += sin(uTime * 0.32 + aBob.x) * aBob.y;
  p.xz += windAt(plantRoot, plantRoot.x * 0.4 + plantRoot.y * 0.3) * brushData.w * 0.55;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PINE_FRAG = /* glsl */ `
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec2 vUv;
varying vec4 vBrush;
varying vec3 vWorldPos;
varying vec3 vNormalW;

void main() {
  float kind = vBrush.x;
  float seed = vBrush.y;
  float shade = vBrush.z;
  float x = vUv.x * 2.0 - 1.0;
  float h = vUv.y;

  vec3 base;
  float vein = 0.0;
  float leafEdge = 0.0;

  if (kind > 7.5) {
    // 承襲 pine-tree.js createVegetationMaterial（kind=8 梳狀針葉不透明裁切，零半透明排序）
    float reach = 0.88 * pow(max(0.001, 1.0 - h), 0.65) + 0.06;
    float side = abs(x);
    float row = fract((h - side * 0.26) * 5.5 + seed * 0.7);
    float needle = abs(row - 0.5);
    float needleWidth = 0.36 * (1.0 - side * 0.46);
    if (side > reach || (side > 0.075 && needle > needleWidth)) discard;
    vein = (1.0 - smoothstep(0.02, 0.12, needle)) * 0.42;
    leafEdge = smoothstep(0.60, 0.95, side / reach);
    base = mix(uPrimary, uAccent, smoothstep(0.55, 0.92, shade) * 0.62 + h * 0.14);
  } else {
    // 樹皮溝紋（承襲 pine-tree.js kind < 0.5）
    float around = vUv.x * 6.28318;
    float grooves = sin(around * 8.0 + sin(h * 12.0 + around * 2.0) * 0.6);
    float cracks = smoothstep(0.75, 0.96, grooves);
    base = uSecondary * (1.0 - cracks * 0.28);
  }

  vec3 N = normalize(vNormalW);
  vec3 S = normalize(uSunDir);
  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 1e-4);

  // 風格化夕陽兩階受光＋筆觸條紋＋逆光金邊
  float sunDot = dot(N, S) * 0.5 + 0.5;
  float band = smoothstep(0.42, 0.58, sunDot * 0.72 + shade * 0.34);
  float brush = step(0.64, sin(h * 10.0 + seed * 37.0 + x * 2.3));
  vec3 shadowTint = base * vec3(0.48, 0.44, 0.72);
  vec3 litTint = base * vec3(1.18, 0.94, 0.70);
  vec3 col = mix(shadowTint, litTint, band);
  col *= 1.0 + ((brush - 0.5) * 0.10 + vein * 0.16 + leafEdge * 0.12);

  // 夕陽暖金邊緣光與大氣透視融入天空色
  float sunFwd = pow(max(dot(-V, S), 0.0), 2.4);
  col += vec3(1.0, 0.80, 0.54) * leafEdge * sunFwd * 0.22;
  col *= 0.58;

  float d = max(0.0, camDist - 54.0);
  float haze = clamp((1.0 - exp(-uFogDensity * uFogDensity * d * d * 1.42)) * 0.80, 0.0, 0.86);
  vec3 skyCol = mix(mix(uFogColor, vec3(0.60, 0.48, 0.84), 0.36), vec3(0.99, 0.75, 0.70), sunFwd * 0.58) * 0.62;
  col = mix(col, skyCol, haze);

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

/** 建立遠景浮空島群共用的手繪松樹群（單一 draw call、不透明裁切＋風動＋畫質分級） */
export function createDistantFoliage(
  placements: readonly DistantTreePlacement[],
  sunDir: Vector3,
): DistantFoliageHandle {
  const { geometry, vertexCounts } = buildPineGeometry(placements);
  const material = new ShaderMaterial({
    name: 'DistantPainterlyPines',
    side: DoubleSide,
    transparent: false,
    depthWrite: true,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uPrimary: { value: new Color('#3f724c') },
      uSecondary: { value: new Color('#6d513e') },
      uAccent: { value: new Color('#9cb34c') },
      uSunDir: { value: sunDir.clone().normalize() },
      uFogColor: { value: new Color('#b98fd4') },
      uFogDensity: { value: 0.0020 },
    },
    vertexShader: PINE_VERT,
    fragmentShader: PINE_FRAG,
  });

  const mesh = new Mesh(geometry, material);
  mesh.name = 'distantPainterlyPines';
  mesh.castShadow = false;
  mesh.frustumCulled = true;

  const applyQuality = (level: QualityLevel): void => {
    geometry.setDrawRange(0, vertexCounts[level]);
  };
  applyQuality('medium');

  return {
    mesh,
    material,
    triangleCount: Math.floor(vertexCounts.medium / 3),
    applyQuality,
    setAtmosphere(dir: Vector3, fogColor: string, fogDensity: number): void {
      (material.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(dir).normalize();
      (material.uniforms['uFogColor']?.value as Color | undefined)?.set(fogColor);
      if (material.uniforms['uFogDensity']) material.uniforms['uFogDensity'].value = fogDensity;
    },
    update(elapsed: number): void {
      const u = material.uniforms['uTime'];
      if (u) u.value = elapsed;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
