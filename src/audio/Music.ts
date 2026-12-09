import type { AudioEngine } from './AudioEngine';
import { MusicDrums } from './MusicDrums';
import { MusicVoices } from './MusicVoices';

/** 程序化夕陽史詩背景音樂：常駐 drone、D 小調和弦 pad、慢鼓、五聲音階笛聲；對戰中淡入戰鬥節奏層。 */

/** 76 BPM，以八分音符為一步；每小節 8 步；每個和弦 2 小節（約 6.3 秒） */
const STEP = 60 / 76 / 2;
const STEPS_PER_CHORD = 16;
const LOOKAHEAD = 0.3;

interface Chord { readonly root: number; readonly pad: readonly number[] }
/** 夕陽史詩 D 小調進行：Dm(add9) → B♭maj7 → F → C(add9) → Gm7 → B♭ → Csus4 → A（屬和弦回到 Dm） */
const PROGRESSION: readonly Chord[] = [
  { root: 38, pad: [50, 53, 57, 64] },
  { root: 34, pad: [46, 50, 53, 57] },
  { root: 41, pad: [53, 57, 60, 65] },
  { root: 36, pad: [48, 52, 55, 62] },
  { root: 43, pad: [50, 55, 58, 65] },
  { root: 34, pad: [46, 50, 53, 58] },
  { root: 36, pad: [48, 53, 55, 60] },
  { root: 33, pad: [49, 52, 57, 61] },
];
/** D 小調五聲音階（笛聲旋律） */
const PENTA: readonly number[] = [62, 65, 67, 69, 72, 74, 77];
/** 戰鬥節奏（每小節 8 步）：太鼓、高音鼓、頑固低音音程（半音） */
const COMBAT_TAIKO: readonly number[] = [1, 0, 0, 0.6, 0.9, 0, 0.5, 0];
const COMBAT_TOM: readonly number[] = [0, 0, 0.5, 0, 0, 0.6, 0, 0.7];
const OSTINATO: readonly number[] = [0, 0, 12, 0, 0, 12, 7, 12];

const midi = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

/**
 * 程序化背景音樂：
 * - 常駐低音 drone（D1＋D2 鋸齒＋A1，極慢低通呼吸），開局建立一次；
 * - 每 2 小節換和弦：D 小調史詩 pad＋低音；平靜時偶爾吹五聲音階笛聲；
 * - 慢鼓：每小節第一拍太鼓、隔小節第五步輕鼓；
 * - 對戰中：戰鬥層（太鼓連打、高音鼓、沙鈴、鋸齒頑固低音）淡入，平靜層略收；
 * - 以 AudioContext 時鐘預排 0.3 秒（lookahead），節奏唔受畫面掉幀影響。
 */
export class Music {
  private readonly voices: MusicVoices;
  private readonly drums: MusicDrums;
  private readonly calmBus: GainNode;
  private readonly combatBus: GainNode;
  private nextTime = 0;
  private step = 0;
  private started = false;
  private combatTarget = 0;
  intensity = 0;

  constructor(private readonly engine: AudioEngine) {
    const ctx = engine.ctx;
    this.voices = new MusicVoices(ctx, engine.bufs);
    this.drums = new MusicDrums(ctx, engine.bufs);
    this.calmBus = ctx.createGain();
    this.combatBus = ctx.createGain();
    this.combatBus.gain.value = 0;
    const send = ctx.createGain();
    send.gain.value = 0.45;
    for (const b of [this.calmBus, this.combatBus]) {
      b.connect(engine.musicBus);
      b.connect(send);
    }
    send.connect(engine.reverbSend);
  }

  /** 建立常駐 drone 並開始排程（只會做一次） */
  start(): void {
    if (this.started) return;
    this.started = true;
    const ctx = this.engine.ctx;
    const t = ctx.currentTime + 0.05;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 170;
    lp.Q.value = 1.5;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 70;
    lfo.connect(lfoG);
    lfoG.connect(lp.frequency);
    lfo.start(t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + 4);
    for (const [type, f] of DRONE) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.connect(lp);
      o.start(t);
    }
    lp.connect(g);
    g.connect(this.calmBus);
    this.nextTime = t + 0.1;
    this.step = 0;
  }

  /** 每幀：平滑切換對戰強度，並預排未來 0.3 秒內嘅音符 */
  update(combat: boolean): void {
    if (!this.started) return;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime;
    const target = combat ? 1 : 0;
    if (target !== this.combatTarget) {
      this.combatTarget = target;
      this.combatBus.gain.setTargetAtTime(target, now, combat ? 1.2 : 2.0);
      this.calmBus.gain.setTargetAtTime(combat ? 0.72 : 1, now, 2.0);
    }
    this.intensity += (target - this.intensity) * 0.02;
    // 分頁隱藏後返嚟：跳過落後嘅步，唔好一次過補排一大堆音符
    if (this.nextTime < now - 0.1) this.nextTime = now + 0.05;
    while (this.nextTime < now + LOOKAHEAD) {
      this.scheduleStep(this.step, this.nextTime);
      this.step++;
      this.nextTime += STEP;
    }
  }

  private scheduleStep(s: number, t: number): void {
    const inBar = s % 8;
    const bar = Math.floor(s / 8);
    const chord = PROGRESSION[Math.floor(s / STEPS_PER_CHORD) % PROGRESSION.length]!;
    const combat = this.combatTarget > 0;

    if (s % STEPS_PER_CHORD === 0) {
      const hold = STEPS_PER_CHORD * STEP - 1.6;
      this.voices.pad(this.calmBus, t, chord.pad.map(midi), hold, combat ? 1500 : 950, 0.05);
      this.voices.bass(this.calmBus, t, midi(chord.root), hold, 0.22);
    }
    // 慢鼓地基（平靜同戰鬥都有）
    if (inBar === 0) this.drums.taiko(this.calmBus, t, 0.55);
    else if (inBar === 4 && bar % 2 === 1) this.drums.taiko(this.calmBus, t, 0.3, 1.12);

    // 平靜旋律：每半小節 30% 機會吹一個五聲音階音
    if (!combat && (inBar === 0 || inBar === 4) && Math.random() < 0.3) {
      const n = PENTA[Math.floor(Math.random() * PENTA.length)] ?? 69;
      this.voices.flute(this.calmBus, t + 0.02, midi(n), STEP * (3 + Math.floor(Math.random() * 4)), 0.045);
    }

    if (!combat && this.intensity < 0.02) return;
    // 戰鬥層：太鼓連打、高音鼓、沙鈴、頑固低音
    const tk = COMBAT_TAIKO[inBar] ?? 0;
    if (tk > 0) this.drums.taiko(this.combatBus, t, tk * 0.7, 0.92);
    const tm = COMBAT_TOM[inBar] ?? 0;
    if (tm > 0) this.drums.tom(this.combatBus, t, tm * 0.35);
    this.drums.shaker(this.combatBus, t, inBar % 2 === 1 ? 0.09 : 0.05);
    this.drums.shaker(this.combatBus, t + STEP * 0.5, 0.035);
    this.voices.pluck(this.combatBus, t, midi(chord.root + 12 + (OSTINATO[inBar] ?? 0)), 0.11);
  }
}

const DRONE: readonly (readonly [OscillatorType, number])[] = [
  ['sine', 36.71],
  ['sawtooth', 73.42],
  ['sine', 55.0],
];
