import type { Collider, KinematicCharacterController, RigidBody } from '@dimforge/rapier3d-compat';
import { Quaternion, Vector2, Vector3 } from 'three';
import type { Input } from '../../core/Input';
import { angleDelta, damp, moveTowards } from '../../core/MathUtil';
import data from '../../data/player.json';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';

const UP = new Vector3(0, 1, 0);

/**
 * 主角移動控制（固定步長）。
 *  - Rapier 運動學角色控制器：處理斜坡、台階（自動跨越 0.4m 以下）、貼地
 *  - 移動以鏡頭方向為準，有加速、減速；反向輸入時用更大的減速度，轉身更俐落
 *  - 衝刺消耗體力，體力歸零進入「力竭」，回復到門檻前不能再衝刺
 */
export class PlayerController {
  readonly body: RigidBody;
  readonly collider: Collider;
  private readonly cc: KinematicCharacterController;
  /** 水平速度（世界座標） */
  readonly velocity = new Vector3();
  verticalSpeed = 0;
  /** 角色面向（弧度，0 = 面向 -Z） */
  yaw = 0;
  grounded = true;
  stamina = data.stamina.max;
  exhausted = false;
  sprinting = false;
  private staminaRegenDelay = 0;
  /** 本步的輸入方向（世界座標，已正規化或為零） */
  readonly moveDir = new Vector3();
  /** 由外部（例如基準測試）注入的輸入，覆蓋鍵盤 */
  scriptedInput: { move: Vector2; sprint: boolean } | null = null;

  private readonly desired = new Vector3();
  private readonly target = new Vector3();
  private readonly q = new Quaternion();

  constructor(private readonly physics: PhysicsWorld, start: Vector3, startYaw: number) {
    const R = physics.R;
    const { halfHeight, radius } = data.capsule;
    this.body = physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(start.x, start.y, start.z),
    );
    // 碰撞體向上偏移，使剛體原點位於腳底
    this.collider = physics.world.createCollider(
      R.ColliderDesc.capsule(halfHeight, radius)
        .setTranslation(0, halfHeight + radius, 0)
        .setCollisionGroups(CollisionGroups.player),
      this.body,
    );
    this.cc = physics.world.createCharacterController(0.02);
    this.cc.enableAutostep(0.4, 0.25, false);
    this.cc.enableSnapToGround(0.35);
    this.cc.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.cc.setMinSlopeSlideAngle((60 * Math.PI) / 180);
    this.cc.setApplyImpulsesToDynamicBodies(true);
    this.cc.setCharacterMass(60);
    this.cc.setUp({ x: 0, y: 1, z: 0 });
    this.yaw = startYaw;
    this.applyRotation();
  }

  /**
   * @param cameraYaw 鏡頭水平角：輸入方向以鏡頭為準
   */
  fixedUpdate(dt: number, input: Input, cameraYaw: number): void {
    const m = data.move;
    // 1) 讀取輸入 → 世界方向
    let ix = 0;
    let iy = 0;
    let wantSprint = false;
    if (this.scriptedInput) {
      ix = this.scriptedInput.move.x;
      iy = this.scriptedInput.move.y;
      wantSprint = this.scriptedInput.sprint;
    } else {
      ix = (input.isDown('moveRight') ? 1 : 0) - (input.isDown('moveLeft') ? 1 : 0);
      iy = (input.isDown('moveForward') ? 1 : 0) - (input.isDown('moveBack') ? 1 : 0);
      wantSprint = input.isDown('sprint');
    }
    const len = Math.hypot(ix, iy);
    if (len > 1e-3) {
      ix /= len;
      iy /= len;
      // 鏡頭前方 = (-sin, -cos)，右方 = (cos, -sin)
      const s = Math.sin(cameraYaw);
      const c = Math.cos(cameraYaw);
      this.moveDir.set(ix * c - iy * s, 0, -ix * s - iy * c);
    } else {
      this.moveDir.set(0, 0, 0);
    }
    const moving = len > 1e-3;

    // 2) 體力與衝刺
    this.sprinting = moving && wantSprint && !this.exhausted && this.stamina > 0;
    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - data.stamina.sprintDrain * dt);
      this.staminaRegenDelay = data.stamina.regenDelay;
      if (this.stamina <= 0) this.exhausted = true;
    } else {
      this.staminaRegenDelay = Math.max(0, this.staminaRegenDelay - dt);
      if (this.staminaRegenDelay <= 0) this.stamina = Math.min(data.stamina.max, this.stamina + data.stamina.regen * dt);
      if (this.exhausted && this.stamina >= data.stamina.exhaustedThreshold) this.exhausted = false;
    }

    // 3) 水平速度：加速 / 減速 / 反向急停
    const speed = this.sprinting ? m.sprintSpeed : m.runSpeed;
    this.target.copy(this.moveDir).multiplyScalar(moving ? speed : 0);
    const reversing = moving && this.velocity.dot(this.target) < 0;
    const rate = !moving ? m.decel : reversing ? m.reverseDecel : m.accel;
    this.velocity.x = moveTowards(this.velocity.x, this.target.x, rate * dt);
    this.velocity.z = moveTowards(this.velocity.z, this.target.z, rate * dt);

    // 4) 重力
    if (this.grounded && this.verticalSpeed < 0) this.verticalSpeed = -2; // 貼地壓力
    this.verticalSpeed = Math.max(-m.maxFallSpeed, this.verticalSpeed - m.gravity * dt);

    // 5) 角色控制器解算碰撞
    this.desired.set(this.velocity.x * dt, this.verticalSpeed * dt, this.velocity.z * dt);
    this.cc.computeColliderMovement(this.collider, this.desired, this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, CollisionGroups.player);
    const mv = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    if (this.grounded && this.verticalSpeed < 0) this.verticalSpeed = 0;
    // 被牆擋住時同步修正速度，避免「貼牆加速」後放開瞬間彈出
    if (dt > 0) {
      const ax = mv.x / dt;
      const az = mv.z / dt;
      if (Math.abs(ax) < Math.abs(this.velocity.x)) this.velocity.x = ax;
      if (Math.abs(az) < Math.abs(this.velocity.z)) this.velocity.z = az;
    }
    const t = this.body.translation();
    this.body.setNextKinematicTranslation({ x: t.x + mv.x, y: t.y + mv.y, z: t.z + mv.z });

    // 6) 轉向：朝移動方向平滑旋轉
    if (moving) {
      const targetYaw = Math.atan2(-this.moveDir.x, -this.moveDir.z);
      this.yaw += angleDelta(this.yaw, targetYaw) * damp(m.turnRate, dt);
    }
    this.applyRotation();
  }

  private applyRotation(): void {
    this.q.setFromAxisAngle(UP, this.yaw);
    this.body.setNextKinematicRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w });
  }

  /** 傳送到指定位置（重新開始時使用） */
  teleport(p: Vector3, yaw: number): void {
    this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    this.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
    this.yaw = yaw;
    this.q.setFromAxisAngle(UP, yaw);
    this.body.setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w }, true);
    this.applyRotation();
    this.velocity.set(0, 0, 0);
    this.verticalSpeed = 0;
    this.stamina = data.stamina.max;
    this.exhausted = false;
    this.physics.snap(this.body);
  }

  get position(): Vector3 {
    const t = this.body.translation();
    return new Vector3(t.x, t.y, t.z);
  }

  get horizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }
}
