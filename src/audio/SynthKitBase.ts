import type { AudioBuffers } from './AudioBuffers';
import type { NoiseKind, ShaperCurve, VoiceSlot } from './types';

/** 合成積木底層：增益、濾波、失真、振盪器、噪聲、LFO、打擊／漸強包絡、滑音、串接。 */

/** 指數斜坡唔可以去到 0，用極細值代替 */
export const FLOOR = 0.0001;

/**
 * 合成積木（底層）：所有建立嘅節點都登記入聲道槽（v.nodes / v.sources），
 * 聲音播完由 VoicePool 統一 stop + disconnect，確保冇節點洩漏。
 */
export abstract class SynthKitBase {
  constructor(readonly ctx: AudioContext, private readonly bufs: AudioBuffers) {}

  gain(v: VoiceSlot, value = 1): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = value;
    v.nodes.push(g);
    return g;
  }

  filter(v: VoiceSlot, type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    v.nodes.push(f);
    return f;
  }

  shaper(v: VoiceSlot, curve: ShaperCurve): WaveShaperNode {
    const s = this.ctx.createWaveShaper();
    s.curve = this.bufs.curves[curve];
    s.oversample = curve === 'crunch' ? '2x' : 'none';
    v.nodes.push(s);
    return s;
  }

  osc(v: VoiceSlot, type: OscillatorType, freq: number, t0: number, t1: number, detune = 0): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    o.start(t0);
    if (Number.isFinite(t1)) o.stop(t1);
    v.nodes.push(o);
    v.sources.push(o);
    return o;
  }

  /** 循環噪聲音源：每次由 buffer 隨機位置開始，令同一音效每次質感都唔同 */
  noise(v: VoiceSlot, kind: NoiseKind, t0: number, t1: number, rate = 1): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    const buf = this.bufs.noise[kind];
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(t0, Math.random() * buf.duration * 0.9);
    if (Number.isFinite(t1)) s.stop(t1);
    v.nodes.push(s);
    v.sources.push(s);
    return s;
  }

  /** 低頻振盪調變：osc → gain(depth) → 目標參數 */
  lfo(v: VoiceSlot, type: OscillatorType, rate: number, depth: number, target: AudioParam, t0: number, t1: number): OscillatorNode {
    const o = this.osc(v, type, rate, t0, t1);
    const g = this.gain(v, depth);
    o.connect(g);
    g.connect(target);
    return o;
  }

  /** 打擊包絡：線性起音 → 指數衰減到靜音 */
  perc(param: AudioParam, t0: number, attack: number, peak: number, decay: number): void {
    param.setValueAtTime(0, Math.min(t0, this.ctx.currentTime));
    param.setValueAtTime(0, t0);
    param.linearRampToValueAtTime(peak, t0 + Math.max(0.001, attack));
    param.exponentialRampToValueAtTime(FLOOR, t0 + attack + Math.max(0.01, decay));
    param.setValueAtTime(0, t0 + attack + decay + 0.005);
  }

  /** 漸強包絡：起音 → 保持 → 指數釋放 */
  swell(param: AudioParam, t0: number, attack: number, peak: number, hold: number, release: number): void {
    param.setValueAtTime(0, Math.min(t0, this.ctx.currentTime));
    param.setValueAtTime(FLOOR, t0);
    param.exponentialRampToValueAtTime(Math.max(FLOOR * 2, peak), t0 + Math.max(0.005, attack));
    param.setValueAtTime(Math.max(FLOOR * 2, peak), t0 + attack + hold);
    param.exponentialRampToValueAtTime(FLOOR, t0 + attack + hold + Math.max(0.01, release));
    param.setValueAtTime(0, t0 + attack + hold + release + 0.005);
  }

  /** 指數滑音（頻率用） */
  glide(param: AudioParam, t0: number, from: number, to: number, dur: number): void {
    param.setValueAtTime(Math.max(0.01, from), t0);
    param.exponentialRampToValueAtTime(Math.max(0.01, to), t0 + Math.max(0.005, dur));
  }

  /** 依次串接節點，回傳最後一個 */
  connect(...nodes: AudioNode[]): AudioNode {
    for (let i = 0; i < nodes.length - 1; i++) nodes[i]!.connect(nodes[i + 1]!);
    return nodes[nodes.length - 1]!;
  }
}
