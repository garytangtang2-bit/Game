import { MusicBase } from './MusicBase';

/** 背景音樂旋律樂器：和弦 pad、低音、戰鬥頑固低音、笛聲 */
export class MusicVoices extends MusicBase {
  /** 和弦 pad：每音兩條 ±7 cents 鋸齒 → 低通 → 慢起慢收 */
  pad(dest: AudioNode, t: number, freqs: readonly number[], hold: number, cutoff: number, amp: number): void {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoff * 0.6, t);
    lp.frequency.linearRampToValueAtTime(cutoff, t + hold * 0.5);
    lp.frequency.linearRampToValueAtTime(cutoff * 0.7, t + hold + 2.5);
    lp.Q.value = 0.8;
    const g = ctx.createGain();
    this.swell(g.gain, t, 2.0, amp, hold, 2.5);
    lp.connect(g);
    g.connect(dest);
    const nodes: AudioNode[] = [lp, g];
    const end = t + 2.0 + hold + 2.6;
    let last: OscillatorNode | null = null;
    for (const f of freqs) {
      for (const det of DETUNE_PAIR) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(end);
        nodes.push(o);
        last = o;
      }
    }
    if (last) this.finish(nodes, last);
  }

  /** 低音持續音：正弦＋三角（柔和地基） */
  bass(dest: AudioNode, t: number, f: number, hold: number, amp: number): void {
    const g = this.ctx.createGain();
    this.swell(g.gain, t, 0.3, amp, hold, 1.2);
    g.connect(dest);
    const end = t + 0.3 + hold + 1.3;
    const o1 = this.osc('sine', f, t, end, g);
    const o2 = this.osc('triangle', f * 2, t, end, g, 0.25);
    this.finish([g, o1, o2], o1);
  }

  /** 戰鬥低音頑固音型：鋸齒 → 共振低通 → 短促包絡 */
  pluck(dest: AudioNode, t: number, f: number, amp: number): void {
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 4;
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + 0.25);
    const g = this.ctx.createGain();
    this.perc(g.gain, t, 0.005, amp, 0.28);
    lp.connect(g);
    g.connect(dest);
    const o = this.osc('sawtooth', f, t, t + 0.35, lp);
    this.finish([lp, g, o], o);
  }




  /** 笛聲旋律：正弦＋八度三角，延遲顫音，帶通呼吸噪 */
  flute(dest: AudioNode, t: number, f: number, dur: number, amp: number): void {
    const g = this.ctx.createGain();
    this.swell(g.gain, t, 0.12, amp, Math.max(0.05, dur - 0.3), 0.6);
    g.connect(dest);
    const end = t + dur + 0.5;
    const o1 = this.osc('sine', f, t, end, g);
    const o2 = this.osc('triangle', f * 2, t, end, g, 0.12);
    const vib = this.osc('sine', 5, t + 0.25, end, null);
    const vg = this.ctx.createGain();
    vg.gain.value = f * 0.006;
    vib.connect(vg);
    vg.connect(o1.frequency);
    const n = this.noise('pink', t, end);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f * 2;
    bp.Q.value = 6;
    const ng = this.ctx.createGain();
    ng.gain.value = 0.25;
    n.connect(bp);
    bp.connect(ng);
    ng.connect(g);
    this.finish([g, o1, o2, vib, vg, n, bp, ng], o1);
  }
}

const DETUNE_PAIR: readonly number[] = [-7, 7];
