import { Color, Group, Mesh, type ShaderMaterial, Vector3 } from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import { COMBAT_CONST, type CombatTarget, type FighterId, type SkillHazard } from '../gameplay/combat/types';
import { buildTornadoConeGeo } from './ScorchTrailPool';
import type { SkillCastContext, SkillEffect } from './types';
import type { SparkParticlePool } from './VfxPools';
import { WindGroundTrailPool, WindSwirlDebrisPool } from './WindCyclonePools';
import { createWindLayerMaterial } from './WindCycloneShaders';

interface WindInstance {
  active: boolean;
  root: Group;
  mats: ShaderMaterial[];
  pos: Vector3;
  dir: Vector3;
  yaw: number;
  age: number;
  duration: number;
  speed: number;
  swirlTimer: number;
  blastCooldown: number;
  trackTimer: number;
  debrisTimer: number;
  sparkTimer: number;
  hitTargets: Set<FighterId>;
  ctx: SkillCastContext | null;
}

interface PendingWindCombo {
  target: CombatTarget;
  ctx: SkillCastContext;
  dir: Vector3;
  hitsLeft: number;
  timer: number;
}

const MAX_ACTIVE = 4;
const WIND_CYAN = new Color(0.56, 0.96, 1.05);
const WIND_WHITE = new Color(0.96, 1.05, 1.08);

/**
 * 風刃旋風（風元素，第 4 格解鎖）：
 * - 由手掌射出 4 層半透明青白 (#8ff5ff -> #e8ffff) Additive 噪聲螺旋風刃龍捲；
 * - 橫向飛行 25 m（速度 18 m/s），夾雜旋轉樹葉、碎石與草屑，地面留下掃過風痕；
 * - 沿路吸起碎磚並向前推進，撞建築觸發 explode(medium) 向前爆開；
 * - 撞到對手擊飛約 4 m 並附加 3 段連擊傷害（每段 150）。
 */
export class WindCycloneSkill implements SkillEffect {
  readonly element = 'wind' as const;
  readonly group = new Group();
  private readonly pool: WindInstance[] = [];
  private readonly geos: ReturnType<typeof buildTornadoConeGeo>[];
  private readonly debris = new WindSwirlDebrisPool();
  private readonly trails = new WindGroundTrailPool();
  private readonly combos: PendingWindCombo[] = [];
  private readonly tmpHitCenter = new Vector3();
  private cursor = 0;

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'windCycloneSkill';
    this.group.add(this.trails.mesh, this.debris.mesh);

    // 4 層不同半徑與高挑比例的漏斗螺旋氣流帶
    this.geos = [
      buildTornadoConeGeo(1.15, 0.34, 5.4, 20, 10),
      buildTornadoConeGeo(1.85, 0.62, 5.8, 22, 10),
      buildTornadoConeGeo(2.55, 0.88, 5.5, 20, 9),
      buildTornadoConeGeo(3.05, 1.05, 5.0, 18, 8),
    ];

    for (let i = 0; i < MAX_ACTIVE; i++) {
      const root = new Group();
      root.visible = false;
      const mats: ShaderMaterial[] = [
        createWindLayerMaterial(0),
        createWindLayerMaterial(1),
        createWindLayerMaterial(2),
        createWindLayerMaterial(3),
      ];
      for (let l = 0; l < 4; l++) {
        const mesh = new Mesh(this.geos[l]!, mats[l]!);
        mesh.frustumCulled = false;
        mesh.renderOrder = 5 + l;
        root.add(mesh);
      }
      this.group.add(root);
      this.pool.push({
        active: false, root, mats, pos: new Vector3(), dir: new Vector3(0, 0, -1), yaw: 0,
        age: 0, duration: 1.4, speed: 18, swirlTimer: 0, blastCooldown: 0,
        trackTimer: 0, debrisTimer: 0, sparkTimer: 0, hitTargets: new Set<FighterId>(), ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    // 旋風沿準星射線水平分量長距離貫穿前進（不再被短射程截斷），沿路破拆建築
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
    inst.trackTimer = 0;
    inst.debrisTimer = 0;
    inst.sparkTimer = 0;
    inst.hitTargets.clear();
    inst.ctx = ctx;

    inst.dir.set(ctx.aim.point.x - ctx.handPos.x, 0, ctx.aim.point.z - ctx.handPos.z);
    if (inst.dir.lengthSq() < 2.0 * 2.0) inst.dir.copy(ctx.aim.flatDirection);
    else inst.dir.normalize();
    inst.yaw = Math.atan2(inst.dir.x, inst.dir.z);

    // 由施法手掌前方 1.6 m 射出並貼合地面高度
    inst.pos.copy(ctx.handPos).addScaledVector(inst.dir, 1.6);
    inst.pos.y = sampleIslandHeight(inst.pos.x, inst.pos.z);
    inst.root.position.copy(inst.pos);
    inst.root.scale.setScalar(0.35);
    inst.root.visible = true;
  }

  update(dt: number, elapsed: number): void {
    this.trails.update(dt, elapsed);
    this.debris.update(dt);
    this.updateCombos(dt);

    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;
      if (inst.age >= inst.duration) {
        inst.active = false;
        inst.root.visible = false;
        continue;
      }

      const p = inst.age / inst.duration;
      inst.pos.addScaledVector(inst.dir, inst.speed * dt);
      inst.pos.y = sampleIslandHeight(inst.pos.x, inst.pos.z);
      inst.root.position.copy(inst.pos);

      // 0.16 秒快速展開成形、尾段收細淡散，同時高速旋轉
      const growT = Math.min(1, inst.age / 0.16);
      const grow = 1 - Math.pow(1 - growT, 2.4);
      const shrink = 1 - Math.max(0, (p - 0.80) / 0.20);
      const scXZ = (0.35 + grow * 0.72) * (0.35 + shrink * 0.65);
      const scY = (0.38 + grow * 0.68) * (0.45 + shrink * 0.55);
      inst.root.scale.set(scXZ, scY, scXZ);
      inst.root.rotation.y += dt * 11.5;

      const fade = Math.min(1, growT * 1.5) * shrink;
      const baseOp = [0.82, 0.72, 0.60, 0.45];
      for (let l = 0; l < inst.mats.length; l++) {
        inst.mats[l]!.uniforms['uTime']!.value = elapsed;
        inst.mats[l]!.uniforms['uOpacity']!.value = baseOp[l]! * fade;
      }

      // 沿路持續捲起碎磚與小物件並向前帶動
      inst.swirlTimer -= dt;
      if (inst.swirlTimer <= 0) {
        inst.swirlTimer = 0.08;
        this.tmpHitCenter.set(inst.pos.x, inst.pos.y + 1.8, inst.pos.z);
        inst.ctx.destruction.swirlDebris(this.tmpHitCenter, 5.4, 11.5, 6.2, -2.0);
        inst.ctx.destruction.pushDebris(this.tmpHitCenter, 4.6, inst.dir, 5.2, 1.4);
      }

      // 撞到建築時觸發 explode(medium) 並將爆開磚塊向前猛推
      inst.blastCooldown = Math.max(0, inst.blastCooldown - dt);
      if (inst.blastCooldown <= 0) {
        this.tmpHitCenter.set(inst.pos.x, inst.pos.y + 1.8, inst.pos.z);
        if (inst.ctx.destruction.hasStaticBrickInRadius(this.tmpHitCenter, 2.5)) {
          inst.blastCooldown = 0.16;
          const med = EXPLOSION_PRESETS.medium;
          const broken = inst.ctx.destruction.explode(this.tmpHitCenter, med.radius, med.force, med.upward);
          inst.ctx.destruction.pushDebris(this.tmpHitCenter, med.radius + 1.4, inst.dir, 10.5, 3.6);
          if (broken > 0) {
            inst.ctx.onWorldHit?.(this.tmpHitCenter, true);
            inst.ctx.onImpact(broken, Math.min(0.48, 0.20 + broken * 0.015), 0.24);
          }
        }
      }

      // 撞到敵方角色：擊飛約 4 m 並啟動 3 段連擊傷害（每段 150，總計 450）
      this.checkCharacterHits(inst);

      // 地面掃過風痕與旋轉樹葉／碎石／草屑
      inst.trackTimer -= dt;
      if (inst.trackTimer <= 0) {
        inst.trackTimer = 0.075;
        this.trails.spawn(inst.pos.x, inst.pos.z, inst.yaw, 3.4, 4.8);
      }
      inst.debrisTimer -= dt;
      if (inst.debrisTimer <= 0) {
        inst.debrisTimer = 0.045;
        this.debris.spawnCluster(inst.pos, inst.dir, inst.speed, 4);
      }
      inst.sparkTimer -= dt;
      if (inst.sparkTimer <= 0) {
        inst.sparkTimer = 0.022;
        this.emitWindSparks(inst.pos, scXZ);
      }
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
      // 第 1 段即時命中並將目標沿旋風方向擊飛約 4 m，接著自動補出第 2、3 段風刃連擊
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
    for (let k = 0; k < 8; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 4.0 + Math.random() * 6.5;
      this.sparks.spawn(
        target.position.x, target.position.y + 1.1, target.position.z,
        Math.cos(a) * spd, 2.5 + Math.random() * 4.5, Math.sin(a) * spd,
        k % 2 === 0 ? WIND_WHITE : WIND_CYAN,
        0.24 + Math.random() * 0.24, 0.35 + Math.random() * 0.28, 3.0, 1.1,
      );
    }
  }

  private emitWindSparks(origin: Vector3, scaleMul: number): void {
    for (let k = 0; k < 6; k++) {
      const a = Math.random() * Math.PI * 2;
      const h = Math.random() * 5.2 * Math.max(0.4, scaleMul);
      const r = (0.4 + h * 0.36 + Math.random() * 0.85) * Math.max(0.45, scaleMul);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      this.sparks.spawn(
        origin.x + ca * r, origin.y + 0.16 + h, origin.z + sa * r,
        -sa * (8.5 + Math.random() * 6.0) + ca * 1.6,
        3.4 + Math.random() * 4.8,
        ca * (8.5 + Math.random() * 6.0) + sa * 1.6,
        k < 2 ? WIND_WHITE : WIND_CYAN,
        0.18 + Math.random() * 0.28, 0.38 + Math.random() * 0.42, -0.4, 0.9,
      );
    }
  }

  /** 收集飛行中的風刃旋風作為 AI 閃避威脅 */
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

  /** 預熱風刃旋風 4 層氣流材質、地面風痕與旋轉碎屑池 */
  warmup(anchor: Vector3): void {
    const inst = this.pool[0];
    if (inst) {
      inst.root.position.copy(anchor);
      inst.root.scale.setScalar(0.6);
      inst.root.visible = true;
      for (let l = 0; l < inst.mats.length; l++) {
        inst.mats[l]!.uniforms['uTime']!.value = 0.25;
        inst.mats[l]!.uniforms['uOpacity']!.value = 0.6;
      }
    }
    this.trails.spawn(anchor.x, anchor.z, 0, 3.2, 4.4);
    this.trails.update(0.02, 0.25);
    this.debris.spawnCluster(anchor, new Vector3(0, 0, -1), 10, 6);
    this.debris.update(0.02);
  }

  reset(): void {
    this.combos.length = 0;
    for (const inst of this.pool) {
      inst.active = false;
      inst.root.visible = false;
      inst.hitTargets.clear();
    }
    this.trails.reset();
    this.debris.reset();
  }

  dispose(): void {
    this.trails.dispose();
    this.debris.dispose();
    for (const g of this.geos) g.dispose();
    for (const inst of this.pool) {
      for (const m of inst.mats) m.dispose();
    }
  }
}
