import { Vector3 } from 'three';
import { angleDelta } from '../../core/MathUtil';
import {
  BOSS_CONST, bossPhaseGapMul, bossPhaseSpeedMul, type BossArmSide, type BossAttackKind,
  type BossDebugAction, type BossPhase, type BossState,
} from './types';

export interface BossAiDecision {
  readonly state: BossState;
  readonly attackKind: BossAttackKind | null;
  readonly attackStarted: boolean;
  readonly activeArm: BossArmSide;
  /** 期望水平移動方向（單位向量或零向量） */
  readonly moveDir: Vector3;
  readonly desiredYaw: number;
  readonly turnDelta: number;
  /** 當前狀態正規化進度（0..1） */
  readonly progress: number;
}

/**
 * 巨型石魔像 AI 決策狀態機：
 * - 移動慢而沉重、轉身具慣性、絕不閃避；
 * - 依玩家距離與飛行高度挑選招式（空戰／遠距優先投石與核心光束，近中距優先砸地與橫掃）；
 * - 同一招式最少冷卻 6 秒；手臂全斷時自動封印近戰手臂招式（重拳砸地、橫掃、岩石投擲）；
 * - 支援 debugBoss() 強制觸發任意招式或回歸待機。
 */
export class BossAI {
  state: BossState = 'rise';
  stateElapsed = 0;
  stateDuration: number = BOSS_CONST.riseDuration;
  activeAttack: BossAttackKind | null = null;
  activeArm: BossArmSide = 'right';
  private globalGapTimer = 0.8;
  /** 破土升起完成後的開局寬限（2.5 秒內不出招，避免玩家於開場 40 m 外即食傷） */
  private postRiseGraceTimer = 0;
  private readonly skillCooldowns: Record<BossAttackKind, number> = {
    smash: 0,
    sweep: 0,
    throw: 0,
    beam: 0,
  };
  private readonly tmpMove = new Vector3();

  reset(startRising = true): void {
    this.state = startRising ? 'rise' : 'idle';
    this.stateElapsed = 0;
    this.stateDuration = startRising ? BOSS_CONST.riseDuration : 1.0;
    this.activeAttack = null;
    this.activeArm = 'right';
    this.globalGapTimer = 0.85;
    this.postRiseGraceTimer = startRising ? 2.5 : 0;
    this.skillCooldowns.smash = 0;
    this.skillCooldowns.sweep = 0;
    this.skillCooldowns.throw = 0;
    this.skillCooldowns.beam = 0;
  }

  /** 強制進入狂暴咆哮狀態 */
  enterEnrage(): void {
    if (this.state === 'death') return;
    this.state = 'enraged';
    this.stateElapsed = 0;
    this.stateDuration = BOSS_CONST.enrageDuration;
    this.activeAttack = null;
  }

  /** 進入死亡崩塌狀態 */
  enterDeath(): void {
    this.state = 'death';
    this.stateElapsed = 0;
    this.stateDuration = BOSS_CONST.deathDuration;
    this.activeAttack = null;
  }

  /** 大傷害／弱點受擊短暫硬直（不打斷死亡／升起／狂暴） */
  triggerHitReact(): void {
    if (this.state === 'idle' || this.state === 'walk' || this.state === 'turn') {
      this.state = 'hitReact';
      this.stateElapsed = 0;
      this.stateDuration = 0.42;
    }
  }

  /** 供 window.__game.debugBoss(action) 直接觸發單一招式或切回待機 */
  forceAction(
    action: BossDebugAction,
    leftArmBroken: boolean,
    rightArmBroken: boolean,
    phase: BossPhase,
  ): boolean {
    if (this.state === 'death') return false;
    if (action === 'idle') {
      this.state = 'idle';
      this.stateElapsed = 0;
      this.stateDuration = 1.0;
      this.activeAttack = null;
      return true;
    }
    this.postRiseGraceTimer = 0;
    this.pickAvailableArm(leftArmBroken, rightArmBroken);
    this.startAttack(action, phase);
    return true;
  }

  private pickAvailableArm(leftBroken: boolean, rightBroken: boolean): boolean {
    if (leftBroken && rightBroken) return false;
    if (rightBroken) this.activeArm = 'left';
    else if (leftBroken) this.activeArm = 'right';
    else this.activeArm = this.activeArm === 'right' ? 'left' : 'right';
    return true;
  }

  private startAttack(kind: BossAttackKind, phase: BossPhase): void {
    const speedMul = bossPhaseSpeedMul(phase);
    const gapMul = bossPhaseGapMul(phase);
    this.state = kind;
    this.activeAttack = kind;
    this.stateElapsed = 0;
    const baseDur = kind === 'smash' ? BOSS_CONST.smashDuration
      : kind === 'sweep' ? BOSS_CONST.sweepDuration
      : kind === 'throw' ? BOSS_CONST.throwDuration
      : BOSS_CONST.beamDuration;
    this.stateDuration = baseDur / speedMul;
    this.skillCooldowns[kind] = BOSS_CONST.sameSkillCooldown * (phase === 3 ? 0.6 : 1);
    this.globalGapTimer = (BOSS_CONST.globalAttackGap * gapMul) / speedMul;
  }

  /** 每幀更新狀態機，回傳目標狀態、移動方向、目標朝向與是否剛起招 */
  step(
    dt: number,
    bossPos: Vector3,
    bossYaw: number,
    playerPos: Vector3,
    playerGroundY: number,
    aiEnabled: boolean,
    phase: BossPhase,
    leftArmBroken: boolean,
    rightArmBroken: boolean,
  ): BossAiDecision {
    const speedMul = bossPhaseSpeedMul(phase);
    for (const k of ['smash', 'sweep', 'throw', 'beam'] as const) {
      if (this.skillCooldowns[k] > 0) this.skillCooldowns[k] = Math.max(0, this.skillCooldowns[k] - dt);
    }
    if (this.globalGapTimer > 0 && !this.activeAttack) {
      this.globalGapTimer = Math.max(0, this.globalGapTimer - dt);
    }
    if (this.state !== 'rise' && this.postRiseGraceTimer > 0) {
      this.postRiseGraceTimer = Math.max(0, this.postRiseGraceTimer - dt);
    }

    const dx = playerPos.x - bossPos.x;
    const dz = playerPos.z - bossPos.z;
    const horizDist = Math.hypot(dx, dz);
    const desiredYaw = horizDist > 0.01 ? Math.atan2(-dx, -dz) : bossYaw;
    const turnDelta = angleDelta(bossYaw, desiredYaw);
    const playerAlt = Math.max(0, playerPos.y - playerGroundY);
    this.tmpMove.set(0, 0, 0);

    // 1) 不可中斷的定時狀態（rise / enraged / hitReact / death / 進行中招式）
    if (this.state === 'death') {
      this.stateElapsed = Math.min(this.stateDuration, this.stateElapsed + dt);
      return this.pack(false, desiredYaw, turnDelta);
    }

    if (this.state === 'rise' || this.state === 'enraged' || this.state === 'hitReact' || this.activeAttack !== null) {
      this.stateElapsed += dt;
      if (this.stateElapsed >= this.stateDuration) {
        this.state = 'idle';
        this.activeAttack = null;
        this.stateElapsed = 0;
        this.stateDuration = 1.0;
      } else {
        return this.pack(false, desiredYaw, turnDelta);
      }
    }

    if (!aiEnabled) {
      this.state = 'idle';
      this.stateElapsed += dt;
      return this.pack(false, desiredYaw, turnDelta);
    }

    // 2) 若角度偏差過大（> 42°），先沉重原地轉身對準玩家
    if (Math.abs(turnDelta) > 0.72) {
      this.state = 'turn';
      this.stateElapsed += dt;
      return this.pack(false, desiredYaw, turnDelta);
    }

    // 3) 依距離、玩家飛行高度與雙臂存續挑選招式（同招最少隔 6 s，升起後寬限 2.5 s 不出招）
    if (this.globalGapTimer <= 0 && this.postRiseGraceTimer <= 0) {
      const chosen = this.chooseAttack(horizDist, playerAlt, leftArmBroken, rightArmBroken);
      if (chosen) {
        this.pickAvailableArm(leftArmBroken, rightArmBroken);
        this.startAttack(chosen, phase);
        return this.pack(true, desiredYaw, turnDelta);
      }
    }

    // 4) 保持戰鬥距離：距離 > 8.2 m 沉重邁步逼近，否則原地戒備等待下一次出手
    if (horizDist > 8.2) {
      this.state = 'walk';
      this.stateElapsed += dt * speedMul;
      const inv = 1 / Math.max(0.01, horizDist);
      this.tmpMove.set(dx * inv, 0, dz * inv);
    } else {
      this.state = 'idle';
      this.stateElapsed += dt;
    }
    return this.pack(false, desiredYaw, turnDelta);
  }

  private chooseAttack(
    dist: number,
    playerAlt: number,
    leftBroken: boolean,
    rightBroken: boolean,
  ): BossAttackKind | null {
    const hasArm = !(leftBroken && rightBroken);
    const ready = (k: BossAttackKind): boolean => this.skillCooldowns[k] <= 0;

    // 玩家在空中飛行（高度 > 3.2 m）：優先以投石或核心光束打落空中目標
    if (playerAlt > 3.2) {
      if (hasArm && dist >= 7.0 && dist <= 40.0 && ready('throw')) return 'throw';
      if (dist <= BOSS_CONST.beamMaxRange && ready('beam')) return 'beam';
      return null;
    }

    // 雙臂全毀：僅保留胸口核心光束
    if (!hasArm) {
      return dist <= BOSS_CONST.beamMaxRange && ready('beam') ? 'beam' : null;
    }

    // 近距離（≤ 11 m）：重拳砸地與 120° 掃擊輪流施壓
    if (dist <= 9.2 && ready('smash')) return 'smash';
    if (dist <= 11.4 && ready('sweep')) return 'sweep';

    // 中遠距離（11–40 m）：核心光束與岩石投擲
    if (dist >= 12.5 && dist <= 38.0 && ready('throw')) return 'throw';
    if (dist >= 9.0 && dist <= BOSS_CONST.beamMaxRange && ready('beam')) return 'beam';
    if (dist <= 12.5 && ready('smash')) return 'smash';
    return null;
  }

  private pack(attackStarted: boolean, desiredYaw: number, turnDelta: number): BossAiDecision {
    const progress = this.stateDuration > 1e-4
      ? Math.min(1, Math.max(0, this.stateElapsed / this.stateDuration))
      : 0;
    return {
      state: this.state,
      attackKind: this.activeAttack,
      attackStarted,
      activeArm: this.activeArm,
      moveDir: this.tmpMove,
      desiredYaw,
      turnDelta,
      progress,
    };
  }
}
