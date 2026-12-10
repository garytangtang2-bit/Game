import type { Collider, KinematicCharacterController, RigidBody } from '@dimforge/rapier3d-compat';
import { Quaternion, Vector2, Vector3 } from 'three';
import { islandEdgeRadius, sampleIslandHeight } from '../../arena/islandGeo';
import type { MoveTuning } from '../../arena/tuning';
import type { Input } from '../../core/Input';
import { angleDelta, damp, moveTowards } from '../../core/MathUtil';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import {
  CHAR_CAPSULE_HALF_HEIGHT, CHAR_CAPSULE_RADIUS, CHAR_CONTROLLER_OFFSET,
  CHAR_SNAP_GROUND_DIST, configureCharacterController, isInsideMainIslandSurface,
  sampleVisualGroundY,
} from '../character/CharacterPhysics';

const UP = new Vector3(0, 1, 0);
/** 離地寬容時間（秒） */
const COYOTE_TIME = 0.1;
/** 飛行參數：一般速度、加減速慣性時間、自動降落離地門檻、高度上限 */
const FLIGHT_BASE_SPEED = 12.0;
/**
 * 飛行瞬移（Gary 12-10 F11：「撳實 Shift 加速好土炮，冇瞬移感」）：
 * 撳一下＝0.12 s 內閃 9 m（75 m/s，有殘影）；撳住＝閃完停 0.35 s 再閃，一下一下咁閃。
 * 位移照樣經 Rapier 角色控制器解算，唔會穿牆。
 */
const FLIGHT_BLINK_DIST = 9;
const FLIGHT_BLINK_SEC = 0.12;
const FLIGHT_BLINK_PAUSE = 0.35;
const FLIGHT_ACCEL_SEC = 0.25;
const FLIGHT_BRAKE_SEC = 0.35;
const FLIGHT_HOLD_ENTER_SEC = 0.25;
const FLIGHT_LAND_ALTITUDE = 0.6;
/** 飛行時完全放手（冇移動、冇升降）嘅自動緩降速度 m/s：試玩者反映「飛起之後降唔落嚟」 */
const FLIGHT_IDLE_SINK = 3.0;
/** 貼地飛（離地 < FLIGHT_LAND_ALTITUDE）又冇撳上升超過呢個秒數，就自動著陸 */
const FLIGHT_SKIM_LAND_SEC = 0.6;
const FLIGHT_MAX_HEIGHT = 60.0;

/** 匯出給動畫系統（T9a2）讀取的唯讀飛行狀態 */
export interface PlayerFlightState {
  readonly isFlying: boolean;
  readonly isBoosting: boolean;
  /** 世界速度向量（m/s，含垂直分量） */
  readonly worldVelocity: Readonly<Vector3>;
  /** 角色本地加速度向量（m/s²，X=右、Y=上、Z=前） */
  readonly localAcceleration: Readonly<Vector3>;
  /** 離地高度（m） */
  readonly altitude: number;
}

export type FlightEventListener = () => void;

/**
 * 主角移動與飛行控制（固定步長）：
 * - 動作 MMO strafe 模式：角色持續面向鏡頭水平方向（準星方位）
 * - 地面：WASD 移動、Space 跳躍、Shift 閃避（衝刺位移；無敵幀、殘影由 PlayerFeel 處理）
 * - 受擊（T13b）：獨立擊退速度軌道（按傷害 1–4 m）、重擊硬直、大落差落地硬直
 * - 飛行：空中再按 Space 或按住 0.25 秒起飛；無重力、W 依鏡頭 pitch 前飛、Space 升、C 降、Shift 2× 加速；
 *         加速 0.25 s／煞停 0.35 s 慣性；下降至離地 < 0.6 m 自動降落；上限 60 m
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
  dashTimer = 0;
  dashCooldownTimer = 0;
  slowTimer = 0;
  controlsEnabled = true;
  readonly moveDir = new Vector3();
  /** 基準測試用腳本輸入 */
  scriptedInput: { move: Vector2; sprint: boolean } | null = null;

  private _isFlying = false;
  private _isBoosting = false;
  private _altitude = 0;
  private flightAge = 0;
  private airJumpHoldTimer = 0;
  private justJumpedTimer = 0;
  private coyoteTimer = 0;

  private readonly _worldVelocity = new Vector3();
  private readonly _prevWorldVelocity = new Vector3();
  private readonly _localAcceleration = new Vector3();
  private readonly dashDir = new Vector3(0, 0, -1);
  private readonly desired = new Vector3();
  private readonly target = new Vector3();
  private readonly tmpFwd = new Vector3();
  private readonly tmpRight = new Vector3();
  private readonly tmpFlyInput = new Vector3();
  private readonly q = new Quaternion();
  private readonly flightEnterListeners = new Set<FlightEventListener>();
  private readonly flightExitListeners = new Set<FlightEventListener>();

  // ── T13b 受擊手感：擊退（獨立速度軌道，唔會俾地面加減速食咗）、硬直、落地硬直 ──
  private readonly kbDir = new Vector3();
  private kbSpeed = 0;
  private kbTimer = 0;
  private kbDuration = 0.25;
  private staggerTimer = 0;
  /** 貼地飛累積秒數（見 FLIGHT_SKIM_LAND_SEC） */
  private flightSkimTimer = 0;
  /** 今格飛行有冇撳上升（solveMovement 判斷貼地著陸用） */
  private flightHoldAscend = false;
  private landLagTimer = 0;
  /** 今次衝刺（閃避）已經過秒數 */
  private dashAge = 0;
  /** 飛行瞬移：剩餘時間、已閃時間、兩閃之間冷卻、方向 */
  private blinkTimer = 0;
  private blinkAge = 0;
  private blinkCooldown = 0;
  private readonly blinkDir = new Vector3();
  private forceDashNext = false;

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
    // 碰撞體向上偏移，使剛體原點精準位於腳底（總高 1.40 m、半徑 0.46 m，完整包覆兜帽、肩披與腰袋）
    this.collider = physics.world.createCollider(
      R.ColliderDesc.capsule(CHAR_CAPSULE_HALF_HEIGHT, CHAR_CAPSULE_RADIUS)
        .setTranslation(0, CHAR_CAPSULE_HALF_HEIGHT + CHAR_CAPSULE_RADIUS, 0)
        .setCollisionGroups(CollisionGroups.player),
      this.body,
    );
    this.cc = physics.world.createCharacterController(CHAR_CONTROLLER_OFFSET);
    configureCharacterController(this.cc, 55);
    this.yaw = startYaw;
    this.applyRotation();
  }

  /** 匯出 Rapier 角色控制器供安全角色分離計算使用 */
  get controller(): KinematicCharacterController { return this.cc; }

  get isFlying(): boolean { return this._isFlying; }
  get isBoosting(): boolean { return this._isBoosting; }
  get altitude(): number { return this._altitude; }
  /** 相容舊動畫欄位：飛行狀態暫映射為 hovering 以播放 Jump_Idle 過渡 */
  get hovering(): boolean { return this._isFlying; }
  get worldVelocity(): Readonly<Vector3> { return this._worldVelocity; }
  get localAcceleration(): Readonly<Vector3> { return this._localAcceleration; }

  get flightState(): PlayerFlightState {
    return {
      isFlying: this._isFlying,
      isBoosting: this._isBoosting,
      worldVelocity: this._worldVelocity,
      localAcceleration: this._localAcceleration,
      altitude: this._altitude,
    };
  }

  onFlightEnter(listener: FlightEventListener): () => void {
    this.flightEnterListeners.add(listener);
    return () => { this.flightEnterListeners.delete(listener); };
  }

  onFlightExit(listener: FlightEventListener): () => void {
    this.flightExitListeners.add(listener);
    return () => { this.flightExitListeners.delete(listener); };
  }

  /** 固定步長更新（strafe 朝向鏡頭水平角，飛行時按鏡頭 3D 方向移動） */
  fixedUpdate(dt: number, input: Input, cameraYaw: number, cameraLookDir?: Vector3): void {
    const m = this.tuning;
    this._prevWorldVelocity.copy(this._worldVelocity);
    this.slowTimer = Math.max(0, this.slowTimer - dt);
    this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - dt);
    this.justJumpedTimer = Math.max(0, this.justJumpedTimer - dt);
    this.staggerTimer = Math.max(0, this.staggerTimer - dt);
    this.landLagTimer = Math.max(0, this.landLagTimer - dt);
    if (this.dashing) this.dashAge += dt;
    // 擊退中或大落差落地硬直：暫時唔收輸入（重力、碰撞照計）
    const hurtLocked = this.kbTimer > 0 || this.landLagTimer > 0;

    let ix = 0;
    let iy = 0;
    let wantDash = false;
    let holdShift = false;
    let wantJump = false;
    let holdJump = false;
    let holdDescend = false;

    if (!this.controlsEnabled || hurtLocked) {
      // 鎖定操作時僅套用重力與減速（仍保留擊飛與物理碰撞）
    } else if (this.scriptedInput) {
      ix = this.scriptedInput.move.x;
      iy = this.scriptedInput.move.y;
      wantDash = this.scriptedInput.sprint;
    } else {
      ix = (input.isDown('moveRight') ? 1 : 0) - (input.isDown('moveLeft') ? 1 : 0);
      iy = (input.isDown('moveForward') ? 1 : 0) - (input.isDown('moveBack') ? 1 : 0);
      wantDash = input.consumePress('dash', 0.14);
      holdShift = input.isDown('dash');
      wantJump = input.consumePress('jump', 0.12);
      holdJump = input.isDown('jump');
      holdDescend = input.isDown('descend');
    }
    // 重擊硬直：唔准閃避／起跳（移速另外減慢）
    if (this.staggerTimer > 0) {
      wantDash = false;
      wantJump = false;
    }
    // 除錯：下一步強制觸發地面閃避
    if (this.forceDashNext) {
      wantDash = true;
      this.forceDashNext = false;
    }

    const len = Math.hypot(ix, iy);
    const moving = len > 1e-3;
    const s = Math.sin(cameraYaw);
    const c = Math.cos(cameraYaw);
    if (moving) {
      const nx = ix / len;
      const ny = iy / len;
      this.moveDir.set(nx * c - ny * s, 0, -nx * s - ny * c);
    } else {
      this.moveDir.set(0, 0, 0);
    }

    // 測量目前離地高度
    this._altitude = this.sampleAltitude();
    const speedMul = (this.slowTimer > 0 ? 0.45 : 1.0) * (this.staggerTimer > 0 ? 0.4 : 1.0);

    // 空中進入飛行：二段按 Space 或空中按住 Space 滿 0.25 秒
    if (!this._isFlying && !this.grounded && this.controlsEnabled && !this.scriptedInput) {
      if (holdJump) this.airJumpHoldTimer += dt;
      else this.airJumpHoldTimer = 0;
      const doubleTap = wantJump && this.justJumpedTimer <= 0;
      const heldLong = this.airJumpHoldTimer >= FLIGHT_HOLD_ENTER_SEC;
      if (doubleTap || heldLong) {
        this.enterFlight();
      }
    } else if (this.grounded) {
      this.airJumpHoldTimer = 0;
    }

    if (this.kbTimer > 0) {
      this.stepKnockback(dt);
    } else if (this._isFlying) {
      this.stepFlight(dt, ix, iy, holdJump, holdDescend, holdShift, wantDash, cameraYaw, cameraLookDir, speedMul);
    } else {
      this.stepGround(dt, moving, wantDash, wantJump, speedMul);
    }

    // 執行 Rapier 角色控制器解算碰撞並寫入下一幀運動學位移
    const kbWanted = this.kbTimer > 0 ? Math.hypot(this.velocity.x, this.velocity.z) : 0;
    this.solveMovement(dt, holdDescend);
    // 擊退撞牆：被牆食咗大部分速度就即刻收掣，唔好逐步頂住牆
    if (kbWanted > 0.5 && Math.hypot(this.velocity.x, this.velocity.z) < kbWanted * 0.3) {
      this.kbTimer = 0;
    }

    // 角色朝向：非腳本測試時嚴格朝向鏡頭水平方位（動作 MMO strafe 模式）
    if (this.scriptedInput && moving) {
      const targetYaw = Math.atan2(-this.moveDir.x, -this.moveDir.z);
      this.yaw += angleDelta(this.yaw, targetYaw) * damp(m.turnRate, dt);
    } else if (this.controlsEnabled) {
      this.yaw += angleDelta(this.yaw, cameraYaw) * damp(28, dt);
    }
    this.applyRotation();

    // 更新世界速度與角色本地加速度（供動畫系統做前傾與 banking）
    this._worldVelocity.set(this.velocity.x, this.verticalSpeed, this.velocity.z);
    if (dt > 1e-5) {
      const ax = (this._worldVelocity.x - this._prevWorldVelocity.x) / dt;
      const ay = (this._worldVelocity.y - this._prevWorldVelocity.y) / dt;
      const az = (this._worldVelocity.z - this._prevWorldVelocity.z) / dt;
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      this._localAcceleration.set(ax * rx + az * rz, ay, ax * fx + az * fz);
    }
  }

  private enterFlight(): void {
    this._isFlying = true;
    this._isBoosting = false;
    this.dashing = false;
    this.grounded = false;
    this.flightAge = 0;
    this.airJumpHoldTimer = 0;
    // 起飛瞬間取消下墜並給輕微升力，避免低空起飛立刻觸發降落
    this.verticalSpeed = Math.max(2.2, this.verticalSpeed);
    for (const fn of this.flightEnterListeners) fn();
  }

  private exitFlight(): void {
    if (!this._isFlying) return;
    this._isFlying = false;
    this._isBoosting = false;
    this.flightAge = 0;
    this.flightSkimTimer = 0;
    this.airJumpHoldTimer = 0;
    for (const fn of this.flightExitListeners) fn();
  }

  private stepFlight(
    dt: number,
    ix: number,
    iy: number,
    holdAscend: boolean,
    holdDescend: boolean,
    holdShift: boolean,
    pressShift: boolean,
    cameraYaw: number,
    cameraLookDir: Vector3 | undefined,
    speedMul: number,
  ): void {
    this.flightAge += dt;
    this.blinkCooldown = Math.max(0, this.blinkCooldown - dt);
    // 瞬移取代舊「撳住 2 倍加速」：只有閃緊嗰 0.12 s 算加速（速度線、鏡頭 FOV 用）
    this._isBoosting = this.blinkTimer > 0;
    const maxSpeed = FLIGHT_BASE_SPEED * speedMul;

    // W／S 沿鏡頭 3D 視線方向前進或後退（含 pitch，實現「望邊飛邊」）；A／D 沿鏡頭水平右側
    if (cameraLookDir && cameraLookDir.lengthSq() > 1e-4) {
      this.tmpFwd.copy(cameraLookDir).normalize();
    } else {
      this.tmpFwd.set(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
    }
    this.tmpRight.set(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));

    const vertIn = (holdAscend ? 1 : 0) - (holdDescend ? 1 : 0);
    this.tmpFlyInput.set(0, vertIn, 0)
      .addScaledVector(this.tmpFwd, iy)
      .addScaledVector(this.tmpRight, ix);
    const inLen = this.tmpFlyInput.length();
    if (inLen > 1) this.tmpFlyInput.divideScalar(inLen);

    // 開始瞬移：撳落嗰下，或者撳住而冷卻完
    if (this.blinkTimer <= 0 && this.blinkCooldown <= 0 && this.controlsEnabled && (pressShift || holdShift)) {
      if (inLen > 0.1) this.blinkDir.copy(this.tmpFlyInput).normalize();
      else this.blinkDir.copy(this.tmpFwd);
      this.blinkTimer = FLIGHT_BLINK_SEC;
      this.blinkAge = 0;
      this._isBoosting = true;
    }
    if (this.blinkTimer > 0) {
      // 閃緊：等速直衝（唔行慣性），完咗以一般飛行速度順住方向滑出，冷卻 0.35 s
      const v = (FLIGHT_BLINK_DIST / FLIGHT_BLINK_SEC) * speedMul;
      this.blinkTimer -= dt;
      this.blinkAge += dt;
      const out = this.blinkTimer > 0 ? v : FLIGHT_BASE_SPEED * speedMul;
      this.velocity.x = this.blinkDir.x * out;
      this.verticalSpeed = this.blinkDir.y * out;
      this.velocity.z = this.blinkDir.z * out;
      if (this.blinkTimer <= 0) this.blinkCooldown = FLIGHT_BLINK_PAUSE;
      if (this.body.translation().y >= FLIGHT_MAX_HEIGHT && this.verticalSpeed > 0) this.verticalSpeed = 0;
      return;
    }

    const tx = this.tmpFlyInput.x * maxSpeed;
    // 完全放手就慢慢降落，唔使識得撳 C 都落得返地
    const ty = inLen < 1e-3 ? -FLIGHT_IDLE_SINK : this.tmpFlyInput.y * maxSpeed;
    const tz = this.tmpFlyInput.z * maxSpeed;
    this.flightHoldAscend = holdAscend;

    // 慣性控制：加速 0.25 秒到達目標速、煞停 0.35 秒歸零
    const dvx = tx - this.velocity.x;
    const dvy = ty - this.verticalSpeed;
    const dvz = tz - this.velocity.z;
    const dvLen = Math.hypot(dvx, dvy, dvz);
    if (dvLen > 1e-4) {
      const curSpd = Math.hypot(this.velocity.x, this.verticalSpeed, this.velocity.z);
      const tgtSpd = Math.hypot(tx, ty, tz);
      const isBraking = inLen < 1e-3 || tgtSpd < curSpd * 0.98;
      const rate = maxSpeed / (isBraking ? FLIGHT_BRAKE_SEC : FLIGHT_ACCEL_SEC);
      const step = Math.min(dvLen, rate * dt) / dvLen;
      this.velocity.x += dvx * step;
      this.verticalSpeed += dvy * step;
      this.velocity.z += dvz * step;
    }

    // 高度上限：場地以上 60 m
    const curY = this.body.translation().y;
    if (curY >= FLIGHT_MAX_HEIGHT && this.verticalSpeed > 0) {
      this.verticalSpeed = 0;
    }
  }

  private stepGround(
    dt: number,
    moving: boolean,
    wantDash: boolean,
    wantJump: boolean,
    speedMul: number,
  ): void {
    const m = this.tuning;
    this._isBoosting = false;
    if (this.grounded) this.coyoteTimer = COYOTE_TIME;
    else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

    // 地面衝刺（0.25 s 持續、0.8 s 冷卻）
    if (wantDash && !this.dashing && this.dashCooldownTimer <= 0) {
      this.dashing = true;
      this.dashAge = 0;
      this.dashTimer = m.dashDuration;
      this.dashCooldownTimer = m.dashCooldown;
      if (moving) this.dashDir.copy(this.moveDir);
      else this.dashDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      this.verticalSpeed = 0;
    }

    // 地面起跳（含 coyote time）
    if (wantJump && this.coyoteTimer > 0) {
      this.verticalSpeed = m.jumpSpeed;
      this.coyoteTimer = 0;
      this.grounded = false;
      this.dashing = false;
      this.justJumpedTimer = 0.08;
      this.airJumpHoldTimer = 0;
    }

    if (this.dashing) {
      this.dashTimer -= dt;
      this.velocity.copy(this.dashDir).multiplyScalar(m.dashSpeed * speedMul);
      this.verticalSpeed = 0;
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
      if (this.grounded && this.verticalSpeed < 0) this.verticalSpeed = -2;
      this.verticalSpeed = Math.max(-m.maxFallSpeed, this.verticalSpeed - m.gravity * dt);
    }

    if (this.grounded) {
      this.stamina = Math.min(m.staminaMax, this.stamina + m.staminaRegen * dt);
    }
  }

  /**
   * 擊退步進：速度由 v0 線性減到 0（總位移 = v0·T／2），完全覆寫水平速度，
   * 所以唔會好似舊版咁俾地面減速（52 m/s²）喺 0.1 秒內食晒。地面照計重力；飛行中垂直速度慢慢收返 0。
   */
  private stepKnockback(dt: number): void {
    this.kbTimer = Math.max(0, this.kbTimer - dt);
    const k = this.kbTimer / Math.max(0.01, this.kbDuration);
    this.dashing = false;
    this._isBoosting = false;
    this.velocity.set(this.kbDir.x * this.kbSpeed * k, 0, this.kbDir.z * this.kbSpeed * k);
    if (this._isFlying) {
      this.verticalSpeed = moveTowards(this.verticalSpeed, 0, 18 * dt);
    } else {
      if (this.grounded && this.verticalSpeed < 0) this.verticalSpeed = -2;
      this.verticalSpeed = Math.max(-this.tuning.maxFallSpeed, this.verticalSpeed - this.tuning.gravity * dt);
    }
  }

  private solveMovement(dt: number, holdDescend: boolean): void {
    if (this._isFlying || this.verticalSpeed > 0 || this.dashing) this.cc.disableSnapToGround();
    else this.cc.enableSnapToGround(CHAR_SNAP_GROUND_DIST);

    this.desired.set(this.velocity.x * dt, this.verticalSpeed * dt, this.velocity.z * dt);
    this.cc.computeColliderMovement(
      this.collider,
      this.desired,
      this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS,
      CollisionGroups.player,
    );
    const mv = this.cc.computedMovement();
    const nowGrounded = this.cc.computedGrounded();

    const t = this.body.translation();
    let nx = t.x + mv.x;
    let ny = t.y + mv.y;
    let nz = t.z + mv.z;

    if (this._isFlying) {
      if (ny > FLIGHT_MAX_HEIGHT) {
        ny = FLIGHT_MAX_HEIGHT;
        if (this.verticalSpeed > 0) this.verticalSpeed = 0;
      }
      // 撞牆阻擋時同步修正對應速度分量，避免貼牆滑出異常慣性
      if (dt > 1e-5) {
        const ax = mv.x / dt;
        const ay = mv.y / dt;
        const az = mv.z / dt;
        if (Math.abs(ax) < Math.abs(this.velocity.x)) this.velocity.x = ax;
        if (Math.abs(ay) < Math.abs(this.verticalSpeed)) this.verticalSpeed = ay;
        if (Math.abs(az) < Math.abs(this.velocity.z)) this.velocity.z = az;
      }
      this._altitude = this.sampleAltitudeAt(nx, ny, nz);
      const descending = this.verticalSpeed < -0.15 || holdDescend || nowGrounded;
      // 貼地飛：以前要「向下」先當著陸，貼住地向前飛就會一直留喺飛行姿勢（對腳吊住唔郁、身體前傾亂擰）
      if (this._altitude < FLIGHT_LAND_ALTITUDE && !this.flightHoldAscend) this.flightSkimTimer += dt;
      else this.flightSkimTimer = 0;
      const skimLand = this.flightSkimTimer >= FLIGHT_SKIM_LAND_SEC;
      if (this.flightAge > 0.2 && (descending || skimLand) && this._altitude < FLIGHT_LAND_ALTITUDE) {
        this.exitFlight();
        this.grounded = nowGrounded;
      } else {
        this.grounded = false;
      }
    } else {
      this.grounded = nowGrounded;
      if (this.grounded && this.verticalSpeed < 0) this.verticalSpeed = 0;
      // 含衝刺時亦裁剪被牆面阻擋的水平速度分量，防止衝刺貼牆連續頂入
      if (dt > 1e-5) {
        const ax = mv.x / dt;
        const az = mv.z / dt;
        if (Math.abs(ax) < Math.abs(this.velocity.x)) this.velocity.x = ax;
        if (Math.abs(az) < Math.abs(this.velocity.z)) this.velocity.z = az;
      }
      // 貼地修正：於主浮空島地表站立時對齊視覺地面（含石板路表層），避免粗碰撞網格導致腳部下陷
      if (this.grounded && isInsideMainIslandSurface(nx, nz, 1.8)) {
        const visualY = sampleVisualGroundY(nx, nz);
        if (ny < visualY && visualY - ny < 0.28) ny = visualY;
      }
      this._altitude = this.grounded ? 0 : this.sampleAltitudeAt(nx, ny, nz);
    }

    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
  }

  private sampleAltitude(): number {
    const t = this.body.translation();
    return this.sampleAltitudeAt(t.x, t.y, t.z);
  }

  private sampleAltitudeAt(x: number, y: number, z: number): number {
    const ray = new this.physics.R.Ray({ x, y: y + 0.22, z }, { x: 0, y: -1, z: 0 });
    const hit = this.physics.world.castRay(
      ray, 90, true, this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, CollisionGroups.groundQuery,
    );
    if (hit) return Math.max(0, hit.timeOfImpact - 0.22);
    const r = Math.hypot(x, z);
    if (r < islandEdgeRadius(Math.atan2(z, x))) {
      return Math.max(0, y - sampleIslandHeight(x, z));
    }
    return Math.max(0, y + 12);
  }

  private applyRotation(): void {
    this.q.setFromAxisAngle(UP, this.yaw);
    this.body.setNextKinematicRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w });
  }

  applyKnockback(impulse: Vector3): void {
    this.dashing = false;
    this.velocity.x += impulse.x;
    this.velocity.z += impulse.z;
    if (impulse.y > 0) {
      this.verticalSpeed = Math.max(this.verticalSpeed, impulse.y);
      this.grounded = false;
    }
  }

  /**
   * T13b 受擊擊退：沿水平單位方向 (dirX, dirZ) 喺 durationSec 內滑行 distanceM 米；
   * lift＞0 時輕微彈起（只限地面）；staggerSec 為之後減速、禁閃避／跳嘅硬直時間。
   */
  applyHurtKnockback(
    dirX: number, dirZ: number, distanceM: number, durationSec: number, lift: number, staggerSec: number,
  ): void {
    const len = Math.hypot(dirX, dirZ);
    if (len < 1e-4) return;
    this.kbDir.set(dirX / len, 0, dirZ / len);
    this.kbDuration = Math.max(0.08, durationSec);
    this.kbTimer = this.kbDuration;
    // 線性減速：位移 = v0 × T ／ 2 → v0 = 2D ／ T
    this.kbSpeed = (2 * Math.max(0, distanceM)) / this.kbDuration;
    this.dashing = false;
    this.dashTimer = 0;
    if (lift > 0 && !this._isFlying) {
      this.verticalSpeed = Math.max(this.verticalSpeed, lift);
      this.grounded = false;
    }
    this.staggerTimer = Math.max(this.staggerTimer, staggerSec);
  }

  /** 大落差落地硬直（秒）：期間唔收輸入，地面減速照計 */
  applyLandingLag(sec: number): void {
    this.landLagTimer = Math.max(this.landLagTimer, sec);
  }

  /** 除錯：下一個固定步強制觸發地面閃避（照計冷卻） */
  debugForceDash(): void {
    this.forceDashNext = true;
  }

  /** 今次閃避已經過秒數（未閃避時為 0） */
  get dashElapsed(): number { return this.dashing ? this.dashAge : 0; }
  /** 飛行瞬移中（殘影用） */
  get blinking(): boolean { return this._isFlying && this.blinkTimer > 0; }
  get blinkElapsed(): number { return this.blinkTimer > 0 ? this.blinkAge : 0; }
  get knockbackRemaining(): number { return this.kbTimer; }
  get staggerRemaining(): number { return this.staggerTimer; }
  get landingLagRemaining(): number { return this.landLagTimer; }

  applySlow(sec: number): void {
    this.slowTimer = Math.max(this.slowTimer, sec);
  }

  faceYaw(yaw: number): void {
    this.yaw = yaw;
    this.applyRotation();
  }

  teleport(p: Vector3, yaw: number): void {
    this.exitFlight();
    this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    this.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
    this.yaw = yaw;
    this.q.setFromAxisAngle(UP, yaw);
    this.body.setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w }, true);
    this.applyRotation();
    this.velocity.set(0, 0, 0);
    this._worldVelocity.set(0, 0, 0);
    this._prevWorldVelocity.set(0, 0, 0);
    this._localAcceleration.set(0, 0, 0);
    this.verticalSpeed = 0;
    this.dashing = false;
    this.dashTimer = 0;
    this.dashCooldownTimer = 0;
    this.airJumpHoldTimer = 0;
    this.justJumpedTimer = 0;
    this.stamina = this.tuning.staminaMax;
    this.slowTimer = 0;
    this.kbTimer = 0;
    this.kbSpeed = 0;
    this.staggerTimer = 0;
    this.landLagTimer = 0;
    this.dashAge = 0;
    this.forceDashNext = false;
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
