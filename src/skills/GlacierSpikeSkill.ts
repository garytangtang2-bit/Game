import {
  Color, Euler, Group, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { COMBAT_CONST, type FighterId, type SkillHazard } from '../gameplay/combat/types';
import {
  buildCrystalGeometry, createFrostDecalMaterial, createIceCrystalMaterial, IceShardPool,
} from './GlacierShaders';
import type { SkillCastContext, SkillEffect } from './types';
import type { SparkParticlePool } from './VfxPools';

interface SpikeSlot {
  active: boolean;
  pos: Vector3;
  height: number;
  radius: number;
  quat: Quaternion;
  growAge: number;
  frostRadius: number;
}

interface GlacierWave {
  active: boolean;
  origin: Vector3;
  dir: Vector3;
  perp: Vector3;
  count: number;
  stepDist: number;
  spawned: number;
  spawnTimer: number;
  shatterTimer: number;
  prevSlicePos: Vector3;
  slotIndices: number[];
  ctx: SkillCastContext;
}

const MAX_SPIKES = 180;
const SPAWN_INTERVAL = 0.055;
const SHATTER_DELAY = 1.5;
const ICE_SPARK_COL = new Color(0.25, 1.15, 1.95);
const ICE_CORE_COL = new Color(1.45, 1.85, 2.15);

/**
 * 冰川突刺（冰元素，右手）：
 * 由腳下向瞄準方向每 0.06 秒爆出 1 支 2–5 m 巨型多面體冰柱（共 14 支、20 m），
 * 附地面冰霜貼花、細冰粒子與 destruction.slice 沿線破牆；1.5 秒後整排齊齊碎裂飛散淡出。
 */
export class GlacierSpikeSkill implements SkillEffect {
  readonly element = 'ice' as const;
  readonly group = new Group();
  private readonly spikeMesh: InstancedMesh;
  private readonly frostMesh: InstancedMesh;
  private readonly shardPool: IceShardPool;
  private readonly iceMat = createIceCrystalMaterial();
  private readonly frostMat = createFrostDecalMaterial();
  private readonly slots: SpikeSlot[] = [];
  private readonly waves: GlacierWave[] = [];
  /** 記錄各受擊目標上次被冰川突刺命中的模擬時間（防止連吃多支，每 0.3 秒最多受傷一次） */
  private readonly lastHitTime = new Map<FighterId, number>();
  private simTime = 0;
  private slotCursor = 0;

  private readonly mat = new Matrix4();
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);
  private readonly scale = new Vector3();
  private readonly euler = new Euler();
  private readonly frostQuat = new Quaternion();

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'glacierSpikeSkill';
    const crystalGeo = buildCrystalGeometry();
    this.spikeMesh = new InstancedMesh(crystalGeo, this.iceMat, MAX_SPIKES);
    this.spikeMesh.frustumCulled = false;
    this.spikeMesh.renderOrder = 4;

    const frostGeo = new PlaneGeometry(1, 1);
    frostGeo.rotateX(-Math.PI / 2);
    this.frostMesh = new InstancedMesh(frostGeo, this.frostMat, MAX_SPIKES);
    this.frostMesh.frustumCulled = false;
    this.frostMesh.renderOrder = 2;

    this.shardPool = new IceShardPool(this.iceMat);
    this.group.add(this.frostMesh, this.spikeMesh, this.shardPool.mesh);

    for (let i = 0; i < MAX_SPIKES; i++) {
      this.slots.push({
        active: false, pos: new Vector3(), height: 3, radius: 1,
        quat: new Quaternion(), growAge: 0, frostRadius: 2.5,
      });
      this.spikeMesh.setMatrixAt(i, this.zeroMat);
      this.frostMesh.setMatrixAt(i, this.zeroMat);
    }
    this.spikeMesh.instanceMatrix.needsUpdate = true;
    this.frostMesh.instanceMatrix.needsUpdate = true;
  }

  cast(ctx: SkillCastContext): void {
    // 由主角手部指向準星落點的水平方向延伸（過近時回退鏡頭前向）
    const dir = new Vector3(ctx.aim.point.x - ctx.handPos.x, 0, ctx.aim.point.z - ctx.handPos.z);
    if (dir.lengthSq() < 3.5 * 3.5) dir.copy(ctx.aim.flatDirection);
    else dir.normalize();

    const perp = new Vector3(-dir.z, 0, dir.x);
    const count = Math.max(4, Math.round(ctx.tuning.iceCount));
    const range = Math.max(6, ctx.tuning.iceRange);
    const origin = ctx.handPos.clone().addScaledVector(dir, 2.0);
    origin.y = sampleIslandHeight(origin.x, origin.z);

    this.waves.push({
      active: true,
      origin,
      dir,
      perp,
      count,
      stepDist: range / count,
      spawned: 0,
      spawnTimer: 0,
      shatterTimer: SHATTER_DELAY,
      prevSlicePos: origin.clone().setY(origin.y + 1.4),
      slotIndices: [],
      ctx,
    });
  }

  update(dt: number, elapsed: number): void {
    this.simTime += Math.max(0, dt);
    this.iceMat.uniforms['uTime']!.value = elapsed;
    this.shardPool.update(dt);
    let dirty = false;

    for (let w = this.waves.length - 1; w >= 0; w--) {
      const wave = this.waves[w]!;
      if (wave.spawned < wave.count) {
        wave.spawnTimer -= dt;
        while (wave.spawnTimer <= 0 && wave.spawned < wave.count) {
          this.spawnNextSpike(wave);
          wave.spawnTimer += SPAWN_INTERVAL;
          dirty = true;
        }
      } else {
        wave.shatterTimer -= dt;
        if (wave.shatterTimer <= 0) {
          this.shatterWave(wave);
          this.waves.splice(w, 1);
          dirty = true;
        }
      }
    }

    for (let i = 0; i < MAX_SPIKES; i++) {
      const s = this.slots[i]!;
      if (!s.active) continue;
      if (s.growAge < 0.22) {
        s.growAge = Math.min(0.22, s.growAge + dt);
        dirty = true;
      }
      const p = Math.min(1, s.growAge / 0.16);
      // 彈性爆出曲線：快速衝頂帶微回彈
      const ease = 1 - Math.pow(1 - p, 3);
      const h = s.height * (0.08 + ease * 0.92);
      this.scale.set(s.radius, h, s.radius);
      this.mat.compose(s.pos, s.quat, this.scale);
      this.spikeMesh.setMatrixAt(i, this.mat);

      const fp = Math.min(1, s.growAge / 0.22);
      const fr = s.frostRadius * (0.35 + fp * 0.65);
      this.scale.set(fr, 1, fr);
      const fPos = s.pos.clone().setY(s.pos.y + 0.06);
      this.mat.compose(fPos, this.frostQuat, this.scale);
      this.frostMesh.setMatrixAt(i, this.mat);
    }

    if (dirty) {
      this.spikeMesh.instanceMatrix.needsUpdate = true;
      this.frostMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private spawnNextSpike(wave: GlacierWave): void {
    const n = wave.spawned;
    const frac = n / Math.max(1, wave.count - 1);
    const sideJitter = (n % 2 === 0 ? 1 : -1) * (0.22 + Math.random() * 0.35);
    const baseX = wave.origin.x + wave.dir.x * (n + 0.5) * wave.stepDist + wave.perp.x * sideJitter;
    const baseZ = wave.origin.z + wave.dir.z * (n + 0.5) * wave.stepDist + wave.perp.z * sideJitter;
    const baseY = sampleIslandHeight(baseX, baseZ);

    // 近處主冰柱 ~2.5 m，隨距離遞增至 4.2–5.2 m；每個位置 2–3 支一簇形成連排冰晶牆
    const mainHeight = 2.5 + frac * 2.1 + Math.random() * 0.6;
    const clusterSize = n % 2 === 0 ? 3 : 2;
    const forwardYaw = Math.atan2(wave.dir.x, wave.dir.z);

    for (let c = 0; c < clusterSize; c++) {
      const idx = this.slotCursor;
      this.slotCursor = (this.slotCursor + 1) % MAX_SPIKES;
      const slot = this.slots[idx]!;
      const isMain = c === 0;
      const latSign = c === 1 ? -1 : 1;
      const latOff = isMain ? 0 : latSign * (0.45 + Math.random() * 0.45);
      const fwdOff = isMain ? 0 : (Math.random() - 0.5) * 0.55;
      const px = baseX + wave.perp.x * latOff + wave.dir.x * fwdOff;
      const pz = baseZ + wave.perp.z * latOff + wave.dir.z * fwdOff;
      const py = sampleIslandHeight(px, pz);

      slot.active = true;
      slot.pos.set(px, py - 0.2, pz);
      slot.height = isMain ? mainHeight : mainHeight * (0.56 + Math.random() * 0.28);
      slot.radius = isMain ? (1.05 + frac * 0.45 + Math.random() * 0.25) : (0.65 + Math.random() * 0.35);
      slot.frostRadius = isMain ? (2.6 + slot.radius * 1.2) : 0;
      slot.growAge = 0;

      // 主柱略向前傾，兩側副柱向外展開呈簇狀晶體
      this.euler.set(
        (isMain ? 0.12 : 0.22) + Math.random() * 0.14,
        forwardYaw + (Math.random() - 0.5) * 0.85,
        isMain ? (Math.random() - 0.5) * 0.16 : -latSign * (0.22 + Math.random() * 0.18),
        'YXZ',
      );
      slot.quat.setFromEuler(this.euler);
      wave.slotIndices.push(idx);
    }
    wave.spawned++;

    // 沿線切割建築（slice），將磚塊向上與向兩側轟開
    const currSlicePos = new Vector3(baseX, baseY + 1.5, baseZ);
    const broken = wave.ctx.destruction.slice(wave.prevSlicePos, currSlicePos, 2.8, 11.8);
    wave.prevSlicePos.copy(currSlicePos);
    if (broken > 0) {
      wave.ctx.onImpact(broken, Math.min(0.45, 0.16 + broken * 0.015), 0.28);
    }

    // 冰柱爆出命中敵方角色：同一目標每 0.3 秒最多受傷一次（一招最多約 700 傷害，防連吃 3 支）
    const hitR = COMBAT_CONST.iceHitRadius;
    for (const t of wave.ctx.targets) {
      if (!t.alive || t.id === wave.ctx.casterId) continue;
      const lastHit = this.lastHitTime.get(t.id) ?? -999;
      if (this.simTime - lastHit < COMBAT_CONST.iceHitCooldown) continue;
      const dx = t.position.x - baseX;
      const dz = t.position.z - baseZ;
      const rSum = hitR + t.radius;
      if (dx * dx + dz * dz > rSum * rSum) continue;
      if (t.position.y > baseY + mainHeight + 0.6 || t.position.y + t.height < baseY - 1.2) continue;

      this.lastHitTime.set(t.id, this.simTime);
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      wave.ctx.onDamage({
        targetId: t.id,
        attackerId: wave.ctx.casterId,
        amount: COMBAT_CONST.iceSpikeDamage,
        kind: 'ice',
        hitPos: t.position.clone().setY(t.position.y + 1.45),
        knockback: new Vector3(
          ((dx / dist) * 0.5 + wave.dir.x * 0.5) * COMBAT_CONST.iceKnockbackXZ,
          COMBAT_CONST.iceKnockbackY,
          ((dz / dist) * 0.5 + wave.dir.z * 0.5) * COMBAT_CONST.iceKnockbackXZ,
        ),
        slowSec: COMBAT_CONST.iceSlowSec,
      });
    }

    // 破土位置爆出藍白冰晶碎粒子
    for (let k = 0; k < 8; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.4 + Math.random() * 4.8;
      this.sparks.spawn(
        baseX, baseY + 0.35, baseZ,
        Math.cos(a) * spd, 3.0 + Math.random() * 4.8, Math.sin(a) * spd,
        k < 3 ? ICE_CORE_COL : ICE_SPARK_COL,
        0.24 + Math.random() * 0.24,
        0.42 + Math.random() * 0.32,
        12,
        0.6,
      );
    }
  }

  private shatterWave(wave: GlacierWave): void {
    for (const idx of wave.slotIndices) {
      const s = this.slots[idx]!;
      if (!s.active) continue;
      // 碎裂時大量爆出立體多面體冰碎與藍白閃光粒子
      const shardCount = s.frostRadius > 0 ? 7 : 4;
      for (let k = 0; k < shardCount; k++) this.shardPool.spawn(s.pos, s.height);
      const flashCount = s.frostRadius > 0 ? 8 : 4;
      for (let k = 0; k < flashCount; k++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 3.5 + Math.random() * 6.5;
        this.sparks.spawn(
          s.pos.x + (Math.random() - 0.5) * 0.6,
          s.pos.y + Math.random() * s.height * 0.85,
          s.pos.z + (Math.random() - 0.5) * 0.6,
          Math.cos(a) * spd, 2.2 + Math.random() * 5.2, Math.sin(a) * spd,
          k % 2 === 0 ? ICE_CORE_COL : ICE_SPARK_COL,
          0.32 + Math.random() * 0.35,
          0.45 + Math.random() * 0.4,
          8.5,
          0.75,
        );
      }
      s.active = false;
      this.spikeMesh.setMatrixAt(idx, this.zeroMat);
      this.frostMesh.setMatrixAt(idx, this.zeroMat);
    }
    wave.ctx.onImpact(0, 0.28, 0.32);
  }

  /** 收集正在推進中的冰川突刺波次作為 AI 閃避威脅 */
  collectHazards(out: SkillHazard[]): void {
    for (const w of this.waves) {
      if (!w.active || w.spawned >= w.count) continue;
      const frontDist = w.spawned * w.stepDist;
      const frontPos = w.origin.clone().addScaledVector(w.dir, frontDist);
      out.push({
        casterId: w.ctx.casterId,
        kind: 'ice',
        pos: frontPos,
        dir: w.dir,
        radius: COMBAT_CONST.iceHitRadius + 0.8,
        remainingRange: Math.max(0, (w.count - w.spawned) * w.stepDist),
      });
    }
  }

  /** 預熱冰柱、冰霜貼花與飛散冰片池（不觸發物理切割與傷害） */
  warmup(anchor: Vector3): void {
    const s = this.slots[0];
    if (s) {
      s.active = true;
      s.pos.copy(anchor);
      s.height = 2.6;
      s.radius = 0.8;
      s.growAge = 0.16;
      s.frostRadius = 2.2;
      this.scale.set(s.radius, s.height, s.radius);
      this.mat.compose(s.pos, s.quat, this.scale);
      this.spikeMesh.setMatrixAt(0, this.mat);
      this.scale.set(s.frostRadius * 2, 1, s.frostRadius * 2);
      this.mat.compose(s.pos, this.frostQuat, this.scale);
      this.frostMesh.setMatrixAt(0, this.mat);
      this.spikeMesh.instanceMatrix.needsUpdate = true;
      this.frostMesh.instanceMatrix.needsUpdate = true;
    }
    for (let k = 0; k < 4; k++) this.shardPool.spawn(anchor, 2.2);
    this.shardPool.update(0.02);
  }

  reset(): void {
    this.waves.length = 0;
    this.lastHitTime.clear();
    this.simTime = 0;
    for (let i = 0; i < MAX_SPIKES; i++) {
      this.slots[i]!.active = false;
      this.spikeMesh.setMatrixAt(i, this.zeroMat);
      this.frostMesh.setMatrixAt(i, this.zeroMat);
    }
    this.spikeMesh.instanceMatrix.needsUpdate = true;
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
