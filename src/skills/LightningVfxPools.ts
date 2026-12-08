import {
  BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedMesh,
  Matrix4, Mesh, PlaneGeometry, Quaternion, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import {
  createBranchRibbonMaterial, createChainBoltMaterial, createElectricDecalMaterial,
} from './LightningImpactShaders';

const MAX_BRANCH_SEGS = 240; // 最多同時 3 條龍 × 8–10 條分支 × 6–8 段
const B_VERTS = 4; // 每段一個面向鏡頭的 Billboard 四邊形（4 頂點、2 三角形）
const B_INDICES = 6;

/**
 * 雷龍身周游動閃電分支 Billboard 帶池（單一 Mesh = 1 draw call，零每幀 GC）：
 * 取代 1 px LineSegments，每段以面向鏡頭且具真實寬度的發光帶繪製。
 */
export class DragonBranchRibbons {
  readonly mesh: Mesh;
  private readonly positions = new Float32Array(MAX_BRANCH_SEGS * B_VERTS * 3);
  private readonly alphas = new Float32Array(MAX_BRANCH_SEGS * B_VERTS);
  private readonly mat = createBranchRibbonMaterial();
  private segCursor = 0;
  private readonly segDir = new Vector3();
  private readonly viewDir = new Vector3();
  private readonly right = new Vector3();

  constructor() {
    const uvs = new Float32Array(MAX_BRANCH_SEGS * B_VERTS * 2);
    const indices = new Uint16Array(MAX_BRANCH_SEGS * B_INDICES);
    for (let s = 0; s < MAX_BRANCH_SEGS; s++) {
      const vb = s * B_VERTS;
      const uo = vb * 2;
      uvs[uo] = 0; uvs[uo + 1] = 0; uvs[uo + 2] = 0; uvs[uo + 3] = 1;
      uvs[uo + 4] = 1; uvs[uo + 5] = 0; uvs[uo + 6] = 1; uvs[uo + 7] = 1;
      const io = s * B_INDICES;
      indices[io] = vb; indices[io + 1] = vb + 2; indices[io + 2] = vb + 1;
      indices[io + 3] = vb + 1; indices[io + 4] = vb + 2; indices[io + 5] = vb + 3;
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.positions, 3));
    geo.setAttribute('uv', new BufferAttribute(uvs, 2));
    geo.setAttribute('aAlpha', new BufferAttribute(this.alphas, 1));
    geo.setIndex(new BufferAttribute(indices, 1));
    this.mesh = new Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 8;
  }

  beginFrame(): void {
    this.segCursor = 0;
  }

  /**
   * 沿龍身生成一條跟隨游動的閃電分支（具真實寬度之 Billboard 帶）：
   * 使用決定性相位雜訊在時間槽內保持連貫，讓電弧呈現「跟住龍身游動」而非無序亂閃。
   */
  emitSwimmingBranch(
    origin: Vector3, dir: Vector3, length: number, baseWidth: number,
    segs: number, cameraPos: Vector3, seed: number, alpha: number,
  ): void {
    let px = origin.x; let py = origin.y; let pz = origin.z;
    const step = length / segs;
    for (let k = 1; k <= segs && this.segCursor < MAX_BRANCH_SEGS; k++) {
      const t0 = (k - 1) / segs;
      const t1 = k / segs;
      const ph = seed + k * 2.37;
      const jAmp = step * (0.42 + t1 * 0.45);
      const nx = px + dir.x * step + Math.sin(ph * 3.1) * jAmp;
      const ny = py + dir.y * step + Math.cos(ph * 2.7 + 1.1) * jAmp;
      const nz = pz + dir.z * step + Math.sin(ph * 4.3 + 2.4) * jAmp;
      const w0 = baseWidth * (1 - t0 * 0.72);
      const w1 = baseWidth * (1 - t1 * 0.78);
      this.pushBillboardSeg(px, py, pz, nx, ny, nz, w0, w1, alpha * (1 - t0 * 0.35), alpha * (1 - t1 * 0.55), cameraPos);
      px = nx; py = ny; pz = nz;
    }
  }

  private pushBillboardSeg(
    x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
    w0: number, w1: number, a0: number, a1: number, cam: Vector3,
  ): void {
    this.segDir.set(x1 - x0, y1 - y0, z1 - z0);
    if (this.segDir.lengthSq() < 1e-6) return;
    this.segDir.normalize();
    this.viewDir.set(cam.x - (x0 + x1) * 0.5, cam.y - (y0 + y1) * 0.5, cam.z - (z0 + z1) * 0.5).normalize();
    this.right.crossVectors(this.segDir, this.viewDir);
    if (this.right.lengthSq() < 1e-5) this.right.set(1, 0, 0);
    else this.right.normalize();

    const vb = this.segCursor * B_VERTS;
    const p = vb * 3;
    const rx = this.right.x; const ry = this.right.y; const rz = this.right.z;
    this.positions[p] = x0 - rx * w0; this.positions[p + 1] = y0 - ry * w0; this.positions[p + 2] = z0 - rz * w0;
    this.positions[p + 3] = x0 + rx * w0; this.positions[p + 4] = y0 + ry * w0; this.positions[p + 5] = z0 + rz * w0;
    this.positions[p + 6] = x1 - rx * w1; this.positions[p + 7] = y1 - ry * w1; this.positions[p + 8] = z1 - rz * w1;
    this.positions[p + 9] = x1 + rx * w1; this.positions[p + 10] = y1 + ry * w1; this.positions[p + 11] = z1 + rz * w1;
    this.alphas[vb] = a0; this.alphas[vb + 1] = a0;
    this.alphas[vb + 2] = a1; this.alphas[vb + 3] = a1;
    this.segCursor++;
  }

  endFrame(): void {
    const geo = this.mesh.geometry;
    geo.setDrawRange(0, this.segCursor * B_INDICES);
    this.mesh.visible = this.segCursor > 0;
    if (this.segCursor > 0) {
      geo.attributes['position']!.needsUpdate = true;
      geo.attributes['aAlpha']!.needsUpdate = true;
    }
  }

  reset(): void {
    this.segCursor = 0;
    this.mesh.geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

interface DecalSlot {
  active: boolean;
  pos: Vector3;
  yaw: number;
  radius: number;
  age: number;
  duration: number;
}

const MAX_DECALS = 8;
const UP = new Vector3(0, 1, 0);

/** 雷龍落點地面放射狀電紋貼花池（1 draw call InstancedMesh） */
export class ElectricDecalPool {
  readonly mesh: InstancedMesh;
  private readonly mat = createElectricDecalMaterial();
  private readonly alphas = new Float32Array(MAX_DECALS);
  private readonly alphaAttr: InstancedBufferAttribute;
  private readonly slots: DecalSlot[] = [];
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
    this.mesh = new InstancedMesh(geo, this.mat, MAX_DECALS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    for (let i = 0; i < MAX_DECALS; i++) {
      this.slots.push({ active: false, pos: new Vector3(), yaw: 0, radius: 7.5, age: 0, duration: 2.6 });
      this.mesh.setMatrixAt(i, this.zero);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x: number, z: number, diameter = 15.0): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_DECALS;
    s.active = true;
    s.pos.set(x, sampleIslandHeight(x, z) + 0.09, z);
    s.yaw = Math.random() * Math.PI * 2;
    s.radius = diameter;
    s.age = 0;
    s.duration = 3.4;
  }

  update(dt: number, elapsed: number): void {
    this.mat.uniforms['uTime']!.value = elapsed;
    let dirty = false;
    for (let i = 0; i < MAX_DECALS; i++) {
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
      const expand = 0.45 + Math.min(1, p * 8.0) * 0.55;
      const sc = s.radius * expand;
      this.quat.setFromAxisAngle(UP, s.yaw);
      this.sc.set(sc, 1, sc);
      this.m4.compose(s.pos, this.quat, this.sc);
      this.mesh.setMatrixAt(i, this.m4);
      this.alphas[i] = Math.pow(1 - p, 1.35) * 1.15;
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_DECALS; i++) {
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

interface ChainBoltSlot {
  active: boolean;
  start: Vector3;
  end: Vector3;
  age: number;
  duration: number;
}

const MAX_CHAINS = 12;
const CHAIN_SEGS = 6;
const TOTAL_CHAIN_SEGS = MAX_CHAINS * CHAIN_SEGS;
const VERTS_PER_SEG = 8; // 十字交叉雙片立體電帶
const INDICES_PER_SEG = 12;

/** 雷龍落點連鎖閃電立體電弧池（1 draw call，同時支援最多 12 道連鎖電光） */
export class ChainLightningPool {
  readonly mesh: Mesh;
  private readonly mat = createChainBoltMaterial();
  private readonly positions = new Float32Array(TOTAL_CHAIN_SEGS * VERTS_PER_SEG * 3);
  private readonly alphas = new Float32Array(TOTAL_CHAIN_SEGS * VERTS_PER_SEG);
  private readonly slots: ChainBoltSlot[] = [];
  private cursor = 0;
  private segCursor = 0;
  private readonly dir = new Vector3();
  private readonly sideA = new Vector3();
  private readonly sideB = new Vector3();
  private readonly altRef = new Vector3(1, 0, 0);

  constructor() {
    const uvs = new Float32Array(TOTAL_CHAIN_SEGS * VERTS_PER_SEG * 2);
    const indices = new Uint16Array(TOTAL_CHAIN_SEGS * INDICES_PER_SEG);
    for (let s = 0; s < TOTAL_CHAIN_SEGS; s++) {
      const vb = s * VERTS_PER_SEG;
      const ib = s * INDICES_PER_SEG;
      for (let p = 0; p < 2; p++) {
        const o = (vb + p * 4) * 2;
        uvs[o] = 0; uvs[o + 1] = 0; uvs[o + 2] = 0; uvs[o + 3] = 1;
        uvs[o + 4] = 1; uvs[o + 5] = 0; uvs[o + 6] = 1; uvs[o + 7] = 1;
        const q = vb + p * 4;
        const io = ib + p * 6;
        indices[io] = q; indices[io + 1] = q + 2; indices[io + 2] = q + 1;
        indices[io + 3] = q + 1; indices[io + 4] = q + 2; indices[io + 5] = q + 3;
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.positions, 3));
    geo.setAttribute('uv', new BufferAttribute(uvs, 2));
    geo.setAttribute('aAlpha', new BufferAttribute(this.alphas, 1));
    geo.setIndex(new BufferAttribute(indices, 1));
    this.mesh = new Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 8;
    for (let i = 0; i < MAX_CHAINS; i++) {
      this.slots.push({ active: false, start: new Vector3(), end: new Vector3(), age: 0, duration: 0.42 });
    }
  }

  spawn(from: Vector3, to: Vector3, duration = 0.45): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_CHAINS;
    s.active = true;
    s.start.copy(from);
    s.end.copy(to);
    s.age = 0;
    s.duration = duration;
  }

  update(dt: number): void {
    this.segCursor = 0;
    let anyActive = false;
    for (let i = 0; i < MAX_CHAINS; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.duration) {
        s.active = false;
        continue;
      }
      anyActive = true;
      const p = s.age / s.duration;
      const alpha = Math.pow(1 - p, 0.85) * 1.1;
      let px = s.start.x;
      let py = s.start.y;
      let pz = s.start.z;
      for (let k = 1; k <= CHAIN_SEGS; k++) {
        const t = k / CHAIN_SEGS;
        const jag = k < CHAIN_SEGS ? 0.58 * (1 - Math.abs(t - 0.5) * 1.3) : 0;
        const nx = s.start.x + (s.end.x - s.start.x) * t + (Math.random() - 0.5) * jag;
        const ny = s.start.y + (s.end.y - s.start.y) * t + (Math.random() - 0.5) * jag + Math.sin(t * Math.PI) * 0.45;
        const nz = s.start.z + (s.end.z - s.start.z) * t + (Math.random() - 0.5) * jag;
        this.pushSeg(px, py, pz, nx, ny, nz, 0.32 * (1 - p * 0.35), alpha);
        px = nx;
        py = ny;
        pz = nz;
      }
    }
    this.mesh.visible = anyActive;
    if (anyActive) {
      for (let s = this.segCursor; s < TOTAL_CHAIN_SEGS; s++) {
        const o = s * VERTS_PER_SEG * 3;
        this.positions.fill(0, o, o + VERTS_PER_SEG * 3);
      }
      this.mesh.geometry.attributes['position']!.needsUpdate = true;
      this.mesh.geometry.attributes['aAlpha']!.needsUpdate = true;
    }
  }

  private pushSeg(
    x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, w: number, a: number,
  ): void {
    if (this.segCursor >= TOTAL_CHAIN_SEGS) return;
    this.dir.set(x1 - x0, y1 - y0, z1 - z0);
    const len = this.dir.length();
    if (len < 1e-4) return;
    this.dir.divideScalar(len);
    const ref = Math.abs(this.dir.y) > 0.88 ? this.altRef : UP;
    this.sideA.crossVectors(this.dir, ref).normalize();
    this.sideB.crossVectors(this.dir, this.sideA).normalize();
    const vb = this.segCursor * VERTS_PER_SEG;
    const writePlane = (off: number, ax: number, ay: number, az: number): void => {
      const p = (vb + off) * 3;
      this.positions[p] = x0 - ax * w; this.positions[p + 1] = y0 - ay * w; this.positions[p + 2] = z0 - az * w;
      this.positions[p + 3] = x0 + ax * w; this.positions[p + 4] = y0 + ay * w; this.positions[p + 5] = z0 + az * w;
      this.positions[p + 6] = x1 - ax * w; this.positions[p + 7] = y1 - ay * w; this.positions[p + 8] = z1 - az * w;
      this.positions[p + 9] = x1 + ax * w; this.positions[p + 10] = y1 + ay * w; this.positions[p + 11] = z1 + az * w;
      this.alphas[vb + off] = a; this.alphas[vb + off + 1] = a;
      this.alphas[vb + off + 2] = a; this.alphas[vb + off + 3] = a;
    };
    writePlane(0, this.sideA.x, this.sideA.y, this.sideA.z);
    writePlane(4, this.sideB.x, this.sideB.y, this.sideB.z);
    this.segCursor++;
  }

  reset(): void {
    for (const s of this.slots) s.active = false;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
