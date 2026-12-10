import type { ImpactFrameSequenceItem } from './lib/standalone/impact-frame.js';

/**
 * 動漫式衝擊幀風格（Gary 2026-12-10 參考片：命中嗰 1–2 幀成個畫面變風格化）。
 * 每一幀 = 00gamedevs impact-frame 嘅一個 pose（黑白墨稿／反相剪影／放射筆觸／線稿）＋一套上色：
 * - ink：黑白（原版）
 * - crimson：紅底黑剪影（參考片第 3 張）
 * - arcane：深紫底＋金色線條、保留少少場景明暗（參考片第 1、2 張），可加斜向金色排線同符文魔法陣
 */

type Rgb = readonly [number, number, number];

/** 一幀嘅上色：bw 0 → dark、1 → light（線性 HDR，喺 ToneMapping 之前） */
export interface ImpactPalette {
  readonly dark: Rgb;
  readonly light: Rgb;
  /** 0 = 純平塗；1 = 暗色按原畫面亮度深淺（睇到場景輪廓） */
  readonly sceneKeep: number;
  /** 斜向金色排線強度 */
  readonly streaks: number;
  /** 線稿加粗（release pose 嘅邊緣線本身只有 0.32 強度） */
  readonly bwGain: number;
}

/**
 * 呢個 pass 喺 ToneMapping／暖色調色之前：亮度 > 1 會觸發 bloom 泛光、紅色會被壓成橙，
 * 所以白用略帶藍嘅 ~1.1（抵銷暖色調、唔泛光），紅用 < 1 嘅純紅
 */
const WHITE: Rgb = [1.02, 1.1, 1.32];
const RED: Rgb = [0.92, 0.004, 0.002];
const INK: ImpactPalette = { dark: [0, 0, 0], light: WHITE, sceneKeep: 0, streaks: 0, bwGain: 1 };
const INK_REV: ImpactPalette = { dark: WHITE, light: [0, 0, 0], sceneKeep: 0, streaks: 0, bwGain: 1 };
const CRIMSON: ImpactPalette = { dark: [0.004, 0, 0], light: RED, sceneKeep: 0, streaks: 0, bwGain: 1 };
const GOLD: Rgb = [1.15, 0.86, 0.42];
const ARCANE_BG: Rgb = [0.075, 0.05, 0.24];
/** 紫底金線稿（場景邊緣變金線） */
const ARCANE_LINES: ImpactPalette = { dark: ARCANE_BG, light: GOLD, sceneKeep: 0.55, streaks: 0, bwGain: 4.2 };
/** 紫底＋金色斜向排線（配符文魔法陣） */
const ARCANE_STREAKS: ImpactPalette = { dark: [0.11, 0.075, 0.34], light: GOLD, sceneKeep: 1, streaks: 1, bwGain: 0 };

/** 一幀：pose 序列項目＋上色＋係咪顯示符文魔法陣 */
export interface ImpactBeat {
  readonly stage: ImpactFrameSequenceItem;
  readonly palette: ImpactPalette;
  readonly ring: boolean;
}

/** 一幀 ≈ 30 fps 下 1 格 */
const F1 = 1000 / 30;
const F2 = 2000 / 30;

const beat = (
  pose: ImpactFrameSequenceItem['pose'], mode: ImpactFrameSequenceItem['mode'],
  ms: number, palette: ImpactPalette, ring = false,
): ImpactBeat => ({ stage: { pose, mode, durationMs: ms, intensity: 1 }, palette, ring });

export type ImpactStyleId = 'ultimate' | 'finisher' | 'heavy' | 'arcane' | 'hurt';

/**
 * 各觸發點嘅幀序列：
 * - ultimate：大招終結爆（約 0.43 s，黑白 → 紅黑 → 紫金排線＋魔法陣 → 紫金線稿 → 紅黑大爆 → 黑白收）
 * - finisher：最後一擊（約 0.3 s）
 * - heavy：技能重擊命中 Boss（2 幀：紅黑剪影 → 黑白放射）
 * - arcane：Boss 轉階段（紫金魔法陣 2 幀＋線稿 1 幀）
 * - hurt：主角食 Boss 重招（1 幀紅黑）
 */
export const IMPACT_STYLES: Readonly<Record<ImpactStyleId, readonly ImpactBeat[]>> = {
  ultimate: [
    beat('detonate', 'inverted', F2, INK),
    beat('tear', 'monochrome', F2, CRIMSON),
    beat('clean', 'monochrome', F2, ARCANE_STREAKS, true),
    beat('release', 'inverted', F2, ARCANE_LINES, true),
    beat('silhouette', 'monochrome', F1, INK_REV),
    beat('detonate', 'inverted', F2, CRIMSON),
    beat('shock', 'monochrome', F2, INK),
  ],
  finisher: [
    beat('detonate', 'inverted', F2, INK),
    beat('tear', 'monochrome', F1, CRIMSON),
    beat('release', 'inverted', F2, ARCANE_LINES, true),
    beat('detonate', 'inverted', F2, CRIMSON),
  ],
  heavy: [
    beat('detonate', 'inverted', F1, CRIMSON),
    beat('detonate', 'inverted', F1, INK),
  ],
  arcane: [
    beat('clean', 'monochrome', F2, ARCANE_STREAKS, true),
    beat('release', 'inverted', F1, ARCANE_LINES, true),
  ],
  hurt: [
    beat('silhouette', 'monochrome', F1, CRIMSON),
  ],
};
