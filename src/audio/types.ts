/**
 * 程序化音效系統共用型別：
 * - VoiceSlot：聲音池中一個「聲道槽」，開局一次過建立 input → panner → SFX 匯流排＋殘響送出，
 *   每次播放只係將臨時節點（振盪器、噪聲、濾波）接入 input，播完全部 disconnect；
 * - SfxRecipe：音色配方（純函數，喺指定時間排程節點，回傳總長度秒數）；
 * - SfxDef：配方＋混音參數（音量、3D 參考距離、殘響量、限流間隔、是否循環）。
 */

/** 預生成噪聲 buffer 種類 */
export type NoiseKind = 'white' | 'pink' | 'brown' | 'crackle';

/** 預生成波形整形曲線（WaveShaper 失真） */
export type ShaperCurve = 'soft' | 'crunch';

/** 聲道槽狀態：0 = 空閒、1 = 播放中、2 = 淡出釋放中 */
export type VoiceState = 0 | 1 | 2;

export interface VoiceSlot {
  /** 槽位索引（固定） */
  readonly index: number;
  /** 聲音總入口（亦用作淡出／被搶佔時嘅主增益） */
  readonly input: GainNode;
  /** 3D 定位節點（開局建立，重用） */
  readonly panner: PannerNode;
  /** 殘響送出量 */
  readonly send: GainNode;
  /** 今次播放建立嘅臨時節點（播完 disconnect），陣列本身重用 */
  readonly nodes: AudioNode[];
  /** 今次播放建立嘅音源（播完 stop） */
  readonly sources: AudioScheduledSourceNode[];
  /** 循環聲音可被外部控制嘅 AudioParam（例如蓄力音高），陣列本身重用 */
  readonly params: AudioParam[];
  /** 每次分配遞增，用嚟驗證外部持有嘅 token 仲有冇效 */
  token: number;
  state: VoiceState;
  startTime: number;
  endTime: number;
  loop: boolean;
  positional: boolean;
  /** 循環聲音控制函數（由配方定義） */
  control: LoopControl | null;
  /** 配方自訂基準值（例如元素基頻），供 control 使用 */
  base: number;
}

/**
 * 音色配方：
 * @param k 合成工具
 * @param v 目標聲道槽（輸出接 v.input）
 * @param t 開始時間（AudioContext 秒）
 * @param amp 強度 0..1+（例如碎磚數量、傷害大小換算）
 * @param param 配方自訂參數（元素索引、持續秒數等）
 * @returns 聲音總長度（秒）；循環聲音回傳 Infinity
 */
export type SfxRecipe = (k: SynthKitApi, v: VoiceSlot, t: number, amp: number, param: number) => number;

/** 循環聲音即時控制（value 通常 0..1） */
export type LoopControl = (v: VoiceSlot, value: number, t: number) => void;

export interface SfxDef {
  readonly play: SfxRecipe;
  /** 整體增益 */
  readonly gain: number;
  /** PannerNode refDistance（m）：越大代表越遠都仲聽到 */
  readonly ref: number;
  /** 殘響送出量 0..1 */
  readonly reverb: number;
  /** 是否 3D 定位（UI 聲為 false） */
  readonly positional: boolean;
  /** 同一音效最短觸發間隔（秒），用於限流 */
  readonly minInterval: number;
  readonly loop?: boolean;
  readonly control?: LoopControl;
  /** 播放時壓低背景音樂嘅量 0..1 */
  readonly duck?: number;
}

/** SynthKit 對外介面（由 SynthKit 類別實作），配方只依賴此介面 */
export interface SynthKitApi {
  readonly ctx: AudioContext;
  gain(v: VoiceSlot, value?: number): GainNode;
  filter(v: VoiceSlot, type: BiquadFilterType, freq: number, q?: number): BiquadFilterNode;
  shaper(v: VoiceSlot, curve: ShaperCurve): WaveShaperNode;
  osc(v: VoiceSlot, type: OscillatorType, freq: number, t0: number, t1: number, detune?: number): OscillatorNode;
  noise(v: VoiceSlot, kind: NoiseKind, t0: number, t1: number, rate?: number): AudioBufferSourceNode;
  lfo(v: VoiceSlot, type: OscillatorType, rate: number, depth: number, target: AudioParam, t0: number, t1: number): OscillatorNode;
  perc(param: AudioParam, t0: number, attack: number, peak: number, decay: number): void;
  swell(param: AudioParam, t0: number, attack: number, peak: number, hold: number, release: number): void;
  glide(param: AudioParam, t0: number, from: number, to: number, dur: number): void;
  boom(v: VoiceSlot, t: number, f0: number, f1: number, dur: number, amp: number, out?: AudioNode): void;
  burst(v: VoiceSlot, t: number, kind: NoiseKind, type: BiquadFilterType, f0: number, f1: number, q: number, attack: number, dur: number, amp: number, out?: AudioNode): void;
  tone(v: VoiceSlot, t: number, type: OscillatorType, f0: number, f1: number, attack: number, dur: number, amp: number, out?: AudioNode): void;
  grains(v: VoiceSlot, t: number, count: number, spread: number, fLo: number, fHi: number, grainDur: number, amp: number, out?: AudioNode): void;
  bell(v: VoiceSlot, t: number, base: number, ratios: readonly number[], dur: number, amp: number, out?: AudioNode): void;
  connect(...nodes: AudioNode[]): AudioNode;
}
