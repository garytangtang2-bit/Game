import { SKILL_VFX_SCALE } from './SkillScale';
import { Group, Vector3 } from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import { gameAudio } from '../audio';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import type { VfxHandle } from '../vfx/types';
import type { VfxManager } from '../vfx/VfxManager';
import type { SkillCastContext, SkillEffect } from './types';

const MAX_ACTIVE = 3;
/** standalone/meteor-strike 於 speed=1 時在視覺第 1.0 秒撞地，傷害與破拆對齊此時刻 */
const METEOR_IMPACT_SEC = 1.0;
/** 撞地後保留爆炸嘅秒數（遊戲時間），之後收走煙環（煙霧 ≤ 1 s 規則）
 * R8-4（第 8 次評審：隕石命中得一柱啡灰煙；實測 0.7 s 時隕石特效自己嘅橙啡大煙泡遮住半個畫面）：
 * 0.7 → 0.28；撞地有 0.3 s 慢鏡（×0.28）＋0.12 s 命中停頓，真實時間約 0.6 s 收走，撞擊火光喺頭 0.1 s 唔受影響 */
const METEOR_SMOKE_KEEP_SEC = 0.28;
const DOWN = new Vector3(0, -1, 0);

interface MeteorInstance {
  active: boolean;
  impacted: boolean;
  /** 撞地後經過秒數（控制幾時收走特效） */
  afterImpact: number;
  age: number;
  targetPos: Vector3;
  meteorVfx: VfxHandle | null;
  ctx: SkillCastContext | null;
}

/**
 * 土元素技能：隕石墜落（00GameDevs）
 * - 於準星落點播放 standalone/meteor-strike（玩家專用；隕石自帶預兆、撞擊、煙塵與餘燼分層）；
 * - 於視覺撞擊時刻（1.0 s）結算 explode(ultimate)、中心 1200／邊緣 300 傷害、慢動作與震屏。
 */
export class MeteorFallSkill implements SkillEffect {
  readonly element = 'earth' as const;
  readonly group = new Group();
  private readonly pool: MeteorInstance[] = [];
  /** R3-7：撞擊閃光擺喺 Boss 朝玩家嗰面 */
  private readonly tmpFront = new Vector3();
  /** R8-4：地面衝擊環位置 */
  private readonly tmpRing = new Vector3();
  private readonly tmpSky = new Vector3();
  private cursor = 0;

  constructor(private readonly vfx: VfxManager) {
    this.group.name = 'meteorFallSkill';
    for (let i = 0; i < MAX_ACTIVE; i++) {
      this.pool.push({
        active: false,
        impacted: false,
        afterImpact: 0,
        age: 0,
        targetPos: new Vector3(),
        meteorVfx: null,
        ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    const tx = ctx.aim.point.x;
    const tz = ctx.aim.point.z;
    // 隕石係落地範圍技：準星指住敵人（例如 Boss 胸口 8 m 高）都要砸落佢腳下地面。
    // 以前喺半空爆，爆炸火球外殼放大到成個畫面，由下望上見到底部大塊平面同黑色溶解缺口（A5）
    const ty = ctx.aim.hit && ctx.aim.targetKind !== 'enemy' ? ctx.aim.point.y : sampleIslandHeight(tx, tz);

    inst.active = true;
    inst.impacted = false;
    inst.age = 0;
    inst.ctx = ctx;
    inst.targetPos.set(tx, ty, tz);

    // 同一格重用時，上一粒嘅殘餘爆炸即刻收走
    inst.meteorVfx?.stop();
    inst.meteorVfx = this.vfx.spawn('standalone/meteor-strike', {
      position: inst.targetPos,
      // 1.45 時地面煙環擴到 30 m、每團煙 7 m，玩家喺正常距離（約 28 m）都會被煙牆填滿畫面；
      // 0.95 時煙環約 19 m，仍然遠大過 7 m 傷害範圍，但鏡頭睇到完整爆炸形狀（A5）
      // 0.75（I1）：再細一級，撞地煙環唔好蓋過畫面；傷害範圍 7 m 仍然對得上火球大細
      size: 0.75 * SKILL_VFX_SCALE,
      speed: 1.0,
      isOpponent: ctx.casterId === 'opponent',
    });
    // 下落呼嘯：聲源放喺落點上空 12 m，音高對齊 1.0 秒撞地時刻漸降
    this.tmpSky.copy(inst.targetPos).setY(inst.targetPos.y + 12);
    gameAudio.play('meteorFall', this.tmpSky, 1, METEOR_IMPACT_SEC);
  }

  update(dt: number): void {
    for (const inst of this.pool) {
      // 撞地後只保留 0.7 s 爆炸，之後收走特效：原本煙環會擴散到成個畫面（Gary 2026-12-10 截圖全畫面白）
      if (inst.impacted && inst.meteorVfx) {
        inst.afterImpact += dt;
        if (inst.afterImpact >= METEOR_SMOKE_KEEP_SEC) {
          inst.meteorVfx.stop();
          inst.meteorVfx = null;
        }
      }
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;
      if (!inst.impacted && inst.age >= METEOR_IMPACT_SEC) {
        inst.impacted = true;
        inst.active = false;
        this.triggerImpact(inst);
      }
    }
  }

  private triggerImpact(inst: MeteorInstance): void {
    const ctx = inst.ctx;
    inst.afterImpact = 0;
    if (!ctx) return;

    const hit = inst.targetPos;
    const preset = EXPLOSION_PRESETS.ultimate;
    const broken = ctx.destruction.explode(hit, preset.radius, 13.0, 0.45);
    gameAudio.play('meteorImpact', hit);
    // V4（面試官評審：隕石撞擊反饋同傷害唔成比例）：撞地一刻地面一圈橙金衝擊環，大細對齊 7 m 傷害半徑
    this.vfx.spawn('presets/shockwave', { position: hit, size: 1.4 * SKILL_VFX_SCALE, color: '#ffb24a' });
    // R2-6：落地加地面熔岩裂痕（同 Boss 砸地同一個預熱過嘅特效），交代「撞落地」
    this.vfx.spawn('presets/magma-fissure', { position: hit, size: 0.9 * SKILL_VFX_SCALE, color: '#ff8a2a' });
    // R5-6（第 5 次評審：隕石命中偏平，得扇形光）：外圈再加一層大裂紋，加 18 嚿實體碎石向四周飛濺
    this.vfx.spawn('presets/magma-fissure', { position: hit, size: 1.6 * SKILL_VFX_SCALE, color: '#ff6a1a' });
    ctx.onGroundRubble?.(hit, 18, 10.5);
    // R3-7（第 3 次評審：命中格睇唔到隕石撞擊）：落點喺 Boss 腳下，由玩家鏡頭望過去俾 Boss 身體遮住；
    // 喺落點朝玩家方向 3.2 m、離地 1.6 m 加白熱撞擊閃光＋火爆，再喺地面加一圈揚塵，命中格一眼見到「撞落地」
    const fdx = ctx.casterPos.x - hit.x;
    const fdz = ctx.casterPos.z - hit.z;
    const fLen = Math.hypot(fdx, fdz) || 1;
    this.tmpFront.set(hit.x + (fdx / fLen) * 3.2, hit.y + 1.6, hit.z + (fdz / fLen) * 3.2);
    this.vfx.spawn('presets/energy-burst', { position: this.tmpFront, size: 1.5 * SKILL_VFX_SCALE, color: '#fff2c0' });
    this.vfx.spawn('presets/fire-explosion', { position: this.tmpFront, size: 1.0 * SKILL_VFX_SCALE, color: '#ff7a1a' });
    this.tmpFront.y = hit.y;
    // R8-4（第 8 次評審：隕石命中得一柱啡灰煙、冇撞擊火光）：煙 1.6 → 0.9、播快 1.8 倍（≤ 0.6 s 散），
    // 地面加一圈白黃衝擊環（約 4 m 半徑），撞擊感交返火光同衝擊環
    this.vfx.spawn('presets/smoke-puff', { position: this.tmpFront, size: 0.9 * SKILL_VFX_SCALE, color: '#b8a48c' });
    this.tmpRing.set(hit.x, hit.y + 0.15, hit.z);
    this.vfx.spawn('presets/shockwave', { position: this.tmpRing, size: 1.3 * SKILL_VFX_SCALE, color: '#fff0b0' });

    const blastR = COMBAT_CONST.meteorBlastRadius;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist > blastR + t.radius) continue;
      if (t.position.y > hit.y + 8.0 || t.position.y + t.height < hit.y - 2.5) continue;

      const falloffT = Math.min(1, horizDist / blastR);
      const amount = Math.round(
        COMBAT_CONST.meteorCenterDamage
        - falloffT * (COMBAT_CONST.meteorCenterDamage - COMBAT_CONST.meteorEdgeDamage),
      );
      const invD = horizDist > 0.05 ? 1 / horizDist : 1;
      const kbMul = 1.0 - falloffT * 0.45;
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId, amount, kind: 'earth',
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
    // R7-8：普通技命中光統一 ≈ 0.3（大招 0.9＝3×）
    ctx.onScreenFlash?.(0.3, 'earth');
    ctx.onSlowMo?.(0.3, 0.28);
    // R7-8：普通技 trauma 0.3＋命中 0.2 ≈ 0.5、bloom 0.3（大招 1.0／0.9 約 3×）
    ctx.onImpact(broken, 0.3, 0.3);
  }

  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || inst.impacted || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId,
        kind: 'earth',
        pos: inst.targetPos,
        dir: DOWN,
        radius: COMBAT_CONST.meteorBlastRadius + 0.5,
        remainingRange: 2.0,
      });
    }
  }

  reset(): void {
    for (const inst of this.pool) {
      inst.active = false;
      inst.impacted = false;
      inst.meteorVfx?.stop();
      inst.meteorVfx = null;
      inst.ctx = null;
    }
  }

  dispose(): void {
    this.reset();
  }
}
