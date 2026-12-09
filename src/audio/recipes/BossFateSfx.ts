import type { SfxRecipe } from '../types';
import { crunchTo, def } from './common';

/** 古岩守衛命運音色：破土登場地鳴、死亡崩塌（三下大轟＋石塊滾落＋符文熄滅）。 */

const RUNE_RATIOS: readonly number[] = [1, 1.5, 2.0, 3.01];
const DEATH_BOOM_T: readonly number[] = [0, 1.1, 2.5];
const DEATH_BOOM_F: readonly number[] = [60, 52, 46];

/** 死亡崩塌：三下遞降大轟＋長地鳴（低通 500 → 120 Hz）＋石塊滾落＋符文核心熄滅（滑落正弦＋鐘聲） */
const bossDeath: SfxRecipe = (k, v, t) => {
  const crunch = crunchTo(k, v, 0.55);
  for (let i = 0; i < DEATH_BOOM_T.length; i++) {
    const bt = t + (DEATH_BOOM_T[i] ?? 0);
    const f = DEATH_BOOM_F[i] ?? 50;
    k.boom(v, bt, f, 20, 1.6 + i * 0.3, 1.3 - i * 0.1);
    k.burst(v, bt, 'brown', 'lowpass', 2500, 200, 0.8, 0.004, 1.0, 0.9, crunch);
  }
  const end = t + 5.5;
  const rum = k.noise(v, 'brown', t, end);
  const lp = k.filter(v, 'lowpass', 500, 0.7);
  k.glide(lp.frequency, t, 500, 120, 4.5);
  const rg = k.gain(v, 0);
  k.swell(rg.gain, t, 0.4, 1.0, 2.4, 2.0);
  k.connect(rum, lp, rg, v.input);
  k.grains(v, t + 0.1, 24, 4.0, 300, 2600, 0.09, 0.6);
  k.tone(v, t, 'sine', 659.26, 110, 0.01, 2.6, 0.2);
  k.bell(v, t, 1318.51, RUNE_RATIOS, 2.2, 0.12);
  return 6.0;
};

/** 破土登場：漸強地鳴＋碎石＋起身悶轟＋暗符文低吟 */
const bossRise: SfxRecipe = (k, v, t) => {
  const end = t + 4.0;
  const rum = k.noise(v, 'brown', t, end);
  const rg = k.gain(v, 0);
  k.swell(rg.gain, t, 1.6, 0.9, 0.6, 1.2);
  k.connect(rum, k.filter(v, 'lowpass', 260, 0.7), rg, v.input);
  k.grains(v, t + 0.2, 12, 2.6, 400, 2400, 0.08, 0.45);
  k.boom(v, t + 0.1, 60, 30, 1.2, 0.8);
  const hg = k.gain(v, 0);
  k.swell(hg.gain, t, 1.2, 0.15, 1.0, 1.4);
  hg.connect(v.input);
  k.osc(v, 'sine', 73.42, t, end).connect(hg);
  k.osc(v, 'sine', 110, t, end, 5).connect(hg);
  return 4.0;
};

export const BOSS_FATE_SFX = {
  bossDeath: def(bossDeath, 1.0, { ref: 22, reverb: 0.6, duck: 0.8 }),
  bossRise: def(bossRise, 0.85, { ref: 20, reverb: 0.45 }),
};
