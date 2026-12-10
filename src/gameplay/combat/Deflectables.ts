import type { Vector3 } from 'three';

/**
 * 可被閃避斬落嘅飛行物（H8，Gary：閃避加一下斬擊，可以斬走 Boss 擲過嚟嘅嘢）。
 * Boss 招式喺投射物飛行期間登記；SkillManager 每幀檢查玩家閃避中有冇貼近，貼近就呼叫 deflect。
 * 用全域登記表係因為 Game.ts（串連兩邊）有其他未提交工作，唔可以改。
 */
export interface Deflectable {
  /** 當前世界位置 */
  readonly position: Vector3;
  /** 被斬落：取消落地傷害、喺空中爆開 */
  deflect(): void;
}

class DeflectableRegistry {
  private readonly items = new Set<Deflectable>();

  add(item: Deflectable): void { this.items.add(item); }
  remove(item: Deflectable): void { this.items.delete(item); }
  /** R5-3：大招釋放一刻打碎場上所有 Boss 飛行攻擊（擲石、能量球），回傳打碎數量 */
  deflectAll(): number {
    const list = [...this.items];
    for (const it of list) it.deflect();
    return list.length;
  }

  /** G11：揾離線段 a→b radius 內最近一個；outT 寫入佢喺線段上嘅比例（0 = a，1 = b） */
  nearestToSegment(a: Vector3, b: Vector3, radius: number, outT: { t: number }): Deflectable | null {
    let best: Deflectable | null = null;
    let bestD = radius;
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const lenSq = abx * abx + aby * aby + abz * abz;
    for (const it of this.items) {
      const p = it.position;
      const t = lenSq > 1e-6
        ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq))
        : 0;
      const d = Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t), p.z - (a.z + abz * t));
      if (d <= bestD) { bestD = d; best = it; outT.t = t; }
    }
    return best;
  }

  /** 揾 radius 內最近一個 */
  nearest(pos: Vector3, radius: number): Deflectable | null {
    let best: Deflectable | null = null;
    let bestD = radius;
    for (const it of this.items) {
      const d = it.position.distanceTo(pos);
      if (d <= bestD) { bestD = d; best = it; }
    }
    return best;
  }
}

export const deflectables = new DeflectableRegistry();
