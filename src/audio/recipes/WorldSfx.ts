import type { SfxRecipe } from '../types';
import { amStage, crunchTo, def, jitter } from './common';

/** 世界音色：玩家受擊／倒下、建築破壞、碎片落地（限流 50 ms）、整段倒塌、地形打窿、起飛、降落、衝刺。 */

/** 玩家受擊（param 1 = 倒下）：肉身悶擊＋失真碎響＋魔法刺痛高頻＋耳鳴；倒下加低沉下滑 */
const playerHurt: SfxRecipe = (k, v, t, _amp, param) => {
  k.boom(v, t, 170, 60, 0.22, 0.8);
  k.burst(v, t, 'pink', 'bandpass', 900, 600, 1, 0.002, 0.14, 0.7, crunchTo(k, v, 0.5));
  k.burst(v, t, 'white', 'highpass', 4000, 4000, 0.7, 0.001, 0.1, 0.35);
  k.tone(v, t + 0.02, 'sine', 2800, 2780, 0.01, 0.5, 0.05);
  if (param >= 1) {
    const lp = k.filter(v, 'lowpass', 600, 1);
    lp.connect(v.input);
    k.tone(v, t + 0.05, 'sawtooth', 220, 55, 0.02, 1.4, 0.4, lp);
    k.boom(v, t + 0.1, 80, 30, 1.5, 0.9);
    return 2.0;
  }
  return 0.7;
};

/** 建築破壞（amp = 碎磚量 0..1）：失真啡噪碎裂＋悶轟＋石屑落地＋粉塵嘶聲 */
const buildingBreak: SfxRecipe = (k, v, t, amp) => {
  const a = Math.min(1, Math.max(0.15, amp));
  k.burst(v, t, 'brown', 'lowpass', 1600, 220, 0.8, 0.004, 0.6 + 0.6 * a, 0.3 + 0.9 * a, crunchTo(k, v, 0.55));
  k.boom(v, t, 95 * jitter(0.08), 48, 0.5, 0.6 + 0.4 * a);
  k.grains(v, t + 0.03, Math.round(5 + 10 * a), 0.5 + 0.8 * a, 700, 4200, 0.06, 0.5);
  k.burst(v, t + 0.05, 'pink', 'highpass', 2500, 2500, 0.7, 0.05, 1.0, 0.2);
  return 2.0;
};

/** 單塊碎片撞地（每 50 ms 最多一個）：隨機頻帶石塊敲擊＋短促低音 */
const debrisImpact: SfxRecipe = (k, v, t, amp) => {
  const f = 700 * Math.pow(2400 / 700, Math.random());
  const a = Math.min(1, Math.max(0.2, amp));
  k.burst(v, t, 'white', 'bandpass', f, f * 0.85, 2.2, 0.0008, 0.05 + Math.random() * 0.05, a);
  k.tone(v, t, 'sine', f * 0.12, f * 0.08, 0.001, 0.05, a * 0.6);
  return 0.2;
};

/** 整段建築倒塌撞地：大轟＋長失真碎裂＋大量石塊 */
const collapseCrash: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 70, 32, 1.2, 1.2);
  k.burst(v, t, 'brown', 'lowpass', 2200, 150, 0.8, 0.004, 1.6, 1.0, crunchTo(k, v, 0.55));
  k.grains(v, t + 0.05, 20, 2.0, 400, 3200, 0.08, 0.5);
  return 3.0;
};

/** 地形打窿（param：0 隕石坑、1 焦灼、2 溝槽、3 熔岩地裂）：泥土碎裂＋沙石＋沉降低音；焦灼加嘶聲、地裂加熔岩冒泡 */
const terrainCrater: SfxRecipe = (k, v, t, amp, param) => {
  const a = Math.min(1.2, Math.max(0.3, amp));
  k.burst(v, t, 'brown', 'lowpass', 700, 120, 0.8, 0.01, 1.2, 0.9 * a, crunchTo(k, v, 0.8, 'soft'));
  k.burst(v, t, 'crackle', 'bandpass', 900, 700, 1, 0.02, 1.2, 0.5 * a);
  k.tone(v, t, 'sine', 48, 32, 0.05, 1.0, 0.5 * a);
  const kind = Math.round(param);
  if (kind === 1) {
    k.burst(v, t + 0.05, 'white', 'highpass', 5000, 5000, 0.7, 0.05, 1.4, 0.25);
  } else if (kind === 3) {
    const end = t + 2.2;
    const hiss = k.noise(v, 'white', t, end);
    const g = k.gain(v, 0);
    k.swell(g.gain, t + 0.1, 0.25, 0.25, 0.5, 1.2);
    k.connect(hiss, k.filter(v, 'highpass', 3000, 0.7), g, amStage(k, v, t, end, 0.6, 9, 0.4), v.input);
    for (let i = 0; i < 5; i++) {
      const bt = t + 0.2 + Math.random() * 1.4;
      const f = 200 + Math.random() * 300;
      k.tone(v, bt, 'sine', f, f * 1.8, 0.005, 0.06, 0.15);
    }
  }
  return 2.3;
};

/** 起飛：上升風壓（帶通 250 → 2000 Hz）＋悶推 */
const flightTakeoff: SfxRecipe = (k, v, t) => {
  k.burst(v, t, 'pink', 'bandpass', 250, 2000, 1.2, 0.08, 0.5, 0.8);
  k.boom(v, t, 110, 55, 0.35, 0.5);
  return 0.8;
};

/** 降落：悶擊＋低通落地＋揚塵嘶聲 */
const flightLand: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 120, 50, 0.25, 0.7);
  k.burst(v, t, 'brown', 'lowpass', 600, 600, 0.7, 0.003, 0.3, 0.6);
  k.burst(v, t + 0.02, 'pink', 'highpass', 2000, 2000, 0.7, 0.02, 0.4, 0.2);
  return 0.6;
};

/** 衝刺：雙層反向掃頻風切 */
const dash: SfxRecipe = (k, v, t) => {
  k.burst(v, t, 'white', 'bandpass', 1200, 4200, 1.5, 0.01, 0.2, 0.5);
  k.burst(v, t, 'pink', 'bandpass', 3500, 900, 2, 0.02, 0.25, 0.3);
  return 0.4;
};

export const WORLD_SFX = {
  playerHurt: def(playerHurt, 0.75, { ref: 4, reverb: 0.25, minInterval: 0.08 }),
  buildingBreak: def(buildingBreak, 0.8, { ref: 10, reverb: 0.45, minInterval: 0.06 }),
  debrisImpact: def(debrisImpact, 0.45, { ref: 6, reverb: 0.25, minInterval: 0.05 }),
  collapseCrash: def(collapseCrash, 0.95, { ref: 16, reverb: 0.5, minInterval: 0.15, duck: 0.4 }),
  terrainCrater: def(terrainCrater, 0.8, { ref: 12, reverb: 0.4, minInterval: 0.1 }),
  flightTakeoff: def(flightTakeoff, 0.55, { ref: 4, reverb: 0.25 }),
  flightLand: def(flightLand, 0.55, { ref: 4, reverb: 0.2 }),
  dash: def(dash, 0.45, { ref: 4, reverb: 0.2, minInterval: 0.1 }),
};
