import { Color, Group, Mesh, Quaternion, type ShaderMaterial, Vector3 } from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import { CollisionGroups, Group as PhysicsGroup } from '../physics/Groups';
import {
  createFlameMaterial, createHeatShimmerMaterial, createWindRibbonMaterial,
} from './FireTornadoShaders';
import { buildTornadoConeGeo, ScorchTrailPool } from './ScorchTrailPool';
import type { SkillCastContext, SkillEffect } from './types';
import type { SparkParticlePool } from './VfxPools';

interface FireVortexInstance {
  active: boolean;
  detonated: boolean;
  detonateAge: number;
  root: Group;
  spinGroup: Group;
  mats: ShaderMaterial[];
  pos: Vector3;
  dir: Vector3;
  age: number;
  traveled: number;
  maxDistance: number;
  scorchTimer: number;
  sparkTimer: number;
  ctx: SkillCastContext | null;
}

const MAX_ACTIVE = 5;
/** 橫向螺旋火焰旋渦飛行速度（m/s）與最大射程 */
const FIRE_VORTEX_SPEED = 28;
const FIRE_MAX_RANGE = 400;
const GROW_SEC = 0.16;
const DETONATE_FLASH_SEC = 0.36;
const UP = new Vector3(0, 1, 0);
const SPARK_HOT = new Color(2.1, 1.45, 0.45);
const SPARK_MID = new Color(1.95, 0.55, 0.06);
const SPARK_EMBER = new Color(1.45, 0.22, 0.03);

/**
 * 火元素技能：橫向螺旋火焰旋渦
 * - 由施法手掌沿準星射線方向以 28 m/s 飛向命中點（無限距離至 400 m）；
 * - 沿軸高速自轉的 4 層螺旋火焰旋渦，命中敵人／建築／地形時引爆並觸發 explode(medium)。
 */
export class FireTornadoSkill implements SkillEffect {
  readonly element = 'fire' as const;
  readonly group = new Group();
  private readonly pool: FireVortexInstance[] = [];
  private readonly scorch: ScorchTrailPool;
  private readonly geos: ReturnType<typeof buildTornadoConeGeo>[];
  private readonly tmpQuat = new Quaternion();
  private readonly tmpHitPos = new Vector3();
  private cursor = 0;

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'fireTornadoSkill';
    this.scorch = new ScorchTrailPool(sparks);
    this.group.add(this.scorch.mesh);

    // 4 層橫向螺旋火焰錐體（尖端朝手掌、前端旋渦展開，長度約 4.4 m）
    this.geos = [
      buildTornadoConeGeo(1.05, 0.32, 3.8, 20, 10),
      buildTornadoConeGeo(1.55, 0.52, 4.3, 22, 10),
      buildTornadoConeGeo(1.95, 0.68, 4.1, 20, 9),
      buildTornadoConeGeo(2.20, 0.80, 4.2, 16, 8),
    ];

    for (let i = 0; i < MAX_ACTIVE; i++) {
      const root = new Group();
      root.visible = false;
      const spinGroup = new Group();
      // 將錐體中心移近前端，讓旋渦口圍繞彈頭向前旋轉噴出
      spinGroup.position.y = -2.2;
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
        spinGroup.add(mesh);
      }
      root.add(spinGroup);
      this.group.add(root);
      this.pool.push({
        active: false, detonated: false, detonateAge: 0, root, spinGroup, mats,
        pos: new Vector3(), dir: new Vector3(0, 0, -1),
        age: 0, traveled: 0, maxDistance: FIRE_MAX_RANGE,
        scorchTimer: 0, sparkTimer: 0, ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;

    inst.active = true;
    inst.detonated = false;
    inst.detonateAge = 0;
    inst.age = 0;
    inst.traveled = 0;
    inst.maxDistance = FIRE_MAX_RANGE;
    inst.scorchTimer = 0;
    inst.sparkTimer = 0;
    inst.ctx = ctx;

    // 由施法手掌精準指向準星命中點以修正視差
    inst.dir.subVectors(ctx.aim.point, ctx.handPos);
    if (inst.dir.lengthSq() < 0.25) inst.dir.copy(ctx.aim.direction);
    else inst.dir.normalize();

    inst.pos.copy(ctx.handPos).addScaledVector(inst.dir, 0.75);
    inst.root.position.copy(inst.pos);
    this.tmpQuat.setFromUnitVectors(UP, inst.dir);
    inst.root.quaternion.copy(this.tmpQuat);
    inst.root.scale.setScalar(0.32);
    inst.root.visible = true;
  }

  update(dt: number, elapsed: number): void {
    this.scorch.update(dt);
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;

      if (inst.detonated) {
        inst.detonateAge += dt;
        const dp = inst.detonateAge / DETONATE_FLASH_SEC;
        if (dp >= 1) {
          inst.active = false;
          inst.root.visible = false;
          continue;
        }
        const expand = 1.05 + dp * 1.45;
        inst.root.scale.set(expand, 0.72 * (1 - dp * 0.55), expand);
        inst.spinGroup.rotation.y += dt * 14.0;
        const fade = Math.pow(1 - dp, 1.4);
        const baseOp = [0.92, 0.82, 0.46, 0.1];
        for (let l = 0; l < inst.mats.length; l++) {
          inst.mats[l]!.uniforms['uTime']!.value = elapsed;
          inst.mats[l]!.uniforms['uOpacity']!.value = baseOp[l]! * fade;
        }
        continue;
      }

      const stepDist = FIRE_VORTEX_SPEED * dt;
      // 1) 檢查飛行段是否命中敵方角色（3D 球體／膠囊距離判定）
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
        const hdx = px - t.position.x;
        const hdz = pz - t.position.z;
        if (hdx * hdx + hdz * hdz <= r * r && py >= t.position.y - 0.8 && py <= t.position.y + t.height + 0.9) {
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
        inst.root.visible = false;
        continue;
      }

      inst.root.position.copy(inst.pos);
      const growT = Math.min(1, inst.age / GROW_SEC);
      const grow = 1 - Math.pow(1 - growT, 2.2);
      const scXZ = 0.32 + grow * 0.68;
      const scLen = 0.38 + grow * 0.68;
      inst.root.scale.set(scXZ, scLen, scXZ);
      inst.spinGroup.rotation.y += dt * 11.5;

      const baseOp = [0.92, 0.82, 0.46, 0.1];
      for (let l = 0; l < inst.mats.length; l++) {
        inst.mats[l]!.uniforms['uTime']!.value = elapsed;
        inst.mats[l]!.uniforms['uOpacity']!.value = baseOp[l]! * Math.min(1, growT * 1.6);
      }

      // 掠過地面 3 m 內留低燒焦痕，沿途持續噴出旋轉火星
      inst.scorchTimer -= dt;
      if (inst.scorchTimer <= 0) {
        inst.scorchTimer = 0.1;
        const gY = sampleIslandHeight(inst.pos.x, inst.pos.z);
        if (Math.abs(inst.pos.y - gY) < 3.0) this.scorch.spawn(inst.pos.x, inst.pos.z, 2.3);
      }
      inst.sparkTimer -= dt;
      if (inst.sparkTimer <= 0) {
        inst.sparkTimer = 0.018;
        this.emitVortexSparks(inst.pos, inst.dir, scXZ);
      }
    }
  }

  /** 命中爆炸：觸發 explode(medium)、火焰衝擊火星、範圍傷害與建築回饋 */
  private detonate(inst: FireVortexInstance, hitPos: Vector3, isBuilding: boolean): void {
    const ctx = inst.ctx;
    if (!ctx) return;
    inst.detonated = true;
    inst.detonateAge = 0;
    inst.pos.copy(hitPos);
    inst.root.position.copy(hitPos);

    const med = EXPLOSION_PRESETS.medium;
    const broken = ctx.destruction.explode(hitPos, med.radius, med.force, med.upward);
    ctx.destruction.swirlDebris(hitPos, med.radius + 1.4, 9.6, 5.4, -1.5);
    if (isBuilding || broken > 0) ctx.onWorldHit?.(hitPos, true);
    ctx.onImpact(broken, Math.min(0.52, 0.24 + broken * 0.015), 0.28);

    const gY = sampleIslandHeight(hitPos.x, hitPos.z);
    if (Math.abs(hitPos.y - gY) < 4.0) this.scorch.spawn(hitPos.x, hitPos.z, 3.6);

    // 爆心火焰衝擊火星
    for (let k = 0; k < 44; k++) {
      const a = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.25) * Math.PI * 0.65;
      const spd = 4.5 + Math.random() * 11.5;
      const ce = Math.cos(elev);
      this.sparks.spawn(
        hitPos.x + (Math.random() - 0.5) * 0.8,
        hitPos.y + (Math.random() - 0.5) * 0.8,
        hitPos.z + (Math.random() - 0.5) * 0.8,
        Math.cos(a) * ce * spd, Math.sin(elev) * spd + 2.4, Math.sin(a) * ce * spd,
        k < 14 ? SPARK_HOT : k < 32 ? SPARK_MID : SPARK_EMBER,
        0.24 + Math.random() * 0.34, 0.45 + Math.random() * 0.52, 7.0, 0.85,
      );
    }

    // 爆炸傷害判定（保留原火龍捲總傷害定位：5 × fireTickDamage = 300）
    const blastR = COMBAT_CONST.fireHitRadius + 1.65;
    const blastDamage = COMBAT_CONST.fireTickDamage * 5;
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

  private emitVortexSparks(origin: Vector3, dir: Vector3, scaleMul: number): void {
    const rBase = 0.9 * Math.max(0.4, scaleMul);
    for (let k = 0; k < 6; k++) {
      const a = Math.random() * Math.PI * 2;
      const col = k < 2 ? SPARK_HOT : k < 4 ? SPARK_MID : SPARK_EMBER;
      this.sparks.spawn(
        origin.x - dir.x * (Math.random() * 2.2) + Math.cos(a) * rBase,
        origin.y - dir.y * (Math.random() * 2.2) + (Math.random() - 0.5) * rBase,
        origin.z - dir.z * (Math.random() * 2.2) + Math.sin(a) * rBase,
        -dir.x * 4.5 + (Math.random() - 0.5) * 6.0,
        1.2 + Math.random() * 4.2,
        -dir.z * 4.5 + (Math.random() - 0.5) * 6.0,
        col, 0.18 + Math.random() * 0.28, 0.36 + Math.random() * 0.40, 2.0, 0.75,
      );
    }
  }

  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || inst.detonated || !inst.ctx) continue;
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
      inst.detonated = false;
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
