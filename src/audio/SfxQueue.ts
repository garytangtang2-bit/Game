import { Vector3 } from 'three';
import type { SfxId } from './SfxRegistry';

/** 一次性音效順延佇列：每幀 Web Audio 節點建立額度用完就排到下一幀，避免大爆炸同一幀卡頓。 */

/**
 * 每幀即時建立嘅 Web Audio 節點額度（約 70 個 ≈ 1 ms 主執行緒）：超出就順延到下一幀。
 * 細音效（碎片敲擊約 6 個節點）唔會被擋；大爆炸（30–50 個）同一幀最多一至兩個。
 */
export const NODES_PER_FRAME = 70;
/** 順延超過呢個時間（秒）就唔再播，避免聲畫錯位 */
const MAX_DELAY = 0.12;
const CAPACITY = 24;

interface QueuedSfx {
  id: SfxId;
  readonly pos: Vector3;
  hasPos: boolean;
  amp: number;
  param: number;
  time: number;
}

/**
 * 一次性音效順延佇列（環形緩衝，開局預配置，零每幀配置）：
 * Boss 砸地同一幀可能同時觸發砸地、地形打窿、建築破壞、碎片等多個音效，
 * 全部即場建立節點會令嗰一幀多幾毫秒；超出每幀額度嘅就排隊，下一幀先建立（延遲 ≤ 1–2 幀，聽唔出）。
 */
export class SfxQueue {
  private readonly items: QueuedSfx[] = [];
  private head = 0;
  private count = 0;
  dropped = 0;

  constructor() {
    for (let i = 0; i < CAPACITY; i++) {
      this.items.push({ id: 'uiClick', pos: new Vector3(), hasPos: false, amp: 1, param: 0, time: 0 });
    }
  }

  get size(): number {
    return this.count;
  }

  push(id: SfxId, pos: Vector3 | null, amp: number, param: number, time: number): void {
    if (this.count >= CAPACITY) {
      // 滿咗：丟棄最舊嗰個
      this.head = (this.head + 1) % CAPACITY;
      this.count--;
      this.dropped++;
    }
    const it = this.items[(this.head + this.count) % CAPACITY]!;
    it.id = id;
    it.hasPos = pos !== null;
    if (pos) it.pos.copy(pos);
    it.amp = amp;
    it.param = param;
    it.time = time;
    this.count++;
  }

  /** 取出最舊一個仲未過期嘅項目；冇就回傳 null（回傳物件喺下次 push 前有效） */
  shift(now: number): QueuedSfx | null {
    while (this.count > 0) {
      const it = this.items[this.head]!;
      this.head = (this.head + 1) % CAPACITY;
      this.count--;
      if (now - it.time <= MAX_DELAY) return it;
      this.dropped++;
    }
    return null;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
  }
}
