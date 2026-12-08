import {
  Color, Euler, Group, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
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

const MAX_SPIKES = 64;
const SPAWN_INTERVAL = 0.06;
const SHATTER_DELAY = 1.5;
const ICE_SPARK_COL = new Color(1.1, 2.1, 2.8);
const ICE_CORE_COL = new Color(2.2, 2.6, 2.9);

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
    const dir = ctx.aim.flatDirection.clone();
    const perp = new Vector3(-dir.z, 0, dir.x);
    const count = Math.max(4, Math.round(ctx.tuning.iceCount));
    const range = Math.max(6, ctx.tuning.iceRange);
    const origin = ctx.casterPos.clone().addScaledVector(dir, 1.4);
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
    const idx = this.slotCursor;
    this.slotCursor = (this.slotCursor + 1) % MAX_SPIKES;
    const slot = this.slots[idx]!;
    const n = wave.spawned;
    const frac = n / Math.max(1, wave.count - 1);
    const sideJitter = (n % 2 === 0 ? 1 : -1) * (0.28 + Math.random() * 0.45);
    const px = wave.origin.x + wave.dir.x * (n + 0.5) * wave.stepDist + wave.perp.x * sideJitter;
    const pz = wave.origin.z + wave.dir.z * (n + 0.5) * wave.stepDist + wave.perp.z * sideJitter;
    const py = sampleIslandHeight(px, pz);

    slot.active = true;
    slot.pos.set(px, py - 0.15, pz);
    // 前矮後高再到頂峰（2.0–5.0 m），配合隨機大小
    slot.height = 2.0 + Math.sin(frac * Math.PI * 0.85 + 0.2) * 2.1 + Math.random() * 0.9;
    slot.radius = 0.85 + Math.random() * 0.75;
    slot.frostRadius = 2.2 + slot.radius * 1.15;
    slot.growAge = 0;

    // 沿前進方向略前傾並帶隨機偏斜
    const forwardYaw = Math.atan2(wave.dir.x, wave.dir.z);
    this.euler.set(
      0.14 + Math.random() * 0.16,
      forwardYaw + (Math.random() - 0.5) * 0.7,
      (Math.random() - 0.5) * 0.24,
      'YXZ',
    );
    slot.quat.setFromEuler(this.euler);
    wave.slotIndices.push(idx);
    wave.spawned++;

    // 沿線切割建築（slice），將磚塊向上與向兩側轟開
    const currSlicePos = new Vector3(px, py + 1.5, pz);
    const broken = wave.ctx.destruction.slice(wave.prevSlicePos, currSlicePos, 2.6, 11.8);
    wave.prevSlicePos.copy(currSlicePos);
    if (broken > 0) {
      wave.ctx.onImpact(broken, Math.min(0.45, 0.16 + broken * 0.015), 0.42);
    }

    // 接觸位置爆出細冰碎粒子
    for (let k = 0; k < 6; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.2 + Math.random() * 4.5;
      this.sparks.spawn(
        px, py + 0.35, pz,
        Math.cos(a) * spd, 2.8 + Math.random() * 4.5, Math.sin(a) * spd,
        k < 2 ? ICE_CORE_COL : ICE_SPARK_COL,
        0.24 + Math.random() * 0.22,
        0.4 + Math.random() * 0.3,
        12,
        0.6,
      );
    }
  }

  private shatterWave(wave: GlacierWave): void {
    for (const idx of wave.slotIndices) {
      const s = this.slots[idx]!;
      if (!s.active) continue;
      for (let k = 0; k < 5; k++) this.shardPool.spawn(s.pos, s.height);
      for (let k = 0; k < 4; k++) {
        const a = Math.random() * Math.PI * 2;
        this.sparks.spawn(
          s.pos.x, s.pos.y + s.height * 0.5, s.pos.z,
          Math.cos(a) * 5, 2 + Math.random() * 4, Math.sin(a) * 5,
          ICE_CORE_COL, 0.3, 0.45, 9, 0.8,
        );
      }
      s.active = false;
      this.spikeMesh.setMatrixAt(idx, this.zeroMat);
      this.frostMesh.setMatrixAt(idx, this.zeroMat);
    }
    wave.ctx.onImpact(0, 0.24, 0.38);
  }

  reset(): void {
    this.waves.length = 0;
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
