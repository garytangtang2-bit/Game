import { MathUtils } from 'three';
import { sampleHeavyWalk, smashSlamCurve, smoothstep, sweepCurve } from './BossAnimCurves';
import type { BossRig } from './BossRig';
import type { BossArmSide, BossPoseDriver, BossPoseInput } from './types';

/** 待機呼吸週期 3.5 秒（rad/s） */
const BREATH_OMEGA = (Math.PI * 2) / 3.5;

/**
 * 巨型石魔像程序化姿勢驅動（T9c2 強化版）：
 * 1) 待機：3.5 s 慢呼吸、岩塊間微浮動錯開、頭部偶爾轉向玩家
 * 2) 步行：重心左右轉移、盆骨沉浮、雙臂反向擺動、落地前減速＋0.1 s 停頓＋重踏事件
 * 3) 轉身：頭胸先行、盆骨與雙腳跟隨延遲 0.18–0.28 s
 * 4) 四大招式：重拳加速砸地＋0.06 s hit-stop、掃擊反扭＋慣性 overshoot、投石彎身撬岩＋跨步、光束開胸微震
 * 5) 受擊／弱點後退半步／狂暴咆哮／破土升起／跪地撐手崩塌死亡
 */
export class BasicBossPoseDriver implements BossPoseDriver {
  private lastStompStep = -999;
  private turnLeadChest = 0;
  private turnLagPelvis = 0;
  private gazeBlend = 0.6;
  private gazeTimer = 0;
  private gazeTarget = 0.7;

  reset(): void {
    this.lastStompStep = -999;
    this.turnLeadChest = 0;
    this.turnLagPelvis = 0;
    this.gazeBlend = 0.6;
    this.gazeTimer = 0;
    this.gazeTarget = 0.7;
  }

  applyPose(
    rig: BossRig,
    input: BossPoseInput,
    onFootStomp?: (footSide: BossArmSide) => void,
  ): void {
    const { state, progress: p, elapsed, walkPhase, activeArm, dt } = input;
    const baseK = Math.min(1, Math.max(0.05, dt * 11));

    // 中性大猩猩巨人站姿基底
    let pelvisX = 0;
    let pelvisY = 5.85;
    let pelvisZ = 0;
    let pelvisPitch = 0.04;
    let pelvisYaw = 0;
    let pelvisRoll = 0;
    let spinePitch = 0.08;
    let spineYaw = 0;
    let chestPitch = 0.05;
    let chestYaw = 0;
    let headPitch = 0.04;
    let headYaw = 0;
    let flapOpen = 0;

    let shLX = 0.14, shLZ = 0.18, elLX = -0.32;
    let shRX = 0.14, shRZ = -0.18, elRX = -0.32;
    let thLX = 0, knLX = 0.14;
    let thRX = 0, knRX = 0.14;
    let hitStopFreeze = false;

    // 1) 待機慢呼吸（週期約 3.5 s，狂暴時略加快）
    const breathOmega = input.enraged ? BREATH_OMEGA * 1.45 : BREATH_OMEGA;
    const breathSin = Math.sin(elapsed * breathOmega);
    const breathLag = Math.sin(elapsed * breathOmega - 0.65);
    pelvisY += breathSin * 0.16;
    chestPitch += breathLag * 0.032;
    shLZ += breathLag * 0.025;
    shRZ -= breathLag * 0.025;

    // 頭部偶爾轉向玩家（待機時每 2.2–3.8 s 切換注視或微偏，戰鬥招式時主動鎖定）
    const lookYaw = MathUtils.clamp(Math.atan2(-input.playerLocalPos.x, -input.playerLocalPos.z), -0.68, 0.68);
    const lookPitch = MathUtils.clamp(
      Math.atan2(input.playerLocalPos.y - 12.6, Math.hypot(input.playerLocalPos.x, input.playerLocalPos.z) + 1),
      -0.35, 0.35,
    );
    this.gazeTimer -= dt;
    if (this.gazeTimer <= 0) {
      this.gazeTimer = 2.0 + ((Math.floor(elapsed * 7) % 5) * 0.45);
      this.gazeTarget = state === 'idle' ? (this.gazeTarget > 0.4 ? 0.18 : 0.85) : 0.72;
    }
    this.gazeBlend = MathUtils.lerp(this.gazeBlend, state === 'idle' ? this.gazeTarget : 0.72, Math.min(1, dt * 2.4));
    headYaw = lookYaw * this.gazeBlend;
    headPitch = lookPitch * 0.55;

    // 2) 開局破土升起（0..0.72 岩塊旋轉合體，0.72..1.0 雙眼亮起＋仰天咆哮）
    if (state === 'rise') {
      const assembleT = smoothstep(0.0, 0.72, p);
      rig.setRiseAssembly(assembleT);
      const roarT = smoothstep(0.70, 0.88, p) * (1 - smoothstep(0.92, 1.0, p));
      pelvisY = MathUtils.lerp(3.6, 5.85, assembleT) + roarT * 0.25;
      spinePitch = MathUtils.lerp(0.38, -0.28 * roarT, assembleT);
      chestPitch = -0.14 * roarT;
      headPitch = -0.44 * roarT;
      shLX = -0.78 * roarT; shLZ = 0.78 * roarT + 0.18;
      shRX = -0.78 * roarT; shRZ = -0.78 * roarT - 0.18;
      elLX = -0.45 * roarT - 0.2;
      elRX = -0.45 * roarT - 0.2;
    } else {
      rig.setRiseAssembly(1);
    }

    // 轉身跟隨延遲狀態（頭胸先行，盆骨滯後 0.18–0.28 s）
    const wantLead = state === 'turn' ? Math.sign(input.turnDelta) * Math.min(0.45, Math.abs(input.turnDelta)) : 0;
    this.turnLeadChest = MathUtils.lerp(this.turnLeadChest, wantLead, Math.min(1, dt * 9.5));
    this.turnLagPelvis = MathUtils.lerp(this.turnLagPelvis, this.turnLeadChest, Math.min(1, dt * 4.0));

    if (state === 'walk') {
      const w = sampleHeavyWalk(walkPhase);
      pelvisX = w.weightShift * 0.46;
      pelvisY = 5.75 + w.pelvisDip;
      pelvisRoll = w.weightShift * 0.085;
      spineYaw = -w.swing * 0.14;
      chestYaw = -w.swing * 0.08;
      thLX = w.swing * 0.46;
      knLX = 0.12 + w.liftL * 0.56;
      thRX = -w.swing * 0.46;
      knRX = 0.12 + w.liftR * 0.56;
      // 雙臂沉重反向擺動
      shLX = -w.swing * 0.42 + 0.12;
      shRX = w.swing * 0.42 + 0.12;
      elLX = -0.38 + w.swing * 0.16;
      elRX = -0.38 - w.swing * 0.16;
      if (w.stompStep !== this.lastStompStep) {
        this.lastStompStep = w.stompStep;
        onFootStomp?.(w.stompSide);
      }
    } else if (state === 'turn') {
      const dir = Math.sign(input.turnDelta);
      headYaw = dir * 0.52;
      chestYaw = this.turnLeadChest * 0.85;
      spineYaw = this.turnLeadChest * 0.45;
      pelvisYaw = this.turnLagPelvis * 0.35 - this.turnLeadChest * 0.25;
      pelvisRoll = -dir * 0.055;
      const step = Math.sin(elapsed * 4.2);
      thLX = step * 0.26; knLX = Math.max(0.12, step * 0.32 + 0.18);
      thRX = -step * 0.26; knRX = Math.max(0.12, -step * 0.32 + 0.18);
    } else if (state === 'smash') {
      const sm = smashSlamCurve(p);
      hitStopFreeze = sm.inHitStop;
      const hold = 1 - sm.rec;
      const isRight = activeArm === 'right';
      spinePitch = (-0.36 * sm.raise + 0.72 * sm.slam) * hold;
      chestPitch = (-0.18 * sm.raise + 0.26 * sm.slam) * hold;
      pelvisY = 5.85 + (0.22 * sm.raise - 0.85 * sm.slam) * hold;
      if (isRight) {
        shRX = (-2.68 * sm.raise + 3.45 * sm.slam) * hold;
        shRZ = (-0.18 - 0.28 * sm.raise + 0.22 * sm.slam) * hold;
        elRX = (-0.22 * sm.raise - 0.18 * sm.slam) * hold - 0.2;
        shLX = (0.32 * sm.raise - 0.25 * sm.slam) * hold;
      } else {
        shLX = (-2.68 * sm.raise + 3.45 * sm.slam) * hold;
        shLZ = (0.18 + 0.28 * sm.raise - 0.22 * sm.slam) * hold;
        elLX = (-0.22 * sm.raise - 0.18 * sm.slam) * hold - 0.2;
        shRX = (0.32 * sm.raise - 0.25 * sm.slam) * hold;
      }
    } else if (state === 'sweep') {
      const sw = sweepCurve(p);
      const hold = 1 - sw.rec;
      const sign = activeArm === 'right' ? 1 : -1;
      const arc = -0.88 * sw.wind + (1.82 * sw.swing + sw.overshoot);
      spineYaw = arc * 0.72 * sign * hold;
      chestYaw = arc * 0.45 * sign * hold;
      pelvisYaw = (arc * 0.22) * sign * hold;
      spinePitch = 0.22 * hold;
      if (activeArm === 'right') {
        shRX = -0.38 * hold;
        shRZ = (-1.42 * sw.wind + (0.35 * sw.swing + sw.overshoot * 0.6)) * hold - 0.18;
        elRX = -0.22;
      } else {
        shLX = -0.38 * hold;
        shLZ = (1.42 * sw.wind - (0.35 * sw.swing + sw.overshoot * 0.6)) * hold + 0.18;
        elLX = -0.22;
      }
    } else if (state === 'throw') {
      const bend = smoothstep(0, 0.34, p) * (1 - smoothstep(0.36, 0.54, p));
      const hoist = smoothstep(0.34, 0.66, p) * (1 - smoothstep(0.70, 0.85, p));
      const hurl = smoothstep(0.66, 0.83, p) * (1 - smoothstep(0.87, 1.0, p));
      pelvisY = 5.85 - 1.32 * bend - 0.28 * hurl;
      pelvisZ = -0.78 * hurl; // 擲出瞬間向前跨一步
      spinePitch = 0.76 * bend - 0.28 * hoist + 0.42 * hurl;
      shLX = 1.05 * bend - 2.38 * hoist + 0.68 * hurl;
      shRX = 1.05 * bend - 2.38 * hoist + 0.68 * hurl;
      shLZ = 0.36 - 0.22 * hoist;
      shRZ = -0.36 + 0.22 * hoist;
      thLX = -0.42 * bend - 0.52 * hurl; knLX = 0.75 * bend + 0.45 * hurl;
      thRX = -0.42 * bend + 0.38 * hurl; knRX = 0.75 * bend + 0.22 * hurl;
    } else if (state === 'beam') {
      const open = smoothstep(0, 0.30, p) * (1 - smoothstep(0.88, 1.0, p));
      const sustain = smoothstep(0.36, 0.42, p) * (1 - smoothstep(0.86, 0.92, p));
      const tremor = sustain * Math.sin(elapsed * 58.0) * 0.032;
      flapOpen = open;
      spinePitch = -0.18 * open + tremor;
      chestYaw = lookYaw * 0.48 * open + tremor * 0.7;
      pelvisRoll += tremor * 0.5;
      shLX = -0.38 * open; shLZ = 0.18 + 1.05 * open;
      shRX = -0.38 * open; shRZ = -0.18 - 1.05 * open;
    } else if (state === 'enraged') {
      const roar = Math.sin(Math.min(1, p) * Math.PI);
      const tremor = roar * Math.sin(elapsed * 48.0) * 0.04;
      spinePitch = -0.32 * roar + tremor;
      headPitch = -0.46 * roar;
      shLX = -1.05 * roar; shLZ = 0.18 + 0.92 * roar;
      shRX = -1.05 * roar; shRZ = -0.18 - 0.92 * roar;
      flapOpen = roar * 0.65;
    } else if (state === 'hitReact') {
      const recoil = Math.sin(Math.min(1, p) * Math.PI) * Math.max(0.42, input.hitIntensity);
      spinePitch = -0.32 * recoil;
      chestPitch = -0.16 * recoil;
      headPitch = -0.28 * recoil;
    } else if (state === 'death') {
      // 0..0.44 跪低並雙手撐地，0.44..1.0 俯身崩塌
      const kneel = smoothstep(0, 0.42, p);
      const brace = smoothstep(0.20, 0.48, p);
      const fall = smoothstep(0.46, 0.94, p);
      pelvisY = 5.85 - 2.75 * kneel - 2.15 * fall;
      pelvisPitch = 0.34 * kneel + 0.72 * fall;
      spinePitch = 0.46 * kneel + 0.38 * fall;
      headPitch = 0.56 * kneel;
      thLX = -0.78 * kneel; knLX = 1.42 * kneel;
      thRX = -0.62 * kneel; knRX = 1.28 * kneel;
      shLX = 0.92 * brace; shLZ = 0.35 * brace; elLX = -0.12;
      shRX = 0.92 * brace; shRZ = -0.35 * brace; elRX = -0.12;
    }

    // 弱點受擊：身體退半步與短暫屈膝後仰
    const wp = input.weakPointRecoil ?? 0;
    if (wp > 0.01 && state !== 'death' && state !== 'rise') {
      pelvisZ += wp * 0.72;
      pelvisY -= wp * 0.34;
      spinePitch -= wp * 0.24;
      thLX -= wp * 0.22; knLX += wp * 0.35;
    }

    // 命中衝量：按命中方向後仰／側擺（彈簧值由 StoneGolemBoss 計，細傷害都睇得出）
    let spineRoll = 0;
    if (state !== 'death' && state !== 'rise') {
      const fp = input.flinchPitch ?? 0;
      const fr = input.flinchRoll ?? 0;
      spinePitch -= fp * 0.62;
      chestPitch -= fp * 0.38;
      headPitch -= fp * 0.5;
      pelvisZ += fp * 0.55;
      spineRoll += fr * 0.7;
      pelvisRoll += fr * 0.25;
    }

    // hit-stop 期間凍結關節插值（保留 0.06 s 定格力量感）
    const k = hitStopFreeze ? 0.04 : baseK;
    rig.pelvis.position.set(
      MathUtils.lerp(rig.pelvis.position.x, pelvisX, k),
      MathUtils.lerp(rig.pelvis.position.y, pelvisY, k),
      MathUtils.lerp(rig.pelvis.position.z, pelvisZ, k),
    );
    rig.pelvis.rotation.set(
      MathUtils.lerp(rig.pelvis.rotation.x, pelvisPitch, k),
      MathUtils.lerp(rig.pelvis.rotation.y, pelvisYaw, k),
      MathUtils.lerp(rig.pelvis.rotation.z, pelvisRoll, k),
    );
    rig.spine.rotation.set(MathUtils.lerp(rig.spine.rotation.x, spinePitch, k), MathUtils.lerp(rig.spine.rotation.y, spineYaw, k), MathUtils.lerp(rig.spine.rotation.z, spineRoll, k));
    rig.chest.rotation.set(MathUtils.lerp(rig.chest.rotation.x, chestPitch, k), MathUtils.lerp(rig.chest.rotation.y, chestYaw, k), 0);
    rig.head.rotation.set(MathUtils.lerp(rig.head.rotation.x, headPitch, k), MathUtils.lerp(rig.head.rotation.y, headYaw, k), 0);
    rig.coreFlapL.rotation.y = MathUtils.lerp(rig.coreFlapL.rotation.y, -flapOpen * 1.15, k);
    rig.coreFlapR.rotation.y = MathUtils.lerp(rig.coreFlapR.rotation.y, flapOpen * 1.15, k);
    rig.shoulderL.rotation.set(MathUtils.lerp(rig.shoulderL.rotation.x, shLX, k), 0, MathUtils.lerp(rig.shoulderL.rotation.z, shLZ, k));
    rig.forearmL.rotation.x = MathUtils.lerp(rig.forearmL.rotation.x, elLX, k);
    rig.shoulderR.rotation.set(MathUtils.lerp(rig.shoulderR.rotation.x, shRX, k), 0, MathUtils.lerp(rig.shoulderR.rotation.z, shRZ, k));
    rig.forearmR.rotation.x = MathUtils.lerp(rig.forearmR.rotation.x, elRX, k);
    rig.thighL.rotation.x = MathUtils.lerp(rig.thighL.rotation.x, thLX, k);
    rig.shinL.rotation.x = MathUtils.lerp(rig.shinL.rotation.x, knLX, k);
    rig.thighR.rotation.x = MathUtils.lerp(rig.thighR.rotation.x, thRX, k);
    rig.shinR.rotation.x = MathUtils.lerp(rig.shinR.rotation.x, knRX, k);

    // 岩塊間輕微浮動錯開（待機／步行）＋細傷害局部岩石抖動（rise/death 除外）
    if (state !== 'rise' && state !== 'death') {
      const floatAmp = state === 'idle' ? 0.048 : 0.022;
      const jitterAmp = (input.minorHitWeight ?? 0) * 0.035; // 全身抖細啲，主要靠被打岩塊凹入表達
      for (let i = 0; i < rig.pieces.length; i++) {
        const piece = rig.pieces[i]!;
        if (!piece.mesh.visible) continue;
        const ph = i * 1.37;
        const fy = Math.sin(elapsed * 1.9 + ph) * floatAmp;
        const jx = jitterAmp > 0.002 ? Math.sin(elapsed * 64 + ph * 3.1) * jitterAmp : 0;
        const jz = jitterAmp > 0.002 ? Math.cos(elapsed * 59 + ph * 2.7) * jitterAmp : 0;
        piece.mesh.position.set(piece.restPos.x + jx, piece.restPos.y + fy, piece.restPos.z + jz);
        // 被打中嗰塊岩石沿命中方向凹入再彈返（局部受擊，比全身抖動更易睇出打中邊度）
        if (i === (input.punchPiece ?? -1) && input.punchOffset) piece.mesh.position.add(input.punchOffset);
      }
    }
  }
}
