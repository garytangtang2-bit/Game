import {
  AdditiveBlending, Color, CylinderGeometry, Group, InstancedMesh, Matrix4,
  MeshBasicMaterial, Quaternion, SphereGeometry, Vector3,
} from 'three';
import { ELEMENT_META, type ElementId } from './types';
import type { SparkParticlePool } from './VfxPools';

/** 普攻魔法彈最大同時存在數量（與物件池上限一致） */
export const MAX_BASIC_BOLTS = 40;
const MAX_HIT_FLASHES = 24;
const UP = new Vector3(0, 1, 0);

interface HitFlashSlot {
  active: boolean;
  pos: Vector3;
  age: number;
  duration: number;
  baseScale: number;
  color: Color;
}

/**
 * 普攻外觀集中模組（保留清晰掛鈎，供動畫 agent T9a2 後續強化拖尾與元素火花）：
 * - 3 個 InstancedMesh（發光核心球、簡單細長拖尾、命中光閃）合計僅 3 個 draw call；
 * - 零每幀配置，開局透過 warmup() 預編譯並上傳 GPU 緩衝。
 */
export class BasicAttackVisuals {
  readonly group = new Group();
  private readonly orbMesh: InstancedMesh;
  private readonly trailMesh: InstancedMesh;
  private readonly flashMesh: InstancedMesh;
  private readonly orbGeo: SphereGeometry;
  private readonly trailGeo: CylinderGeometry;
  private readonly flashGeo: SphereGeometry;
  private readonly orbMat: MeshBasicMaterial;
  private readonly trailMat: MeshBasicMaterial;
  private readonly flashMat: MeshBasicMaterial;

  private readonly flashes: HitFlashSlot[] = [];
  private flashCursor = 0;
  private orbDirty = false;
  private flashDirty = false;

  private readonly tmpMat = new Matrix4();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpCol = new Color();
  private readonly tmpSparkCol = new Color();

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'basicAttackVisuals';

    this.orbGeo = new SphereGeometry(0.16, 10, 8);
    this.orbMat = new MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.96,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.orbMesh = new InstancedMesh(this.orbGeo, this.orbMat, MAX_BASIC_BOLTS);
    this.orbMesh.frustumCulled = false;
    this.orbMesh.renderOrder = 6;

    // 細長尾錐沿 +Y 朝前，原點位於前端球心，向 -Y 延伸拖尾
    this.trailGeo = new CylinderGeometry(0.11, 0.015, 1.0, 7, 1, true);
    this.trailGeo.translate(0, -0.5, 0);
    this.trailMat = new MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.62,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.trailMesh = new InstancedMesh(this.trailGeo, this.trailMat, MAX_BASIC_BOLTS);
    this.trailMesh.frustumCulled = false;
    this.trailMesh.renderOrder = 5;

    this.flashGeo = new SphereGeometry(0.32, 10, 8);
    this.flashMat = new MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.85,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.flashMesh = new InstancedMesh(this.flashGeo, this.flashMat, MAX_HIT_FLASHES);
    this.flashMesh.frustumCulled = false;
    this.flashMesh.renderOrder = 7;

    this.group.add(this.trailMesh, this.orbMesh, this.flashMesh);

    const white = new Color(1, 1, 1);
    for (let i = 0; i < MAX_BASIC_BOLTS; i++) {
      this.orbMesh.setMatrixAt(i, this.zeroMat);
      this.trailMesh.setMatrixAt(i, this.zeroMat);
      this.orbMesh.setColorAt(i, white);
      this.trailMesh.setColorAt(i, white);
    }
    for (let i = 0; i < MAX_HIT_FLASHES; i++) {
      this.flashes.push({
        active: false, pos: new Vector3(), age: 0, duration: 0.14, baseScale: 1, color: new Color(1, 1, 1),
      });
      this.flashMesh.setMatrixAt(i, this.zeroMat);
      this.flashMesh.setColorAt(i, white);
    }
    this.commitBuffers(true, true);
  }

  /** 掛鈎：魔法彈出手瞬間（T9a2 可於此加入掌心閃光與元素發射特效） */
  onBoltSpawn(slotIndex: number, origin: Vector3, dir: Vector3, element: ElementId): void {
    const meta = ELEMENT_META[element];
    this.tmpCol.set(meta.glowColor).multiplyScalar(1.45);
    this.orbMesh.setColorAt(slotIndex, this.tmpCol);
    this.tmpCol.set(meta.color).multiplyScalar(1.2);
    this.trailMesh.setColorAt(slotIndex, this.tmpCol);
    this.syncBolt(slotIndex, true, origin, dir, 0);
  }

  /** 掛鈎：每幀同步單一魔法彈的發光球與拖尾變換 */
  syncBolt(slotIndex: number, active: boolean, pos: Vector3, dir: Vector3, age: number): void {
    this.orbDirty = true;
    if (!active) {
      this.orbMesh.setMatrixAt(slotIndex, this.zeroMat);
      this.trailMesh.setMatrixAt(slotIndex, this.zeroMat);
      return;
    }
    const pulse = 0.92 + Math.sin(age * 45) * 0.14;
    this.tmpQuat.setFromUnitVectors(UP, dir);
    this.tmpScale.set(pulse, pulse, pulse);
    this.tmpMat.compose(pos, this.tmpQuat, this.tmpScale);
    this.orbMesh.setMatrixAt(slotIndex, this.tmpMat);

    // 拖尾隨飛行時間於首 0.04 秒展開至 2.2 m
    const trailLen = 0.45 + Math.min(1, age / 0.04) * 1.75;
    this.tmpScale.set(1, trailLen, 1);
    this.tmpMat.compose(pos, this.tmpQuat, this.tmpScale);
    this.trailMesh.setMatrixAt(slotIndex, this.tmpMat);
  }

  /** 掛鈎：魔法彈命中時產生元素色光閃與細火花（T9a2 可細化不同元素命中粒子） */
  onBoltHit(
    hitPos: Vector3,
    normal: Vector3,
    element: ElementId,
    isEnemy: boolean,
    isBuilding: boolean,
  ): void {
    const meta = ELEMENT_META[element];
    const slot = this.flashes[this.flashCursor]!;
    this.flashCursor = (this.flashCursor + 1) % MAX_HIT_FLASHES;
    slot.active = true;
    slot.pos.copy(hitPos);
    slot.age = 0;
    slot.duration = isEnemy ? 0.16 : 0.13;
    slot.baseScale = isEnemy ? 1.55 : isBuilding ? 1.25 : 0.95;
    slot.color.set(meta.glowColor).multiplyScalar(1.65);
    this.flashMesh.setColorAt(this.flashCursor === 0 ? MAX_HIT_FLASHES - 1 : this.flashCursor - 1, slot.color);
    this.flashDirty = true;

    this.tmpSparkCol.set(meta.glowColor).multiplyScalar(1.7);
    const sparkCount = isEnemy ? 10 : isBuilding ? 8 : 5;
    for (let k = 0; k < sparkCount; k++) {
      const rx = (Math.random() - 0.5) * 2.0 + normal.x * 1.1;
      const ry = (Math.random() - 0.3) * 2.0 + normal.y * 1.1;
      const rz = (Math.random() - 0.5) * 2.0 + normal.z * 1.1;
      const spd = 2.6 + Math.random() * 4.8;
      this.sparks.spawn(
        hitPos.x, hitPos.y, hitPos.z,
        rx * spd, ry * spd, rz * spd,
        this.tmpSparkCol,
        0.14 + Math.random() * 0.14,
        0.22 + Math.random() * 0.18,
        9.0,
        0.7,
      );
    }
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_HIT_FLASHES; i++) {
      const f = this.flashes[i]!;
      if (!f.active) continue;
      this.flashDirty = true;
      f.age += dt;
      if (f.age >= f.duration) {
        f.active = false;
        this.flashMesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      const p = f.age / f.duration;
      const s = f.baseScale * (0.45 + p * 1.25) * (1 - p);
      this.tmpQuat.identity();
      this.tmpScale.setScalar(Math.max(0.001, s));
      this.tmpMat.compose(f.pos, this.tmpQuat, this.tmpScale);
      this.flashMesh.setMatrixAt(i, this.tmpMat);
    }
    this.commitBuffers(this.orbDirty, this.flashDirty);
    this.orbDirty = false;
    this.flashDirty = false;
  }

  /** 預熱全部普攻 InstancedMesh 與材質，消除首發卡頓 */
  warmup(anchor: Vector3): void {
    this.tmpPos.copy(anchor).add(new Vector3(0, 1.2, 0));
    this.onBoltSpawn(0, this.tmpPos, new Vector3(0, 0, -1), 'fire');
    this.onBoltHit(this.tmpPos, UP, 'fire', false, true);
    this.update(0.02);
  }

  reset(): void {
    for (let i = 0; i < MAX_BASIC_BOLTS; i++) {
      this.orbMesh.setMatrixAt(i, this.zeroMat);
      this.trailMesh.setMatrixAt(i, this.zeroMat);
    }
    for (let i = 0; i < MAX_HIT_FLASHES; i++) {
      this.flashes[i]!.active = false;
      this.flashMesh.setMatrixAt(i, this.zeroMat);
    }
    this.commitBuffers(true, true);
    this.orbDirty = false;
    this.flashDirty = false;
  }

  dispose(): void {
    this.orbGeo.dispose();
    this.trailGeo.dispose();
    this.flashGeo.dispose();
    this.orbMat.dispose();
    this.trailMat.dispose();
    this.flashMat.dispose();
  }

  private commitBuffers(orbs: boolean, flashes: boolean): void {
    if (orbs) {
      this.orbMesh.instanceMatrix.needsUpdate = true;
      if (this.orbMesh.instanceColor) this.orbMesh.instanceColor.needsUpdate = true;
      this.trailMesh.instanceMatrix.needsUpdate = true;
      if (this.trailMesh.instanceColor) this.trailMesh.instanceColor.needsUpdate = true;
    }
    if (flashes) {
      this.flashMesh.instanceMatrix.needsUpdate = true;
      if (this.flashMesh.instanceColor) this.flashMesh.instanceColor.needsUpdate = true;
    }
  }
}
