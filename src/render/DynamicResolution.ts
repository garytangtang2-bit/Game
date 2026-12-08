/**
 * 動態解析度：對抗 MacBook Air 無風扇降頻與激戰期過載。
 *
 * 規則：
 *  - 嚴重掉幀（EMA fps < 45）連續 0.8 秒 → 渲染比例快速降 0.10（最低 0.65）
 *  - 輕微掉幀（EMA fps < 54）連續 1.4 秒 → 渲染比例降 0.05
 *  - 連續 3.5 秒平均 fps > 57.5 且比例 < 1 → 緩步升 0.05
 *  - 每次調整後冷卻 1.0 秒（避免頻繁重建 render target 與來回震盪）
 *  - 升比降慢：寧可稍柔，不要卡頓
 */
export class DynamicResolution {
  enabled = true;
  scale = 1;
  readonly min = 0.65;
  readonly max = 1;
  private emaFps = 60;
  private lowTime = 0;
  private severeTime = 0;
  private highTime = 0;
  private cooldown = 0;

  constructor(private readonly onChange: (scale: number) => void) {}

  get smoothedFps(): number {
    return this.emaFps;
  }

  update(realDelta: number): void {
    if (realDelta <= 0) return;
    // 夾限避免分頁切換首幀單一毛刺把 EMA 拉壞
    const clampedDt = Math.min(0.2, Math.max(0.004, realDelta));
    const fps = 1 / clampedDt;
    // 時間常數約 0.4 秒的 EMA，更快捕捉激戰期掉幀
    const k = Math.min(1, clampedDt / 0.4);
    this.emaFps += (fps - this.emaFps) * k;
    if (!this.enabled) return;
    if (this.cooldown > 0) {
      this.cooldown -= clampedDt;
      return;
    }
    if (this.emaFps < 45) {
      this.severeTime += clampedDt;
      this.lowTime += clampedDt;
      this.highTime = 0;
    } else if (this.emaFps < 54) {
      this.severeTime = 0;
      this.lowTime += clampedDt;
      this.highTime = 0;
    } else if (this.emaFps > 57.5) {
      this.severeTime = 0;
      this.highTime += clampedDt;
      this.lowTime = 0;
    } else {
      this.severeTime = 0;
      this.lowTime = 0;
      this.highTime = 0;
    }
    if (this.severeTime >= 0.8 && this.scale > this.min) {
      this.set(this.scale - 0.10);
    } else if (this.lowTime >= 1.4 && this.scale > this.min) {
      this.set(this.scale - 0.05);
    } else if (this.highTime >= 3.5 && this.scale < this.max) {
      this.set(this.scale + 0.05);
    }
  }

  reset(): void {
    this.lowTime = this.severeTime = this.highTime = 0;
    this.cooldown = 1.0;
    if (this.scale !== 1) this.set(1);
  }

  private set(s: number): void {
    this.scale = Math.round(Math.min(this.max, Math.max(this.min, s)) * 100) / 100;
    this.lowTime = this.severeTime = this.highTime = 0;
    this.cooldown = 1.0;
    this.onChange(this.scale);
  }
}
