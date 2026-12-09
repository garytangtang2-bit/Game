import type { AudioEngine } from './AudioEngine';

/**
 * 飛行風聲（常駐循環，開局建立一次，唔佔聲音池）：
 * - 粉紅噪 → 帶通（中心頻率隨速度 350 → 1500 Hz）＝ 主風壓；
 * - 白噪 → 高 Q 帶通口哨（隨速度升高）＝ 高速尖嘯；
 * - 啡噪 → 低通 = 低頻風壓轟；
 * 三層經慢速 LFO 調幅模擬陣風，總音量 = 速度歸一化平方（越快越大聲）。
 */
export class FlightWind {
  private readonly out: GainNode;
  private readonly bodyBp: BiquadFilterNode;
  private readonly whistleBp: BiquadFilterNode;
  private readonly whistleG: GainNode;
  /** 而家風聲強度 0..1（debug 用） */
  level = 0;

  constructor(private readonly engine: AudioEngine) {
    const ctx = engine.ctx;
    const t = ctx.currentTime;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    const gust = ctx.createGain();
    gust.gain.value = 0.8;
    const gl = ctx.createOscillator();
    gl.frequency.value = 0.37;
    const glg = ctx.createGain();
    glg.gain.value = 0.2;
    gl.connect(glg);
    glg.connect(gust.gain);
    gl.start(t);
    gust.connect(this.out);
    this.out.connect(engine.sfxBus);

    const body = this.loopNoise('pink');
    this.bodyBp = ctx.createBiquadFilter();
    this.bodyBp.type = 'bandpass';
    this.bodyBp.frequency.value = 350;
    this.bodyBp.Q.value = 0.9;
    body.connect(this.bodyBp);
    this.bodyBp.connect(gust);

    const wh = this.loopNoise('white');
    this.whistleBp = ctx.createBiquadFilter();
    this.whistleBp.type = 'bandpass';
    this.whistleBp.frequency.value = 1200;
    this.whistleBp.Q.value = 9;
    this.whistleG = ctx.createGain();
    this.whistleG.gain.value = 0;
    wh.connect(this.whistleBp);
    this.whistleBp.connect(this.whistleG);
    this.whistleG.connect(gust);

    const low = this.loopNoise('brown');
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 220;
    const lg = ctx.createGain();
    lg.gain.value = 0.7;
    low.connect(lp);
    lp.connect(lg);
    lg.connect(gust);
  }

  /**
   * @param speed 玩家世界速度（m/s）
   * @param flying 是否飛行中（落地只保留高速下墜時嘅風聲）
   * @param boosting Shift 加速
   */
  update(speed: number, flying: boolean, boosting: boolean): void {
    const norm = Math.min(1, Math.max(0, (speed - 3) / 32));
    let target = flying ? 0.12 + norm * norm * 0.9 : Math.max(0, (speed - 14) / 30) * 0.5;
    if (boosting && flying) target = Math.min(1.1, target * 1.25 + 0.1);
    this.level += (target - this.level) * 0.08;
    const t = this.engine.now;
    this.out.gain.setTargetAtTime(this.level * 0.55, t, 0.08);
    this.bodyBp.frequency.setTargetAtTime(350 + norm * 1150, t, 0.1);
    this.whistleBp.frequency.setTargetAtTime(1200 + norm * 1800, t, 0.1);
    this.whistleG.gain.setTargetAtTime(norm * norm * 0.35, t, 0.1);
  }

  private loopNoise(kind: 'white' | 'pink' | 'brown'): AudioBufferSourceNode {
    const ctx = this.engine.ctx;
    const s = ctx.createBufferSource();
    s.buffer = this.engine.bufs.noise[kind];
    s.loop = true;
    s.start(ctx.currentTime, Math.random() * 1.5);
    return s;
  }
}
