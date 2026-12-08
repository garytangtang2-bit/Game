import type { Collider, KinematicCharacterController, RigidBody } from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { MoveTuning } from '../../arena/tuning';
import { angleDelta, damp, moveTowards } from '../../core/MathUtil';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import {
  CHAR_CAPSULE_HALF_HEIGHT, CHAR_CAPSULE_RADIUS, CHAR_CONTROLLER_OFFSET,
  CHAR_SNAP_GROUND_DIST, configureCharacterController, isInsideMainIslandSurface,
  sampleVisualGroundY,
} from '../character/CharacterPhysics';
import type { OpponentPaceTuning } from './OpponentTuning';

const UP = new Vector3(0, 1, 0);

export interface OpponentMoveCmd {
  moveDir: Vector3;
  faceYaw: number;
  wantDash: boolean;
  dashDir: Vector3;
  wantJump: boolean;
  holdHover: boolean;
}

/**
 * 對手移動控制器：使用與主角完全相同的 Rapier 角色控制器與 MoveTuning 參數
 * （跑、二段跳、地面／空中衝刺、懸浮滑翔、擊退與冰凍減速），不允許作弊瞬移。
 */
export class OpponentMover {
  readonly body: RigidBody;
  readonly collider: Collider;
  private readonly cc: KinematicCharacterController;
  readonly velocity = new Vector3();
  verticalSpeed = 0;
  yaw = 0;
  grounded = true;
  dashing = false;
  hovering = false;
  dashTimer = 0;
  dashCooldownTimer = 0;
  jumpsRemaining = 2;
  stamina: number;
  slowTimer = 0;

  private readonly dashDir = new Vector3(0, 0, 1);
  private readonly desired = new Vector3();
  private readonly target = new Vector3();
  private readonly q = new Quaternion();

  constructor(
    private readonly physics: PhysicsWorld,
    start: Vector3,
    readonly tuning: MoveTuning,
    readonly pace: OpponentPaceTuning,
  ) {
    this.stamina = tuning.staminaMax;
    const R = physics.R;
    this.body = physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(start.x, start.y, start.z),
    );
    this.collider = physics.world.createCollider(
      R.ColliderDesc.capsule(CHAR_CAPSULE_HALF_HEIGHT, CHAR_CAPSULE_RADIUS)
        .setTranslation(0, CHAR_CAPSULE_HALF_HEIGHT + CHAR_CAPSULE_RADIUS, 0)
        .setCollisionGroups(CollisionGroups.boss),
      this.body,
    );
    this.cc = physics.world.createCharacterController(CHAR_CONTROLLER_OFFSET);
    configureCharacterController(this.cc, 55);
  }

  /** 匯出 Rapier 角色控制器供安全角色分離使用 */
  get controller(): KinematicCharacterController { return this.cc; }

  fixedUpdate(dt: number, cmd: OpponentMoveCmd | null): void {
    const m = this.tuning;
    this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - dt);
    this.slowTimer = Math.max(0, this.slowTimer - dt);
    if (this.grounded) this.jumpsRemaining = 2;

    const p = this.pace;
    const moving = cmd !== null && cmd.moveDir.lengthSq() > 1e-4;
    if (cmd?.wantDash && !this.dashing && this.dashCooldownTimer <= 0) {
      this.dashing = true;
      this.dashTimer = Math.min(m.dashDuration, p.dashDuration);
      this.dashCooldownTimer = Math.max(m.dashCooldown, p.dodgeCooldownSec);
      this.dashDir.copy(cmd.dashDir.lengthSq() > 1e-4 ? cmd.dashDir : cmd.moveDir).normalize();
      this.verticalSpeed = 0;
      this.hovering = false;
    }
    if (cmd?.wantJump && this.jumpsRemaining > 0) {
      this.verticalSpeed = this.grounded ? m.jumpSpeed : m.doubleJumpSpeed;
      this.jumpsRemaining = Math.max(0, this.jumpsRemaining - 1);
      this.grounded = false;
      this.dashing = false;
      this.hovering = false;
    }

    // 依 OpponentPaceTuning 嚴格限制對手的跑速、懸浮平速與衝刺速度（不作弊瞬移）
    const slowMul = this.slowTimer > 0 ? 0.52 : 1.0;
    const runCap = Math.min(m.runSpeed, p.runSpeed) * slowMul;
    const dashCap = Math.min(m.dashSpeed, p.dashSpeed, 7.0) * slowMul;
    const hoverCap = Math.min(runCap, p.hoverHorizontalSpeed * slowMul);
    if (this.dashing) {
      this.dashTimer -= dt;
      this.velocity.copy(this.dashDir).multiplyScalar(dashCap);
      this.verticalSpeed = 0;
      if (this.dashTimer <= 0) {
        this.dashing = false;
        this.velocity.copy(this.dashDir).multiplyScalar(runCap);
      }
    } else {
      const canHover = !this.grounded && Boolean(cmd?.holdHover) && this.verticalSpeed <= 0.5 && this.stamina > 0;
      this.hovering = canHover;
      const moveCap = canHover ? hoverCap : runCap;
      if (moving && cmd) this.target.copy(cmd.moveDir).multiplyScalar(moveCap);
      else this.target.set(0, 0, 0);
      const rate = this.grounded ? (moving ? m.accel * 0.55 : m.decel * 0.7) : (moving ? m.airAccel * 0.55 : m.airDecel);
      this.velocity.x = moveTowards(this.velocity.x, this.target.x, rate * dt);
      this.velocity.z = moveTowards(this.velocity.z, this.target.z, rate * dt);

      if (canHover) {
        const hoverFall = Math.min(m.hoverFallSpeed, p.hoverFallSpeed);
        this.verticalSpeed = moveTowards(this.verticalSpeed, -hoverFall, m.gravity * 1.8 * dt);
        this.stamina = Math.max(0, this.stamina - m.hoverStaminaDrain * dt);
      } else {
        if (this.grounded && this.verticalSpeed < 0) this.verticalSpeed = -2;
        this.verticalSpeed = Math.max(-m.maxFallSpeed, this.verticalSpeed - m.gravity * dt);
      }
    }
    if (this.grounded && !this.hovering) {
      this.stamina = Math.min(m.staminaMax, this.stamina + m.staminaRegen * dt);
    }

    if (this.verticalSpeed > 0 || this.dashing) this.cc.disableSnapToGround();
    else this.cc.enableSnapToGround(CHAR_SNAP_GROUND_DIST);
    this.desired.set(this.velocity.x * dt, this.verticalSpeed * dt, this.velocity.z * dt);
    this.cc.computeColliderMovement(this.collider, this.desired, this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, CollisionGroups.boss);
    const mv = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    if (this.grounded && this.verticalSpeed < 0) this.verticalSpeed = 0;
    if (dt > 1e-5) {
      const ax = mv.x / dt;
      const az = mv.z / dt;
      if (Math.abs(ax) < Math.abs(this.velocity.x)) this.velocity.x = ax;
      if (Math.abs(az) < Math.abs(this.velocity.z)) this.velocity.z = az;
    }
    const t = this.body.translation();
    let nx = t.x + mv.x;
    let ny = t.y + mv.y;
    let nz = t.z + mv.z;
    if (this.grounded && isInsideMainIslandSurface(nx, nz, 1.8)) {
      const visualY = sampleVisualGroundY(nx, nz);
      if (ny < visualY && visualY - ny < 0.28) ny = visualY;
    }
    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });

    if (cmd) this.yaw += angleDelta(this.yaw, cmd.faceYaw) * damp(m.turnRate, dt);
    this.q.setFromAxisAngle(UP, this.yaw);
    this.body.setNextKinematicRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w });
  }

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

  applySlow(sec: number): void {
    this.slowTimer = Math.max(this.slowTimer, sec);
  }

  reset(p: Vector3, yaw: number): void {
    this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    this.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
    this.yaw = yaw;
    this.q.setFromAxisAngle(UP, yaw);
    this.body.setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w }, true);
    this.body.setNextKinematicRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w });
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
}
