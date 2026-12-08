import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, InstancedMesh, Matrix4, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import type { QualityLevel } from '../render/Quality';
import { islandEdgeRadius, sampleIslandHeight, stonePathFactor } from './islandGeo';
import type { PropExclusion } from './IslandProps';

const MAX_GRASS_CLUMPS = 18000;
const QUALITY_GRASS_COUNT: Readonly<Record<QualityLevel, number>> = {
  low: 4200,
  medium: 11500,
  high: 18000,
};

/** 建立一叢 3 片交叉草葉的輕量幾何（低矮草叢高 0.34 m，不遮擋懸崖與雲海視線） */
function createClumpGeometry(): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const angles = [0, Math.PI / 3, (Math.PI * 2) / 3];
  for (const a of angles) {
    const dx = Math.cos(a) * 0.13;
    const dz = Math.sin(a) * 0.13;
    const leanX = -Math.sin(a) * 0.05;
    const leanZ = Math.cos(a) * 0.05;
    pos.push(-dx, 0, -dz, dx, 0, dz, leanX, 0.34, leanZ);
    uv.push(0, 0, 1, 0, 0.5, 1);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Instanced 風吹草叢系統（1 個 draw call，中畫質 12,000 叢 = 36k 三角形）。
 */
export class GrassField {
  readonly mesh: InstancedMesh;
  private readonly material: ShaderMaterial;
  private readonly geometry: BufferGeometry;
  private readonly maxPlaced: number;

  constructor(exclusions: readonly PropExclusion[], sunDir: Vector3) {
    this.geometry = createClumpGeometry();
    this.material = new ShaderMaterial({
      name: 'WindGrass',
      side: DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDir.clone().normalize() },
        uColorRoot: { value: new Color('#2f591c') },
        uColorMid: { value: new Color('#5fa628') },
        uColorTip: { value: new Color('#d4c438') },
        uFogColor: { value: new Color('#b892d4') },
        uFogDensity: { value: 0.0011 },
      },
      vertexShader: /* glsl */ `
uniform float uTime;
varying float vTip;
varying float vTint;
varying vec3 vWorldPos;

void main() {
  vTip = uv.y;
  vec4 instPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  // 隨世界座標形成柔和風浪，僅草尖受風擺動
  float wave = sin(uTime * 2.1 + instPos.x * 0.16 + instPos.z * 0.12)
             + 0.45 * cos(uTime * 3.4 - instPos.x * 0.25 + instPos.z * 0.21);
  vec3 localPos = position;
  float bend = vTip * vTip * 0.16;
  localPos.x += wave * bend;
  localPos.z += wave * bend * 0.55;
  vTint = fract(sin(dot(instPos.xz, vec2(12.9898, 78.233))) * 43758.5453);

  vec4 wp = modelMatrix * instanceMatrix * vec4(localPos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uColorRoot;
uniform vec3 uColorMid;
uniform vec3 uColorTip;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying float vTip;
varying float vTint;
varying vec3 vWorldPos;

void main() {
  // 飽和橄欖草根 → 鮮翠中段 → 夕陽受光黃綠至金黃草尖
  vec3 col = mix(uColorRoot, uColorMid, smoothstep(0.0, 0.50, vTip));
  float tipMask = smoothstep(0.42, 1.0, vTip);
  col = mix(col, uColorTip, tipMask * (0.58 + 0.42 * vTint));
  // 夕陽暖金受光與逆光透射（強調暖黃綠草尖而不泛白）
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float sunBack = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 2.6);
  col += vec3(0.28, 0.26, 0.04) * sunBack * vTip + vec3(0.08, 0.07, 0.01) * tipMask * vTint;
  // 50 m 內不吃霧，確保近中景草地維持飽和綠金、不被紫霧染灰
  float d = max(0.0, length(vWorldPos - cameraPosition) - 50.0);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
  col = mix(col, uFogColor * 0.56, fogF * 0.45);
  gl_FragColor = vec4(col, 1.0);
}`,
    });

    this.mesh = new InstancedMesh(this.geometry, this.material, MAX_GRASS_CLUMPS);
    this.mesh.name = 'grassField';
    this.mesh.frustumCulled = false;

    const m = new Matrix4();
    const q = new Quaternion();
    const p = new Vector3();
    const sc = new Vector3();
    const up = new Vector3(0, 1, 0);
    let seed = 99173;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    let count = 0;
    for (let tries = 0; tries < MAX_GRASS_CLUMPS * 3 && count < MAX_GRASS_CLUMPS; tries++) {
      const angle = rand() * Math.PI * 2;
      const edge = islandEdgeRadius(angle);
      // 貼近石板走道外緣生長，但避開最外懸崖緣（frac <= 0.80）免擋住雲海
      const frac = Math.sqrt(0.025 + rand() * 0.62);
      const r = edge * frac;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      if (r < 4.4 || stonePathFactor(x, z) > 0.28) continue;
      let blocked = false;
      for (const e of exclusions) {
        if (Math.hypot(x - e.x, z - e.z) < e.radius + 0.5) { blocked = true; break; }
      }
      if (blocked) continue;
      const y = sampleIslandHeight(x, z);
      q.setFromAxisAngle(up, rand() * Math.PI * 2);
      const s = 0.68 + rand() * 0.72;
      p.set(x, y - 0.02, z);
      sc.set(s, s * (0.65 + rand() * 0.55), s);
      m.compose(p, q, sc);
      this.mesh.setMatrixAt(count++, m);
    }
    this.maxPlaced = count;
    this.mesh.count = Math.min(QUALITY_GRASS_COUNT.medium, this.maxPlaced);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  applyQuality(level: QualityLevel): void {
    this.mesh.count = Math.min(QUALITY_GRASS_COUNT[level], this.maxPlaced);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    (this.material.uniforms['uSunDir']?.value as Vector3 | undefined)?.copy(sunDir).normalize();
    (this.material.uniforms['uFogColor']?.value as Color | undefined)?.set(fogColor);
    if (this.material.uniforms['uFogDensity']) this.material.uniforms['uFogDensity'].value = fogDensity;
  }

  update(dt: number): void {
    const uTime = this.material.uniforms['uTime'];
    if (uTime) uTime.value = (uTime.value as number) + dt;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
