import {
  BufferAttribute, BufferGeometry, Color, DodecahedronGeometry, InstancedBufferAttribute,
  InstancedMesh, Matrix4, MeshStandardMaterial, NormalBlending, PlaneGeometry, Points,
  Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import {
  createCraterMaterial, createMeteorCircleMaterial, createShockwaveMaterial,
} from './MeteorShaders';

const SMOKE_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(1.8, -mv.z);
  gl_PointSize = clamp(aSize * (340.0 / dist), 4.0, 92.0);
}
`;

const SMOKE_FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  if (vAlpha <= 0.008) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float ang = atan(p.y, p.x);
  // 翻滾雲團邊緣而非均勻圓霧，加上上下明暗立體層次
  float r = length(p) + 0.12 * sin(ang * 4.0) + 0.07 * cos(ang * 7.0);
  if (r > 1.0) discard;
  float edge = smoothstep(1.0, 0.28, r);
  float shade = 0.72 + 0.36 * clamp(-p.y * 0.65 + 0.35, 0.0, 1.0);
  gl_FragColor = vec4(vColor * shade, edge * vAlpha);
}
`;

/** 隕石尾煙與撞地煙塵物件池（單一 Points，NormalBlending，1 draw call） */
export class MeteorSmokePool {
  readonly points: Points;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private cursor = 0;

  constructor(maxParticles = 360) {
    this.max = maxParticles;
    this.pos = new Float32Array(maxParticles * 3);
    this.vel = new Float32Array(maxParticles * 3);
    this.col = new Float32Array(maxParticles * 3);
    this.size = new Float32Array(maxParticles);
    this.alpha = new Float32Array(maxParticles);
    this.age = new Float32Array(maxParticles);
    this.life = new Float32Array(maxParticles);

    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new BufferAttribute(this.alpha, 1));
    const mat = new ShaderMaterial({
      vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG,
      transparent: true, depthWrite: false, blending: NormalBlending,
    });
    this.points = new Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  spawn(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    color: Color, sizeVal: number, lifeSec: number,
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col[i3] = color.r; this.col[i3 + 1] = color.g; this.col[i3 + 2] = color.b;
    this.size[i] = sizeVal;
    this.alpha[i] = 0.62;
    this.age[i] = 0;
    this.life[i] = Math.max(0.15, lifeSec);
  }

  update(dt: number): void {
    if (dt <= 0) return;
    let dirty = false;
    for (let i = 0; i < this.max; i++) {
      const lf = this.life[i]!;
      if (lf <= 0) continue;
      dirty = true;
      const a = this.age[i]! + dt;
      if (a >= lf) {
        this.life[i] = 0;
        this.alpha[i] = 0;
        continue;
      }
      this.age[i] = a;
      const i3 = i * 3;
      const drag = Math.max(0, 1 - dt * 1.4);
      this.vel[i3] = this.vel[i3]! * drag;
      this.vel[i3 + 1] = this.vel[i3 + 1]! * drag + 1.1 * dt;
      this.vel[i3 + 2] = this.vel[i3 + 2]! * drag;
      this.pos[i3] = this.pos[i3]! + this.vel[i3]! * dt;
      this.pos[i3 + 1] = this.pos[i3 + 1]! + this.vel[i3 + 1]! * dt;
      this.pos[i3 + 2] = this.pos[i3 + 2]! + this.vel[i3 + 2]! * dt;
      const p = a / lf;
      this.size[i] = this.size[i]! + dt * 1.95;
      this.alpha[i] = Math.min(1, p * 5) * (1 - p) * 0.72;
    }
    if (dirty) {
      const g = this.points.geometry;
      g.attributes['position']!.needsUpdate = true;
      g.attributes['aColor']!.needsUpdate = true;
      g.attributes['aSize']!.needsUpdate = true;
      g.attributes['aAlpha']!.needsUpdate = true;
    }
  }

  reset(): void {
    this.life.fill(0);
    this.alpha.fill(0);
    this.points.geometry.attributes['aAlpha']!.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as ShaderMaterial).dispose();
  }
}

interface RockChunk {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  rotAxis: Vector3;
  rotAngle: number;
  rotSpeed: number;
  size: number;
  age: number;
  life: number;
}

const MAX_ROCKS = 128;

/** 隕石撞地大量發光飛起碎石池（單一 InstancedMesh = 1 draw call，免 Rapier 負擔） */
export class MeteorRockDebrisPool {
  readonly mesh: InstancedMesh;
  private readonly mat: MeshStandardMaterial;
  private readonly rocks: RockChunk[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor() {
    const geo = new DodecahedronGeometry(0.32, 0);
    this.mat = new MeshStandardMaterial({
      color: '#3a2d28',
      emissive: '#6e1d06',
      emissiveIntensity: 0.34,
      roughness: 0.92,
      metalness: 0.04,
      flatShading: true,
    });
    this.mesh = new InstancedMesh(geo, this.mat, MAX_ROCKS);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    const col = new Color();
    for (let i = 0; i < MAX_ROCKS; i++) {
      this.rocks.push({
        active: false, pos: new Vector3(), vel: new Vector3(),
        rotAxis: new Vector3(1, 0, 0), rotAngle: 0, rotSpeed: 4, size: 1, age: 0, life: 2.2,
      });
      this.mesh.setMatrixAt(i, this.zero);
      // 焦黑火山岩與微帶暗紅餘燼的深色碎石（避免平色亮橙多邊形感）
      if (i % 4 === 0) col.setHSL(0.04 + (i % 3) * 0.012, 0.45, 0.24);
      else col.setHSL(0.05 + (i % 5) * 0.01, 0.16, 0.14 + (i % 4) * 0.035);
      this.mesh.setColorAt(i, col);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** 在撞擊點爆出 count 塊發光飛濺碎石 */
  spawnBurst(center: Vector3, count = 64): void {
    for (let k = 0; k < count; k++) {
      const r = this.rocks[this.cursor]!;
      this.cursor = (this.cursor + 1) % MAX_ROCKS;
      const ang = Math.random() * Math.PI * 2;
      const rad = 0.6 + Math.random() * 5.2;
      const hSpd = 6.2 + Math.random() * 14.5;
      r.active = true;
      r.pos.set(center.x + Math.cos(ang) * rad, center.y + 0.45 + Math.random() * 1.1, center.z + Math.sin(ang) * rad);
      r.vel.set(Math.cos(ang) * hSpd, 8.8 + Math.random() * 13.5, Math.sin(ang) * hSpd);
      r.rotAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      r.rotAngle = Math.random() * Math.PI * 2;
      r.rotSpeed = 3.5 + Math.random() * 9.0;
      r.size = 0.55 + Math.random() * 0.95;
      r.age = 0;
      r.life = 2.0 + Math.random() * 1.4;
    }
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX_ROCKS; i++) {
      const r = this.rocks[i]!;
      if (!r.active) continue;
      dirty = true;
      r.age += dt;
      if (r.age >= r.life) {
        r.active = false;
        this.mesh.setMatrixAt(i, this.zero);
        continue;
      }
      r.vel.y -= 24.0 * dt;
      r.pos.addScaledVector(r.vel, dt);
      const groundY = sampleIslandHeight(r.pos.x, r.pos.z) + 0.22 * r.size;
      if (r.pos.y < groundY) {
        r.pos.y = groundY;
        if (r.vel.y < -1.8) {
          r.vel.y = -r.vel.y * 0.34;
          r.vel.x *= 0.62;
          r.vel.z *= 0.62;
        } else {
          r.vel.set(r.vel.x * 0.8, 0, r.vel.z * 0.8);
        }
      }
      r.rotAngle += r.rotSpeed * dt;
      const p = r.age / r.life;
      const shrink = 1 - Math.max(0, (p - 0.65) / 0.35);
      const s = r.size * shrink;
      this.quat.setFromAxisAngle(r.rotAxis, r.rotAngle);
      this.sc.set(s, s * 0.78, s * 1.12);
      this.m4.compose(r.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    for (let i = 0; i < MAX_ROCKS; i++) {
      this.rocks[i]!.active = false;
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

interface FlatSlot {
  active: boolean;
  pos: Vector3;
  yaw: number;
  spinSpeed: number;
  startScale: number;
  endScale: number;
  age: number;
  duration: number;
  alphaPower: number;
}

const UP = new Vector3(0, 1, 0);

/**
 * 水平特效面片物件池（1 draw call InstancedMesh）：
 * 供隕石 6 m 上空旋轉法陣、擴散衝擊波光環與 5 秒焦黑熔岩裂紋大坑共用。
 */
export class MeteorFlatPool {
  readonly mesh: InstancedMesh;
  private readonly alphas: Float32Array;
  private readonly alphaAttr: InstancedBufferAttribute;
  private readonly slots: FlatSlot[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor(private readonly mat: ShaderMaterial, private readonly max: number, renderOrder: number) {
    const geo = new PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.alphas = new Float32Array(max);
    this.alphaAttr = new InstancedBufferAttribute(this.alphas, 1);
    geo.setAttribute('aAlpha', this.alphaAttr);
    this.mesh = new InstancedMesh(geo, mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    for (let i = 0; i < max; i++) {
      this.slots.push({
        active: false, pos: new Vector3(), yaw: 0, spinSpeed: 0,
        startScale: 1, endScale: 1, age: 0, duration: 1, alphaPower: 1,
      });
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(
    x: number, y: number, z: number, startDiameter: number, endDiameter: number,
    duration: number, spinSpeed = 0, alphaPower = 1.0,
  ): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % this.max;
    s.active = true;
    s.pos.set(x, y, z);
    s.yaw = Math.random() * Math.PI * 2;
    s.spinSpeed = spinSpeed;
    s.startScale = startDiameter;
    s.endScale = endDiameter;
    s.age = 0;
    s.duration = Math.max(0.1, duration);
    s.alphaPower = alphaPower;
  }

  update(dt: number, elapsed: number): void {
    if (this.mat.uniforms['uTime']) this.mat.uniforms['uTime']!.value = elapsed;
    let dirty = false;
    for (let i = 0; i < this.max; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.duration) {
        s.active = false;
        this.alphas[i] = 0;
        this.mesh.setMatrixAt(i, this.zero);
        continue;
      }
      const p = s.age / s.duration;
      const easeOut = 1 - Math.pow(1 - p, 2.4);
      const diam = s.startScale + (s.endScale - s.startScale) * easeOut;
      s.yaw += s.spinSpeed * dt;
      this.quat.setFromAxisAngle(UP, s.yaw);
      this.sc.set(diam, 1, diam);
      this.m4.compose(s.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);
      const fadeIn = Math.min(1, p * 7.5);
      const fadeOut = Math.pow(1 - p, s.alphaPower);
      this.alphas[i] = fadeIn * fadeOut;
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < this.max; i++) {
      this.slots[i]!.active = false;
      this.alphas[i] = 0;
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

export function createMeteorCirclePool(): MeteorFlatPool {
  return new MeteorFlatPool(createMeteorCircleMaterial(), 6, 5);
}

export function createMeteorShockwavePool(): MeteorFlatPool {
  return new MeteorFlatPool(createShockwaveMaterial(), 6, 6);
}

export function createMeteorCraterPool(): MeteorFlatPool {
  return new MeteorFlatPool(createCraterMaterial(), 6, 2);
}
