import type { ImpactFrameSequenceItem, MangaLook } from './lib/standalone/impact-frame.js';

/**
 * 動漫式衝擊幀風格（Gary 2026-12-10 參考片 F:/del/ScreenRecording_12-09-2026 21-50-30_1.MP4，
 * Haiku 逐格分析 19 次衝擊，報告：assets-src/vfx-ref/impact-ref/haiku_reports.md）。
 *
 * 參考片規律（照用）：
 * 1. 次次先「白底黑墨」：黑剪影＋場景黑線稿＋由命中點射出嘅黑速度線（1–3 格）
 * 2. 第二拍先轉色：火金（深啡黑底金線白星爆 → 橙黃色階場景＋黑白雙色線）、紅黑碎塊、反相、紫
 * 3. 每個樣撐 1–3 格（60 fps），大招中段橙金凍結最耐
 * 4. 收尾唔硬切：暖色洗白 2–13 格淡出
 * 我哋自己改嘅（參考片冇／唔適合）：
 * - 土、風重擊用「白墨 → 黑底紅碎塊」（參考片火爆用；我哋火有專屬火金）
 * - 雷、冰、Boss 轉階段用紫：參考片紫係光束連擊，我哋改成「紫墨線稿 → 單格黑白墨圈 → 紫底米白排線＋金符文魔法陣」
 * - 主角受重擊：白墨 1 格 → 紅底黑剪影 2 格（參考片 f57–63 嘅紅底黑線）
 *
 * 顏色係線性 HDR、喺 ToneMapping／暖色調色之前：亮度 > 1 會泛光、紅會被壓成橙，
 * 所以白用略帶藍嘅 ~1.1，紅用 < 1 嘅純紅。
 */

type Rgb = readonly [number, number, number];

const WHITE: Rgb = [1.02, 1.1, 1.32];
const BLACK: Rgb = [0, 0, 0];
const RED: Rgb = [0.92, 0.004, 0.002];
const BROWN_BLACK: Rgb = [0.05, 0.02, 0.006];
const BROWN: Rgb = [0.11, 0.035, 0.006];
const GOLD: Rgb = [1.25, 0.72, 0.08];
const ORANGE: Rgb = [1.05, 0.26, 0.012];
const YELLOW: Rgb = [1.2, 0.92, 0.18];
const INK_BROWN: Rgb = [0.16, 0.035, 0.004];
const INDIGO: Rgb = [0.075, 0.045, 0.26];
const CREAM: Rgb = [1.1, 0.98, 0.72];

/** 白底黑墨：剪影＋暗位＋線稿＋黑速度線（每次衝擊嘅第一拍） */
const INK_WHITE: MangaLook = {
  paper: WHITE, ink: BLACK, inkFill: 0.55, inkThreshold: 0.065, line: 1, silhouette: 1,
  rayA: BLACK, rayADensity: 0.55, rayInner: 0.26, rayThick: 1.15,
};
/** 白墨＋黑細圈（參考片 f1457、f1987：大擊第一拍） */
const INK_WHITE_RING: MangaLook = { ...INK_WHITE, ring: BLACK, ringRadius: 0.27 };
/** 黑金：深啡黑底、場景橙色暗紋、金色速度線、白鋸齒星爆 */
const DARK_GOLD: MangaLook = {
  paper: BROWN_BLACK, paper2: BROWN, posterize: 1, ink: ORANGE, line: 0.28, silhouette: 0,
  rayA: GOLD, rayADensity: 0.62, rayInner: 0.22, rayThick: 1.05,
  burst: WHITE, burstRadius: 0.2,
};
/** 橙金：場景色階化成橙至黃、深啡線稿、黑白雙色速度線、白星爆 */
const ORANGE_GOLD: MangaLook = {
  paper: ORANGE, paper2: YELLOW, posterize: 1, ink: INK_BROWN, line: 0.85, silhouette: 0.85,
  rayA: BLACK, rayADensity: 0.42, rayB: WHITE, rayBDensity: 0.36, rayInner: 0.24, rayThick: 1.2,
  burst: WHITE, burstRadius: 0.24,
};
/** 黑底紅碎塊：剪影同暗位變紅、紅速度線 */
const RED_SHARD: MangaLook = {
  paper: [0.004, 0, 0], ink: RED, inkFill: 0.55, inkThreshold: 0.065, line: 0.6, silhouette: 1,
  rayA: RED, rayADensity: 0.6, rayInner: 0.24, rayThick: 1.1,
};
/** 紅底黑剪影＋黑速度線（主角受擊） */
const RED_FIELD: MangaLook = {
  paper: RED, ink: BLACK, inkFill: 0.55, inkThreshold: 0.065, line: 0.8, silhouette: 1,
  rayA: BLACK, rayADensity: 0.5, rayInner: 0.3, rayThick: 1,
};
/** 白底紅線稿（參考片 f1469：大招中段喘一口氣） */
const RED_LINE: MangaLook = {
  paper: WHITE, ink: [0.95, 0.16, 0.02], line: 1, silhouette: 0.6,
  rayA: [0.85, 0.08, 0.02], rayADensity: 0.3, rayInner: 0.45, rayThick: 0.55,
};
/** 紫墨：靛紫底、米白線稿同剪影、白尖速度線 */
const ARC_INDIGO: MangaLook = {
  paper: INDIGO, ink: CREAM, line: 1, silhouette: 1,
  rayA: WHITE, rayADensity: 0.45, rayInner: 0.22, rayThick: 0.75,
};
/** 單格黑白墨＋黑圈（參考片紫段中間夾嘅一格） */
const ARC_BW: MangaLook = { ...INK_WHITE, paper: CREAM, ring: BLACK, ringRadius: 0.32 };
/** 紫符文：紫底米白斜排線、白細星爆（配 DOM 金符文魔法陣） */
const ARC_RUNE: MangaLook = {
  paper: [0.1, 0.06, 0.32], ink: CREAM, line: 0.55, silhouette: 0.8,
  streak: CREAM, streaks: 1, burst: WHITE, burstRadius: 0.12,
};

// ── Gary 12-11：「衝擊幀顏色同技能唔啱」→ 冰／風／土各自用返技能本身顏色（白墨第一拍之後轉色） ──
const NAVY: Rgb = [0.008, 0.03, 0.12];
const ICE_CYAN: Rgb = [0.32, 0.86, 1.3];
const ICE_WHITE: Rgb = [0.95, 1.12, 1.42];
const TEAL_DARK: Rgb = [0.006, 0.1, 0.085];
const MINT: Rgb = [0.42, 1.18, 0.78];
const EMBER: Rgb = [1.15, 0.36, 0.035];
const SAND: Rgb = [1.15, 0.74, 0.3];
const EARTH_INK: Rgb = [0.13, 0.045, 0.012];

/** 冰深：深藍底、冰藍線稿、白速度線、白星爆（冰刺爆出嗰下） */
const ICE_DEEP: MangaLook = {
  paper: NAVY, ink: ICE_CYAN, line: 0.9, silhouette: 0.35,
  rayA: ICE_WHITE, rayADensity: 0.55, rayInner: 0.22, rayThick: 1.0,
  burst: ICE_WHITE, burstRadius: 0.18,
};
/** 冰白：場景色階化成冰藍至白、深藍線稿同剪影、深藍＋白雙色速度線 */
const ICE_PALE: MangaLook = {
  paper: ICE_CYAN, paper2: ICE_WHITE, posterize: 1, ink: NAVY, line: 0.85, silhouette: 0.85,
  rayA: NAVY, rayADensity: 0.4, rayB: ICE_WHITE, rayBDensity: 0.34, rayInner: 0.24, rayThick: 1.1,
};
/** 風青：深青底、薄荷綠線稿同剪影、白斜排線（風刃方向感）、薄荷速度線 */
const WIND_TEAL: MangaLook = {
  paper: TEAL_DARK, ink: MINT, line: 1, silhouette: 1,
  rayA: MINT, rayADensity: 0.5, rayInner: 0.24, rayThick: 0.9,
  streak: ICE_WHITE, streaks: 1,
};
/** 土燼：深啡黑底、熔橙暗紋、橙速度線、白星爆（隕石落地嗰下） */
const EARTH_EMBER: MangaLook = {
  paper: BROWN_BLACK, paper2: BROWN, posterize: 1, ink: EMBER, line: 0.3, silhouette: 0,
  rayA: EMBER, rayADensity: 0.62, rayInner: 0.22, rayThick: 1.1,
  burst: CREAM, burstRadius: 0.22,
};
/** 土沙：場景色階化成熔橙至沙黃、深啡線稿同剪影、黑＋米白雙色速度線 */
const EARTH_SAND: MangaLook = {
  paper: EMBER, paper2: SAND, posterize: 1, ink: EARTH_INK, line: 0.9, silhouette: 0.9,
  rayA: BLACK, rayADensity: 0.45, rayB: CREAM, rayBDensity: 0.3, rayInner: 0.24, rayThick: 1.2,
};

/** 一拍：撐幾多格（60 fps）、乜嘢樣、有冇符文魔法陣 */
export interface ImpactBeat {
  readonly stage: ImpactFrameSequenceItem;
  readonly look: MangaLook;
  readonly ring: boolean;
}

/** 收尾洗白：CSS 顏色、起始不透明度、幾多毫秒淡走 */
export interface ImpactWash {
  readonly color: string;
  readonly alpha: number;
  readonly ms: number;
}

export interface ImpactStyle {
  readonly beats: readonly ImpactBeat[];
  readonly wash: ImpactWash | null;
  /**
   * 傷害之後再等幾多毫秒（真實時間）先播。Gary 12-11 實測：火柱、冰刺、隕石落地爆炸、巨劍插入
   * 都係同傷害同一格先生成，即刻播衝擊幀會遮住招式最勁嗰下，衝擊幀完咗先見到 → 似播早咗。
   * 等特效衝起一瞬先凍結（已計埋命中停頓 60–120 ms）
   */
  readonly delayMs: number;
}

/** 60 fps 一格 */
const F = 1000 / 60;
/**
 * Gary 12-10 試玩：「衝擊幀太短，畫面上基本上睇唔到」。參考片 60 fps 錄屏，但我哋實際遊戲時經常唔夠 60 fps、
 * 加上 hit-stop 同鏡頭震，1–2 格一閃就過；所以每拍撐 2.5 倍（火命中 7 格 → 約 0.29 s，大招 → 約 1.1 s）
 */
// Gary 12-10 21:4x（改高畫質之後衝擊幀睇得清楚晒）：「停頓時間有少少太長」→ 2.5 減到 1.7（火命中約 0.20 s、大招約 0.74 s）
// Gary 12-11：「有少少太長，短多啲啲」→ 1.7 減到 1.35（每格 22.5 ms：火命中約 0.16 s）
const HOLD = 1.35;

/** 一拍（pose 只係俾 vendor 計時用；畫面由 manga 路線畫） */
const b = (frames: number, look: MangaLook, ring = false): ImpactBeat => ({
  stage: { pose: 'clean', mode: 'monochrome', durationMs: frames * F * HOLD, intensity: 1 }, look, ring,
});

export type ImpactStyleId = 'ultimate' | 'finisher' | 'fire' | 'ice' | 'wind' | 'earth' | 'arcane' | 'hurt';

const WARM_WASH: ImpactWash = { color: '#ffe7a0', alpha: 0.75, ms: 150 };

/**
 * 各觸發點（Gary 12-11：只有雷可接受 → 其他招跟返技能顏色、對準最勁嗰下、縮短）：
 * - ultimate 大招命中：18 格（約 0.41 s）白墨圈 → 黑金 → 橙金凍結 → 白墨一閃 → 黑金 → 橙金；
 *   淨係火神劍嘅金橙（以前夾咗紫符文、反相、紅黑，同巨劍唔同色）；劍插入後 0.28 s 先播
 * - finisher 最後一擊：15 格 白墨圈 → 黑金 → 橙金 → 紅線稿 → 紅黑；暖色洗白
 * - fire 火命中：7 格 白墨圈 → 黑金 → 橙金；火柱衝起後 0.22 s 先播
 * - ice 冰命中：6 格 白墨圈 → 深藍冰線 → 冰藍白；冰刺爆出後 0.22 s 先播
 * - wind 風命中：5 格 白墨 → 深青薄荷；旋風撞到 Boss 即播（嗰下就係最勁）
 * - earth 土命中：6 格 白墨圈 → 啡黑熔橙 → 熔橙沙黃；隕石落地爆炸後 0.26 s 先播
 * - arcane 雷命中、Boss 轉階段：6 格 紫墨 → 黑白墨圈 → 紫符文＋魔法陣（Gary 接受，唔郁）
 * - hurt 主角食重招：3 格 白墨 → 紅底黑剪影
 */
export const IMPACT_STYLES: Readonly<Record<ImpactStyleId, ImpactStyle>> = {
  ultimate: {
    beats: [
      b(3, INK_WHITE_RING), b(2, DARK_GOLD), b(6, ORANGE_GOLD),
      b(1, INK_WHITE), b(2, DARK_GOLD), b(4, ORANGE_GOLD),
    ],
    wash: { color: '#ffe3a0', alpha: 0.8, ms: 200 },
    delayMs: 280,
  },
  finisher: {
    beats: [b(3, INK_WHITE_RING), b(2, DARK_GOLD), b(5, ORANGE_GOLD), b(2, RED_LINE), b(3, RED_SHARD)],
    wash: { color: '#ffe3a0', alpha: 0.8, ms: 200 },
    delayMs: 0,
  },
  fire: {
    beats: [b(2, INK_WHITE_RING), b(2, DARK_GOLD), b(3, ORANGE_GOLD)],
    wash: WARM_WASH,
    delayMs: 220,
  },
  ice: {
    beats: [b(2, INK_WHITE_RING), b(2, ICE_DEEP), b(2, ICE_PALE)],
    wash: { color: '#e2f6ff', alpha: 0.65, ms: 120 },
    delayMs: 220,
  },
  wind: {
    beats: [b(2, INK_WHITE), b(3, WIND_TEAL)],
    wash: { color: '#e4fff2', alpha: 0.6, ms: 110 },
    delayMs: 0,
  },
  earth: {
    beats: [b(2, INK_WHITE_RING), b(2, EARTH_EMBER), b(2, EARTH_SAND)],
    wash: { color: '#ffdcae', alpha: 0.7, ms: 130 },
    delayMs: 260,
  },
  arcane: {
    beats: [b(2, ARC_INDIGO), b(1, ARC_BW), b(3, ARC_RUNE, true)],
    wash: { color: '#e9dcff', alpha: 0.6, ms: 110 },
    delayMs: 0,
  },
  hurt: {
    beats: [b(1, INK_WHITE), b(2, RED_FIELD)],
    wash: null,
    delayMs: 0,
  },
};
