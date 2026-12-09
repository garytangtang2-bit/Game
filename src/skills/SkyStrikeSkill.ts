import { Group, Vector3 } from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { gameAudio } from '../audio';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import { skillShowcase } from '../gameplay/SkillShowcaseCamera';
import type { VfxManager } from '../vfx/VfxManager';
import type { PlayerVfxId } from '../vfx/types';
import type { ElementId, SkillCastContext, SkillEffect } from './types';

const DOWN = new Vector3(0, -1, 0);
const MAX_ACTIVE = 2;

/** 一個「由天而降」展示級技能嘅參數（全部以特效原速 speed=1 時間線為準） */
export interface SkyStrikeConfig {
  readonly element: ElementId;
  readonly vfxId: PlayerVfxId;
  readonly vfxSize: number;
  /** 特效時間線上撞地嗰刻（秒），傷害、破壞、震屏全部對齊呢一刻 */
  readonly impactSec: number;
  /** 由準星落點計，傷害半徑（m） */
  readonly blastRadius: number;
  readonly centerDamage: number;
  readonly edgeDamage: number;
  /** 建築破壞半徑同力度 */
  readonly breakRadius: number;
  readonly breakForce: number;
  /** 展示鏡頭：特效喺落點上空幾高開始出現（雲層／劍身），鏡頭由呢個高度跟住落 */
  readonly skyHeight: number;
  /** 撞地後鏡頭留喺爆炸畫面幾耐先交返玩家 */
  readonly holdAfterImpact: number;
}

interface StrikeInstance {
  active: boolean;
  age: number;
  targetPos: Vector3;
  ctx: SkillCastContext | null;
}

/**
 * 展示級「天降」技能（Gary 2026-12-09：要睇清楚成個釋放過程、要毀天滅地）：
 * - 喺準星落點（腳下地面）原速播放完整 00gamedevs 特效：雲層聚集 → 巨物墜落 → 撞地 → 火柱碎石；
 * - 唔加速、唔跳過時間線（以前隕石 speed 1.0 但用細版 meteor-strike，大招仲 speed=2 跳過 11 秒）；
 * - 施放瞬間通知展示鏡頭：由上空跟住墜落物落到撞地，再望住爆炸，令玩家同觀眾睇到成個過程。
 */
export class SkyStrikeSkill implements SkillEffect {
  readonly element: ElementId;
  readonly group = new Group();
  private readonly pool: StrikeInstance[] = [];
  private readonly tmpSky = new Vector3();
  private cursor = 0;

  constructor(private readonly vfx: VfxManager, private readonly cfg: SkyStrikeConfig) {
    this.element = cfg.element;
    this.group.name = `skyStrike_${cfg.element}`;
    for (let i = 0; i < MAX_ACTIVE; i++) {
      this.pool.push({ active: false, age: 0, targetPos: new Vector3(), ctx: null });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    const tx = ctx.aim.point.x;
    const tz = ctx.aim.point.z;
    // 天降技一律砸落地面：準星指住 Boss 身體都係落佢腳下（避免半空爆炸睇到特效底部）
    const ty = ctx.aim.hit && ctx.aim.targetKind !== 'enemy' ? ctx.aim.point.y : sampleIslandHeight(tx, tz);
    inst.active = true;
    inst.age = 0;
    inst.ctx = ctx;
    inst.targetPos.set(tx, ty, tz);

    this.vfx.spawn(this.cfg.vfxId, {
      position: inst.targetPos,
      size: this.cfg.vfxSize,
      speed: 1.0,
      isOpponent: ctx.casterId === 'opponent',
    });
    this.tmpSky.copy(inst.targetPos).setY(inst.targetPos.y + this.cfg.skyHeight * 0.5);
    gameAudio.play('meteorFall', this.tmpSky, 1, this.cfg.impactSec);
    if (ctx.casterId !== 'opponent') {
      skillShowcase.request(inst.targetPos, this.cfg.impactSec, this.cfg.skyHeight, this.cfg.holdAfterImpact);
    }
  }

  update(dt: number): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;
      if (inst.age >= this.cfg.impactSec) {
        inst.active = false;
        this.triggerImpact(inst.ctx, inst.targetPos);
        inst.ctx = null;
      }
    }
  }

  private triggerImpact(ctx: SkillCastContext, hit: Vector3): void {
    const c = this.cfg;
    const broken = ctx.destruction.explode(hit, c.breakRadius, c.breakForce, 0.45);
    gameAudio.play('meteorImpact', hit);
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist > c.blastRadius + t.radius) continue;
      if (t.position.y > hit.y + 14.0 || t.position.y + t.height < hit.y - 2.5) continue;
      // 中心最痛，邊緣線性遞減
      const falloffT = Math.min(1, horizDist / c.blastRadius);
      const amount = Math.round(c.centerDamage - falloffT * (c.centerDamage - c.edgeDamage));
      const invD = horizDist > 0.05 ? 1 / horizDist : 1;
      const kbMul = 1.0 - falloffT * 0.45;
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId, amount, kind: c.element,
        hitPos: t.position.clone().setY(t.position.y + 1.6),
        knockback: new Vector3(
          dx * invD * COMBAT_CONST.meteorKnockbackXZ * kbMul,
          COMBAT_CONST.meteorKnockbackY * kbMul,
          dz * invD * COMBAT_CONST.meteorKnockbackXZ * kbMul,
        ),
        slowSec: 0,
      });
    }
    if (broken > 0) ctx.onWorldHit?.(hit, true);
    // 白閃只得三種色：土用土色，其他天降技用大招金白
    ctx.onScreenFlash?.(0.42, c.element === 'earth' ? 'earth' : 'ultimate');
    ctx.onSlowMo?.(0.3, 0.35);
    ctx.onImpact(broken, 1.0, 0.45);
  }

  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId,
        kind: this.cfg.element,
        pos: inst.targetPos,
        dir: DOWN,
        radius: this.cfg.blastRadius + 0.5,
        remainingRange: 2.0,
      });
    }
  }

  reset(): void {
    for (const inst of this.pool) {
      inst.active = false;
      inst.ctx = null;
    }
  }

  dispose(): void {
    this.reset();
  }
}
