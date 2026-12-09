import { Group, Vector3 } from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import { gameAudio } from '../audio';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import type { VfxHandle } from '../vfx/types';
import type { VfxManager } from '../vfx/VfxManager';
import type { SkillCastContext } from './types';

/** 大招「星劍焚界」專屬上下文（延伸共用上下文，附加施法者浮空、鏡頭拉遠與全畫面微暗回呼） */
export interface UltimateCastContext extends SkillCastContext {
  readonly onCasterFloat: (height: number, raising: boolean) => void;
  readonly onCameraFraming?: (weight: number) => void;
  readonly onUltDim?: (weight: number) => void;
  /** true＝已由 CastCharge 完成 1.4 s 蓄力，釋放瞬間直接切入光束發射與傷害段 */
  readonly skipCharge?: boolean;
}

const MAX_ACTIVE = 2;
const PHASE_CHARGE = 1.0;
/**
 * 終結時刻 3.3 s：對齊 starblade-cataclysm 光束停止（視覺 17.7 s，speed=2、自 11.1 s 切入 →
 * (17.7 − 11.1) / 2 = 3.3 s），其自帶地面連爆由 17.72 s 開始。原版為 3.0 s，為對齊畫面延後 0.3 s；
 * 8 段柱傷害（1.0 + 7 × 0.25 = 2.75 s）時間不變。
 */
const PHASE_PILLAR_END = 3.3;
const PHASE_TOTAL = 3.9;
const PILLAR_HEIGHT = 17.5;
/** 星劍時間線切入點與播放速度：11.1 s 起播、2 倍速 → 實時 1.0 s 抵達 13.1 s 光束發射 */
const CATACLYSM_START = 11.1;
const CATACLYSM_SPEED = 2.0;
/** 掃射路徑（本地 y=0；本地 +X 對準施法者→落點的水平方向）；長度 8 m → 地面連爆縮放 0.8 */
const SWEEP_START = new Vector3(-4, 0, 0);
const SWEEP_END = new Vector3(4, 0, 0);
const DOWN = new Vector3(0, -1, 0);

interface UltInstance {
  active: boolean;
  age: number;
  targetPos: Vector3;
  ticksDone: number;
  explodesDone: number;
  finaleDone: boolean;
  cataclysmVfx: VfxHandle | null;
  ctx: UltimateCastContext | null;
}

/**
 * 大招（F 鍵，00GameDevs）：
 * - 0–1.0 s：浮空蓄力，播放 standalone/starblade-cataclysm 蓄力四瓣核心（speed=2、自 11.1 s 切入）；
 * - 1.0–3.3 s：視覺 13.1 s 起星劍光束貫地，每 0.25 s 造成傷害（8 × 225 = 1800）並連爆 3 次 explode(ultimate)；
 * - 3.3–3.9 s：光束停止瞬間觸發 standalone/starblade-explosion ＋ impact-frame 衝擊幀與終結破拆。
 * 星劍與終結爆炸以真實時間推進（realTime），蓄力段 0.5× 慢動作不會拖慢畫面而錯開判定。
 */
export class UltimatePillarSkill {
  readonly group = new Group();
  private readonly pool: UltInstance[] = [];
  private readonly tmpBlast = new Vector3();
  private readonly tmpDir = new Vector3();
  private cursor = 0;

  constructor(private readonly vfx: VfxManager) {
    this.group.name = 'ultimatePillarSkill';
    for (let i = 0; i < MAX_ACTIVE; i++) {
      this.pool.push({
        active: false,
        age: 0,
        targetPos: new Vector3(),
        ticksDone: 0,
        explodesDone: 0,
        finaleDone: false,
        cataclysmVfx: null,
        ctx: null,
      });
    }
  }

  cast(ctx: UltimateCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    if (inst.active && inst.ctx) this.endInstance(inst);

    const tx = ctx.aim.point.x;
    const tz = ctx.aim.point.z;
    const ty = ctx.aim.hit ? ctx.aim.point.y : sampleIslandHeight(tx, tz);

    inst.active = true;
    const skip = ctx.skipCharge === true;
    inst.age = skip ? PHASE_CHARGE : 0;
    inst.targetPos.set(tx, ty, tz);
    inst.ticksDone = 0;
    inst.explodesDone = 0;
    inst.finaleDone = false;
    inst.ctx = ctx;

    // 先設掃射路徑（會重啟時間線）再跳到對應起點：skipCharge 時直切 13.0 s 光束立即貫地
    this.tmpDir.set(tx - ctx.casterPos.x, 0, tz - ctx.casterPos.z);
    if (this.tmpDir.lengthSq() < 1e-4) this.tmpDir.copy(ctx.aim.flatDirection);
    inst.cataclysmVfx = this.vfx.spawn('standalone/starblade-cataclysm', {
      position: inst.targetPos,
      direction: this.tmpDir,
      sweepPath: [SWEEP_START, SWEEP_END],
      size: 1.0,
      speed: CATACLYSM_SPEED,
      startTime: skip ? 13.0 : CATACLYSM_START,
      realTime: true,
    });

    // 未經 CastCharge 蓄力（除錯／演示路徑）時，喺呢度補播蓄力上升音＋D 大三和弦 pad
    if (!skip) gameAudio.play('ultCast', ctx.casterPos, 1, PHASE_CHARGE);
    if (ctx.casterId === 'player') {
      if (!skip) ctx.onSlowMo?.(PHASE_CHARGE, 0.5);
      ctx.onCameraFraming?.(skip ? 0.65 : 1.0);
      ctx.onUltDim?.(skip ? 0.55 : 1.0);
    }
    ctx.onCasterFloat(skip ? 1.8 : 2.0, true);
  }

  /** 以真實時間 realDt 推進 0–1.0–3.3–3.9 秒三階段演出（讓 0.5× 慢動作只影響其他物件） */
  update(realDt: number): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += realDt;
      if (inst.age >= PHASE_TOTAL) {
        this.endInstance(inst);
        continue;
      }
      this.stepInstance(inst);
    }
  }

  private stepInstance(inst: UltInstance): void {
    const ctx = inst.ctx!;
    const t = inst.age;
    const openT = Math.min(1, t / PHASE_CHARGE);

    if (t < PHASE_CHARGE) {
      const lift = 2.0 * (1 - Math.pow(1 - openT, 2.2));
      ctx.onCasterFloat(lift, true);
      if (ctx.casterId === 'player') ctx.onUltDim?.(Math.min(1, openT * 2.6));
      return;
    }

    if (ctx.casterId === 'player') {
      const relax = Math.max(0, 1 - (t - PHASE_CHARGE) * 1.4);
      ctx.onUltDim?.(relax * 0.55);
      ctx.onCameraFraming?.(t < 2.6 ? 0.65 : Math.max(0, PHASE_TOTAL - t));
    }

    if (t < PHASE_PILLAR_END) {
      const casterY = Math.max(0, 2.0 * (1 - Math.min(1, (t - PHASE_CHARGE) / 0.45)));
      ctx.onCasterFloat(casterY, t < 1.35);
      this.stepPillarBarrage(inst, t - PHASE_CHARGE);
      return;
    }

    ctx.onCasterFloat(0, false);
    if (!inst.finaleDone) {
      inst.finaleDone = true;
      this.triggerFinale(inst);
    }
  }

  private stepPillarBarrage(inst: UltInstance, pillarElapsed: number): void {
    const expectedTicks = Math.min(8, Math.floor(pillarElapsed / COMBAT_CONST.ultTickInterval) + 1);
    while (inst.ticksDone < expectedTicks) {
      inst.ticksDone++;
      this.applyPillarDamage(inst, inst.ticksDone === 8);
    }
    const explodeTimes = [0.0, 0.65, 1.32];
    while (inst.explodesDone < explodeTimes.length && pillarElapsed >= explodeTimes[inst.explodesDone]!) {
      this.triggerUltExplode(inst, inst.explodesDone);
      inst.explodesDone++;
    }
  }

  private triggerFinale(inst: UltInstance): void {
    const ctx = inst.ctx!;
    const hit = inst.targetPos;
    const ult = EXPLOSION_PRESETS.ultimate;
    const broken = ctx.destruction.explode(hit, ult.radius + 2.5, ult.force + 1.5, 0.55);
    gameAudio.play('ultFinale', hit);

    this.vfx.spawn('standalone/starblade-explosion', {
      position: hit,
      size: 1.45,
      realTime: true,
    });
    // 終結大爆瞬間觸發 00GameDevs 衝擊幀（400 ms 黑白反相剪影＋星芒爆光）
    ctx.onImpactFrame?.(hit);
    ctx.onScreenFlash?.(0.36, 'ultimate');
    ctx.onImpact(broken, 0.96, 0.42);
  }

  private triggerUltExplode(inst: UltInstance, waveIdx: number): void {
    const ctx = inst.ctx!;
    const hit = inst.targetPos;
    const ult = EXPLOSION_PRESETS.ultimate;
    let broken = ctx.destruction.explode(hit, ult.radius, ult.force, ult.upward);
    // 第一波＝光柱貫地瞬間：起光柱轟鳴（持續到終結大爆），每波再加一下連爆轟
    if (waveIdx === 0) gameAudio.play('ultPillar', hit, 1, PHASE_PILLAR_END - PHASE_CHARGE);
    gameAudio.play('ultBlast', hit, 0.8 + waveIdx * 0.1);
    this.tmpBlast.set(hit.x, hit.y + 3.2 + waveIdx * 2.4, hit.z);
    broken += ctx.destruction.explode(this.tmpBlast, ult.radius, ult.force, ult.upward);
    if (waveIdx === 1) {
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2;
        this.tmpBlast.set(hit.x + Math.cos(a) * 4.2, hit.y + 1.6, hit.z + Math.sin(a) * 4.2);
        broken += ctx.destruction.explode(this.tmpBlast, ult.radius * 0.85, ult.force, ult.upward);
      }
    }
    if (broken > 0) ctx.onWorldHit?.(hit, true);
    ctx.onImpact(broken, 0.55, 0.28);
  }

  private applyPillarDamage(inst: UltInstance, isFinale: boolean): void {
    const ctx = inst.ctx!;
    const hit = inst.targetPos;
    const hitR = isFinale ? COMBAT_CONST.ultFinisherRadius : COMBAT_CONST.ultPillarRadius + 2.4;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const dist = Math.hypot(dx, dz);
      if (dist > hitR + t.radius) continue;
      if (t.position.y > hit.y + PILLAR_HEIGHT || t.position.y + t.height < hit.y - 2.0) continue;
      const invD = dist > 0.05 ? 1 / dist : 1;
      const kb = isFinale
        ? new Vector3(dx * invD * COMBAT_CONST.ultKnockbackXZ, COMBAT_CONST.ultKnockbackY, dz * invD * COMBAT_CONST.ultKnockbackXZ)
        : new Vector3(0, 1.4, 0);
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId,
        amount: COMBAT_CONST.ultTickDamage, kind: 'ultimate',
        hitPos: t.position.clone().setY(t.position.y + 1.6),
        knockback: kb,
        slowSec: 0,
      });
    }
  }

  private endInstance(inst: UltInstance): void {
    const ctx = inst.ctx;
    inst.active = false;
    inst.cataclysmVfx = null;
    inst.ctx = null;
    if (ctx) {
      ctx.onCasterFloat(0, false);
      if (ctx.casterId === 'player') {
        ctx.onCameraFraming?.(0);
        ctx.onUltDim?.(0);
      }
    }
  }

  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId, kind: 'ultimate',
        pos: inst.targetPos, dir: DOWN, radius: 7.0, remainingRange: 2.0,
      });
    }
  }

  warmup(_anchor: Vector3): void {}

  reset(): void {
    for (const inst of this.pool) this.endInstance(inst);
  }

  dispose(): void {
    this.reset();
  }
}
