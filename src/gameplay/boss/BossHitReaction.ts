import { MathUtils, Quaternion, Vector3 } from 'three';
import type { BossRig } from './BossRig';

/** 彈簧剛度／阻尼：約 0.45 秒回正、帶一下細回彈（石像重量感：慢過人形） */
const STIFFNESS = 150;
const DAMPING = 13;
/** 岩石凹入時長（秒）同最大位移（米，Boss 身高約 11 m） */
const PUNCH_SEC = 0.22;
const PUNCH_MAX = 0.42;

/**
 * Boss 受擊反應（手感 T13a，Claude）：
 * - 每次命中按「命中點 → Boss 中心」方向即時推開上身（後仰／側擺），再由彈簧回正；
 *   即時位移令命中停頓（hit-stop）定格嗰幾幀已經睇到受擊姿勢。
 * - 搵離命中點最近嘅岩塊，沿命中方向凹入再彈返，玩家睇得出自己打中邊度。
 * - 強度按傷害：普攻 60 約 0.33，技能 150+ 約 0.8，弱點 ×1.3；多下連擊會疊加但有上限。
 */
export class BossHitReaction {
  private pitch = 0;
  private pitchVel = 0;
  private roll = 0;
  private rollVel = 0;
  private punchIdx = -1;
  private punchTimer = 0;
  private punchAmp = 0;
  private readonly punchDirLocal = new Vector3();
  /** 每幀輸出畀 BossPoseDriver 嘅凹入位移（重用，唔每幀 new） */
  readonly punchOffset = new Vector3();
  private readonly tmpDir = new Vector3();
  private readonly tmpPos = new Vector3();
  private readonly tmpQ = new Quaternion();

  get flinchPitch(): number { return this.pitch; }
  get flinchRoll(): number { return this.roll; }
  get punchPiece(): number { return this.punchTimer > 0 ? this.punchIdx : -1; }

  /** 命中時呼叫：bossPos＝Boss 腳底世界座標，hitPos＝命中點世界座標 */
  onHit(rig: BossRig, bossPos: Vector3, hitPos: Vector3, damage: number, weakPoint: boolean): void {
    // V2（面試官評審：Boss 受擊冇反應）：技能級重擊（≥ 600）再加一級，最多 1.7 倍後仰
    const heavyMul = damage >= 600 ? MathUtils.clamp(damage / 600, 1, 1.7) : 1;
    const amt = MathUtils.clamp(damage / 180, 0.22, 1) * (weakPoint ? 1.3 : 1) * heavyMul;

    // 推開方向：由命中點指向 Boss 中軸（水平），轉去 Boss 本地空間
    this.tmpDir.set(bossPos.x - hitPos.x, 0, bossPos.z - hitPos.z);
    if (this.tmpDir.lengthSq() < 1e-4) this.tmpDir.set(0, 0, 1);
    this.tmpDir.normalize();
    rig.root.getWorldQuaternion(this.tmpQ).invert();
    this.tmpDir.applyQuaternion(this.tmpQ);

    // 本地 +z＝向後（同弱點後退半步一致）；即時位移 + 少少速度，上限防止連擊疊到反轉
    this.pitch = MathUtils.clamp(this.pitch + this.tmpDir.z * 0.11 * amt, -0.22, 0.26);
    this.pitchVel += this.tmpDir.z * 0.9 * amt;
    this.roll = MathUtils.clamp(this.roll - this.tmpDir.x * 0.09 * amt, -0.15, 0.15);
    this.rollVel -= this.tmpDir.x * 0.7 * amt;

    // 搵最近嘅可見岩塊（只喺命中時做一次，約 30 塊）
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < rig.pieces.length; i++) {
      const pc = rig.pieces[i]!;
      if (!pc.mesh.visible) continue;
      const d = pc.mesh.getWorldPosition(this.tmpPos).distanceToSquared(hitPos);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best < 0) return;
    const parent = rig.pieces[best]!.mesh.parent;
    // 世界方向轉父節點本地方向（凹入向 Boss 入面）
    this.tmpDir.set(bossPos.x - hitPos.x, 0, bossPos.z - hitPos.z).normalize();
    if (parent) {
      parent.getWorldQuaternion(this.tmpQ).invert();
      this.tmpDir.applyQuaternion(this.tmpQ);
      // 父節點可能有縮放：按世界尺度換算返本地距離
      parent.getWorldScale(this.tmpPos);
      this.tmpDir.divideScalar(Math.max(0.01, this.tmpPos.x));
    }
    this.punchDirLocal.copy(this.tmpDir);
    this.punchIdx = best;
    this.punchTimer = PUNCH_SEC;
    this.punchAmp = PUNCH_MAX * Math.min(1, amt * 1.15);
    // 命中嗰格即刻凹到底：hit-stop 定格期間（遊戲時間停）已經睇到受擊
    this.punchOffset.copy(this.punchDirLocal).multiplyScalar(this.punchAmp);
    // 停頓期間 Boss.update 唔會行（遊戲 dt = 0），所以直接推石塊；下一幀 BossPoseDriver 會由 restPos 重新計
    rig.pieces[best]!.mesh.position.add(this.punchOffset);
  }

  /** 每幀（遊戲時間；hit-stop 期間 dt≈0 → 定格） */
  update(dt: number): void {
    const step = Math.min(dt, 0.05);
    this.pitchVel += (-STIFFNESS * this.pitch - DAMPING * this.pitchVel) * step;
    this.pitch += this.pitchVel * step;
    this.rollVel += (-STIFFNESS * this.roll - DAMPING * this.rollVel) * step;
    this.roll += this.rollVel * step;

    this.punchTimer = Math.max(0, this.punchTimer - step);
    if (this.punchTimer > 0) {
      // 頭 10% 保持凹到底，其後 ease-out 彈返
      const t = 1 - this.punchTimer / PUNCH_SEC;
      const curve = t < 0.1 ? 1 : Math.pow(1 - (t - 0.1) / 0.9, 2);
      this.punchOffset.copy(this.punchDirLocal).multiplyScalar(this.punchAmp * curve);
    } else {
      this.punchOffset.set(0, 0, 0);
    }
  }

  reset(): void {
    this.pitch = this.pitchVel = this.roll = this.rollVel = 0;
    this.punchTimer = 0;
    this.punchIdx = -1;
    this.punchOffset.set(0, 0, 0);
  }
}
