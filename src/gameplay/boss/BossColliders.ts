import type { Collider, KinematicCharacterController, RigidBody } from '@dimforge/rapier3d-compat';
import { Object3D, Quaternion, Vector3 } from 'three';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { BossRig } from './BossRig';
import type { BossArmSide, BossPartId } from './types';

interface PartColliderSlot {
  readonly part: BossPartId;
  readonly bone: Object3D;
  readonly localOffset: Vector3;
  readonly body: RigidBody;
  readonly collider: Collider;
  readonly hitRadius: number;
  enabled: boolean;
}

/**
 * 巨型石魔像多部位 Rapier 碰撞體群組：
 * - 每個部位（核心、頭、胸、盆骨、左右上臂與前臂拳、左右腿）獨立掛載運動學剛體與膠囊／球體碰撞體；
 * - 全部使用 `CollisionGroups.boss`，令準星射線指到任何部位即變紅、普攻與技能準確命中、主角不會穿模；
 * - 支援依命中世界座標辨識弱點核心（傷害 ×2）與獨立手臂部位破壞。
 */
export class BossColliders {
  private readonly slots: PartColliderSlot[] = [];
  private readonly handleToPart = new Map<number, BossPartId>();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpWorld = new Vector3();

  constructor(private readonly physics: PhysicsWorld, private readonly rig: BossRig) {
    const R = physics.R;
    const addCapsule = (
      part: BossPartId,
      bone: Object3D,
      offset: readonly [number, number, number],
      halfH: number,
      radius: number,
    ): void => {
      const body = physics.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
      const collider = physics.world.createCollider(
        R.ColliderDesc.capsule(halfH, radius).setCollisionGroups(CollisionGroups.boss),
        body,
      );
      this.handleToPart.set(collider.handle, part);
      this.slots.push({
        part,
        bone,
        localOffset: new Vector3(offset[0], offset[1], offset[2]),
        body,
        collider,
        hitRadius: radius + halfH * 0.55,
        enabled: true,
      });
    };

    const addSphere = (
      part: BossPartId,
      bone: Object3D,
      offset: readonly [number, number, number],
      radius: number,
    ): void => {
      const body = physics.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
      const collider = physics.world.createCollider(
        R.ColliderDesc.ball(radius).setCollisionGroups(CollisionGroups.boss),
        body,
      );
      this.handleToPart.set(collider.handle, part);
      this.slots.push({
        part,
        bone,
        localOffset: new Vector3(offset[0], offset[1], offset[2]),
        body,
        collider,
        hitRadius: radius,
        enabled: true,
      });
    };

    // 胸口弱點核心（優先判定）
    addSphere('core', rig.corePivot, [0, 0, -0.35], 1.65);
    // 頭、胸、盆骨主體
    addSphere('head', rig.head, [0, 0.25, 0], 1.55);
    addCapsule('chest', rig.chest, [0, 0.85, 0.35], 1.2, 2.55);
    addCapsule('pelvis', rig.pelvis, [0, 0.2, 0], 1.1, 2.15);

    // 左臂（上臂＋前臂重拳）與右臂（可獨立破壞停用）
    addCapsule('leftArm', rig.upperArmL, [0, -1.6, 0], 1.25, 1.15);
    addCapsule('leftArm', rig.forearmL, [0, -1.9, -0.1], 1.55, 1.38);
    addCapsule('rightArm', rig.upperArmR, [0, -1.6, 0], 1.25, 1.15);
    addCapsule('rightArm', rig.forearmR, [0, -1.9, -0.1], 1.55, 1.38);

    // 左右腿
    addCapsule('leftLeg', rig.thighL, [0, -2.5, 0], 2.1, 1.35);
    addCapsule('rightLeg', rig.thighR, [0, -2.5, 0], 2.1, 1.35);
  }

  /** 每物理步同步全部碰撞體至骨架最新世界變換 */
  syncFromRig(): void {
    this.rig.root.updateMatrixWorld(true);
    for (const s of this.slots) {
      if (!s.enabled) continue;
      s.bone.getWorldQuaternion(this.tmpQuat);
      this.tmpPos.copy(s.localOffset).applyQuaternion(this.tmpQuat);
      s.bone.getWorldPosition(this.tmpWorld).add(this.tmpPos);
      s.body.setNextKinematicTranslation({
        x: this.tmpWorld.x,
        y: this.tmpWorld.y,
        z: this.tmpWorld.z,
      });
      s.body.setNextKinematicRotation({
        x: this.tmpQuat.x,
        y: this.tmpQuat.y,
        z: this.tmpQuat.z,
        w: this.tmpQuat.w,
      });
    }
  }

  /** 瞬間重置碰撞體世界座標（重生或開局定位用） */
  snapFromRig(): void {
    this.rig.root.updateMatrixWorld(true);
    for (const s of this.slots) {
      s.bone.getWorldQuaternion(this.tmpQuat);
      this.tmpPos.copy(s.localOffset).applyQuaternion(this.tmpQuat);
      s.bone.getWorldPosition(this.tmpWorld).add(this.tmpPos);
      s.body.setTranslation({ x: this.tmpWorld.x, y: this.tmpWorld.y, z: this.tmpWorld.z }, true);
      s.body.setNextKinematicTranslation({ x: this.tmpWorld.x, y: this.tmpWorld.y, z: this.tmpWorld.z });
      s.body.setRotation({ x: this.tmpQuat.x, y: this.tmpQuat.y, z: this.tmpQuat.z, w: this.tmpQuat.w }, true);
      s.body.setNextKinematicRotation({ x: this.tmpQuat.x, y: this.tmpQuat.y, z: this.tmpQuat.z, w: this.tmpQuat.w });
    }
  }

  /** 啟用／停用指定手臂的碰撞體（斷臂後子彈可穿過斷處） */
  setArmEnabled(side: BossArmSide, enabled: boolean): void {
    const target: BossPartId = side === 'left' ? 'leftArm' : 'rightArm';
    for (const s of this.slots) {
      if (s.part !== target) continue;
      s.enabled = enabled;
      s.collider.setEnabled(enabled);
    }
  }

  /** 啟用／停用全部部位碰撞體（死亡崩塌後關閉，重開恢復） */
  setAllEnabled(enabled: boolean): void {
    for (const s of this.slots) {
      s.enabled = enabled;
      s.collider.setEnabled(enabled);
    }
  }

  /** 依 Rapier 命中點世界座標分類受擊部位（核心優先，確保弱點打擊感清晰） */
  classifyHitPoint(hitPos: Vector3): BossPartId {
    this.rig.root.updateMatrixWorld(true);
    // 1) 胸口發光核心弱點優先判定（半徑 2.25 m）
    this.rig.getCoreWorldPos(this.tmpWorld);
    if (hitPos.distanceTo(this.tmpWorld) <= 2.25) return 'core';

    // 2) 比對所有啟用中的部位中心距離（優先挑手臂讓玩家可針對部位破壞）
    let bestPart: BossPartId = 'chest';
    let bestScore = Infinity;
    for (const s of this.slots) {
      if (!s.enabled || s.part === 'core') continue;
      s.bone.getWorldQuaternion(this.tmpQuat);
      this.tmpPos.copy(s.localOffset).applyQuaternion(this.tmpQuat);
      s.bone.getWorldPosition(this.tmpWorld).add(this.tmpPos);
      const dist = hitPos.distanceTo(this.tmpWorld);
      const armBias = s.part === 'leftArm' || s.part === 'rightArm' ? 0.82 : 1.0;
      const score = (dist / Math.max(0.5, s.hitRadius)) * armBias;
      if (score < bestScore) {
        bestScore = score;
        bestPart = s.part;
      }
    }
    return bestPart;
  }

  /** 推開貼近 Boss 下半身或腳部的主角，防止穿入石像體內 */
  resolvePlayerSeparation(
    playerBody: RigidBody,
    playerCollider: Collider,
    playerController: KinematicCharacterController,
    playerVel: { x: number; z: number },
    bossPos: Vector3,
    bossAlive: boolean,
  ): void {
    if (!bossAlive) return;
    const pp = playerBody.translation();
    if (pp.y > bossPos.y + 14.8 || pp.y < bossPos.y - 2.0) return;

    const minDist = pp.y < bossPos.y + 5.2 ? 3.25 : 3.55;
    let dx = pp.x - bossPos.x;
    let dz = pp.z - bossPos.z;
    const distSq = dx * dx + dz * dz;
    if (distSq >= minDist * minDist) return;

    let dist = Math.sqrt(distSq);
    if (dist < 1e-4) { dx = 0; dz = 1; dist = 1; }
    const nx = dx / dist;
    const nz = dz / dist;
    const push = minDist - dist + 0.04;

    playerController.disableSnapToGround();
    playerController.computeColliderMovement(
      playerCollider,
      { x: nx * push, y: 0, z: nz * push },
      this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS,
      CollisionGroups.solidEnvQuery,
    );
    const mv = playerController.computedMovement();
    playerBody.setTranslation({ x: pp.x + mv.x, y: pp.y, z: pp.z + mv.z }, true);
    playerBody.setNextKinematicTranslation({ x: pp.x + mv.x, y: pp.y, z: pp.z + mv.z });

    const vn = playerVel.x * nx + playerVel.z * nz;
    if (vn < 0) {
      playerVel.x -= nx * vn;
      playerVel.z -= nz * vn;
    }
  }

  /** 主驅動碰撞體（供舊介面查詢） */
  get primaryBody(): RigidBody { return this.slots[3]!.body; }
  get primaryCollider(): Collider { return this.slots[3]!.collider; }

  dispose(): void {
    for (const s of this.slots) {
      this.physics.world.removeRigidBody(s.body);
    }
    this.slots.length = 0;
    this.handleToPart.clear();
  }
}
