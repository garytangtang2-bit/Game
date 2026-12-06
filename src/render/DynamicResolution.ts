/**
 * 動態解析度：對抗 MacBook Air 無風扇降頻。
 *
 * 規則：
 *  - 連續 2 秒平均 fps < 55 → 渲染比例降 0.05（最低 0.7）
 *  - 連續 4 秒平均 fps > 58.5 且比例 < 1 → 升 0.05
 *  - 每次調整後冷卻 1.5 秒（重新配置 render target 需要時間，也避免來回震盪）
 *  - 升比降慢：寧可稍糊，不要卡頓
 *
 * fps 以指數移動平均計算，單一卡頓幀不會觸發降級。
 */
export class DynamicResolution {
  enabled = true;
  scale = 1;
  readonly min = 0.7;
  readonly max = 1;
  private emaFps = 60;
  private lowTime = 0;
  private highTime = 0;
  private cooldown = 0;

  constructor(private readonly onChange: (scale: number) => void) {}

  get smoothedFps(): number {
    return this.emaFps;
  }

  update(realDelta: number): void {
    if (realDelta <= 0) return;
    const fps = 1 / realDelta;
    // 時間常數約 0.5 秒的 EMA
    const k = Math.min(1, realDelta / 0.5);
    this.emaFps += (fps - this.emaFps) * k;
    if (!this.enabled) return;
    if (this.cooldown > 0) {
      this.cooldown -= realDelta;
      return;
    }
    if (this.emaFps < 55) {
      this.lowTime += realDelta;
      this.highTime = 0;
    } else if (this.emaFps > 58.5) {
      this.highTime += realDelta;
      this.lowTime = 0;
    } else {
      this.lowTime = 0;
      this.highTime = 0;
    }
    if (this.lowTime >= 2 && this.scale > this.min) {
      this.set(this.scale - 0.05);
    } else if (this.highTime >= 4 && this.scale < this.max) {
      this.set(this.scale + 0.05);
    }
  }

  reset(): void {
    this.lowTime = this.highTime = 0;
    this.cooldown = 1.5;
    if (this.scale !== 1) this.set(1);
  }

  private set(s: number): void {
    this.scale = Math.round(Math.min(this.max, Math.max(this.min, s)) * 100) / 100;
    this.lowTime = this.highTime = 0;
    this.cooldown = 1.5;
    this.onChange(this.scale);
  }
}
