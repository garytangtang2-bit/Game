import type { SkillTuning } from '../arena/tuning';
import type { Time } from '../core/Time';
import cameraData from '../data/camera.json';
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
  private skyDarkenHold = 0;
  private skyDarkenVal = 0;
  private ultDimVal = 0;
  private chargeDimVal = 0;
  private readonly baseFov: number = cameraData.fov;
  private lastFovOffset = 0;
  private lastPushIn = 0;
  private skyDarkenCb: ((amount: number) => void) | null = null;
  private ultDimCb: ((amount: number) => void) | null = null;
  private screenFlashCb: ((intensity: number, kind: 'lightning' | 'earth' | 'ultimate') => void) | null = null;

  constructor(
    private readonly time: Time,
    private readonly camera: ThirdPersonCamera,
    private readonly pipeline: RenderPipeline,
    private readonly tuning: SkillTuning,
  ) {}

  /** 綁定大氣天空壓暗、大招微暗與全畫面閃光回呼 */
  setVisualHooks(
    onSkyDarken: (amount: number) => void,
    onScreenFlash: (intensity: number, kind: 'lightning' | 'earth' | 'ultimate') => void,
    onUltDim?: (amount: number) => void,
  ): void {
    this.skyDarkenCb = onSkyDarken;
    this.screenFlashCb = onScreenFlash;
    this.ultDimCb = onUltDim ?? null;
  }

  /** 大招讀條期間全畫面輕微變暗（0..1） */
  setUltDim(amount: number): void {
    this.ultDimVal = Math.max(0, Math.min(1, amount));
    this.ultDimCb?.(Math.max(this.ultDimVal, this.chargeDimVal));
  }

  /** 蓄力期間環境壓暗（與大招壓暗取最大值，互不覆寫） */
  setChargeDim(amount: number): void {
    this.chargeDimVal = Math.max(0, Math.min(1, amount));
    this.ultDimCb?.(Math.max(this.ultDimVal, this.chargeDimVal));
  }

  /** 蓄力尾段鏡頭輕微推近與 FOV 收緊（僅在數值變動時更新投影矩陣） */
  setChargeCamera(pushIn: number, fovSqueezeDeg: number): void {
    const p = Math.max(0, pushIn);
    const f = Math.max(0, fovSqueezeDeg);
    if (Math.abs(p - this.lastPushIn) > 1e-4) {
      this.lastPushIn = p;
      this.camera.extraDistance = -p;
    }
    if (Math.abs(f - this.lastFovOffset) > 1e-3) {
      this.lastFovOffset = f;
      this.camera.camera.fov = this.baseFov - f;
      this.camera.camera.updateProjectionMatrix();
    }
  }

  /** 雷龍施放：天空迅速壓暗變紫並維持指定秒數（預設 0.3 秒）後平順恢復 */
  triggerSkyDarken(durationSec = 0.3): void {
    this.skyDarkenHold = Math.max(this.skyDarkenHold, durationSec);
    this.skyDarkenVal = Math.max(this.skyDarkenVal, 0.25);
    this.skyDarkenCb?.(this.skyDarkenVal);
  }

  /** 全畫面元素閃光（白紫電閃／金橙衝擊閃／大招金白閃光） */
  triggerScreenFlash(intensity: number, kind: 'lightning' | 'earth' | 'ultimate'): void {
    this.screenFlashCb?.(intensity, kind);
  }

  /** 主動觸發指定秒數慢動作（如隕石撞地 0.3 秒） */
  triggerSlowMo(durationSec: number, scale = 0.32): void {
    if (!this.tuning.slowMoEnabled) return;
    this.slowMoTimer = Math.max(this.slowMoTimer, durationSec);
    this.slowMoActive = true;
    this.time.timeScale = Math.min(this.baseTimeScale, scale);
  }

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
    if (this.skyDarkenHold > 0) {
      this.skyDarkenHold = Math.max(0, this.skyDarkenHold - realDt);
      if (this.skyDarkenVal < 1.0) {
        // 0.08 秒內急速壓暗至最深雷暴紫，視覺衝擊強烈
        this.skyDarkenVal = Math.min(1.0, this.skyDarkenVal + realDt * 12.0);
        this.skyDarkenCb?.(this.skyDarkenVal);
      }
    } else if (this.skyDarkenVal > 0.002) {
      this.skyDarkenVal = Math.max(0, this.skyDarkenVal - realDt * 3.0);
      if (this.skyDarkenVal < 0.002) this.skyDarkenVal = 0;
      this.skyDarkenCb?.(this.skyDarkenVal);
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
    this.skyDarkenHold = 0;
    this.skyDarkenVal = 0;
    this.ultDimVal = 0;
    this.chargeDimVal = 0;
    this.setChargeCamera(0, 0);
    this.skyDarkenCb?.(0);
    this.ultDimCb?.(0);
    this.pipeline.setBloomBoost(0);
    this.time.timeScale = this.baseTimeScale;
  }
}
