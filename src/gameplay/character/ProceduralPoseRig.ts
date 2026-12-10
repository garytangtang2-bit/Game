import { type Object3D, Quaternion, Vector3 } from 'three';
import { onCastPhase, type CastChargeKind, type CastPhase } from '../../skills/SkillManager';

/**
 * 待機手臂向內收（弧度）：KayKit 待機動作上臂只向下斜約 24°、前臂 53°，手臂拉長後由後面睇手肘向外撐似稻草人。
 * 以角色前方為軸將上臂向身體收，施法／加速飛行時淡出
 */
const ARM_RELAX_RAD = 0.62;
const tmpQ = new Quaternion();
const tmpParentQ = new Quaternion();
const tmpAxis = new Vector3();
const tmpFwd = new Vector3();

interface SpringVal {
  value: number;
  vel: number;
}

/** 二階彈簧阻尼步進（平滑且帶自然慣性，不突跳） */
function stepSpring(s: SpringVal, target: number, stiffness: number, damping: number, dt: number): number {
  const step = Math.min(dt, 0.05);
  const acc = (target - s.value) * stiffness - s.vel * damping;
  s.vel += acc * step;
  s.value += s.vel * step;
  return s.value;
}

export interface PoseUpdateInput {
  readonly dt: number;
  readonly isFlying: boolean;
  readonly isBoosting: boolean;
  readonly localFwd: number;
  readonly localRight: number;
  readonly localAccelX: number;
  readonly grounded: boolean;
  readonly phase: number;
  /** true 時已由每招專屬關鍵幀施法動畫驅動上肢，停用舊版通用施法疊加避免互相拉扯 */
  readonly isDedicatedCastActive?: boolean;
}

/**
 * 程序化骨骼姿勢疊加器（疊於 KayKit 動畫之上，每幀於 anim.update 之後執行）：
 * 1. 飛行姿勢：前傾最多 35°、轉彎側傾最多 30°（彈簧阻尼）；懸停微浮放鬆；加速身體拉直、雙手向後；
 * 2. 降落緩衝：落地時短暫屈膝與骨盆微降；
 * 3. 施法姿勢：訂閱 SkillManager.onCastPhase（charge／release／recover）驅動身體前傾、手臂展開與法杖舉起。
 */
export class ProceduralPoseRig {
  private spine: Object3D | null = null;
  private chest: Object3D | null = null;
  private upperArmL: Object3D | null = null;
  private lowerArmL: Object3D | null = null;
  private upperArmR: Object3D | null = null;
  private lowerArmR: Object3D | null = null;
  private upperLegL: Object3D | null = null;
  private lowerLegL: Object3D | null = null;
  private upperLegR: Object3D | null = null;
  private lowerLegR: Object3D | null = null;

  private readonly pitchSpring: SpringVal = { value: 0, vel: 0 };
  private readonly bankSpring: SpringVal = { value: 0, vel: 0 };
  private readonly boostSpring: SpringVal = { value: 0, vel: 0 };
  private readonly hoverSpring: SpringVal = { value: 0, vel: 0 };
  /** 手臂內收權重（1＝完全內收，施法／加速時收返 0） */
  private readonly armRelaxSpring: SpringVal = { value: 1, vel: 0 };
  private model: Object3D | null = null;
  private readonly landSpring: SpringVal = { value: 0, vel: 0 };
  private landImpulseTimer = 0;
  /** T13b 受擊後仰／側閃彈簧（正值＝向後仰／向右側） */
  private readonly hurtBackSpring: SpringVal = { value: 0, vel: 0 };
  private readonly hurtSideSpring: SpringVal = { value: 0, vel: 0 };
  /**
   * 出手衝勁彈簧（Gary 12-11：施法動作偏直身）：每次 release 向前踢一下（正值＝上身前壓），
   * 欠阻尼返 0 → 前壓約 8–14° 之後輕微後仰回彈（follow-through）。專屬施法動畫期間都疊加。
   */
  private readonly castLungeSpring: SpringVal = { value: 0, vel: 0 };

  private castPhase: CastPhase | 'none' = 'none';
  private castKind: CastChargeKind = 'fire';
  private castProgress = 0;
  private castWeight = 0;
  private castReleaseFlash = 0;
  private readonly unsubCast: () => void;
  /**
   * 防累加：每格記低動畫寫入後嘅基礎姿勢同我哋加完偏移嘅結果。
   * 如果下一格骨骼仍然等於上格結果（即動畫混合器冇覆寫呢條骨，例如企定攻擊＋防禦後上半身冇 clip 驅動），
   * 先還原返基礎姿勢再加偏移，避免 += 每格疊加令上半身不停轉（Gary 12-10 bug 片）。
   */
  private poseBones: Object3D[] = [];
  private readonly poseBase: Quaternion[] = [];
  private readonly posePost: Quaternion[] = [];
  private posePostValid = false;

  constructor() {
    this.unsubCast = onCastPhase((kind, phase, progress) => {
      this.castKind = kind;
      this.castPhase = phase;
      this.castProgress = progress;
      if (phase === 'release') {
        this.castReleaseFlash = 1;
        // 重招（大招／土／雷）壓得深啲；普攻細少少，連發唔會點頭點到暈
        const heavy = kind === 'ultimate' || kind === 'earth' || kind === 'lightning';
        this.castLungeSpring.vel += kind === 'basic' ? 2.6 : heavy ? 5.0 : 4.0;
      }
    });
  }

  bind(model: Object3D): void {
    this.model = model;
    this.spine = model.getObjectByName('spine') ?? null;
    this.chest = model.getObjectByName('chest') ?? null;
    this.upperArmL = model.getObjectByName('upperarml') ?? null;
    this.lowerArmL = model.getObjectByName('lowerarml') ?? null;
    this.upperArmR = model.getObjectByName('upperarmr') ?? null;
    this.lowerArmR = model.getObjectByName('lowerarmr') ?? null;
    this.upperLegL = model.getObjectByName('upperlegl') ?? null;
    this.lowerLegL = model.getObjectByName('lowerlegl') ?? null;
    this.upperLegR = model.getObjectByName('upperlegr') ?? null;
    this.lowerLegR = model.getObjectByName('lowerlegr') ?? null;
    this.poseBones = [this.spine, this.chest, this.upperArmL, this.lowerArmL, this.upperArmR, this.lowerArmR,
      this.upperLegL, this.lowerLegL, this.upperLegR, this.lowerLegR].filter((b): b is Object3D => b !== null);
    this.poseBase.length = 0;
    this.posePost.length = 0;
    for (let i = 0; i < this.poseBones.length; i++) {
      this.poseBase.push(new Quaternion());
      this.posePost.push(new Quaternion());
    }
    this.posePostValid = false;
  }

  /** 觸發降落屈膝緩衝（由落地或 onFlightExit 呼叫） */
  triggerLandingCushion(strength = 1.0): void {
    this.landImpulseTimer = 0.24;
    this.landSpring.vel = Math.max(this.landSpring.vel, 5.2 * Math.min(1.3, strength));
  }

  /**
   * 受擊彈簧衝量：back＝本地向後被推分量、side＝本地向右被推分量（已歸一），strength 0..1.6。
   * 上身順住受力方向彈開（胸口中招向後仰），彈簧阻尼約 0.3 秒收返。
   */
  triggerHurtRecoil(back: number, side: number, strength: number): void {
    this.hurtBackSpring.vel += back * 9.5 * strength;
    this.hurtSideSpring.vel += side * 8.0 * strength;
  }

  get pitchRad(): number { return this.pitchSpring.value; }
  get bankRad(): number { return this.bankSpring.value; }
  get hipCushionY(): number { return -Math.max(0, this.landSpring.value) * 0.13; }

  update(inp: PoseUpdateInput): void {
    const dt = inp.dt;
    if (dt <= 0) return;

    // 1) 飛行前傾（最多 35° = 0.61 rad）與轉彎側傾（最多 30° = 0.52 rad）
    const speedRatio = Math.max(-0.5, Math.min(1.0, inp.localFwd / (inp.isBoosting ? 24 : 13)));
    const maxPitch = (35 * Math.PI) / 180;
    const maxBank = (30 * Math.PI) / 180;
    const targetPitch = inp.isFlying
      ? Math.max(-maxPitch, Math.min(0.26, -speedRatio * (inp.isBoosting ? maxPitch : 0.44)))
      : 0;
    // 地面（T13b）：急轉身／急變向時按側向加速度向內傾，最多約 6°，有重量感又唔會甩到跌
    const groundLean = inp.grounded ? 0.105 : 0.05;
    const targetBank = inp.isFlying
      ? Math.max(-maxBank, Math.min(maxBank, -(inp.localRight * 0.032 + inp.localAccelX * 0.015)))
      : Math.max(-groundLean, Math.min(groundLean, -inp.localAccelX * 0.0028));

    stepSpring(this.pitchSpring, targetPitch, 48, 11.5, dt);
    stepSpring(this.bankSpring, targetBank, 52, 11.0, dt);
    stepSpring(this.boostSpring, inp.isFlying && inp.isBoosting ? 1 : 0, 56, 12.5, dt);
    const hovering = inp.isFlying && !inp.isBoosting && Math.abs(inp.localFwd) < 3.5;
    stepSpring(this.hoverSpring, hovering ? 1 : 0, 32, 9.5, dt);

    // 2) 降落屈膝緩衝彈簧
    this.landImpulseTimer = Math.max(0, this.landImpulseTimer - dt);
    const landTarget = this.landImpulseTimer > 0 ? 0.92 : 0;
    stepSpring(this.landSpring, landTarget, 78, 13.5, dt);
    stepSpring(this.hurtBackSpring, 0, 120, 13, dt);
    stepSpring(this.hurtSideSpring, 0, 120, 13, dt);
    // 欠阻尼（ζ≈0.47）：約 0.12 s 去到最前，0.35 s 輕微後仰回彈，0.6 s 回正
    stepSpring(this.castLungeSpring, 0, 90, 9, dt);

    // 3) 施法姿勢權重平滑
    const castTarget = this.castPhase === 'charge' ? 0.45 + this.castProgress * 0.55
      : this.castPhase === 'release' ? 1.0
      : this.castPhase === 'recover' ? Math.max(0, 1 - this.castProgress) * 0.6
      : 0;
    this.castWeight += (castTarget - this.castWeight) * Math.min(1, dt * 14);
    this.castReleaseFlash = Math.max(0, this.castReleaseFlash - dt * 4.5);
    if (this.castPhase === 'recover' && this.castProgress >= 0.99) this.castPhase = 'none';

    // 專屬施法動畫由 rest pose 計，唔需要內收；通用施法、加速飛行時手臂要展開
    const relaxTarget = inp.isDedicatedCastActive
      ? 0
      : Math.max(0, (inp.isFlying ? 0.5 : 1) - this.castWeight * 1.6 - Math.max(0, this.boostSpring.value));
    stepSpring(this.armRelaxSpring, relaxTarget, 60, 15, dt);
    // 動畫冇覆寫嘅骨骼先還原基礎姿勢（防止偏移逐格累加）
    for (let i = 0; i < this.poseBones.length; i++) {
      const q = this.poseBones[i]!.quaternion;
      if (this.posePostValid && Math.abs(q.dot(this.posePost[i]!)) > 1 - 1e-10) q.copy(this.poseBase[i]!);
      this.poseBase[i]!.copy(q);
    }
    this.applyBoneOffsets(inp.isFlying, inp.phase, Boolean(inp.isDedicatedCastActive));
    this.applyArmRelax();
    for (let i = 0; i < this.poseBones.length; i++) this.posePost[i]!.copy(this.poseBones[i]!.quaternion);
    this.posePostValid = true;
  }

  private applyBoneOffsets(isFlying: boolean, phase: number, suppressGenericCast: boolean): void {
    const boost = Math.max(0, this.boostSpring.value);
    const hover = Math.max(0, this.hoverSpring.value);
    const crouch = Math.max(0, this.landSpring.value);
    const cast = suppressGenericCast ? 0 : this.castWeight;
    const rel = suppressGenericCast ? 0 : this.castReleaseFlash;
    const heavyCast = this.castKind === 'ultimate' || this.castKind === 'earth' || this.castKind === 'lightning' ? 1.25 : 1.0;

    // 脊椎與胸腔：加速拉直、降落微前傾、蓄力微後仰蓄勢、釋放前壓
    // 受擊：向後仰（rotation.x 負）＋側閃（rotation.z 負＝向右，同飛行側傾同一慣例）
    const hurtBack = this.hurtBackSpring.value;
    const hurtSide = this.hurtSideSpring.value;
    const lunge = this.castLungeSpring.value;
    if (this.spine) {
      this.spine.rotation.x += lunge * 0.55 + -boost * 0.14 + crouch * 0.16 + (rel * 0.24 - cast * 0.08) * heavyCast - hurtBack * 0.45;
      this.spine.rotation.z += -hurtSide * 0.3;
    }
    if (this.chest) {
      this.chest.rotation.x += lunge * 0.4 + -boost * 0.12 + (rel * 0.18 - cast * 0.06) * heavyCast - hurtBack * 0.35;
      this.chest.rotation.z += this.bankSpring.value * 0.18 - hurtSide * 0.25;
    }

    // 雙臂：加速時向後拉平；懸停輕微放鬆擺動；施法時右手舉杖、左手聚能展開、釋放前推
    const idleWave = Math.sin(phase * 1.1) * 0.08 * hover;
    if (this.upperArmL) {
      this.upperArmL.rotation.x += boost * 0.72 + idleWave - cast * 0.55 * heavyCast + rel * 0.75;
      this.upperArmL.rotation.z += -hover * 0.22 - boost * 0.28 - cast * 0.38;
    }
    if (this.lowerArmL) {
      this.lowerArmL.rotation.x += -boost * 0.24 - cast * 0.32 + rel * 0.42;
    }
    if (this.upperArmR) {
      this.upperArmR.rotation.x += boost * 0.72 - idleWave - cast * 0.82 * heavyCast + rel * 0.92;
      this.upperArmR.rotation.z += hover * 0.22 + boost * 0.28 + cast * 0.34;
    }
    if (this.lowerArmR) {
      this.lowerArmR.rotation.x += -boost * 0.24 - cast * 0.40 + rel * 0.46;
    }

    // 雙腿：加速拉直後拖、懸停微屈放鬆、降落明顯屈膝緩衝
    const legRelax = isFlying ? hover * 0.24 - boost * 0.28 : 0;
    const kneeBend = (isFlying ? hover * 0.32 - boost * 0.22 : 0) + crouch * 0.62;
    const thighLift = legRelax - crouch * 0.36;
    if (this.upperLegL) this.upperLegL.rotation.x += thighLift + Math.sin(phase) * 0.05 * hover;
    if (this.upperLegR) this.upperLegR.rotation.x += thighLift - Math.sin(phase) * 0.05 * hover;
    if (this.lowerLegL) this.lowerLegL.rotation.x += kneeBend;
    if (this.lowerLegR) this.lowerLegR.rotation.x += kneeBend;
  }

  /** 以角色前方（世界）為軸，喺上臂父骨空間將上臂向身體旋轉 */
  private applyArmRelax(): void {
    const w = Math.max(0, Math.min(1, this.armRelaxSpring.value));
    if (w < 0.001 || !this.model) return;
    this.model.getWorldQuaternion(tmpQ);
    tmpFwd.set(0, 0, 1).applyQuaternion(tmpQ);
    const arms: [Object3D | null, number][] = [[this.upperArmL, -1], [this.upperArmR, 1]];
    for (const [arm, sign] of arms) {
      if (!arm || !arm.parent) continue;
      arm.parent.getWorldQuaternion(tmpParentQ);
      tmpAxis.copy(tmpFwd).applyQuaternion(tmpParentQ.invert()).normalize();
      tmpQ.setFromAxisAngle(tmpAxis, sign * ARM_RELAX_RAD * w);
      arm.quaternion.premultiply(tmpQ);
    }
  }

  reset(): void {
    this.pitchSpring.value = this.pitchSpring.vel = 0;
    this.bankSpring.value = this.bankSpring.vel = 0;
    this.boostSpring.value = this.boostSpring.vel = 0;
    this.hoverSpring.value = this.hoverSpring.vel = 0;
    this.landSpring.value = this.landSpring.vel = 0;
    this.landImpulseTimer = 0;
    this.hurtBackSpring.value = this.hurtBackSpring.vel = 0;
    this.hurtSideSpring.value = this.hurtSideSpring.vel = 0;
    this.castLungeSpring.value = this.castLungeSpring.vel = 0;
    this.castPhase = 'none';
    this.castWeight = 0;
    this.castReleaseFlash = 0;
    this.posePostValid = false;
  }

  dispose(): void {
    this.unsubCast();
  }
}
