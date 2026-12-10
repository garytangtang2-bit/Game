/**
 * 遊戲時間：固定步長（物理與遊戲邏輯）＋可變步長（渲染與插值）。
 *
 * 原理（Fix Your Timestep）：
 *  - 每幀把真實經過時間累加到 accumulator
 *  - 只要累積量 ≥ 固定步長 1/60，就執行一次 fixedUpdate 並扣除
 *  - 每幀最多追趕 MAX_STEPS 步，避免卡頓後出現「死亡螺旋」
 *  - 剩餘的比例 alpha 用於渲染插值，令畫面在 60Hz 以外的刷新率也平滑
 *
 * timeScale 供打擊停頓（hitstop）與慢動作使用；hitstop 期間遊戲時間凍結，但鏡頭震動等仍用真實時間。
 *
 * 世界慢動作（worldSlow，T14c 大招前搖）：除主角外全世界（Boss、彈體、物理碎石、一般特效）乘上倍率；
 * 主角走獨立嘅 heroDelta —— 慢動作期間照真實時間推進，令施法動作、披風同儲能演出維持原速。
 */
export const FIXED_DT = 1 / 60;
const MAX_STEPS = 3;
/** 單幀最大真實時間：切換分頁回來時不會一次補上幾秒 */
const MAX_FRAME_DT = 0.25;

export class Time {
  /** 本幀真實經過秒數（未受 timeScale 影響） */
  realDelta = 0;
  /** 本幀遊戲經過秒數（受 timeScale 影響） */
  delta = 0;
  /** 遊戲時間總計 */
  elapsed = 0;
  /** 真實時間總計 */
  realElapsed = 0;
  /** 插值係數 0..1 */
  alpha = 0;
  timeScale = 1;
  frame = 0;
  /**
   * 主角本幀經過秒數：世界慢動作期間＝真實時間（豁免慢動作同 hitstop），
   * 平時＝delta（同世界一齊受 timeScale／hitstop 影響，行為與舊版完全一致）。
   */
  heroDelta = 0;

  private accumulator = 0;
  private last = -1;
  private hitstopRemaining = 0;
  /** 世界慢動作倍率（0..1；1 = 關閉），與 timeScale／hitstop 相乘 */
  private worldSlow = 1;

  /** 觸發打擊停頓（秒）。多個停頓不疊加，取最長者 */
  hitstop(seconds: number): void {
    this.hitstopRemaining = Math.max(this.hitstopRemaining, seconds);
  }

  get inHitstop(): boolean {
    return this.hitstopRemaining > 0;
  }

  /** 設定世界慢動作倍率（除主角外全世界；1 = 正常速度） */
  setWorldSlow(scale: number): void {
    this.worldSlow = Math.max(0, Math.min(1, scale));
  }

  /** 目前世界慢動作倍率 */
  get worldSlowScale(): number {
    return this.worldSlow;
  }

  /** 每幀開始呼叫，回傳本幀需要執行的固定步數 */
  begin(nowMs: number): number {
    const now = nowMs / 1000;
    if (this.last < 0) this.last = now;
    this.realDelta = Math.min(now - this.last, MAX_FRAME_DT);
    this.last = now;
    this.realElapsed += this.realDelta;
    this.frame++;

    let scale = this.timeScale;
    if (this.hitstopRemaining > 0) {
      this.hitstopRemaining = Math.max(0, this.hitstopRemaining - this.realDelta);
      scale = 0;
    }
    const baseDelta = this.realDelta * scale;
    this.delta = baseDelta * this.worldSlow;
    // 主角豁免世界慢動作：慢動作期間直接用真實時間；平時與世界同步
    this.heroDelta = this.worldSlow < 1 ? this.realDelta : this.delta;
    this.elapsed += this.delta;
    this.accumulator += this.delta;

    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_STEPS) {
      this.accumulator -= FIXED_DT;
      steps++;
    }
    // 追趕不完的部分直接丟棄，避免累積延遲
    if (steps === MAX_STEPS && this.accumulator > FIXED_DT) this.accumulator = 0;
    this.alpha = this.accumulator / FIXED_DT;
    return steps;
  }

  /**
   * 展示模式凍結幀：只更新真實時間 realDelta（供自由鏡頭平滑移動用），
   * 完全不推進遊戲時間 elapsed、物理累積器 accumulator、hitstop 倒數，確保退出時無縫續接。
   */
  beginFrozen(nowMs: number): number {
    const now = nowMs / 1000;
    if (this.last < 0) this.last = now;
    this.realDelta = Math.min(Math.max(0, now - this.last), MAX_FRAME_DT);
    this.last = now;
    this.realElapsed += this.realDelta;
    this.frame++;
    this.delta = 0;
    this.heroDelta = 0;
    return 0;
  }

  /** 暫停後恢復時呼叫，避免把暫停期間的時間算進去 */
  resetClock(): void {
    this.last = -1;
    this.accumulator = 0;
  }
}
