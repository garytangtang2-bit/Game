import {
  BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, Group, Mesh,
  type ShaderMaterial, Vector3,
} from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import { COMBAT_CONST, type FighterId, type SkillHazard } from '../gameplay/combat/types';
import {
  buildDragonHeadGeometry, createDragonBodyMaterial, createDragonHeadMaterial,
} from './LightningShaders';
import { ChainLightningPool, DragonBranchLines, ElectricDecalPool } from './LightningVfxPools';
import type { SkillCastContext, SkillEffect } from './types';
import type { SparkParticlePool } from './VfxPools';

const MAX_ACTIVE = 3;
const BODY_SEGS = 28;
const BODY_VERTS = (BODY_SEGS + 1) * 4; // 十字交叉雙帶（每節 4 頂點）
const FLIGHT_SEC = 1.12;
const DISSIPATE_SEC = 0.36;
const BODY_ARC_SPAN = 0.44;
const UP = new Vector3(0, 1, 0);
const ALT_UP = new Vector3(1, 0, 0);
const SPARK_WHITE = new Color(2.4, 2.05, 3.2);
const SPARK_VIOLET = new Color(1.15, 0.32, 2.65);

interface DragonInstance {
  active: boolean;
  impacted: boolean;
  age: number;
  flightDur: number;
  sideSign: number;
  root: Group;
  bodyMesh: Mesh;
  bodyPos: Float32Array;
  bodyMat: ShaderMaterial;
  headMesh: Mesh;
  headMat: ShaderMaterial;
  curve: CatmullRomCurve3;
  impactPos: Vector3;
  diveDir: Vector3;
  sparkTimer: number;
  ctx: SkillCastContext | null;
}

/** 建置可動態重寫頂點的十字交叉發光龍身帶幾何（1 draw call） */
function createDynamicRibbonGeo(): { geo: BufferGeometry; pos: Float32Array } {
  const pos = new Float32Array(BODY_VERTS * 3);
  const uvs = new Float32Array(BODY_VERTS * 2);
  const indices: number[] = [];
  for (let i = 0; i <= BODY_SEGS; i++) {
    const u = i / BODY_SEGS;
    const base = i * 4;
    uvs[base * 2] = u; uvs[base * 2 + 1] = 0;
    uvs[(base + 1) * 2] = u; uvs[(base + 1) * 2 + 1] = 1;
    uvs[(base + 2) * 2] = u; uvs[(base + 2) * 2 + 1] = 0;
    uvs[(base + 3) * 2] = u; uvs[(base + 3) * 2 + 1] = 1;
    if (i < BODY_SEGS) {
      const n = (i + 1) * 4;
      // 帶面 A（水平）與帶面 B（垂直）
      indices.push(base, n, base + 1, base + 1, n, n + 1);
      indices.push(base + 2, n + 2, base + 3, base + 3, n + 2, n + 3);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return { geo, pos };
}

/**
 * 雷龍（雷元素，紫白電光）：
 * 出手天空壓暗 0.3 秒，巨型電光龍由施法者頭頂升空、盤旋半圈後俯衝準星落點；
 * 沿途每幀隨機重生細分支閃電折線；落點半徑 4 m 爆炸＋放射電紋貼花＋6 m 內最多 3 目標（含磚塊）連鎖閃電＋全畫面白紫閃光。
 */
export class LightningDragonSkill implements SkillEffect {
  readonly element = 'lightning' as const;
  readonly group = new Group();
  private readonly pool: DragonInstance[] = [];
  private readonly headGeo = buildDragonHeadGeometry();
  private readonly branches = new DragonBranchLines();
  private readonly decals = new ElectricDecalPool();
  private readonly chains = new ChainLightningPool();
  private cursor = 0;

  private readonly tmpPt = new Vector3();
  private readonly tmpTan = new Vector3();
  private readonly tmpSideA = new Vector3();
  private readonly tmpSideB = new Vector3();
  private readonly tmpLook = new Vector3();

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'lightningDragonSkill';
    this.group.add(this.decals.mesh, this.branches.lines, this.chains.mesh);

    for (let i = 0; i < MAX_ACTIVE; i++) {
      const root = new Group();
      root.visible = false;
      const { geo, pos } = createDynamicRibbonGeo();
      const bodyMat = createDragonBodyMaterial();
      const bodyMesh = new Mesh(geo, bodyMat);
      bodyMesh.frustumCulled = false;
      bodyMesh.renderOrder = 6;

      const headMat = createDragonHeadMaterial();
      const headMesh = new Mesh(this.headGeo, headMat);
      headMesh.frustumCulled = false;
      headMesh.renderOrder = 7;
      headMesh.scale.setScalar(1.22);

      root.add(bodyMesh, headMesh);
      this.group.add(root);

      const pts = [
        new Vector3(), new Vector3(), new Vector3(),
        new Vector3(), new Vector3(), new Vector3(),
      ];
      this.pool.push({
        active: false, impacted: false, age: 0, flightDur: FLIGHT_SEC, sideSign: 1,
        root, bodyMesh, bodyPos: pos, bodyMat, headMesh, headMat,
        curve: new CatmullRomCurve3(pts, false, 'centripetal', 0.45),
        impactPos: new Vector3(), diveDir: new Vector3(0, 0, -1), sparkTimer: 0, ctx: null,
      });
    }
  }

  cast(ctx: SkillCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;

    // 出手瞬間壓暗天空 0.3 秒
    ctx.onSkyDarken?.(0.3);

    // 計算準星落點（限制在射程內並貼合島嶼地面高度）
    const range = Math.max(8, ctx.tuning.lightningRange);
    const dir = new Vector3(ctx.aim.point.x - ctx.casterPos.x, 0, ctx.aim.point.z - ctx.casterPos.z);
    let dist = dir.length();
    if (dist < 4.0) {
      dir.copy(ctx.aim.flatDirection);
      dist = Math.min(range, 16);
    } else {
      dir.divideScalar(dist);
      dist = Math.min(range, dist);
    }
    const tx = ctx.casterPos.x + dir.x * dist;
    const tz = ctx.casterPos.z + dir.z * dist;
    const ty = ctx.aim.hit && dist < range - 0.2
      ? Math.max(sampleIslandHeight(tx, tz), ctx.aim.point.y)
      : sampleIslandHeight(tx, tz);

    inst.active = true;
    inst.impacted = false;
    inst.age = 0;
    inst.flightDur = FLIGHT_SEC;
    inst.sideSign = ctx.hand === 'left' ? -1 : 1;
    inst.impactPos.set(tx, ty, tz);
    inst.diveDir.copy(dir);
    inst.sparkTimer = 0;
    inst.ctx = ctx;

    // 建置 CatmullRom 軌跡：由施法者頭頂升空 → 盤旋半圈 → 沿準星方向俯衝落點
    const side = new Vector3(-dir.z * inst.sideSign, 0, dir.x * inst.sideSign);
    const pts = inst.curve.points;
    const c = ctx.casterPos;
    const hPeak = 9.5 + Math.min(3.5, dist * 0.12);
    pts[0]!.set(c.x, c.y + 2.1, c.z);
    pts[1]!.set(c.x + side.x * 3.2 - dir.x * 1.4, c.y + hPeak * 0.68, c.z + side.z * 3.2 - dir.z * 1.4);
    pts[2]!.set(c.x + side.x * 4.8 + dir.x * dist * 0.22, c.y + hPeak, c.z + side.z * 4.8 + dir.z * dist * 0.22);
    pts[3]!.set(c.x - side.x * 2.8 + dir.x * dist * 0.54, c.y + hPeak * 0.88, c.z - side.z * 2.8 + dir.z * dist * 0.54);
    pts[4]!.set(tx - dir.x * 3.2 - side.x * 0.8, ty + 4.8, tz - dir.z * 3.2 - side.z * 0.8);
    pts[5]!.set(tx, ty + 0.35, tz);

    inst.root.visible = true;
    inst.headMesh.visible = true;
  }

  update(dt: number, elapsed: number): void {
    this.decals.update(dt, elapsed);
    this.chains.update(dt);
    this.branches.beginFrame();

    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += dt;
      const totalDur = inst.flightDur + DISSIPATE_SEC;
      if (inst.age >= totalDur) {
        inst.active = false;
        inst.root.visible = false;
        continue;
      }

      const flightP = Math.min(1, inst.age / inst.flightDur);
      // 先緩後急的俯衝節奏：升空盤旋流暢，最後 35% 加速猛撲
      const easedP = flightP < 0.65
        ? (flightP / 0.65) * 0.60
        : 0.60 + Math.pow((flightP - 0.65) / 0.35, 1.35) * 0.40;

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
        : Math.min(1, inst.age / 0.14);

      inst.bodyMat.uniforms['uTime']!.value = elapsed;
      inst.bodyMat.uniforms['uOpacity']!.value = fade;
      inst.headMat.uniforms['uTime']!.value = elapsed;
      inst.headMat.uniforms['uOpacity']!.value = fade;
      inst.headMesh.visible = !inst.impacted && fade > 0.05;

      this.updateDragonGeometry(inst, tailP, headP, elapsed);

      // 沿龍身噴出少量紫白電火星
      inst.sparkTimer -= dt;
      if (inst.sparkTimer <= 0 && !inst.impacted) {
        inst.sparkTimer = 0.025;
        inst.curve.getPoint(headP, this.tmpPt);
        for (let k = 0; k < 4; k++) {
          this.sparks.spawn(
            this.tmpPt.x + (Math.random() - 0.5) * 1.4,
            this.tmpPt.y + (Math.random() - 0.5) * 1.4,
            this.tmpPt.z + (Math.random() - 0.5) * 1.4,
            (Math.random() - 0.5) * 6.5, (Math.random() - 0.3) * 5.0, (Math.random() - 0.5) * 6.5,
            k === 0 ? SPARK_WHITE : SPARK_VIOLET,
            0.22 + Math.random() * 0.28, 0.28 + Math.random() * 0.25, 2.0, 1.4,
          );
        }
      }
    }

    this.branches.endFrame();
  }

  private updateDragonGeometry(inst: DragonInstance, tailP: number, headP: number, elapsed: number): void {
    const pos = inst.bodyPos;
    const span = Math.max(0.015, headP - tailP);
    for (let i = 0; i <= BODY_SEGS; i++) {
      const u = i / BODY_SEGS;
      const t = Math.min(1, tailP + u * span);
      inst.curve.getPoint(t, this.tmpPt);
      inst.curve.getTangent(t, this.tmpTan).normalize();

      const ref = Math.abs(this.tmpTan.y) > 0.9 ? ALT_UP : UP;
      this.tmpSideA.crossVectors(this.tmpTan, ref).normalize();
      this.tmpSideB.crossVectors(this.tmpTan, this.tmpSideA).normalize();

      // 龍身蛇行細微擺動，令電光巨龍更具游動張力
      const wave = Math.sin(u * 11.0 - elapsed * 18.0) * 0.34 * Math.sin(u * Math.PI);
      const waveB = Math.cos(u * 9.0 - elapsed * 15.0) * 0.22 * Math.sin(u * Math.PI);
      this.tmpPt.addScaledVector(this.tmpSideA, wave).addScaledVector(this.tmpSideB, waveB);

      // 尾部尖細、中段粗壯、頸部收窄銜接龍頭
      const width = 0.16 + Math.pow(u, 0.72) * 0.96 * (1 - Math.max(0, u - 0.85) * 1.4);
      const base = i * 4 * 3;
      pos[base] = this.tmpPt.x - this.tmpSideA.x * width;
      pos[base + 1] = this.tmpPt.y - this.tmpSideA.y * width;
      pos[base + 2] = this.tmpPt.z - this.tmpSideA.z * width;
      pos[base + 3] = this.tmpPt.x + this.tmpSideA.x * width;
      pos[base + 4] = this.tmpPt.y + this.tmpSideA.y * width;
      pos[base + 5] = this.tmpPt.z + this.tmpSideA.z * width;

      pos[base + 6] = this.tmpPt.x - this.tmpSideB.x * width;
      pos[base + 7] = this.tmpPt.y - this.tmpSideB.y * width;
      pos[base + 8] = this.tmpPt.z - this.tmpSideB.z * width;
      pos[base + 9] = this.tmpPt.x + this.tmpSideB.x * width;
      pos[base + 10] = this.tmpPt.y + this.tmpSideB.y * width;
      pos[base + 11] = this.tmpPt.z + this.tmpSideB.z * width;

      // 每幀沿龍身隨機重生細分支閃電折線
      if (i > 2 && i % 2 === 0 && Math.random() < 0.78) {
        this.branches.emitBranch(this.tmpPt, 2.6 + width * 1.2, 3);
      }
      if (i === BODY_SEGS && inst.headMesh.visible) {
        inst.headMesh.position.copy(this.tmpPt);
        this.tmpLook.copy(this.tmpPt).add(this.tmpTan);
        inst.headMesh.lookAt(this.tmpLook);
      }
    }
    inst.bodyMesh.geometry.attributes['position']!.needsUpdate = true;
  }

  /** 雷龍落點爆破：explode(半徑 4)、放射電紋貼花、6 m 內最多 3 目標（含磚塊）連鎖閃電、白紫閃光 */
  private triggerImpact(inst: DragonInstance): void {
    const ctx = inst.ctx;
    if (!ctx) return;
    const hit = inst.impactPos;
    let totalBroken = ctx.destruction.explode(hit, COMBAT_CONST.lightningImpactRadius, 10.8, 0.40);
    this.decals.spawn(hit.x, hit.z, 8.8);
    ctx.onScreenFlash?.(0.84, 'lightning');

    // 1) 落點主爆發傷害（半徑 4 m，900 傷害）
    const primaryHitIds = new Set<FighterId>();
    const impactR = COMBAT_CONST.lightningImpactRadius;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const rSum = impactR + t.radius;
      if (dx * dx + dz * dz > rSum * rSum) continue;
      if (t.position.y > hit.y + 5.5 || t.position.y + t.height < hit.y - 2.0) continue;
      primaryHitIds.add(t.id);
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

    // 2) 對附近 6 m 內目標連鎖閃電（最多 3 個目標，含敵方角色與建築磚塊）
    const chainR = COMBAT_CONST.lightningChainRadius;
    const chainOrigin = hit.clone().setY(hit.y + 0.9);
    let chainsUsed = 0;
    for (const t of ctx.targets) {
      if (chainsUsed >= COMBAT_CONST.lightningMaxChains) break;
      if (!t.alive || t.id === ctx.casterId || primaryHitIds.has(t.id)) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const rSum = chainR + t.radius;
      if (dx * dx + dz * dz > rSum * rSum) continue;
      chainsUsed++;
      const tPos = t.position.clone().setY(t.position.y + 1.1);
      this.chains.spawn(chainOrigin, tPos, 0.48);
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId, amount: COMBAT_CONST.lightningChainDamage,
        kind: 'lightning', hitPos: tPos.clone().setY(t.position.y + 1.5),
        knockback: new Vector3((dx / dist) * 5.2, 4.0, (dz / dist) * 5.2),
        slowSec: 0,
      });
    }
    const brickSlots = COMBAT_CONST.lightningMaxChains - chainsUsed;
    if (brickSlots > 0) {
      const brickTargets = ctx.destruction.findNearbyBricks(hit, chainR, brickSlots);
      for (const bPos of brickTargets) {
        this.chains.spawn(chainOrigin, bPos, 0.48);
        totalBroken += ctx.destruction.explode(bPos, 1.5, 7.6, 0.36);
        this.emitElectricBurst(bPos, 10);
      }
    }

    this.emitElectricBurst(hit, 46);
    ctx.onImpact(totalBroken, 0.56, 0.46);
  }

  private emitElectricBurst(center: Vector3, count: number): void {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 4.2 + Math.random() * 9.5;
      this.sparks.spawn(
        center.x + (Math.random() - 0.5) * 0.9,
        center.y + 0.35 + Math.random() * 1.1,
        center.z + (Math.random() - 0.5) * 0.9,
        Math.cos(a) * spd, 2.8 + Math.random() * 7.8, Math.sin(a) * spd,
        k % 3 === 0 ? SPARK_WHITE : SPARK_VIOLET,
        0.26 + Math.random() * 0.36, 0.35 + Math.random() * 0.42, 9.0, 0.9,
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

  reset(): void {
    for (const inst of this.pool) {
      inst.active = false;
      inst.root.visible = false;
    }
    this.branches.reset();
    this.decals.reset();
    this.chains.reset();
  }

  dispose(): void {
    this.headGeo.dispose();
    this.branches.dispose();
    this.decals.dispose();
    this.chains.dispose();
    for (const inst of this.pool) {
      inst.bodyMesh.geometry.dispose();
      inst.bodyMat.dispose();
      inst.headMat.dispose();
    }
  }
}
