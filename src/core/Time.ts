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

  private accumulator = 0;
  private last = -1;
  private hitstopRemaining = 0;

  /** 觸發打擊停頓（秒）。多個停頓不疊加，取最長者 */
  hitstop(seconds: number): void {
    this.hitstopRemaining = Math.max(this.hitstopRemaining, seconds);
  }

  get inHitstop(): boolean {
    return this.hitstopRemaining > 0;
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
    this.delta = this.realDelta * scale;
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

  /** 暫停後恢復時呼叫，避免把暫停期間的時間算進去 */
  resetClock(): void {
    this.last = -1;
    this.accumulator = 0;
  }
}
