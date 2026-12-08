import { Vector3, type PerspectiveCamera } from 'three';

const SWEEP_DURATION = 2.0;
const COUNTDOWN_STEP = 0.7;
const TOTAL_INTRO = SWEEP_DURATION + COUNTDOWN_STEP * 3;

export interface IntroTickResult {
  readonly done: boolean;
  readonly banner: string | null;
}

/**
 * 開局過場控制：
 * 1) 首 2 秒由高空俯瞰掃過競技場並平滑滑落至主角身後過肩視角
 * 2) 緊接顯示「3」「2」「1」，結束後交由主迴圈顯示「開戰！」並解鎖操作
 */
export class IntroSequence {
  private elapsed = 0;
  private readonly startPos = new Vector3(26, 22, 18);
  private readonly midPos = new Vector3(-18, 14, -4);
  private readonly endPos = new Vector3();
  private readonly lookStart = new Vector3(0, 2, -6);
  private readonly lookEnd = new Vector3();
  private readonly curPos = new Vector3();
  private readonly curLook = new Vector3();

  reset(
    playerStart: Vector3,
    pivotHeight: number,
    shoulderOffset: number,
    distance: number,
    yaw = 0,
    bossStart?: Vector3,
  ): void {
    this.elapsed = 0;
    if (bossStart) {
      // 開局鏡頭先對準約 35 m 外破土升起的巨型石魔像，讓玩家完整看見岩石合體登場
      this.startPos.set(playerStart.x + 15, playerStart.y + 13, playerStart.z + 10);
      this.midPos.set(playerStart.x - 10, playerStart.y + 9, playerStart.z + 6);
      this.lookStart.set(bossStart.x, bossStart.y + 8.5, bossStart.z);
    }
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    this.lookEnd.set(
      playerStart.x + rx * shoulderOffset * 0.62,
      playerStart.y + pivotHeight,
      playerStart.z + rz * shoulderOffset * 0.62,
    );
    const pitch = 0.25;
    const cp = Math.cos(pitch);
    const dx = fx * cp + rx * shoulderOffset * 0.13;
    const dy = Math.sin(pitch);
    const dz = fz * cp + rz * shoulderOffset * 0.13;
    const inv = 1 / Math.hypot(dx, dy, dz);
    this.endPos.set(
      this.lookEnd.x + dx * inv * distance,
      this.lookEnd.y + dy * inv * distance,
      this.lookEnd.z + dz * inv * distance,
    );
  }

  update(dt: number, cam: PerspectiveCamera): IntroTickResult {
    this.elapsed += dt;
    if (this.elapsed < SWEEP_DURATION) {
      const t = this.elapsed / SWEEP_DURATION;
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const inv = 1 - e;
      // 二次貝茲曲線由高空掠過競技場到主角後方
      this.curPos
        .copy(this.startPos).multiplyScalar(inv * inv)
        .addScaledVector(this.midPos, 2 * inv * e)
        .addScaledVector(this.endPos, e * e);
      this.curLook.lerpVectors(this.lookStart, this.lookEnd, e);
      cam.position.copy(this.curPos);
      cam.lookAt(this.curLook);
      return { done: false, banner: null };
    }

    cam.position.copy(this.endPos);
    cam.lookAt(this.lookEnd);
    const cd = this.elapsed - SWEEP_DURATION;
    if (cd < COUNTDOWN_STEP) return { done: false, banner: '3' };
    if (cd < COUNTDOWN_STEP * 2) return { done: false, banner: '2' };
    if (cd < COUNTDOWN_STEP * 3) return { done: false, banner: '1' };
    return { done: this.elapsed >= TOTAL_INTRO, banner: '開戰！' };
  }
}
