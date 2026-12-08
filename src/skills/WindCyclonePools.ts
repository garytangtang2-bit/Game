import {
  BoxGeometry, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial,
  PlaneGeometry, Quaternion, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { createWindTrackMaterial } from './WindCycloneShaders';

const UP = new Vector3(0, 1, 0);
const MAX_SWIRL_BITS = 160;

interface SwirlBit {
  active: boolean;
  center: Vector3;
  dir: Vector3;
  speed: number;
  angle: number;
  angVel: number;
  radius: number;
  height: number;
  riseSpeed: number;
  rotAxis: Vector3;
  rotAngle: number;
  rotSpeed: number;
  sx: number;
  sy: number;
  sz: number;
  age: number;
  life: number;
}

/**
 * 旋風夾雜旋轉物件池（單一 InstancedMesh = 1 draw call）：
 * 透過各實例比例與顏色混搭青綠樹葉、嫩草屑與灰褐小碎石，繞龍捲中心高速螺旋攀升並甩出。
 */
export class WindSwirlDebrisPool {
  readonly mesh: InstancedMesh;
  private readonly mat: MeshStandardMaterial;
  private readonly bits: SwirlBit[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly pos = new Vector3();
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor() {
    const geo = new BoxGeometry(1, 1, 1);
    this.mat = new MeshStandardMaterial({
      color: '#ffffff', roughness: 0.82, metalness: 0.04, flatShading: true,
    });
    this.mesh = new InstancedMesh(geo, this.mat, MAX_SWIRL_BITS);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    const col = new Color();
    for (let i = 0; i < MAX_SWIRL_BITS; i++) {
      const kind = i % 3; // 0 = 樹葉, 1 = 草屑, 2 = 小碎石
      if (kind === 0) col.setHSL(0.28 + (i % 5) * 0.02, 0.58, 0.38);
      else if (kind === 1) col.setHSL(0.24 + (i % 4) * 0.015, 0.68, 0.48);
      else col.setHSL(0.08 + (i % 3) * 0.015, 0.16, 0.42 + (i % 4) * 0.05);
      this.mesh.setColorAt(i, col);
      this.mesh.setMatrixAt(i, this.zero);
      this.bits.push({
        active: false, center: new Vector3(), dir: new Vector3(0, 0, -1), speed: 12,
        angle: 0, angVel: 14, radius: 1.5, height: 0.5, riseSpeed: 3.5,
        rotAxis: new Vector3(1, 0, 0), rotAngle: 0, rotSpeed: 10,
        sx: 0.25, sy: 0.06, sz: 0.14, age: 0, life: 0.9,
      });
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** 於旋風位置撒出一批旋轉樹葉、草屑與碎石 */
  spawnCluster(center: Vector3, dir: Vector3, travelSpeed: number, count = 5): void {
    for (let k = 0; k < count; k++) {
      const idx = this.cursor;
      const b = this.bits[idx]!;
      this.cursor = (this.cursor + 1) % MAX_SWIRL_BITS;
      const kind = idx % 3;
      b.active = true;
      b.center.copy(center);
      b.dir.copy(dir);
      b.speed = travelSpeed * (0.72 + Math.random() * 0.32);
      b.angle = Math.random() * Math.PI * 2;
      b.angVel = 12.0 + Math.random() * 9.0;
      b.radius = 0.65 + Math.random() * 1.95;
      b.height = 0.18 + Math.random() * 2.2;
      b.riseSpeed = 3.2 + Math.random() * 4.2;
      b.rotAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      b.rotAngle = Math.random() * Math.PI * 2;
      b.rotSpeed = 7.0 + Math.random() * 12.0;
      if (kind === 0) { b.sx = 0.34; b.sy = 0.04; b.sz = 0.18; }
      else if (kind === 1) { b.sx = 0.36; b.sy = 0.05; b.sz = 0.06; }
      else { const r = 0.14 + Math.random() * 0.14; b.sx = r; b.sy = r * 0.8; b.sz = r * 1.1; }
      b.age = 0;
      b.life = 0.65 + Math.random() * 0.55;
    }
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX_SWIRL_BITS; i++) {
      const b = this.bits[i]!;
      if (!b.active) continue;
      dirty = true;
      b.age += dt;
      if (b.age >= b.life) {
        b.active = false;
        this.mesh.setMatrixAt(i, this.zero);
        continue;
      }
      const p = b.age / b.life;
      b.center.addScaledVector(b.dir, b.speed * dt * (1 - p * 0.35));
      b.angle += b.angVel * dt;
      b.radius += dt * (1.2 + p * 1.8);
      b.height += b.riseSpeed * dt;
      b.rotAngle += b.rotSpeed * dt;
      const fade = 1 - Math.max(0, (p - 0.65) / 0.35);
      this.pos.set(
        b.center.x + Math.cos(b.angle) * b.radius,
        b.center.y + b.height,
        b.center.z + Math.sin(b.angle) * b.radius,
      );
      this.quat.setFromAxisAngle(b.rotAxis, b.rotAngle);
      this.sc.set(b.sx * fade, b.sy * fade, b.sz * fade);
      this.m4.compose(this.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    for (let i = 0; i < MAX_SWIRL_BITS; i++) {
      this.bits[i]!.active = false;
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

interface WindTrackSlot {
  active: boolean;
  pos: Vector3;
  yaw: number;
  width: number;
  length: number;
  age: number;
  duration: number;
}

const MAX_TRACKS = 44;

/**
 * 地面掃過風痕貼花池（單一 InstancedMesh = 1 draw call）：
 * 隨風刃旋風高速貼地推進留下青白色氣流掃痕，約 1.35 秒自然淡散。
 */
export class WindGroundTrailPool {
  readonly mesh: InstancedMesh;
  private readonly mat = createWindTrackMaterial();
  private readonly alphas = new Float32Array(MAX_TRACKS);
  private readonly alphaAttr: InstancedBufferAttribute;
  private readonly slots: WindTrackSlot[] = [];
  private cursor = 0;
  private readonly m4 = new Matrix4();
  private readonly zero = new Matrix4().makeScale(0, 0, 0);
  private readonly quat = new Quaternion();
  private readonly sc = new Vector3();

  constructor() {
    const geo = new PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.alphaAttr = new InstancedBufferAttribute(this.alphas, 1);
    geo.setAttribute('aAlpha', this.alphaAttr);
    this.mesh = new InstancedMesh(geo, this.mat, MAX_TRACKS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    for (let i = 0; i < MAX_TRACKS; i++) {
      this.slots.push({
        active: false, pos: new Vector3(), yaw: 0, width: 3.4, length: 4.8, age: 0, duration: 1.35,
      });
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x: number, z: number, yaw: number, width = 3.4, length = 5.0): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_TRACKS;
    s.active = true;
    s.pos.set(x, sampleIslandHeight(x, z) + 0.08, z);
    s.yaw = yaw;
    s.width = width;
    s.length = length;
    s.age = 0;
    s.duration = 1.35;
  }

  update(dt: number, elapsed: number): void {
    this.mat.uniforms['uTime']!.value = elapsed;
    let dirty = false;
    for (let i = 0; i < MAX_TRACKS; i++) {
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
      const expand = 0.78 + Math.min(1, p * 4.0) * 0.35;
      this.quat.setFromAxisAngle(UP, s.yaw);
      this.sc.set(s.width * expand, 1, s.length * (0.9 + p * 0.25));
      this.m4.compose(s.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);
      this.alphas[i] = Math.min(1, p * 9.0) * Math.pow(1 - p, 1.35);
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_TRACKS; i++) {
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
