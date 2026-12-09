import { Vector3, type Camera } from 'three';
import { AudioBuffers } from './AudioBuffers';
import { SynthKit } from './SynthKit';

/** 音訊引擎：AudioContext、SFX／音樂／殘響送出匯流排、主音量 → DynamicsCompressor 限幅 → Analyser 峰值量度，聽者跟鏡頭。 */

/** 匯流排基準增益（設定滑桿再乘上去）：音樂刻意壓低，唔可以蓋過音效 */
const SFX_BUS_BASE = 0.92;
const MUSIC_BUS_BASE = 0.34;
const REVERB_RETURN = 0.55;

/**
 * 音訊引擎（訊號流）：
 *   各聲道槽 → SFX 匯流排 ┐
 *   音樂 → 音樂匯流排 → 閃避（duck）增益 ┼→ 主音量 → DynamicsCompressor 限幅 → Analyser（峰值量度）→ 輸出
 *   各聲道槽／音樂殘響送出 → 殘響送出匯流排 → ConvolverNode → 殘響回送 ┘
 * AudioContext 喺第一次撳「開始遊戲」（使用者手勢）先建立＋resume，避免瀏覽器自動播放政策警告。
 */
export class AudioEngine {
  readonly ctx: AudioContext;
  readonly bufs: AudioBuffers;
  readonly kit: SynthKit;
  readonly master: GainNode;
  readonly sfxBus: GainNode;
  readonly musicBus: GainNode;
  readonly reverbSend: GainNode;
  private readonly musicDuck: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly analyser: AnalyserNode;
  private readonly meterBuf: Float32Array<ArrayBuffer>;
  private readonly tmpPos = new Vector3();
  private readonly tmpFwd = new Vector3();
  private readonly tmpUp = new Vector3();
  private meterTimer = 0;
  /** 最近一次量度峰值（線性）與緩慢回落嘅峰值保持 */
  peak = 0;
  peakHold = 0;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    const ctx = this.ctx;
    this.bufs = new AudioBuffers(ctx);
    this.kit = new SynthKit(ctx, this.bufs);

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -7;
    this.limiter.knee.value = 5;
    this.limiter.ratio.value = 14;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.22;
    this.analyser = ctx.createAnalyser();
    // 4096 樣本（48 kHz 約 85 ms）配合每 80 ms 量度一次，時間上冇空隙，唔會漏咗短促爆音峰值
    this.analyser.fftSize = 4096;
    this.meterBuf = new Float32Array(this.analyser.fftSize);

    this.master = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.musicBus = ctx.createGain();
    this.musicDuck = ctx.createGain();
    this.reverbSend = ctx.createGain();
    const convolver = ctx.createConvolver();
    convolver.buffer = this.bufs.reverbIR;
    const reverbReturn = ctx.createGain();
    reverbReturn.gain.value = REVERB_RETURN;
    // 殘響前切走 120 Hz 以下，避免低頻轟鳴殘響變成一嚿泥
    const reverbHp = ctx.createBiquadFilter();
    reverbHp.type = 'highpass';
    reverbHp.frequency.value = 120;

    this.sfxBus.connect(this.master);
    this.musicBus.connect(this.musicDuck);
    this.musicDuck.connect(this.master);
    this.reverbSend.connect(reverbHp);
    reverbHp.connect(convolver);
    convolver.connect(reverbReturn);
    reverbReturn.connect(this.master);
    this.master.connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.analyser.connect(ctx.destination);
  }

  get now(): number {
    return this.ctx.currentTime;
  }

  /** 聽者（鏡頭）世界座標，上一幀更新 */
  get listenerPos(): Vector3 {
    return this.tmpPos;
  }

  /** 套用設定（0..1 滑桿；以平方曲線貼近人耳感知） */
  setVolumes(master: number, sfx: number, music: number, muted: boolean): void {
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(muted ? 0 : master * master, t, 0.03);
    this.sfxBus.gain.setTargetAtTime(SFX_BUS_BASE * sfx * sfx, t, 0.03);
    this.musicBus.gain.setTargetAtTime(MUSIC_BUS_BASE * music * music, t, 0.08);
  }

  /** 大爆炸時短暫壓低音樂（amount 0..1），0.9 秒內回復 */
  duck(amount: number): void {
    const t = this.ctx.currentTime;
    const g = this.musicDuck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(Math.max(0.25, 1 - amount), t, 0.02);
    g.setTargetAtTime(1, t + 0.35, 0.35);
  }

  /** 每幀：聽者跟鏡頭（位置、前方、上方），並每 80 ms 量度一次輸出峰值 */
  update(dt: number, camera: Camera): void {
    const l = this.ctx.listener;
    camera.getWorldPosition(this.tmpPos);
    camera.getWorldDirection(this.tmpFwd);
    this.tmpUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setTargetAtTime(this.tmpPos.x, t, 0.015);
      l.positionY.setTargetAtTime(this.tmpPos.y, t, 0.015);
      l.positionZ.setTargetAtTime(this.tmpPos.z, t, 0.015);
      l.forwardX.setTargetAtTime(this.tmpFwd.x, t, 0.015);
      l.forwardY.setTargetAtTime(this.tmpFwd.y, t, 0.015);
      l.forwardZ.setTargetAtTime(this.tmpFwd.z, t, 0.015);
      l.upX.setTargetAtTime(this.tmpUp.x, t, 0.015);
      l.upY.setTargetAtTime(this.tmpUp.y, t, 0.015);
      l.upZ.setTargetAtTime(this.tmpUp.z, t, 0.015);
    } else {
      // Firefox 舊版冇 AudioParam 形式嘅聽者座標
      l.setPosition(this.tmpPos.x, this.tmpPos.y, this.tmpPos.z);
      l.setOrientation(this.tmpFwd.x, this.tmpFwd.y, this.tmpFwd.z, this.tmpUp.x, this.tmpUp.y, this.tmpUp.z);
    }

    this.meterTimer -= dt;
    this.peakHold = Math.max(0, this.peakHold - dt * 0.25);
    if (this.meterTimer <= 0) {
      this.meterTimer = 0.08;
      this.measurePeak();
    }
  }

  /** 讀取限幅器後波形，取絕對值最大者（線性 0..1） */
  measurePeak(): number {
    this.analyser.getFloatTimeDomainData(this.meterBuf);
    let p = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const a = Math.abs(this.meterBuf[i] ?? 0);
      if (a > p) p = a;
    }
    this.peak = p;
    if (p > this.peakHold) this.peakHold = p;
    return p;
  }

  /** 已壓縮限幅之增益減少量（dB，負數） */
  get limiterReduction(): number {
    return this.limiter.reduction;
  }
}
