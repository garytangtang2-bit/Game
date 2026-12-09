import { FLOOR, SynthKitBase } from './SynthKitBase';
import type { NoiseKind, SynthKitApi, VoiceSlot } from './types';

/** 合成積木（組合音色）：轟、濾波噪聲爆發、滑音、碎粒、鐘聲；輸出預設接 v.input。 */

/** 碎粒時間暫存（重用，唔每次配置） */
const GRAIN_TIMES = new Float64Array(33);

export class SynthKit extends SynthKitBase implements SynthKitApi {
  /** 低頻轟：正弦音高急降＋軟削波（加泛音令細喇叭都聽到）＋起音噪聲 click */
  boom(v: VoiceSlot, t: number, f0: number, f1: number, dur: number, amp: number, out: AudioNode = v.input): void {
    const o = this.osc(v, 'sine', f0, t, t + dur + 0.05);
    this.glide(o.frequency, t, f0, f1, dur * 0.55);
    const sh = this.shaper(v, 'soft');
    const g = this.gain(v, 0);
    this.perc(g.gain, t, 0.004, amp, dur);
    this.connect(o, g, sh, out);
    this.burst(v, t, 'white', 'lowpass', 4200, 900, 0.7, 0.001, 0.05, amp * 0.35, out);
  }

  /** 濾波噪聲爆發：噪聲 → 濾波（頻率滑動）→ 打擊包絡 */
  burst(
    v: VoiceSlot, t: number, kind: NoiseKind, type: BiquadFilterType,
    f0: number, f1: number, q: number, attack: number, dur: number, amp: number, out: AudioNode = v.input,
  ): void {
    const n = this.noise(v, kind, t, t + attack + dur + 0.05, 0.9 + Math.random() * 0.2);
    const f = this.filter(v, type, f0, q);
    if (f0 !== f1) this.glide(f.frequency, t, f0, f1, attack + dur);
    const g = this.gain(v, 0);
    this.perc(g.gain, t, attack, amp, dur);
    this.connect(n, f, g, out);
  }

  /** 音高滑動音：振盪器 → 打擊包絡 */
  tone(
    v: VoiceSlot, t: number, type: OscillatorType, f0: number, f1: number,
    attack: number, dur: number, amp: number, out: AudioNode = v.input,
  ): void {
    const o = this.osc(v, type, f0, t, t + attack + dur + 0.05);
    if (f0 !== f1) this.glide(o.frequency, t, f0, f1, attack + dur);
    const g = this.gain(v, 0);
    this.perc(g.gain, t, attack, amp, dur);
    this.connect(o, g, out);
  }

  /** 碎粒：count 粒隨機時間、隨機頻帶嘅短噪聲（碎石彈跳、冰晶碎片） */
  grains(
    v: VoiceSlot, t: number, count: number, spread: number, fLo: number, fHi: number,
    grainDur: number, amp: number, out: AudioNode = v.input,
  ): void {
    // 效能：唔係每粒一組節點，而係兩條「噪聲 → 帶通 → 增益」串流交替排程包絡同頻率跳變
    // （每粒只係幾個 automation 事件），20 粒碎石都只係 6 個節點，避免大招／Boss 出招瞬間主執行緒卡頓。
    const n = Math.min(count, GRAIN_TIMES.length - 1);
    for (let i = 0; i < n; i++) {
      // 時間分佈前密後疏（平方），似真實碎片落地；單調遞增方便計算每粒可用長度
      const r = (i + Math.random() * 0.8) / n;
      GRAIN_TIMES[i] = t + r * r * spread;
    }
    GRAIN_TIMES[n] = t + spread + grainDur * 2;
    const end = t + spread + grainDur * 2 + 0.05;
    for (let s = 0; s < 2; s++) {
      const src = this.noise(v, 'white', t, end, 0.9 + Math.random() * 0.2);
      const f = this.filter(v, 'bandpass', fLo, 3.5);
      const g = this.gain(v, 0);
      this.connect(src, f, g, out);
      g.gain.setValueAtTime(0, Math.min(t, this.ctx.currentTime));
      for (let i = s; i < n; i += 2) {
        const tt = GRAIN_TIMES[i]!;
        const next = GRAIN_TIMES[Math.min(n, i + 2)]!;
        const dur = Math.max(0.008, Math.min(grainDur * (0.6 + Math.random() * 0.8), next - tt - 0.003));
        const fr = fLo * Math.pow(fHi / fLo, Math.random());
        const a = amp * (1 - (i / n) * 0.6) * (0.5 + Math.random() * 0.5);
        f.frequency.setValueAtTime(fr, tt);
        f.frequency.exponentialRampToValueAtTime(fr * 0.8, tt + dur);
        g.gain.setValueAtTime(0, tt);
        g.gain.linearRampToValueAtTime(a, tt + 0.001);
        g.gain.exponentialRampToValueAtTime(FLOOR, tt + dur);
        g.gain.setValueAtTime(0, tt + dur + 0.001);
      }
    }
  }

  /** 鐘聲／水晶：非諧波正弦泛音，高泛音衰減較快 */
  bell(v: VoiceSlot, t: number, base: number, ratios: readonly number[], dur: number, amp: number, out: AudioNode = v.input): void {
    for (let i = 0; i < ratios.length; i++) {
      const ratio = ratios[i] ?? 1;
      const d = dur / Math.sqrt(ratio);
      this.tone(v, t, 'sine', base * ratio, base * ratio * 0.998, 0.002, d, amp / (1 + i * 0.7), out);
    }
  }
}
