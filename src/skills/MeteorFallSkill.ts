import { Color, Group, Mesh, Quaternion, type ShaderMaterial, Vector3 } from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import {
  buildMeteorRockGeometry, buildMeteorTailGeometry, createMeteorRockMaterial,
  createMeteorTailMaterial,
} from './MeteorShaders';
import {
  createMeteorCirclePool, createMeteorCraterPool, createMeteorShockwavePool,
  type MeteorFlatPool, MeteorRockDebrisPool, MeteorSmokePool,
} from './MeteorVfxPools';
import type { SkillCastContext, SkillEffect } from './types';
import type { SparkParticlePool } from './VfxPools';

const MAX_ACTIVE = 3;
const TELEGRAPH_SEC = 1.2;
const FALL_SEC = 0.62;
const CIRCLE_DIAMETER = 12.0; // 半徑 6 m
const CRATER_SEC = 5.0;
const UP = new Vector3(0, 1, 0);

const FIRE_HOT = new Color(2.6, 1.85, 0.55);
const FIRE_ORANGE = new Color(2.1, 0.62, 0.08);
const SMOKE_DARK = new Color(0.16, 0.12, 0.14);
const SMOKE_WARM = new Color(0.34, 0.20, 0.14);

interface MeteorInstance {
  active: boolean;
  impacted: boolean;
  age: number;
  root: Group;
  rockMesh: Mesh;
  tailMesh: Mesh;
  tailMat: ShaderMaterial;
  startPos: Vector3;
  targetPos: Vector3;
  fallDir: Vector3;
  tailQuat: Quaternion;
  trailTimer: number;
  emberTimer: number;
  ctx: SkillCastContext | null;
}

/**
 * 隕石墜落（土元素，左右手皆可裝備）：
 * 出手時目標點上空出現半徑 6 m 金橙色旋轉巨型法陣；1.2 秒後直徑 3 m 熔岩裂紋燃燒巨岩由高空斜落並拖火尾與濃煙；
 * 撞地觸發半徑 7 m 大招爆破、擴散衝擊波、5 秒焦黑熔岩裂紋大坑、大量飛濺碎石、重震與 0.3 秒慢動作。
 */
export class MeteorFallSkill implements SkillEffect {
  readonly element = 'earth' as const;
  readonly group = new Group();
  private readonly pool: MeteorInstance[] = [];
  private readonly rockGeo = buildMeteorRockGeometry();
  private readonly tailGeo = buildMeteorTailGeometry();
  private readonly rockMat = createMeteorRockMaterial();
  private readonly circles: MeteorFlatPool = createMeteorCirclePool();
  private readonly shockwaves: MeteorFlatPool = createMeteorShockwavePool();
  private readonly craters: MeteorFlatPool = createMeteorCraterPool();
  private readonly rocks = new MeteorRockDebrisPool();
  private readonly smoke = new MeteorSmokePool(220);
  private cursor = 0;

  private readonly tmpPos = new Vector3();
  private readonly tmpBack = new Vector3();

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'meteorFallSkill';
    this.group.add(
      this.craters.mesh,
      this.circles.mesh,
      this.shockwaves.mesh,
      this.rocks.mesh,
      this.smoke.points,
    );

    for (let i = 0; i < MAX_ACTIVE; i++) {
      const root = new Group();
      root.visible = false;
      const rockMesh = new Mesh(this.rockGeo, this.rockMat);
      rockMesh.frustumCulled = false;
      rockMesh.castShadow = true;
      rockMesh.renderOrder = 5;

      const tailMat = createMeteorTailMaterial();
      const tailMesh = new Mesh(this.tailGeo, tailMat);
      tailMesh.frustumCulled = false;
      tailMesh.renderOrder = 6;

      root.add(rockMesh, tailMesh);
      this.group.add(root);

      this.pool.push({
        active: false, impacted: false, age: 0, root, rockMesh, tailMesh, tailMat,
        startPos: new Vector3(), targetPos: new Vector3(), fallDir: new Vector3(0, -1, 0),
        tailQuat: new Quaternion(), trailTimer: 0, emberTimer: 0, ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;

    const range = Math.max(10, ctx.tuning.earthRange);
    const dir = new Vector3(ctx.aim.point.x - ctx.casterPos.x, 0, ctx.aim.point.z - ctx.casterPos.z);
    let dist = dir.length();
    if (dist < 4.5) {
      dir.copy(ctx.aim.flatDirection);
      dist = Math.min(range, 18);
    } else {
      dir.divideScalar(dist);
      dist = Math.min(range, dist);
    }
    const tx = ctx.casterPos.x + dir.x * dist;
    const tz = ctx.casterPos.z + dir.z * dist;
    const ty = sampleIslandHeight(tx, tz);

    inst.active = true;
    inst.impacted = false;
    inst.age = 0;
    inst.trailTimer = 0;
    inst.emberTimer = 0;
    inst.ctx = ctx;
    inst.targetPos.set(tx, ty, tz);

    // 由目標點高空斜向後方偏側（高度 +30 m、水平偏移 ~14 m）俯衝砸落
    const side = new Vector3(-dir.z, 0, dir.x);
    const sideBias = ctx.hand === 'left' ? -5.5 : 5.5;
    inst.startPos.set(
      tx - dir.x * 12.5 + side.x * sideBias,
      ty + 30.0,
      tz - dir.z * 12.5 + side.z * sideBias,
    );
    inst.fallDir.copy(inst.targetPos).sub(inst.startPos).normalize();
    // 火焰尾巴沿 -fallDir 朝高空斜向拖長
    this.tmpBack.copy(inst.fallDir).negate();
    inst.tailQuat.setFromUnitVectors(UP, this.tmpBack);
    inst.tailMesh.quaternion.copy(inst.tailQuat);
    inst.root.visible = false;

    // 目標點上空出現半徑 6 m（直徑 12 m）金橙色巨型旋轉法陣＋地面預警環
    this.circles.spawn(tx, ty + 5.6, tz, CIRCLE_DIAMETER * 0.72, CIRCLE_DIAMETER, TELEGRAPH_SEC + FALL_SEC, 1.35, 0.85);
    this.circles.spawn(tx, ty + 0.14, tz, CIRCLE_DIAMETER * 0.86, CIRCLE_DIAMETER, TELEGRAPH_SEC + FALL_SEC, -0.95, 0.9);
  }

  update(dt: number, elapsed: number): void {
    this.rockMat.uniforms['uTime']!.value = elapsed;
    this.circles.update(dt, elapsed);
    this.shockwaves.update(dt, elapsed);
    this.craters.update(dt, elapsed);
    this.rocks.update(dt);
    this.smoke.update(dt);

    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;

      // 1) 前 1.2 秒預警：法陣高速旋轉聚能，地面冒出金橙餘燼
      if (inst.age < TELEGRAPH_SEC) {
        inst.emberTimer -= dt;
        if (inst.emberTimer <= 0) {
          inst.emberTimer = 0.045;
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * 5.6;
          this.sparks.spawn(
            inst.targetPos.x + Math.cos(a) * r,
            inst.targetPos.y + 0.25,
            inst.targetPos.z + Math.sin(a) * r,
            (Math.random() - 0.5) * 1.4, 3.6 + Math.random() * 4.5, (Math.random() - 0.5) * 1.4,
            Math.random() < 0.45 ? FIRE_HOT : FIRE_ORANGE,
            0.26 + Math.random() * 0.26, 0.55 + Math.random() * 0.35, -0.6, 0.7,
          );
        }
        continue;
      }

      // 2) 1.2 秒後直徑 3 m 燃燒隕石由高空斜落
      const fallAge = inst.age - TELEGRAPH_SEC;
      const p = Math.min(1, fallAge / FALL_SEC);
      const ease = p * 0.58 + p * p * 0.42;

      inst.root.visible = true;
      this.tmpPos.lerpVectors(inst.startPos, inst.targetPos, ease);
      this.tmpPos.y += 1.25 * (1 - p);
      inst.root.position.copy(this.tmpPos);
      inst.rockMesh.rotation.x += dt * 3.4;
      inst.rockMesh.rotation.y += dt * 2.6;
      inst.tailMat.uniforms['uTime']!.value = elapsed;
      inst.tailMat.uniforms['uOpacity']!.value = 0.95;

      inst.trailTimer -= dt;
      if (inst.trailTimer <= 0) {
        inst.trailTimer = 0.018;
        this.emitMeteorTrail(this.tmpPos, inst.fallDir);
      }

      // 3) 觸地引爆
      if (!inst.impacted && p >= 1) {
        inst.impacted = true;
        inst.active = false;
        inst.root.visible = false;
        this.triggerImpact(inst);
      }
    }
  }

  private emitMeteorTrail(pos: Vector3, fallDir: Vector3): void {
    // 沿隕石後方持續拖出火焰餘燼與濃煙團
    for (let k = 0; k < 5; k++) {
      const back = 0.8 + Math.random() * 2.8;
      this.sparks.spawn(
        pos.x - fallDir.x * back + (Math.random() - 0.5) * 1.8,
        pos.y - fallDir.y * back + (Math.random() - 0.5) * 1.8,
        pos.z - fallDir.z * back + (Math.random() - 0.5) * 1.8,
        -fallDir.x * 4.5 + (Math.random() - 0.5) * 4.0,
        -fallDir.y * 4.5 + 1.5 + Math.random() * 2.5,
        -fallDir.z * 4.5 + (Math.random() - 0.5) * 4.0,
        k < 2 ? FIRE_HOT : FIRE_ORANGE,
        0.34 + Math.random() * 0.42, 0.42 + Math.random() * 0.32, 1.5, 1.0,
      );
    }
    for (let s = 0; s < 2; s++) {
      const back = 2.0 + Math.random() * 3.8;
      this.smoke.spawn(
        pos.x - fallDir.x * back + (Math.random() - 0.5) * 2.0,
        pos.y - fallDir.y * back + (Math.random() - 0.5) * 2.0,
        pos.z - fallDir.z * back + (Math.random() - 0.5) * 2.0,
        (Math.random() - 0.5) * 2.8, 1.2 + Math.random() * 2.0, (Math.random() - 0.5) * 2.8,
        s === 0 ? SMOKE_DARK : SMOKE_WARM,
        1.45 + Math.random() * 1.15, 0.85 + Math.random() * 0.55,
      );
    }
  }

  /** 撞地大招級爆破：半徑 7 m 炸建築、衝擊波光環、5 秒焦黑熔岩裂紋坑、碎石飛起、大震＋0.3 秒慢動作 */
  private triggerImpact(inst: MeteorInstance): void {
    const ctx = inst.ctx;
    if (!ctx) return;
    const hit = inst.targetPos;
    const preset = EXPLOSION_PRESETS.ultimate;
    const broken = ctx.destruction.explode(hit, preset.radius, 13.0, 0.45);

    this.shockwaves.spawn(hit.x, hit.y + 0.28, hit.z, 3.2, 22.5, 0.58, 0.4, 1.35);
    this.craters.spawn(hit.x, hit.y + 0.08, hit.z, 12.2, 13.8, CRATER_SEC, 0, 1.05);
    this.rocks.spawnBurst(hit, 48);

    // 撞擊火浪火星＋濃煙擴散
    for (let k = 0; k < 56; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 5.5 + Math.random() * 14.0;
      this.sparks.spawn(
        hit.x + Math.cos(a) * (Math.random() * 2.2),
        hit.y + 0.4 + Math.random() * 1.2,
        hit.z + Math.sin(a) * (Math.random() * 2.2),
        Math.cos(a) * spd, 4.2 + Math.random() * 10.5, Math.sin(a) * spd,
        k % 3 === 0 ? FIRE_HOT : FIRE_ORANGE,
        0.34 + Math.random() * 0.48, 0.55 + Math.random() * 0.55, 11.0, 0.75,
      );
    }
    for (let s = 0; s < 22; s++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 3.2 + Math.random() * 7.8;
      this.smoke.spawn(
        hit.x + Math.cos(a) * (1.2 + Math.random() * 3.0),
        hit.y + 0.5 + Math.random() * 1.2,
        hit.z + Math.sin(a) * (1.2 + Math.random() * 3.0),
        Math.cos(a) * spd, 2.4 + Math.random() * 4.5, Math.sin(a) * spd,
        s % 2 === 0 ? SMOKE_DARK : SMOKE_WARM,
        2.1 + Math.random() * 1.6, 1.45 + Math.random() * 0.95,
      );
    }

    // 傷害判定：中心 1200，線性遞減至半徑 7 m 邊緣 300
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

    // 鏡頭大震＋0.3 秒慢動作＋暖橙衝擊閃
    ctx.onScreenFlash?.(0.46, 'earth');
    ctx.onSlowMo?.(0.3, 0.30);
    ctx.onImpact(broken, 0.88, 0.54);
  }

  /** 收集預警法陣與墜落中隕石作為 AI 閃避威脅 */
  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || inst.impacted || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId,
        kind: 'earth',
        pos: inst.targetPos,
        dir: inst.fallDir,
        radius: COMBAT_CONST.meteorBlastRadius + 0.5,
        remainingRange: 2.0,
      });
    }
  }

  reset(): void {
    for (const inst of this.pool) {
      inst.active = false;
      inst.root.visible = false;
    }
    this.circles.reset();
    this.shockwaves.reset();
    this.craters.reset();
    this.rocks.reset();
    this.smoke.reset();
  }

  dispose(): void {
    this.rockGeo.dispose();
    this.tailGeo.dispose();
    this.rockMat.dispose();
    this.circles.dispose();
    this.shockwaves.dispose();
    this.craters.dispose();
    this.rocks.dispose();
    this.smoke.dispose();
    for (const inst of this.pool) inst.tailMat.dispose();
  }
}
