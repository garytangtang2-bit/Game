import { Vector3 } from 'three';
import type { DestructionSystem } from '../../arena/destruction/DestructionSystem';
import { sampleIslandHeight } from '../../arena/islandGeo';
import type { TerrainDeformer } from '../../arena/terrain/TerrainDeformer';
import { gameAudio } from '../../audio';
import type { DamageEvent } from '../combat/types';
import { deflectables, type Deflectable } from '../combat/Deflectables';
import { type BossVfx } from '../../vfx/BossVfx';
import type { VfxHandle } from '../../vfx/types';
import type { BossDebrisPool } from './BossDebrisPool';
import type { BossRig } from './BossRig';
import { BOSS_CONST, type BossArmSide, type BossAttackKind, type BossImpactKind } from './types';

export interface BossAttackRuntimeContext {
  readonly bossPos: Vector3;
  readonly bossYaw: number;
  readonly playerPos: Vector3;
  readonly playerAlive: boolean;
  /** 階段速度倍率（招式預警同動作時長按此縮短） */
  readonly speedMul: number;
  readonly activeArm: BossArmSide;
  readonly onDamage: (ev: DamageEvent) => void;
  readonly onImpact: (kind: BossImpactKind, pos: Vector3, radius: number) => void;
}

/**
 * 巨型石魔像四大攻擊招式執行器（全數經由 `BossVfx` 呼叫 00GameDevs Boss 專用特效）：
 * 1) 重拳砸地（telegraphCircle + magma-fissure + hellfire-pillar + explode + TerrainDeformer.stamp('fissure')）
 * 2) 掃擊 120°（telegraphSector + thousand-slashes + explode）
 * 3) 岩石投擲（telegraphCircle + 撬起巨石 + dark-gravity-sphere + explode，專門應對空中玩家）
 * 4) 核心光束（telegraphRectangle + dark-annihilation-beam 蓄力 1.5 s 慢追 2 s 掃碎建築）
 */
export class BossAttacks {
  private kind: BossAttackKind | null = null;
  private elapsed = 0;
  private speedMul = 1;
  private impactFired = false;
  private beamStarted = false;
  private beamTickTimer = 0;
  private beamExplodeTimer = 0;
  private telegraphHandle: VfxHandle | null = null;
  /** 飛岩已經擲出（I3：唔再生成粉紅暗黑重力球，只用真石頭＋落地衝擊波） */
  private rockReleased = false;
  /** 前搖音效與光束循環音效 token（0 = 冇；招式中斷時收聲） */
  private windupSfx = 0;
  private beamSfx = 0;
  private readonly tmpBeamMid = new Vector3();

  /** 當前預警進度（0..1，供 UiState.bossTelegraphProgress 與著色器蓄力強度讀取） */
  telegraphProgress = 0;
  fistChargeBoost = 0;
  coreChargeBoost = 0;

  private readonly lockedTarget = new Vector3();
  private readonly lockedForward = new Vector3(0, 0, -1);
  private readonly throwOrigin = new Vector3();
  private readonly beamAim = new Vector3();
  private readonly tmpCore = new Vector3();
  private readonly tmpFist = new Vector3();
  private readonly tmpRockPos = new Vector3();
  /** H8：飛行中嘅巨石可被玩家閃避斬落（登記入 deflectables） */
  private readonly rockDeflectable: Deflectable = {
    position: this.tmpRockPos,
    deflect: () => this.shatterRockMidAir(),
  };
  private readonly tmpKb = new Vector3();
  private readonly tmpSweepMid = new Vector3();

  constructor(
    private readonly rig: BossRig,
    private readonly bossVfx: BossVfx,
    private readonly debris: BossDebrisPool,
    private readonly destruction: DestructionSystem,
    private readonly terrainDeformer: TerrainDeformer,
  ) {}

  /** 開始一招新攻擊並生成對應預警特效 */
  begin(kind: BossAttackKind, ctx: BossAttackRuntimeContext): void {
    this.stopHandles();
    this.kind = kind;
    this.elapsed = 0;
    this.speedMul = ctx.speedMul;
    this.impactFired = false;
    this.beamStarted = false;
    this.beamTickTimer = 0;
    this.beamExplodeTimer = 0;
    this.telegraphProgress = 0;
    this.fistChargeBoost = 0;
    this.coreChargeBoost = 0;

    this.lockedForward.set(-Math.sin(ctx.bossYaw), 0, -Math.cos(ctx.bossYaw)).normalize();

    if (kind === 'smash') {
      // 重拳落點在 Boss 正前方 5.2 m 地面
      this.lockedTarget.copy(ctx.bossPos).addScaledVector(this.lockedForward, 5.2);
      this.lockedTarget.y = sampleIslandHeight(this.lockedTarget.x, this.lockedTarget.z) + 0.06;
      this.telegraphHandle = this.bossVfx.telegraphCircle(this.lockedTarget, BOSS_CONST.smashRadius);
      this.windupSfx = gameAudio.startLoop('bossWindupSmash', ctx.bossPos, 1, BOSS_CONST.smashWindup / this.speedMul);
    } else if (kind === 'sweep') {
      this.lockedTarget.copy(ctx.bossPos);
      this.lockedTarget.y = sampleIslandHeight(ctx.bossPos.x, ctx.bossPos.z) + 0.06;
      this.telegraphHandle = this.bossVfx.telegraphSector(
        this.lockedTarget, this.lockedForward, BOSS_CONST.sweepReach, BOSS_CONST.sweepAngleDeg,
      );
      this.windupSfx = gameAudio.startLoop('bossWindupSweep', ctx.bossPos, 1, BOSS_CONST.sweepWindup / this.speedMul);
    } else if (kind === 'throw') {
      this.lockedTarget.copy(ctx.playerPos);
      const groundAtPlayer = sampleIslandHeight(ctx.playerPos.x, ctx.playerPos.z) + 0.06;
      const indicatorPos = new Vector3(ctx.playerPos.x, groundAtPlayer, ctx.playerPos.z);
      this.telegraphHandle = this.bossVfx.telegraphCircle(indicatorPos, BOSS_CONST.throwRadius);
      this.windupSfx = gameAudio.startLoop('bossWindupThrow', ctx.bossPos, 1, BOSS_CONST.throwWindup / this.speedMul);
    } else if (kind === 'beam') {
      this.beamAim.copy(ctx.playerPos);
      this.beamAim.y = Math.max(sampleIslandHeight(ctx.playerPos.x, ctx.playerPos.z) + 0.25, ctx.playerPos.y);
      const dir = this.beamAim.clone().sub(ctx.bossPos).setY(0);
      if (dir.lengthSq() < 0.01) dir.copy(this.lockedForward);
      else dir.normalize();
      const len = Math.min(BOSS_CONST.beamMaxRange, Math.max(18, ctx.bossPos.distanceTo(this.beamAim) + 8));
      const rectCenter = ctx.bossPos.clone().addScaledVector(dir, len * 0.5);
      rectCenter.y = sampleIslandHeight(rectCenter.x, rectCenter.z) + 0.08;
      this.telegraphHandle = this.bossVfx.telegraphRectangle(rectCenter, dir, len, BOSS_CONST.beamWidth, 'forward');

      // dark-annihilation-beam 蓄力段自動對齊 1.5 s（除以 speedMul）
      this.rig.root.updateMatrixWorld(true);
      this.rig.getCoreWorldPos(this.tmpCore);
      // I3：改用自製簡單光束（實心光柱＋落點光環），寬度＝傷害判定寬度
      this.bossVfx.beam.start(
        this.tmpCore, this.beamAim,
        BOSS_CONST.beamWindup / this.speedMul, BOSS_CONST.beamSustain / this.speedMul,
        BOSS_CONST.beamWidth * 0.72,
      );
      this.windupSfx = gameAudio.startLoop('bossBeamCharge', this.tmpCore, 1, BOSS_CONST.beamWindup / this.speedMul);
    }
  }

  /** 每幀推進招式時間線、更新預警進度、結算命中與場景破壞 */
  update(dt: number, ctx: BossAttackRuntimeContext): void {
    // 簡化光束自己有收招淡出，攻擊結束後都要繼續推進
    this.bossVfx.beam.update(dt);
    if (!this.kind) {
      this.telegraphProgress = 0;
      this.fistChargeBoost = Math.max(0, this.fistChargeBoost - dt * 3);
      this.coreChargeBoost = Math.max(0, this.coreChargeBoost - dt * 3);
      return;
    }
    this.elapsed += dt;
    if (this.kind === 'smash') this.updateSmash(ctx);
    else if (this.kind === 'sweep') this.updateSweep(ctx);
    else if (this.kind === 'throw') this.updateThrow(dt, ctx);
    else if (this.kind === 'beam') this.updateBeam(dt, ctx);
  }

  private updateSmash(ctx: BossAttackRuntimeContext): void {
    const windup = BOSS_CONST.smashWindup / this.speedMul;
    const p = Math.min(1, this.elapsed / windup);
    this.telegraphProgress = this.impactFired ? 0 : p;
    this.fistChargeBoost = this.impactFired ? Math.max(0, 1 - (this.elapsed - windup) * 2.5) : p;
    this.telegraphHandle?.setProgress?.(p);

    if (!this.impactFired && this.elapsed >= windup) {
      this.impactFired = true;
      this.telegraphHandle = null;
      this.bossVfx.smash(this.lockedTarget, this.lockedForward, 1.45, 0.42);
      this.debris.spawnBurst(this.lockedTarget, 10, 8.5, 0.65, 1.3);
      this.destruction.explode(this.lockedTarget, 6.5, 13.5, 0.55);
      // 呼叫 T9h 真實地形變形器產生熔岩裂縫
      this.terrainDeformer.stamp('fissure', this.lockedTarget, 3.6, 1.35, this.lockedForward, { length: 10.5 });
      ctx.onImpact('smash', this.lockedTarget, BOSS_CONST.smashRadius);
      gameAudio.play('bossSmash', this.lockedTarget);

      if (ctx.playerAlive) {
        const dx = ctx.playerPos.x - this.lockedTarget.x;
        const dz = ctx.playerPos.z - this.lockedTarget.z;
        const dy = Math.abs(ctx.playerPos.y - this.lockedTarget.y);
        const hDist = Math.hypot(dx, dz);
        if (hDist <= BOSS_CONST.smashRadius && dy <= 4.2) {
          const inv = 1 / Math.max(0.1, hDist);
          this.tmpKb.set(dx * inv * 13.0, 9.5, dz * inv * 13.0);
          ctx.onDamage({
            targetId: 'player', attackerId: 'opponent',
            amount: BOSS_CONST.smashDamage, kind: 'earth',
            hitPos: ctx.playerPos.clone(), knockback: this.tmpKb.clone(), slowSec: 0,
          });
        }
      }
    }
  }

  private updateSweep(ctx: BossAttackRuntimeContext): void {
    const windup = BOSS_CONST.sweepWindup / this.speedMul;
    const p = Math.min(1, this.elapsed / windup);
    this.telegraphProgress = this.impactFired ? 0 : p;
    this.fistChargeBoost = this.impactFired ? Math.max(0, 1 - (this.elapsed - windup) * 2.4) : p * 0.85;
    this.telegraphHandle?.setProgress?.(p);

    if (!this.impactFired && this.elapsed >= windup) {
      this.impactFired = true;
      this.telegraphHandle = null;
      this.tmpSweepMid.copy(this.lockedTarget).addScaledVector(this.lockedForward, BOSS_CONST.sweepReach * 0.55);
      this.bossVfx.sweep(this.tmpSweepMid, this.lockedForward, 1.75, 1.3);
      this.destruction.explode(this.tmpSweepMid, 5.8, 12.0, 0.45);
      ctx.onImpact('sweep', this.tmpSweepMid, BOSS_CONST.sweepReach);
      gameAudio.play('bossSweep', this.tmpSweepMid);

      if (ctx.playerAlive) {
        const dx = ctx.playerPos.x - ctx.bossPos.x;
        const dz = ctx.playerPos.z - ctx.bossPos.z;
        const dy = ctx.playerPos.y - ctx.bossPos.y;
        const dist = Math.hypot(dx, dz);
        const halfCos = Math.cos(((BOSS_CONST.sweepAngleDeg * 0.5) * Math.PI) / 180);
        const dot = dist > 0.01 ? (dx * this.lockedForward.x + dz * this.lockedForward.z) / dist : 1;
        if (dist <= BOSS_CONST.sweepReach && dot >= halfCos && dy >= -1.5 && dy <= 9.5) {
          const inv = 1 / Math.max(0.1, dist);
          this.tmpKb.set(dx * inv * 14.5, 7.2, dz * inv * 14.5);
          ctx.onDamage({
            targetId: 'player', attackerId: 'opponent',
            amount: BOSS_CONST.sweepDamage, kind: 'wind',
            hitPos: ctx.playerPos.clone(), knockback: this.tmpKb.clone(), slowSec: 0,
          });
        }
      }
    }
  }

  private updateThrow(dt: number, ctx: BossAttackRuntimeContext): void {
    const windup = BOSS_CONST.throwWindup / this.speedMul;
    const flight = BOSS_CONST.throwFlight / this.speedMul;
    const impactTime = windup + flight;

    if (this.elapsed < windup) {
      const p = this.elapsed / windup;
      this.telegraphProgress = p;
      this.fistChargeBoost = p;
      this.telegraphHandle?.setProgress?.(p * 0.65);
      // 蓄力前 65% 追蹤玩家（含空中高度），尾段鎖定落點供玩家閃避
      if (p < 0.65) {
        this.lockedTarget.lerp(ctx.playerPos, Math.min(1, dt * 7));
        if (this.telegraphHandle) {
          const gy = sampleIslandHeight(this.lockedTarget.x, this.lockedTarget.z) + 0.06;
          this.telegraphHandle.group.position.set(this.lockedTarget.x, gy, this.lockedTarget.z);
        }
      }
      this.rig.root.updateMatrixWorld(true);
      this.rig.getFistWorldPos(ctx.activeArm, this.tmpFist);
      this.throwOrigin.copy(this.tmpFist);
      this.debris.setThrownRock(true, this.tmpFist, this.elapsed * 2.2, 0.5 + 0.5 * p);
      return;
    }

    if (!this.rockReleased) {
      // Gary 2026-12-10（I3）：以前擲出瞬間生成 dark-gravity-sphere（粉紅重力球），爆開成全畫面粉紅，
      // 玩家完全睇唔到發生咩事 → 只保留真實飛岩＋地面紅色預警圈，落地先出一下簡單衝擊波
      this.rockReleased = true;
      gameAudio.play('bossThrowRelease', this.throwOrigin, 1, flight);
      deflectables.add(this.rockDeflectable);
    }

    if (!this.impactFired) {
      const f = Math.min(1, (this.elapsed - windup) / Math.max(0.05, flight));
      this.telegraphProgress = 0.65 + f * 0.35;
      this.telegraphHandle?.setProgress?.(this.telegraphProgress);
      this.tmpRockPos.lerpVectors(this.throwOrigin, this.lockedTarget, f);
      this.tmpRockPos.y += Math.sin(f * Math.PI) * 5.2;
      this.debris.setThrownRock(true, this.tmpRockPos, this.elapsed * 6.5, 1.05);

      if (this.elapsed >= impactTime) {
        this.impactFired = true;
        deflectables.remove(this.rockDeflectable);
        this.telegraphProgress = 0;
        this.telegraphHandle = null;
        this.debris.setThrownRock(false);
        this.debris.spawnBurst(this.lockedTarget, 12, 9.5, 0.6, 1.35);
        this.destruction.explode(this.lockedTarget, 5.2, 12.5, 0.45);
        this.bossVfx.impactBurst(this.lockedTarget, BOSS_CONST.throwRadius);
        ctx.onImpact('throw', this.lockedTarget, BOSS_CONST.throwRadius);
        gameAudio.play('bossThrowImpact', this.lockedTarget);

        if (ctx.playerAlive && ctx.playerPos.distanceTo(this.lockedTarget) <= BOSS_CONST.throwRadius) {
          this.tmpKb.subVectors(ctx.playerPos, this.lockedTarget).setY(0);
          if (this.tmpKb.lengthSq() < 0.01) this.tmpKb.copy(this.lockedForward);
          else this.tmpKb.normalize();
          this.tmpKb.multiplyScalar(12.5).setY(8.2);
          ctx.onDamage({
            targetId: 'player', attackerId: 'opponent',
            amount: BOSS_CONST.throwDamage, kind: 'earth',
            hitPos: ctx.playerPos.clone(), knockback: this.tmpKb.clone(), slowSec: 0,
          });
        }
      }
    }
  }

  private updateBeam(dt: number, ctx: BossAttackRuntimeContext): void {
    const windup = BOSS_CONST.beamWindup / this.speedMul;
    const sustainEnd = windup + BOSS_CONST.beamSustain / this.speedMul;

    this.rig.root.updateMatrixWorld(true);
    this.rig.getCoreWorldPos(this.tmpCore);
    this.bossVfx.beam.setEmitter(this.tmpCore);

    if (this.elapsed < windup) {
      const p = this.elapsed / windup;
      this.telegraphProgress = p;
      this.coreChargeBoost = p;
      this.telegraphHandle?.setProgress?.(p);
      // 蓄力前段微調預警方向
      if (p < 0.72) {
        this.beamAim.lerp(ctx.playerPos, Math.min(1, dt * 2.5));
        this.bossVfx.beam.setAim(this.beamAim);
      }
      return;
    }

    if (!this.beamStarted) {
      this.beamStarted = true;
      this.telegraphProgress = 0;
      this.telegraphHandle = null;
      ctx.onImpact('beam', this.beamAim, 3.0);
      this.tmpBeamMid.lerpVectors(this.tmpCore, this.beamAim, 0.5);
      this.beamSfx = gameAudio.startLoop('bossBeamLoop', this.tmpBeamMid);
    }

    if (this.elapsed <= sustainEnd) {
      this.coreChargeBoost = 1.0;
      // 慢慢追蹤玩家 2 秒，讓玩家可透過側跑或飛行脫離
      const step = Math.min(1, (BOSS_CONST.beamTrackSpeed * dt) / Math.max(0.25, this.beamAim.distanceTo(ctx.playerPos)));
      this.beamAim.lerp(ctx.playerPos, step);
      this.bossVfx.beam.setAim(this.beamAim);
      // 光束轟鳴聲源放喺核心同落點中間，跟住光束追蹤
      this.tmpBeamMid.lerpVectors(this.tmpCore, this.beamAim, 0.5);
      gameAudio.moveLoop(this.beamSfx, this.tmpBeamMid);

      // 掃過嘅建築會持續碎裂
      this.beamExplodeTimer -= dt;
      if (this.beamExplodeTimer <= 0) {
        this.beamExplodeTimer = 0.18;
        this.destruction.explode(this.beamAim, 3.4, 10.5, 0.35);
      }

      // 每 0.25 s 判定光束線段對玩家傷害
      this.beamTickTimer -= dt;
      if (this.beamTickTimer <= 0 && ctx.playerAlive) {
        this.beamTickTimer = BOSS_CONST.beamTickInterval;
        const dSeg = pointToSegmentDist(ctx.playerPos, this.tmpCore, this.beamAim);
        if (dSeg <= BOSS_CONST.beamWidth * 0.72) {
          this.tmpKb.subVectors(ctx.playerPos, this.tmpCore).setY(0).normalize().multiplyScalar(6.5).setY(3.2);
          ctx.onDamage({
            targetId: 'player', attackerId: 'opponent',
            amount: BOSS_CONST.beamTickDamage, kind: 'ultimate',
            hitPos: ctx.playerPos.clone(), knockback: this.tmpKb.clone(), slowSec: 0,
          });
        }
      }
    } else {
      this.coreChargeBoost = Math.max(0, this.coreChargeBoost - dt * 3.0);
      if (this.beamSfx !== 0) {
        gameAudio.stopLoop(this.beamSfx, 0.45);
        this.beamSfx = 0;
      }
    }
  }

  /** 結束或強制中斷目前招式（死亡、狂暴或重開用） */
  cancel(): void {
    this.kind = null;
    this.telegraphProgress = 0;
    this.fistChargeBoost = 0;
    this.coreChargeBoost = 0;
    this.debris.setThrownRock(false);
    this.stopHandles();
  }

  private stopHandles(): void {
    gameAudio.stopLoop(this.windupSfx, 0.2);
    gameAudio.stopLoop(this.beamSfx, 0.3);
    this.windupSfx = 0;
    this.beamSfx = 0;
    if (this.telegraphHandle) {
      this.telegraphHandle.stop();
      this.telegraphHandle = null;
    }
    this.bossVfx.beam.stop();
    this.rockReleased = false;
    deflectables.remove(this.rockDeflectable);
  }

  /** H8：巨石喺半空被斬落 → 唔再落地、冇傷害，原地碎開＋細衝擊波 */
  private shatterRockMidAir(): void {
    if (this.impactFired) return;
    this.impactFired = true;
    deflectables.remove(this.rockDeflectable);
    this.telegraphProgress = 0;
    if (this.telegraphHandle) {
      this.telegraphHandle.stop();
      this.telegraphHandle = null;
    }
    this.debris.setThrownRock(false);
    // G11：參考片巨石被打中會爆成十幾塊大碎石跌落 → 14 → 22 塊、碎塊加大
    this.debris.spawnBurst(this.tmpRockPos, 22, 9.5, 0.65, 1.45);
    this.bossVfx.impactBurst(this.tmpRockPos, 4.0);
    gameAudio.play('bossThrowImpact', this.tmpRockPos, 0.7);
  }
}

/** 計算點 P 到線段 AB 的最短三維距離（供核心光束傷害判定） */
function pointToSegmentDist(p: Vector3, a: Vector3, b: Vector3): number {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / lenSq)) : 0;
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t), p.z - (a.z + abz * t));
}
