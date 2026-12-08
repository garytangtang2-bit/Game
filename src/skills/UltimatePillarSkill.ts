import {
  Color, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, PlaneGeometry, Quaternion,
  type ShaderMaterial, TorusGeometry, Vector3,
} from 'three';
import { EXPLOSION_PRESETS } from '../arena/destruction/types';
import { sampleIslandHeight } from '../arena/islandGeo';
import { COMBAT_CONST, type SkillHazard } from '../gameplay/combat/types';
import type { SkillCastContext } from './types';
import {
  createUltCloudRiftMaterial, createUltMoltenGroundMaterial, createUltPillarMaterial,
  createUltRingMaterial, createUltShockwaveMaterial, createUltSkyCircleMaterial,
  createUltWarningMaterial,
} from './UltimateShaders';
import { UltRisingMotesPool } from './UltimateVfxPools';
import type { SparkParticlePool } from './VfxPools';

/** 大招「天降光柱」專屬上下文（延伸共用上下文，附加施法者浮空、鏡頭拉遠與全畫面微暗回呼） */
export interface UltimateCastContext extends SkillCastContext {
  readonly onCasterFloat: (height: number, raising: boolean) => void;
  readonly onCameraFraming?: (weight: number) => void;
  readonly onUltDim?: (weight: number) => void;
}

const MAX_ACTIVE = 2;
const PHASE_CHARGE = 1.0;
const PHASE_PILLAR_END = 3.0;
const PHASE_TOTAL = 3.6;
const SKY_HEIGHT = 16.5;
const PILLAR_HEIGHT = 17.5;
const SKY_CIRCLE_DIAM = 20.0;
const MOLTEN_DIAM = 12.0;
const SHOCKWAVE_MAX_DIAM = 24.0;
const GOLD_SPARK = new Color(2.8, 2.05, 0.58);
const WHITE_SPARK = new Color(3.4, 3.25, 2.55);
const UP = new Vector3(0, 1, 0);
const DOWN = new Vector3(0, -1, 0);

interface UltInstance {
  active: boolean;
  age: number;
  targetPos: Vector3;
  root: Group;
  cloudMesh: Mesh;
  skyCircleMesh: Mesh;
  warnMesh: Mesh;
  moltenMesh: Mesh;
  coreMesh: Mesh;
  sheathMesh: Mesh;
  ringsMesh: InstancedMesh;
  shockMesh: Mesh;
  cloudMat: ShaderMaterial;
  skyCircleMat: ShaderMaterial;
  warnMat: ShaderMaterial;
  moltenMat: ShaderMaterial;
  coreMat: ShaderMaterial;
  sheathMat: ShaderMaterial;
  ringMat: ShaderMaterial;
  shockMat: ShaderMaterial;
  ticksDone: number;
  explodesDone: number;
  finaleDone: boolean;
  moteTimer: number;
  ctx: UltimateCastContext | null;
}

/**
 * 大招「天降光柱」（F 鍵，能量 100% 施放，全長 3.6 秒）：
 * - 0–1.0 s：浮空 2 m 舉高雙手、天空裂雲開 20 m 金白法陣、鏡頭拉遠略仰、全畫面微暗、其他物件 0.5× 慢動作（附 1 秒地面預警圈）；
 * - 1.0–3.0 s：直徑 6 m 金白光柱由天而降（核心白＋外層金＋3 圈旋轉光環＋上升光粒）、地面 12 m 熔化發光、每 0.25 s 造成傷害（共 ~1800）並連爆 3 次 explode(ultimate)；
 * - 3.0–3.6 s：光柱收窄消失、終結大爆、衝擊波光環擴展至 20 m+、強震與全畫面金白閃光（峰值 ≤ 0.5）。
 */
export class UltimatePillarSkill {
  readonly group = new Group();
  private readonly pool: UltInstance[] = [];
  private readonly motes = new UltRisingMotesPool(260);
  private readonly flatGeo: PlaneGeometry;
  private readonly coreGeo: CylinderGeometry;
  private readonly sheathGeo: CylinderGeometry;
  private readonly ringGeo: TorusGeometry;
  private readonly m4 = new Matrix4();
  private readonly quat = new Quaternion();
  private readonly pos = new Vector3();
  private readonly sc = new Vector3();
  private readonly tmpBlast = new Vector3();
  private cursor = 0;

  constructor(private readonly sparks: SparkParticlePool) {
    this.group.name = 'ultimatePillarSkill';
    this.group.add(this.motes.points);

    this.flatGeo = new PlaneGeometry(1, 1);
    this.flatGeo.rotateX(-Math.PI / 2);
    // 光柱底端對齊 y=0、向上延伸 PILLAR_HEIGHT（外層直徑 6 m = 半徑 3.0 m，內核半徑 1.45 m）
    this.coreGeo = new CylinderGeometry(1.45, 1.45, PILLAR_HEIGHT, 20, 1, true);
    this.coreGeo.translate(0, PILLAR_HEIGHT * 0.5, 0);
    this.sheathGeo = new CylinderGeometry(3.0, 3.0, PILLAR_HEIGHT, 24, 1, true);
    this.sheathGeo.translate(0, PILLAR_HEIGHT * 0.5, 0);
    this.ringGeo = new TorusGeometry(3.75, 0.19, 10, 36);
    this.ringGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < MAX_ACTIVE; i++) {
      const inst = this.createInstance();
      this.group.add(inst.root);
      this.pool.push(inst);
    }
  }

  private createInstance(): UltInstance {
    const root = new Group();
    root.visible = false;
    const cloudMat = createUltCloudRiftMaterial();
    const skyCircleMat = createUltSkyCircleMaterial();
    const warnMat = createUltWarningMaterial();
    const moltenMat = createUltMoltenGroundMaterial();
    const coreMat = createUltPillarMaterial(true);
    const sheathMat = createUltPillarMaterial(false);
    const ringMat = createUltRingMaterial();
    const shockMat = createUltShockwaveMaterial();

    const makeMesh = (geo: PlaneGeometry | CylinderGeometry, mat: ShaderMaterial, order: number): Mesh => {
      const m = new Mesh(geo, mat);
      m.frustumCulled = false;
      m.renderOrder = order;
      return m;
    };
    const cloudMesh = makeMesh(this.flatGeo, cloudMat, 5);
    const skyCircleMesh = makeMesh(this.flatGeo, skyCircleMat, 6);
    const warnMesh = makeMesh(this.flatGeo, warnMat, 4);
    const moltenMesh = makeMesh(this.flatGeo, moltenMat, 4);
    const sheathMesh = makeMesh(this.sheathGeo, sheathMat, 7);
    const coreMesh = makeMesh(this.coreGeo, coreMat, 8);
    const shockMesh = makeMesh(this.flatGeo, shockMat, 6);
    const ringsMesh = new InstancedMesh(this.ringGeo, ringMat, 3);
    ringsMesh.frustumCulled = false;
    ringsMesh.renderOrder = 8;

    root.add(warnMesh, moltenMesh, shockMesh, cloudMesh, skyCircleMesh, sheathMesh, coreMesh, ringsMesh);
    return {
      active: false, age: 0, targetPos: new Vector3(), root,
      cloudMesh, skyCircleMesh, warnMesh, moltenMesh, coreMesh, sheathMesh, ringsMesh, shockMesh,
      cloudMat, skyCircleMat, warnMat, moltenMat, coreMat, sheathMat, ringMat, shockMat,
      ticksDone: 0, explodesDone: 0, finaleDone: false, moteTimer: 0, ctx: null,
    };
  }

  cast(ctx: UltimateCastContext): void {
    const inst = this.pool[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_ACTIVE;
    if (inst.active && inst.ctx) this.endInstance(inst);

    const tx = ctx.aim.point.x;
    const tz = ctx.aim.point.z;
    const ty = ctx.aim.hit ? ctx.aim.point.y : sampleIslandHeight(tx, tz);

    inst.active = true;
    inst.age = 0;
    inst.targetPos.set(tx, ty, tz);
    inst.ticksDone = 0;
    inst.explodesDone = 0;
    inst.finaleDone = false;
    inst.moteTimer = 0;
    inst.ctx = ctx;

    inst.root.position.set(tx, ty, tz);
    inst.root.visible = true;
    inst.cloudMesh.position.set(0, SKY_HEIGHT + 0.9, 0);
    inst.skyCircleMesh.position.set(0, SKY_HEIGHT, 0);
    inst.warnMesh.position.set(0, 0.16, 0);
    inst.moltenMesh.position.set(0, 0.12, 0);
    inst.shockMesh.position.set(0, 0.34, 0);
    inst.warnMat.uniforms['uHostile']!.value = ctx.casterId === 'opponent' ? 1.0 : 0.0;
    inst.coreMesh.visible = false;
    inst.sheathMesh.visible = false;
    inst.ringsMesh.visible = false;
    inst.moltenMesh.visible = false;
    inst.shockMesh.visible = false;
    inst.warnMesh.visible = true;
    inst.cloudMesh.visible = true;
    inst.skyCircleMesh.visible = true;

    // 0–1.0 秒期間：主角施放觸發 0.5× 慢動作、鏡頭拉遠略仰與全畫面微暗
    if (ctx.casterId === 'player') {
      ctx.onSlowMo?.(PHASE_CHARGE, 0.5);
      ctx.onCameraFraming?.(1.0);
      ctx.onUltDim?.(1.0);
    }
    ctx.onCasterFloat(2.0, true);
  }

  /** 以真實時間 realDt 推進 0–1.0–3.0–3.6 秒三階段演出（讓 0.5× 慢動作只影響其他物件） */
  update(realDt: number, elapsed: number): void {
    this.motes.update(realDt);
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      inst.age += realDt;
      if (inst.age >= PHASE_TOTAL) {
        this.endInstance(inst);
        continue;
      }
      this.stepInstance(inst, realDt, elapsed);
    }
  }

  private stepInstance(inst: UltInstance, dt: number, elapsed: number): void {
    const ctx = inst.ctx!;
    const t = inst.age;
    inst.cloudMat.uniforms['uTime']!.value = elapsed;
    inst.skyCircleMat.uniforms['uTime']!.value = elapsed;
    inst.warnMat.uniforms['uTime']!.value = elapsed;
    inst.moltenMat.uniforms['uTime']!.value = elapsed;
    inst.coreMat.uniforms['uTime']!.value = elapsed;
    inst.sheathMat.uniforms['uTime']!.value = elapsed;
    inst.ringMat.uniforms['uTime']!.value = elapsed;

    // 天空雲層裂開＋直徑 20 m 金白法陣（0–1 s 展開，1–3 s 強輝維持，3–3.6 s 淡散）
    const openT = Math.min(1, t / PHASE_CHARGE);
    const closeFade = t > PHASE_PILLAR_END ? Math.max(0, 1 - (t - PHASE_PILLAR_END) / 0.6) : 1;
    const skyScale = SKY_CIRCLE_DIAM * (0.35 + 0.65 * (1 - Math.pow(1 - openT, 2.5)));
    inst.skyCircleMesh.scale.set(skyScale, 1, skyScale);
    inst.skyCircleMesh.rotation.y += dt * 0.65;
    inst.skyCircleMat.uniforms['uOpacity']!.value = Math.min(1, openT * 2.4) * closeFade;
    inst.cloudMesh.scale.set(SKY_CIRCLE_DIAM * 2.1, 1, SKY_CIRCLE_DIAM * 2.1);
    inst.cloudMat.uniforms['uOpen']!.value = openT;
    inst.cloudMat.uniforms['uOpacity']!.value = Math.min(1, openT * 2.0) * closeFade * 0.92;

    if (t < PHASE_CHARGE) {
      // 階段一（0–1.0 s）：浮空 2 m 舉手蓄力、1 秒落點預警圈收斂
      const lift = 2.0 * (1 - Math.pow(1 - openT, 2.2));
      ctx.onCasterFloat(lift, true);
      inst.warnMesh.visible = true;
      inst.warnMesh.scale.set(MOLTEN_DIAM, 1, MOLTEN_DIAM);
      inst.warnMat.uniforms['uProgress']!.value = openT;
      inst.warnMat.uniforms['uOpacity']!.value = Math.min(1, openT * 5.0);
      if (ctx.casterId === 'player') ctx.onUltDim?.(Math.min(1, openT * 2.6));
      return;
    }

    inst.warnMesh.visible = false;
    if (ctx.casterId === 'player') {
      // 光柱降下後漸漸退去壓暗與拉遠鏡頭
      const relax = Math.max(0, 1 - (t - PHASE_CHARGE) * 1.4);
      ctx.onUltDim?.(relax * 0.55);
      ctx.onCameraFraming?.(t < 2.6 ? 0.65 : Math.max(0, (PHASE_TOTAL - t)));
    }

    if (t < PHASE_PILLAR_END) {
      // 階段二（1.0–3.0 s）：直徑 6 m 金白光柱降臨＋地面 12 m 熔化＋每 0.25 s 傷害＋連爆 3 次
      const p2 = (t - PHASE_CHARGE) / (PHASE_PILLAR_END - PHASE_CHARGE);
      const drop = Math.min(1, (t - PHASE_CHARGE) / 0.14);
      const casterY = Math.max(0, 2.0 * (1 - Math.min(1, (t - PHASE_CHARGE) / 0.45)));
      ctx.onCasterFloat(casterY, t < 1.35);

      inst.coreMesh.visible = true;
      inst.sheathMesh.visible = true;
      inst.ringsMesh.visible = true;
      inst.moltenMesh.visible = true;
      const pulseW = 1.0 + 0.06 * Math.sin(elapsed * 22.0);
      inst.coreMesh.scale.set(pulseW, drop, pulseW);
      inst.sheathMesh.scale.set(pulseW, drop, pulseW);
      inst.coreMesh.position.y = PILLAR_HEIGHT * (1 - drop);
      inst.sheathMesh.position.y = PILLAR_HEIGHT * (1 - drop);
      inst.coreMat.uniforms['uOpacity']!.value = 0.96;
      inst.sheathMat.uniforms['uOpacity']!.value = 0.86;

      const meltS = MOLTEN_DIAM * (0.45 + 0.55 * Math.min(1, p2 * 4.5));
      inst.moltenMesh.scale.set(meltS, 1, meltS);
      inst.moltenMat.uniforms['uOpacity']!.value = 0.94;
      this.updateRings(inst, elapsed, 1.0);

      this.stepPillarBarrage(inst, dt, t - PHASE_CHARGE);
      return;
    }

    // 階段三（3.0–3.6 s）：光柱收窄消失、終結大爆、20 m+ 衝擊波、強震與金白閃光（≤0.5）
    ctx.onCasterFloat(0, false);
    const p3 = (t - PHASE_PILLAR_END) / (PHASE_TOTAL - PHASE_PILLAR_END);
    if (!inst.finaleDone) {
      inst.finaleDone = true;
      this.triggerFinale(inst);
    }
    const narrow = Math.max(0.001, 1 - p3 * 2.2);
    inst.coreMesh.visible = narrow > 0.02;
    inst.sheathMesh.visible = narrow > 0.02;
    inst.ringsMesh.visible = narrow > 0.02;
    inst.coreMesh.scale.set(narrow, 1, narrow);
    inst.sheathMesh.scale.set(narrow, 1, narrow);
    inst.coreMat.uniforms['uOpacity']!.value = narrow * 0.9;
    inst.sheathMat.uniforms['uOpacity']!.value = narrow * 0.8;
    inst.moltenMat.uniforms['uOpacity']!.value = (1 - p3) * 0.85;
    this.updateRings(inst, elapsed, narrow);

    inst.shockMesh.visible = true;
    const waveDiam = 4.0 + (SHOCKWAVE_MAX_DIAM - 4.0) * (1 - Math.pow(1 - p3, 2.2));
    inst.shockMesh.scale.set(waveDiam, 1, waveDiam);
    inst.shockMat.uniforms['uOpacity']!.value = Math.min(1, p3 * 8.0) * Math.pow(1 - p3, 1.15);
  }

  private stepPillarBarrage(inst: UltInstance, dt: number, pillarElapsed: number): void {
    // 每 0.25 秒造成一次光柱傷害（8 段 × 225 = 1800）
    const expectedTicks = Math.min(8, Math.floor(pillarElapsed / COMBAT_CONST.ultTickInterval) + 1);
    while (inst.ticksDone < expectedTicks) {
      inst.ticksDone++;
      this.applyPillarDamage(inst, inst.ticksDone === 8);
    }
    // 1.0–3.0 秒內連續炸開 3 次 explode(ultimate) 並轟碎範圍內全部建築
    const explodeTimes = [0.0, 0.65, 1.32];
    while (inst.explodesDone < explodeTimes.length && pillarElapsed >= explodeTimes[inst.explodesDone]!) {
      this.triggerUltExplode(inst, inst.explodesDone);
      inst.explodesDone++;
    }
    inst.moteTimer -= dt;
    if (inst.moteTimer <= 0) {
      inst.moteTimer = 0.032;
      this.motes.spawnRising(inst.targetPos, 5.2, 7);
    }
  }

  private triggerFinale(inst: UltInstance): void {
    const ctx = inst.ctx!;
    const hit = inst.targetPos;
    const ult = EXPLOSION_PRESETS.ultimate;
    const broken = ctx.destruction.explode(hit, ult.radius + 2.5, ult.force + 1.5, 0.55);
    this.motes.spawnRising(hit, 7.5, 28);
    for (let k = 0; k < 56; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 8.5 + Math.random() * 16.0;
      this.sparks.spawn(
        hit.x + Math.cos(a) * 1.6, hit.y + 0.8 + Math.random() * 2.2, hit.z + Math.sin(a) * 1.6,
        Math.cos(a) * spd, 4.5 + Math.random() * 11.5, Math.sin(a) * spd,
        k % 2 === 0 ? WHITE_SPARK : GOLD_SPARK,
        0.30 + Math.random() * 0.34, 0.55 + Math.random() * 0.55, 10.5, 0.72,
      );
    }
    // 最後一下大爆：強震屏＋全畫面金白閃光（峰值 0.48 ≤ 0.5）
    ctx.onScreenFlash?.(0.48, 'ultimate');
    ctx.onImpact(broken, 0.96, 0.42);
  }

  private triggerUltExplode(inst: UltInstance, waveIdx: number): void {
    const ctx = inst.ctx!;
    const hit = inst.targetPos;
    const ult = EXPLOSION_PRESETS.ultimate;
    // 主爆心＋偏移補炸（涵蓋 12 m 熔化圈內較高建築，確保範圍內建築全部爆破）
    let broken = ctx.destruction.explode(hit, ult.radius, ult.force, ult.upward);
    this.tmpBlast.set(hit.x, hit.y + 3.2 + waveIdx * 2.4, hit.z);
    broken += ctx.destruction.explode(this.tmpBlast, ult.radius, ult.force, ult.upward);
    if (waveIdx === 1) {
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2;
        this.tmpBlast.set(hit.x + Math.cos(a) * 4.2, hit.y + 1.6, hit.z + Math.sin(a) * 4.2);
        broken += ctx.destruction.explode(this.tmpBlast, ult.radius * 0.85, ult.force, ult.upward);
      }
    }
    if (broken > 0) ctx.onWorldHit?.(hit, true);
    ctx.onImpact(broken, 0.55, 0.28);
  }

  private applyPillarDamage(inst: UltInstance, isFinale: boolean): void {
    const ctx = inst.ctx!;
    const hit = inst.targetPos;
    const hitR = isFinale ? COMBAT_CONST.ultFinisherRadius : COMBAT_CONST.ultPillarRadius + 2.4;
    for (const t of ctx.targets) {
      if (!t.alive || t.id === ctx.casterId) continue;
      const dx = t.position.x - hit.x;
      const dz = t.position.z - hit.z;
      const dist = Math.hypot(dx, dz);
      if (dist > hitR + t.radius) continue;
      if (t.position.y > hit.y + PILLAR_HEIGHT || t.position.y + t.height < hit.y - 2.0) continue;
      const invD = dist > 0.05 ? 1 / dist : 1;
      // 持續段僅輕微浮空壓制避免將目標提前推出柱外，最後一段再向外大爆擊飛
      const kb = isFinale
        ? new Vector3(dx * invD * COMBAT_CONST.ultKnockbackXZ, COMBAT_CONST.ultKnockbackY, dz * invD * COMBAT_CONST.ultKnockbackXZ)
        : new Vector3(0, 1.4, 0);
      ctx.onDamage({
        targetId: t.id, attackerId: ctx.casterId,
        amount: COMBAT_CONST.ultTickDamage, kind: 'ultimate',
        hitPos: t.position.clone().setY(t.position.y + 1.6),
        knockback: kb,
        slowSec: 0,
      });
    }
  }

  private updateRings(inst: UltInstance, elapsed: number, scaleMul: number): void {
    inst.ringMat.uniforms['uOpacity']!.value = 0.92 * scaleMul;
    for (let k = 0; k < 3; k++) {
      const y = 2.2 + k * 4.6 + Math.sin(elapsed * 3.8 + k * 2.1) * 0.85;
      const dir = k % 2 === 0 ? 1 : -1;
      this.quat.setFromAxisAngle(UP, elapsed * (2.6 + k * 0.9) * dir);
      const rScale = (0.95 + k * 0.14 + Math.sin(elapsed * 5.0 + k) * 0.05) * scaleMul;
      this.pos.set(0, y, 0);
      this.sc.set(rScale, 1, rScale);
      this.m4.compose(this.pos, this.quat, this.sc);
      inst.ringsMesh.setMatrixAt(k, this.m4);
    }
    inst.ringsMesh.instanceMatrix.needsUpdate = true;
  }

  private endInstance(inst: UltInstance): void {
    const ctx = inst.ctx;
    inst.active = false;
    inst.root.visible = false;
    inst.ctx = null;
    if (ctx) {
      ctx.onCasterFloat(0, false);
      if (ctx.casterId === 'player') {
        ctx.onCameraFraming?.(0);
        ctx.onUltDim?.(0);
      }
    }
  }

  /** 收集預警與活躍光柱作為 AI 閃避威脅 */
  collectHazards(out: SkillHazard[]): void {
    for (const inst of this.pool) {
      if (!inst.active || !inst.ctx) continue;
      out.push({
        casterId: inst.ctx.casterId, kind: 'ultimate',
        pos: inst.targetPos, dir: DOWN, radius: 7.0, remainingRange: 2.0,
      });
    }
  }

  /** 預熱大招天空法陣、裂雲、光柱、旋轉光環、熔地、衝擊波、預警圈與上升光粒 */
  warmup(anchor: Vector3): void {
    const inst = this.pool[0];
    if (inst) {
      inst.root.position.copy(anchor);
      inst.root.visible = true;
      inst.cloudMesh.position.set(0, 6, 0); inst.cloudMesh.scale.set(14, 1, 14);
      inst.skyCircleMesh.position.set(0, 5.5, 0); inst.skyCircleMesh.scale.set(10, 1, 10);
      inst.warnMesh.scale.set(8, 1, 8); inst.moltenMesh.scale.set(8, 1, 8); inst.shockMesh.scale.set(10, 1, 10);
      inst.cloudMesh.visible = inst.skyCircleMesh.visible = inst.warnMesh.visible = true;
      inst.moltenMesh.visible = inst.coreMesh.visible = inst.sheathMesh.visible = true;
      inst.ringsMesh.visible = inst.shockMesh.visible = true;
      inst.cloudMat.uniforms['uOpacity']!.value = 0.6;
      inst.skyCircleMat.uniforms['uOpacity']!.value = 0.6;
      inst.warnMat.uniforms['uOpacity']!.value = 0.6;
      inst.moltenMat.uniforms['uOpacity']!.value = 0.6;
      inst.coreMat.uniforms['uOpacity']!.value = 0.6;
      inst.sheathMat.uniforms['uOpacity']!.value = 0.6;
      inst.shockMat.uniforms['uOpacity']!.value = 0.6;
      this.updateRings(inst, 0.25, 1.0);
    }
    this.motes.spawnRising(anchor, 3.0, 6);
    this.motes.update(0.02);
  }

  reset(): void {
    for (const inst of this.pool) this.endInstance(inst);
    this.motes.reset();
  }

  dispose(): void {
    this.flatGeo.dispose(); this.coreGeo.dispose(); this.sheathGeo.dispose(); this.ringGeo.dispose();
    this.motes.dispose();
    for (const inst of this.pool) {
      inst.cloudMat.dispose(); inst.skyCircleMat.dispose(); inst.warnMat.dispose();
      inst.moltenMat.dispose(); inst.coreMat.dispose(); inst.sheathMat.dispose();
      inst.ringMat.dispose(); inst.shockMat.dispose();
    }
  }
}
