import { MusicBase } from './MusicBase';

/** 背景音樂鼓組：太鼓（慢鼓地基）、高音鼓、沙鈴（戰鬥節奏） */
export class MusicDrums extends MusicBase {
  /** 太鼓：正弦 72 → 48 Hz 音高下滑＋低通啡噪皮面聲 */
  taiko(dest: AudioNode, t: number, vel: number, pitch = 1): void {
    const g = this.ctx.createGain();
    this.perc(g.gain, t, 0.004, vel, 0.9);
    g.connect(dest);
    const o = this.osc('sine', 72 * pitch, t, t + 1.0, g);
    o.frequency.setValueAtTime(72 * pitch, t);
    o.frequency.exponentialRampToValueAtTime(48 * pitch, t + 0.25);
    const n = this.noise('brown', t, t + 0.2);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    const ng = this.ctx.createGain();
    this.perc(ng.gain, t, 0.002, vel * 0.9, 0.12);
    n.connect(lp);
    lp.connect(ng);
    ng.connect(dest);
    this.finish([g, o, n, lp, ng], o);
  }
  /** 高音鼓（170 → 120 Hz） */
  tom(dest: AudioNode, t: number, vel: number): void {
    const g = this.ctx.createGain();
    this.perc(g.gain, t, 0.003, vel, 0.35);
    g.connect(dest);
    const o = this.osc('sine', 170, t, t + 0.4, g);
    o.frequency.exponentialRampToValueAtTime(120, t + 0.2);
    this.finish([g, o], o);
  }
  /** 沙鈴：白噪高通短促 */
  shaker(dest: AudioNode, t: number, vel: number): void {
    const n = this.noise('white', t, t + 0.09);
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6500;
    const g = this.ctx.createGain();
    this.perc(g.gain, t, 0.003, vel, 0.06);
    n.connect(hp);
    hp.connect(g);
    g.connect(dest);
    this.finish([n, hp, g], n);
  }
}
