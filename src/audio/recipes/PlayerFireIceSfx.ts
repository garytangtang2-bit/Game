import type { SfxRecipe } from '../types';
import { amStage, crunchTo, def, fadeIn, jitter } from './common';

/** 玩家火／冰音色：火龍捲循環（轟鳴＋呼嘯＋噼啪）、火爆、冰矢射出、冰晶碎裂 shimmer。 */

const INF = Number.POSITIVE_INFINITY;
/** 冰晶非諧波泛音比（似玻璃鐘） */
const ICE_RATIOS: readonly number[] = [1, 2.32, 4.25, 6.63, 1.5];
const GLINT_RATIOS: readonly number[] = [1, 2.76];

/**
 * 火龍捲（循環，跟住龍捲移動直到命中／飛出射程）：
 * 點火 fwoomp → 低頻啡噪轟鳴（迴旋調幅）＋中頻帶通呼嘯（頻率來回掃）＋高頻火焰噼啪＋雙鋸齒低音嗡。
 */
const fireTornado: SfxRecipe = (k, v, t) => {
  k.burst(v, t, 'pink', 'bandpass', 180, 2600, 1.2, 0.03, 0.45, 0.9);
  k.boom(v, t, 120, 48, 0.5, 0.55);

  const roar = k.noise(v, 'brown', t, INF);
  const lp = k.filter(v, 'lowpass', 420, 0.8);
  const roarG = k.gain(v, 0);
  fadeIn(roarG.gain, t, 0.9, 0.25);
  k.connect(roar, lp, roarG, amStage(k, v, t, INF, 0.75, 2.7, 0.25), v.input);

  const mid = k.noise(v, 'pink', t, INF);
  const bp = k.filter(v, 'bandpass', 850, 1.6);
  k.lfo(v, 'sine', 0.55, 420, bp.frequency, t, INF);
  const midG = k.gain(v, 0);
  fadeIn(midG.gain, t, 0.55, 0.3);
  k.connect(mid, bp, midG, v.input);

  const cr = k.noise(v, 'crackle', t, INF, 1.0);
  const hp = k.filter(v, 'highpass', 1400, 0.7);
  const crG = k.gain(v, 0);
  fadeIn(crG.gain, t, 0.75, 0.2);
  k.connect(cr, hp, crG, v.input);

  const hum1 = k.osc(v, 'sawtooth', 46, t, INF);
  const hum2 = k.osc(v, 'sawtooth', 46.7, t, INF);
  const hlp = k.filter(v, 'lowpass', 180, 1.2);
  const hg = k.gain(v, 0);
  fadeIn(hg.gain, t, 0.32, 0.4);
  hum1.connect(hlp);
  hum2.connect(hlp);
  k.connect(hlp, hg, crunchTo(k, v, 1, 'soft'));
  return INF;
};

/** 火龍捲命中爆炸：次低頻轟＋失真啡噪爆裂＋火焰呼嘯＋長噼啪尾音 */
const fireExplosion: SfxRecipe = (k, v, t, amp) => {
  const a = Math.min(1.3, 0.75 + amp * 0.5);
  k.boom(v, t, 95, 34, 1.1, 1.0 * a);
  k.burst(v, t, 'brown', 'lowpass', 2400, 260, 0.9, 0.005, 1.3, 1.1 * a, crunchTo(k, v, 0.5));
  k.burst(v, t, 'pink', 'bandpass', 300, 1500, 1.0, 0.04, 0.6, 0.6 * a);
  const cr = k.noise(v, 'crackle', t, t + 1.8, 1.1);
  const hp = k.filter(v, 'highpass', 1800, 0.7);
  const g = k.gain(v, 0);
  k.perc(g.gain, t, 0.05, 0.8 * a, 1.6);
  k.connect(cr, hp, g, v.input);
  return 1.9;
};

/**
 * G2 火焰呼嘯（火龍捲出手）：帶通粉紅噪聲由低掃高再落返（「呼——」）＋低頻 fwoomp＋短噼啪，
 * 令放火嗰下有一下明確嘅「轟」起手，唔係淨係循環轟鳴慢慢淡入
 */
const fireWhoosh: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 140, 55, 0.45, 0.8);
  k.burst(v, t, 'pink', 'bandpass', 260, 2200, 1.4, 0.06, 0.55, 1.0);
  k.burst(v, t + 0.18, 'pink', 'bandpass', 1800, 520, 1.2, 0.02, 0.5, 0.6);
  k.burst(v, t, 'brown', 'lowpass', 900, 220, 0.8, 0.03, 0.6, 0.7, crunchTo(k, v, 0.4, 'soft'));
  k.grains(v, t + 0.08, 8, 0.6, 1800, 6000, 0.03, 0.35);
  return 0.95;
};

/**
 * G2 冰裂聲（冰柱生成／冰錐插入）：一串乾脆高頻「咔咔」裂紋（相隔 25–45 ms）＋低頻冰層悶響＋短 shimmer
 */
const iceCrack: SfxRecipe = (k, v, t, amp) => {
  const a = Math.min(1.2, 0.75 + amp * 0.4);
  k.boom(v, t, 210, 90, 0.18, 0.5 * a);
  let ct = t;
  for (let i = 0; i < 5; i++) {
    const f = (3600 + Math.random() * 2600) * (1 - i * 0.06);
    k.burst(v, ct, 'white', 'bandpass', f, f * 0.8, 3.0, 0.0003, 0.018 + i * 0.004, (0.95 - i * 0.12) * a);
    ct += 0.025 + Math.random() * 0.02;
  }
  k.burst(v, t + 0.02, 'brown', 'bandpass', 700, 380, 1.5, 0.003, 0.22, 0.45 * a, crunchTo(k, v, 0.5));
  k.bell(v, t + 0.04, 2349.32 * jitter(0.03), ICE_RATIOS, 0.7, 0.1 * a);
  return 0.9;
};

/** 冰矢射出（param = 第幾發，音高逐發上升）：高頻呼嘯＋冰晶閃音＋清脆 tink */
const iceCast: SfxRecipe = (k, v, t, _amp, param) => {
  const p = (1 + param * 0.08) * jitter(0.03);
  k.burst(v, t, 'white', 'bandpass', 7000, 2600, 2.5, 0.004, 0.28, 0.7);
  k.burst(v, t, 'white', 'bandpass', 3000, 3000, 1.0, 0.001, 0.03, 0.4);
  k.tone(v, t, 'sine', 2600 * p, 3400 * p, 0.002, 0.12, 0.18);
  k.tone(v, t + 0.01, 'triangle', 4200 * p, 4100 * p, 0.001, 0.18, 0.12);
  k.bell(v, t + 0.02, 2093 * p, GLINT_RATIOS, 0.4, 0.08);
  return 0.55;
};

/**
 * 冰矢命中碎裂：極短高頻爆裂起音 → 撞擊悶響 → 兩輪冰片碎粒 → 長尾水晶 shimmer（兩組微失諧鐘聲產生拍頻閃爍）＋冷氣嘶聲。
 */
const iceShatter: SfxRecipe = (k, v, t, amp) => {
  const a = Math.min(1.2, 0.7 + amp * 0.4);
  k.burst(v, t, 'white', 'highpass', 3500, 2500, 0.7, 0.0008, 0.05, 1.0 * a);
  k.boom(v, t, 150, 70, 0.25, 0.55 * a);
  k.grains(v, t, 9, 0.16, 2500, 9000, 0.06, 0.45 * a);
  k.grains(v, t + 0.12, 6, 0.5, 3000, 8000, 0.04, 0.2 * a);
  const base = 1568 * jitter(0.04);
  k.bell(v, t + 0.01, base, ICE_RATIOS, 1.6, 0.22 * a);
  k.bell(v, t + 0.01, base * 1.004, ICE_RATIOS, 1.3, 0.12 * a);
  k.burst(v, t, 'pink', 'highpass', 6000, 4000, 0.5, 0.02, 0.9, 0.25 * a);
  return 1.9;
};

export const FIRE_ICE_SFX = {
  fireTornado: def(fireTornado, 0.55, { ref: 8, reverb: 0.25, loop: true }),
  fireExplosion: def(fireExplosion, 0.9, { ref: 10, reverb: 0.5, duck: 0.3 }),
  iceCast: def(iceCast, 0.55, { ref: 5, reverb: 0.35 }),
  fireWhoosh: def(fireWhoosh, 0.8, { ref: 8, reverb: 0.3 }),
  iceCrack: def(iceCrack, 0.85, { ref: 9, reverb: 0.4, minInterval: 0.05 }),
  iceShatter: def(iceShatter, 0.8, { ref: 8, reverb: 0.55, minInterval: 0.03 }),
};
