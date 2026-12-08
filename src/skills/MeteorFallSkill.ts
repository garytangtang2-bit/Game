import {
  Color, Group, Mesh, PlaneGeometry, Quaternion, type ShaderMaterial, Vector3,
} from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import {
  MeteorFireballPool, MeteorMushroomPool, MeteorWarningPool,
} from './MeteorBlastPools';
import {
  buildMeteorRockGeometry, buildMeteorTailCoreGeometry, buildMeteorTailGeometry,
  createMeteorHeatHaloMaterial, createMeteorRockMaterial, createMeteorTailMaterial,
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
const CIRCLE_DIAMETER = 14.0; // 半徑 7 m（貼合爆區）
const CRATER_SEC = 5.0;
const UP = new Vector3(0, 1, 0);
const DEFAULT_CAM = new Vector3(0, 6, 16);

const FIRE_HOT = new Color(3.1, 2.35, 0.78);
const FIRE_ORANGE = new Color(2.35, 0.72, 0.08);
const SMOKE_DARK = new Color(0.14, 0.10, 0.13);
const SMOKE_WARM = new Color(0.36, 0.21, 0.14);
const DUST_TAN = new Color(0.48, 0.34, 0.24);

interface MeteorInstance {
  active: boolean;
  impacted: boolean;
  age: number;
  root: Group;
  rockMesh: Mesh;
  tailOuterMesh: Mesh;
  tailCoreMesh: Mesh;
  heatHaloMesh: Mesh;
  tailOuterMat: ShaderMaterial;
  tailCoreMat: ShaderMaterial;
  heatHaloMat: ShaderMaterial;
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
 * - 上空巨型金橙法陣＋地面 14 m 紅色預警圈（倒數收斂環提示雙方閃避）；
 * - 1.2 秒後直徑 5.6 m 熔岩裂紋巨岩斜落，附帶 21 m 雙層橙黃白火焰尾、濃煙軌跡與熱扭曲 Billboard 光暈；
 * - 撞地觸發 9.6 m 半徑橙黃火球（0.62 s）、14.5 m 半徑衝擊波與塵土、15 m 蘑菇雲（3 s 散）、
 *   64 塊發光碎石、16.8 m 焦黑熔岩大坑、全畫面暖色閃光、重震與 0.3 秒慢動作（數值不變）。
 */
export class MeteorFallSkill implements SkillEffect {
  readonly element = 'earth' as const;
  readonly group = new Group();
  private readonly pool: MeteorInstance[] = [];
  private readonly rockGeo = buildMeteorRockGeometry();
  private readonly tailOuterGeo = buildMeteorTailGeometry();
  private readonly tailCoreGeo = buildMeteorTailCoreGeometry();
  private readonly heatHaloGeo = new PlaneGeometry(11.5, 11.5);
  private readonly rockMat = createMeteorRockMaterial();
  private readonly circles: MeteorFlatPool = createMeteorCirclePool();
  private readonly warnings = new MeteorWarningPool();
  private readonly shockwaves: MeteorFlatPool = createMeteorShockwavePool();
  private readonly craters: MeteorFlatPool = createMeteorCraterPool();
  private readonly fireballs = new MeteorFireballPool();
  private readonly mushrooms = new MeteorMushroomPool();
  private readonly rocks = new MeteorRockDebrisPool();
  private readonly smoke = new MeteorSmokePool(360);
  private cursor = 0;

  private readonly tmpPos = new Vector3();
  private readonly tmpBack = new Vector3();
  private readonly tmpCastDir = new Vector3();
  private readonly tmpCastSide = new Vector3();

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'meteorFallSkill';
    this.group.add(
      this.craters.mesh,
      this.warnings.mesh,
      this.circles.mesh,
      this.shockwaves.mesh,
      this.mushrooms.mesh,
      this.fireballs.group,
      this.rocks.mesh,
      this.smoke.points,
    );

    for (let i = 0; i < MAX_ACTIVE; i++) {
      const root = new Group();
      root.visible = false;
      const rockMesh = new Mesh(this.rockGeo, this.rockMat);
      rockMesh.frustumCulled = false;
      rockMesh.castShadow = true;
      rockMesh.renderOrder = 6;

      const tailOuterMat = createMeteorTailMaterial(false);
      const tailOuterMesh = new Mesh(this.tailOuterGeo, tailOuterMat);
      tailOuterMesh.frustumCulled = false;
      tailOuterMesh.renderOrder = 5;

      const tailCoreMat = createMeteorTailMaterial(true);
      const tailCoreMesh = new Mesh(this.tailCoreGeo, tailCoreMat);
      tailCoreMesh.frustumCulled = false;
      tailCoreMesh.renderOrder = 7;

      const heatHaloMat = createMeteorHeatHaloMaterial();
      const heatHaloMesh = new Mesh(this.heatHaloGeo, heatHaloMat);
      heatHaloMesh.frustumCulled = false;
      heatHaloMesh.renderOrder = 8;

      root.add(tailOuterMesh, rockMesh, tailCoreMesh, heatHaloMesh);
      this.group.add(root);

      this.pool.push({
        active: false, impacted: false, age: 0, root, rockMesh,
        tailOuterMesh, tailCoreMesh, heatHaloMesh, tailOuterMat, tailCoreMat, heatHaloMat,
        startPos: new Vector3(), targetPos: new Vector3(), fallDir: new Vector3(0, -1, 0),
        tailQuat: new Quaternion(), trailTimer: 0, emberTimer: 0, ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;

    const range = Math.max(10, ctx.tuning.earthRange);
    this.tmpCastDir.set(ctx.aim.point.x - ctx.casterPos.x, 0, ctx.aim.point.z - ctx.casterPos.z);
    let dist = this.tmpCastDir.length();
    if (dist < 4.5) {
      this.tmpCastDir.copy(ctx.aim.flatDirection);
      dist = Math.min(range, 15);
    } else {
      this.tmpCastDir.divideScalar(dist);
      dist = Math.min(range, dist);
    }
    const tx = ctx.casterPos.x + this.tmpCastDir.x * dist;
    const tz = ctx.casterPos.z + this.tmpCastDir.z * dist;
    const ty = sampleIslandHeight(tx, tz);

    inst.active = true;
    inst.impacted = false;
    inst.age = 0;
    inst.trailTimer = 0;
    inst.emberTimer = 0;
    inst.ctx = ctx;
    inst.targetPos.set(tx, ty, tz);

    // 由高空斜向砸落（高 +32 m、斜距 ~14 m），令 21 m 闊大火焰尾清楚貫穿畫面
    this.tmpCastSide.set(-this.tmpCastDir.z, 0, this.tmpCastDir.x);
    const sideBias = ctx.hand === 'left' ? -6.0 : 6.0;
    inst.startPos.set(
      tx - this.tmpCastDir.x * 12.0 + this.tmpCastSide.x * sideBias,
      ty + 32.0,
      tz - this.tmpCastDir.z * 12.0 + this.tmpCastSide.z * sideBias,
    );
    inst.fallDir.copy(inst.targetPos).sub(inst.startPos).normalize();
    this.tmpBack.copy(inst.fallDir).negate();
    inst.tailQuat.setFromUnitVectors(UP, this.tmpBack);
    inst.tailOuterMesh.quaternion.copy(inst.tailQuat);
    inst.tailCoreMesh.quaternion.copy(inst.tailQuat);
    inst.root.visible = false;

    const totalTelegraph = TELEGRAPH_SEC + FALL_SEC;
    // 上空金橙巨型法陣（高 +6.2 m 完整收入過肩鏡頭視錐）＋地面明確紅色預警圈（直徑 14 m 貼合 7 m 爆區供閃避）
    this.circles.spawn(tx, ty + 6.2, tz, CIRCLE_DIAMETER * 0.72, CIRCLE_DIAMETER, totalTelegraph, 1.4, 0.88);
    this.warnings.spawn(tx, ty + 0.16, tz, CIRCLE_DIAMETER, totalTelegraph);
  }

  update(dt: number, elapsed: number, cameraPos?: Vector3): void {
    const cam = cameraPos ?? DEFAULT_CAM;
    this.rockMat.uniforms['uTime']!.value = elapsed;
    this.circles.update(dt, elapsed);
    this.warnings.update(dt, elapsed);
    this.shockwaves.update(dt, elapsed);
    this.craters.update(dt, elapsed);
    this.fireballs.update(dt, elapsed);
    this.mushrooms.update(dt, elapsed);
    this.rocks.update(dt);
    this.smoke.update(dt);

    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;

      // 1) 前 1.2 秒預警：上空法陣高速旋轉、地面紅圈倒數收斂並升起熾熱火星
      if (inst.age < TELEGRAPH_SEC) {
        inst.emberTimer -= dt;
        if (inst.emberTimer <= 0) {
          inst.emberTimer = 0.036;
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * 6.5;
          this.sparks.spawn(
            inst.targetPos.x + Math.cos(a) * r,
            inst.targetPos.y + 0.28,
            inst.targetPos.z + Math.sin(a) * r,
            (Math.random() - 0.5) * 1.6, 4.2 + Math.random() * 5.2, (Math.random() - 0.5) * 1.6,
            Math.random() < 0.45 ? FIRE_HOT : FIRE_ORANGE,
            0.30 + Math.random() * 0.30, 0.55 + Math.random() * 0.40, -0.8, 0.7,
          );
        }
        continue;
      }

      // 2) 1.2 秒後 5.6 m 巨型燃燒隕石斜落，拖出 21 m 火焰尾、濃煙與熱扭曲光暈
      const fallAge = inst.age - TELEGRAPH_SEC;
      const p = Math.min(1, fallAge / FALL_SEC);
      const ease = p * 0.54 + p * p * 0.46;

      inst.root.visible = true;
      this.tmpPos.lerpVectors(inst.startPos, inst.targetPos, ease);
      this.tmpPos.y += 2.2 * (1 - p);
      inst.root.position.copy(this.tmpPos);
      inst.rockMesh.rotation.x += dt * 3.0;
      inst.rockMesh.rotation.y += dt * 2.4;
      inst.tailOuterMat.uniforms['uTime']!.value = elapsed;
      inst.tailOuterMat.uniforms['uOpacity']!.value = 0.96;
      inst.tailCoreMat.uniforms['uTime']!.value = elapsed;
      inst.tailCoreMat.uniforms['uOpacity']!.value = 0.92;
      inst.heatHaloMat.uniforms['uTime']!.value = elapsed;
      inst.heatHaloMat.uniforms['uOpacity']!.value = 0.95;
      // 熱扭曲光暈 Billboard 始終面向鏡頭
      inst.heatHaloMesh.lookAt(cam);

      inst.trailTimer -= dt;
      if (inst.trailTimer <= 0) {
        inst.trailTimer = 0.016;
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
    // 沿 21 m 尾焰持續撒落大量熾熱火星與濃密黑橙煙團
    for (let k = 0; k < 7; k++) {
      const back = 1.2 + Math.random() * 5.2;
      this.sparks.spawn(
        pos.x - fallDir.x * back + (Math.random() - 0.5) * 3.4,
        pos.y - fallDir.y * back + (Math.random() - 0.5) * 3.4,
        pos.z - fallDir.z * back + (Math.random() - 0.5) * 3.4,
        -fallDir.x * 5.2 + (Math.random() - 0.5) * 5.2,
        -fallDir.y * 5.2 + 1.8 + Math.random() * 3.0,
        -fallDir.z * 5.2 + (Math.random() - 0.5) * 5.2,
        k < 3 ? FIRE_HOT : FIRE_ORANGE,
        0.42 + Math.random() * 0.50, 0.45 + Math.random() * 0.38, 1.5, 0.95,
      );
    }
    for (let s = 0; s < 4; s++) {
      const back = 2.8 + Math.random() * 7.5;
      this.smoke.spawn(
        pos.x - fallDir.x * back + (Math.random() - 0.5) * 3.4,
        pos.y - fallDir.y * back + (Math.random() - 0.5) * 3.4,
        pos.z - fallDir.z * back + (Math.random() - 0.5) * 3.4,
        (Math.random() - 0.5) * 3.4, 1.6 + Math.random() * 2.6, (Math.random() - 0.5) * 3.4,
        s % 2 === 0 ? SMOKE_DARK : SMOKE_WARM,
        2.6 + Math.random() * 2.0, 1.05 + Math.random() * 0.70,
      );
    }
  }

  /** 撞地大招級爆破：9.6 m 半球火球、14.5 m 半徑衝擊波＋塵土、15 m 蘑菇雲、發光碎石與 16.8 m 焦坑（數值不變） */
  private triggerImpact(inst: MeteorInstance): void {
    const ctx = inst.ctx;
    if (!ctx) return;
    const hit = inst.targetPos;
    const preset = EXPLOSION_PRESETS.ultimate;
    const broken = ctx.destruction.explode(hit, preset.radius, 13.0, 0.45);

    this.fireballs.spawn(hit.x, hit.y, hit.z, 9.6, 0.62);
    this.shockwaves.spawn(hit.x, hit.y + 0.30, hit.z, 4.0, 29.0, 0.68, 0.5, 1.25);
    this.mushrooms.spawn(hit.x, hit.y, hit.z, 15.0, 3.0);
    this.craters.spawn(hit.x, hit.y + 0.09, hit.z, 15.0, 16.8, CRATER_SEC, 0, 1.05);
    this.rocks.spawnBurst(hit, 64);

    // 大量飛濺熾熱火星
    for (let k = 0; k < 92; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 6.5 + Math.random() * 16.5;
      this.sparks.spawn(
        hit.x + Math.cos(a) * (Math.random() * 3.0),
        hit.y + 0.5 + Math.random() * 1.8,
        hit.z + Math.sin(a) * (Math.random() * 3.0),
        Math.cos(a) * spd, 5.2 + Math.random() * 13.5, Math.sin(a) * spd,
        k % 3 === 0 ? FIRE_HOT : FIRE_ORANGE,
        0.42 + Math.random() * 0.56, 0.60 + Math.random() * 0.65, 11.5, 0.72,
      );
    }
    // 地面衝擊波塵土環（向 14 m 外橫掃）＋蘑菇雲周圍翻捲濃煙
    for (let s = 0; s < 36; s++) {
      const a = (s / 36) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
      const isDust = s < 22;
      const spd = isDust ? 10.5 + Math.random() * 9.5 : 2.2 + Math.random() * 4.8;
      this.smoke.spawn(
        hit.x + Math.cos(a) * (isDust ? 2.4 + Math.random() * 2.0 : Math.random() * 3.2),
        hit.y + (isDust ? 0.6 + Math.random() * 0.8 : 2.2 + Math.random() * 4.5),
        hit.z + Math.sin(a) * (isDust ? 2.4 + Math.random() * 2.0 : Math.random() * 3.2),
        Math.cos(a) * spd, isDust ? 1.4 + Math.random() * 2.2 : 5.5 + Math.random() * 5.8, Math.sin(a) * spd,
        isDust ? DUST_TAN : (s % 2 === 0 ? SMOKE_DARK : SMOKE_WARM),
        isDust ? 3.2 + Math.random() * 2.0 : 3.8 + Math.random() * 2.4,
        isDust ? 1.4 + Math.random() * 0.8 : 2.2 + Math.random() * 1.0,
      );
    }

    // 傷害判定：完全維持原平衡數值（中心 1200、邊緣 300、半徑 7 m）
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

    // 全畫面暖色閃光＋鏡頭重震＋0.3 秒慢動作＋強 Bloom 閃
    ctx.onScreenFlash?.(0.74, 'earth');
    ctx.onSlowMo?.(0.3, 0.28);
    ctx.onImpact(broken, 0.96, 0.82);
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
    this.warnings.reset();
    this.shockwaves.reset();
    this.craters.reset();
    this.fireballs.reset();
    this.mushrooms.reset();
    this.rocks.reset();
    this.smoke.reset();
  }

  dispose(): void {
    this.rockGeo.dispose();
    this.tailOuterGeo.dispose();
    this.tailCoreGeo.dispose();
    this.heatHaloGeo.dispose();
    this.rockMat.dispose();
    this.circles.dispose();
    this.warnings.dispose();
    this.shockwaves.dispose();
    this.craters.dispose();
    this.fireballs.dispose();
    this.mushrooms.dispose();
    this.rocks.dispose();
    this.smoke.dispose();
    for (const inst of this.pool) {
      inst.tailOuterMat.dispose();
      inst.tailCoreMat.dispose();
      inst.heatHaloMat.dispose();
    }
  }
}
