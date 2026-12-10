import { Color, type Object3D, Vector3 } from 'three';
import type { CombatSkillKind } from '../combat/types';
import type { BossMaterialUniforms } from './BossMaterials';

interface ElementLook {
  /** shader 模式：1 火 2 冰 3 雷 4 風 5 土 6 大招 */
  readonly mode: number;
  /** 自發光紋路顏色 */
  readonly color: Color;
  /** 受擊閃光顏色（同白色混合，避免過飽和） */
  readonly tint: Color;
  /** 狀態維持秒數（冰最長，配合減速；雷風最短，係一閃而過嘅紋路） */
  readonly duration: number;
}

const LOOKS: Record<CombatSkillKind, ElementLook> = {
  fire: { mode: 1, color: new Color(1.0, 0.38, 0.08), tint: new Color(1.0, 0.72, 0.45), duration: 1.6 },
  ice: { mode: 2, color: new Color(0.55, 0.85, 1.0), tint: new Color(0.78, 0.93, 1.0), duration: 2.6 },
  // R6-3（雷系命中 Boss 被洗白）：閃光色由近白淡紫改飽和紫，閃起嚟似觸電而唔係成隻變白
  lightning: { mode: 3, color: new Color(0.78, 0.52, 1.0), tint: new Color(0.62, 0.42, 1.0), duration: 0.75 },
  wind: { mode: 4, color: new Color(0.45, 1.0, 0.92), tint: new Color(0.82, 1.0, 0.96), duration: 0.6 },
  earth: { mode: 5, color: new Color(1.0, 0.6, 0.25), tint: new Color(1.0, 0.88, 0.7), duration: 1.5 },
  ultimate: { mode: 6, color: new Color(1.0, 0.82, 0.35), tint: new Color(1.0, 0.95, 0.7), duration: 1.2 },
};

/**
 * Boss 身上嘅元素命中狀態（手感 T13a 餘下部分）：
 * 打中嗰點附近按元素出現焦痕餘燼／結霜／電紋／風紋／泥塵／金光，之後慢慢褪色。
 * 全部經 uniform 控制，同一個 shader program，唔會觸發即場編譯。
 * 命中點記低相對 Boss 根節點嘅位置，Boss 行動時痕跡會黐住佢身上
 */
export class BossElementStatus {
  private readonly local = new Vector3();
  private readonly tmp = new Vector3();
  private remaining = 0;
  private duration = 1;
  private mode = 0;

  constructor(private readonly u: BossMaterialUniforms) {}

  /** 命中嗰格即刻寫入 uniform（命中停頓期間 update 唔行，都要睇到） */
  onHit(kind: CombatSkillKind, hitPos: Vector3, root: Object3D, damage: number): void {
    const look = LOOKS[kind];
    root.updateWorldMatrix(true, false);
    const sameSpot = this.mode === look.mode && this.remaining > 0
      && root.localToWorld(this.tmp.copy(this.local)).distanceTo(hitPos) < 1.6;
    // 同一元素連續打同一位：範圍逐步擴大（持續技能每跳會令痕跡越燒越大），否則重新開始
    // 半徑按傷害 1.4–3 m（Boss 高約 12 m，正常遊戲距離約 28 m，太細會睇唔到）
    const baseRadius = Math.min(3.0, 1.4 + damage / 200);
    this.u.uElemRadius.value = sameSpot ? Math.min(3.4, Math.max(this.u.uElemRadius.value, baseRadius) + 0.15) : baseRadius;
    root.worldToLocal(this.local.copy(hitPos));
    this.mode = look.mode;
    this.duration = look.duration;
    this.remaining = look.duration;
    this.u.uElemMode.value = look.mode;
    this.u.uElemColor.value.copy(look.color);
    this.u.uHitTint.value.copy(look.tint);
    this.u.uElemPos.value.copy(hitPos);
    this.u.uElemAmt.value = 1;
  }

  update(dt: number, root: Object3D): void {
    if (this.remaining <= 0) return;
    this.remaining = Math.max(0, this.remaining - dt);
    const p = this.remaining / this.duration;
    // 頭 30% 保持全強度，之後平滑褪色
    this.u.uElemAmt.value = p > 0.7 ? 1 : (p / 0.7) * (p / 0.7) * (3 - 2 * (p / 0.7));
    root.updateWorldMatrix(true, false);
    root.localToWorld(this.u.uElemPos.value.copy(this.local));
    if (this.remaining === 0) this.mode = 0;
  }

  reset(): void {
    this.remaining = 0;
    this.mode = 0;
    this.u.uElemAmt.value = 0;
    this.u.uElemMode.value = 0;
    this.u.uHitTint.value.setRGB(0.95, 0.92, 0.86);
  }
}
