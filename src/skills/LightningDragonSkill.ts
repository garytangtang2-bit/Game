import { LightningPillar } from '../vfx/LightningPillar';
import { BossSurfaceArcs } from '../vfx/BossSurfaceArcs';
import { SKILL_VFX_SCALE } from './SkillScale';
import { Group, Vector3 } from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { gameAudio } from '../audio';
import { COMBAT_CONST, type FighterId, type SkillHazard } from '../gameplay/combat/types';
import type { VfxHandle } from '../vfx/types';
import type { VfxManager } from '../vfx/VfxManager';
import type { SkillCastContext, SkillEffect } from './types';

const MAX_ACTIVE = 3;
/**
 * 天雷直劈（H3，Gary 2026-12-10）：雷龍飛行 2–3 s 太慢、近鏡頭時紫色一大嚿遮半畫面、似條蟲蠕動 →
 * 施放後 0.45 s 一道落雷由目標上空直劈落地，唔使飛行
 */
const STRIKE_DELAY_SEC = 0.45;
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
 * 雷元素技能：天雷直劈（00GameDevs presets/thunder-strike）
 * - 施放：天空壓暗，0.45 s 後一道落雷由目標上空劈落（玩家飛高都睇到，因為係由天打落）；
 * - 命中：thunder-strike ＋ 細 energy-burst，保留落點傷害、3 目標連鎖、建築破壞與震屏。
 */
export class LightningDragonSkill implements SkillEffect {
  readonly element = 'lightning' as const;
  readonly group = new Group();
  private readonly pool: LightningInstance[] = [];
  private readonly tmpCastDir = new Vector3();
  /** R2-2：天雷落地位置 */
  private readonly tmpGround = new Vector3();
  private readonly hitIdSet = new Set<FighterId>();
  private cursor = 0;
  /** R5-2：命中時白芯紫邊粗雷柱 */
  private readonly pillar = new LightningPillar();
  /** R7-3：被直接劈中嘅目標身上電弧爬行 0.35 s */
  private readonly arcs = new BossSurfaceArcs();

  constructor(private readonly vfx: VfxManager) {
    this.group.name = 'lightningDragonSkill';
    this.group.add(this.pillar.group);
    this.group.add(this.arcs.group);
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
    // 天雷直劈：固定 0.45 s 後落雷（唔再按距離飛行）
    void dist;
    inst.flightDur = STRIKE_DELAY_SEC;
    inst.impactPos.set(tx, ty, tz);
    inst.diveDir.copy(this.tmpCastDir);
    inst.ctx = ctx;

    inst.vfx = null;
    // 雷矢飛行電流嗡嗡（長度對齊飛行時間）
    gameAudio.play('lightningCast', h, 1, inst.flightDur);
  }

  update(dt: number): void {
    this.pillar.update(dt);
    this.arcs.update(dt);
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
    // 天雷直劈：一道落雷＋細電爆（電爆以前 2.2 倍係紫色大雲，縮到 1.2 倍對齊 6 m 傷害範圍）
    // R2-2（第 2 次面試官評審：雷冇劈中 Boss，得頭頂一粒光球）：天雷改喺落點正下方地面生成、放大，
    // 雷柱由天貫穿 Boss 直落地面；地面加紫色衝擊波做落點爆光
    const gy = sampleIslandHeight(hit.x, hit.z);
    this.tmpGround.set(hit.x, gy, hit.z);
    // R3-6（第 3 次評審：命中格偏弱）：thunder-strike 頭 0.26 s 係上方聚電，由 0.28 s 開播 → 命中嗰格雷柱已經劈到地
    this.vfx.spawn('presets/thunder-strike', { position: this.tmpGround, size: 2.8 * SKILL_VFX_SCALE, startTime: 0.28, isOpponent });
    this.vfx.spawn('presets/shockwave', { position: this.tmpGround, size: 1.1 * SKILL_VFX_SCALE, color: '#c48bff', isOpponent });
    this.pillar.strike(this.tmpGround);
    gameAudio.play('thunder', hit);
    // R4-2（第 4 次評審：Boss 身上白紫電網太朦、洗白 Boss）：1.2 → 0.6，主雷柱做主角
    this.vfx.spawn('presets/energy-burst', { position: hit, size: 0.6 * SKILL_VFX_SCALE, isOpponent });

    let totalBroken = ctx.destruction.explode(hit, COMBAT_CONST.lightningImpactRadius, 10.8, 0.40);
    // R3-6：命中格閃白加強（0.40 → 0.65）做高峰
    // R7-8：普通技命中光統一 ≈ 0.3（大招 0.9＝3×）
    ctx.onScreenFlash?.(0.3, 'lightning');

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
      // R7-3（第 7 次評審：Boss 中雷冇受擊反應）：身表面電弧爬行 0.35 s（只得一組，最後一個被劈中嘅目標）
      this.arcs.trigger(t.position, t.radius, t.height);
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
        size: 0.72 * SKILL_VFX_SCALE,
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
        this.vfx.spawn('presets/energy-burst', { position: bPos, size: 0.65 * SKILL_VFX_SCALE });
      }
    }

    if (totalBroken > 0) ctx.onWorldHit?.(hit, true);
    // R7-8：普通技 trauma 0.3＋命中 0.2 ≈ 0.5（震幅∝trauma^1.5 → 大招 1.0 約 3×）、bloom 0.3（大招 0.9）
    ctx.onImpact(totalBroken, 0.3, 0.3);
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

  /** 開場預熱：落雷用 VfxManager 預熱池，呢度唔使額外處理 */
  warmup(anchor: Vector3): void {
    void anchor;
  }

  reset(): void {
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
