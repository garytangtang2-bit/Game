import { Group, Vector3 } from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { gameAudio } from '../audio';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import { UltRealSword } from '../vfx/UltRealSword';
import type { VfxManager } from '../vfx/VfxManager';
import type { PlayerVfxId, VfxHandle } from '../vfx/types';
import type { ElementId, SkillCastContext, SkillEffect } from './types';

const DOWN = new Vector3(0, -1, 0);
const MAX_ACTIVE = 2;

/** 一個「由天而降」技能嘅參數 */
export interface SkyStrikeConfig {
  readonly element: ElementId;
  readonly vfxId: PlayerVfxId;
  readonly vfxSize: number;
  /** 施放後幾多秒（真實時間）撞地；傷害、破壞、震屏全部對齊呢一刻 */
  readonly impactSec: number;
  /**
   * 時間重映射：[施放後真實秒數, 特效時間線秒數] 關鍵點，中間線性插值。
   * Gary 2026-12-10：技能要約 1 秒打中、煙霧要快散 → 剪走前搖、撞地後快進收煙。
   * 最後一點之後特效結束回收。
   */
  readonly timeline: ReadonlyArray<readonly [number, number]>;
  /** 由準星落點計，傷害半徑（m） */
  readonly blastRadius: number;
  readonly centerDamage: number;
  readonly edgeDamage: number;
  /** 建築破壞半徑同力度 */
  readonly breakRadius: number;
  readonly breakForce: number;
  /** 展示鏡頭：特效喺落點上空幾高開始出現（雲層／劍身），鏡頭由呢個高度跟住落 */
  readonly skyHeight: number;
  /** R7-2：大招終結命中（強白閃、慢鏡、外圈火爆，同普通天降技拉開層次） */
  readonly finisher?: boolean;
  /** R3-3：true 時收起特效嘅遮天大半球同劍尖光暈，只留劍身、火柱、衝擊環 */
  readonly calm?: boolean;
  /** 落地前劍身高度倍率（只火神劍用；特效庫讀 group.userData.fgsLift） */
  readonly swordLift?: number;
  /** 寫實巨劍全長（m）：有就收起特效原本嘅元素火劍，改顯示程式生成嘅鋼劍（Gary 12-10） */
  readonly realSwordLength?: number;
}

interface StrikeInstance {
  active: boolean;
  age: number;
  targetPos: Vector3;
  ctx: SkillCastContext | null;
  /** 仲未撞地（傷害未結算） */
  pending: boolean;
  handle: VfxHandle | null;
  /** 寫實巨劍（每個實例一把，預先建立） */
  realSword: UltRealSword | null;
}

/**
 * 「天降」技能：喺準星落點播 00gamedevs 天降特效，但用 timeline 重映射時間——
 * 由墜落物已經喺半空嗰刻開始、約 1 秒撞地，撞地後保留爆炸瞬間再快進收煙，畫面好快回復清楚
 * （Gary 2026-12-10：原速 5 秒太慢、煙霧太大太耐睇唔清）。
 */
export class SkyStrikeSkill implements SkillEffect {
  readonly element: ElementId;
  readonly group = new Group();
  private readonly pool: StrikeInstance[] = [];
  private readonly tmpSky = new Vector3();
  private readonly tmpRing = new Vector3();
  private cursor = 0;

  constructor(private readonly vfx: VfxManager, private readonly cfg: SkyStrikeConfig) {
    this.element = cfg.element;
    this.group.name = `skyStrike_${cfg.element}`;
    for (let i = 0; i < MAX_ACTIVE; i++) {
      const realSword = cfg.realSwordLength ? new UltRealSword(cfg.realSwordLength) : null;
      if (realSword) this.group.add(realSword.group);
      this.pool.push({ active: false, age: 0, targetPos: new Vector3(), ctx: null, pending: false, handle: null, realSword });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    const tx = ctx.aim.point.x;
    const tz = ctx.aim.point.z;
    // 天降技一律砸落地面：準星指住 Boss 身體都係落佢腳下（避免半空爆炸睇到特效底部）
    const ty = ctx.aim.hit && ctx.aim.targetKind !== 'enemy' ? ctx.aim.point.y : sampleIslandHeight(tx, tz);
    if (inst.active) inst.handle?.stop();
    inst.active = true;
    inst.pending = true;
    inst.age = 0;
    inst.ctx = ctx;
    inst.targetPos.set(tx, ty, tz);

    // speed 用最細值：特效時間由 update 逐格 seek 控制，VfxManager 自己推進嘅時間只係極細誤差
    inst.handle = this.vfx.spawn(this.cfg.vfxId, {
      position: inst.targetPos,
      size: this.cfg.vfxSize,
      speed: 0.25,
      isOpponent: ctx.casterId === 'opponent',
    });
    // R3-3：火神劍用「清爽」模式（特效庫讀 group.userData.fgsCalm，收起遮天大半球）
    inst.handle.group.userData['fgsCalm'] = this.cfg.calm === true;
    inst.handle.group.userData['fgsLift'] = this.cfg.swordLift ?? 1;
    inst.handle.group.userData['fgsRealSword'] = inst.realSword !== null;
    inst.handle.seek?.(this.cfg.timeline[0]![1]);
    this.tmpSky.copy(inst.targetPos).setY(inst.targetPos.y + this.cfg.skyHeight * 0.5);
    gameAudio.play('meteorFall', this.tmpSky, 1, this.cfg.impactSec);
  }

  update(dt: number): void {
    const tl = this.cfg.timeline;
    const lastReal = tl[tl.length - 1]![0];
    for (const inst of this.pool) {
      if (!inst.active) continue;
      inst.age += dt;
      if (inst.pending && inst.ctx && inst.age >= this.cfg.impactSec) {
        inst.pending = false;
        this.triggerImpact(inst.ctx, inst.targetPos);
      }
      if (inst.age >= lastReal) {
        inst.active = false;
        inst.ctx = null;
        inst.handle?.seek?.(tl[tl.length - 1]![1]);
        inst.handle?.stop();
        inst.handle = null;
        inst.realSword?.setState(false, 0);
        continue;
      }
      inst.handle?.seek?.(remapTime(tl, inst.age));
      this.syncRealSword(inst);
    }
  }

  /** 寫實劍跟特效劍位置：特效 group 本地 (0, swordY, 0) → 世界座標；落地前 0.5 s 開始燒紅 */
  private syncRealSword(inst: StrikeInstance): void {
    const rs = inst.realSword;
    const h = inst.handle;
    if (!rs || !h) return;
    const ud = h.group.userData;
    const vis = ud['fgsSwordVis'] === true;
    const sy = typeof ud['fgsSwordY'] === 'number' ? ud['fgsSwordY'] : 0;
    h.group.updateMatrixWorld(true);
    this.tmpSky.set(0, sy, 0);
    h.group.localToWorld(this.tmpSky);
    rs.group.position.copy(this.tmpSky);
    // 天上法陣平面（世界高度）：劍身喺呢個高度以上嘅部分仲未穿出法陣 → 裁走（Gary 12-11：由法陣慢慢出現，唔好重疊）
    const py = typeof ud['fgsPortalY'] === 'number' ? ud['fgsPortalY'] : null;
    let clipY = Infinity;
    if (py !== null) {
      this.tmpRing.set(0, py, 0);
      h.group.localToWorld(this.tmpRing);
      clipY = this.tmpRing.y;
    }
    const heat = (inst.age - (this.cfg.impactSec - 0.5)) / 0.5;
    rs.setState(vis, heat, clipY);
  }

  private triggerImpact(ctx: SkillCastContext, hit: Vector3): void {
    const c = this.cfg;
    const broken = ctx.destruction.explode(hit, c.breakRadius, c.breakForce, 0.45);
    gameAudio.play('meteorImpact', hit);
    // R2-4：主爆炸好快收，留一圈對齊傷害半徑嘅金色衝擊波交代落點
    this.vfx.spawn('presets/shockwave', { position: hit, size: Math.min(1.8, c.blastRadius * 0.22), color: '#ffc04a' });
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
    if (c.finisher) {
      this.finisherBurst(ctx, hit, broken);
      return;
    }
    // 白閃只得三種色：土用土色，其他天降技用大招金白
    ctx.onScreenFlash?.(0.42, c.element === 'earth' ? 'earth' : 'ultimate');
    ctx.onSlowMo?.(0.3, 0.35);
    ctx.onImpact(broken, 1.0, 0.45);
  }

  /**
   * R7-2（第 7 次評審：大招命中爆點細、同普通技分唔開）：大招終結命中層次 ×3——
   * 強白閃、0.25 s 慢鏡、中心大爆 ×1.5、火漩渦＋氣浪外擴、熔岩裂地、金色衝擊環、碎石。
   * 全部係已預熱預設特效，唔會多編 program。
   */
  private finisherBurst(ctx: SkillCastContext, hit: Vector3, broken: number): void {
    this.vfx.spawn('presets/fire-explosion', { position: hit, size: 2.4, color: '#ffb040' });
    this.vfx.spawn('presets/shockwave', { position: hit, size: 2.7, color: '#fff0c0' });
    this.vfx.spawn('presets/magma-fissure', { position: hit, size: 2.2, color: '#ff6a1a' });
    // 外圈：實測一次過開 6 個 fire-explosion 要即場新建 5 個實例（池只預熱一個）→ 命中卡 200 ms；
    // 改用池入面各有一個嘅火漩渦同氣浪，同樣向外擴，冇即場建立
    this.tmpRing.set(hit.x, hit.y + 0.6, hit.z);
    this.vfx.spawn('presets/fire-vortex', { position: this.tmpRing, size: 1.7, color: '#ff8a2a' });
    this.vfx.spawn('presets/billowing-airburst', { position: this.tmpRing, size: 1.9, color: '#ff7a2a' });
    ctx.onGroundRubble?.(hit, 16, 8);
    // 漏洞 A（COMBAT_STUDY 7.5）：玩家大招以前從未觸發 'ultimate' 衝擊幀 → 命中一刻直接播
    ctx.onImpactFrame?.(hit);
    ctx.onScreenFlash?.(0.9, 'ultimate');
    ctx.onSlowMo?.(0.25, 0.25);
    // R7-8：大招 bloom 0.6 → 0.9（普通技 0.3 嘅 3×）
    ctx.onImpact(broken, 1.0, 0.9);
  }

  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.pending || !inst.ctx) continue;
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
      inst.pending = false;
      inst.ctx = null;
      inst.handle?.stop();
      inst.handle = null;
      inst.realSword?.setState(false, 0);
    }
  }

  dispose(): void {
    this.reset();
    for (const inst of this.pool) inst.realSword?.dispose();
  }
}

/** 真實秒數 → 特效時間線秒數（關鍵點之間線性插值） */
function remapTime(tl: ReadonlyArray<readonly [number, number]>, age: number): number {
  for (let i = 1; i < tl.length; i++) {
    const [r1, e1] = tl[i]!;
    if (age <= r1) {
      const [r0, e0] = tl[i - 1]!;
      const k = r1 > r0 ? (age - r0) / (r1 - r0) : 1;
      return e0 + (e1 - e0) * k;
    }
  }
  return tl[tl.length - 1]![1];
}
