import {
  CatmullRomCurve3, Color, Group, Mesh, type ShaderMaterial, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { COMBAT_CONST, type FighterId, type SkillHazard } from '../gameplay/combat/types';
import {
  buildDragonEyesAndCoreGeometry, buildDragonHeadGeometry, buildDragonManeGeometry,
  createDragonTubeGeo, type DynamicTubeGeo,
} from './LightningDragonGeo';
import {
  LightningDebrisPool, LightningDomePool, SkyLightningPillarPool,
} from './LightningImpactPools';
import {
  createDragonAuraMaterial, createDragonBodyMaterial, createDragonCoreMaterial,
  createDragonEyeMaterial, createDragonHeadMaterial, createDragonManeMaterial,
} from './LightningShaders';
import { ChainLightningPool, DragonBranchRibbons, ElectricDecalPool } from './LightningVfxPools';
import type { SkillCastContext, SkillEffect } from './types';
import type { SparkParticlePool } from './VfxPools';

const MAX_ACTIVE = 3;
const BODY_SEGS = 30;
const RADIAL_SEGS = 8;
const BRANCH_COUNT = 8; // 龍身四周 8 條跟隨游動的 Billboard 閃電分支
const FLIGHT_SEC = 1.05;
const DISSIPATE_SEC = 0.36;
const BODY_ARC_SPAN = 0.48;
const UP = new Vector3(0, 1, 0);
const ALT_UP = new Vector3(1, 0, 0);
const DEFAULT_CAM = new Vector3(0, 6, 16);
const SPARK_WHITE = new Color(2.9, 2.55, 3.85);
const SPARK_VIOLET = new Color(1.15, 0.40, 2.75);

// 預計算圓管截面單位圓 cos/sin 表（零 update 內三角運算開銷）
const RING_COS = new Float32Array(RADIAL_SEGS + 1);
const RING_SIN = new Float32Array(RADIAL_SEGS + 1);
for (let r = 0; r <= RADIAL_SEGS; r++) {
  const a = (r / RADIAL_SEGS) * Math.PI * 2;
  RING_COS[r] = Math.cos(a);
  RING_SIN[r] = Math.sin(a);
}

interface DragonInstance {
  active: boolean;
  impacted: boolean;
  age: number;
  flightDur: number;
  sideSign: number;
  root: Group;
  coreTube: DynamicTubeGeo;
  bodyTube: DynamicTubeGeo;
  auraTube: DynamicTubeGeo;
  coreMesh: Mesh;
  bodyMesh: Mesh;
  auraMesh: Mesh;
  coreMat: ShaderMaterial;
  bodyMat: ShaderMaterial;
  auraMat: ShaderMaterial;
  headGroup: Group;
  headMat: ShaderMaterial;
  eyeMat: ShaderMaterial;
  maneMat: ShaderMaterial;
  curve: CatmullRomCurve3;
  impactPos: Vector3;
  diveDir: Vector3;
  sparkTimer: number;
  ctx: SkillCastContext | null;
}

/**
 * 雷龍（雷元素，紫白三層立體巨龍）：
 * - 手勢 0.3 秒後由掌心衝出，天空明顯變暗變紫；
 * - 龍身直徑 1.8–2.6 m 三層立體管狀（白熱核心＋#9b5cff 鱗片電紋主體＋外層淡紫 Additive Glow）；
 * - 約 2.5 m 具角／張口／發光雙眼／飄動龍鬚鬃毛之低多邊形龍頭，身周 8 條 Billboard 閃電分支跟隨游動；
 * - 落點觸發 2.2 m 寬天降閃電柱、8.8 m 半徑紫白半球爆閃、15 m 放射電紋、飛濺碎石磚塊、連鎖閃電與震屏。
 */
export class LightningDragonSkill implements SkillEffect {
  readonly element = 'lightning' as const;
  readonly group = new Group();
  private readonly pool: DragonInstance[] = [];
  private readonly headGeo = buildDragonHeadGeometry();
  private readonly eyesGeo = buildDragonEyesAndCoreGeometry();
  private readonly maneGeo = buildDragonManeGeometry();
  private readonly branches = new DragonBranchRibbons();
  private readonly decals = new ElectricDecalPool();
  private readonly chains = new ChainLightningPool();
  private readonly pillars = new SkyLightningPillarPool();
  private readonly domes = new LightningDomePool();
  private readonly debris = new LightningDebrisPool();
  private cursor = 0;

  private readonly tmpPt = new Vector3();
  private readonly tmpTan = new Vector3();
  private readonly tmpSideA = new Vector3();
  private readonly tmpSideB = new Vector3();
  private readonly tmpLook = new Vector3();
  private readonly tmpBranchOrig = new Vector3();
  private readonly tmpBranchDir = new Vector3();
  private readonly tmpCastDir = new Vector3();
  private readonly tmpCastSide = new Vector3();
  private readonly tmpChainOrig = new Vector3();
  private readonly tmpTargetPos = new Vector3();
  private readonly hitIdSet = new Set<FighterId>();

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'lightningDragonSkill';
    this.group.add(
      this.decals.mesh, this.debris.mesh, this.domes.group,
      this.pillars.mesh, this.branches.mesh, this.chains.mesh,
    );

    for (let i = 0; i < MAX_ACTIVE; i++) {
      const root = new Group();
      root.visible = false;
      const coreTube = createDragonTubeGeo(BODY_SEGS, RADIAL_SEGS);
      const bodyTube = createDragonTubeGeo(BODY_SEGS, RADIAL_SEGS);
      const auraTube = createDragonTubeGeo(BODY_SEGS, RADIAL_SEGS);
      const coreMat = createDragonCoreMaterial();
      const bodyMat = createDragonBodyMaterial();
      const auraMat = createDragonAuraMaterial();

      const bodyMesh = new Mesh(bodyTube.geo, bodyMat);
      bodyMesh.frustumCulled = false;
      bodyMesh.renderOrder = 6;
      const coreMesh = new Mesh(coreTube.geo, coreMat);
      coreMesh.frustumCulled = false;
      coreMesh.renderOrder = 7;
      const auraMesh = new Mesh(auraTube.geo, auraMat);
      auraMesh.frustumCulled = false;
      auraMesh.renderOrder = 8;

      const headGroup = new Group();
      const headMat = createDragonHeadMaterial();
      const eyeMat = createDragonEyeMaterial();
      const maneMat = createDragonManeMaterial();
      const headMesh = new Mesh(this.headGeo, headMat);
      headMesh.frustumCulled = false;
      headMesh.renderOrder = 7;
      const eyesMesh = new Mesh(this.eyesGeo, eyeMat);
      eyesMesh.frustumCulled = false;
      eyesMesh.renderOrder = 8;
      const maneMesh = new Mesh(this.maneGeo, maneMat);
      maneMesh.frustumCulled = false;
      maneMesh.renderOrder = 8;
      headGroup.add(headMesh, eyesMesh, maneMesh);

      root.add(bodyMesh, coreMesh, auraMesh, headGroup);
      this.group.add(root);

      const pts = [
        new Vector3(), new Vector3(), new Vector3(),
        new Vector3(), new Vector3(), new Vector3(),
      ];
      this.pool.push({
        active: false, impacted: false, age: 0, flightDur: FLIGHT_SEC, sideSign: 1,
        root, coreTube, bodyTube, auraTube, coreMesh, bodyMesh, auraMesh,
        coreMat, bodyMat, auraMat, headGroup, headMat, eyeMat, maneMat,
        curve: new CatmullRomCurve3(pts, false, 'centripetal', 0.45),
        impactPos: new Vector3(), diveDir: new Vector3(0, 0, -1), sparkTimer: 0, ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;

    // 出手瞬間壓暗天空變紫（全畫面亮度降 35–40%，持續 0.35 秒）
    ctx.onSkyDarken?.(0.35);

    const range = Math.max(8, ctx.tuning.lightningRange);
    this.tmpCastDir.set(ctx.aim.point.x - ctx.casterPos.x, 0, ctx.aim.point.z - ctx.casterPos.z);
    let dist = this.tmpCastDir.length();
    if (dist < 4.0) {
      this.tmpCastDir.copy(ctx.aim.flatDirection);
      dist = Math.min(range, 15);
    } else {
      this.tmpCastDir.divideScalar(dist);
      dist = Math.min(range, dist);
    }
    const tx = ctx.casterPos.x + this.tmpCastDir.x * dist;
    const tz = ctx.casterPos.z + this.tmpCastDir.z * dist;
    const ty = ctx.aim.hit && dist < range - 0.2
      ? Math.max(sampleIslandHeight(tx, tz), ctx.aim.point.y)
      : sampleIslandHeight(tx, tz);

    inst.active = true;
    inst.impacted = false;
    inst.age = 0;
    inst.flightDur = FLIGHT_SEC;
    inst.sideSign = ctx.hand === 'left' ? -1 : 1;
    inst.impactPos.set(tx, ty, tz);
    inst.diveDir.copy(this.tmpCastDir);
    inst.sparkTimer = 0;
    inst.ctx = ctx;

    // 由施法手掌衝出 → 掠過過肩視錐中上空盤旋半圈（精算視錐高度免飛出畫面外）→ 猛然俯衝落點
    this.tmpCastSide.set(-this.tmpCastDir.z * inst.sideSign, 0, this.tmpCastDir.x * inst.sideSign);
    const pts = inst.curve.points;
    const h = ctx.handPos;
    const d = this.tmpCastDir;
    const s = this.tmpCastSide;
    const hPeak = 5.4 + Math.min(2.2, dist * 0.11);
    pts[0]!.set(h.x, h.y + 0.12, h.z);
    pts[1]!.set(h.x + d.x * 2.8 + s.x * 2.2, h.y + hPeak * 0.44, h.z + d.z * 2.8 + s.z * 2.2);
    pts[2]!.set(h.x + d.x * dist * 0.34 + s.x * 3.8, ty + hPeak * 0.86, h.z + d.z * dist * 0.34 + s.z * 3.8);
    pts[3]!.set(h.x + d.x * dist * 0.68 - s.x * 2.2, ty + hPeak, h.z + d.z * dist * 0.68 - s.z * 2.2);
    pts[4]!.set(tx - d.x * 2.0 - s.x * 0.6, ty + 3.8, tz - d.z * 2.0 - s.z * 0.6);
    pts[5]!.set(tx, ty + 0.35, tz);

    inst.root.visible = true;
    inst.headGroup.visible = true;
  }

  update(dt: number, elapsed: number, cameraPos?: Vector3): void {
    const cam = cameraPos ?? DEFAULT_CAM;
    this.decals.update(dt, elapsed);
    this.chains.update(dt);
    this.pillars.update(dt, elapsed);
    this.domes.update(dt, elapsed);
    this.debris.update(dt);
    this.branches.beginFrame();

    for (let idx = 0; idx < this.pool.length; idx++) {
      const inst = this.pool[idx]!;
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;
      const totalDur = inst.flightDur + DISSIPATE_SEC;
      if (inst.age >= totalDur) {
        inst.active = false;
        inst.root.visible = false;
        continue;
      }

      const flightP = Math.min(1, inst.age / inst.flightDur);
      const easedP = flightP < 0.62
        ? (flightP / 0.62) * 0.58
        : 0.58 + Math.pow((flightP - 0.62) / 0.38, 1.35) * 0.42;

      if (!inst.impacted && inst.age >= inst.flightDur) {
        inst.impacted = true;
        this.triggerImpact(inst);
      }

      const tailP = inst.impacted
        ? Math.min(0.99, (1 - BODY_ARC_SPAN) + ((inst.age - inst.flightDur) / DISSIPATE_SEC) * BODY_ARC_SPAN)
        : Math.max(0, easedP - BODY_ARC_SPAN);
      const headP = Math.min(1, easedP);
      const fade = inst.impacted
        ? Math.max(0, 1 - (inst.age - inst.flightDur) / DISSIPATE_SEC)
        : Math.min(1, inst.age / 0.10);

      inst.coreMat.uniforms['uTime']!.value = elapsed;
      inst.coreMat.uniforms['uOpacity']!.value = fade;
      inst.bodyMat.uniforms['uTime']!.value = elapsed;
      inst.bodyMat.uniforms['uOpacity']!.value = fade;
      inst.auraMat.uniforms['uTime']!.value = elapsed;
      inst.auraMat.uniforms['uOpacity']!.value = fade;
      inst.headMat.uniforms['uTime']!.value = elapsed;
      inst.headMat.uniforms['uOpacity']!.value = fade;
      inst.eyeMat.uniforms['uTime']!.value = elapsed;
      inst.eyeMat.uniforms['uOpacity']!.value = fade;
      inst.maneMat.uniforms['uTime']!.value = elapsed;
      inst.maneMat.uniforms['uOpacity']!.value = fade;
      inst.headGroup.visible = !inst.impacted && fade > 0.05;

      this.updateDragonGeometry(inst, idx, tailP, headP, fade, elapsed, cam);

      inst.sparkTimer -= dt;
      if (inst.sparkTimer <= 0 && !inst.impacted) {
        inst.sparkTimer = 0.022;
        inst.curve.getPoint(headP, this.tmpPt);
        for (let k = 0; k < 5; k++) {
          this.sparks.spawn(
            this.tmpPt.x + (Math.random() - 0.5) * 2.2,
            this.tmpPt.y + (Math.random() - 0.5) * 2.2,
            this.tmpPt.z + (Math.random() - 0.5) * 2.2,
            (Math.random() - 0.5) * 7.5, (Math.random() - 0.3) * 5.8, (Math.random() - 0.5) * 7.5,
            k === 0 ? SPARK_WHITE : SPARK_VIOLET,
            0.34 + Math.random() * 0.30, 0.25 + Math.random() * 0.30, 2.0, 1.3,
          );
        }
      }
    }

    this.branches.endFrame();
  }

  private updateDragonGeometry(
    inst: DragonInstance, instIdx: number, tailP: number, headP: number,
    fade: number, elapsed: number, cam: Vector3,
  ): void {
    const corePos = inst.coreTube.pos; const coreNorm = inst.coreTube.norm;
    const bodyPos = inst.bodyTube.pos; const bodyNorm = inst.bodyTube.norm;
    const auraPos = inst.auraTube.pos; const auraNorm = inst.auraTube.norm;
    const ringVerts = RADIAL_SEGS + 1;
    const span = Math.max(0.015, headP - tailP);

    for (let i = 0; i <= BODY_SEGS; i++) {
      const u = i / BODY_SEGS;
      const t = Math.min(1, tailP + u * span);
      inst.curve.getPoint(t, this.tmpPt);
      inst.curve.getTangent(t, this.tmpTan).normalize();

      const ref = Math.abs(this.tmpTan.y) > 0.9 ? ALT_UP : UP;
      this.tmpSideA.crossVectors(this.tmpTan, ref).normalize();
      this.tmpSideB.crossVectors(this.tmpTan, this.tmpSideA).normalize();

      // 龍身立體蛇行擺動，強化騰雲駕霧游動感
      const swayEnv = Math.sin(u * Math.PI);
      const waveA = Math.sin(u * 10.5 - elapsed * 16.0) * 0.52 * swayEnv;
      const waveB = Math.cos(u * 8.5 - elapsed * 13.5) * 0.36 * swayEnv;
      this.tmpPt.addScaledVector(this.tmpSideA, waveA).addScaledVector(this.tmpSideB, waveB);

      // 主體半徑：尾部尖細 → 軀幹粗壯（直徑 1.9–2.6 m，半徑 0.95–1.30 m）→ 頸部銜接 2.5 m 龍頭
      const belly = Math.pow(Math.sin(Math.min(1, u * 1.06) * Math.PI * 0.85), 0.72);
      const bodyR = 0.14 + belly * 1.16 * (1 - Math.max(0, u - 0.84) * 1.15);
      const coreR = bodyR * 0.38;
      const auraR = bodyR * 1.36;

      for (let r = 0; r <= RADIAL_SEGS; r++) {
        const ca = RING_COS[r]!;
        const sa = RING_SIN[r]!;
        const nx = this.tmpSideA.x * ca + this.tmpSideB.x * sa;
        const ny = this.tmpSideA.y * ca + this.tmpSideB.y * sa;
        const nz = this.tmpSideA.z * ca + this.tmpSideB.z * sa;
        const o = (i * ringVerts + r) * 3;
        coreNorm[o] = nx; coreNorm[o + 1] = ny; coreNorm[o + 2] = nz;
        bodyNorm[o] = nx; bodyNorm[o + 1] = ny; bodyNorm[o + 2] = nz;
        auraNorm[o] = nx; auraNorm[o + 1] = ny; auraNorm[o + 2] = nz;
        corePos[o] = this.tmpPt.x + nx * coreR; corePos[o + 1] = this.tmpPt.y + ny * coreR; corePos[o + 2] = this.tmpPt.z + nz * coreR;
        bodyPos[o] = this.tmpPt.x + nx * bodyR; bodyPos[o + 1] = this.tmpPt.y + ny * bodyR; bodyPos[o + 2] = this.tmpPt.z + nz * bodyR;
        auraPos[o] = this.tmpPt.x + nx * auraR; auraPos[o + 1] = this.tmpPt.y + ny * auraR; auraPos[o + 2] = this.tmpPt.z + nz * auraR;
      }

      if (i === BODY_SEGS && inst.headGroup.visible) {
        inst.headGroup.position.copy(this.tmpPt);
        this.tmpLook.copy(this.tmpPt).add(this.tmpTan);
        inst.headGroup.lookAt(this.tmpLook);
      }
    }
    this.emitDragonBranches(inst, instIdx, tailP, span, fade, elapsed, cam);
    inst.coreTube.geo.attributes['position']!.needsUpdate = true;
    inst.coreTube.geo.attributes['normal']!.needsUpdate = true;
    inst.bodyTube.geo.attributes['position']!.needsUpdate = true;
    inst.bodyTube.geo.attributes['normal']!.needsUpdate = true;
    inst.auraTube.geo.attributes['position']!.needsUpdate = true;
    inst.auraTube.geo.attributes['normal']!.needsUpdate = true;
  }

  /** 在龍身四周生成 8 條跟隨螺旋游動的 Billboard 閃電分支（具真實寬度） */
  private emitDragonBranches(
    inst: DragonInstance, instIdx: number, tailP: number, span: number,
    fade: number, elapsed: number, cam: Vector3,
  ): void {
    const tickSeed = Math.floor(elapsed * 16);
    for (let b = 0; b < BRANCH_COUNT; b++) {
      const u = 0.16 + ((b / BRANCH_COUNT + elapsed * 0.22) % 0.80);
      const t = Math.min(1, tailP + u * span);
      inst.curve.getPoint(t, this.tmpBranchOrig);
      inst.curve.getTangent(t, this.tmpTan).normalize();
      const ref = Math.abs(this.tmpTan.y) > 0.9 ? ALT_UP : UP;
      this.tmpSideA.crossVectors(this.tmpTan, ref).normalize();
      this.tmpSideB.crossVectors(this.tmpTan, this.tmpSideA).normalize();

      const ang = b * 2.399 + elapsed * 4.8 + instIdx * 1.9;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const rOff = 0.95 + 0.35 * Math.sin(u * Math.PI);
      this.tmpBranchOrig.x += (this.tmpSideA.x * ca + this.tmpSideB.x * sa) * rOff;
      this.tmpBranchOrig.y += (this.tmpSideA.y * ca + this.tmpSideB.y * sa) * rOff;
      this.tmpBranchOrig.z += (this.tmpSideA.z * ca + this.tmpSideB.z * sa) * rOff;

      // 分支順龍身斜向後方與外側游動甩出
      this.tmpBranchDir.set(
        -this.tmpTan.x * 0.65 + (this.tmpSideA.x * ca + this.tmpSideB.x * sa) * 0.76,
        -this.tmpTan.y * 0.65 + (this.tmpSideA.y * ca + this.tmpSideB.y * sa) * 0.76,
        -this.tmpTan.z * 0.65 + (this.tmpSideA.z * ca + this.tmpSideB.z * sa) * 0.76,
      ).normalize();

      const len = 3.2 + (b % 3) * 1.05;
      const w = 0.22 + (b % 2) * 0.08;
      this.branches.emitSwimmingBranch(
        this.tmpBranchOrig, this.tmpBranchDir, len, w, 5, cam,
        tickSeed * 13.7 + b * 7.3 + instIdx * 31.1, fade * 1.1,
      );
    }
  }

  /** 雷龍落點爆破：天降 2.2 m 閃電柱、8.8 m 紫白半球爆閃、15 m 放射電紋、碎石飛起、連鎖閃電（數值不變） */
  private triggerImpact(inst: DragonInstance): void {
    const ctx = inst.ctx;
    if (!ctx) return;
    const hit = inst.impactPos;
    let totalBroken = ctx.destruction.explode(hit, COMBAT_CONST.lightningImpactRadius, 10.8, 0.40);
    this.pillars.spawn(hit.x, hit.y, hit.z, 2.3, 0.25);
    this.domes.spawn(hit.x, hit.y, hit.z, 8.8, 0.42);
    this.decals.spawn(hit.x, hit.z, 15.0);
    this.debris.spawnBurst(hit, 28);
    // 雷龍落點紫色閃光峰值 0.40（≤0.15s），避免全畫面泛白
    ctx.onScreenFlash?.(0.40, 'lightning');

    // 1) 落點主爆發傷害（半徑 4 m，900 傷害，完全維持原平衡數值）
    this.hitIdSet.clear();
    const impactR = COMBAT_CONST.lightningImpactRadius;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const rSum = impactR + t.radius;
      if (dx * dx + dz * dz > rSum * rSum) continue;
      if (t.position.y > hit.y + 5.5 || t.position.y + t.height < hit.y - 2.0) continue;
      this.hitIdSet.add(t.id);
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId, amount: COMBAT_CONST.lightningImpactDamage,
        kind: 'lightning', hitPos: t.position.clone().setY(t.position.y + 1.5),
        knockback: new Vector3(
          (dx / dist) * COMBAT_CONST.lightningKnockbackXZ,
          COMBAT_CONST.lightningKnockbackY,
          (dz / dist) * COMBAT_CONST.lightningKnockbackXZ,
        ),
        slowSec: 0,
      });
    }

    // 2) 附近 6 m 內最多 3 目標連鎖閃電（含敵方角色與建築磚塊）
    const chainR = COMBAT_CONST.lightningChainRadius;
    this.tmpChainOrig.set(hit.x, hit.y + 1.1, hit.z);
    let chainsUsed = 0;
    for (const t of ctx.targets) {
      if (chainsUsed >= COMBAT_CONST.lightningMaxChains) break;
      if (!t.alive || t.id === ctx.casterId || this.hitIdSet.has(t.id)) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const rSum = chainR + t.radius;
      if (dx * dx + dz * dz > rSum * rSum) continue;
      chainsUsed++;
      this.tmpTargetPos.set(t.position.x, t.position.y + 1.1, t.position.z);
      this.chains.spawn(this.tmpChainOrig, this.tmpTargetPos, 0.52);
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId, amount: COMBAT_CONST.lightningChainDamage,
        kind: 'lightning', hitPos: t.position.clone().setY(t.position.y + 1.5),
        knockback: new Vector3((dx / dist) * 5.2, 4.0, (dz / dist) * 5.2),
        slowSec: 0,
      });
    }
    const brickSlots = COMBAT_CONST.lightningMaxChains - chainsUsed;
    if (brickSlots > 0) {
      const brickTargets = ctx.destruction.findNearbyBricks(hit, chainR, brickSlots);
      for (const bPos of brickTargets) {
        this.chains.spawn(this.tmpChainOrig, bPos, 0.52);
        totalBroken += ctx.destruction.explode(bPos, 1.5, 7.6, 0.36);
        this.emitElectricBurst(bPos, 12);
      }
    }

    this.emitElectricBurst(hit, 72);
    ctx.onImpact(totalBroken, 0.70, 0.34);
  }

  private emitElectricBurst(center: Vector3, count: number): void {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 5.0 + Math.random() * 12.5;
      this.sparks.spawn(
        center.x + (Math.random() - 0.5) * 1.4,
        center.y + 0.4 + Math.random() * 1.6,
        center.z + (Math.random() - 0.5) * 1.4,
        Math.cos(a) * spd, 3.6 + Math.random() * 10.0, Math.sin(a) * spd,
        k % 3 === 0 ? SPARK_WHITE : SPARK_VIOLET,
        0.34 + Math.random() * 0.42, 0.40 + Math.random() * 0.48, 9.5, 0.85,
      );
    }
  }

  /** 收集飛行中雷龍的俯衝落點作為 AI 閃避威脅 */
  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || inst.impacted || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId,
        kind: 'lightning',
        pos: inst.impactPos,
        dir: inst.diveDir,
        radius: COMBAT_CONST.lightningImpactRadius + 0.8,
        remainingRange: 3.0,
      });
    }
  }

  /** 預熱雷龍三層龍身、龍頭／眼／鬃毛、閃電分支、天降雷柱、爆閃半球、電紋、連鎖與碎石池 */
  warmup(anchor: Vector3, cameraPos: Vector3): void {
    const inst = this.pool[0];
    if (inst) {
      const pts = inst.curve.points;
      for (let i = 0; i < pts.length; i++) {
        pts[i]!.set(anchor.x + (i - 2.5) * 1.1, anchor.y + 1.4 + Math.sin(i) * 0.6, anchor.z);
      }
      inst.root.visible = true;
      inst.headGroup.visible = true;
      inst.coreMat.uniforms['uOpacity']!.value = 0.8;
      inst.bodyMat.uniforms['uOpacity']!.value = 0.8;
      inst.auraMat.uniforms['uOpacity']!.value = 0.8;
      inst.headMat.uniforms['uOpacity']!.value = 0.8;
      inst.eyeMat.uniforms['uOpacity']!.value = 0.8;
      inst.maneMat.uniforms['uOpacity']!.value = 0.8;
      this.branches.beginFrame();
      this.updateDragonGeometry(inst, 0, 0.1, 0.9, 0.8, 0.25, cameraPos);
      this.branches.endFrame();
    }
    this.pillars.spawn(anchor.x, anchor.y, anchor.z, 2.0, 0.26);
    this.domes.spawn(anchor.x, anchor.y, anchor.z, 4.0, 0.44);
    this.decals.spawn(anchor.x, anchor.z, 6.0);
    this.tmpChainOrig.set(anchor.x, anchor.y + 1.0, anchor.z);
    this.tmpTargetPos.set(anchor.x + 2.0, anchor.y + 1.2, anchor.z);
    this.chains.spawn(this.tmpChainOrig, this.tmpTargetPos, 0.4);
    this.debris.spawnBurst(anchor, 4);
    this.pillars.update(0.02, 0.25);
    this.domes.update(0.02, 0.25);
    this.decals.update(0.02, 0.25);
    this.chains.update(0.02);
    this.debris.update(0.02);
  }

  reset(): void {
    for (const inst of this.pool) {
      inst.active = false;
      inst.root.visible = false;
    }
    this.branches.reset();
    this.decals.reset();
    this.chains.reset();
    this.pillars.reset();
    this.domes.reset();
    this.debris.reset();
  }

  dispose(): void {
    this.headGeo.dispose();
    this.eyesGeo.dispose();
    this.maneGeo.dispose();
    this.branches.dispose();
    this.decals.dispose();
    this.chains.dispose();
    this.pillars.dispose();
    this.domes.dispose();
    this.debris.dispose();
    for (const inst of this.pool) {
      inst.coreTube.geo.dispose();
      inst.bodyTube.geo.dispose();
      inst.auraTube.geo.dispose();
      inst.coreMat.dispose();
      inst.bodyMat.dispose();
      inst.auraMat.dispose();
      inst.headMat.dispose();
      inst.eyeMat.dispose();
      inst.maneMat.dispose();
    }
  }
}
