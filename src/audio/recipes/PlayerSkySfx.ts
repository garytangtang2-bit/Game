import type { SfxRecipe } from '../types';
import { amStage, crunchTo, def } from './common';

/** 玩家隕石／大招音色：隕石下落呼嘯與撞地、大招蓄力 D 大三和弦 pad、光柱轟鳴、連爆、終結大爆。 */

/** D 大三和弦（大招聖光感）：D3 F#3 A3 D4 F#4 */
const D_MAJOR: readonly number[] = [146.83, 185.0, 220.0, 293.66, 369.99];
/** 大三和弦泛音比（D5 起：根、大三度、五度、八度、高八度大三度、高五度） */
const MAJOR_BELL: readonly number[] = [1, 1.26, 1.498, 2, 2.52, 3];

/**
 * 隕石下落（param = 撞地前秒數）：正弦呼嘯音高由 2400 指數降到 160 Hz（帶通鋸齒加厚）＋
 * 粉紅噪轟鳴漸強（低通逐步打開）＋火焰噼啪；撞地瞬間收聲交俾 meteorImpact。
 */
const meteorFall: SfxRecipe = (k, v, t, _amp, param) => {
  const d = Math.max(0.3, param);
  const end = t + d + 0.12;
  const w = k.osc(v, 'sine', 2400, t, end);
  k.glide(w.frequency, t, 2400, 160, d);
  const wg = k.gain(v, 0);
  k.swell(wg.gain, t, d * 0.7, 0.35, d * 0.3, 0.06);
  k.connect(w, wg, v.input);

  const s = k.osc(v, 'sawtooth', 1200, t, end);
  k.glide(s.frequency, t, 1200, 80, d);
  const sbp = k.filter(v, 'bandpass', 1800, 8);
  k.glide(sbp.frequency, t, 2400, 200, d);
  const sg = k.gain(v, 0);
  k.swell(sg.gain, t, d * 0.8, 0.12, d * 0.2, 0.06);
  k.connect(s, sbp, sg, v.input);

  const roar = k.noise(v, 'pink', t, end);
  const lp = k.filter(v, 'lowpass', 600, 0.8);
  k.glide(lp.frequency, t, 600, 3500, d);
  const rg = k.gain(v, 0);
  k.swell(rg.gain, t, d, 0.9, 0, 0.08);
  k.connect(roar, lp, rg, v.input);

  const cr = k.noise(v, 'crackle', t, end, 1.2);
  const hp = k.filter(v, 'highpass', 2000, 0.7);
  const cg = k.gain(v, 0);
  k.swell(cg.gain, t, d * 0.9, 0.5, d * 0.1, 0.06);
  k.connect(cr, hp, cg, v.input);
  return d + 0.15;
};

/** 隕石撞地：次低頻 62 → 22 Hz 大轟＋方波悶擊＋失真碎裂＋高頻爆裂＋碎石雨＋長地鳴 */
const meteorImpact: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 62, 22, 2.0, 1.25);
  const lp = k.filter(v, 'lowpass', 400, 0.7);
  lp.connect(v.input);
  k.tone(v, t, 'square', 90, 40, 0.004, 0.5, 0.35, lp);
  k.burst(v, t, 'brown', 'lowpass', 3500, 180, 0.8, 0.003, 1.4, 1.0, crunchTo(k, v, 0.6));
  k.burst(v, t, 'white', 'highpass', 1800, 1800, 0.7, 0.0005, 0.07, 1.0);
  k.grains(v, t + 0.05, 14, 1.6, 500, 3200, 0.07, 0.55);
  k.burst(v, t, 'brown', 'lowpass', 200, 200, 0.7, 0.15, 3.0, 0.7);
  return 3.4;
};

/**
 * 大招蓄力（param = 秒數）：鋸齒上升音（帶通跟隨）＋白噪高通上升＋D 大三和弦 pad（每音兩條 ±9 cents 鋸齒，
 * 低通由 500 打開到 4200 Hz，延續到光柱）＋D1 次低頻漸強。
 */
const ultCast: SfxRecipe = (k, v, t, _amp, param) => {
  const d = Math.max(0.3, param);
  const end = t + d + 4.0;
  const r = k.osc(v, 'sawtooth', 180, t, t + d + 0.4);
  k.glide(r.frequency, t, 180, 1400, d);
  const rbp = k.filter(v, 'bandpass', 400, 3);
  k.glide(rbp.frequency, t, 400, 2800, d);
  const rg = k.gain(v, 0);
  k.swell(rg.gain, t, d, 0.25, 0, 0.3);
  k.connect(r, rbp, rg, v.input);

  k.burst(v, t, 'white', 'highpass', 400, 6000, 0.7, d, 0.25, 0.45);

  const plp = k.filter(v, 'lowpass', 500, 1.2);
  k.glide(plp.frequency, t, 500, 4200, d + 0.6);
  const pg = k.gain(v, 0);
  k.swell(pg.gain, t, 0.5, 0.07, d + 1.2, 2.2);
  k.connect(plp, pg, v.input);
  for (const f of D_MAJOR) {
    k.osc(v, 'sawtooth', f, t, end, -9).connect(plp);
    k.osc(v, 'sawtooth', f, t, end, 9).connect(plp);
  }

  const sub = k.osc(v, 'sine', 36.71, t, end);
  const sg = k.gain(v, 0);
  k.swell(sg.gain, t, d, 0.4, 0.8, 1.5);
  k.connect(sub, sg, v.input);
  return d + 4.0;
};

/** 星劍光柱貫地（param = 光柱秒數）：D 和弦失真鋸齒轟鳴＋聖光高音顫音＋氣流嘶聲（23 Hz 震顫）＋落地大轟 */
const ultPillar: SfxRecipe = (k, v, t, _amp, param) => {
  const d = Math.max(0.5, param);
  const end = t + d + 0.7;
  k.boom(v, t, 80, 30, 0.9, 1.0);
  const sh = k.shaper(v, 'crunch');
  const lp = k.filter(v, 'lowpass', 2200, 1.4);
  k.lfo(v, 'sine', 9, 600, lp.frequency, t, end);
  const g = k.gain(v, 0);
  k.swell(g.gain, t, 0.06, 0.35, d - 0.3, 0.45);
  k.osc(v, 'sawtooth', 73.42, t, end).connect(sh);
  k.osc(v, 'sawtooth', 110, t, end, 7).connect(sh);
  k.osc(v, 'sawtooth', 146.83, t, end, -7).connect(sh);
  k.connect(sh, lp, g, v.input);

  const holy = amStage(k, v, t, end, 0.7, 7, 0.3);
  const hg = k.gain(v, 0);
  k.swell(hg.gain, t, 0.2, 0.12, d - 0.3, 0.6);
  k.osc(v, 'sine', 1174.66, t, end).connect(hg);
  k.osc(v, 'sine', 1479.98, t, end).connect(hg);
  k.osc(v, 'sine', 1760, t, end).connect(hg);
  k.connect(hg, holy, v.input);

  const hiss = k.noise(v, 'white', t, end);
  const bp = k.filter(v, 'bandpass', 3000, 0.8);
  const ng = k.gain(v, 0);
  k.swell(ng.gain, t, 0.05, 0.35, d - 0.3, 0.5);
  k.connect(hiss, bp, ng, amStage(k, v, t, end, 0.7, 23, 0.3), v.input);
  return d + 0.8;
};

/** 光柱連爆（每波）：轟＋失真碎裂＋碎石 */
const ultBlast: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 70, 28, 1.0, 0.9);
  k.burst(v, t, 'brown', 'lowpass', 2000, 200, 0.8, 0.004, 0.9, 0.6, crunchTo(k, v, 0.5));
  k.grains(v, t + 0.04, 8, 1.0, 500, 3000, 0.06, 0.4);
  return 1.6;
};

/** 終結大爆：超低頻 55 → 18 Hz＋爆裂＋長失真碎裂＋D 大三和弦鐘聲閃光＋碎石雨＋長地鳴 */
const ultFinale: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 55, 18, 2.8, 1.4);
  const crunch = crunchTo(k, v, 0.6);
  k.burst(v, t, 'white', 'highpass', 1500, 1500, 0.7, 0.0005, 0.12, 1.1, crunch);
  k.burst(v, t, 'brown', 'lowpass', 4000, 150, 0.8, 0.003, 2.0, 1.1, crunch);
  k.bell(v, t + 0.02, 587.33, MAJOR_BELL, 3.5, 0.35);
  k.grains(v, t + 0.1, 18, 2.5, 400, 3000, 0.08, 0.5);
  k.burst(v, t, 'brown', 'lowpass', 180, 180, 0.7, 0.2, 4.5, 0.8);
  return 5.0;
};

export const SKY_SFX = {
  meteorFall: def(meteorFall, 0.7, { ref: 16, reverb: 0.4 }),
  meteorImpact: def(meteorImpact, 1.0, { ref: 14, reverb: 0.6, duck: 0.55 }),
  ultCast: def(ultCast, 0.75, { ref: 10, reverb: 0.65 }),
  ultPillar: def(ultPillar, 0.85, { ref: 16, reverb: 0.6, duck: 0.45 }),
  ultBlast: def(ultBlast, 0.85, { ref: 14, reverb: 0.5, minInterval: 0.1 }),
  ultFinale: def(ultFinale, 1.0, { ref: 18, reverb: 0.8, duck: 0.8 }),
};
