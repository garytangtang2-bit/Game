import {
  BoxGeometry, Color, CylinderGeometry, Group, InstancedBufferAttribute, InstancedMesh,
  Matrix4, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import {
  createLightningDomeCoreMaterial, createLightningDomeMaterial, createSkyPillarMaterial,
} from './LightningImpactShaders';

interface PulseSlot {
  active: boolean;
  pos: Vector3;
  age: number;
  duration: number;
  startR: number;
  endR: number;
  height: number;
}

const MAX_IMPACTS = 6;
const UP = new Vector3(0, 1, 0);

/**
 * 落點由天而降的 2 m 粗閃電柱物件池（1 draw call InstancedMesh，零每幀 GC）。
 */
export class SkyLightningPillarPool {
  readonly mesh: InstancedMesh;
  private readonly mat = createSkyPillarMaterial();
  private readonly alphas = new Float32Array(MAX_IMPACTS);
  private readonly alphaAttr: InstancedBufferAttribute;
  private readonly slots: PulseSlot[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor() {
    const geo = new CylinderGeometry(0.95, 1.12, 1, 12, 6, true);
    geo.translate(0, 0.5, 0);
    this.alphaAttr = new InstancedBufferAttribute(this.alphas, 1);
    geo.setAttribute('aAlpha', this.alphaAttr);
    this.mesh = new InstancedMesh(geo, this.mat, MAX_IMPACTS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    for (let i = 0; i < MAX_IMPACTS; i++) {
      this.slots.push({ active: false, pos: new Vector3(), age: 0, duration: 0.26, startR: 1.15, endR: 0.55, height: 34 });
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** 在落點生成一條 2.2 m 闊、高 34 m 的天降雷柱（預設 0.26 秒） */
  spawn(x: number, y: number, z: number, width = 2.2, duration = 0.26): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_IMPACTS;
    s.active = true;
    s.pos.set(x, y - 0.15, z);
    s.age = 0;
    s.duration = duration;
    s.startR = width * 0.56;
    s.endR = width * 0.26;
    s.height = 34;
  }

  update(dt: number, elapsed: number): void {
    this.mat.uniforms['uTime']!.value = elapsed;
    let dirty = false;
    for (let i = 0; i < MAX_IMPACTS; i++) {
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
      const r = s.startR * (1 - p * 0.45) + s.endR * p * 0.45;
      this.quat.setFromAxisAngle(UP, elapsed * 14.0 + i * 1.7);
      this.sc.set(r, s.height, r);
      this.m4.compose(s.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);
      this.alphas[i] = Math.pow(1 - p, 0.72) * 1.25;
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_IMPACTS; i++) {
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

/**
 * 雷龍落點紫白半球爆閃池（外層清晰紫電邊緣殼＋內層緊湊白紫核心 = 2 draw calls，零每幀 GC）：
 * 快速擴張至 8.8 m 半徑，保持銳利邊界與清晰核心，不再白霧化畫面。
 */
export class LightningDomePool {
  readonly group = new Group();
  readonly mesh: InstancedMesh;
  private readonly coreMesh: InstancedMesh;
  private readonly mat = createLightningDomeMaterial();
  private readonly coreMat = createLightningDomeCoreMaterial();
  private readonly alphas = new Float32Array(MAX_IMPACTS);
  private readonly coreAlphas = new Float32Array(MAX_IMPACTS);
  private readonly alphaAttr: InstancedBufferAttribute;
  private readonly coreAlphaAttr: InstancedBufferAttribute;
  private readonly slots: PulseSlot[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor() {
    const geo = new SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.5);
    this.alphaAttr = new InstancedBufferAttribute(this.alphas, 1);
    geo.setAttribute('aAlpha', this.alphaAttr);
    this.mesh = new InstancedMesh(geo, this.mat, MAX_IMPACTS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;

    const coreGeo = new SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
    this.coreAlphaAttr = new InstancedBufferAttribute(this.coreAlphas, 1);
    coreGeo.setAttribute('aAlpha', this.coreAlphaAttr);
    this.coreMesh = new InstancedMesh(coreGeo, this.coreMat, MAX_IMPACTS);
    this.coreMesh.frustumCulled = false;
    this.coreMesh.renderOrder = 9;
    this.group.add(this.mesh, this.coreMesh);

    for (let i = 0; i < MAX_IMPACTS; i++) {
      this.slots.push({ active: false, pos: new Vector3(), age: 0, duration: 0.42, startR: 1.8, endR: 8.8, height: 1 });
      this.mesh.setMatrixAt(i, this.zero);
      this.coreMesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.coreMesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x: number, y: number, z: number, endRadius = 8.8, duration = 0.42): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_IMPACTS;
    s.active = true;
    s.pos.set(x, y - 0.1, z);
    s.age = 0;
    s.duration = duration;
    s.startR = 1.8;
    s.endR = endRadius;
    s.height = 1;
  }

  update(dt: number, elapsed: number): void {
    this.mat.uniforms['uTime']!.value = elapsed;
    this.coreMat.uniforms['uTime']!.value = elapsed;
    let dirty = false;
    for (let i = 0; i < MAX_IMPACTS; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.duration) {
        s.active = false;
        this.alphas[i] = 0;
        this.coreAlphas[i] = 0;
        this.mesh.setMatrixAt(i, this.zero);
        this.coreMesh.setMatrixAt(i, this.zero);
        continue;
      }
      const p = s.age / s.duration;
      const easeOut = 1 - Math.pow(1 - p, 2.8);
      const r = s.startR + (s.endR - s.startR) * easeOut;
      this.quat.setFromAxisAngle(UP, elapsed * 3.5 + i);
      this.sc.set(r, r * 1.04, r);
      this.m4.compose(s.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);

      // 核心保持緊湊（外殼 34% 半徑）並更快收束，避免糊成一片白光
      const coreR = Math.max(0.8, r * (0.36 - p * 0.14));
      this.sc.set(coreR, coreR * 1.08, coreR);
      this.m4.compose(s.pos, this.quat, this.sc);
      this.coreMesh.setMatrixAt(i, this.m4);

      this.alphas[i] = Math.pow(1 - p, 1.1) * 0.96;
      this.coreAlphas[i] = Math.pow(Math.max(0, 1 - p * 1.65), 1.35) * 0.95;
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.coreMesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
      this.coreAlphaAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_IMPACTS; i++) {
      this.slots[i]!.active = false;
      this.alphas[i] = 0;
      this.coreAlphas[i] = 0;
      this.mesh.setMatrixAt(i, this.zero);
      this.coreMesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.coreMesh.instanceMatrix.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.coreAlphaAttr.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.coreMesh.geometry.dispose();
    this.mat.dispose();
    this.coreMat.dispose();
  }
}

interface BrickChunk {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  rotAxis: Vector3;
  rotAngle: number;
  rotSpeed: number;
  sx: number;
  sy: number;
  sz: number;
  age: number;
  life: number;
}

const MAX_CHUNKS = 72;

/**
 * 雷龍落點飛濺石塊與磚塊池（1 draw call InstancedMesh，零每幀 GC）：
 * 即使落於空曠石板路，亦能炸起大量帶紫電焦邊的碎石與石磚。
 */
export class LightningDebrisPool {
  readonly mesh: InstancedMesh;
  private readonly mat: MeshStandardMaterial;
  private readonly chunks: BrickChunk[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor() {
    const geo = new BoxGeometry(0.55, 0.34, 0.72);
    this.mat = new MeshStandardMaterial({
      color: '#6d5c78',
      emissive: '#5e24b8',
      emissiveIntensity: 0.55,
      roughness: 0.88,
      metalness: 0.06,
      flatShading: true,
    });
    this.mesh = new InstancedMesh(geo, this.mat, MAX_CHUNKS);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    const col = new Color();
    for (let i = 0; i < MAX_CHUNKS; i++) {
      this.chunks.push({
        active: false, pos: new Vector3(), vel: new Vector3(),
        rotAxis: new Vector3(1, 0, 0), rotAngle: 0, rotSpeed: 5,
        sx: 1, sy: 1, sz: 1, age: 0, life: 1.8,
      });
      this.mesh.setMatrixAt(i, this.zero);
      col.setHSL(0.75 + (i % 4) * 0.02, 0.20, 0.32 + (i % 4) * 0.06);
      this.mesh.setColorAt(i, col);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  spawnBurst(center: Vector3, count = 28): void {
    for (let k = 0; k < count; k++) {
      const c = this.chunks[this.cursor]!;
      this.cursor = (this.cursor + 1) % MAX_CHUNKS;
      const a = Math.random() * Math.PI * 2;
      const rad = 0.5 + Math.random() * 3.4;
      const hSpd = 4.5 + Math.random() * 10.5;
      c.active = true;
      c.pos.set(center.x + Math.cos(a) * rad, center.y + 0.3 + Math.random() * 0.8, center.z + Math.sin(a) * rad);
      c.vel.set(Math.cos(a) * hSpd, 7.2 + Math.random() * 10.2, Math.sin(a) * hSpd);
      c.rotAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      c.rotAngle = Math.random() * Math.PI * 2;
      c.rotSpeed = 4.5 + Math.random() * 9.0;
      const base = 0.55 + Math.random() * 1.05;
      c.sx = base * (0.8 + Math.random() * 0.5);
      c.sy = base * (0.65 + Math.random() * 0.55);
      c.sz = base * (0.8 + Math.random() * 0.5);
      c.age = 0;
      c.life = 1.6 + Math.random() * 1.1;
    }
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX_CHUNKS; i++) {
      const c = this.chunks[i]!;
      if (!c.active) continue;
      dirty = true;
      c.age += dt;
      if (c.age >= c.life) {
        c.active = false;
        this.mesh.setMatrixAt(i, this.zero);
        continue;
      }
      c.vel.y -= 23.0 * dt;
      c.pos.addScaledVector(c.vel, dt);
      const gy = sampleIslandHeight(c.pos.x, c.pos.z) + 0.18 * c.sy;
      if (c.pos.y < gy) {
        c.pos.y = gy;
        if (c.vel.y < -1.5) {
          c.vel.y = -c.vel.y * 0.36;
          c.vel.x *= 0.65;
          c.vel.z *= 0.65;
        } else {
          c.vel.set(c.vel.x * 0.82, 0, c.vel.z * 0.82);
        }
      }
      c.rotAngle += c.rotSpeed * dt;
      const p = c.age / c.life;
      const shrink = 1 - Math.max(0, (p - 0.68) / 0.32);
      this.quat.setFromAxisAngle(c.rotAxis, c.rotAngle);
      this.sc.set(c.sx * shrink, c.sy * shrink, c.sz * shrink);
      this.m4.compose(c.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    for (let i = 0; i < MAX_CHUNKS; i++) {
      this.chunks[i]!.active = false;
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
