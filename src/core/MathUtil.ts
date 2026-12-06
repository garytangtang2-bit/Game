/** 常用數學工具（遊戲手感相關的平滑函數） */

/**
 * 與幀率無關的指數平滑係數：
 * x += (target - x) * damp(sharpness, dt)，sharpness 越大跟得越緊。
 */
export const damp = (sharpness: number, dt: number): number => 1 - Math.exp(-sharpness * dt);

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

/** 角度差，結果落在 (-π, π] */
export function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

export const lerpAngle = (a: number, b: number, t: number): number => a + angleDelta(a, b) * t;

/** 以固定速率逼近目標（加減速用），不會越過目標 */
export function moveTowards(current: number, target: number, maxDelta: number): number {
  const d = target - current;
  return Math.abs(d) <= maxDelta ? target : current + Math.sign(d) * maxDelta;
}
