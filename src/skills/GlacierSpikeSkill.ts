import {
  Color, Euler, Group, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, Vector3,
} from 'three';
import { COMBAT_CONST, type FighterId, type SkillHazard } from '../gameplay/combat/types';
import { CollisionGroups, Group as PhysicsGroup } from '../physics/Groups';
import {
  buildCrystalGeometry, createFrostDecalMaterial, createIceCrystalMaterial, IceShardPool,
} from './GlacierShaders';
import type { SkillCastContext, SkillEffect } from './types';
import type { SparkParticlePool } from './VfxPools';

interface SpikeSlot {
  active: boolean;
  pos: Vector3;
  normal: Vector3;
  height: number;
  radius: number;
  quat: Quaternion;
  frostQuat: Quaternion;
  growAge: number;
  frostRadius: number;
}

interface SpearProjectile {
  active: boolean;
  pos: Vector3;
  dir: Vector3;
  traveled: number;
  sparkTimer: number;
  ctx: SkillCastContext | null;
}

interface PendingSpearBurst {
  remaining: number;
  timer: number;
  shotIndex: number;
  ctx: SkillCastContext;
}

interface SpikeClusterLife {
  shatterTimer: number;
  slotIndices: number[];
  ctx: SkillCastContext;
}

const MAX_SPIKES = 180;
const MAX_SPEARS = 18;
const SPEAR_COUNT = 3;
const SPEAR_INTERVAL = 0.085;
const SPEAR_SPEED = 56;
const SPEAR_MAX_DIST = 400;
const SHATTER_DELAY = 1.5;
const UP = new Vector3(0, 1, 0);
const ALT_UP = new Vector3(1, 0, 0);
const ICE_SPARK_COL = new Color(0.25, 1.15, 1.95);
const ICE_CORE_COL = new Color(1.45, 1.85, 2.15);

/**
 * 冰元素技能：3 支冰矛連射＋命中點法線方向冰刺群爆發
 * - 施放時由手掌沿準星射線連射 3 支高速冰矛（56 m/s、最遠 400 m）；
 * - 命中牆面／建築／地形／敵人時，沿表面法線長出一簇多面體冰刺與冰霜貼花，1.5 秒後碎裂飛散。
 */
export class GlacierSpikeSkill implements SkillEffect {
  readonly element = 'ice' as const;
  readonly group = new Group();
  private readonly spikeMesh: InstancedMesh;
  private readonly spearMesh: InstancedMesh;
  private readonly frostMesh: InstancedMesh;
  private readonly shardPool: IceShardPool;
  private readonly iceMat = createIceCrystalMaterial();
  private readonly frostMat = createFrostDecalMaterial();
  private readonly slots: SpikeSlot[] = [];
  private readonly spears: SpearProjectile[] = [];
  private readonly bursts: PendingSpearBurst[] = [];
  private readonly clusters: SpikeClusterLife[] = [];
  private readonly lastHitTime = new Map<FighterId, number>();
  private simTime = 0;
  private slotCursor = 0;
  private spearCursor = 0;

  private readonly mat = new Matrix4();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);
  private readonly scale = new Vector3();
  private readonly euler = new Euler();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpTilt = new Quaternion();
  private readonly tmpPos = new Vector3();
  private readonly tmpNorm = new Vector3();
  private readonly tmpTanA = new Vector3();
  private readonly tmpTanB = new Vector3();

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'glacierSpikeSkill';
    const crystalGeo = buildCrystalGeometry();
    this.spikeMesh = new InstancedMesh(crystalGeo, this.iceMat, MAX_SPIKES);
    this.spikeMesh.frustumCulled = false;
    this.spikeMesh.renderOrder = 4;

    this.spearMesh = new InstancedMesh(crystalGeo, this.iceMat, MAX_SPEARS);
    this.spearMesh.frustumCulled = false;
    this.spearMesh.renderOrder = 5;

    const frostGeo = new PlaneGeometry(1, 1);
    frostGeo.rotateX(-Math.PI / 2);
    this.frostMesh = new InstancedMesh(frostGeo, this.frostMat, MAX_SPIKES);
    this.frostMesh.frustumCulled = false;
    this.frostMesh.renderOrder = 2;

    this.shardPool = new IceShardPool(this.iceMat);
    this.group.add(this.frostMesh, this.spikeMesh, this.spearMesh, this.shardPool.mesh);

    for (let i = 0; i < MAX_SPIKES; i++) {
      this.slots.push({
        active: false, pos: new Vector3(), normal: new Vector3(0, 1, 0),
        height: 3, radius: 1, quat: new Quaternion(), frostQuat: new Quaternion(),
        growAge: 0, frostRadius: 2.4,
      });
      this.spikeMesh.setMatrixAt(i, this.zeroMat);
      this.frostMesh.setMatrixAt(i, this.zeroMat);
    }
    for (let i = 0; i < MAX_SPEARS; i++) {
      this.spears.push({
        active: false, pos: new Vector3(), dir: new Vector3(0, 0, -1),
        traveled: 0, sparkTimer: 0, ctx: null,
      });
      this.spearMesh.setMatrixAt(i, this.zeroMat);
    }
    this.spikeMesh.instanceMatrix.needsUpdate = true;
    this.spearMesh.instanceMatrix.needsUpdate = true;
    this.frostMesh.instanceMatrix.needsUpdate = true;
  }

  cast(ctx: SkillCastContext): void {
    this.bursts.push({ remaining: SPEAR_COUNT, timer: 0, shotIndex: 0, ctx });
  }

  update(dt: number, elapsed: number): void {
    this.simTime += Math.max(0, dt);
    this.iceMat.uniforms['uTime']!.value = elapsed;
    this.shardPool.update(dt);
    let spikesDirty = false;
    let spearsDirty = false;

    // 1) 依序射出 3 支連發冰矛
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i]!;
      b.timer -= dt;
      while (b.timer <= 0 && b.remaining > 0) {
        this.launchSpear(b.ctx, b.shotIndex);
        b.shotIndex++;
        b.remaining--;
        b.timer += SPEAR_INTERVAL;
        spearsDirty = true;
      }
      if (b.remaining <= 0) this.bursts.splice(i, 1);
    }

    // 2) 推進飛行中冰矛並偵測命中表面／敵人
    if (this.updateSpears(dt)) {
      spearsDirty = true;
      spikesDirty = true;
    }

    // 3) 倒數冰刺群碎裂
    for (let c = this.clusters.length - 1; c >= 0; c--) {
      const cl = this.clusters[c]!;
      cl.shatterTimer -= dt;
      if (cl.shatterTimer <= 0) {
        this.shatterCluster(cl);
        this.clusters.splice(c, 1);
        spikesDirty = true;
      }
    }

    // 4) 冰刺生長動畫（沿表面法線彈出）
    for (let i = 0; i < MAX_SPIKES; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      if (s.growAge < 0.22) {
        s.growAge = Math.min(0.22, s.growAge + dt);
        spikesDirty = true;
      }
      const p = Math.min(1, s.growAge / 0.16);
      const ease = 1 - Math.pow(1 - p, 3);
      const h = s.height * (0.08 + ease * 0.92);
      this.scale.set(s.radius, h, s.radius);
      this.mat.compose(s.pos, s.quat, this.scale);
      this.spikeMesh.setMatrixAt(i, this.mat);

      if (s.frostRadius > 0) {
        const fp = Math.min(1, s.growAge / 0.22);
        const fr = s.frostRadius * (0.35 + fp * 0.65);
        this.scale.set(fr, 1, fr);
        this.tmpPos.copy(s.pos).addScaledVector(s.normal, 0.24);
        this.mat.compose(this.tmpPos, s.frostQuat, this.scale);
        this.frostMesh.setMatrixAt(i, this.mat);
      } else {
        this.frostMesh.setMatrixAt(i, this.zeroMat);
      }
    }

    if (spikesDirty) {
      this.spikeMesh.instanceMatrix.needsUpdate = true;
      this.frostMesh.instanceMatrix.needsUpdate = true;
    }
    if (spearsDirty) {
      this.spearMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private launchSpear(ctx: SkillCastContext, shotIndex: number): void {
    const idx = this.spearCursor;
    this.spearCursor = (this.spearCursor + 1) % MAX_SPEARS;
    const sp = this.spears[idx]!;

    // 3 支冰矛在手掌左右略微錯開位置發射，全數飛向準星命中點以修正視差
    const sideOffset = (shotIndex - 1) * 0.22;
    this.tmpTanA.set(-ctx.aim.flatDirection.z, 0, ctx.aim.flatDirection.x);
    sp.active = true;
    sp.ctx = ctx;
    sp.traveled = 0;
    sp.sparkTimer = 0;
    sp.pos.copy(ctx.handPos)
      .addScaledVector(this.tmpTanA, sideOffset)
      .addScaledVector(ctx.aim.direction, 0.35);
    sp.dir.subVectors(ctx.aim.point, sp.pos);
    if (sp.dir.lengthSq() < 0.25) sp.dir.copy(ctx.aim.direction);
    else sp.dir.normalize();
    this.syncSpearMatrix(idx, sp);
  }

  private syncSpearMatrix(idx: number, sp: SpearProjectile): void {
    if (!sp.active) {
      this.spearMesh.setMatrixAt(idx, this.zeroMat);
      return;
    }
    this.tmpQuat.setFromUnitVectors(UP, sp.dir);
    this.scale.set(0.36, 2.3, 0.36);
    // 幾何體原點在底端，向後微退讓尖端對齊彈頭位置
    this.tmpPos.copy(sp.pos).addScaledVector(sp.dir, -1.8);
    this.mat.compose(this.tmpPos, this.tmpQuat, this.scale);
    this.spearMesh.setMatrixAt(idx, this.mat);
  }

  private updateSpears(dt: number): boolean {
    let changed = false;
    const stepDist = SPEAR_SPEED * dt;

    for (let i = 0; i < MAX_SPEARS; i++) {
      const sp = this.spears[i]!;
      if (!sp.active || !sp.ctx) continue;
      changed = true;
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
        this.onSpearImpact(ctx, this.tmpPos, this.tmpNorm, sp.dir, isBuilding);
        sp.active = false;
        this.syncSpearMatrix(i, sp);
        continue;
      }

      sp.pos.addScaledVector(sp.dir, stepDist);
      sp.traveled += stepDist;
      if (sp.traveled >= SPEAR_MAX_DIST) {
        sp.active = false;
        this.syncSpearMatrix(i, sp);
        continue;
      }

      this.syncSpearMatrix(i, sp);
      sp.sparkTimer -= dt;
      if (sp.sparkTimer <= 0) {
        sp.sparkTimer = 0.025;
        this.sparks.spawn(
          sp.pos.x, sp.pos.y, sp.pos.z,
          -sp.dir.x * 3.5 + (Math.random() - 0.5) * 2.5,
          -sp.dir.y * 3.5 + (Math.random() - 0.5) * 2.5,
          -sp.dir.z * 3.5 + (Math.random() - 0.5) * 2.5,
          ICE_SPARK_COL, 0.16, 0.26, 2.0, 0.6,
        );
      }
    }
    return changed;
  }

  /** 冰矛命中：沿表面法線長出冰刺群（打中牆則垂直牆面長出），破壞建築並造成冰傷害與緩速 */
  private onSpearImpact(
    ctx: SkillCastContext,
    hitPos: Vector3,
    normal: Vector3,
    flyDir: Vector3,
    isBuilding: boolean,
  ): void {
    const slotIndices: number[] = [];
    const ref = Math.abs(normal.y) > 0.9 ? ALT_UP : UP;
    this.tmpTanA.crossVectors(normal, ref).normalize();
    this.tmpTanB.crossVectors(normal, this.tmpTanA).normalize();
    const baseQuat = new Quaternion().setFromUnitVectors(UP, normal);

    const clusterCount = 5;
    for (let c = 0; c < clusterCount; c++) {
      const idx = this.slotCursor;
      this.slotCursor = (this.slotCursor + 1) % MAX_SPIKES;
      const slot = this.slots[idx]!;
      const isMain = c === 0;
      const ang = (c / Math.max(1, clusterCount - 1)) * Math.PI * 2 + Math.random() * 0.5;
      const offR = isMain ? 0 : 0.35 + Math.random() * 0.45;

      slot.active = true;
      slot.normal.copy(normal);
      slot.pos.copy(hitPos)
        .addScaledVector(normal, -0.18)
        .addScaledVector(this.tmpTanA, Math.cos(ang) * offR)
        .addScaledVector(this.tmpTanB, Math.sin(ang) * offR);
      slot.height = isMain ? (2.6 + Math.random() * 0.9) : (1.5 + Math.random() * 0.9);
      slot.radius = isMain ? (0.85 + Math.random() * 0.25) : (0.50 + Math.random() * 0.25);
      slot.frostRadius = isMain ? 2.8 : 0;
      slot.growAge = 0;
      slot.frostQuat.copy(baseQuat);

      // 主冰柱垂直表面法線長出，周圍副柱略向外綻開成晶簇
      const tilt = isMain ? 0.08 : 0.26 + Math.random() * 0.22;
      this.euler.set(Math.cos(ang) * tilt, Math.random() * Math.PI * 2, Math.sin(ang) * tilt, 'YXZ');
      this.tmpTilt.setFromEuler(this.euler);
      slot.quat.copy(baseQuat).multiply(this.tmpTilt);
      slotIndices.push(idx);
    }
    this.clusters.push({ shatterTimer: SHATTER_DELAY, slotIndices, ctx });

    const broken = ctx.destruction.explode(hitPos, 2.2, 10.5, 0.36);
    if (isBuilding || broken > 0) ctx.onWorldHit?.(hitPos, true);
    if (broken > 0) ctx.onImpact(broken, Math.min(0.42, 0.16 + broken * 0.014), 0.24);

    // 範圍傷害與冰緩速（每 0.3 秒同一目標最多受傷一次，3 支連射最多 ~700 傷害，維持原平衡）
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

    for (let k = 0; k < 10; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.6 + Math.random() * 5.2;
      this.sparks.spawn(
        hitPos.x, hitPos.y, hitPos.z,
        normal.x * 3.5 + Math.cos(a) * spd, normal.y * 3.5 + 2.0 + Math.random() * 3.5, normal.z * 3.5 + Math.sin(a) * spd,
        k < 4 ? ICE_CORE_COL : ICE_SPARK_COL, 0.22 + Math.random() * 0.22, 0.40 + Math.random() * 0.30, 10, 0.65,
      );
    }
  }

  private shatterCluster(cl: SpikeClusterLife): void {
    for (const idx of cl.slotIndices) {
      const s = this.slots[idx]!;
      if (!s.active) continue;
      const shardCount = s.frostRadius > 0 ? 6 : 3;
      for (let k = 0; k < shardCount; k++) this.shardPool.spawn(s.pos, s.height);
      s.active = false;
      this.spikeMesh.setMatrixAt(idx, this.zeroMat);
      this.frostMesh.setMatrixAt(idx, this.zeroMat);
    }
    cl.ctx.onImpact(0, 0.22, 0.24);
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

  warmup(anchor: Vector3): void {
    const s = this.slots[0];
    if (s) {
      s.active = true;
      s.pos.copy(anchor);
      s.normal.copy(UP);
      s.height = 2.6;
      s.radius = 0.8;
      s.growAge = 0.16;
      s.frostRadius = 2.2;
      this.scale.set(s.radius, s.height, s.radius);
      this.mat.compose(s.pos, s.quat, this.scale);
      this.spikeMesh.setMatrixAt(0, this.mat);
      this.spearMesh.setMatrixAt(0, this.mat);
      this.scale.set(s.frostRadius * 2, 1, s.frostRadius * 2);
      this.mat.compose(s.pos, s.frostQuat, this.scale);
      this.frostMesh.setMatrixAt(0, this.mat);
      this.spikeMesh.instanceMatrix.needsUpdate = true;
      this.spearMesh.instanceMatrix.needsUpdate = true;
      this.frostMesh.instanceMatrix.needsUpdate = true;
    }
    for (let k = 0; k < 4; k++) this.shardPool.spawn(anchor, 2.2);
    this.shardPool.update(0.02);
  }

  reset(): void {
    this.bursts.length = 0;
    this.clusters.length = 0;
    this.lastHitTime.clear();
    this.simTime = 0;
    for (let i = 0; i < MAX_SPIKES; i++) {
      this.slots[i]!.active = false;
      this.spikeMesh.setMatrixAt(i, this.zeroMat);
      this.frostMesh.setMatrixAt(i, this.zeroMat);
    }
    for (let i = 0; i < MAX_SPEARS; i++) {
      this.spears[i]!.active = false;
      this.spearMesh.setMatrixAt(i, this.zeroMat);
    }
    this.spikeMesh.instanceMatrix.needsUpdate = true;
    this.spearMesh.instanceMatrix.needsUpdate = true;
    this.frostMesh.instanceMatrix.needsUpdate = true;
    this.shardPool.reset();
  }

  dispose(): void {
    this.spikeMesh.geometry.dispose();
    this.frostMesh.geometry.dispose();
    this.iceMat.dispose();
    this.frostMat.dispose();
    this.shardPool.dispose();
  }
}
