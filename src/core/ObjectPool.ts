/**
 * 泛用物件池：避免戰鬥中頻繁 new / GC 造成掉幀。
 * 粒子、碎片、傷害數字等短命物件都經由物件池取得。
 */
export class ObjectPool<T> {
  private readonly free: T[] = [];
  private readonly active = new Set<T>();

  constructor(
    private readonly factory: () => T,
    private readonly reset: (item: T) => void = () => {},
    prewarm = 0,
    /** 上限；達到上限時 acquire 回傳 null，由呼叫者決定是否回收最舊的物件 */
    private readonly max = Number.POSITIVE_INFINITY,
  ) {
    for (let i = 0; i < prewarm; i++) this.free.push(factory());
  }

  acquire(): T | null {
    if (this.active.size >= this.max) return null;
    const item = this.free.pop() ?? this.factory();
    this.active.add(item);
    return item;
  }

  release(item: T): void {
    if (!this.active.delete(item)) return;
    this.reset(item);
    this.free.push(item);
  }

  releaseAll(): void {
    for (const item of [...this.active]) this.release(item);
  }

  get activeCount(): number {
    return this.active.size;
  }

  get freeCount(): number {
    return this.free.length;
  }

  forEachActive(fn: (item: T) => void): void {
    for (const item of this.active) fn(item);
  }
}
