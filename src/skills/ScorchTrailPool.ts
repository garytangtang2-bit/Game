import {
  Color, CylinderGeometry, DoubleSide, InstancedMesh, Matrix4, PlaneGeometry, Quaternion,
  ShaderMaterial, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import type { SparkParticlePool } from './VfxPools';

const SCORCH_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const SCORCH_FRAG = /* glsl */ `
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float edge = smoothstep(1.0, 0.32, r);
  float ember = exp(-r * 3.8) * 0.85;
  vec3 col = mix(vec3(0.08, 0.05, 0.04), vec3(1.6, 0.42, 0.06), ember);
  gl_FragColor = vec4(col, edge * 0.72);
}
`;

interface ScorchMark {
  active: boolean;
  pos: Vector3;
  yaw: number;
  radius: number;
  age: number;
  duration: number;
  flameTimer: number;
}

const MAX_MARKS = 48;
const EMBER_COL = new Color(1.9, 0.55, 0.1);
const CORE_COL = new Color(2.4, 1.6, 0.4);
const UP = new Vector3(0, 1, 0);

/**
 * 火龍捲經過草地留下的燒焦痕貼花池（1 draw call InstancedMesh）與 3 秒淡出小火苗。
 */
export class ScorchTrailPool {
  readonly mesh: InstancedMesh;
  private readonly marks: ScorchMark[] = [];
  private cursor = 0;
  private readonly mat = new Matrix4();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly scale = new Vector3();

  constructor(private readonly sparks: SparkParticlePool) {
    const geo = new PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const shader = new ShaderMaterial({
      vertexShader: SCORCH_VERT,
      fragmentShader: SCORCH_FRAG,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    this.mesh = new InstancedMesh(geo, shader, MAX_MARKS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;

    for (let i = 0; i < MAX_MARKS; i++) {
      this.marks.push({
        active: false, pos: new Vector3(), yaw: 0, radius: 2.2, age: 0, duration: 3.0, flameTimer: 0,
      });
      this.mesh.setMatrixAt(i, this.zeroMat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x: number, z: number, radius = 2.4): void {
    const m = this.marks[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_MARKS;
    m.active = true;
    m.pos.set(x, sampleIslandHeight(x, z) + 0.06, z);
    m.yaw = Math.random() * Math.PI * 2;
    m.radius = radius * (0.85 + Math.random() * 0.35);
    m.age = 0;
    m.duration = 3.0;
    m.flameTimer = 0;
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX_MARKS; i++) {
      const m = this.marks[i]!;
      if (!m.active) continue;
      dirty = true;
      m.age += dt;
      if (m.age >= m.duration) {
        m.active = false;
        this.mesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      const p = m.age / m.duration;
      const shrink = 1 - Math.max(0, (p - 0.55) / 0.45);
      const s = m.radius * (0.7 + Math.min(1, p * 6) * 0.3) * shrink;
      this.quat.setFromAxisAngle(UP, m.yaw);
      this.scale.set(s, 1, s);
      this.mat.compose(m.pos, this.quat, this.scale);
      this.mesh.setMatrixAt(i, this.mat);

      // 前 2.2 秒於焦痕上持續冒出小火苗粒子
      if (p < 0.75) {
        m.flameTimer -= dt;
        if (m.flameTimer <= 0) {
          m.flameTimer = 0.14 + Math.random() * 0.12;
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * m.radius * 0.38;
          this.sparks.spawn(
            m.pos.x + Math.cos(a) * r,
            m.pos.y + 0.08,
            m.pos.z + Math.sin(a) * r,
            (Math.random() - 0.5) * 0.6,
            1.6 + Math.random() * 1.4,
            (Math.random() - 0.5) * 0.6,
            Math.random() < 0.4 ? CORE_COL : EMBER_COL,
            0.35 + Math.random() * 0.25,
            0.45 + Math.random() * 0.3,
            -0.4,
            0.8,
          );
        }
      }
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    for (let i = 0; i < MAX_MARKS; i++) {
      this.marks[i]!.active = false;
      this.mesh.setMatrixAt(i, this.zeroMat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}

/** 預建開口龍捲錐體幾何（下窄上寬漏斗形），供火龍捲多層網格共用 */
export function buildTornadoConeGeo(
  topR: number, bottomR: number, height: number, radialSegs = 20, heightSegs = 12,
): CylinderGeometry {
  const geo = new CylinderGeometry(topR, bottomR, height, radialSegs, heightSegs, true);
  geo.translate(0, height * 0.5, 0);
  return geo;
}
