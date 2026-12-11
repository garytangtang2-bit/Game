import type { Object3D } from 'three';

/**
 * 閒置特效剔除（Gary 12-11：MacBook Air 高畫質 22 FPS、低畫質都唔夠 50）。
 *
 * 實測（846×889，冇人放招）：每格 491 個 draw call，其中 280 個（57%）係閒置特效：
 * 雷柱 75＋Boss 身上電弧 60＋冰晶簇 84＋Boss 能量球 48＋光束、符文盾……
 * 佢哋「收起」嘅方法係 scale 設 0.0001（唔係 visible = false），雷柱仲關咗 frustumCulled，
 * 所以每格照樣逐個 draw call 畫一粒睇唔到嘅點。Mac 瀏覽器經 Metal 轉譯，每個 draw call 特別貴。
 *
 * 做法：渲染前由指定根節點向下行，世界縮放（沿途各層 scale 相乘）細過 MIN_WORLD_SCALE 嘅物件
 * 暫時 visible = false（只收最高嗰層，唔郁子物件）；縮放返大就即刻還原。
 * - 只還原自己收起嘅物件；程式本身設咗 visible = false 嘅唔會掂
 * - 用 local scale 即時計，唔靠上一格 matrixWorld，所以特效放大嗰一格就會畫，唔會遲一格
 * - 所有特效「收起」都用 0.0001，閾值 0.0002；正常大細嘅物件永遠唔會被收
 */
const MIN_WORLD_SCALE = 0.0002;

export class ZeroScaleCull {
  private readonly hidden = new Set<Object3D>();
  /** 上一格收起咗幾多個（除錯用） */
  hiddenCount = 0;

  update(roots: readonly Object3D[]): void {
    for (const r of roots) this.visit(r, 1);
    this.hiddenCount = this.hidden.size;
  }

  private visit(o: Object3D, parentScale: number): void {
    const s = o.scale;
    const own = Math.max(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z));
    const world = parentScale * own;
    if (this.hidden.has(o)) {
      if (world < MIN_WORLD_SCALE) return;
      // 特效重新放大：還原
      this.hidden.delete(o);
      o.visible = true;
    } else if (!o.visible) {
      // 程式自己收埋：唔掂
      return;
    } else if (world < MIN_WORLD_SCALE) {
      o.visible = false;
      this.hidden.add(o);
      return;
    }
    const kids = o.children;
    for (let i = 0; i < kids.length; i++) this.visit(kids[i]!, world);
  }

  /** 全部還原（例如截圖／除錯前） */
  restoreAll(): void {
    for (const o of this.hidden) o.visible = true;
    this.hidden.clear();
    this.hiddenCount = 0;
  }
}
