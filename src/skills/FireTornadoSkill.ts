import { Color, Group, Mesh, type ShaderMaterial, Vector3 } from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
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
  scorchTimer: number;
  sparkTimer: number;
  ctx: SkillCastContext | null;
}

const MAX_ACTIVE = 5;
const SPARK_HOT = new Color(2.7, 2.1, 0.9);
const SPARK_MID = new Color(2.4, 0.78, 0.12);
const SPARK_EMBER = new Color(1.6, 0.25, 0.05);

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
        age: 0, duration: 2.5, speed: 10, damageTimer: 0, scorchTimer: 0, sparkTimer: 0, ctx: null,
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
    inst.scorchTimer = 0;
    inst.sparkTimer = 0;
    inst.ctx = ctx;
    inst.dir.copy(ctx.aim.flatDirection);
    // 由主角手部前方 1.6 m 生成並貼齊地形高度
    inst.pos.copy(ctx.handPos).addScaledVector(inst.dir, 1.6);
    inst.pos.y = sampleIslandHeight(inst.pos.x, inst.pos.z);
    inst.root.position.copy(inst.pos);
    inst.root.scale.setScalar(0.35);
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

      // 起手急速展開、尾段收細淡出
      const grow = Math.min(1, p * 5.5);
      const shrink = 1 - Math.max(0, (p - 0.78) / 0.22);
      const sc = (0.45 + grow * 0.75) * (0.4 + shrink * 0.6);
      inst.root.scale.set(sc, 0.6 + grow * 0.55, sc);
      inst.root.rotation.y += dt * 4.5;

      const fade = Math.min(1, p * 6) * shrink;
      const baseOp = [0.95, 0.74, 0.72, 0.13];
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
          inst.ctx.onImpact(broken, Math.min(0.45, 0.14 + broken * 0.014), 0.35);
        }
      }

      // 沿途留低草地燒焦痕（3 秒淡出）
      inst.scorchTimer -= dt;
      if (inst.scorchTimer <= 0) {
        inst.scorchTimer = 0.17;
        this.scorch.spawn(inst.pos.x, inst.pos.z, 2.6);
      }

      // 持續噴出切向火星與上升餘燼
      inst.sparkTimer -= dt;
      if (inst.sparkTimer <= 0) {
        inst.sparkTimer = 0.025;
        this.emitTornadoSparks(inst.pos);
      }
    }
  }

  private emitTornadoSparks(origin: Vector3): void {
    for (let k = 0; k < 3; k++) {
      const a = Math.random() * Math.PI * 2;
      const h = Math.random() * 5.6;
      const r = 0.7 + h * 0.32 + Math.random() * 0.6;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const col = k === 0 ? SPARK_HOT : k === 1 ? SPARK_MID : SPARK_EMBER;
      this.sparks.spawn(
        origin.x + ca * r, origin.y + 0.3 + h, origin.z + sa * r,
        -sa * (5.5 + Math.random() * 4.5) + ca * 1.4,
        3.2 + Math.random() * 4.2,
        ca * (5.5 + Math.random() * 4.5) + sa * 1.4,
        col,
        0.26 + Math.random() * 0.28,
        0.45 + Math.random() * 0.45,
        -0.6,
        0.9,
      );
    }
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
