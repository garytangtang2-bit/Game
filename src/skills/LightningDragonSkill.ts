import { Group, Vector3 } from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { gameAudio } from '../audio';
import { COMBAT_CONST, type FighterId, type SkillHazard } from '../gameplay/combat/types';
import type { VfxHandle } from '../vfx/types';
import type { VfxManager } from '../vfx/VfxManager';
import { LightningDragonVfx } from '../vfx/LightningDragonVfx';
import { skillShowcase } from '../gameplay/SkillShowcaseCamera';
import type { SkillCastContext, SkillEffect } from './types';

const MAX_ACTIVE = 3;
const UP = new Vector3(0, 1, 0);

interface LightningInstance {
  active: boolean;
  impacted: boolean;
  age: number;
  flightDur: number;
  impactPos: Vector3;
  diveDir: Vector3;
  vfx: VfxHandle | null;
  ctx: SkillCastContext | null;
}

/**
 * 雷元素技能：金刃雷矢＋天降落雷（00GameDevs）
 * - 飛行段：presets/electric-magic-arrow-strike 由手掌直衝準星命中點；
 * - 命中段：呼叫箭矢 hit() 並生成 presets/thunder-strike ＋ presets/energy-burst，
 *   保留原天空壓暗、落點 900 傷害、3 目標連鎖傷害、建築破壞與震屏。
 */
export class LightningDragonSkill implements SkillEffect {
  readonly element = 'lightning' as const;
  readonly group = new Group();
  private readonly pool: LightningInstance[] = [];
  private readonly tmpCastDir = new Vector3();
  private readonly hitIdSet = new Set<FighterId>();
  private cursor = 0;

  /** 兩條雷龍輪流用（冷卻 6 s、一條飛行連淡出最多 3.7 s） */
  private readonly dragons = [new LightningDragonVfx(), new LightningDragonVfx()];
  private dragonCursor = 0;

  constructor(private readonly vfx: VfxManager) {
    this.group.name = 'lightningDragonSkill';
    for (const d of this.dragons) this.group.add(d.group);
    for (let i = 0; i < MAX_ACTIVE; i++) {
      this.pool.push({
        active: false,
        impacted: false,
        age: 0,
        flightDur: 0.72,
        impactPos: new Vector3(),
        diveDir: new Vector3(0, 0, -1),
        vfx: null,
        ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    if (inst.active && inst.vfx) inst.vfx.stop();

    ctx.onSkyDarken?.(0.35);

    const h = ctx.handPos;
    const tx = ctx.aim.point.x;
    const ty = ctx.aim.hit ? ctx.aim.point.y : sampleIslandHeight(tx, ctx.aim.point.z);
    const tz = ctx.aim.point.z;
    this.tmpCastDir.set(tx - h.x, ty - h.y, tz - h.z);
    let dist = this.tmpCastDir.length();
    if (dist < 1.5) {
      this.tmpCastDir.copy(ctx.aim.direction);
      dist = 18;
    } else {
      this.tmpCastDir.divideScalar(dist);
    }

    inst.active = true;
    inst.impacted = false;
    inst.age = 0;
    // 雷龍要睇得清游動過程：飛行 2.0–3.0 s（以前雷矢 0.42–1.5 s 一閃即逝）
    inst.flightDur = Math.max(2.0, Math.min(3.0, 1.8 + dist / 30));
    inst.impactPos.set(tx, ty, tz);
    inst.diveDir.copy(this.tmpCastDir);
    inst.ctx = ctx;

    // 雷電龍：由手掌升空盤旋，游到目標上空再俯衝（Gary 2026-12-09）
    const dragon = this.dragons.find((d) => !d.busy) ?? this.dragons[this.dragonCursor++ % this.dragons.length]!;
    dragon.launch(h, inst.impactPos, inst.flightDur);
    // 玩家施放：鏡頭後退升高，睇晒成條龍游過去再停留 1.2 s 睇撞擊
    if (ctx.casterId === 'player') skillShowcase.request(inst.impactPos, inst.flightDur, 10, 1.2);
    inst.vfx = null;
    // 雷矢飛行電流嗡嗡（長度對齊飛行時間）
    gameAudio.play('lightningCast', h, 1, inst.flightDur);
  }

  update(dt: number): void {
    for (const d of this.dragons) d.update(dt);
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;
      if (!inst.impacted && inst.age >= inst.flightDur) {
        inst.impacted = true;
        inst.active = false;
        this.triggerImpact(inst);
      }
    }
  }

  private triggerImpact(inst: LightningInstance): void {
    const ctx = inst.ctx;
    inst.vfx?.hit?.(inst.impactPos, UP);
    inst.vfx = null;
    if (!ctx) return;

    const hit = inst.impactPos;
    const isOpponent = ctx.casterId === 'opponent';
    // 龍頭撞落：落雷同電爆放大（展示級）
    this.vfx.spawn('presets/thunder-strike', { position: hit, size: 2.4, isOpponent });
    gameAudio.play('thunder', hit);
    this.vfx.spawn('presets/energy-burst', { position: hit, size: 2.2, isOpponent });

    let totalBroken = ctx.destruction.explode(hit, COMBAT_CONST.lightningImpactRadius, 10.8, 0.40);
    ctx.onScreenFlash?.(0.40, 'lightning');

    // 1) 落點主爆發傷害（半徑 4 m，900 傷害）
    this.hitIdSet.clear();
    const impactR = COMBAT_CONST.lightningImpactRadius;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const rSum = impactR + t.radius;
      if (dx * dx + dz * dz > rSum * rSum) continue;
      if (t.position.y > hit.y + 5.5 || t.position.y + t.height < hit.y - 2.0) continue;
      this.hitIdSet.add(t.id);
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId, amount: COMBAT_CONST.lightningImpactDamage,
        kind: 'lightning', hitPos: t.position.clone().setY(t.position.y + 1.5),
        knockback: new Vector3(
          (dx / dist) * COMBAT_CONST.lightningKnockbackXZ,
          COMBAT_CONST.lightningKnockbackY,
          (dz / dist) * COMBAT_CONST.lightningKnockbackXZ,
        ),
        slowSec: 0,
      });
    }

    // 2) 附近 6 m 內最多 3 目標連鎖閃電（含敵方角色與建築磚塊）
    const chainR = COMBAT_CONST.lightningChainRadius;
    let chainsUsed = 0;
    for (const t of ctx.targets) {
      if (chainsUsed >= COMBAT_CONST.lightningMaxChains) break;
      if (!t.alive || t.id === ctx.casterId || this.hitIdSet.has(t.id)) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const rSum = chainR + t.radius;
      if (dx * dx + dz * dz > rSum * rSum) continue;
      chainsUsed++;
      this.vfx.spawn('presets/energy-burst', {
        position: t.position.clone().setY(t.position.y + 1.1),
        size: 0.72,
      });
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId, amount: COMBAT_CONST.lightningChainDamage,
        kind: 'lightning', hitPos: t.position.clone().setY(t.position.y + 1.5),
        knockback: new Vector3((dx / dist) * 5.2, 4.0, (dz / dist) * 5.2),
        slowSec: 0,
      });
    }
    const brickSlots = COMBAT_CONST.lightningMaxChains - chainsUsed;
    if (brickSlots > 0) {
      const brickTargets = ctx.destruction.findNearbyBricks(hit, chainR, brickSlots);
      for (const bPos of brickTargets) {
        totalBroken += ctx.destruction.explode(bPos, 1.5, 7.6, 0.36);
        this.vfx.spawn('presets/energy-burst', { position: bPos, size: 0.65 });
      }
    }

    if (totalBroken > 0) ctx.onWorldHit?.(hit, true);
    ctx.onImpact(totalBroken, 0.70, 0.34);
  }

  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || inst.impacted || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId,
        kind: 'lightning',
        pos: inst.impactPos,
        dir: inst.diveDir,
        radius: COMBAT_CONST.lightningImpactRadius + 0.8,
        remainingRange: 3.0,
      });
    }
  }

  /** 開場預熱：畫一格完整雷龍，令材質喺 compileAsync 前後都已編譯 */
  warmup(anchor: Vector3): void {
    for (const d of this.dragons) d.warmupAt(anchor);
  }

  reset(): void {
    for (const d of this.dragons) d.stop();
    for (const inst of this.pool) {
      inst.active = false;
      inst.impacted = false;
      inst.vfx?.stop();
      inst.vfx = null;
      inst.ctx = null;
    }
  }

  dispose(): void {
    this.reset();
  }
}
