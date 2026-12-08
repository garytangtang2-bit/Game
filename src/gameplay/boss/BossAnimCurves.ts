import { MathUtils } from 'three';

export function smoothstep(a: number, b: number, x: number): number {
  const t = MathUtils.clamp((x - a) / Math.max(1e-5, b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 加速砸落曲線（ease-in cubic），配合落地 0.06 s 定格（hit-stop 2–3 幀感覺） */
export function smashSlamCurve(p: number): { raise: number; slam: number; rec: number; inHitStop: boolean } {
  const raise = smoothstep(0.0, 0.54, p);
  // 0.55..0.675 急加速砸落（對應 smashWindup/smashDuration ≈ 0.57），0.675..0.715 定格 0.06 s
  const rawSlam = MathUtils.clamp((p - 0.54) / 0.135, 0, 1);
  const slam = rawSlam * rawSlam * rawSlam;
  const inHitStop = p >= 0.665 && p <= 0.705;
  const rec = smoothstep(0.75, 1.0, p);
  return { raise, slam, rec, inHitStop };
}

/** 掃擊曲線：反方向扭身蓄力 → 腰帶手臂橫掃 → 末段慣性 overshoot 彈回 */
export function sweepCurve(p: number): { wind: number; swing: number; overshoot: number; rec: number } {
  const wind = smoothstep(0.0, 0.48, p);
  const s = MathUtils.clamp((p - 0.49) / 0.23, 0, 1);
  const swing = 1 - Math.pow(1 - s, 3);
  // 0.72..0.85 慣性過衝波峰，隨後回彈收招
  const overT = MathUtils.clamp((p - 0.70) / 0.16, 0, 1);
  const overshoot = Math.sin(overT * Math.PI) * 0.28;
  const rec = smoothstep(0.82, 1.0, p);
  return { wind, swing, overshoot, rec };
}

/**
 * 沉重步行步態曲線（每 π 為一步）：
 * - 0.00..0.72：抬腿跨出並於落地前減速（ease-out）；
 * - 0.72..0.86：落地 0.1 s 沉重停頓（planted pause），此時觸發 onFootStomp；
 * - 0.86..1.00：重心轉移準備下一步。
 */
export interface ShapedWalkSample {
  /** 等效相位 sin/cos（帶停頓平台） */
  readonly swing: number;
  readonly liftL: number;
  readonly liftR: number;
  /** 重心左右轉移（-1 左腳承重，+1 右腳承重） */
  readonly weightShift: number;
  /** 盆骨上下沉浮 */
  readonly pelvisDip: number;
  /** 步數索引（每次踩地遞增） */
  readonly stompStep: number;
  readonly stompSide: 'left' | 'right';
}

export function sampleHeavyWalk(walkPhase: number): ShapedWalkSample {
  const halfStep = Math.floor(walkPhase / Math.PI);
  const frac = (walkPhase / Math.PI) - halfStep; // 0..1 單步進度
  const isLeftStep = halfStep % 2 === 0;
  const dir = isLeftStep ? 1 : -1;

  // 0..0.72 邁步並於落地前減速（cubic ease-out），0.72..0.88 落地 0.1s 停頓，0.88..1.0 起勢
  let stepProg: number;
  if (frac < 0.72) {
    const u = frac / 0.72;
    stepProg = 1 - Math.pow(1 - u, 2.6);
  } else if (frac < 0.88) {
    stepProg = 1.0;
  } else {
    stepProg = 1.0;
  }

  // 擺動量由 -dir 過渡至 +dir
  const swing = MathUtils.lerp(-dir, dir, stepProg);
  // 抬腿弧線：跨步中段抬膝，落地前收平
  const airArc = frac < 0.72 ? Math.sin((frac / 0.72) * Math.PI) : 0;
  const liftL = isLeftStep ? airArc : 0;
  const liftR = isLeftStep ? 0 : airArc;

  // 重心轉移與盆骨沉降（踩地瞬間下壓）
  const weightShift = -swing;
  const landThud = frac >= 0.70 && frac <= 0.90 ? Math.sin(((frac - 0.70) / 0.20) * Math.PI) : 0;
  const pelvisDip = airArc * 0.24 - landThud * 0.22;

  // 在 frac >= 0.72 落地瞬間觸發 stompStep
  const stompStep = frac >= 0.72 ? halfStep : halfStep - 1;
  const stompSide = (Math.abs(stompStep) % 2 === 0) ? 'left' : 'right';

  return { swing, liftL, liftR, weightShift, pelvisDip, stompStep, stompSide };
}
