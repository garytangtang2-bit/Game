import { Vector3, type PerspectiveCamera } from 'three';
import type { CombatSkillKind } from '../gameplay/combat/types';
import { h } from './dom';

interface FloatingPopup {
  el: HTMLDivElement;
  worldPos: Vector3;
  age: number;
  duration: number;
  offsetX: number;
  sizeMul: number;
}

/**
 * 頭頂浮動傷害數字層（純 DOM 投影，零額外 WebGL draw call）。
 */
export class DamageNumbers {
  private readonly layer: HTMLDivElement;
  private readonly items: FloatingPopup[] = [];
  private readonly proj = new Vector3();

  constructor(parent: HTMLElement) {
    this.layer = h('div', { class: 'dmg-layer' });
    parent.append(this.layer);
  }

  /** 在世界座標處彈出傷害數字（isWeakPoint 為真時顯示金色「弱點」暴擊標記） */
  spawn(
    worldPos: Vector3,
    amount: number,
    kind: CombatSkillKind,
    playerHit: boolean,
    isWeakPoint = false,
  ): void {
    const cls = playerHit
      ? 'dmg-num player-hit'
      : isWeakPoint
        ? `dmg-num ${kind} weakpoint`
        : `dmg-num ${kind}`;
    const rounded = Math.round(amount);
    const el = isWeakPoint && !playerHit
      ? h('div', { class: cls }, h('span', { class: 'dmg-weak-tag' }, '弱點'), h('span', { class: 'dmg-weak-val' }, `-${rounded}`))
      : h('div', { class: cls }, `-${rounded}`);
    // 依傷害數值自動放大字體（弱點暴擊更大更耀眼）
    const dmgScale = Math.min(1.55, 0.92 + Math.sqrt(Math.max(0, rounded) / 120) * 0.28);
    const sizeMul = isWeakPoint && !playerHit ? Math.max(1.48, dmgScale * 1.24) : dmgScale;
    this.layer.append(el);
    this.items.push({
      el,
      worldPos: worldPos.clone(),
      age: 0,
      duration: isWeakPoint ? 1.05 : 0.85,
      offsetX: (Math.random() - 0.5) * 34,
      sizeMul,
    });
  }

  update(dt: number, camera: PerspectiveCamera): void {
    const w = window.innerWidth;
    const hPx = window.innerHeight;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i]!;
      it.age += dt;
      if (it.age >= it.duration) {
        it.el.remove();
        this.items.splice(i, 1);
        continue;
      }
      const p = it.age / it.duration;
      this.proj.copy(it.worldPos);
      this.proj.y += p * 1.15;
      this.proj.project(camera);
      if (this.proj.z > 1) {
        it.el.style.opacity = '0';
        continue;
      }
      const sx = (this.proj.x * 0.5 + 0.5) * w + it.offsetX;
      const sy = (-this.proj.y * 0.5 + 0.5) * hPx - p * 26;
      const scale = (p < 0.15 ? 0.75 + (p / 0.15) * 0.45 : 1.2 - p * 0.28) * it.sizeMul;
      it.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(2)})`;
      it.el.style.opacity = String(p > 0.65 ? Math.max(0, 1 - (p - 0.65) / 0.35) : 1);
    }
  }

  clear(): void {
    for (const it of this.items) it.el.remove();
    this.items.length = 0;
  }
}
