import type { GameAudio } from './GameAudio';
import { MAX_VOICES } from './VoicePool';

/** 音訊除錯報告：window.__game.debugAudio() 回傳 AudioContext 狀態、聲道數、峰值電平與限流統計。 */

/** window.__game.debugAudio() 回傳內容 */
export interface AudioDebugReport {
  /** 是否已經由「開始遊戲」解鎖 */
  readonly unlocked: boolean;
  /** AudioContext 狀態（running / suspended / closed），未建立時為 not-created */
  readonly contextState: AudioContextState | 'not-created';
  readonly sampleRate: number;
  /** AudioContext 時鐘（秒） */
  readonly currentTime: number;
  readonly baseLatencyMs: number;
  /** 而家播緊（可聽見）嘅 SFX 聲道數（不含常駐音樂與飛行風聲） */
  readonly activeVoices: number;
  readonly voiceLimit: number;
  /** 其中循環聲音（火龍捲、旋風、蓄力、Boss 光束）數量 */
  readonly activeLoops: number;
  readonly totalPlayed: number;
  /** 因超過 24 個而被淡出嘅次數 */
  readonly totalStolen: number;
  /** 因限流（minInterval）略過嘅次數 */
  readonly rateLimited: number;
  /** 順延佇列：而家排緊幾多個、因過期／滿咗丟棄幾多個（每幀節點建立額度用完先會排隊） */
  readonly queued: number;
  readonly queueDropped: number;
  /** 限幅器後輸出峰值（線性 0..1，即時量度） */
  readonly peak: number;
  readonly peakDb: number;
  /** 最近幾秒峰值保持（dBFS） */
  readonly peakHoldDb: number;
  /** 限幅器目前壓縮量（dB，≤ 0） */
  readonly limiterReductionDb: number;
  /** 背景音樂對戰強度 0..1 */
  readonly musicIntensity: number;
  /** 飛行風聲強度 0..1 */
  readonly flightWind: number;
  readonly muted: boolean;
  readonly volumes: { readonly master: number; readonly sfx: number; readonly music: number };
  /** 真實錄音層：已載入樣本數、累計播放次數 */
  readonly samplesLoaded: number;
  readonly samplesPlayed: number;
}

const toDb = (x: number): number => (x > 1e-6 ? Math.round(20 * Math.log10(x) * 10) / 10 : -120);

/** 由 GameAudio 現況組合除錯報告（只喺呼叫 debugAudio 時配置物件） */
export function buildAudioDebugReport(
  audio: GameAudio,
  settings: { readonly master: number; readonly sfx: number; readonly music: number; readonly muted: boolean },
): AudioDebugReport {
  const engine = audio.engine;
  const pool = audio.pool;
  const peak = engine ? engine.measurePeak() : 0;
  return {
    unlocked: engine !== null,
    contextState: engine ? engine.ctx.state : 'not-created',
    sampleRate: engine ? engine.ctx.sampleRate : 0,
    currentTime: engine ? Math.round(engine.ctx.currentTime * 1000) / 1000 : 0,
    baseLatencyMs: engine ? Math.round(engine.ctx.baseLatency * 10000) / 10 : 0,
    activeVoices: pool ? pool.activeCount : 0,
    voiceLimit: MAX_VOICES,
    activeLoops: pool ? pool.loopCount : 0,
    totalPlayed: pool ? pool.totalPlayed : 0,
    totalStolen: pool ? pool.totalStolen : 0,
    rateLimited: audio.rateLimited,
    queued: audio.queue.size,
    queueDropped: audio.queue.dropped,
    peak: Math.round(peak * 1000) / 1000,
    peakDb: toDb(peak),
    peakHoldDb: toDb(engine ? engine.peakHold : 0),
    limiterReductionDb: engine ? Math.round(engine.limiterReduction * 10) / 10 : 0,
    musicIntensity: Math.round((audio.music?.intensity ?? 0) * 100) / 100,
    flightWind: Math.round((audio.wind?.level ?? 0) * 100) / 100,
    muted: settings.muted,
    volumes: { master: settings.master, sfx: settings.sfx, music: settings.music },
    samplesLoaded: audio.samples?.loadedCount ?? 0,
    samplesPlayed: audio.samples?.played ?? 0,
  };
}
