import type { SfxRecipe } from '../types';
import { amStage, crunchTo, def, glide2 } from './common';

/**
 * 古岩守衛四招音色（全部同玩家技能分開，唔共用任何配方）。
 * 共通語彙：岩石研磨（啡噪窄帶＋鋸齒波顆粒調幅）、低沉呻吟（38–62 Hz 鋸齒）、熔岩嘶聲。
 */

/** 重拳蓄力（param = 前搖秒數）：岩石研磨＋岩縫爆裂聲＋低沉呻吟音高上升 */
const bossWindupSmash: SfxRecipe = (k, v, t, _amp, param) => {
  const d = Math.max(0.3, param);
  const end = t + d + 0.2;
  const grind = k.noise(v, 'brown', t, end);
  const bp = k.filter(v, 'bandpass', 170, 2.5);
  const g = k.gain(v, 0);
  k.swell(g.gain, t, d * 0.8, 0.8, d * 0.2, 0.1);
  k.connect(grind, bp, g, amStage(k, v, t, end, 0.6, 11, 0.4, 'sawtooth'), v.input);

  const creak = k.noise(v, 'crackle', t, end, 0.45);
  const cbp = k.filter(v, 'bandpass', 650, 1.5);
  const cg = k.gain(v, 0);
  k.swell(cg.gain, t, d * 0.7, 0.5, d * 0.3, 0.1);
  k.connect(creak, cbp, cg, v.input);

  const groan = k.osc(v, 'sawtooth', 38, t, end);
  k.glide(groan.frequency, t, 38, 58, d);
  const glp = k.filter(v, 'lowpass', 220, 3);
  const gg = k.gain(v, 0);
  k.swell(gg.gain, t, d * 0.6, 0.35, d * 0.4, 0.1);
  k.connect(groan, glp, gg, crunchTo(k, v, 1, 'soft'));
  return d + 0.2;
};

/** 重拳砸地：44 → 20 Hz 大地轟＋方波悶擊＋失真碎裂＋熔岩嘶嘶冒泡＋碎石雨 */
const bossSmash: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 44, 20, 2.2, 1.4);
  const lp = k.filter(v, 'lowpass', 300, 0.7);
  lp.connect(v.input);
  k.tone(v, t, 'square', 58, 34, 0.003, 0.4, 0.5, lp);
  k.burst(v, t, 'brown', 'lowpass', 900, 120, 0.7, 0.004, 1.2, 1.2, crunchTo(k, v, 0.6));
  k.burst(v, t, 'white', 'bandpass', 1800, 1200, 0.6, 0.0005, 0.06, 0.9);
  const end = t + 2.4;
  const hiss = k.noise(v, 'white', t, end);
  const hp = k.filter(v, 'highpass', 3500, 0.7);
  const hg = k.gain(v, 0);
  k.swell(hg.gain, t + 0.05, 0.15, 0.35, 0.3, 1.6);
  k.connect(hiss, hp, hg, amStage(k, v, t, end, 0.6, 14, 0.4), v.input);
  k.grains(v, t + 0.05, 16, 1.8, 400, 2600, 0.08, 0.55);
  return 3.0;
};

/** 掃擊蓄力：暗沉上升風壓（帶通 110 → 650 Hz）＋石磨刮聲＋呻吟 */
const bossWindupSweep: SfxRecipe = (k, v, t, _amp, param) => {
  const d = Math.max(0.3, param);
  const end = t + d + 0.15;
  const n = k.noise(v, 'pink', t, end);
  const bp = k.filter(v, 'bandpass', 110, 2);
  k.glide(bp.frequency, t, 110, 650, d);
  const g = k.gain(v, 0);
  k.swell(g.gain, t, d, 0.7, 0, 0.12);
  k.connect(n, bp, g, v.input);

  const sc = k.noise(v, 'crackle', t, end, 0.7);
  const sbp = k.filter(v, 'bandpass', 1400, 1.2);
  const sg = k.gain(v, 0);
  k.swell(sg.gain, t, d * 0.8, 0.35, d * 0.2, 0.1);
  k.connect(sc, sbp, sg, v.input);

  const groan = k.osc(v, 'sawtooth', 45, t, end);
  k.glide(groan.frequency, t, 45, 62, d);
  const gg = k.gain(v, 0);
  k.swell(gg.gain, t, d * 0.7, 0.3, d * 0.3, 0.1);
  k.connect(groan, k.filter(v, 'lowpass', 260, 2), gg, v.input);
  return d + 0.15;
};

/** 掃擊命中：巨型空氣揮掃（帶通 1800 → 140 Hz）＋高頻氣切＋石刮＋悶轟＋碎石 */
const bossSweep: SfxRecipe = (k, v, t) => {
  k.burst(v, t, 'pink', 'bandpass', 1800, 140, 1.4, 0.04, 0.6, 1.3);
  k.burst(v, t, 'white', 'bandpass', 4500, 600, 2, 0.02, 0.45, 0.45);
  k.burst(v, t, 'crackle', 'bandpass', 900, 700, 1, 0.02, 0.7, 0.6);
  k.boom(v, t + 0.05, 72, 38, 0.7, 0.9);
  k.grains(v, t + 0.08, 10, 1.0, 500, 2400, 0.07, 0.45);
  return 1.6;
};

/** 岩石投擲蓄力：撬起巨石四下失真爆裂＋顫音呻吟＋研磨＋暗重力 FM 嗡聲 */
const RIP_TIMES: readonly number[] = [0, 0.18, 0.31, 0.55];
const bossWindupThrow: SfxRecipe = (k, v, t, _amp, param) => {
  const d = Math.max(0.3, param);
  const end = t + d + 0.2;
  const crack = crunchTo(k, v, 0.6);
  for (const rt of RIP_TIMES) k.burst(v, t + rt * d, 'white', 'lowpass', 2200, 800, 0.8, 0.0008, 0.09, 0.7, crack);

  const groan = k.osc(v, 'sawtooth', 62, t, end);
  k.glide(groan.frequency, t, 62, 46, d);
  k.lfo(v, 'sine', 5, 2, groan.frequency, t, end);
  const gg = k.gain(v, 0);
  k.swell(gg.gain, t, d * 0.5, 0.35, d * 0.5, 0.15);
  k.connect(groan, k.filter(v, 'lowpass', 300, 2), gg, crunchTo(k, v, 1, 'soft'));

  k.burst(v, t, 'brown', 'bandpass', 220, 220, 2, d * 0.6, d * 0.5, 0.5);

  const hum = k.osc(v, 'sine', 55, t, end);
  k.lfo(v, 'sine', 7, 12, hum.frequency, t, end);
  const hg = k.gain(v, 0);
  k.swell(hg.gain, t, d * 0.8, 0.3, d * 0.2, 0.15);
  k.connect(hum, hg, v.input);
  return d + 0.2;
};

/** 巨石擲出（param = 飛行秒數）：低沉滾動呼嘯（帶通 160 → 520 → 140 Hz）＋石塊翻滾聲 */
const bossThrowRelease: SfxRecipe = (k, v, t, _amp, param) => {
  const d = Math.max(0.3, param);
  const end = t + d + 0.1;
  const n = k.noise(v, 'brown', t, end);
  const bp = k.filter(v, 'bandpass', 160, 1.5);
  glide2(bp.frequency, t, 160, 520, 140, d * 0.5, d * 0.5);
  const g = k.gain(v, 0);
  k.swell(g.gain, t, d * 0.5, 1.0, 0, d * 0.5);
  k.connect(n, bp, g, v.input);
  k.burst(v, t, 'crackle', 'bandpass', 500, 500, 1, d * 0.4, d * 0.6, 0.4);
  return d + 0.1;
};

/** 巨石落地：轟＋失真碎裂＋爆裂＋暗重力搖晃（82 → 40 Hz FM 6.5 Hz）＋碎石 */
const bossThrowImpact: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 58, 26, 1.6, 1.3);
  k.burst(v, t, 'brown', 'lowpass', 2600, 160, 0.8, 0.003, 1.1, 1.0, crunchTo(k, v, 0.6));
  k.burst(v, t, 'white', 'highpass', 2000, 2000, 0.7, 0.0005, 0.05, 0.8);
  const w = k.osc(v, 'sine', 82, t, t + 1.8);
  k.glide(w.frequency, t, 82, 40, 1.6);
  k.lfo(v, 'sine', 6.5, 30, w.frequency, t, t + 1.8);
  const wg = k.gain(v, 0);
  k.perc(wg.gain, t, 0.02, 0.5, 1.6);
  k.connect(w, wg, v.input);
  k.grains(v, t + 0.05, 14, 1.5, 450, 2800, 0.08, 0.5);
  return 2.4;
};

export const BOSS_ATTACK_SFX = {
  bossWindupSmash: def(bossWindupSmash, 0.75, { ref: 14, reverb: 0.35 }),
  bossSmash: def(bossSmash, 1.0, { ref: 18, reverb: 0.55, duck: 0.55 }),
  bossWindupSweep: def(bossWindupSweep, 0.7, { ref: 14, reverb: 0.3 }),
  bossSweep: def(bossSweep, 0.95, { ref: 16, reverb: 0.45, duck: 0.35 }),
  bossWindupThrow: def(bossWindupThrow, 0.75, { ref: 14, reverb: 0.35 }),
  bossThrowRelease: def(bossThrowRelease, 0.8, { ref: 12, reverb: 0.3 }),
  bossThrowImpact: def(bossThrowImpact, 1.0, { ref: 16, reverb: 0.5, duck: 0.5 }),
};
