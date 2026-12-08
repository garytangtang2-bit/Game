import {
  AdditiveBlending, BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedMesh,
  LineBasicMaterial, LineSegments, Matrix4, Mesh, PlaneGeometry, Quaternion, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { createChainBoltMaterial, createElectricDecalMaterial } from './LightningShaders';

const MAX_BRANCH_SEGS = 220;

/**
 * 雷龍身周細分支閃電池（單一 LineSegments = 1 draw call，零每幀 GC）：
 * 每幀由活躍龍身隨機重生折線閃電分支。
 */
export class DragonBranchLines {
  readonly lines: LineSegments;
  private readonly positions = new Float32Array(MAX_BRANCH_SEGS * 2 * 3);
  private readonly mat: LineBasicMaterial;
  private segCursor = 0;

  constructor() {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.positions, 3));
    this.mat = new LineBasicMaterial({
      color: 0xdcb8ff,
      transparent: true,
      opacity: 0.92,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    this.lines = new LineSegments(geo, this.mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 7;
  }

  beginFrame(): void {
    this.segCursor = 0;
  }

  /** 由龍身節點向外隨機射出 2–3 段便宜折線分支閃電 */
  emitBranch(origin: Vector3, spread = 2.4, segs = 3): void {
    let px = origin.x;
    let py = origin.y;
    let pz = origin.z;
    const dx = (Math.random() - 0.5) * 2;
    const dy = (Math.random() - 0.5) * 2;
    const dz = (Math.random() - 0.5) * 2;
    const inv = 1 / Math.max(0.01, Math.hypot(dx, dy, dz));
    const step = (spread * (0.55 + Math.random() * 0.7)) / segs;

    for (let k = 0; k < segs && this.segCursor < MAX_BRANCH_SEGS; k++) {
      const nx = px + dx * inv * step + (Math.random() - 0.5) * step * 0.85;
      const ny = py + dy * inv * step + (Math.random() - 0.5) * step * 0.85;
      const nz = pz + dz * inv * step + (Math.random() - 0.5) * step * 0.85;
      const o = this.segCursor * 6;
      this.positions[o] = px;
      this.positions[o + 1] = py;
      this.positions[o + 2] = pz;
      this.positions[o + 3] = nx;
      this.positions[o + 4] = ny;
      this.positions[o + 5] = nz;
      this.segCursor++;
      px = nx;
      py = ny;
      pz = nz;
    }
  }

  endFrame(): void {
    const geo = this.lines.geometry;
    geo.setDrawRange(0, this.segCursor * 2);
    this.lines.visible = this.segCursor > 0;
    if (this.segCursor > 0) {
      geo.attributes['position']!.needsUpdate = true;
    }
  }

  reset(): void {
    this.segCursor = 0;
    this.lines.geometry.setDrawRange(0, 0);
    this.lines.visible = false;
  }

  dispose(): void {
    this.lines.geometry.dispose();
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

  spawn(x: number, z: number, diameter = 8.4): void {
    const s = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_DECALS;
    s.active = true;
    s.pos.set(x, sampleIslandHeight(x, z) + 0.08, z);
    s.yaw = Math.random() * Math.PI * 2;
    s.radius = diameter;
    s.age = 0;
    s.duration = 2.8;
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
        this.pushSeg(px, py, pz, nx, ny, nz, 0.24 * (1 - p * 0.4), alpha);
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
