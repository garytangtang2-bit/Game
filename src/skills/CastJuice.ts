import type { SkillTuning } from '../arena/tuning';
import type { Time } from '../core/Time';
import type { ThirdPersonCamera } from '../gameplay/camera/ThirdPersonCamera';
import type { RenderPipeline } from '../render/RenderPipeline';

/**
 * 技能共用打擊感控制器：
 * - 出招瞬間 60–80 ms 停頓（hit-stop）
 * - 鏡頭震動（整合現有 trauma 系統）
 * - 強光閃：短暫拉高 Bloom 強度後指數衰減
 * - 大型命中時 0.25 秒慢動作（受 tuning.slowMoEnabled 控制，不覆蓋除錯手動時間倍率）
 */
export class CastJuice {
  private bloomFlash = 0;
  private slowMoTimer = 0;
  private slowMoActive = false;
  private baseTimeScale = 1;

  constructor(
    private readonly time: Time,
    private readonly camera: ThirdPersonCamera,
    private readonly pipeline: RenderPipeline,
    private readonly tuning: SkillTuning,
  ) {}

  /** 記錄除錯面板設定的基礎時間倍率，慢動作結束後還原至此值 */
  setBaseTimeScale(scale: number): void {
    this.baseTimeScale = scale;
    if (!this.slowMoActive) this.time.timeScale = scale;
  }

  /** 出招瞬間觸發：hit-stop + 鏡頭震動 + Bloom 強光閃 */
  triggerCast(trauma = 0.26, bloomRatio = 0.85): void {
    if (this.tuning.hitstopSec > 0) {
      this.time.hitstop(this.tuning.hitstopSec);
    }
    this.camera.addTrauma(trauma);
    this.bloomFlash = Math.max(this.bloomFlash, this.tuning.bloomFlashPeak * bloomRatio);
    this.pipeline.setBloomBoost(this.bloomFlash);
  }

  /** 命中與建築破壞反饋：達門檻時觸發 0.25 秒慢動作 */
  triggerImpact(bricksBroken: number, trauma: number, bloomBoost: number): void {
    if (trauma > 0) this.camera.addTrauma(trauma);
    if (bloomBoost > 0) {
      this.bloomFlash = Math.max(this.bloomFlash, bloomBoost);
      this.pipeline.setBloomBoost(this.bloomFlash);
    }
    if (
      this.tuning.slowMoEnabled &&
      bricksBroken >= this.tuning.slowMoBrickThreshold
    ) {
      this.slowMoTimer = 0.25;
      this.slowMoActive = true;
      this.time.timeScale = Math.min(this.baseTimeScale, 0.35);
    }
  }

  /** 每幀以真實時間衰減 Bloom 閃光與慢動作計時 */
  update(realDt: number): void {
    if (this.bloomFlash > 0.002) {
      this.bloomFlash *= Math.exp(-realDt * 8.5);
      if (this.bloomFlash < 0.002) this.bloomFlash = 0;
      this.pipeline.setBloomBoost(this.bloomFlash);
    }
    if (this.slowMoActive) {
      this.slowMoTimer -= realDt;
      if (this.slowMoTimer <= 0 || !this.tuning.slowMoEnabled) {
        this.slowMoActive = false;
        this.slowMoTimer = 0;
        this.time.timeScale = this.baseTimeScale;
      }
    }
  }

  reset(): void {
    this.bloomFlash = 0;
    this.slowMoTimer = 0;
    this.slowMoActive = false;
    this.pipeline.setBloomBoost(0);
    this.time.timeScale = this.baseTimeScale;
  }
}
