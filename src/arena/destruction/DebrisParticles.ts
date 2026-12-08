import {
  BoxGeometry, Color, DodecahedronGeometry, Group, InstancedMesh, Matrix4,
  MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3,
} from 'three';

interface ParticleSlot {
  active: boolean;
  age: number;
  life: number;
  baseScale: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  vrx: number; vry: number;
}

/**
 * 磚塊破裂特效粒子（塵土雲團 + 細碎石粒）：
 * 使用固定陣列環形覆寫 + InstancedMesh（僅 2 draw calls，零每幀配置）。
 */
export class DebrisParticles {
  readonly group = new Group();
  private readonly dustMesh: InstancedMesh;
  private readonly chipMesh: InstancedMesh;
  private readonly dustSlots: ParticleSlot[];
  private readonly chipSlots: ParticleSlot[];
  private dustCursor = 0;
  private chipCursor = 0;
  private readonly m = new Matrix4();
  private readonly p = new Vector3();
  private readonly q = new Quaternion();
  private readonly s = new Vector3();
  private readonly up = new Vector3(0, 1, 0);

  constructor(maxDust = 160, maxChips = 220) {
    this.group.name = 'debrisParticles';
    const dustGeo = new DodecahedronGeometry(0.42, 0);
    const dustMat = new MeshBasicMaterial({ color: '#c4b4be', transparent: true, opacity: 0.42, depthWrite: false });
    this.dustMesh = new InstancedMesh(dustGeo, dustMat, maxDust);
    this.dustMesh.frustumCulled = false;

    const chipGeo = new BoxGeometry(0.16, 0.14, 0.18);
    const chipMat = new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.9, metalness: 0.04 });
    this.chipMesh = new InstancedMesh(chipGeo, chipMat, maxChips);
    this.chipMesh.frustumCulled = false;

    const makeSlot = (): ParticleSlot => ({
      active: false, age: 0, life: 1, baseScale: 1,
      px: 0, py: -999, pz: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0,
    });
    this.dustSlots = Array.from({ length: maxDust }, makeSlot);
    this.chipSlots = Array.from({ length: maxChips }, makeSlot);

    const zero = new Matrix4().makeScale(0, 0, 0);
    const chipCol = new Color('#9a8f82');
    for (let i = 0; i < maxDust; i++) this.dustMesh.setMatrixAt(i, zero);
    for (let i = 0; i < maxChips; i++) {
      this.chipMesh.setMatrixAt(i, zero);
      this.chipMesh.setColorAt(i, chipCol);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
    this.chipMesh.instanceMatrix.needsUpdate = true;
    if (this.chipMesh.instanceColor) this.chipMesh.instanceColor.needsUpdate = true;
    this.group.add(this.dustMesh, this.chipMesh);
  }

  /** 在破裂位置噴出少量塵土與細碎石 */
  spawnBurst(x: number, y: number, z: number, count = 2): void {
    for (let i = 0; i < count; i++) {
      const ds = this.dustSlots[this.dustCursor]!;
      this.dustCursor = (this.dustCursor + 1) % this.dustSlots.length;
      ds.active = true;
      ds.age = 0;
      ds.life = 0.65 + Math.random() * 0.55;
      ds.baseScale = 0.7 + Math.random() * 0.95;
      ds.px = x + (Math.random() - 0.5) * 0.6;
      ds.py = y + (Math.random() - 0.5) * 0.4;
      ds.pz = z + (Math.random() - 0.5) * 0.6;
      ds.vx = (Math.random() - 0.5) * 2.6;
      ds.vy = 1.2 + Math.random() * 2.4;
      ds.vz = (Math.random() - 0.5) * 2.6;
      ds.ry = Math.random() * Math.PI * 2;
      ds.vry = (Math.random() - 0.5) * 2.2;

      const cs = this.chipSlots[this.chipCursor]!;
      this.chipCursor = (this.chipCursor + 1) % this.chipSlots.length;
      cs.active = true;
      cs.age = 0;
      cs.life = 0.8 + Math.random() * 0.7;
      cs.baseScale = 0.75 + Math.random() * 0.85;
      cs.px = x + (Math.random() - 0.5) * 0.4;
      cs.py = y + (Math.random() - 0.5) * 0.4;
      cs.pz = z + (Math.random() - 0.5) * 0.4;
      cs.vx = (Math.random() - 0.5) * 8.5;
      cs.vy = 3.2 + Math.random() * 5.2;
      cs.vz = (Math.random() - 0.5) * 8.5;
      cs.ry = Math.random() * Math.PI * 2;
      cs.vry = (Math.random() - 0.5) * 9;
    }
  }

  update(dt: number): void {
    this.stepLayer(dt, this.dustSlots, this.dustMesh, -1.2, true);
    this.stepLayer(dt, this.chipSlots, this.chipMesh, -16.0, false);
  }

  private stepLayer(dt: number, slots: ParticleSlot[], mesh: InstancedMesh, gravity: number, expand: boolean): void {
    let dirty = false;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i]!;
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        this.m.makeScale(0, 0, 0);
        mesh.setMatrixAt(i, this.m);
        continue;
      }
      s.vy += gravity * dt;
      s.px += s.vx * dt;
      s.py += s.vy * dt;
      s.pz += s.vz * dt;
      s.ry += s.vry * dt;
      const t = s.age / s.life;
      const sc = expand ? s.baseScale * (0.6 + t * 1.4) * (1 - t) : s.baseScale * (1 - t * t);
      this.p.set(s.px, s.py, s.pz);
      this.q.setFromAxisAngle(this.up, s.ry);
      this.s.set(sc, sc, sc);
      this.m.compose(this.p, this.q, this.s);
      mesh.setMatrixAt(i, this.m);
    }
    if (dirty) mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    const zero = new Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.dustSlots.length; i++) {
      this.dustSlots[i]!.active = false;
      this.dustMesh.setMatrixAt(i, zero);
    }
    for (let i = 0; i < this.chipSlots.length; i++) {
      this.chipSlots[i]!.active = false;
      this.chipMesh.setMatrixAt(i, zero);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
    this.chipMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.dustMesh.geometry.dispose();
    this.chipMesh.geometry.dispose();
    (this.dustMesh.material as MeshBasicMaterial).dispose();
    (this.chipMesh.material as MeshStandardMaterial).dispose();
  }
}
