import type { Collider, KinematicCharacterController, RigidBody } from '@dimforge/rapier3d-compat';
import { Quaternion, Vector2, Vector3 } from 'three';
import type { MoveTuning } from '../../arena/tuning';
import type { Input } from '../../core/Input';
import { angleDelta, damp, moveTowards } from '../../core/MathUtil';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';

const UP = new Vector3(0, 1, 0);
/** 膠囊體尺寸（配合 1.2 m 高 Q 版法師） */
const CAPSULE_RADIUS = 0.28;
const CAPSULE_HALF_HEIGHT = 0.32;
/** 離地寬容時間（秒），剛踏出懸崖邊緣瞬間仍可一段跳 */
const COYOTE_TIME = 0.1;

/**
 * 主角移動控制（固定步長）：
 *  - 跑步（預設 7 m/s）、空中自由轉向
 *  - 二段跳（含 coyote time 與輸入緩衝）
 *  - 空中／地面衝刺（Shift，0.25 秒，冷卻 0.8 秒）
 *  - 空中按住 Space 懸浮滑翔（消耗體力，落地回復）
 */
export class PlayerController {
  readonly body: RigidBody;
  readonly collider: Collider;
  private readonly cc: KinematicCharacterController;
  readonly velocity = new Vector3();
  verticalSpeed = 0;
  /** 角色面向（弧度，0 = 面向 -Z） */
  yaw = 0;
  grounded = true;
  stamina: number;
  dashing = false;
  hovering = false;
  dashTimer = 0;
  dashCooldownTimer = 0;
  jumpsRemaining = 2;
  /** 凍結減速計時（秒） */
  slowTimer = 0;
  /** 是否允許玩家操控移動（開局過場或死亡時鎖定） */
  controlsEnabled = true;

  private coyoteTimer = 0;
  private staminaRegenDelay = 0;
  private readonly dashDir = new Vector3(0, 0, -1);
  readonly moveDir = new Vector3();
  /** 基準測試用腳本輸入 */
  scriptedInput: { move: Vector2; sprint: boolean } | null = null;

  private readonly desired = new Vector3();
  private readonly target = new Vector3();
  private readonly q = new Quaternion();

  constructor(
    private readonly physics: PhysicsWorld,
    start: Vector3,
    startYaw: number,
    readonly tuning: MoveTuning,
  ) {
    this.stamina = tuning.staminaMax;
    const R = physics.R;
    this.body = physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(start.x, start.y, start.z),
    );
    // 碰撞體向上偏移，使剛體原點位於腳底
    this.collider = physics.world.createCollider(
      R.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS)
        .setTranslation(0, CAPSULE_HALF_HEIGHT + CAPSULE_RADIUS, 0)
        .setCollisionGroups(CollisionGroups.player),
      this.body,
    );
    this.cc = physics.world.createCharacterController(0.02);
    this.cc.enableAutostep(0.45, 0.25, false);
    this.cc.enableSnapToGround(0.3);
    this.cc.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.cc.setMinSlopeSlideAngle((62 * Math.PI) / 180);
    this.cc.setApplyImpulsesToDynamicBodies(true);
    this.cc.setCharacterMass(55);
    this.cc.setUp({ x: 0, y: 1, z: 0 });
    this.yaw = startYaw;
    this.applyRotation();
  }

  /** 固定步長更新（輸入方向以鏡頭水平角為準） */
  fixedUpdate(dt: number, input: Input, cameraYaw: number): void {
    const m = this.tuning;
    // 1) 讀取水平輸入 → 世界方向（地面與空中皆可自由轉向）
    let ix = 0;
    let iy = 0;
    let wantDash = false;
    let wantJump = false;
    let holdJump = false;
    this.slowTimer = Math.max(0, this.slowTimer - dt);
    if (!this.controlsEnabled) {
      // 鎖定操作時僅套用重力與減速（仍保留擊飛與物理碰撞）
    } else if (this.scriptedInput) {
      ix = this.scriptedInput.move.x;
      iy = this.scriptedInput.move.y;
      wantDash = this.scriptedInput.sprint;
    } else {
      ix = (input.isDown('moveRight') ? 1 : 0) - (input.isDown('moveLeft') ? 1 : 0);
      iy = (input.isDown('moveForward') ? 1 : 0) - (input.isDown('moveBack') ? 1 : 0);
      wantDash = input.consumePress('dash', 0.14);
      wantJump = input.consumePress('jump', 0.12);
      holdJump = input.isDown('jump');
    }

    const len = Math.hypot(ix, iy);
    const moving = len > 1e-3;
    if (moving) {
      ix /= len;
      iy /= len;
      const s = Math.sin(cameraYaw);
      const c = Math.cos(cameraYaw);
      this.moveDir.set(ix * c - iy * s, 0, -ix * s - iy * c);
    } else {
      this.moveDir.set(0, 0, 0);
    }

    // 2) 計時器更新（衝刺冷卻與 coyote time）
    this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - dt);
    if (this.grounded) {
      this.coyoteTimer = COYOTE_TIME;
      this.jumpsRemaining = 2;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
      if (this.coyoteTimer <= 0 && this.jumpsRemaining === 2) this.jumpsRemaining = 1;
    }

    // 3) 觸發衝刺（地面與空中皆可，0.25 秒持續，0.8 秒冷卻）
    if (wantDash && !this.dashing && this.dashCooldownTimer <= 0) {
      this.dashing = true;
      this.dashTimer = m.dashDuration;
      this.dashCooldownTimer = m.dashCooldown;
      if (moving) this.dashDir.copy(this.moveDir);
      else this.dashDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      this.verticalSpeed = 0;
      this.hovering = false;
    }

    // 4) 二段跳（衝刺期間可立即起跳取消衝刺）
    if (wantJump && (this.coyoteTimer > 0 || this.jumpsRemaining > 0)) {
      const firstJump = this.coyoteTimer > 0;
      this.verticalSpeed = firstJump ? m.jumpSpeed : m.doubleJumpSpeed;
      this.jumpsRemaining = firstJump ? 1 : 0;
      this.coyoteTimer = 0;
      this.grounded = false;
      this.dashing = false;
      this.hovering = false;
    }

    // 5) 水平與垂直速度計算（冰凍減速期間降低移動與衝刺速度）
    const speedMul = this.slowTimer > 0 ? 0.45 : 1.0;
    if (this.dashing) {
      this.dashTimer -= dt;
      this.velocity.copy(this.dashDir).multiplyScalar(m.dashSpeed * speedMul);
      this.verticalSpeed = 0;
      this.hovering = false;
      if (this.dashTimer <= 0) {
        this.dashing = false;
        this.velocity.copy(this.dashDir).multiplyScalar(m.runSpeed * speedMul);
      }
    } else {
      this.target.copy(this.moveDir).multiplyScalar(moving ? m.runSpeed * speedMul : 0);
      const reversing = moving && this.velocity.dot(this.target) < 0;
      const rate = this.grounded
        ? (!moving ? m.decel : reversing ? m.reverseDecel : m.accel)
        : (moving ? m.airAccel : m.airDecel);
      this.velocity.x = moveTowards(this.velocity.x, this.target.x, rate * dt);
      this.velocity.z = moveTowards(this.velocity.z, this.target.z, rate * dt);

      // 懸浮滑翔：空中下降中按住 Space 且體力 > 0
      const canHover = !this.grounded && holdJump && this.verticalSpeed <= 0.5 && this.stamina > 0;
      this.hovering = canHover;
      if (canHover) {
        this.verticalSpeed = moveTowards(this.verticalSpeed, -m.hoverFallSpeed, m.gravity * 1.8 * dt);
        this.stamina = Math.max(0, this.stamina - m.hoverStaminaDrain * dt);
        this.staminaRegenDelay = m.staminaRegenDelay;
      } else {
        if (this.grounded && this.verticalSpeed < 0) this.verticalSpeed = -2;
        this.verticalSpeed = Math.max(-m.maxFallSpeed, this.verticalSpeed - m.gravity * dt);
      }
    }

    // 6) 落地回復體力
    if (this.grounded && !this.hovering) {
      this.staminaRegenDelay = Math.max(0, this.staminaRegenDelay - dt);
      if (this.staminaRegenDelay <= 0) {
        this.stamina = Math.min(m.staminaMax, this.stamina + m.staminaRegen * dt);
      }
    }

    // 7) Rapier 角色控制器解算碰撞（上升或衝刺時關閉貼地吸附避免拉回地面）
    if (this.verticalSpeed > 0 || this.dashing) this.cc.disableSnapToGround();
    else this.cc.enableSnapToGround(0.3);

    this.desired.set(this.velocity.x * dt, this.verticalSpeed * dt, this.velocity.z * dt);
    this.cc.computeColliderMovement(this.collider, this.desired, this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, CollisionGroups.player);
    const mv = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    if (this.grounded && this.verticalSpeed < 0) this.verticalSpeed = 0;
    if (dt > 0 && !this.dashing) {
      const ax = mv.x / dt;
      const az = mv.z / dt;
      if (Math.abs(ax) < Math.abs(this.velocity.x)) this.velocity.x = ax;
      if (Math.abs(az) < Math.abs(this.velocity.z)) this.velocity.z = az;
    }
    const t = this.body.translation();
    this.body.setNextKinematicTranslation({ x: t.x + mv.x, y: t.y + mv.y, z: t.z + mv.z });

    // 8) 轉向：朝移動或衝刺方向平滑旋轉
    const faceDir = this.dashing ? this.dashDir : moving ? this.moveDir : null;
    if (faceDir) {
      const targetYaw = Math.atan2(-faceDir.x, -faceDir.z);
      this.yaw += angleDelta(this.yaw, targetYaw) * damp(m.turnRate, dt);
    }
    this.applyRotation();
  }

  private applyRotation(): void {
    this.q.setFromAxisAngle(UP, this.yaw);
    this.body.setNextKinematicRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w });
  }

  /** 受到技能擊退／擊飛 */
  applyKnockback(impulse: Vector3): void {
    this.dashing = false;
    this.hovering = false;
    this.velocity.x += impulse.x;
    this.velocity.z += impulse.z;
    if (impulse.y > 0) {
      this.verticalSpeed = Math.max(this.verticalSpeed, impulse.y);
      this.grounded = false;
    }
  }

  /** 套用短暫凍結減速（秒） */
  applySlow(sec: number): void {
    this.slowTimer = Math.max(this.slowTimer, sec);
  }

  /** 施法時立即朝向瞄準水平角 */
  faceYaw(yaw: number): void {
    this.yaw = yaw;
    this.applyRotation();
  }

  /** 傳送到指定位置（重生或重新開始時使用） */
  teleport(p: Vector3, yaw: number): void {
    this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    this.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
    this.yaw = yaw;
    this.q.setFromAxisAngle(UP, yaw);
    this.body.setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w }, true);
    this.applyRotation();
    this.velocity.set(0, 0, 0);
    this.verticalSpeed = 0;
    this.dashing = false;
    this.hovering = false;
    this.dashTimer = 0;
    this.dashCooldownTimer = 0;
    this.jumpsRemaining = 2;
    this.stamina = this.tuning.staminaMax;
    this.slowTimer = 0;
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
