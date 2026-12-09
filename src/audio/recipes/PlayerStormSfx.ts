import type { SfxRecipe } from '../types';
import { amStage, crunchTo, def, fadeIn, glide2 } from './common';

/** 玩家雷／風音色：雷矢電流嗡嗡、落雷滾雷、風刃帶通掃頻、旋風循環、風刃連擊。 */

const INF = Number.POSITIVE_INFINITY;

/**
 * 雷矢飛行（param = 飛行秒數）：失真雙鋸齒電流嗡嗡（方波 21 Hz 抖動帶通）＋上升電弧尖鳴＋高頻電火花噼啪，
 * 全體經 13 Hz 方波閃爍調幅，似電弧不穩定跳動。
 */
const lightningCast: SfxRecipe = (k, v, t, _amp, param) => {
  const d = Math.max(0.4, param);
  const end = t + d + 0.2;
  const bus = amStage(k, v, t, end, 0.78, 13, 0.22, 'square');
  bus.connect(v.input);

  const s1 = k.osc(v, 'sawtooth', 98, t, end);
  const s2 = k.osc(v, 'sawtooth', 147.5, t, end);
  const sh = k.shaper(v, 'crunch');
  const bp = k.filter(v, 'bandpass', 1500, 2.2);
  k.lfo(v, 'square', 21, 700, bp.frequency, t, end);
  const g = k.gain(v, 0);
  k.swell(g.gain, t, 0.06, 0.5, Math.max(0.05, d - 0.1), 0.14);
  s1.connect(sh);
  s2.connect(sh);
  k.connect(sh, bp, g, bus);

  const whine = k.osc(v, 'sawtooth', 320, t, end);
  k.glide(whine.frequency, t, 320, 1300, d);
  const wbp = k.filter(v, 'bandpass', 1800, 1.0);
  const wg = k.gain(v, 0);
  k.swell(wg.gain, t, 0.1, 0.12, Math.max(0.05, d - 0.15), 0.1);
  k.connect(whine, wbp, wg, bus);

  const zap = k.noise(v, 'crackle', t, end, 1.7);
  const zhp = k.filter(v, 'highpass', 2500, 0.7);
  const zg = k.gain(v, 0);
  k.swell(zg.gain, t, 0.04, 0.8, Math.max(0.05, d - 0.1), 0.12);
  k.connect(zap, zhp, zg, bus);

  k.burst(v, t, 'white', 'highpass', 5000, 3000, 0.7, 0.001, 0.06, 0.8);
  return d + 0.25;
};

/**
 * 落雷：三連極短高頻爆裂（失真）＋次低頻轟＋長滾雷（啡噪低通由 600 降到 110 Hz，雙 LFO 不規則翻滾）＋電火花餘韻。
 */
const thunder: SfxRecipe = (k, v, t) => {
  const crack = crunchTo(k, v, 0.7);
  k.burst(v, t, 'white', 'highpass', 2200, 1200, 0.6, 0.0005, 0.12, 1.2, crack);
  k.burst(v, t + 0.035, 'white', 'bandpass', 3200, 2400, 0.8, 0.0005, 0.08, 0.8, crack);
  k.burst(v, t + 0.09, 'white', 'bandpass', 2600, 1800, 0.8, 0.0005, 0.07, 0.5, crack);
  k.boom(v, t, 72, 28, 0.9, 1.0);

  const end = t + 3.8;
  const rum = k.noise(v, 'brown', t, end);
  const lp = k.filter(v, 'lowpass', 600, 0.8);
  k.glide(lp.frequency, t, 600, 110, 3.2);
  const env = k.gain(v, 0);
  k.perc(env.gain, t + 0.02, 0.09, 1.1, 3.4);
  const am1 = amStage(k, v, t, end, 0.7, 4.7, 0.3);
  const am2 = amStage(k, v, t, end, 0.75, 1.9, 0.25);
  k.connect(rum, lp, env, am1, am2, v.input);

  const cr = k.noise(v, 'crackle', t, t + 1.0, 1.4);
  const hp = k.filter(v, 'highpass', 4000, 0.7);
  const cg = k.gain(v, 0);
  k.perc(cg.gain, t, 0.01, 0.5, 0.7);
  k.connect(cr, hp, cg, v.input);
  return 3.9;
};

/** 風刃出手：帶通噪聲掃頻（300 → 2800 → 700 Hz）＋高 Q 口哨掃頻＋低頻陣風 */
const windCast: SfxRecipe = (k, v, t) => {
  const n = k.noise(v, 'pink', t, t + 0.9);
  const bp = k.filter(v, 'bandpass', 300, 4);
  glide2(bp.frequency, t, 300, 2800, 700, 0.25, 0.45);
  const g = k.gain(v, 0);
  k.swell(g.gain, t, 0.08, 0.9, 0.15, 0.45);
  k.connect(n, bp, g, v.input);

  const w = k.noise(v, 'white', t, t + 0.9);
  const wbp = k.filter(v, 'bandpass', 900, 14);
  glide2(wbp.frequency, t, 900, 3200, 1400, 0.22, 0.45);
  const wg = k.gain(v, 0);
  k.swell(wg.gain, t, 0.06, 0.4, 0.12, 0.4);
  k.connect(w, wbp, wg, v.input);

  k.burst(v, t, 'brown', 'lowpass', 300, 300, 0.7, 0.05, 0.6, 0.5);
  return 0.95;
};

/**
 * 風刃旋風（循環，跟住旋風移動）：粉紅噪帶通呼嘯（0.85 Hz 掃頻）＋高 Q 口哨（1.3 Hz 掃頻、翻滾調幅）
 * ＋低頻陣風（0.6 Hz 起伏）＋捲起碎石沙沙聲。
 */
const windCyclone: SfxRecipe = (k, v, t) => {
  const body = k.noise(v, 'pink', t, INF);
  const bp = k.filter(v, 'bandpass', 700, 3);
  k.lfo(v, 'sine', 0.85, 450, bp.frequency, t, INF);
  const bg = k.gain(v, 0);
  fadeIn(bg.gain, t, 0.85, 0.5);
  k.connect(body, bp, bg, v.input);

  const wh = k.noise(v, 'white', t, INF);
  const wbp = k.filter(v, 'bandpass', 1900, 18);
  k.lfo(v, 'sine', 1.3, 600, wbp.frequency, t, INF);
  const wg = k.gain(v, 0);
  fadeIn(wg.gain, t, 0.4, 0.5);
  k.connect(wh, wbp, wg, amStage(k, v, t, INF, 0.6, 0.4, 0.4, 'triangle'), v.input);

  const gust = k.noise(v, 'brown', t, INF);
  const glp = k.filter(v, 'lowpass', 260, 0.7);
  const gg = k.gain(v, 0);
  fadeIn(gg.gain, t, 0.6, 0.4);
  k.connect(gust, glp, gg, amStage(k, v, t, INF, 0.7, 0.6, 0.3), v.input);

  const peb = k.noise(v, 'crackle', t, INF, 0.6);
  const pbp = k.filter(v, 'bandpass', 1200, 1);
  const pg = k.gain(v, 0);
  fadeIn(pg.gain, t, 0.3, 0.6);
  k.connect(peb, pbp, pg, v.input);
  return INF;
};

/** 風刃連擊命中：雙刀風切（帶通高頻急降）＋悶擊 */
const windSlash: SfxRecipe = (k, v, t) => {
  k.burst(v, t, 'white', 'bandpass', 5000, 1100, 2, 0.002, 0.14, 0.8);
  k.burst(v, t + 0.05, 'white', 'bandpass', 3800, 900, 2, 0.002, 0.12, 0.5);
  k.tone(v, t, 'sine', 220, 90, 0.003, 0.1, 0.5);
  return 0.4;
};

export const STORM_SFX = {
  lightningCast: def(lightningCast, 0.5, { ref: 7, reverb: 0.35 }),
  thunder: def(thunder, 0.95, { ref: 14, reverb: 0.7, duck: 0.4 }),
  windCast: def(windCast, 0.6, { ref: 5, reverb: 0.3 }),
  windCyclone: def(windCyclone, 0.55, { ref: 8, reverb: 0.3, loop: true }),
  windSlash: def(windSlash, 0.6, { ref: 7, reverb: 0.3, minInterval: 0.04 }),
};
