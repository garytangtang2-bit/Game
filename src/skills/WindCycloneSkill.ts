import { SKILL_VFX_SCALE } from './SkillScale';
import { Euler, Group, Vector3 } from 'three';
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
  /** 離地高度：出手時 liftStart，飛到準星水平距離時變成 liftEnd */
  lift: number;
  liftStart: number;
  liftEnd: number;
  aimDist: number;
  travelled: number;
}

/** 旋風最高離地（m）：瞄天空時唔好飛出畫面 */
const MAX_LIFT = 28;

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
  /** R3-5：月牙刀光角度同計數 */
  private readonly tmpSlashRot = new Euler();
  private slashCount = 0;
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
        lift: 0,
        liftStart: 0,
        liftEnd: 0,
        aimDist: 1,
        travelled: 0,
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
    // 立體路徑（Gary 2026-12-09：龍捲風唔好永遠貼地）：
    // 由施法者腳下高度出發，飛到準星水平距離時升／降到準星離地高度，之後保持；
    // 主角喺半空時旋風由半空出發，瞄空中目標就飛上去，瞄地面就照舊貼地
    const ground0 = sampleIslandHeight(inst.pos.x, inst.pos.z);
    inst.liftStart = Math.max(0, Math.min(MAX_LIFT, ctx.handPos.y - 1.5 - ground0));
    const aimGround = sampleIslandHeight(ctx.aim.point.x, ctx.aim.point.z);
    inst.liftEnd = Math.max(0, Math.min(MAX_LIFT, ctx.aim.point.y - 1.0 - aimGround));
    inst.aimDist = Math.max(4, Math.hypot(ctx.aim.point.x - inst.pos.x, ctx.aim.point.z - inst.pos.z));
    inst.travelled = 0;
    inst.lift = inst.liftStart;
    inst.pos.y = ground0 + inst.lift;

    const isOpponent = ctx.casterId === 'opponent';
    inst.vortexVfx = this.vfx.spawn('presets/wind-vortex', {
      position: inst.pos,
      // 展示級：旋風體積加大 ~40%
      size: 1.9 * SKILL_VFX_SCALE,
      speed: 1.3,
      // V3（面試官評審：風系似白煙，睇唔出係風）：預設淡青灰 → 飽和青綠，一眼分到同其他元素
      color: '#3fe6c0',
      // 第 9 次評審（風柱半透明青色同天空接近）：用原件自帶 detail／density 加深筆觸同捲葉，拉開同背景對比
      detail: 1.7,
      density: 0.85,
      isOpponent,
    });
    inst.dustVfx = this.vfx.spawn('presets/dust-devil', {
      position: this.tmpHitCenter.set(inst.pos.x, ground0, inst.pos.z),
      size: 1.35 * SKILL_VFX_SCALE,
      speed: 1.25,
      // 地面塵捲由沙色改青綠灰，同旋風同一色系
      color: '#8fd9c4',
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
      inst.travelled += inst.speed * dt;
      const k = Math.min(1, inst.travelled / inst.aimDist);
      const ease = k * k * (3 - 2 * k);
      inst.lift = inst.liftStart + (inst.liftEnd - inst.liftStart) * ease;
      const ground = sampleIslandHeight(inst.pos.x, inst.pos.z);
      inst.pos.y = ground + inst.lift;

      if (inst.vortexVfx && !inst.vortexVfx.finished) {
        inst.vortexVfx.group.position.copy(inst.pos);
      }
      // 地面塵捲永遠喺旋風正下方嘅地面（旋風喺半空時就好似氣流壓落地揚起沙塵）
      if (inst.dustVfx && !inst.dustVfx.finished) {
        inst.dustVfx.group.position.set(inst.pos.x, ground, inst.pos.z);
      }
      gameAudio.moveLoop(inst.sfx, inst.pos);

      // 沿路持續捲起碎磚與小物件並向前帶動
      inst.swirlTimer -= dt;
      if (inst.swirlTimer <= 0) {
        inst.swirlTimer = 0.08;
        this.tmpHitCenter.set(inst.pos.x, inst.pos.y + 1.8, inst.pos.z);
        inst.ctx.destruction.swirlDebris(this.tmpHitCenter, 7.4, 11.5, 6.2, -2.0);
        inst.ctx.destruction.pushDebris(this.tmpHitCenter, 6.4, inst.dir, 5.2, 1.4);
      }

      // 撞到建築時觸發 explode(medium) 並於破牆處噴出 presets/shockwave
      inst.blastCooldown = Math.max(0, inst.blastCooldown - dt);
      if (inst.blastCooldown <= 0) {
        this.tmpHitCenter.set(inst.pos.x, inst.pos.y + 1.8, inst.pos.z);
        if (inst.ctx.destruction.hasStaticBrickInRadius(this.tmpHitCenter, 3.4)) {
          inst.blastCooldown = 0.16;
          const med = EXPLOSION_PRESETS.medium;
          const broken = inst.ctx.destruction.explode(this.tmpHitCenter, med.radius, med.force, med.upward);
          inst.ctx.destruction.pushDebris(this.tmpHitCenter, med.radius + 1.4, inst.dir, 10.5, 3.6);
          if (broken > 0) {
            this.vfx.spawn('presets/shockwave', {
              position: this.tmpHitCenter,
              size: 0.75 * SKILL_VFX_SCALE,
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
      if (t.position.y > inst.pos.y + 7.8 || t.position.y + t.height < inst.pos.y - 1.6) continue;

      inst.hitTargets.add(t.id);
      this.applyComboHit(t, ctx, inst.dir, true);
      this.combos.push({
        target: t,
        ctx,
        dir: inst.dir.clone(),
        hitsLeft: COMBAT_CONST.windHitCount - 1,
        timer: COMBAT_CONST.windHitInterval,
      });
      // R6-1（第 6 次評審：風系命中 Boss 成隻變青色半透明、風刃睇唔到）：旋風原本會穿過 Boss、
      // 半透明青綠漩渦包住成隻石像 → 撞到目標一刻旋風就「爆開」收結（下一幀 update 停特效同呼嘯聲），
      // 之後只留連環月牙風刃喺 Boss 正面斬，Boss 本身唔會再被染色
      inst.age = inst.duration;
      // stop() 係慢慢淡出，撞到嗰幾幀仲係包住 Boss；特效 runtime 每幀會重設 visible，
      // 所以直接將旋風同塵捲移去地底 500 m 喺嗰度淡出（下次施放 spawn 會重新定位）
      if (inst.vortexVfx) inst.vortexVfx.group.position.y -= 500;
      if (inst.dustVfx) inst.dustVfx.group.position.y -= 500;
      break;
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
    // R3-5（第 3 次評審：風刃差唔多睇唔到、冇「刃」嘅形狀）：每下連擊喺目標身上斬一道青白月牙刀光，
    // 角度每下轉，一連幾下睇得出「風刃亂斬」
    this.slashCount++;
    // R5-1（第 5 次評審：風刃命中細、同 Boss 混）：原本 XYZ 旋轉令月牙差唔多平放，近水平鏡頭睇落得一條線
    // → 同 G12 揮劍一樣用 YXZ：先側斜、再企直、最後轉向攻擊方向，月牙正面對住鏡頭；斜角每下左右交替
    const yaw = Math.atan2(dir.x, dir.z);
    const tilt = (this.slashCount % 2 ? 0.7 : -0.7) + 0.25 * Math.sin(this.slashCount * 2.1);
    // R8-1（第 8 次評審：風系命中得一細條綠色月牙）：以前得 1 道、擺喺 Boss 腳底 +2.8 m（15 m 高 Boss 嘅腳眼）
    // → 每下連擊 3 道，分佈喺身高 30%／50%／70%，斜角交錯（似亂斬），每道再大約 1.6 倍
    const front = target.position.clone().addScaledVector(dir, -(target.radius + 0.6));
    for (let k = 0; k < 3; k++) {
      const kt = tilt + (k - 1) * 0.55 * (this.slashCount % 2 ? 1 : -1);
      this.tmpSlashRot.set(Math.PI / 2, yaw, kt, 'YXZ');
      // R5-1：月牙喺 Boss 身體中心會俾石身遮住 → 擺喺 Boss 面向施法者嗰面（中心向施法者退返半徑＋0.6 m）
      this.vfx.spawn('presets/azure-sweep', {
        position: front.clone().setY(target.position.y + target.height * (0.3 + 0.2 * k)),
        rotation: this.tmpSlashRot,
        // 2.6／#7ff7dd 時刀光偏淡 → 加大；R6-1 再 ×1.25；R8-1 再 ×1.6
        size: (firstHit ? 6.8 : 5.6) * SKILL_VFX_SCALE,
        // R6-1：近白 #c4fff0 喺淺灰石同粉紅天空前面差唔多睇唔到 → 改飽和青綠（刀光 shader 芯會自動偏白）
        color: '#3ce0a0',
      });
    }
    // R5-1：每下連擊地面捲起一圈白色風塵環（約 0.4 s），首擊再加大青綠風環
    this.vfx.spawn('presets/shockwave', {
      position: target.position.clone().setY(target.position.y + 0.15),
      size: 0.7 * SKILL_VFX_SCALE,
      color: '#eafff8',
    });
    if (firstHit) {
      // R8-1：首擊白閃一下＋Boss 胸口高度一圈風壓環（似風將佢包住壓實）
      ctx.onScreenFlash?.(0.25, 'lightning');
      this.vfx.spawn('presets/shockwave', {
        position: target.position.clone().setY(target.position.y + target.height * 0.5),
        size: 1.5 * SKILL_VFX_SCALE,
        color: '#7dffd8',
      });
      this.vfx.spawn('presets/shockwave', {
        position: target.position.clone().setY(target.position.y + 0.5),
        // V3：首擊風環加大、飽和青綠，命中一刻睇得到「風炸開」
        size: 0.95 * SKILL_VFX_SCALE,
        color: '#46e8c4',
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
