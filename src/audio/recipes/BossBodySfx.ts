import type { SfxRecipe } from '../types';
import { amStage, crunchTo, def, fadeIn, glide2 } from './common';

/** 古岩守衛身體音色：核心光束蓄力／持續、腳步重擊、受擊石裂、斷臂、狂暴咆哮。 */

const INF = Number.POSITIVE_INFINITY;
/** 核心光束蓄力不和諧音簇（A2、Bb2、E3、F3：小二度摩擦） */
const DARK_CLUSTER: readonly number[] = [110, 116.54, 164.81, 174.61];
const RUNE_RATIOS: readonly number[] = [1, 1.5, 2.0, 3.01];

/** 核心光束蓄力（param = 秒數）：不和諧鋸齒音簇（低通打開）＋顫音逐漸加速 3 → 16 Hz＋次低頻上升＋能量吸入 */
const bossBeamCharge: SfxRecipe = (k, v, t, _amp, param) => {
  const d = Math.max(0.3, param);
  const end = t + d + 0.15;
  const lp = k.filter(v, 'lowpass', 180, 4);
  k.glide(lp.frequency, t, 180, 2400, d);
  const g = k.gain(v, 0);
  k.swell(g.gain, t, d, 0.36, 0, 0.12);
  const trem = k.gain(v, 0.7);
  const tl = k.lfo(v, 'square', 3, 0.3, trem.gain, t, end);
  k.glide(tl.frequency, t, 3, 16, d);
  k.connect(lp, g, trem, v.input);
  for (const f of DARK_CLUSTER) k.osc(v, 'sawtooth', f, t, end).connect(lp);

  const sub = k.osc(v, 'sine', 36, t, end);
  k.glide(sub.frequency, t, 36, 55, d);
  const sg = k.gain(v, 0);
  k.swell(sg.gain, t, d, 0.5, 0, 0.12);
  k.connect(sub, sg, v.input);

  k.burst(v, t, 'white', 'bandpass', 300, 5000, 6, d, 0.1, 0.25);
  return d + 0.15;
};

/** 核心光束持續（循環）：失真鋸齒＋方波低音轟鳴（11 Hz 低通擺動、17 Hz 顫動）＋高頻嘶聲＋次低頻＋電粒 */
const bossBeamLoop: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 66, 30, 0.8, 1.0);
  const sh = k.shaper(v, 'crunch');
  k.osc(v, 'sawtooth', 55, t, INF).connect(sh);
  k.osc(v, 'sawtooth', 55.4, t, INF).connect(sh);
  k.osc(v, 'sawtooth', 82.4, t, INF).connect(sh);
  k.osc(v, 'square', 110, t, INF, 6).connect(sh);
  const lp = k.filter(v, 'lowpass', 1300, 2);
  k.lfo(v, 'sine', 11, 400, lp.frequency, t, INF);
  const g = k.gain(v, 0);
  fadeIn(g.gain, t, 0.3, 0.08);
  k.connect(sh, lp, g, amStage(k, v, t, INF, 0.75, 17, 0.25), v.input);

  const hiss = k.noise(v, 'white', t, INF);
  const hg = k.gain(v, 0);
  fadeIn(hg.gain, t, 0.28, 0.1);
  k.connect(hiss, k.filter(v, 'highpass', 2500, 0.7), hg, v.input);

  const sub = k.osc(v, 'sine', 41, t, INF);
  const sg = k.gain(v, 0);
  fadeIn(sg.gain, t, 0.45, 0.1);
  k.connect(sub, sg, v.input);

  const grit = k.noise(v, 'crackle', t, INF, 1.4);
  const gg = k.gain(v, 0);
  fadeIn(gg.gain, t, 0.3, 0.1);
  k.connect(grit, k.filter(v, 'bandpass', 2500, 1), gg, v.input);
  return INF;
};

/** 腳步重擊：52 → 30 Hz 悶轟＋低通啡噪撞擊＋少量碎石 */
const bossStomp: SfxRecipe = (k, v, t, amp) => {
  const a = Math.min(1.2, 0.6 + amp * 0.5);
  k.boom(v, t, 52, 30, 0.5, 1.1 * a);
  k.burst(v, t, 'brown', 'lowpass', 320, 320, 0.7, 0.003, 0.3, 0.9 * a);
  k.grains(v, t + 0.03, 5, 0.5, 500, 2000, 0.05, 0.3 * a);
  return 0.9;
};

/** 受擊石頭碎裂（param 1 = 弱點核心）：失真爆裂＋木魚式悶擊＋石屑；弱點加符文核心共鳴鐘聲 */
/** 玻璃非諧波泛音比（薄玻璃碗） */
const GLASS_RATIOS: readonly number[] = [1, 2.71, 5.15, 8.43];

const bossHit: SfxRecipe = (k, v, t, amp, param) => {
  const a = Math.min(1.3, 0.55 + amp * 0.6);
  k.burst(v, t, 'white', 'bandpass', 2400, 1600, 1, 0.0005, 0.045, 0.9 * a, crunchTo(k, v, 0.6));
  k.tone(v, t, 'sine', 150, 85, 0.002, 0.12, 0.6 * a);
  k.grains(v, t + 0.01, 4, 0.18, 900, 4000, 0.04, 0.4 * a);
  if (param >= 1) {
    // G2（Gary：弱點要似玻璃核心爆裂）：極短高頻爆裂起音 → 兩下裂紋「咔」 → 玻璃碎片密集碎粒 → 高音玻璃鐘
    k.burst(v, t, 'white', 'highpass', 6500, 4200, 0.8, 0.0004, 0.035, 1.0);
    k.burst(v, t + 0.03, 'white', 'bandpass', 5200, 3800, 2.2, 0.0003, 0.02, 0.75);
    k.burst(v, t + 0.065, 'white', 'bandpass', 4400, 3200, 2.4, 0.0003, 0.02, 0.6);
    k.grains(v, t + 0.02, 14, 0.42, 4200, 11000, 0.035, 0.55);
    k.bell(v, t + 0.005, 2637.02, GLASS_RATIOS, 1.1, 0.26);
    k.bell(v, t + 0.005, 1318.51, RUNE_RATIOS, 0.9, 0.2);
    k.tone(v, t, 'sine', 659.26, 659.26, 0.004, 0.4, 0.12);
    return 1.3;
  }
  return 0.45;
};

/** 手臂斷裂：大轟＋失真碎裂＋兩下爆裂＋大量碎石滾落 */
const bossArmBreak: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 85, 40, 0.8, 1.1);
  const crunch = crunchTo(k, v, 0.6);
  k.burst(v, t, 'brown', 'lowpass', 3000, 200, 0.8, 0.003, 0.9, 1.0, crunch);
  k.burst(v, t, 'white', 'highpass', 1800, 1800, 0.7, 0.0005, 0.06, 0.9, crunch);
  k.burst(v, t + 0.12, 'white', 'bandpass', 2200, 1400, 0.8, 0.0005, 0.05, 0.6, crunch);
  k.grains(v, t + 0.05, 16, 1.4, 400, 2600, 0.08, 0.5);
  return 2.0;
};

/**
 * 狂暴咆哮：雙鋸齒（5.5 Hz 顫音，音高 60 → 92 → 64 Hz）經失真，再經 320／820／2300 Hz 三個共振峰帶通
 * 模擬巨獸喉音；加呼氣噪、地鳴同熔岩噼啪。
 */
const bossEnrage: SfxRecipe = (k, v, t) => {
  const end = t + 3.2;
  const sh = k.shaper(v, 'crunch');
  for (let i = 0; i < 2; i++) {
    const o = k.osc(v, 'sawtooth', 60, t, end, i === 0 ? -10 : 10);
    glide2(o.frequency, t, 60, 92, 64, 0.6, 1.6);
    k.lfo(v, 'sine', 5.5, 3, o.frequency, t, end);
    o.connect(sh);
  }
  const env = k.gain(v, 0);
  k.swell(env.gain, t, 0.35, 0.6, 0.9, 1.0);
  env.connect(v.input);
  k.connect(sh, k.filter(v, 'bandpass', 320, 5), k.gain(v, 1.0), env);
  k.connect(sh, k.filter(v, 'bandpass', 820, 6), k.gain(v, 0.6), env);
  k.connect(sh, k.filter(v, 'bandpass', 2300, 8), k.gain(v, 0.3), env);

  k.burst(v, t, 'pink', 'bandpass', 1200, 800, 1, 0.3, 1.5, 0.3);
  const rum = k.noise(v, 'brown', t, end);
  const rg = k.gain(v, 0);
  k.swell(rg.gain, t, 0.25, 0.8, 1.0, 1.6);
  k.connect(rum, k.filter(v, 'lowpass', 150, 0.7), rg, v.input);
  k.burst(v, t + 0.2, 'crackle', 'highpass', 2000, 2000, 0.7, 0.3, 1.8, 0.4);
  return 3.3;
};

export const BOSS_BODY_SFX = {
  bossBeamCharge: def(bossBeamCharge, 0.75, { ref: 14, reverb: 0.4 }),
  bossBeamLoop: def(bossBeamLoop, 0.7, { ref: 14, reverb: 0.35, loop: true, duck: 0.3 }),
  bossStomp: def(bossStomp, 0.8, { ref: 12, reverb: 0.3, minInterval: 0.12 }),
  bossHit: def(bossHit, 0.65, { ref: 10, reverb: 0.3, minInterval: 0.04 }),
  bossArmBreak: def(bossArmBreak, 1.0, { ref: 14, reverb: 0.5, duck: 0.4 }),
  bossEnrage: def(bossEnrage, 0.95, { ref: 20, reverb: 0.55, duck: 0.6 }),
};
