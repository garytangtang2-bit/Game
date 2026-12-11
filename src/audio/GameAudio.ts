import type { Camera, Vector3 } from 'three';
import type { Settings } from '../core/Settings';
import { AudioEngine } from './AudioEngine';
import { buildAudioDebugReport, type AudioDebugReport } from './AudioDebug';
import { FlightWind } from './FlightWind';
import { Music } from './Music';
import { PlayerAudioTracker, type AudioPlayerState } from './PlayerAudioTracker';
import { SampleLayer } from './SampleLayer';
import { NODES_PER_FRAME, SfxQueue } from './SfxQueue';
import { SFX_REGISTRY, type SfxId } from './SfxRegistry';
import { VoicePool } from './VoicePool';
import type { VoiceSlot } from './types';

/** 全遊戲音訊入口（模組單例 gameAudio）：play／startLoop／moveLoop／stopLoop、限流、距離剔除、每幀節點建立額度。 */

/** 超過呢個距離（m）嘅 3D 音效直接唔播，慳聲道 */
const CULL_DISTANCE = 220;

export type { AudioPlayerState };

/**
 * 全遊戲音訊入口（模組單例 `gameAudio`）：
 * - 技能／Boss／建築喺現有出招、命中位置呼叫 play / startLoop，一行接駁；
 * - 未解鎖（未撳「開始遊戲」）前全部呼叫都係 no-op，所以載入預熱時觸發嘅事件唔會出聲；
 * - Game 每幀呼叫 update：聽者跟鏡頭、回收聲道、音樂排程、飛行風聲。
 */
export class GameAudio {
  engine: AudioEngine | null = null;
  pool: VoicePool | null = null;
  music: Music | null = null;
  wind: FlightWind | null = null;
  /** 真實 CC0 錄音層（疊喺合成音上面） */
  samples: SampleLayer | null = null;
  private readonly lastPlayed = new Map<SfxId, number>();
  private settings = { master: 0.8, sfx: 0.8, music: 0.6, muted: false };
  private readonly player = new PlayerAudioTracker(this);
  /** 今幀已建立嘅節點數（建立成本預算） */
  private nodesThisFrame = 0;
  readonly queue = new SfxQueue();
  rateLimited = 0;

  /** 第一次撳「開始遊戲」（使用者手勢內）：建立 AudioContext、預生成 buffer、resume、開始音樂 */
  unlock(): void {
    if (!this.engine) {
      try {
        this.engine = new AudioEngine();
      } catch (err) {
        console.warn('[audio] 無法建立 AudioContext，遊戲以靜音繼續', err);
        return;
      }
      this.pool = new VoicePool(this.engine);
      this.music = new Music(this.engine);
      this.wind = new FlightWind(this.engine);
      this.samples = new SampleLayer(this.engine);
      this.samples.load();
      this.applyVolumes();
    }
    const ctx = this.engine.ctx;
    if (ctx.state !== 'running') void ctx.resume().catch(() => { /* 瀏覽器拒絕時下一次手勢再試 */ });
    this.music?.start();
  }

  /** 套用設定選單嘅音量（0..1）與靜音 */
  applySettings(s: Readonly<Settings>): void {
    this.settings.master = s.masterVolume;
    this.settings.sfx = s.sfxVolume;
    this.settings.music = s.musicVolume;
    this.settings.muted = s.muted;
    this.applyVolumes();
  }

  /** 暫停選單開住時：靜咗音效匯流排（停住火龍捲、旋風、Boss 光束等循環聲），音樂照播 */
  setPaused(paused: boolean): void {
    this.paused = paused;
    this.applyVolumes();
  }

  private paused = false;
  /** 連續非對戰秒數（用嚟清走卡住嘅循環聲） */
  private idleSec = 0;

  private applyVolumes(): void {
    const st = this.settings;
    this.engine?.setVolumes(st.master, this.paused ? 0 : st.sfx, st.music, st.muted);
  }

  /** 播放一次性音效；pos = null 代表 2D（UI）。amp：強度；param：配方參數（元素索引、秒數等） */
  play(id: SfxId, pos: Vector3 | null = null, amp = 1, param = 0): void {
    const engine = this.engine;
    if (!engine || engine.ctx.state !== 'running' || !this.admit(id, pos, engine.now)) return;
    // 真實錄音層：樣本播放只係 3–5 個節點，唔經順延佇列，同合成音同一刻起
    this.samples?.play(id, pos, amp, param);
    // 同一幀超出建立額度 → 順延到下一幀（見 SfxQueue）
    if (this.nodesThisFrame >= NODES_PER_FRAME) this.queue.push(id, pos, amp, param, engine.now);
    else this.spawn(id, pos, amp, param);
  }

  /** 開始循環音效，回傳 token（0 = 無播放）；之後用 moveLoop / controlLoop / stopLoop 操作 */
  startLoop(id: SfxId, pos: Vector3 | null, amp = 1, param = 0): number {
    const engine = this.engine;
    if (!engine || engine.ctx.state !== 'running' || !this.admit(id, pos, engine.now)) return 0;
    return this.spawn(id, pos, amp, param)?.token ?? 0;
  }

  moveLoop(token: number, pos: Vector3): void {
    const s = this.findSlot(token);
    if (s && s.positional) this.pool!.setPosition(s, pos);
  }

  controlLoop(token: number, value: number): void {
    const s = this.findSlot(token);
    if (s && s.control) s.control(s, value, this.engine!.now);
  }

  stopLoop(token: number, fade = 0.25): void {
    const s = this.findSlot(token);
    if (s) this.pool!.fadeOut(s, fade);
  }

  private findSlot(token: number): VoiceSlot | null {
    if (token === 0 || !this.pool) return null;
    for (const s of this.pool.slots) if (s.token === token && s.state === 1) return s;
    return null;
  }

  /** 限流（同一音效 minInterval 內只播一次，例如碎片碰撞每 50 ms 最多一個）＋距離剔除 */
  private admit(id: SfxId, pos: Vector3 | null, now: number): boolean {
    const def = SFX_REGISTRY[id];
    if (pos && def.positional && pos.distanceTo(this.engine!.listenerPos) > CULL_DISTANCE) return false;
    if (def.minInterval > 0) {
      const last = this.lastPlayed.get(id) ?? -1;
      if (now - last < def.minInterval) { this.rateLimited++; return false; }
      this.lastPlayed.set(id, now);
    }
    return true;
  }

  private spawn(id: SfxId, pos: Vector3 | null, amp: number, param: number): VoiceSlot | null {
    const engine = this.engine;
    const pool = this.pool;
    if (!engine || !pool) return null;
    const def = SFX_REGISTRY[id];
    const now = engine.now;
    const slot = pool.acquire(def, pos);
    if (!slot) return null;
    const dur = def.play(engine.kit, slot, now + 0.005, amp, param);
    if (Number.isFinite(dur)) slot.endTime = now + 0.01 + dur;
    this.nodesThisFrame += slot.nodes.length;
    if (def.duck) engine.duck(def.duck * Math.min(1, amp));
    return slot;
  }

  /** 玩家施法階段（由 SkillManager.onCastPhase 轉發） */
  onCastPhase(elementIdx: number, phase: 'charge' | 'release' | 'recover', progress: number): void {
    this.player.onCastPhase(elementIdx, phase, progress);
  }

  /** 每幀更新（Game.frame 呼叫一次） */
  update(dt: number, camera: Camera, player: AudioPlayerState, combat: boolean): void {
    const engine = this.engine;
    if (!engine || !this.pool) return;
    engine.update(dt, camera);
    this.pool.update();
    this.music?.update(combat);
    this.player.update(player);
    // 保險：離開對戰（勝負畫面、標題、重開）超過 0.5 秒，仲響緊嘅循環聲（龍捲、旋風、Boss 蓄力／光束）一律淡出，
    // 避免技能或 Boss 招式被中途打斷時冇行到 stopLoop 而卡住長響
    this.idleSec = combat ? 0 : this.idleSec + dt;
    if (this.idleSec > 0.5 && this.pool.loopCount > 0) {
      for (const sl of this.pool.slots) if (sl.loop && sl.state === 1) this.pool.fadeOut(sl, 0.4);
    }

    // 新一幀建立額度：先處理上一幀順延落嚟嘅音效
    this.nodesThisFrame = 0;
    while (this.nodesThisFrame < NODES_PER_FRAME) {
      const it = this.queue.shift(engine.now);
      if (!it) break;
      this.spawn(it.id, it.hasPos ? it.pos : null, it.amp, it.param);
    }
  }

  /** window.__game.debugAudio()：context 狀態、播放中聲音數、峰值電平等 */
  debugReport(): AudioDebugReport {
    return buildAudioDebugReport(this, this.settings);
  }
}

/** 全域單例：技能、Boss、建築、UI 直接 import 呼叫 */
export const gameAudio = new GameAudio();
