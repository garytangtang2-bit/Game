import { SKILL_VFX_SCALE } from './SkillScale';
import { Group, Vector3 } from 'three';
import { gameAudio } from '../audio';
import { sampleIslandHeight } from '../arena/islandGeo';
import { IceCrystalCluster } from '../vfx/IceCrystalCluster';
import { COMBAT_CONST, type FighterId, type SkillHazard } from '../gameplay/combat/types';
import { CollisionGroups, Group as PhysicsGroup } from '../physics/Groups';
import type { VfxHandle } from '../vfx/types';
import type { VfxManager } from '../vfx/VfxManager';
import type { SkillCastContext, SkillEffect } from './types';

interface SpearProjectile {
  active: boolean;
  pos: Vector3;
  dir: Vector3;
  traveled: number;
  vfx: VfxHandle | null;
  ctx: SkillCastContext | null;
}

interface PendingSpearBurst {
  remaining: number;
  timer: number;
  shotIndex: number;
  ctx: SkillCastContext;
}

const MAX_SPEARS = 18;
const SPEAR_COUNT = 3;
const SPEAR_INTERVAL = 0.085;
const SPEAR_SPEED = 56;
const SPEAR_MAX_DIST = 400;
const UP = new Vector3(0, 1, 0);

/**
 * 冰元素技能：冰川突刺（00GameDevs）
 * - 連射 3 發 presets/ice-shard（56 m/s、最遠 400 m）；
 * - 命中時呼叫冰矢 hit()，並沿表面法線生成 standalone/ice-pillar-skill ＋ presets/ice-shatter，
 *   保留原建築破壞、冰傷害與緩速邏輯。
 */
export class GlacierSpikeSkill implements SkillEffect {
  readonly element = 'ice' as const;
  readonly group = new Group();
  private readonly spears: SpearProjectile[] = [];
  private readonly bursts: PendingSpearBurst[] = [];
  private readonly lastHitTime = new Map<FighterId, number>();
  private simTime = 0;
  private spearCursor = 0;

  private readonly tmpPos = new Vector3();
  /** R2-2：地面尖冰位置同向上法線 */
  private readonly tmpGround = new Vector3();
  /** R3-4：地面冰晶簇 */
  private readonly crystals = new IceCrystalCluster();
  private readonly tmpNorm = new Vector3();
  private readonly tmpTanA = new Vector3();

  constructor(private readonly vfx: VfxManager) {
    this.group.name = 'glacierSpikeSkill';
    this.group.add(this.crystals.group);
    for (let i = 0; i < MAX_SPEARS; i++) {
      this.spears.push({
        active: false,
        pos: new Vector3(),
        dir: new Vector3(0, 0, -1),
        traveled: 0,
        vfx: null,
        ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    this.bursts.push({ remaining: SPEAR_COUNT, timer: 0, shotIndex: 0, ctx });
  }

  update(dt: number): void {
    this.simTime += Math.max(0, dt);
    this.crystals.update(dt);

    // 1) 依序射出 3 支連發冰矢
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i]!;
      b.timer -= dt;
      while (b.timer <= 0 && b.remaining > 0) {
        this.launchSpear(b.ctx, b.shotIndex);
        b.shotIndex++;
        b.remaining--;
        b.timer += SPEAR_INTERVAL;
      }
      if (b.remaining <= 0) this.bursts.splice(i, 1);
    }

    // 2) 推進飛行中冰矢並偵測命中表面／敵人
    this.updateSpears(dt);
  }

  private launchSpear(ctx: SkillCastContext, shotIndex: number): void {
    const sp = this.spears[this.spearCursor]!;
    this.spearCursor = (this.spearCursor + 1) % MAX_SPEARS;
    if (sp.active && sp.vfx) sp.vfx.stop();

    const sideOffset = (shotIndex - 1) * 0.24;
    this.tmpTanA.set(-ctx.aim.flatDirection.z, 0, ctx.aim.flatDirection.x);
    sp.active = true;
    sp.ctx = ctx;
    sp.traveled = 0;
    sp.pos.copy(ctx.handPos)
      .addScaledVector(this.tmpTanA, sideOffset)
      .addScaledVector(ctx.aim.direction, 0.35);
    sp.dir.subVectors(ctx.aim.point, sp.pos);
    if (sp.dir.lengthSq() < 0.25) sp.dir.copy(ctx.aim.direction);
    else sp.dir.normalize();

    sp.vfx = this.vfx.spawn('presets/ice-shard', {
      position: sp.pos,
      direction: sp.dir,
      travelSpeed: SPEAR_SPEED,
      color: '#4fd8ff',
      // 面試官評審：冰系 0.7 s 時喺 Boss 身上得一點，睇唔到 → 冰錐、冰柱、碎冰都放大約 1.5 倍
      size: 1.4 * SKILL_VFX_SCALE,
      isOpponent: ctx.casterId === 'opponent',
    });
    gameAudio.play('iceCast', sp.pos, 1, shotIndex);
  }

  private updateSpears(dt: number): void {
    const stepDist = SPEAR_SPEED * dt;
    if (stepDist <= 1e-5) return;

    for (const sp of this.spears) {
      if (!sp.active || !sp.ctx) continue;
      const ctx = sp.ctx;

      // 1) 檢查與敵方角色線段命中
      let bestDist = stepDist + 0.001;
      let hitEnemy = false;
      for (const t of ctx.targets) {
        if (!t.alive || t.id === ctx.casterId) continue;
        const cy = t.position.y + t.height * 0.5;
        const dx = t.position.x - sp.pos.x;
        const dy = cy - sp.pos.y;
        const dz = t.position.z - sp.pos.z;
        const proj = Math.max(0, Math.min(stepDist, dx * sp.dir.x + dy * sp.dir.y + dz * sp.dir.z));
        const px = sp.pos.x + sp.dir.x * proj;
        const py = sp.pos.y + sp.dir.y * proj;
        const pz = sp.pos.z + sp.dir.z * proj;
        const r = t.radius + 0.52;
        if ((px - t.position.x) ** 2 + (pz - t.position.z) ** 2 <= r * r
          && py >= t.position.y - 0.3 && py <= t.position.y + t.height + 0.4) {
          if (proj < bestDist) {
            bestDist = proj;
            hitEnemy = true;
          }
        }
      }

      // 2) Rapier 射線查詢地形、建築牆面與表面法線
      let hitWorld = false;
      let isBuilding = false;
      this.tmpNorm.copy(UP);
      if (ctx.physics && stepDist > 1e-4) {
        const mask = ctx.casterId === 'player' ? CollisionGroups.aimQuery : CollisionGroups.cameraQuery;
        const ray = new ctx.physics.R.Ray(
          { x: sp.pos.x, y: sp.pos.y, z: sp.pos.z },
          { x: sp.dir.x, y: sp.dir.y, z: sp.dir.z },
        );
        const hit = ctx.physics.world.castRayAndGetNormal(
          ray, Math.min(stepDist + 0.2, bestDist), true, ctx.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, mask,
        );
        if (hit && hit.timeOfImpact <= bestDist) {
          bestDist = hit.timeOfImpact;
          hitWorld = true;
          hitEnemy = false;
          const memberBits = hit.collider.collisionGroups() >>> 16;
          isBuilding = (memberBits & PhysicsGroup.STRUCTURE) !== 0;
          this.tmpNorm.set(hit.normal.x, hit.normal.y, hit.normal.z);
          if (this.tmpNorm.lengthSq() < 1e-4) this.tmpNorm.copy(UP);
          else this.tmpNorm.normalize();
        }
      }

      if (hitWorld || hitEnemy) {
        this.tmpPos.copy(sp.pos).addScaledVector(sp.dir, bestDist);
        if (hitEnemy) this.tmpNorm.copy(sp.dir).negate();
        sp.vfx?.hit?.(this.tmpPos, this.tmpNorm);
        sp.vfx = null;
        sp.active = false;
        this.onSpearImpact(ctx, this.tmpPos, this.tmpNorm, sp.dir, isBuilding);
        continue;
      }

      sp.pos.addScaledVector(sp.dir, stepDist);
      sp.traveled += stepDist;
      if (sp.traveled >= SPEAR_MAX_DIST) {
        sp.active = false;
        sp.vfx?.stop();
        sp.vfx = null;
      }
    }
  }

  /** 冰矢命中：沿表面法線生成 ice-pillar-skill ＋ ice-shatter，保留破壞、傷害與緩速 */
  private onSpearImpact(
    ctx: SkillCastContext,
    hitPos: Vector3,
    normal: Vector3,
    flyDir: Vector3,
    isBuilding: boolean,
  ): void {
    const isOpponent = ctx.casterId === 'opponent';
    // R3-4：表面光柱（似瀑布）拎走，主角交返地面冰晶簇；碎冰縮細（1.4 時似噴泉水花）
    this.vfx.spawn('presets/ice-shatter', {
      position: hitPos,
      normal,
      color: '#b8e5ff',
      size: 0.8 * SKILL_VFX_SCALE,
      isOpponent,
    });
    // R2-2（第 2 次面試官評審：冰冇冰柱、只係 Boss 變白藍）：命中位正下方地面再由地底刺出一組大尖冰，
    // 遮住技能名淨睇剪影都知係冰
    // R3-4（第 3 次評審：地面冰柱似瀑布／噴泉）：改用自製有棱角冰晶簇（IceCrystalCluster）
    this.tmpGround.set(hitPos.x, sampleIslandHeight(hitPos.x, hitPos.z), hitPos.z);
    this.crystals.spawn(this.tmpGround);

    const broken = ctx.destruction.explode(hitPos, 2.2, 10.5, 0.36);
    gameAudio.play('iceShatter', hitPos, Math.min(1, 0.4 + broken / 15));
    // G2：冰柱插地嘅「咔咔」裂冰聲
    gameAudio.play('iceCrack', hitPos, Math.min(1, 0.5 + broken / 15));
    if (isBuilding || broken > 0) ctx.onWorldHit?.(hitPos, true);
    if (broken > 0) ctx.onImpact(broken, Math.min(0.42, 0.16 + broken * 0.014), 0.24);

    const hitR = COMBAT_CONST.iceHitRadius;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const lastHit = this.lastHitTime.get(t.id) ?? -999;
      if (this.simTime - lastHit < COMBAT_CONST.iceHitCooldown) continue;
      const dx = t.position.x - hitPos.x;
      const dy = (t.position.y + t.height * 0.5) - hitPos.y;
      const dz = t.position.z - hitPos.z;
      const rSum = hitR + t.radius;
      if (dx * dx + dy * dy + dz * dz > rSum * rSum) continue;

      this.lastHitTime.set(t.id, this.simTime);
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId,
        amount: COMBAT_CONST.iceSpikeDamage, kind: 'ice',
        hitPos: t.position.clone().setY(t.position.y + 1.25),
        knockback: new Vector3(
          ((dx / dist) * 0.5 + flyDir.x * 0.5) * COMBAT_CONST.iceKnockbackXZ,
          COMBAT_CONST.iceKnockbackY,
          ((dz / dist) * 0.5 + flyDir.z * 0.5) * COMBAT_CONST.iceKnockbackXZ,
        ),
        slowSec: COMBAT_CONST.iceSlowSec,
      });
    }
  }

  collectHazards(out: SkillHazard[]): void {
    for (const sp of this.spears) {
      if (!sp.active || !sp.ctx) continue;
      out.push({
        casterId: sp.ctx.casterId, kind: 'ice', pos: sp.pos, dir: sp.dir,
        radius: COMBAT_CONST.iceHitRadius + 0.6, remainingRange: Math.max(0, SPEAR_MAX_DIST - sp.traveled),
      });
    }
  }

  reset(): void {
    this.crystals.reset();
    this.bursts.length = 0;
    this.lastHitTime.clear();
    this.simTime = 0;
    for (const sp of this.spears) {
      sp.active = false;
      sp.vfx?.stop();
      sp.vfx = null;
      sp.ctx = null;
    }
  }

  dispose(): void {
    this.reset();
    this.crystals.dispose();
  }
}
