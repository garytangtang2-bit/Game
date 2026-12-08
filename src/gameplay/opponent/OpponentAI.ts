import { Vector3 } from 'three';
import { islandEdgeRadius } from '../../arena/islandGeo';
import type { AiTuning, SkillTuning } from '../../arena/tuning';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { CombatSkillKind, SkillHazard } from '../combat/types';
import type { OpponentMoveCmd } from './OpponentMover';
import type { OpponentPaceTuning } from './OpponentTuning';

export type AiState = 'strafe' | 'approach' | 'retreat' | 'castWindup' | 'cast' | 'dodgeTell' | 'dodge';

export interface AiDecision {
  readonly cmd: OpponentMoveCmd;
  readonly castElement: CombatSkillKind | null;
  readonly state: AiState;
  /** 施法站定前搖進度（0..1，供對手雙手／符文明顯蓄力預告） */
  readonly castWindupProgress: number;
  /** 閃避前下蹲／閃光預告進度（0..1） */
  readonly dodgeTellProgress: number;
  /** 剛進入閃避預告瞬間（觸發一次短閃） */
  readonly dodgeTellStarted: boolean;
}

/** 各技能估算投射物速度（m/s；範圍預警設為 0 視為可預見慢速威脅，高速冰矢 56 不閃避） */
const SKILL_HAZARD_SPEED: Readonly<Record<CombatSkillKind, number>> = {
  fire: 28,
  ice: 56,
  lightning: 0,
  wind: 20,
  earth: 0,
  ultimate: 0,
};

/**
 * 對手法師狀態機 AI：
 * - 保持 12–20 m 距離繞圈走位（殘血時拉近至 10–16 m 並更進取）
 * - 使用前向／側向 raycast 避開建築障礙與浮空島懸崖邊緣
 * - 具備視線檢查、與玩家相同嘅能量與冷卻限制
 * - 偵測飛來的火龍捲／冰川突刺，依難度機率觸發垂直衝刺閃避
 */
export class OpponentAI {
  state: AiState = 'strafe';
  energy: number;
  fireCooldown = 0;
  iceCooldown = 0;
  lightningCooldown = 0;
  windCooldown = 0;
  earthCooldown = 0;

  private strafeSign = 1;
  private strafeBeatTimer = 1.5;
  private castThinkTimer = 0.9;
  private castWindupTimer = 0;
  private castWindupTotal = 0.52;
  private pendingCastElement: CombatSkillKind | null = null;
  private dodgeCheckTimer = 0;
  private dodgeCooldownGuard = 0;
  private dodgeTellTimer = 0;
  private dodgeTellTotal = 0.22;
  private readonly pendingDodgeDir = new Vector3();
  private readonly moveDir = new Vector3();
  private readonly dashDir = new Vector3();
  private readonly toPlayer = new Vector3();
  private readonly perp = new Vector3();

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly skillTuning: SkillTuning,
    private readonly aiTuning: AiTuning,
    private readonly pace: OpponentPaceTuning,
  ) {
    this.energy = skillTuning.energyMax;
  }

  reset(): void {
    this.state = 'strafe';
    this.energy = this.skillTuning.energyMax;
    this.fireCooldown = 0.8;
    this.iceCooldown = 0.8;
    this.lightningCooldown = 1.6;
    this.windCooldown = 1.2;
    this.earthCooldown = 2.2;
    this.strafeSign = Math.random() < 0.5 ? 1 : -1;
    this.strafeBeatTimer = this.rollStrafeDuration();
    this.castThinkTimer = 0.9;
    this.castWindupTimer = 0;
    this.pendingCastElement = null;
    this.dodgeCheckTimer = 0;
    this.dodgeCooldownGuard = 0;
    this.dodgeTellTimer = 0;
    this.pendingDodgeDir.set(0, 0, 0);
  }

  private rollStrafeDuration(): number {
    const lo = Math.max(0.6, this.pace.strafeDurationMin);
    const hi = Math.max(lo, this.pace.strafeDurationMax);
    return lo + Math.random() * (hi - lo);
  }

  decide(
    dt: number,
    selfPos: Vector3,
    playerPos: Vector3,
    hpRatio: number,
    dashReady: boolean,
    grounded: boolean,
    hazards: readonly SkillHazard[],
    ultReady = false,
  ): AiDecision {
    const st = this.skillTuning;
    const lowHp = hpRatio < 0.4;
    this.energy = Math.min(st.energyMax, this.energy + st.energyRegen * dt);
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.iceCooldown = Math.max(0, this.iceCooldown - dt);
    this.lightningCooldown = Math.max(0, this.lightningCooldown - dt);
    this.windCooldown = Math.max(0, this.windCooldown - dt);
    this.earthCooldown = Math.max(0, this.earthCooldown - dt);
    this.dodgeCheckTimer = Math.max(0, this.dodgeCheckTimer - dt);
    this.dodgeCooldownGuard = Math.max(0, this.dodgeCooldownGuard - dt);
    this.strafeBeatTimer -= dt;

    this.toPlayer.set(playerPos.x - selfPos.x, 0, playerPos.z - selfPos.z);
    const dist = Math.max(0.01, this.toPlayer.length());
    this.toPlayer.divideScalar(dist);
    this.perp.set(-this.toPlayer.z * this.strafeSign, 0, this.toPlayer.x * this.strafeSign);
    const faceYaw = Math.atan2(-this.toPlayer.x, -this.toPlayer.z);

    let wantDash = false;
    let dodgeTellStarted = false;
    let dodgeTellProgress = 0;
    let castWindupProgress = 0;
    let castElement: CombatSkillKind | null = null;
    this.dashDir.set(0, 0, 0);
    this.moveDir.set(0, 0, 0);

    // 1) 若正在閃避預告（下蹲／閃光 0.22 s），預告結束即觸發側向衝刺
    if (this.dodgeTellTimer > 0) {
      this.dodgeTellTimer = Math.max(0, this.dodgeTellTimer - dt);
      dodgeTellProgress = 1 - this.dodgeTellTimer / Math.max(0.05, this.dodgeTellTotal);
      this.state = 'dodgeTell';
      if (this.dodgeTellTimer <= 0) {
        this.dashDir.copy(this.pendingDodgeDir);
        wantDash = true;
        this.dodgeCooldownGuard = Math.max(3.0, this.pace.dodgeCooldownSec);
        this.state = 'dodge';
      }
      return {
        cmd: { moveDir: this.moveDir, faceYaw, wantDash, dashDir: this.dashDir, wantJump: false, holdHover: false },
        castElement: null, state: this.state, castWindupProgress: 0, dodgeTellProgress, dodgeTellStarted: false,
      };
    }

    // 2) 偵測慢速可見來襲技能：機率 ≤ 0.35、每 ≥ 3 s 最多一次、絕不閃避普攻
    if (dashReady && this.dodgeCheckTimer <= 0 && this.dodgeCooldownGuard <= 0 && this.castWindupTimer <= 0) {
      const threat = this.findIncomingThreat(selfPos, hazards);
      if (threat) {
        this.dodgeCheckTimer = Math.max(0.25, this.aiTuning.reactionTime);
        const cap = Math.min(0.35, this.pace.dodgeChanceMax);
        const chance = Math.min(cap, this.aiTuning.dodgeChance);
        if (Math.random() < chance) {
          this.pendingDodgeDir.copy(this.pickSafeDodgeDir(selfPos, playerPos, threat));
          this.dodgeTellTotal = Math.max(0.12, this.pace.dodgeTellDuration);
          this.dodgeTellTimer = this.dodgeTellTotal;
          this.dodgeCooldownGuard = Math.max(3.0, this.pace.dodgeCooldownSec);
          dodgeTellStarted = true;
          this.state = 'dodgeTell';
          return {
            cmd: { moveDir: this.moveDir, faceYaw, wantDash: false, dashDir: this.dashDir, wantJump: false, holdHover: false },
            castElement: null, state: this.state, castWindupProgress: 0, dodgeTellProgress: 0.05, dodgeTellStarted,
          };
        }
      }
    }

    // 3) 站定施法前搖（0.4–0.6 s）：停止移動、面向玩家蓄力，結束時真正出招
    if (this.castWindupTimer > 0) {
      this.castWindupTimer = Math.max(0, this.castWindupTimer - dt);
      castWindupProgress = 1 - this.castWindupTimer / Math.max(0.1, this.castWindupTotal);
      this.state = 'castWindup';
      if (this.castWindupTimer <= 0 && this.pendingCastElement) {
        castElement = this.pendingCastElement;
        this.pendingCastElement = null;
        this.state = 'cast';
        this.strafeSign *= -1;
        this.strafeBeatTimer = this.rollStrafeDuration();
      }
      return {
        cmd: { moveDir: this.moveDir, faceYaw, wantDash: false, dashDir: this.dashDir, wantJump: false, holdHover: false },
        castElement, state: this.state, castWindupProgress, dodgeTellProgress: 0, dodgeTellStarted: false,
      };
    }

    // 4) 側移與距離控制節拍：維持 11–19 m 走位 1–2 秒後停下來蓄力施法
    const minDist = lowHp ? 10 : 12;
    const maxDist = lowHp ? 16 : 20;
    if (dist > maxDist) {
      this.moveDir.addScaledVector(this.toPlayer, 0.92).addScaledVector(this.perp, 0.28);
      this.state = 'approach';
    } else if (dist < minDist) {
      this.moveDir.addScaledVector(this.toPlayer, -0.72).addScaledVector(this.perp, 0.68);
      this.state = 'retreat';
    } else {
      const centerPull = (dist - (minDist + maxDist) * 0.5) * 0.08;
      this.moveDir.copy(this.perp).addScaledVector(this.toPlayer, centerPull);
      this.state = 'strafe';
    }

    const wantJump = this.applyObstacleAvoidance(selfPos, grounded, dist > maxDist);

    // 5) 側移節拍結束＋施法冷卻就緒時，進入 0.4–0.6 s 站定前搖（不邊衝邊瞬發）
    this.castThinkTimer -= dt * this.aiTuning.castFrequency * (lowHp ? 1.15 : 1.0);
    if (this.strafeBeatTimer <= 0 && this.castThinkTimer <= 0 && dist <= st.earthRange && this.hasLineOfSight(selfPos, playerPos)) {
      const picked = ultReady && dist <= 32 ? 'ultimate' : this.tryPickSkill(dist);
      if (picked) {
        this.pendingCastElement = picked;
        this.castWindupTotal = Math.max(0.4, Math.min(0.65, this.pace.castPauseDuration));
        this.castWindupTimer = this.castWindupTotal;
        this.castThinkTimer = picked === 'ultimate'
          ? 2.4
          : Math.max(0.55, this.aiTuning.reactionTime + 0.65 + Math.random() * 0.55);
        this.moveDir.set(0, 0, 0);
        this.state = 'castWindup';
        castWindupProgress = 0.05;
      } else {
        this.strafeSign *= -1;
        this.strafeBeatTimer = this.rollStrafeDuration();
        this.castThinkTimer = 0.35;
      }
    } else if (this.strafeBeatTimer <= 0) {
      this.strafeSign *= -1;
      this.strafeBeatTimer = this.rollStrafeDuration();
    }

    return {
      cmd: {
        moveDir: this.moveDir,
        faceYaw,
        wantDash,
        dashDir: this.dashDir,
        wantJump,
        holdHover: !grounded && selfPos.y > 2.2,
      },
      castElement: null,
      state: this.state,
      castWindupProgress,
      dodgeTellProgress,
      dodgeTellStarted,
    };
  }

  /** 依與玩家距離選招：遠距優先隕石、中距混用雷龍／風刃旋風、近中距混用風／冰／火 */
  private tryPickSkill(dist: number): CombatSkillKind | null {
    const st = this.skillTuning;
    const canFire = this.fireCooldown <= 0 && this.energy >= st.fireCost && dist <= st.fireRange;
    const canIce = this.iceCooldown <= 0 && this.energy >= st.iceCost && dist <= st.iceRange;
    const canLightning = this.lightningCooldown <= 0 && this.energy >= st.lightningCost && dist <= st.lightningRange;
    const canWind = this.windCooldown <= 0 && this.energy >= st.windCost && dist <= Math.min(st.windRange, 21);
    const canEarth = this.earthCooldown <= 0 && this.energy >= st.earthCost && dist <= st.earthRange;

    let pick: CombatSkillKind | null = null;
    if (dist >= 17.5) {
      if (canEarth && Math.random() < 0.65) pick = 'earth';
      else if (canLightning && Math.random() < 0.60) pick = 'lightning';
      else if (canWind && Math.random() < 0.45) pick = 'wind';
      else if (canFire) pick = 'fire';
      else if (canEarth) pick = 'earth';
      else if (canLightning) pick = 'lightning';
    } else if (dist >= 12.5) {
      if (canWind && Math.random() < 0.46) pick = 'wind';
      else if (canLightning && Math.random() < 0.50) pick = 'lightning';
      else if (canFire && Math.random() < 0.50) pick = 'fire';
      else if (canIce) pick = 'ice';
      else if (canWind) pick = 'wind';
      else if (canEarth && Math.random() < 0.35) pick = 'earth';
    } else {
      if (canWind && Math.random() < 0.52) pick = 'wind';
      else if (canIce && Math.random() < 0.55) pick = 'ice';
      else if (canFire) pick = 'fire';
      else if (canWind) pick = 'wind';
      else if (canLightning) pick = 'lightning';
      else if (canEarth) pick = 'earth';
    }
    if (!pick) return null;

    if (pick === 'fire') { this.energy -= st.fireCost; this.fireCooldown = st.fireCooldown; }
    else if (pick === 'ice') { this.energy -= st.iceCost; this.iceCooldown = st.iceCooldown; }
    else if (pick === 'lightning') { this.energy -= st.lightningCost; this.lightningCooldown = st.lightningCooldown; }
    else if (pick === 'wind') { this.energy -= st.windCost; this.windCooldown = st.windCooldown; }
    else { this.energy -= st.earthCost; this.earthCooldown = st.earthCooldown; }
    return pick;
  }

  private findIncomingThreat(selfPos: Vector3, hazards: readonly SkillHazard[]): SkillHazard | null {
    const detectRange = Math.max(6, this.pace.dodgeDetectRange);
    for (const h of hazards) {
      // 僅閃避看得見的慢速投射物／範圍預警，高速冰矢與普攻絕不閃避
      if (SKILL_HAZARD_SPEED[h.kind] > this.pace.dodgeMaxProjectileSpeed) continue;
      const rx = selfPos.x - h.pos.x;
      const rz = selfPos.z - h.pos.z;
      if (h.kind === 'earth' || h.kind === 'lightning' || h.kind === 'ultimate') {
        if (rx * rx + rz * rz <= (h.radius + 1.2) * (h.radius + 1.2)) return h;
        continue;
      }
      const along = rx * h.dir.x + rz * h.dir.z;
      // 必須在可見距離內且朝自己逼近（太近來不及看清也不觸發瞬間反應）
      if (along < 1.5 || along > Math.min(detectRange, h.remainingRange + 1.5)) continue;
      const perpDist = Math.abs(rx * -h.dir.z + rz * h.dir.x);
      if (perpDist <= h.radius + 1.1) return h;
    }
    return null;
  }

  private pickSafeDodgeDir(selfPos: Vector3, playerPos: Vector3, hazard: SkillHazard): Vector3 {
    const candA = new Vector3();
    const candB = new Vector3();
    if (hazard.kind === 'earth' || hazard.kind === 'lightning' || hazard.kind === 'ultimate') {
      const awayX = selfPos.x - hazard.pos.x;
      const awayZ = selfPos.z - hazard.pos.z;
      const len = Math.hypot(awayX, awayZ);
      if (len > 0.2) candA.set(awayX / len, 0, awayZ / len);
      else candA.copy(this.perp);
      candB.set(-candA.z, 0, candA.x);
    } else {
      candA.set(-hazard.dir.z, 0, hazard.dir.x).normalize();
      candB.copy(candA).negate();
    }
    const score = (d: Vector3): number => {
      const nx = selfPos.x + d.x * 5.2;
      const nz = selfPos.z + d.z * 5.2;
      const centerDist = Math.hypot(nx, nz);
      const pDist = Math.hypot(nx - playerPos.x, nz - playerPos.z);
      // 同時優先留在島內且避免閃避後拉開超過 20 m
      const distPenalty = Math.abs(pDist - 16) * 2.2 + (pDist > 20 ? (pDist - 20) * 6.0 : 0);
      return centerDist + distPenalty;
    };
    const prefer = score(candA) <= score(candB) ? candA : candB;
    const alt = prefer === candA ? candB : candA;
    return this.rayBlocked(selfPos, prefer, 3.2) ? alt : prefer;
  }

  private applyObstacleAvoidance(selfPos: Vector3, grounded: boolean, mustCloseGap: boolean): boolean {
    const r = Math.hypot(selfPos.x, selfPos.z);
    const safeEdge = islandEdgeRadius(Math.atan2(selfPos.z, selfPos.x)) - 5.2;
    if (r > safeEdge) {
      // 接近懸崖邊緣時強行轉向島嶼中央，避免跌入雲海
      const inv = 1 / Math.max(1, r);
      this.moveDir.x = this.moveDir.x * 0.25 - selfPos.x * inv * 0.95;
      this.moveDir.z = this.moveDir.z * 0.25 - selfPos.z * inv * 0.95;
    }
    if (this.moveDir.lengthSq() < 1e-4) return false;
    this.moveDir.normalize();
    if (!this.rayBlocked(selfPos, this.moveDir, 2.4)) return false;

    const left = new Vector3(-this.moveDir.z, 0, this.moveDir.x);
    const right = left.clone().negate();
    const blockL = this.rayBlocked(selfPos, left, 2.6);
    const blockR = this.rayBlocked(selfPos, right, 2.6);
    if (!blockL) this.moveDir.copy(left);
    else if (!blockR) this.moveDir.copy(right);
    else if (!mustCloseGap) {
      this.strafeSign *= -1;
      this.moveDir.negate();
    } else {
      // 超出 20 m 被矮障擋住時起跳翻越而非往後退
      return grounded;
    }
    return grounded && Math.random() < 0.4;
  }

  private rayBlocked(origin: Vector3, dir: Vector3, dist: number): boolean {
    const ray = new this.physics.R.Ray(
      { x: origin.x, y: origin.y + 0.75, z: origin.z },
      { x: dir.x, y: 0, z: dir.z },
    );
    return this.physics.world.castRay(ray, dist, true, undefined, CollisionGroups.cameraQuery) !== null;
  }

  private hasLineOfSight(selfPos: Vector3, playerPos: Vector3): boolean {
    const dx = playerPos.x - selfPos.x;
    const dy = (playerPos.y + 0.9) - (selfPos.y + 0.9);
    const dz = playerPos.z - selfPos.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.5) return true;
    const ray = new this.physics.R.Ray(
      { x: selfPos.x, y: selfPos.y + 0.9, z: selfPos.z },
      { x: dx / len, y: dy / len, z: dz / len },
    );
    return this.physics.world.castRay(ray, len - 0.5, true, undefined, CollisionGroups.cameraQuery) === null;
  }
}
