import type { LoopControl, SfxRecipe } from '../types';
import { crunchTo, def, EL_EARTH, EL_FIRE, EL_ICE, EL_LIGHTNING, EL_ULT, EL_WIND, jitter } from './common';

/** 玩家施法音色：元素儲能循環音（跟蓄力進度升調）、釋放 whoomp、普攻魔法彈與命中、能量不足提示。 */

const INF = Number.POSITIVE_INFINITY;
/** 各元素蓄力基頻：火、冰、雷、風、土、大招、普攻 */
const CHARGE_BASE: readonly number[] = [220, 660, 330, 440, 110, 146.83, 440];
const ULT_PAD: readonly number[] = [146.83, 185.0, 220.0, 293.66];
const GLINT: readonly number[] = [1, 2.76];
const HOLY: readonly number[] = [1, 1.26, 1.498, 2];

/**
 * 施法前搖儲能（循環，param = 元素索引）：正弦＋三角五度上升音、帶通白噪上升，音高與音量由蓄力進度即時控制；
 * 再疊一層元素音色（火噼啪／冰晶顫音／雷電嗡／風口哨／土轟鳴／大招 D 大三和弦 pad）。
 */
const charge: SfxRecipe = (k, v, t, _amp, param) => {
  const el = Math.round(param);
  const base = CHARGE_BASE[el] ?? 440;
  v.base = base;
  const g = k.gain(v, 0);
  g.connect(v.input);
  const o1 = k.osc(v, 'sine', base, t, INF);
  const o2 = k.osc(v, 'triangle', base * 1.5, t, INF);
  const og = k.gain(v, 0.35);
  o1.connect(og);
  o2.connect(og);
  og.connect(g);
  const n = k.noise(v, 'white', t, INF);
  const bp = k.filter(v, 'bandpass', base * 2, 2.5);
  const ng = k.gain(v, 0.6);
  k.connect(n, bp, ng, g);
  v.params.push(o1.frequency, o2.frequency, bp.frequency, g.gain);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.15, t + 0.08);

  if (el === EL_FIRE) {
    const c = k.noise(v, 'crackle', t, INF, 1.1);
    k.connect(c, k.filter(v, 'highpass', 1500, 0.7), k.gain(v, 0.35), g);
  } else if (el === EL_ICE) {
    const s = k.osc(v, 'sine', 3135.96, t, INF);
    const sg = k.gain(v, 0.06);
    k.lfo(v, 'sine', 11, 0.05, sg.gain, t, INF);
    k.connect(s, sg, g);
    k.connect(k.osc(v, 'sine', 4186.01, t, INF), k.gain(v, 0.035), g);
  } else if (el === EL_LIGHTNING) {
    const s = k.osc(v, 'sawtooth', 98, t, INF);
    const lbp = k.filter(v, 'bandpass', 1600, 3);
    k.lfo(v, 'square', 19, 600, lbp.frequency, t, INF);
    k.connect(s, k.shaper(v, 'crunch'), lbp, k.gain(v, 0.12), g);
  } else if (el === EL_WIND) {
    const w = k.noise(v, 'white', t, INF);
    const wbp = k.filter(v, 'bandpass', 1800, 15);
    k.lfo(v, 'sine', 1.2, 500, wbp.frequency, t, INF);
    k.connect(w, wbp, k.gain(v, 0.25), g);
  } else if (el === EL_EARTH) {
    const b = k.noise(v, 'brown', t, INF);
    k.connect(b, k.filter(v, 'lowpass', 200, 0.7), k.gain(v, 0.9), g);
    k.connect(k.osc(v, 'sine', 55, t, INF), k.gain(v, 0.3), g);
  } else if (el === EL_ULT) {
    const lp = k.filter(v, 'lowpass', 1200, 1);
    k.connect(lp, k.gain(v, 0.05), g);
    for (const f of ULT_PAD) {
      k.osc(v, 'sawtooth', f, t, INF, -8).connect(lp);
      k.osc(v, 'sawtooth', f, t, INF, 8).connect(lp);
    }
  }
  return INF;
};

/** 蓄力進度 p（0..1）→ 音高上升 2.6 倍、帶通上升 4 倍、音量 0.15 → 0.7 */
const chargeControl: LoopControl = (v, p, t) => {
  const f = v.base * (1 + 1.6 * p * p);
  v.params[0]?.setTargetAtTime(f, t, 0.05);
  v.params[1]?.setTargetAtTime(f * 1.5, t, 0.05);
  v.params[2]?.setTargetAtTime(v.base * 2 * (1 + 3 * p), t, 0.05);
  v.params[3]?.setTargetAtTime(0.15 + 0.55 * p, t, 0.05);
};

/** 釋放瞬間（param = 元素）：帶通下掃 whoomp＋悶擊＋元素尾韻 */
const castRelease: SfxRecipe = (k, v, t, _amp, param) => {
  const el = Math.round(param);
  k.burst(v, t, 'pink', 'bandpass', 2200, 300, 1.2, 0.005, 0.35, 0.8);
  k.boom(v, t, 140, 60, 0.3, 0.55);
  if (el === EL_FIRE) k.burst(v, t, 'brown', 'lowpass', 1200, 500, 0.8, 0.02, 0.5, 0.6);
  else if (el === EL_ICE) k.bell(v, t, 1760, GLINT, 0.5, 0.1);
  else if (el === EL_LIGHTNING) k.burst(v, t, 'white', 'highpass', 4000, 4000, 0.7, 0.001, 0.08, 0.7);
  else if (el === EL_WIND) k.burst(v, t, 'white', 'bandpass', 4000, 800, 3, 0.002, 0.12, 0.5);
  else if (el === EL_EARTH) k.boom(v, t, 70, 35, 0.6, 0.7);
  else if (el === EL_ULT) k.bell(v, t, 587.33, HOLY, 1.2, 0.15);
  return 1.3;
};

/** 普攻魔法彈（param = 元素）：起音 click＋次低 tick＋元素音色（每發音高隨機 ±6%） */
const basicCast: SfxRecipe = (k, v, t, _amp, param) => {
  const el = Math.round(param);
  const j = jitter(0.06);
  k.burst(v, t, 'white', 'highpass', 3000, 3000, 0.7, 0.0005, 0.015, 0.3);
  k.tone(v, t, 'sine', 180 * j, 90 * j, 0.002, 0.06, 0.25);
  if (el === EL_FIRE) {
    k.tone(v, t, 'triangle', 760 * j, 260 * j, 0.002, 0.13, 0.4);
    k.burst(v, t, 'pink', 'bandpass', 1800, 700, 1.5, 0.003, 0.12, 0.45);
    k.burst(v, t, 'crackle', 'highpass', 2500, 2500, 0.7, 0.002, 0.12, 0.4);
  } else if (el === EL_ICE) {
    k.tone(v, t, 'sine', 2400 * j, 1500 * j, 0.001, 0.1, 0.25);
    k.burst(v, t, 'white', 'highpass', 6000, 6000, 0.7, 0.001, 0.08, 0.35);
    k.tone(v, t + 0.01, 'triangle', 3800 * j, 3800 * j, 0.001, 0.06, 0.1);
  } else if (el === EL_LIGHTNING) {
    const bp = k.filter(v, 'bandpass', 1600, 1.5);
    bp.connect(v.input);
    k.tone(v, t, 'sawtooth', 1400 * j, 300 * j, 0.001, 0.12, 0.35, bp);
    k.burst(v, t, 'crackle', 'highpass', 3000, 3000, 0.7, 0.001, 0.1, 0.5);
  } else if (el === EL_WIND) {
    k.burst(v, t, 'white', 'bandpass', 3000, 1000, 3, 0.004, 0.12, 0.5);
    k.tone(v, t, 'sine', 600 * j, 300 * j, 0.004, 0.08, 0.15);
  } else {
    const lp = k.filter(v, 'lowpass', 900, 0.8);
    lp.connect(v.input);
    k.tone(v, t, 'square', 320 * j, 110 * j, 0.002, 0.13, 0.35, lp);
    k.burst(v, t, 'brown', 'lowpass', 600, 600, 0.7, 0.002, 0.1, 0.6);
  }
  return 0.3;
};

/** 普攻命中（param = 元素）：帶通噪聲爆裂＋悶擊（冰／土加碎粒） */
const BASIC_HIT_FREQ: readonly number[] = [1400, 4200, 2600, 3000, 900];
const basicImpact: SfxRecipe = (k, v, t, _amp, param) => {
  const el = Math.round(param);
  const f = (BASIC_HIT_FREQ[el] ?? 1500) * jitter(0.08);
  k.burst(v, t, 'white', 'bandpass', f, f * 0.6, 1.2, 0.002, 0.08, 0.6);
  k.tone(v, t, 'sine', 260, 110, 0.002, 0.09, 0.4);
  if (el === EL_ICE || el === EL_EARTH) k.grains(v, t, 3, 0.1, 1500, 6000, 0.03, 0.25);
  return 0.3;
};

/** 能量不足：兩下悶方波（233 → 196 Hz）＋漏氣嘶聲 */
const noEnergy: SfxRecipe = (k, v, t) => {
  const lp = k.filter(v, 'lowpass', 1100, 0.8);
  lp.connect(v.input);
  k.tone(v, t, 'square', 233.08, 233.08, 0.005, 0.09, 0.3, lp);
  k.tone(v, t + 0.11, 'square', 196, 196, 0.005, 0.12, 0.3, lp);
  k.burst(v, t + 0.02, 'white', 'bandpass', 900, 300, 1, 0.005, 0.2, 0.15, crunchTo(k, v, 0.6, 'soft'));
  return 0.45;
};

export const CAST_SFX = {
  charge: def(charge, 0.5, { ref: 5, reverb: 0.35, loop: true, control: chargeControl }),
  castRelease: def(castRelease, 0.7, { ref: 5, reverb: 0.4 }),
  basicCast: def(basicCast, 0.42, { ref: 4, reverb: 0.2, minInterval: 0.05 }),
  basicImpact: def(basicImpact, 0.5, { ref: 6, reverb: 0.3, minInterval: 0.04 }),
  noEnergy: def(noEnergy, 0.55, { positional: false, reverb: 0.1, minInterval: 0.35 }),
};
