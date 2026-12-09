import type { AudioBuffers } from './AudioBuffers';

/**
 * 背景音樂樂器共用底層：振盪器、噪聲音源、包絡同自動清理。
 * 每個音符建立少量節點，最後一個音源 ended 時全部 disconnect，冇洩漏；
 * 只喺排程音符時建立（每 0.39 秒最多幾個），唔會每幀 new 物件。
 */
export abstract class MusicBase {
  constructor(protected readonly ctx: AudioContext, protected readonly bufs: AudioBuffers) {}

  protected osc(type: OscillatorType, f: number, t: number, end: number, dest: AudioNode | null, level = 1): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    if (dest) {
      if (level !== 1) {
        const lg = this.ctx.createGain();
        lg.gain.value = level;
        o.connect(lg);
        lg.connect(dest);
        o.addEventListener('ended', () => lg.disconnect(), { once: true });
      } else {
        o.connect(dest);
      }
    }
    o.start(t);
    o.stop(end);
    return o;
  }

  protected noise(kind: 'white' | 'pink' | 'brown', t: number, end: number): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = this.bufs.noise[kind];
    s.loop = true;
    s.start(t, Math.random() * 1.5);
    s.stop(end);
    return s;
  }

  protected perc(p: AudioParam, t: number, a: number, peak: number, d: number): void {
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(peak, t + a);
    p.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  protected swell(p: AudioParam, t: number, a: number, peak: number, hold: number, rel: number): void {
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(peak, t + a);
    p.setValueAtTime(peak, t + a + hold);
    p.exponentialRampToValueAtTime(0.0001, t + a + hold + rel);
  }

  /** 最後結束嘅音源 ended 時 disconnect 全部節點 */
  protected finish(nodes: AudioNode[], last: AudioScheduledSourceNode): void {
    last.addEventListener('ended', () => {
      for (const n of nodes) n.disconnect();
    }, { once: true });
  }
}
