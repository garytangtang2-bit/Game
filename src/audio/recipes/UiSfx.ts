import type { SfxRecipe, SynthKitApi, VoiceSlot } from '../types';
import { def } from './common';

/** UI 音色：按鈕 hover、click、勝利 jingle（銅管琶音＋D 大和弦）、敗北 jingle（下行旋律＋D 小和弦）。 */

const CLICK_BELL: readonly number[] = [1, 2.0];
/** 勝利：D4 F#4 A4 D5 琶音，之後 D 大三和弦 */
const WIN_ARP: readonly number[] = [293.66, 369.99, 440.0, 587.33];
const WIN_CHORD: readonly number[] = [293.66, 369.99, 440.0, 587.33, 739.99];
const WIN_BELL: readonly number[] = [1, 1.26, 1.498, 2];
/** 敗北：A3 F3 D3 下行，之後 D 小三和弦 */
const LOSE_LINE: readonly number[] = [220.0, 174.61, 146.83];
const LOSE_CHORD: readonly number[] = [146.83, 174.61, 220.0, 73.42];

/** 銅管感音色：雙鋸齒微失諧 → 低通包絡（800 → 3000 → 1500 Hz）→ 打擊包絡 */
function brass(k: SynthKitApi, v: VoiceSlot, t: number, f: number, dur: number, amp: number): void {
  const lp = k.filter(v, 'lowpass', 800, 2);
  lp.frequency.setValueAtTime(800, t);
  lp.frequency.exponentialRampToValueAtTime(3000, t + 0.06);
  lp.frequency.exponentialRampToValueAtTime(1500, t + dur);
  const g = k.gain(v, 0);
  k.perc(g.gain, t, 0.02, amp, dur);
  k.connect(lp, g, v.input);
  k.osc(v, 'sawtooth', f, t, t + dur + 0.05, -6).connect(lp);
  k.osc(v, 'sawtooth', f, t, t + dur + 0.05, 6).connect(lp);
}

/** 和弦 pad：每音雙鋸齒，低通 cutoff，漸強保持釋放 */
function pad(k: SynthKitApi, v: VoiceSlot, t: number, notes: readonly number[], cutoff: number, attack: number, hold: number, release: number, amp: number): void {
  const lp = k.filter(v, 'lowpass', cutoff, 0.9);
  const g = k.gain(v, 0);
  k.swell(g.gain, t, attack, amp, hold, release);
  k.connect(lp, g, v.input);
  const end = t + attack + hold + release + 0.05;
  for (const f of notes) {
    k.osc(v, 'sawtooth', f, t, end, -7).connect(lp);
    k.osc(v, 'sawtooth', f, t, end, 7).connect(lp);
  }
}

/** 按鈕 hover：細微上滑正弦＋高頻沙聲 */
const uiHover: SfxRecipe = (k, v, t) => {
  k.tone(v, t, 'sine', 1760, 2093, 0.003, 0.06, 0.08);
  k.burst(v, t, 'white', 'highpass', 7000, 7000, 0.7, 0.001, 0.02, 0.04);
  return 0.15;
};

/** 按鈕 click：木質敲擊（三角波下滑）＋click 瞬態＋低音托底＋小鐘聲 */
const uiClick: SfxRecipe = (k, v, t) => {
  k.tone(v, t, 'triangle', 880, 587, 0.001, 0.08, 0.25);
  k.burst(v, t, 'white', 'bandpass', 3500, 3500, 1, 0.0005, 0.012, 0.25);
  k.tone(v, t, 'sine', 293.66, 293.66, 0.002, 0.25, 0.12);
  k.bell(v, t + 0.01, 1174.66, CLICK_BELL, 0.4, 0.05);
  return 0.5;
};

/** 勝利 jingle：定音鼓＋銅管琶音＋D 大三和弦 pad＋金色鐘聲 */
const victory: SfxRecipe = (k, v, t) => {
  k.boom(v, t, 75, 66, 0.6, 0.5);
  for (let i = 0; i < WIN_ARP.length; i++) brass(k, v, t + i * 0.16, WIN_ARP[i] ?? 440, 0.5, 0.16);
  const ct = t + 0.7;
  k.boom(v, ct, 75, 66, 1.2, 0.9);
  pad(k, v, ct, WIN_CHORD, 2600, 0.15, 1.2, 1.8, 0.06);
  for (const f of WIN_CHORD) brass(k, v, ct, f, 1.4, 0.07);
  k.bell(v, ct + 0.05, 1174.66, WIN_BELL, 2.5, 0.12);
  return 4.2;
};

/** 敗北 jingle：柔和三角＋正弦下行旋律、D 小三和弦暗 pad、遠方定音鼓、空洞風聲 */
const defeat: SfxRecipe = (k, v, t) => {
  for (let i = 0; i < LOSE_LINE.length; i++) {
    const nt = t + i * 0.45;
    const f = LOSE_LINE[i] ?? 220;
    const lp = k.filter(v, 'lowpass', 1200, 0.8);
    lp.connect(v.input);
    k.tone(v, nt, 'triangle', f, f * 0.995, 0.05, 0.9, 0.22, lp);
    k.tone(v, nt, 'sine', f * 2, f * 2, 0.05, 0.6, 0.06, lp);
  }
  pad(k, v, t + 0.9, LOSE_CHORD, 700, 0.4, 1.2, 2.0, 0.07);
  k.boom(v, t + 0.9, 55, 45, 1.0, 0.45);
  k.boom(v, t + 2.0, 52, 42, 1.4, 0.35);
  k.burst(v, t + 0.5, 'pink', 'bandpass', 600, 400, 1.5, 0.8, 2.5, 0.12);
  return 4.6;
};

export const UI_SFX = {
  uiHover: def(uiHover, 0.5, { positional: false, reverb: 0.1, minInterval: 0.05 }),
  uiClick: def(uiClick, 0.6, { positional: false, reverb: 0.2, minInterval: 0.04 }),
  victory: def(victory, 0.75, { positional: false, reverb: 0.6, duck: 0.7 }),
  defeat: def(defeat, 0.75, { positional: false, reverb: 0.6, duck: 0.7 }),
};
