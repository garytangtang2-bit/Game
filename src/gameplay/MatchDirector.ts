import { type PerspectiveCamera, Vector3 } from 'three';
import { skillShowcase } from './SkillShowcaseCamera';
import type { Time } from '../core/Time';

/** 一局戰績（結算畫面用） */
export interface MatchStats {
  /** 戰鬥用時（秒，只計真正可操作嘅時間，唔計開場、暫停同結尾演出） */
  readonly timeSec: number;
  readonly damageDealt: number;
  readonly damageTaken: number;
  readonly weakHits: number;
  /** 主角剩餘生命比例 0..1 */
  readonly hpRatio: number;
  /** Boss 剩餘生命比例 0..1（敗北畫面顯示「仲差幾多」） */
  readonly bossHpRatio: number;
  readonly victory: boolean;
  /** 評級：勝利先有 S／A／B；敗北為 null */
  readonly rank: 'S' | 'A' | 'B' | null;
  readonly score: number;
}

/** 最後一擊演出：世界慢動作 → 鏡頭環繞 Boss 崩塌 → 結算（真實時間秒） */
const FINISHER_SEC = 4.6;
/** 主角陣亡：世界慢動作再出敗北畫面 */
const DEFEAT_SEC = 2.4;
/** 轉階段：世界放慢 0.3× 約半秒，俾玩家睇清咆哮 */
const PHASE_SLOW_SEC = 0.7;

/**
 * 一局嘅節奏控制（A4，手感由 Claude 做）：
 * - 轉階段慢動作脈衝；
 * - 最後一擊：命中停頓 → 0.15× 慢動作 → 鏡頭由玩家位置平滑切去環繞 Boss，跟住崩塌向下望；
 * - 戰績統計同 S／A／B 評級。
 * 世界慢動作經 Time.setWorldSlow；大招運鏡進行中唔搶（由 Game 判斷）
 */
export class MatchDirector {
  private elapsed = 0;
  private dealt = 0;
  private taken = 0;
  private weak = 0;

  private phaseSlowTimer = 0;
  private finisherTimer = -1;
  private defeatTimer = -1;
  private readonly center = new Vector3();
  private readonly startCamPos = new Vector3();
  private readonly startLook = new Vector3();
  private readonly tmpPos = new Vector3();
  private readonly tmpLook = new Vector3();
  private startAngle = 0;
  private startRadius = 30;
  private orbitDir = 1;

  constructor(private readonly time: Time) {}

  reset(): void {
    skillShowcase.reset();
    this.elapsed = 0;
    this.dealt = 0;
    this.taken = 0;
    this.weak = 0;
    this.phaseSlowTimer = 0;
    this.finisherTimer = -1;
    this.defeatTimer = -1;
    this.time.setWorldSlow(1);
  }

  /** 戰鬥進行中每幀累計用時（真實時間） */
  tickFight(realDt: number): void {
    this.elapsed += realDt;
  }

  recordDealt(dmg: number, weakPoint: boolean): void {
    this.dealt += dmg;
    if (weakPoint) this.weak++;
  }

  recordTaken(dmg: number): void {
    this.taken += dmg;
  }

  /** 轉階段慢動作脈衝 */
  phasePulse(): void {
    this.phaseSlowTimer = PHASE_SLOW_SEC;
  }

  get finisherActive(): boolean {
    return this.finisherTimer >= 0;
  }

  /** 結尾演出總長（真實秒），Game 用嚟決定幾時出結算畫面 */
  static readonly FINISHER_SEC = FINISHER_SEC;
  static readonly DEFEAT_SEC = DEFEAT_SEC;

  /** 最後一擊：記低起始鏡頭，之後由 applyCamera 接管 */
  beginFinisher(bossCenter: Vector3, camera: PerspectiveCamera, playerPos: Vector3): void {
    this.finisherTimer = 0;
    this.phaseSlowTimer = 0;
    this.center.copy(bossCenter);
    this.startCamPos.copy(camera.position);
    camera.getWorldDirection(this.startLook).multiplyScalar(20).add(camera.position);
    const dx = camera.position.x - bossCenter.x;
    const dz = camera.position.z - bossCenter.z;
    this.startAngle = Math.atan2(dx, dz);
    this.startRadius = Math.max(18, Math.hypot(dx, dz));
    // 向主角嗰邊相反方向轉，鏡頭唔會穿過主角
    const px = playerPos.x - bossCenter.x;
    const pz = playerPos.z - bossCenter.z;
    this.orbitDir = dx * pz - dz * px > 0 ? -1 : 1;
  }

  beginDefeat(): void {
    this.defeatTimer = 0;
    this.phaseSlowTimer = 0;
  }

  /** 每幀（真實時間）更新慢動作；大招運鏡進行中唔好搶世界慢動作 */
  update(realDt: number, ultActive: boolean): void {
    // 天降技能展示鏡頭用真實時間計（慢動作期間都要順住墜落節奏）
    skillShowcase.update(realDt);
    if (this.finisherTimer >= 0) {
      this.finisherTimer += realDt;
      const t = this.finisherTimer;
      // 0–1.0 秒 0.15×，之後 1.0 秒內回到正常速度，崩塌後半段以正常速度落完
      const slow = t < 1.0 ? 0.15 : t < 2.0 ? 0.15 + (t - 1.0) * 0.85 : 1;
      this.time.setWorldSlow(slow);
      return;
    }
    if (this.defeatTimer >= 0) {
      this.defeatTimer += realDt;
      const t = this.defeatTimer;
      this.time.setWorldSlow(t < 1.2 ? 0.3 : Math.min(1, 0.3 + (t - 1.2) * 0.7));
      return;
    }
    if (this.phaseSlowTimer > 0 && !ultActive) {
      this.phaseSlowTimer = Math.max(0, this.phaseSlowTimer - realDt);
      const k = this.phaseSlowTimer / PHASE_SLOW_SEC;
      // 頭 60% 保持 0.3×，之後平滑回復
      this.time.setWorldSlow(k > 0.4 ? 0.3 : 1 - (k / 0.4) * 0.7);
    }
  }

  /** 最後一擊鏡頭：0.6 秒由玩家鏡頭平滑過渡到環繞軌道，之後慢慢轉 70°、拉近同向下跟住崩塌 */
  applyCamera(camera: PerspectiveCamera): void {
    if (this.finisherTimer < 0) {
      skillShowcase.apply(camera);
      return;
    }
    const t = this.finisherTimer;
    const orbitT = Math.min(1, t / FINISHER_SEC);
    const ease = 1 - Math.pow(1 - orbitT, 2.2);
    const angle = this.startAngle + this.orbitDir * ease * 1.22;
    const radius = this.startRadius + (24 - this.startRadius) * ease;
    const camY = this.center.y + 7.5 - ease * 3.5;
    this.tmpPos.set(
      this.center.x + Math.sin(angle) * radius,
      camY,
      this.center.z + Math.cos(angle) * radius,
    );
    // 望向 Boss 中心，崩塌時視點跟住向下
    this.tmpLook.set(this.center.x, this.center.y + 2.5 - ease * 2.0, this.center.z);
    const blend = Math.min(1, t / 0.6);
    const b = blend * blend * (3 - 2 * blend);
    camera.position.lerpVectors(this.startCamPos, this.tmpPos, b);
    this.tmpLook.lerpVectors(this.startLook, this.tmpLook, b);
    camera.lookAt(this.tmpLook);
    camera.updateMatrixWorld(true);
  }

  /** 結算戰績同評級（時間 50 分、剩餘生命 40 分、弱點命中 10 分；S ≥ 75、A ≥ 50） */
  finish(victory: boolean, hpRatio: number, bossHpRatio: number): MatchStats {
    const timeScore = Math.max(0, Math.min(1, (300 - this.elapsed) / 210)) * 50;
    const score = Math.round(timeScore + Math.max(0, hpRatio) * 40 + Math.min(5, this.weak) * 2);
    const rank = victory ? (score >= 75 ? 'S' : score >= 50 ? 'A' : 'B') : null;
    return {
      timeSec: this.elapsed,
      damageDealt: Math.round(this.dealt),
      damageTaken: Math.round(this.taken),
      weakHits: this.weak,
      hpRatio,
      bossHpRatio,
      victory,
      rank,
      score,
    };
  }

  /** 演出完結（出結算畫面嗰刻）：還原世界速度 */
  endPresentation(): void {
    this.finisherTimer = -1;
    this.defeatTimer = -1;
    this.time.setWorldSlow(1);
  }
}
