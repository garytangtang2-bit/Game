import { MathUtils } from 'three';
import type { BossRig } from './BossRig';
import type { BossArmSide, BossPoseDriver, BossPoseInput } from './types';

function smoothstep(a: number, b: number, x: number): number {
  const t = MathUtils.clamp((x - a) / Math.max(1e-5, b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * 巨型石魔像基本姿勢驅動實作（T9c 基礎版本，供 T9c2 動畫 agent 打磨或直接替換）：
 * - 以狀態與正規化進度 0..1 透過平滑 lerp 驅動全部骨骼關節；
 * - 確保每招預警、出手、收招與判定時間嚴格對齊；
 * - 於步行落腳相位觸發 `onFootStomp` 回呼。
 */
export class BasicBossPoseDriver implements BossPoseDriver {
  private lastStompStep = -1;

  reset(): void {
    this.lastStompStep = -1;
  }

  applyPose(
    rig: BossRig,
    input: BossPoseInput,
    onFootStomp?: (footSide: BossArmSide) => void,
  ): void {
    const k = Math.min(1, Math.max(0.05, input.dt * 11));
    const { state, progress: p, elapsed, walkPhase, activeArm } = input;

    // 預設目標角度（中性站姿）
    let pelvisY = 6.2;
    let pelvisPitch = 0;
    let pelvisYaw = 0;
    let pelvisRoll = 0;
    let spinePitch = 0.04;
    let spineYaw = 0;
    let chestPitch = 0.03;
    let chestYaw = 0;
    let headPitch = 0;
    let headYaw = 0;
    let flapOpen = 0;

    let shLX = 0.08, shLZ = 0.16, elLX = -0.35;
    let shRX = 0.08, shRZ = -0.16, elRX = -0.35;
    let thLX = 0, knLX = 0.12;
    let thRX = 0, knRX = 0.12;

    // 慢呼吸微幅起伏（idle / walk / turn 共用基底）
    const breath = Math.sin(elapsed * 1.8) * 0.14;
    pelvisY += breath;
    chestPitch += Math.sin(elapsed * 1.8 - 0.6) * 0.025;

    // 頭部輕微朝向玩家
    const lookYaw = MathUtils.clamp(Math.atan2(-input.playerLocalPos.x, -input.playerLocalPos.z), -0.65, 0.65);
    const lookPitch = MathUtils.clamp(Math.atan2(input.playerLocalPos.y - 13.0, Math.hypot(input.playerLocalPos.x, input.playerLocalPos.z) + 1), -0.35, 0.35);
    headYaw = lookYaw * 0.55;
    headPitch = lookPitch * 0.5;

    if (state === 'rise') {
      // 開局 2–3 秒：岩石由地面升起合體（0..0.72），末段挺身昂首咆哮（0.72..1.0）
      const assembleT = smoothstep(0.0, 0.74, p);
      rig.setRiseAssembly(assembleT);
      const roarT = smoothstep(0.72, 0.90, p) * (1 - smoothstep(0.92, 1.0, p));
      pelvisY = MathUtils.lerp(4.0, 6.2, assembleT);
      spinePitch = MathUtils.lerp(0.35, -0.22 * roarT, assembleT);
      headPitch = -0.32 * roarT;
      shLX = -0.65 * roarT; shLZ = 0.65 * roarT + 0.16;
      shRX = -0.65 * roarT; shRZ = -0.65 * roarT - 0.16;
    } else {
      rig.setRiseAssembly(1);
    }

    if (state === 'walk') {
      const s = Math.sin(walkPhase);
      const c = Math.cos(walkPhase);
      pelvisY = 6.08 + Math.abs(c) * 0.24;
      pelvisRoll = s * 0.065;
      spineYaw = -s * 0.11;
      thLX = s * 0.44;
      knLX = Math.max(0.08, -c * 0.45 + 0.18);
      thRX = -s * 0.44;
      knRX = Math.max(0.08, c * 0.45 + 0.18);
      shLX = -s * 0.36;
      shRX = s * 0.36;
      elLX = -0.42 + s * 0.14;
      elRX = -0.42 - s * 0.14;

      // 每半個步行週期觸發一次重踏事件
      const stepIdx = Math.floor(walkPhase / Math.PI);
      if (stepIdx !== this.lastStompStep) {
        this.lastStompStep = stepIdx;
        onFootStomp?.(stepIdx % 2 === 0 ? 'left' : 'right');
      }
    } else if (state === 'turn') {
      const dir = Math.sign(input.turnDelta);
      headYaw = dir * 0.42;
      chestYaw = dir * 0.26;
      pelvisRoll = -dir * 0.04;
      const step = Math.sin(elapsed * 4.2);
      thLX = step * 0.22;
      thRX = -step * 0.22;
    } else if (state === 'smash') {
      // 0..0.57 舉拳蓄力，0.57..0.72 猛力砸地，0.72..1.0 收拳回位
      const raise = smoothstep(0, 0.54, p);
      const slam = smoothstep(0.56, 0.70, p);
      const rec = smoothstep(0.78, 1.0, p);
      const hold = (1 - rec);
      const isRight = activeArm === 'right';
      spinePitch = (-0.28 * raise + 0.62 * slam) * hold;
      pelvisY = 6.2 - 0.65 * slam * hold;
      if (isRight) {
        shRX = (-2.45 * raise + 3.15 * slam) * hold;
        elRX = (-0.25 * raise - 0.15 * slam) * hold - 0.2;
        shLX = 0.25 * raise * hold;
      } else {
        shLX = (-2.45 * raise + 3.15 * slam) * hold;
        elLX = (-0.25 * raise - 0.15 * slam) * hold - 0.2;
        shRX = 0.25 * raise * hold;
      }
    } else if (state === 'sweep') {
      // 0..0.52 向側面扭身蓄力，0.52..0.76 橫掃 120°，0.76..1.0 回位
      const wind = smoothstep(0, 0.50, p);
      const swing = smoothstep(0.51, 0.75, p);
      const rec = smoothstep(0.80, 1.0, p);
      const hold = 1 - rec;
      const sign = activeArm === 'right' ? 1 : -1;
      spineYaw = (-0.75 * wind + 1.65 * swing) * sign * hold;
      chestYaw = (-0.35 * wind + 0.70 * swing) * sign * hold;
      spinePitch = 0.18 * hold;
      if (activeArm === 'right') {
        shRX = -0.35 * hold;
        shRZ = (-1.35 * wind + 0.25 * swing) * hold - 0.16;
        elRX = -0.22;
      } else {
        shLX = -0.35 * hold;
        shLZ = (1.35 * wind - 0.25 * swing) * hold + 0.16;
        elLX = -0.22;
      }
    } else if (state === 'throw') {
      // 0..0.42 彎身撬岩，0.42..0.75 舉岩過頭，0.75..1.0 擲出
      const bend = smoothstep(0, 0.36, p) * (1 - smoothstep(0.38, 0.56, p));
      const hoist = smoothstep(0.36, 0.68, p) * (1 - smoothstep(0.72, 0.86, p));
      const hurl = smoothstep(0.68, 0.84, p) * (1 - smoothstep(0.88, 1.0, p));
      pelvisY = 6.2 - 1.15 * bend;
      spinePitch = 0.68 * bend - 0.22 * hoist + 0.35 * hurl;
      shLX = 0.95 * bend - 2.25 * hoist + 0.55 * hurl;
      shRX = 0.95 * bend - 2.25 * hoist + 0.55 * hurl;
      shLZ = 0.35 - 0.22 * hoist;
      shRZ = -0.35 + 0.22 * hoist;
    } else if (state === 'beam') {
      // 雙臂張開、胸口石板敞開露出發光核心
      const open = smoothstep(0, 0.32, p) * (1 - smoothstep(0.88, 1.0, p));
      flapOpen = open;
      spinePitch = -0.14 * open;
      chestYaw = lookYaw * 0.45 * open;
      shLX = -0.35 * open; shLZ = 0.16 + 0.95 * open;
      shRX = -0.35 * open; shRZ = -0.16 - 0.95 * open;
    } else if (state === 'enraged') {
      const roar = Math.sin(Math.min(1, p) * Math.PI);
      spinePitch = -0.26 * roar;
      headPitch = -0.38 * roar;
      shLX = -0.95 * roar; shLZ = 0.16 + 0.82 * roar;
      shRX = -0.95 * roar; shRZ = -0.16 - 0.82 * roar;
      flapOpen = roar * 0.6;
    } else if (state === 'hitReact') {
      const recoil = Math.sin(Math.min(1, p) * Math.PI) * Math.max(0.35, input.hitIntensity);
      spinePitch = -0.24 * recoil;
      headPitch = -0.22 * recoil;
    } else if (state === 'death') {
      const kneel = smoothstep(0, 0.45, p);
      const fall = smoothstep(0.42, 0.92, p);
      pelvisY = 6.2 - 2.6 * kneel - 2.3 * fall;
      pelvisPitch = 0.35 * kneel + 0.72 * fall;
      spinePitch = 0.42 * kneel + 0.35 * fall;
      headPitch = 0.5 * kneel;
      thLX = -0.65 * kneel; knLX = 1.25 * kneel;
      thRX = -0.55 * kneel; knRX = 1.15 * kneel;
      shLX = 0.65 * kneel; shRX = 0.65 * kneel;
    }

    // 套用平滑插值至各骨骼關節
    rig.pelvis.position.y = MathUtils.lerp(rig.pelvis.position.y, pelvisY, k);
    rig.pelvis.rotation.set(
      MathUtils.lerp(rig.pelvis.rotation.x, pelvisPitch, k),
      MathUtils.lerp(rig.pelvis.rotation.y, pelvisYaw, k),
      MathUtils.lerp(rig.pelvis.rotation.z, pelvisRoll, k),
    );
    rig.spine.rotation.set(
      MathUtils.lerp(rig.spine.rotation.x, spinePitch, k),
      MathUtils.lerp(rig.spine.rotation.y, spineYaw, k),
      0,
    );
    rig.chest.rotation.set(
      MathUtils.lerp(rig.chest.rotation.x, chestPitch, k),
      MathUtils.lerp(rig.chest.rotation.y, chestYaw, k),
      0,
    );
    rig.head.rotation.set(
      MathUtils.lerp(rig.head.rotation.x, headPitch, k),
      MathUtils.lerp(rig.head.rotation.y, headYaw, k),
      0,
    );
    rig.coreFlapL.rotation.y = MathUtils.lerp(rig.coreFlapL.rotation.y, -flapOpen * 1.1, k);
    rig.coreFlapR.rotation.y = MathUtils.lerp(rig.coreFlapR.rotation.y, flapOpen * 1.1, k);

    rig.shoulderL.rotation.set(MathUtils.lerp(rig.shoulderL.rotation.x, shLX, k), 0, MathUtils.lerp(rig.shoulderL.rotation.z, shLZ, k));
    rig.forearmL.rotation.x = MathUtils.lerp(rig.forearmL.rotation.x, elLX, k);
    rig.shoulderR.rotation.set(MathUtils.lerp(rig.shoulderR.rotation.x, shRX, k), 0, MathUtils.lerp(rig.shoulderR.rotation.z, shRZ, k));
    rig.forearmR.rotation.x = MathUtils.lerp(rig.forearmR.rotation.x, elRX, k);

    rig.thighL.rotation.x = MathUtils.lerp(rig.thighL.rotation.x, thLX, k);
    rig.shinL.rotation.x = MathUtils.lerp(rig.shinL.rotation.x, knLX, k);
    rig.thighR.rotation.x = MathUtils.lerp(rig.thighR.rotation.x, thRX, k);
    rig.shinR.rotation.x = MathUtils.lerp(rig.shinR.rotation.x, knRX, k);
  }
}
