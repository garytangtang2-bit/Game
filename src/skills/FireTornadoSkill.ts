import { SKILL_VFX_SCALE } from './SkillScale';
import { Group, Quaternion, Vector3 } from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { applyHellfireSeeThrough } from '../vfx/hellfireSeeThrough';
import { sampleIslandHeight } from '../arena/islandGeo';
import { gameAudio } from '../audio';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import { CollisionGroups, Group as PhysicsGroup } from '../physics/Groups';
import type { VfxHandle } from '../vfx/types';
import type { VfxManager } from '../vfx/VfxManager';
import type { SkillCastContext, SkillEffect } from './types';

interface FireVortexInstance {
  active: boolean;
  pos: Vector3;
  dir: Vector3;
  traveled: number;
  maxDistance: number;
  vfx: VfxHandle | null;
  ctx: SkillCastContext | null;
  /** 火龍捲循環音效 token（0 = 冇） */
  sfx: number;
}

const MAX_ACTIVE = 4;
const FIRE_VORTEX_SPEED = 28;
const FIRE_MAX_RANGE = 400;
const UP = new Vector3(0, 1, 0);
/** R7-7：火柱頂火花高度（size 0.75×1.35 時火柱主體約 16–18 m 高，火花放喺火柱頂（13 m 時埋咗喺火柱入面睇唔到）） */
const PILLAR_TOP_M = 16;
const AXIS_X = new Vector3(1, 0, 0);

/**
 * 火元素技能：火龍捲（00GameDevs）
 * - 飛行段：presets/fire-vortex 沿準星射線以 28 m/s 推進；
 * - 命中段：停止火龍捲並於落點生成 presets/fire-explosion ＋ presets/billowing-airburst，
 *   保留原 explode(medium)、swirlDebris 與 300 範圍傷害邏輯。
 */
export class FireTornadoSkill implements SkillEffect {
  readonly element = 'fire' as const;
  readonly group = new Group();
  private readonly pool: FireVortexInstance[] = [];
  private readonly tmpQuat = new Quaternion();
  /** R2-2：火柱落地位置 */
  private readonly tmpGround = new Vector3();
  private readonly tmpTop = new Vector3();
  private readonly tmpHitPos = new Vector3();
  private cursor = 0;

  constructor(private readonly vfx: VfxManager) {
    this.group.name = 'fireTornadoSkill';
    for (let i = 0; i < MAX_ACTIVE; i++) {
      this.pool.push({
        active: false,
        pos: new Vector3(),
        dir: new Vector3(0, 0, -1),
        traveled: 0,
        maxDistance: FIRE_MAX_RANGE,
        vfx: null,
        ctx: null,
        sfx: 0,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    if (inst.active && inst.vfx) inst.vfx.stop();
    gameAudio.stopLoop(inst.sfx, 0.15);

    inst.active = true;
    inst.traveled = 0;
    inst.maxDistance = FIRE_MAX_RANGE;
    inst.ctx = ctx;

    inst.dir.subVectors(ctx.aim.point, ctx.handPos);
    if (inst.dir.lengthSq() < 0.25) inst.dir.copy(ctx.aim.direction);
    else inst.dir.normalize();

    inst.pos.copy(ctx.handPos).addScaledVector(inst.dir, 0.85);
    if (inst.dir.y < -0.999) this.tmpQuat.setFromAxisAngle(AXIS_X, Math.PI);
    else this.tmpQuat.setFromUnitVectors(UP, inst.dir);

    // Gary 2026-12-10（I4）：火系唔再用火神劍（全畫面爆炸穹頂）→ 返用橙色火龍捲直飛，約 1 s 命中；
    // 試過放大普攻火球（flame-magic-bolt），放大後係粉紅絲帶，睇唔出係火，放棄
    inst.vfx = this.vfx.spawn('presets/fire-vortex', {
      position: inst.pos,
      quaternion: this.tmpQuat,
      color: '#ff6a1a',
      size: 1.05 * SKILL_VFX_SCALE,
      speed: 1.35,
      isOpponent: ctx.casterId === 'opponent',
    });
    // 火龍捲轟鳴＋噼啪循環音，跟住龍捲移動直到命中或飛出射程
    inst.sfx = gameAudio.startLoop('fireTornado', inst.pos);
    // G2：出手一下明確「呼——轟」火焰呼嘯
    gameAudio.play('fireWhoosh', inst.pos);
  }

  update(dt: number): void {
    const stepDist = FIRE_VORTEX_SPEED * dt;
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;

      // 1) 檢查飛行段是否命中敵方角色
      let hitEnemy = false;
      for (const t of inst.ctx.targets) {
        if (!t.alive || t.id === inst.ctx.casterId) continue;
        const cy = t.position.y + t.height * 0.5;
        const dx = t.position.x - inst.pos.x;
        const dy = cy - inst.pos.y;
        const dz = t.position.z - inst.pos.z;
        const proj = Math.max(0, Math.min(stepDist, dx * inst.dir.x + dy * inst.dir.y + dz * inst.dir.z));
        const px = inst.pos.x + inst.dir.x * proj;
        const py = inst.pos.y + inst.dir.y * proj;
        const pz = inst.pos.z + inst.dir.z * proj;
        const r = t.radius + 1.05;
        if ((px - t.position.x) ** 2 + (pz - t.position.z) ** 2 <= r * r
          && py >= t.position.y - 0.8 && py <= t.position.y + t.height + 0.9) {
          this.tmpHitPos.set(px, py, pz);
          hitEnemy = true;
          break;
        }
      }

      // 2) Rapier 射線檢查是否撞到建築磚塊或地形
      if (!hitEnemy && inst.ctx.physics && stepDist > 1e-4) {
        const mask = inst.ctx.casterId === 'player' ? CollisionGroups.aimQuery : CollisionGroups.cameraQuery;
        const ray = new inst.ctx.physics.R.Ray(
          { x: inst.pos.x, y: inst.pos.y, z: inst.pos.z },
          { x: inst.dir.x, y: inst.dir.y, z: inst.dir.z },
        );
        const hit = inst.ctx.physics.world.castRay(
          ray, stepDist + 0.35, true, inst.ctx.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, mask,
        );
        if (hit) {
          const memberBits = hit.collider.collisionGroups() >>> 16;
          const isBuilding = (memberBits & PhysicsGroup.STRUCTURE) !== 0;
          this.tmpHitPos.copy(inst.pos).addScaledVector(inst.dir, hit.timeOfImpact);
          this.detonate(inst, this.tmpHitPos, isBuilding);
          continue;
        }
      }

      if (hitEnemy) {
        this.detonate(inst, this.tmpHitPos, false);
        continue;
      }

      inst.pos.addScaledVector(inst.dir, stepDist);
      inst.traveled += stepDist;
      if (inst.traveled >= inst.maxDistance) {
        inst.active = false;
        inst.vfx?.stop();
        inst.vfx = null;
        gameAudio.stopLoop(inst.sfx, 0.6);
        inst.sfx = 0;
        continue;
      }

      if (inst.vfx && !inst.vfx.finished) {
        inst.vfx.group.position.copy(inst.pos);
      }
      gameAudio.moveLoop(inst.sfx, inst.pos);
    }
  }

  /** 命中爆炸：關閉火龍捲並生成 fire-explosion ＋ billowing-airburst，保留原傷害與破壞邏輯 */
  private detonate(inst: FireVortexInstance, hitPos: Vector3, isBuilding: boolean): void {
    const ctx = inst.ctx;
    inst.active = false;
    inst.vfx?.stop();
    inst.vfx = null;
    gameAudio.stopLoop(inst.sfx, 0.12);
    inst.sfx = 0;
    if (!ctx) return;

    const isOpponent = ctx.casterId === 'opponent';
    // 只留一下火爆（唔再加 billowing-airburst 大煙），範圍＝傷害半徑
    this.vfx.spawn('presets/fire-explosion', {
      position: hitPos,
      color: '#ff5c26',
      size: 1.2 * SKILL_VFX_SCALE,
      isOpponent,
    });
    // R2-2（第 2 次面試官評審：火系似平面圓環、冇自己形狀）：命中位沖起一條直立獄炎火柱，
    // 遮住技能名淨睇剪影都知係火；播快 1.8 倍，約 1 s 內收
    this.tmpGround.set(hitPos.x, sampleIslandHeight(hitPos.x, hitPos.z), hitPos.z);
    const pillar = this.vfx.spawn('standalone/hellfire-pillar', {
      position: this.tmpGround,
      size: 0.75 * SKILL_VFX_SCALE,
      speed: 1.3,
      // R3-1（第 3 次評審：火柱遲過傷害 1.5 s 先出）：螺旋火柱喺特效第 4 段（3.1–4.2 s），
      // 直接由 2.8 s 開播，命中嗰刻已經沖起，約 1.1 s 收
      startTime: 2.8,
      isOpponent,
    });
    // R7-7（第 7 次評審：火柱似紙筒、遮晒 Boss）：內核＋主火柱 40%、外圈火舌 55% 固定透明，透出 Boss 輪廓
    applyHellfireSeeThrough(pillar.group, 0.4, 0.55);
    // R7-7：火柱頂一下金色火花爆（約 Boss 頭頂高度），令火柱有「噴到頂」嘅收尾
    this.tmpTop.copy(this.tmpGround);
    this.tmpTop.y += PILLAR_TOP_M;
    this.vfx.spawn('presets/energy-burst', {
      position: this.tmpTop, color: '#ffb347', size: 1.3 * SKILL_VFX_SCALE, isOpponent,
    });
    // R3-1：命中格一下暖色閃光做高峰
    ctx.onScreenFlash?.(0.3, 'earth');

    const med = EXPLOSION_PRESETS.medium;
    const broken = ctx.destruction.explode(hitPos, med.radius, med.force, med.upward);
    ctx.destruction.swirlDebris(hitPos, med.radius + 1.4, 9.6, 5.4, -1.5);
    if (isBuilding || broken > 0) ctx.onWorldHit?.(hitPos, true);
    // R7-8：普通技 trauma 上限 0.48（大招 1.0 約 3× 震幅）
    ctx.onImpact(broken, Math.min(0.48, 0.24 + broken * 0.015), 0.28);
    gameAudio.play('fireExplosion', hitPos, Math.min(1, broken / 20));

    const blastR = COMBAT_CONST.fireHitRadius + 1.65;
    // I4：輸出提高（300 → 900），一粒火球要打得痛
    const blastDamage = COMBAT_CONST.fireTickDamage * 15;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - hitPos.x;
      const dy = (t.position.y + t.height * 0.5) - hitPos.y;
      const dz = t.position.z - hitPos.z;
      const rSum = blastR + t.radius;
      if (dx * dx + dy * dy + dz * dz > rSum * rSum) continue;
      const hDist = Math.max(0.01, Math.hypot(dx, dz));
      ctx.onDamage({
        targetId: t.id,
        attackerId: ctx.casterId,
        amount: blastDamage,
        kind: 'fire',
        hitPos: t.position.clone().setY(t.position.y + 1.1),
        knockback: new Vector3(
          ((dx / hDist) * 0.55 + inst.dir.x * 0.45) * COMBAT_CONST.fireKnockbackXZ,
          COMBAT_CONST.fireKnockbackY * 0.85,
          ((dz / hDist) * 0.55 + inst.dir.z * 0.45) * COMBAT_CONST.fireKnockbackXZ,
        ),
        slowSec: 0,
      });
    }
  }

  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId,
        kind: 'fire',
        pos: inst.pos,
        dir: inst.dir,
        radius: COMBAT_CONST.fireHitRadius + 0.8,
        remainingRange: Math.max(0, inst.maxDistance - inst.traveled),
      });
    }
  }

  reset(): void {
    for (const inst of this.pool) {
      inst.active = false;
      inst.vfx?.stop();
      inst.vfx = null;
      inst.ctx = null;
      gameAudio.stopLoop(inst.sfx, 0.1);
      inst.sfx = 0;
    }
  }

  dispose(): void {
    this.reset();
  }
}
