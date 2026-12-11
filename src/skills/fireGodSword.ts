import type { SkyStrikeConfig } from './SkyStrikeSkill';

/**
 * 大招「火神劍」參數（由 SkillManager 搬出嚟，等大招運鏡可以讀同一份時間同高度，唔會兩邊對唔上）。
 *
 * Gary 2026-12-10 20:10：「把劍第一下出現已經差唔多掂到怪獸頭頂；要明顯高過怪獸至少兩個身位，慢慢向下插落」。
 * 實測（stage，size 1.0）：特效內劍尖高度 swordY ＝ 1.95 s 現形 50.5 → 3.0 s 懸停 26.5 → 3.5–6.25 s 下插到 0；
 * 劍身長 70（size 1.0）。舊版 size 0.6 由 3.55 s 切入 → 劍尖一出現只得 16 m（Boss 高 15 m）。
 *
 * 新版：
 * - size 0.75（劍身 52.5 m，比舊版大 25%）＋ 劍身高度倍率 swordLift 1.6（只影響落地前，落地點不變）；
 *   劍半透明現形到一半（特效 2.17 s）時劍尖約 46 m ≥ Boss 頭頂 15 m＋兩個 Boss 身高 30 m；
 * - 12-11 改：0–0.3 s 天上法陣（升到約 60 m）先開；0.3–1.6 s 劍由法陣面慢慢推出（法陣以上嘅劍身裁走）、
 *   1.6 s 懸停高空約 32 m、1.85–3.0 s 加速插落；
 * - 3.0 s 命中（傷害、衝擊幀、震鏡對齊），之後 1.5 s 餘韻（包括 8.25 s 劍身爆裂嘅二次爆）。
 */
export const FIRE_GOD_SWORD: SkyStrikeConfig = {
  element: 'fire', vfxId: 'standalone/fire-god-sword', vfxSize: 0.75, impactSec: 3.0,
  swordLift: 1.6,
  // Gary 12-10：唔要元素火劍，要寫實質感嘅劍（UltRealSword；長度同原本特效劍一樣 70 × size）
  realSwordLength: 70 * 0.75,
  // [施放後真實秒數, 特效時間線秒數]
  // Gary 12-11「把劍應該要從魔法陣裏慢慢出現，而非重疊」：
  // 0–0.3 s 天上法陣先開（特效 1.6→1.95）；0.3–1.6 s 劍由法陣面慢慢推出（舊版 1.0 s 一下衝出）；
  // 之後懸停、插落、命中各段長度不變 → 命中由 2.4 s 延後到 3.0 s
  timeline: [[0, 1.6], [0.3, 1.95], [1.6, 3.0], [1.85, 3.5], [3.0, 6.25], [3.35, 6.9], [3.9, 7.7], [4.5, 8.6]],
  calm: true,
  blastRadius: 8.0, centerDamage: 2600, edgeDamage: 1000, breakRadius: 8.0, breakForce: 12.0,
  skyHeight: 40,
  finisher: true,
};

/** 大招劍落地（傷害結算）時刻：施放後真實秒數 */
export const ULT_SWORD_IMPACT_SEC = FIRE_GOD_SWORD.impactSec;
/** 大招劍特效最後一格（餘韻完結）：施放後真實秒數 */
export const ULT_SWORD_END_SEC = FIRE_GOD_SWORD.timeline[FIRE_GOD_SWORD.timeline.length - 1]![0];
/** 特效時間線秒數 → 施放後真實秒數（remapStrikeTime 嘅反函數） */
function realTimeForEffect(effectSec: number): number {
  const tl = FIRE_GOD_SWORD.timeline;
  for (let i = 1; i < tl.length; i++) {
    const [r0, e0] = tl[i - 1]!;
    const [r1, e1] = tl[i]!;
    if (effectSec <= e1) return r0 + (r1 - r0) * (e1 > e0 ? (effectSec - e0) / (e1 - e0) : 1);
  }
  return tl[tl.length - 1]![0];
}
/** 劍身爆裂二次爆（特效 8.25 s）嘅施放後真實秒數，供運鏡第二次震 */
export const ULT_SWORD_DETONATE_SEC = realTimeForEffect(8.25);
/** 劍身長度（m，已乘 size） */
export const ULT_SWORD_LENGTH = 70 * FIRE_GOD_SWORD.vfxSize;
/** 劍完全推出法陣、開始懸停嘅施放後真實秒數（特效 3.0 s） */
export const ULT_SWORD_EMERGE_END_SEC = realTimeForEffect(3.0);
/** 天上法陣離落點高度（m）：特效本地 49.8 × size × swordLift（同 fire-god-sword.js fgsPortalY 一致） */
export const ULT_PORTAL_HEIGHT = 49.8 * FIRE_GOD_SWORD.vfxSize * (FIRE_GOD_SWORD.swordLift ?? 1);

/** 真實秒數 → 特效時間線秒數（關鍵點之間線性插值） */
export function remapStrikeTime(tl: ReadonlyArray<readonly [number, number]>, age: number): number {
  if (age <= tl[0]![0]) return tl[0]![1];
  for (let i = 1; i < tl.length; i++) {
    const [r1, e1] = tl[i]!;
    if (age <= r1) {
      const [r0, e0] = tl[i - 1]!;
      const k = r1 > r0 ? (age - r0) / (r1 - r0) : 1;
      return e0 + (e1 - e0) * k;
    }
  }
  return tl[tl.length - 1]![1];
}

/**
 * 火神劍劍尖離落點高度（m）：抄 fire-god-sword.js 第 3026–3041 行嘅 swordY 公式，再乘 size 同 swordLift。
 * @param releaseAge 大招施放後真實秒數
 */
export function ultSwordTipHeight(releaseAge: number): number {
  const t = remapStrikeTime(FIRE_GOD_SWORD.timeline, releaseAge);
  let y: number;
  if (t < 3) {
    const e = Math.min(1, Math.max(0, (t - 1.95) / 1.05));
    // 寫實劍模式用 smoothstep（同 fire-god-sword.js 第 3052 行一致）：由法陣慢慢推出
    const ease = e * e * (3 - 2 * e);
    y = 50.5 + (26.5 - 50.5) * ease;
  } else if (t < 3.5) {
    y = 26.5;
  } else if (t < 6.25) {
    const d = Math.min(1, (t - 3.5) / 2.75);
    y = 26.5 * (1 - (d < 0.25 ? 2 * d * d : d - 0.125) / 0.875);
  } else {
    y = 0;
  }
  const lift = t < 6.25 ? (FIRE_GOD_SWORD.swordLift ?? 1) : 1;
  return Math.max(0, y * FIRE_GOD_SWORD.vfxSize * lift);
}
