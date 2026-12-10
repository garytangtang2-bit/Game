import type { RigidBody } from '@dimforge/rapier3d-compat';
import {
  AdditiveBlending, BackSide, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Quaternion, Vector3,
} from 'three';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { BossMaterialSet } from './BossMaterials';
import { buildAngularRockGeo } from './BossRockBuilder';

/** 鏡頭近距離縮細範圍（米）：巨石半徑約 1.9 m，鏡頭喺主角後 5–6 m */
const NEAR_FAR = 5.5;
const NEAR_IN = 1.8;

const MAX_DEBRIS = 44;
const HIDE_Y = -999;

interface DebrisSlot {
  active: boolean;
  body: RigidBody;
  age: number;
  maxAge: number;
  baseScale: number;
}

/**
 * Boss 專屬動態岩石碎片物件池（1 個 InstancedMesh + 預建 Rapier 動態剛體）：
 * - 用於手臂部位破壞碎落、死亡全身岩石崩塌與投石飛岩演出；
 * - 開局一次建立全部剛體並設為休眠（enabled=false），戰鬥與死亡期間零記憶體配置，避免 > 33 ms 掉幀。
 */
export class BossDebrisPool {
  readonly group = new Group();
  private readonly instMesh: InstancedMesh;
  private readonly thrownRock: Mesh;
  /** R3-9：擲石熔岩光邊材質（每格脈動） */
  private readonly rockGlowMat: MeshBasicMaterial;
  private rockGlowPhase = 0;
  private readonly slots: DebrisSlot[] = [];
  private cursor = 0;

  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  /**
   * 第 9 次評審（Boss 擲石第 2 格：大石同碎石貼住鏡頭遮晒畫面，睇唔到 Boss 做緊乜）：
   * 由 Game 指向鏡頭位置；碎石／巨石離鏡頭 < NEAR_FAR m 開始縮細，< NEAR_IN m 縮到冇，
   * 唔會再有一嚿石成個鏡頭咁大（離遠嘅碎石完全唔受影響）
   */
  cameraPos: Readonly<Vector3> | null = null;
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();

  constructor(private readonly physics: PhysicsWorld, mats: BossMaterialSet) {
    this.group.name = 'bossDebrisPool';
    const rockGeo = buildAngularRockGeo({
      scale: [0.58, 0.46, 0.54],
      pos: [0, 0, 0],
      seed: 777,
      detail: 1,
      tone: 0.94,
    });
    this.instMesh = new InstancedMesh(rockGeo, mats.debrisRock, MAX_DEBRIS);
    this.instMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.instMesh.frustumCulled = false;
    this.instMesh.castShadow = true;
    this.instMesh.receiveShadow = true;
    this.instMesh.visible = false;
    this.group.add(this.instMesh);

    // R2-8（第 2 次面試官評審：擲出嘅石頭似一粒灰色方塊）：未指定 shape 會用方柱 → 改多面體劈面岩，
    // 三軸唔對稱、帶少少苔泥頂，遠望都係一嚿崩角大石
    const boulderGeo = buildAngularRockGeo({
      scale: [1.85, 1.3, 1.55],
      pos: [0, 0, 0],
      seed: 888,
      detail: 2,
      tone: 0.9,
      shape: 'angular',
      mossTop: 0.35,
    });
    this.thrownRock = new Mesh(boulderGeo, mats.stoneRune);
    this.thrownRock.name = 'bossThrownBoulder';
    this.thrownRock.visible = false;
    this.thrownRock.castShadow = true;
    // R3-9（第 3 次評審：擲石同 Boss 同色、舉石預兆分唔出）：石頭外圍加一層熔岩光邊
    // （同一幾何體放大 1.08、只畫背面＋加法混合 → 剪影外圈發橙光，似燒紅咗嘅巨岩）。
    // 做石頭子物件：預熱時石頭顯示會一齊編譯
    this.rockGlowMat = new MeshBasicMaterial({
      color: '#ff5a12',
      transparent: true,
      opacity: 0.55,
      blending: AdditiveBlending,
      depthWrite: false,
      side: BackSide,
    });
    const glow = new Mesh(boulderGeo, this.rockGlowMat);
    glow.name = 'bossThrownBoulderGlow';
    // 1.08 時光邊太幼、遠距離睇唔出 → 1.15
    glow.scale.setScalar(1.15);
    glow.castShadow = false;
    this.thrownRock.add(glow);
    this.group.add(this.thrownRock);

    const R = physics.R;
    const hideMat = new Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const body = physics.world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(0, HIDE_Y - i * 2, 0)
          .setLinearDamping(0.35)
          .setAngularDamping(0.45),
      );
      physics.world.createCollider(
        R.ColliderDesc.ball(0.48)
          .setDensity(2.2)
          .setRestitution(0.24)
          .setFriction(0.72)
          .setCollisionGroups(CollisionGroups.debris),
        body,
      );
      body.setEnabled(false);
      this.instMesh.setMatrixAt(i, hideMat);
      this.slots.push({ active: false, body, age: 0, maxAge: 5.5, baseScale: 1 });
    }
    this.instMesh.instanceMatrix.needsUpdate = true;
  }

  /** 載入預熱用：暫時顯示碎片 InstancedMesh 與投石巨岩以強制編譯 GPU 管線 */
  setWarmupVisible(visible: boolean, pos?: Vector3): void {
    if (visible && pos) {
      this.tmpPos.copy(pos);
      this.tmpQuat.identity();
      this.tmpScale.setScalar(0.25);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.instMesh.setMatrixAt(0, this.tmpMat);
      this.instMesh.instanceMatrix.needsUpdate = true;
      this.instMesh.visible = true;
      this.thrownRock.position.copy(pos);
      this.thrownRock.scale.setScalar(0.25);
      this.thrownRock.visible = true;
    } else {
      const hideMat = new Matrix4().makeScale(0, 0, 0);
      this.instMesh.setMatrixAt(0, hideMat);
      this.instMesh.instanceMatrix.needsUpdate = true;
      this.instMesh.visible = false;
      this.thrownRock.visible = false;
    }
  }

  /** 控制「岩石投擲」期間被撬起並擲出的巨石顯示位置與旋轉 */
  setThrownRock(visible: boolean, pos?: Vector3, spinAngle = 0, scale = 1): void {
    this.thrownRock.visible = visible;
    if (visible && pos) {
      this.thrownRock.position.copy(pos);
      this.thrownRock.rotation.set(spinAngle * 1.1, spinAngle * 0.8, spinAngle * 0.6);
      this.thrownRock.scale.setScalar(scale * this.nearCameraScale(pos));
      // 光邊脈動：每次更新推進相位，0.4–0.7 之間呼吸
      this.rockGlowPhase += 0.25;
      this.rockGlowMat.opacity = 0.8 + 0.2 * Math.sin(this.rockGlowPhase);
    }
  }

  /** 離鏡頭近嘅石頭縮放係數：≥ NEAR_FAR m 為 1，≤ NEAR_IN m 為 0，中間 smoothstep */
  private nearCameraScale(p: Vector3): number {
    if (!this.cameraPos) return 1;
    const d = p.distanceTo(this.cameraPos);
    if (d >= NEAR_FAR) return 1;
    const k = Math.max(0, (d - NEAR_IN) / (NEAR_FAR - NEAR_IN));
    return k * k * (3 - 2 * k);
  }

  /** 在指定世界座標爆出多塊動態岩石碎片（斷臂、死亡或巨岩砸地時呼叫） */
  spawnBurst(origin: Vector3, count: number, spreadSpeed: number, scaleMin = 0.7, scaleMax = 1.6): void {
    this.instMesh.visible = true;
    for (let k = 0; k < count; k++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_DEBRIS;
      const slot = this.slots[idx]!;
      const a = (k / Math.max(1, count)) * Math.PI * 2 + (idx * 0.73);
      const r = 0.4 + ((idx * 17) % 10) * 0.12;
      const ox = origin.x + Math.cos(a) * r;
      const oy = origin.y + (((idx * 13) % 10) * 0.1 - 0.3);
      const oz = origin.z + Math.sin(a) * r;

      slot.active = true;
      slot.age = 0;
      slot.maxAge = 4.6 + (idx % 5) * 0.45;
      slot.baseScale = scaleMin + (((idx * 29) % 11) / 10) * (scaleMax - scaleMin);

      slot.body.setEnabled(true);
      slot.body.setTranslation({ x: ox, y: oy, z: oz }, true);
      slot.body.setLinvel({
        x: Math.cos(a) * spreadSpeed * (0.65 + (idx % 4) * 0.18),
        y: spreadSpeed * (0.45 + (idx % 3) * 0.22),
        z: Math.sin(a) * spreadSpeed * (0.65 + ((idx + 1) % 4) * 0.18),
      }, true);
      slot.body.setAngvel({
        x: ((idx % 5) - 2) * 2.4,
        y: (((idx + 2) % 5) - 2) * 2.4,
        z: (((idx + 3) % 5) - 2) * 2.4,
      }, true);
      slot.body.wakeUp();
    }
  }

  /** 每幀同步活躍剛體變換至 InstancedMesh，末段平滑縮小回收 */
  update(dt: number): void {
    let dirty = false;
    let aliveCount = 0;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      const t = s.body.translation();
      if (s.age >= s.maxAge || t.y < -30) {
        s.active = false;
        s.body.setEnabled(false);
        this.tmpMat.makeScale(0, 0, 0);
        this.instMesh.setMatrixAt(i, this.tmpMat);
        continue;
      }
      aliveCount++;
      const fade = s.age > s.maxAge - 0.9 ? Math.max(0.01, (s.maxAge - s.age) / 0.9) : 1;
      const r = s.body.rotation();
      this.tmpPos.set(t.x, t.y, t.z);
      this.tmpQuat.set(r.x, r.y, r.z, r.w);
      this.tmpScale.setScalar(s.baseScale * fade * this.nearCameraScale(this.tmpPos));
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.instMesh.setMatrixAt(i, this.tmpMat);
    }
    if (dirty) this.instMesh.instanceMatrix.needsUpdate = true;
    this.instMesh.visible = aliveCount > 0;
  }

  reset(): void {
    const hideMat = new Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const s = this.slots[i]!;
      s.active = false;
      s.age = 0;
      s.body.setEnabled(false);
      s.body.setTranslation({ x: 0, y: HIDE_Y - i * 2, z: 0 }, true);
      this.instMesh.setMatrixAt(i, hideMat);
    }
    this.instMesh.instanceMatrix.needsUpdate = true;
    this.instMesh.visible = false;
    this.thrownRock.visible = false;
  }

  dispose(): void {
    for (const s of this.slots) {
      this.physics.world.removeRigidBody(s.body);
    }
    this.slots.length = 0;
    this.instMesh.geometry.dispose();
    this.thrownRock.geometry.dispose();
    this.rockGlowMat.dispose();
    this.group.clear();
  }
}
