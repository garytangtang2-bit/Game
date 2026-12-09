import type { LoopControl, SfxDef, SfxRecipe, SynthKitApi, VoiceSlot } from '../types';

/** 音效配方共用工具：元素索引、定義工廠、淡入、兩段掃頻、調幅級、失真輸出級、隨機音高。 */

/** 元素索引（配方 param 用）：0 火、1 冰、2 雷、3 風、4 土、5 大招、6 普攻 */
export const EL_FIRE = 0;
export const EL_ICE = 1;
export const EL_LIGHTNING = 2;
export const EL_WIND = 3;
export const EL_EARTH = 4;
export const EL_ULT = 5;
export const EL_BASIC = 6;

export function elementIndex(el: 'fire' | 'ice' | 'lightning' | 'wind' | 'earth'): number {
  return el === 'fire' ? EL_FIRE : el === 'ice' ? EL_ICE : el === 'lightning' ? EL_LIGHTNING : el === 'wind' ? EL_WIND : EL_EARTH;
}

interface DefOptions {
  ref?: number;
  reverb?: number;
  positional?: boolean;
  minInterval?: number;
  loop?: boolean;
  control?: LoopControl;
  duck?: number;
}

/** 建立音效定義（預設：3D 定位、參考距離 6 m、殘響 0.3、無限流） */
export function def(play: SfxRecipe, gain: number, o: DefOptions = {}): SfxDef {
  return {
    play,
    gain,
    ref: o.ref ?? 6,
    reverb: o.reverb ?? 0.3,
    positional: o.positional ?? true,
    minInterval: o.minInterval ?? 0,
    loop: o.loop,
    control: o.control,
    duck: o.duck,
  };
}

/** 循環聲音淡入到指定音量 */
export function fadeIn(param: AudioParam, t: number, level: number, dur: number): void {
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(level, t + dur);
}

/** 兩段指數滑音（先升後降，掃頻用） */
export function glide2(param: AudioParam, t: number, a: number, b: number, c: number, d1: number, d2: number): void {
  param.setValueAtTime(a, t);
  param.exponentialRampToValueAtTime(b, t + d1);
  param.exponentialRampToValueAtTime(c, t + d1 + d2);
}

/**
 * 調幅級：建立一個基準增益 base 嘅 GainNode，再用 LFO ±depth 調變（顫音、翻滾、嘶嘶冒泡）。
 * 放喺包絡之後，包絡歸零時 LFO 亦唔會漏聲。
 */
export function amStage(k: SynthKitApi, v: VoiceSlot, t: number, t1: number, base: number, rate: number, depth: number, type: OscillatorType = 'sine'): GainNode {
  const g = k.gain(v, base);
  k.lfo(v, type, rate, depth, g.gain, t, t1);
  return g;
}

/** 失真輸出級：shaper → gain → v.input，回傳 shaper 作為輸入點 */
export function crunchTo(k: SynthKitApi, v: VoiceSlot, level: number, curve: 'soft' | 'crunch' = 'crunch'): WaveShaperNode {
  const sh = k.shaper(v, curve);
  const g = k.gain(v, level);
  sh.connect(g);
  g.connect(v.input);
  return sh;
}

/** 隨機 ±spread 比例（令連發音效每次音高略有分別） */
export function jitter(spread: number): number {
  return 1 + (Math.random() * 2 - 1) * spread;
}
