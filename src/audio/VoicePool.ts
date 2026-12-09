import type { Vector3 } from 'three';
import type { AudioEngine } from './AudioEngine';
import type { SfxDef, VoiceSlot } from './types';

/** 聲音池：32 個預建槽位（最多 24 個可聽見）、HRTF 3D 定位、殘響送出、播完 disconnect、超額淡出最舊。 */

/** 同時最多可聽見嘅聲音數；超出就淡出最舊嗰個 */
export const MAX_VOICES = 24;
/** 實體槽位多預留 8 個，俾被搶佔嘅聲音有 30 ms 淡出時間，唔會 click */
const PHYSICAL_SLOTS = MAX_VOICES + 8;
const STEAL_FADE = 0.03;

/**
 * 聲音池：
 * - 開局一次過建立 32 個槽位（GainNode + PannerNode + 殘響送出 GainNode），之後只重用；
 * - 每幀檢查到期槽位：stop 全部音源、disconnect 全部臨時節點，陣列 length 歸零重用（零每幀配置）；
 * - 超過 24 個可聽聲音時優先淡出最舊嘅非循環聲音。
 */
export class VoicePool {
  readonly slots: VoiceSlot[] = [];
  private nextToken = 1;
  totalPlayed = 0;
  totalStolen = 0;

  constructor(private readonly engine: AudioEngine) {
    const ctx = engine.ctx;
    for (let i = 0; i < PHYSICAL_SLOTS; i++) {
      const input = ctx.createGain();
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 6;
      panner.maxDistance = 600;
      panner.rolloffFactor = 1;
      const send = ctx.createGain();
      send.gain.value = 0.3;
      panner.connect(engine.sfxBus);
      send.connect(engine.reverbSend);
      this.slots.push({
        index: i, input, panner, send,
        nodes: [], sources: [], params: [],
        token: 0, state: 0, startTime: 0, endTime: 0,
        loop: false, positional: true, control: null, base: 0,
      });
    }
  }

  /** 而家可聽見（播放中）嘅聲音數 */
  get activeCount(): number {
    let n = 0;
    for (const s of this.slots) if (s.state === 1) n++;
    return n;
  }

  get loopCount(): number {
    let n = 0;
    for (const s of this.slots) if (s.state === 1 && s.loop) n++;
    return n;
  }

  /** 分配一個槽位並接好路由；回傳 null 代表失敗（理論上唔會） */
  acquire(def: SfxDef, pos: Vector3 | null): VoiceSlot | null {
    const now = this.engine.now;
    if (this.activeCount >= MAX_VOICES) this.stealOldest();
    let slot: VoiceSlot | null = null;
    for (const s of this.slots) {
      if (s.state === 0) { slot = s; break; }
    }
    if (!slot) {
      // 全部槽位都喺淡出中：即時回收最早到期嗰個
      let best: VoiceSlot | null = null;
      for (const s of this.slots) if (!best || s.endTime < best.endTime) best = s;
      if (!best) return null;
      this.release(best);
      slot = best;
    }

    slot.token = this.nextToken++;
    slot.state = 1;
    slot.loop = def.loop === true;
    slot.positional = def.positional && pos !== null;
    slot.startTime = now;
    slot.endTime = Number.POSITIVE_INFINITY;
    slot.control = def.control ?? null;
    slot.base = 0;
    const g = slot.input.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(def.gain, now);
    slot.send.gain.setValueAtTime(def.reverb, now);
    slot.input.connect(slot.positional ? slot.panner : this.engine.sfxBus);
    slot.input.connect(slot.send);
    if (slot.positional && pos) {
      slot.panner.refDistance = def.ref;
      this.setPosition(slot, pos, true);
    }
    this.totalPlayed++;
    return slot;
  }

  /** 更新槽位 3D 位置（循環聲音跟住技能移動） */
  setPosition(slot: VoiceSlot, pos: Vector3, immediate = false): void {
    const p = slot.panner;
    if (p.positionX) {
      if (immediate) {
        p.positionX.value = pos.x;
        p.positionY.value = pos.y;
        p.positionZ.value = pos.z;
      } else {
        const t = this.engine.now;
        p.positionX.setTargetAtTime(pos.x, t, 0.02);
        p.positionY.setTargetAtTime(pos.y, t, 0.02);
        p.positionZ.setTargetAtTime(pos.z, t, 0.02);
      }
    } else {
      p.setPosition(pos.x, pos.y, pos.z);
    }
  }

  /** 開始淡出（循環停止或被搶佔），到期由 update 回收 */
  fadeOut(slot: VoiceSlot, fade: number): void {
    if (slot.state !== 1) return;
    const now = this.engine.now;
    const g = slot.input.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + fade);
    slot.state = 2;
    slot.endTime = now + fade + 0.02;
  }

  /** 每幀回收到期槽位 */
  update(): void {
    const now = this.engine.now;
    for (const s of this.slots) {
      if (s.state !== 0 && now >= s.endTime) this.release(s);
    }
  }

  /** 搵最舊嘅非循環聲音淡出（冇就揀最舊嘅循環） */
  private stealOldest(): void {
    let victim: VoiceSlot | null = null;
    for (const s of this.slots) {
      if (s.state !== 1) continue;
      if (!victim || (victim.loop && !s.loop) || (victim.loop === s.loop && s.startTime < victim.startTime)) victim = s;
    }
    if (victim) {
      this.fadeOut(victim, STEAL_FADE);
      this.totalStolen++;
    }
  }

  /** 停止全部音源並 disconnect 全部臨時節點 */
  release(s: VoiceSlot): void {
    for (const src of s.sources) {
      try { src.stop(); } catch { /* 已停止嘅音源再 stop 會拋錯，忽略 */ }
    }
    for (const n of s.nodes) n.disconnect();
    s.sources.length = 0;
    s.nodes.length = 0;
    s.params.length = 0;
    s.input.disconnect();
    s.control = null;
    s.state = 0;
    s.loop = false;
  }

  /** 全部即時停止（返回標題／重新開始用） */
  stopAll(): void {
    for (const s of this.slots) if (s.state !== 0) this.fadeOut(s, 0.08);
  }
}
