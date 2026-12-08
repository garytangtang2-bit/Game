import { Vector3 } from 'three';
import { islandEdgeRadius } from '../../arena/islandGeo';
import type { AiTuning, SkillTuning } from '../../arena/tuning';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { SkillHazard } from '../combat/types';
import type { OpponentMoveCmd } from './OpponentMover';

export type AiState = 'strafe' | 'approach' | 'retreat' | 'dodge' | 'cast';

export interface AiDecision {
  readonly cmd: OpponentMoveCmd;
  readonly castElement: 'fire' | 'ice' | null;
  readonly state: AiState;
}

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

  private strafeSign = 1;
  private strafeFlipTimer = 2.4;
  private castThinkTimer = 0.9;
  private dodgeCheckTimer = 0;
  private dodgeCooldownGuard = 0;
  private readonly moveDir = new Vector3();
  private readonly dashDir = new Vector3();
  private readonly toPlayer = new Vector3();
  private readonly perp = new Vector3();

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly skillTuning: SkillTuning,
    private readonly aiTuning: AiTuning,
  ) {
    this.energy = skillTuning.energyMax;
  }

  reset(): void {
    this.state = 'strafe';
    this.energy = this.skillTuning.energyMax;
    this.fireCooldown = 0.6;
    this.iceCooldown = 0.6;
    this.strafeSign = Math.random() < 0.5 ? 1 : -1;
    this.strafeFlipTimer = 2.2;
    this.castThinkTimer = 0.7;
    this.dodgeCheckTimer = 0;
    this.dodgeCooldownGuard = 0;
  }

  decide(
    dt: number,
    selfPos: Vector3,
    playerPos: Vector3,
    hpRatio: number,
    dashReady: boolean,
    grounded: boolean,
    hazards: readonly SkillHazard[],
  ): AiDecision {
    const st = this.skillTuning;
    const lowHp = hpRatio < 0.4;
    this.energy = Math.min(st.energyMax, this.energy + st.energyRegen * dt);
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.iceCooldown = Math.max(0, this.iceCooldown - dt);
    this.dodgeCheckTimer = Math.max(0, this.dodgeCheckTimer - dt);
    this.dodgeCooldownGuard = Math.max(0, this.dodgeCooldownGuard - dt);
    this.strafeFlipTimer -= dt;
    if (this.strafeFlipTimer <= 0) {
      this.strafeSign *= -1;
      this.strafeFlipTimer = lowHp ? 1.4 + Math.random() * 1.4 : 2.0 + Math.random() * 1.8;
    }

    this.toPlayer.set(playerPos.x - selfPos.x, 0, playerPos.z - selfPos.z);
    const dist = Math.max(0.01, this.toPlayer.length());
    this.toPlayer.divideScalar(dist);
    this.perp.set(-this.toPlayer.z * this.strafeSign, 0, this.toPlayer.x * this.strafeSign);
    const faceYaw = Math.atan2(-this.toPlayer.x, -this.toPlayer.z);

    // 1) 偵測來襲技能：依反應時間與閃避機率觸發側向衝刺
    let wantDash = false;
    this.dashDir.set(0, 0, 0);
    if (dashReady && this.dodgeCheckTimer <= 0 && this.dodgeCooldownGuard <= 0) {
      const threat = this.findIncomingThreat(selfPos, hazards);
      if (threat) {
        this.dodgeCheckTimer = Math.max(0.12, this.aiTuning.reactionTime);
        const chance = Math.min(0.92, this.aiTuning.dodgeChance + (lowHp ? 0.1 : 0));
        if (Math.random() < chance) {
          // 朝垂直於來襲技能方向衝刺，同時避開懸崖邊緣
          const side = this.pickSafeDodgeDir(selfPos, threat.dir);
          this.dashDir.copy(side);
          wantDash = true;
          this.dodgeCooldownGuard = 0.75;
          this.state = 'dodge';
        }
      }
    }

    // 2) 距離與繞圈走位（預設 12–20 m，殘血時 10–16 m）
    const minDist = lowHp ? 10 : 12;
    const maxDist = lowHp ? 16 : 20;
    this.moveDir.set(0, 0, 0);
    if (dist > maxDist) {
      this.moveDir.addScaledVector(this.toPlayer, 0.82).addScaledVector(this.perp, 0.57);
      if (!wantDash) this.state = 'approach';
    } else if (dist < minDist) {
      this.moveDir.addScaledVector(this.toPlayer, -0.78).addScaledVector(this.perp, 0.62);
      if (!wantDash) this.state = 'retreat';
    } else {
      this.moveDir.copy(this.perp);
      if (!wantDash) this.state = 'strafe';
    }

    // 3) 簡單 raycast 避障與島嶼邊緣防墜
    const wantJump = this.applyObstacleAvoidance(selfPos, grounded);

    // 4) 有視線＋冷卻／能量足夠就施法
    let castElement: 'fire' | 'ice' | null = null;
    this.castThinkTimer -= dt * this.aiTuning.castFrequency * (lowHp ? 1.32 : 1.0);
    if (!wantDash && this.castThinkTimer <= 0 && dist <= 26 && this.hasLineOfSight(selfPos, playerPos)) {
      castElement = this.tryPickSkill(dist);
      if (castElement) {
        this.state = 'cast';
        this.castThinkTimer = Math.max(0.35, this.aiTuning.reactionTime + 0.55 + Math.random() * 0.55);
      } else {
        this.castThinkTimer = 0.25;
      }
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
      castElement,
      state: this.state,
    };
  }

  private tryPickSkill(dist: number): 'fire' | 'ice' | null {
    const st = this.skillTuning;
    const canFire = this.fireCooldown <= 0 && this.energy >= st.fireCost && dist <= st.fireRange;
    const canIce = this.iceCooldown <= 0 && this.energy >= st.iceCost && dist <= st.iceRange;
    if (!canFire && !canIce) return null;
    const pick: 'fire' | 'ice' = canFire && canIce
      ? (dist < 16 && Math.random() < 0.55 ? 'ice' : 'fire')
      : (canFire ? 'fire' : 'ice');
    if (pick === 'fire') {
      this.energy -= st.fireCost;
      this.fireCooldown = st.fireCooldown;
    } else {
      this.energy -= st.iceCost;
      this.iceCooldown = st.iceCooldown;
    }
    return pick;
  }

  private findIncomingThreat(selfPos: Vector3, hazards: readonly SkillHazard[]): SkillHazard | null {
    for (const h of hazards) {
      const rx = selfPos.x - h.pos.x;
      const rz = selfPos.z - h.pos.z;
      const along = rx * h.dir.x + rz * h.dir.z;
      if (along < -1.0 || along > Math.min(16, h.remainingRange + 2)) continue;
      const perpDist = Math.abs(rx * -h.dir.z + rz * h.dir.x);
      if (perpDist <= h.radius + 1.3) return h;
    }
    return null;
  }

  private pickSafeDodgeDir(selfPos: Vector3, hazardDir: Vector3): Vector3 {
    const left = new Vector3(-hazardDir.z, 0, hazardDir.x).normalize();
    const right = left.clone().negate();
    const scoreL = Math.hypot(selfPos.x + left.x * 5, selfPos.z + left.z * 5);
    const scoreR = Math.hypot(selfPos.x + right.x * 5, selfPos.z + right.z * 5);
    const prefer = scoreL < scoreR ? left : right;
    return this.rayBlocked(selfPos, prefer, 3.2) ? prefer.negate() : prefer;
  }

  private applyObstacleAvoidance(selfPos: Vector3, grounded: boolean): boolean {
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
    else {
      this.strafeSign *= -1;
      this.moveDir.negate();
    }
    return grounded && Math.random() < 0.35;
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
