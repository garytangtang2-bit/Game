import { Color, Group, Mesh, type ShaderMaterial, Vector3 } from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import {
  createFlameMaterial, createHeatShimmerMaterial, createWindRibbonMaterial,
} from './FireTornadoShaders';
import { buildTornadoConeGeo, ScorchTrailPool } from './ScorchTrailPool';
import type { SkillCastContext, SkillEffect } from './types';
import type { SparkParticlePool } from './VfxPools';

interface TornadoInstance {
  active: boolean;
  root: Group;
  mats: ShaderMaterial[];
  pos: Vector3;
  dir: Vector3;
  age: number;
  duration: number;
  speed: number;
  damageTimer: number;
  hitTickTimer: number;
  scorchTimer: number;
  sparkTimer: number;
  ctx: SkillCastContext | null;
}

const MAX_ACTIVE = 5;
const GROW_SEC = 0.3;
const SPARK_HOT = new Color(2.1, 1.45, 0.45);
const SPARK_MID = new Color(1.95, 0.55, 0.06);
const SPARK_EMBER = new Color(1.45, 0.22, 0.03);

/**
 * 火龍捲（火元素，左手）：
 * 由主角手前方生成 4 層旋轉火焰龍捲（內核＋外火幕＋白金氣流帶＋熱浪片），
 * 沿瞄準方向推進 ~25 m、持續 2.5 秒，每 0.15 秒爆破並捲起拋飛碎磚，留低 3 秒燒焦痕與小火苗。
 */
export class FireTornadoSkill implements SkillEffect {
  readonly element = 'fire' as const;
  readonly group = new Group();
  private readonly pool: TornadoInstance[] = [];
  private readonly scorch: ScorchTrailPool;
  private readonly geos: ReturnType<typeof buildTornadoConeGeo>[];
  private cursor = 0;

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'fireTornadoSkill';
    this.scorch = new ScorchTrailPool(sparks);
    this.group.add(this.scorch.mesh);

    // 4 層共用幾何：內核熾焰錐、中層寬焰錐、外圍氣流絲帶、最外熱浪片
    this.geos = [
      buildTornadoConeGeo(1.75, 0.55, 6.2, 20, 12),
      buildTornadoConeGeo(2.55, 0.92, 6.8, 22, 12),
      buildTornadoConeGeo(3.25, 1.15, 6.4, 20, 10),
      buildTornadoConeGeo(3.55, 1.35, 6.6, 16, 8),
    ];

    for (let i = 0; i < MAX_ACTIVE; i++) {
      const root = new Group();
      root.visible = false;
      const mats: ShaderMaterial[] = [
        createFlameMaterial(0),
        createFlameMaterial(1),
        createWindRibbonMaterial(),
        createHeatShimmerMaterial(),
      ];
      for (let l = 0; l < 4; l++) {
        const mesh = new Mesh(this.geos[l]!, mats[l]!);
        mesh.frustumCulled = false;
        mesh.renderOrder = 4 + l;
        root.add(mesh);
      }
      this.group.add(root);
      this.pool.push({
        active: false, root, mats, pos: new Vector3(), dir: new Vector3(0, 0, -1),
        age: 0, duration: 2.5, speed: 10, damageTimer: 0, hitTickTimer: 0, scorchTimer: 0, sparkTimer: 0, ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    const dur = Math.max(0.5, ctx.tuning.fireDuration);
    const range = Math.max(5, ctx.tuning.fireRange);

    inst.active = true;
    inst.age = 0;
    inst.duration = dur;
    inst.speed = range / dur;
    inst.damageTimer = 0;
    inst.hitTickTimer = 0;
    inst.scorchTimer = 0;
    inst.sparkTimer = 0;
    inst.ctx = ctx;

    // 由主角手部指向準星落點的水平方向發射（過近時回退至鏡頭水平前向）
    inst.dir.set(
      ctx.aim.point.x - ctx.handPos.x,
      0,
      ctx.aim.point.z - ctx.handPos.z,
    );
    if (inst.dir.lengthSq() < 3.5 * 3.5) {
      inst.dir.copy(ctx.aim.flatDirection);
    } else {
      inst.dir.normalize();
    }

    // 由主角手前 2.0 m 生成並貼齊地形高度，確保第一／過肩視角清楚看見向前衝出
    inst.pos.copy(ctx.handPos).addScaledVector(inst.dir, 2.0);
    inst.pos.y = sampleIslandHeight(inst.pos.x, inst.pos.z);
    inst.root.position.copy(inst.pos);
    inst.root.scale.setScalar(0.24);
    inst.root.visible = true;
  }

  update(dt: number, elapsed: number): void {
    this.scorch.update(dt);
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

      // 首 0.3 秒由細變大展開，尾段收細淡出
      const growT = Math.min(1, inst.age / GROW_SEC);
      const grow = 1 - Math.pow(1 - growT, 2.2);
      const shrink = 1 - Math.max(0, (p - 0.80) / 0.20);
      const scXZ = (0.24 + grow * 0.82) * (0.35 + shrink * 0.65);
      const scY = (0.28 + grow * 0.82) * (0.45 + shrink * 0.55);
      inst.root.scale.set(scXZ, scY, scXZ);
      inst.root.rotation.y += dt * 4.8;

      const fade = Math.min(1, growT * 1.4) * shrink;
      // 火焰主體保持高不透明度，強化外圍白金氣流螺旋環
      const baseOp = [0.92, 0.82, 0.46, 0.1];
      for (let l = 0; l < inst.mats.length; l++) {
        inst.mats[l]!.uniforms['uTime']!.value = elapsed;
        inst.mats[l]!.uniforms['uOpacity']!.value = baseOp[l]! * fade;
      }

      // 每 0.15 秒做小半徑爆炸並捲起附近碎磚旋轉拋飛
      inst.damageTimer -= dt;
      if (inst.damageTimer <= 0) {
        inst.damageTimer = 0.15;
        const hitCenter = inst.pos.clone().setY(inst.pos.y + 1.8);
        const broken = inst.ctx.destruction.explode(hitCenter, 2.8, 10.2, 0.55);
        inst.ctx.destruction.swirlDebris(hitCenter, 4.8, 9.6, 5.4, -1.5);
        if (broken > 0) {
          inst.ctx.onImpact(broken, Math.min(0.45, 0.14 + broken * 0.014), 0.22);
        }
      }

      // 每 0.2 秒對接觸到的敵方角色造成 60 點持續傷害與擊飛（不會打中施放者）
      inst.hitTickTimer -= dt;
      if (inst.hitTickTimer <= 0) {
        inst.hitTickTimer = COMBAT_CONST.fireTickInterval;
        this.applyCharacterDamage(inst);
      }

      // 沿推進路徑留低地面燒焦痕與小火苗（3 秒淡出）
      inst.scorchTimer -= dt;
      if (inst.scorchTimer <= 0) {
        inst.scorchTimer = 0.12;
        this.scorch.spawn(inst.pos.x, inst.pos.z, 2.7);
      }

      // 持續大量噴出 additive 切向火星與上升餘燼
      inst.sparkTimer -= dt;
      if (inst.sparkTimer <= 0) {
        inst.sparkTimer = 0.016;
        this.emitTornadoSparks(inst.pos, scXZ);
      }
    }
  }

  private emitTornadoSparks(origin: Vector3, scaleMul: number): void {
    for (let k = 0; k < 9; k++) {
      const a = Math.random() * Math.PI * 2;
      const h = Math.random() * 6.5 * Math.max(0.4, scaleMul);
      const r = (0.5 + h * 0.36 + Math.random() * 1.15) * Math.max(0.45, scaleMul);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const col = k < 2 ? SPARK_HOT : k < 6 ? SPARK_MID : SPARK_EMBER;
      this.sparks.spawn(
        origin.x + ca * r, origin.y + 0.18 + h, origin.z + sa * r,
        -sa * (5.8 + Math.random() * 6.2) + ca * (1.6 + Math.random() * 2.4),
        3.2 + Math.random() * 5.6,
        ca * (5.8 + Math.random() * 6.2) + sa * (1.6 + Math.random() * 2.4),
        col,
        0.20 + Math.random() * 0.38,
        0.52 + Math.random() * 0.65,
        -0.4,
        0.8,
      );
    }
  }

  /** 收集場上所有活躍火龍捲作為 AI 閃避威脅 */
  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId,
        kind: 'fire',
        pos: inst.pos,
        dir: inst.dir,
        radius: COMBAT_CONST.fireHitRadius + 0.8,
        remainingRange: Math.max(0, (inst.duration - inst.age) * inst.speed),
      });
    }
  }

  private applyCharacterDamage(inst: TornadoInstance): void {
    const ctx = inst.ctx;
    if (!ctx) return;
    const hitR = COMBAT_CONST.fireHitRadius;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - inst.pos.x;
      const dz = t.position.z - inst.pos.z;
      const distSq = dx * dx + dz * dz;
      const rSum = hitR + t.radius;
      if (distSq > rSum * rSum) continue;
      if (t.position.y > inst.pos.y + 6.0 || t.position.y + t.height < inst.pos.y - 1.2) continue;

      const dist = Math.max(0.01, Math.sqrt(distSq));
      const kx = (dx / dist) * 0.55 + inst.dir.x * 0.45;
      const kz = (dz / dist) * 0.55 + inst.dir.z * 0.45;
      const kLen = Math.max(0.01, Math.hypot(kx, kz));
      ctx.onDamage({
        targetId: t.id,
        attackerId: ctx.casterId,
        amount: COMBAT_CONST.fireTickDamage,
        kind: 'fire',
        hitPos: t.position.clone().setY(t.position.y + 1.4),
        knockback: new Vector3(
          (kx / kLen) * COMBAT_CONST.fireKnockbackXZ,
          COMBAT_CONST.fireKnockbackY,
          (kz / kLen) * COMBAT_CONST.fireKnockbackXZ,
        ),
        slowSec: 0,
      });
    }
  }

  /** 預熱全部火龍捲 4 層材質與焦痕池（不觸發物理破壞與傷害） */
  warmup(anchor: Vector3): void {
    const inst = this.pool[0];
    if (!inst) return;
    inst.root.position.copy(anchor);
    inst.root.scale.setScalar(0.6);
    inst.root.visible = true;
    for (let l = 0; l < inst.mats.length; l++) {
      inst.mats[l]!.uniforms['uTime']!.value = 0.2;
      inst.mats[l]!.uniforms['uOpacity']!.value = 0.5;
    }
    this.scorch.spawn(anchor.x, anchor.z, 2.2);
    this.scorch.update(0.02);
  }

  reset(): void {
    for (const inst of this.pool) {
      inst.active = false;
      inst.root.visible = false;
    }
    this.scorch.reset();
  }

  dispose(): void {
    this.scorch.dispose();
    for (const g of this.geos) g.dispose();
    for (const inst of this.pool) {
      for (const m of inst.mats) m.dispose();
    }
  }
}
