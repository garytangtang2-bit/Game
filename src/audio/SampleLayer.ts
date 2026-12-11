import type { Vector3 } from 'three';
import type { AudioEngine } from './AudioEngine';
import type { SfxId } from './SfxRegistry';

/**
 * 真實錄音音效層（Gary 12-11：「搞埋個音效」；之前 G16「全部係程式合成、聽落假」）。
 *
 * 做法：保留原有程序合成配方（元素質感：冰裂、雷鳴、火燄），喺關鍵時刻疊一層真實 CC0 錄音
 * （重擊、低頻爆炸、破風、蓄勢升調），令打擊有實感。素材全部 CC0（Kenney＋Freesound），見 CREDITS.md。
 *
 * - 開始遊戲時（使用者手勢內）背景載入 14 個 ogg（約 340 KB），載入前播放就自動略過，唔阻遊戲；
 * - 經同一條 SFX 匯流排＋殘響送出＋主限幅器，跟設定選單音量；有位置嘅音效用 PannerNode 跟鏡頭；
 * - 同一 SfxId 嘅限流／距離剔除沿用 GameAudio.admit（喺 play 入面先過濾再到呢度）。
 */
interface SampleCue {
  /** public/assets/sfx/ 下檔名 */
  readonly file: string;
  /** 音量（線性，乘埋 play 嘅 amp） */
  readonly gain: number;
  /** 播放速率（音高）；隨機 ±rateJitter */
  readonly rate?: number;
  readonly rateJitter?: number;
  /** 延遲秒數；fromParamEnd＝true 時延遲＝param − 樣本長度（令升調啱啱喺命中嗰刻收尾） */
  readonly delay?: number;
  readonly fromParamEnd?: boolean;
  /** 殘響送出比例 */
  readonly reverb?: number;
}

/** 每個遊戲音效 id 疊邊幾個真實錄音 */
const CUES: Partial<Record<SfxId, readonly SampleCue[]>> = {
  // 普攻：法陣齊射破風＋命中悶擊
  basicCast: [{ file: 'whoosh_short.ogg', gain: 0.32, rate: 1.1, rateJitter: 0.12 }],
  basicImpact: [{ file: 'hit_soft0.ogg', gain: 0.38, rateJitter: 0.1 }],
  // 火：出手呼嘯、爆炸低頻轟
  fireWhoosh: [{ file: 'whoosh_quick.ogg', gain: 0.55, rate: 0.85 }],
  fireExplosion: [
    { file: 'boom_low0.ogg', gain: 0.75, reverb: 0.25 },
    { file: 'hit_punch0.ogg', gain: 0.45 },
  ],
  // 冰：插地重擊（冰裂質感由合成 iceCrack 負責）
  iceCast: [{ file: 'whoosh_mid.ogg', gain: 0.4, rate: 1.2 }],
  iceShatter: [{ file: 'hit_punch1.ogg', gain: 0.55, rate: 1.15 }],
  // 雷：劈落戲劇重擊＋低頻
  lightningCast: [{ file: 'whoosh_short.ogg', gain: 0.35, rate: 1.5 }],
  thunder: [
    { file: 'hit_dramatic.ogg', gain: 0.6, reverb: 0.3 },
    { file: 'boom_low1.ogg', gain: 0.5 },
  ],
  // 風：出手／劍刃斬（右鍵能量刃都用 windSlash）
  windCast: [{ file: 'whoosh_mid.ogg', gain: 0.5 }],
  windSlash: [{ file: 'whoosh_chop.ogg', gain: 0.55, rateJitter: 0.08 }],
  // 天降（土技隕石＋大招巨劍）：落地前升調收尾、命中電影式重擊＋低頻爆
  meteorFall: [{ file: 'riser_short.ogg', gain: 0.5, fromParamEnd: true, reverb: 0.2 }],
  meteorImpact: [
    { file: 'hit_cinematic.ogg', gain: 0.85, reverb: 0.35 },
    { file: 'boom_low0.ogg', gain: 0.7 },
  ],
  // 大招：放招長升調、終結重擊
  ultCast: [{ file: 'riser_long.ogg', gain: 0.45, reverb: 0.3 }],
  ultFinale: [{ file: 'hit_bay.ogg', gain: 0.9, reverb: 0.4 }],
  ultBlast: [{ file: 'boom_low0.ogg', gain: 0.8 }],
  // Boss：受擊石響、重踩／砸地低頻、擲石落地
  bossHit: [{ file: 'hit_punch0.ogg', gain: 0.42, rate: 0.8, rateJitter: 0.08 }],
  bossSmash: [{ file: 'boom_low1.ogg', gain: 0.7 }, { file: 'hit_punch1.ogg', gain: 0.4, rate: 0.7 }],
  bossStomp: [{ file: 'boom_low1.ogg', gain: 0.55 }],
  bossSweep: [{ file: 'whoosh_quick.ogg', gain: 0.5, rate: 0.6 }],
  bossThrowImpact: [{ file: 'hit_soft0.ogg', gain: 0.5, rate: 0.75 }],
  bossDeath: [{ file: 'hit_bay.ogg', gain: 0.8, rate: 0.85, reverb: 0.4 }],
  // 主角受傷、建築崩塌
  playerHurt: [{ file: 'hit_punch1.ogg', gain: 0.45 }],
  buildingBreak: [{ file: 'hit_soft0.ogg', gain: 0.4, rate: 0.7 }],
  collapseCrash: [{ file: 'boom_low1.ogg', gain: 0.5, rate: 0.85 }],
};

export class SampleLayer {
  private readonly buffers = new Map<string, AudioBuffer>();
  private loading = false;
  /** 已播放樣本數（除錯／驗收用） */
  played = 0;

  constructor(private readonly engine: AudioEngine) {}

  /** 背景載入全部樣本（只做一次）；失敗就靜靜略過，遊戲照用合成音 */
  load(): void {
    if (this.loading) return;
    this.loading = true;
    const files = new Set<string>();
    for (const list of Object.values(CUES)) for (const c of list ?? []) files.add(c.file);
    const base = `${import.meta.env.BASE_URL}assets/sfx/`;
    for (const f of files) {
      fetch(base + f)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((ab) => this.engine.ctx.decodeAudioData(ab))
        .then((buf) => { this.buffers.set(f, buf); })
        .catch((err: unknown) => console.warn('[audio] 樣本載入失敗', f, err));
    }
  }

  get loadedCount(): number {
    return this.buffers.size;
  }

  /** 由 GameAudio.play 喺限流通過後呼叫 */
  play(id: SfxId, pos: Vector3 | null, amp: number, param: number): void {
    const cues = CUES[id];
    if (!cues) return;
    const ctx = this.engine.ctx;
    for (const c of cues) {
      const buf = this.buffers.get(c.file);
      if (!buf) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const rate = (c.rate ?? 1) * (1 + (Math.random() * 2 - 1) * (c.rateJitter ?? 0));
      src.playbackRate.value = rate;
      const g = ctx.createGain();
      g.gain.value = c.gain * Math.min(1.5, Math.max(0, amp));
      src.connect(g);
      let out: AudioNode = g;
      if (pos) {
        const p = ctx.createPanner();
        p.panningModel = 'equalpower';
        p.distanceModel = 'inverse';
        p.refDistance = 12;
        p.rolloffFactor = 0.7;
        p.positionX.value = pos.x;
        p.positionY.value = pos.y;
        p.positionZ.value = pos.z;
        g.connect(p);
        out = p;
      }
      out.connect(this.engine.sfxBus);
      let send: GainNode | null = null;
      if (c.reverb) {
        send = ctx.createGain();
        send.gain.value = c.reverb;
        out.connect(send);
        send.connect(this.engine.reverbSend);
      }
      const len = buf.duration / rate;
      const delay = c.fromParamEnd ? Math.max(0, param - len) : (c.delay ?? 0);
      const t = ctx.currentTime + 0.005 + delay;
      src.start(t);
      // 播完拆線，唔留節點
      src.onended = () => { src.disconnect(); g.disconnect(); out.disconnect(); send?.disconnect(); };
      this.played++;
    }
  }
}
