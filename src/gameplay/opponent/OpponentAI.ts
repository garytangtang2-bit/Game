import { Vector3 } from 'three';
import { islandEdgeRadius } from '../../arena/islandGeo';
import type { AiTuning, SkillTuning } from '../../arena/tuning';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { CombatSkillKind, SkillHazard } from '../combat/types';
import type { OpponentMoveCmd } from './OpponentMover';

export type AiState = 'strafe' | 'approach' | 'retreat' | 'dodge' | 'cast';

export interface AiDecision {
  readonly cmd: OpponentMoveCmd;
  readonly castElement: CombatSkillKind | null;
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
  lightningCooldown = 0;
  windCooldown = 0;
  earthCooldown = 0;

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
    this.lightningCooldown = 1.4;
    this.windCooldown = 1.0;
    this.earthCooldown = 2.0;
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
          // 朝垂直於來襲技能方向（範圍技則朝遠離爆心方向）衝刺，同時避開懸崖並維持至少 2.5 秒閃避間隔
          const side = this.pickSafeDodgeDir(selfPos, playerPos, threat);
          this.dashDir.copy(side);
          wantDash = true;
          this.dodgeCooldownGuard = 2.5;
          this.state = 'dodge';
        }
      }
    }

    // 2) 距離與繞圈走位：嚴格維持 12–20 m（殘血時 10–16 m），防止拉開超過 30 m
    const minDist = lowHp ? 10 : 12;
    const maxDist = lowHp ? 16 : 20;
    this.moveDir.set(0, 0, 0);
    if (dist > maxDist) {
      // 超出 20 m 時以高權重直接逼近，超過 22 m 且閃避冷卻就緒才前衝縮距
      this.moveDir.addScaledVector(this.toPlayer, 0.94).addScaledVector(this.perp, 0.28);
      if (!wantDash && dist > 22 && dashReady && this.dodgeCooldownGuard <= 0 && !this.rayBlocked(selfPos, this.toPlayer, 3.6)) {
        this.dashDir.copy(this.toPlayer);
        wantDash = true;
        this.dodgeCooldownGuard = 2.5;
        this.state = 'approach';
      } else if (!wantDash) {
        this.state = 'approach';
      }
    } else if (dist < minDist) {
      this.moveDir.addScaledVector(this.toPlayer, -0.72).addScaledVector(this.perp, 0.68);
      if (!wantDash) this.state = 'retreat';
    } else {
      // 在 12–20 m 區間內繞圈並微調拉向中位距離 16 m，避免慣性飄出界
      const centerPull = (dist - (minDist + maxDist) * 0.5) * 0.08;
      this.moveDir.copy(this.perp).addScaledVector(this.toPlayer, centerPull);
      if (!wantDash) this.state = 'strafe';
    }

    // 3) 簡單 raycast 避障與島嶼邊緣防墜（超出 maxDist 時絕不反向逃離玩家）
    const wantJump = this.applyObstacleAvoidance(selfPos, grounded, dist > maxDist);

    // 4) 有視線＋冷卻／能量足夠就依距離選招施法（大招儲滿優先施放，並於中近距加入風刃旋風）
    let castElement: CombatSkillKind | null = null;
    this.castThinkTimer -= dt * this.aiTuning.castFrequency * (lowHp ? 1.32 : 1.0);
    if (!wantDash && this.castThinkTimer <= 0 && dist <= st.earthRange && this.hasLineOfSight(selfPos, playerPos)) {
      castElement = ultReady && dist <= 32 ? 'ultimate' : this.tryPickSkill(dist);
      if (castElement) {
        this.state = 'cast';
        this.castThinkTimer = castElement === 'ultimate'
          ? 2.2
          : Math.max(0.35, this.aiTuning.reactionTime + 0.55 + Math.random() * 0.55);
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
    for (const h of hazards) {
      const rx = selfPos.x - h.pos.x;
      const rz = selfPos.z - h.pos.z;
      // 雷龍、隕石與天降光柱為圓形範圍威脅，檢查自身是否處於落點半徑內
      if (h.kind === 'earth' || h.kind === 'lightning' || h.kind === 'ultimate') {
        if (rx * rx + rz * rz <= (h.radius + 1.4) * (h.radius + 1.4)) return h;
        continue;
      }
      const along = rx * h.dir.x + rz * h.dir.z;
      if (along < -1.0 || along > Math.min(16, h.remainingRange + 2)) continue;
      const perpDist = Math.abs(rx * -h.dir.z + rz * h.dir.x);
      if (perpDist <= h.radius + 1.3) return h;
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
