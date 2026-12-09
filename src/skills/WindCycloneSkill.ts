import { Group, Vector3 } from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import { gameAudio } from '../audio';
import { COMBAT_CONST, type CombatTarget, type FighterId, type SkillHazard } from '../gameplay/combat/types';
import type { VfxHandle } from '../vfx/types';
import type { VfxManager } from '../vfx/VfxManager';
import type { SkillCastContext, SkillEffect } from './types';

interface WindInstance {
  active: boolean;
  pos: Vector3;
  dir: Vector3;
  age: number;
  duration: number;
  speed: number;
  swirlTimer: number;
  blastCooldown: number;
  hitTargets: Set<FighterId>;
  vortexVfx: VfxHandle | null;
  dustVfx: VfxHandle | null;
  ctx: SkillCastContext | null;
  /** 旋風循環音效 token（0 = 冇） */
  sfx: number;
}

interface PendingWindCombo {
  target: CombatTarget;
  ctx: SkillCastContext;
  dir: Vector3;
  hitsLeft: number;
  timer: number;
}

const MAX_ACTIVE = 3;

/**
 * 風元素技能：風刃旋風（00GameDevs）
 * - 移動主體：presets/wind-vortex 搭配底座 presets/dust-devil 沿準星水平方向前進；
 * - 破牆回饋：撞破牆體時於破牆處觸發 presets/shockwave 氣浪；
 * - 保留原捲磚、推磚、explode(medium) 與 3 段風刃連擊傷害。
 */
export class WindCycloneSkill implements SkillEffect {
  readonly element = 'wind' as const;
  readonly group = new Group();
  private readonly pool: WindInstance[] = [];
  private readonly combos: PendingWindCombo[] = [];
  private readonly tmpHitCenter = new Vector3();
  private cursor = 0;

  constructor(private readonly vfx: VfxManager) {
    this.group.name = 'windCycloneSkill';
    for (let i = 0; i < MAX_ACTIVE; i++) {
      this.pool.push({
        active: false,
        pos: new Vector3(),
        dir: new Vector3(0, 0, -1),
        age: 0,
        duration: 1.4,
        speed: 18,
        swirlTimer: 0,
        blastCooldown: 0,
        hitTargets: new Set<FighterId>(),
        vortexVfx: null,
        dustVfx: null,
        ctx: null,
        sfx: 0,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    if (inst.active) {
      inst.vortexVfx?.stop();
      inst.dustVfx?.stop();
    }
    gameAudio.stopLoop(inst.sfx, 0.2);

    const speed = Math.max(20, ctx.tuning.windSpeed);
    const range = ctx.casterId === 'player'
      ? Math.max(90, Math.min(240, ctx.aim.distance + 24))
      : Math.max(24, ctx.tuning.windRange);

    inst.active = true;
    inst.age = 0;
    inst.speed = speed;
    inst.duration = range / speed;
    inst.swirlTimer = 0;
    inst.blastCooldown = 0;
    inst.hitTargets.clear();
    inst.ctx = ctx;

    inst.dir.set(ctx.aim.point.x - ctx.handPos.x, 0, ctx.aim.point.z - ctx.handPos.z);
    if (inst.dir.lengthSq() < 4.0) inst.dir.copy(ctx.aim.flatDirection);
    else inst.dir.normalize();

    inst.pos.copy(ctx.handPos).addScaledVector(inst.dir, 1.6);
    inst.pos.y = sampleIslandHeight(inst.pos.x, inst.pos.z);

    const isOpponent = ctx.casterId === 'opponent';
    inst.vortexVfx = this.vfx.spawn('presets/wind-vortex', {
      position: inst.pos,
      size: 1.35,
      speed: 1.3,
      isOpponent,
    });
    inst.dustVfx = this.vfx.spawn('presets/dust-devil', {
      position: inst.pos,
      size: 0.95,
      speed: 1.25,
      isOpponent,
    });
    // 出手帶通掃頻＋跟住旋風移動嘅循環呼嘯
    gameAudio.play('windCast', ctx.handPos);
    inst.sfx = gameAudio.startLoop('windCyclone', inst.pos);
  }

  update(dt: number): void {
    this.updateCombos(dt);

    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;
      if (inst.age >= inst.duration) {
        inst.active = false;
        inst.vortexVfx?.stop();
        inst.dustVfx?.stop();
        inst.vortexVfx = null;
        inst.dustVfx = null;
        gameAudio.stopLoop(inst.sfx, 0.5);
        inst.sfx = 0;
        continue;
      }

      inst.pos.addScaledVector(inst.dir, inst.speed * dt);
      inst.pos.y = sampleIslandHeight(inst.pos.x, inst.pos.z);

      if (inst.vortexVfx && !inst.vortexVfx.finished) {
        inst.vortexVfx.group.position.copy(inst.pos);
      }
      if (inst.dustVfx && !inst.dustVfx.finished) {
        inst.dustVfx.group.position.copy(inst.pos);
      }
      gameAudio.moveLoop(inst.sfx, inst.pos);

      // 沿路持續捲起碎磚與小物件並向前帶動
      inst.swirlTimer -= dt;
      if (inst.swirlTimer <= 0) {
        inst.swirlTimer = 0.08;
        this.tmpHitCenter.set(inst.pos.x, inst.pos.y + 1.8, inst.pos.z);
        inst.ctx.destruction.swirlDebris(this.tmpHitCenter, 5.4, 11.5, 6.2, -2.0);
        inst.ctx.destruction.pushDebris(this.tmpHitCenter, 4.6, inst.dir, 5.2, 1.4);
      }

      // 撞到建築時觸發 explode(medium) 並於破牆處噴出 presets/shockwave
      inst.blastCooldown = Math.max(0, inst.blastCooldown - dt);
      if (inst.blastCooldown <= 0) {
        this.tmpHitCenter.set(inst.pos.x, inst.pos.y + 1.8, inst.pos.z);
        if (inst.ctx.destruction.hasStaticBrickInRadius(this.tmpHitCenter, 2.5)) {
          inst.blastCooldown = 0.16;
          const med = EXPLOSION_PRESETS.medium;
          const broken = inst.ctx.destruction.explode(this.tmpHitCenter, med.radius, med.force, med.upward);
          inst.ctx.destruction.pushDebris(this.tmpHitCenter, med.radius + 1.4, inst.dir, 10.5, 3.6);
          if (broken > 0) {
            this.vfx.spawn('presets/shockwave', {
              position: this.tmpHitCenter,
              size: 0.75,
              color: '#d8e8dc',
            });
            inst.ctx.onWorldHit?.(this.tmpHitCenter, true);
            inst.ctx.onImpact(broken, Math.min(0.48, 0.20 + broken * 0.015), 0.24);
          }
        }
      }

      this.checkCharacterHits(inst);
    }
  }

  private checkCharacterHits(inst: WindInstance): void {
    const ctx = inst.ctx;
    if (!ctx) return;
    const hitR = COMBAT_CONST.windHitRadius;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId || inst.hitTargets.has(t.id)) continue;
      const dx = t.position.x - inst.pos.x;
      const dz = t.position.z - inst.pos.z;
      const rSum = hitR + t.radius;
      if (dx * dx + dz * dz > rSum * rSum) continue;
      if (t.position.y > inst.pos.y + 5.6 || t.position.y + t.height < inst.pos.y - 1.2) continue;

      inst.hitTargets.add(t.id);
      this.applyComboHit(t, ctx, inst.dir, true);
      this.combos.push({
        target: t,
        ctx,
        dir: inst.dir.clone(),
        hitsLeft: COMBAT_CONST.windHitCount - 1,
        timer: COMBAT_CONST.windHitInterval,
      });
    }
  }

  private updateCombos(dt: number): void {
    for (let i = this.combos.length - 1; i >= 0; i--) {
      const c = this.combos[i]!;
      if (!c.target.alive || c.hitsLeft <= 0) {
        this.combos.splice(i, 1);
        continue;
      }
      c.timer -= dt;
      if (c.timer <= 0) {
        this.applyComboHit(c.target, c.ctx, c.dir, false);
        c.hitsLeft--;
        c.timer = COMBAT_CONST.windHitInterval;
        if (c.hitsLeft <= 0) this.combos.splice(i, 1);
      }
    }
  }

  private applyComboHit(target: CombatTarget, ctx: SkillCastContext, dir: Vector3, firstHit: boolean): void {
    const kbXZ = firstHit ? COMBAT_CONST.windKnockbackXZ : 2.6;
    const kbY = firstHit ? COMBAT_CONST.windKnockbackY : 2.2;
    ctx.onDamage({
      targetId: target.id,
      attackerId: ctx.casterId,
      amount: COMBAT_CONST.windHitDamage,
      kind: 'wind',
      hitPos: target.position.clone().setY(target.position.y + 1.45),
      knockback: new Vector3(dir.x * kbXZ, kbY, dir.z * kbXZ),
      slowSec: 0,
    });
    gameAudio.play('windSlash', target.position, firstHit ? 1 : 0.7);
    if (firstHit) {
      this.vfx.spawn('presets/shockwave', {
        position: target.position.clone().setY(target.position.y + 0.5),
        size: 0.55,
        color: '#a4dfd1',
      });
    }
  }

  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId,
        kind: 'wind',
        pos: inst.pos,
        dir: inst.dir,
        radius: COMBAT_CONST.windHitRadius + 0.8,
        remainingRange: Math.max(0, (inst.duration - inst.age) * inst.speed),
      });
    }
  }

  reset(): void {
    this.combos.length = 0;
    for (const inst of this.pool) {
      inst.active = false;
      inst.vortexVfx?.stop();
      inst.dustVfx?.stop();
      inst.vortexVfx = null;
      inst.dustVfx = null;
      inst.hitTargets.clear();
      inst.ctx = null;
      gameAudio.stopLoop(inst.sfx, 0.1);
      inst.sfx = 0;
    }
  }

  dispose(): void {
    this.reset();
  }
}
