import { Vector3, type PerspectiveCamera } from 'three';
import type { CombatSkillKind } from '../gameplay/combat/types';
import { h } from './dom';

interface FloatingPopup {
  el: HTMLDivElement;
  valEl: HTMLElement;
  worldPos: Vector3;
  age: number;
  duration: number;
  offsetX: number;
  sizeMul: number;
  kind: CombatSkillKind;
  playerHit: boolean;
  weak: boolean;
  /** 合併後累計傷害（持續技能每跳加埋一齊顯示） */
  total: number;
  /** 最近一次加數或出現嘅彈跳時間（秒，由 0 開始計） */
  popAge: number;
  /** 彈跳強度（大傷害、弱點更強） */
  popPower: number;
  /** 隨機相位（令每個數字嘅抖動、飄動唔同步） */
  seed: number;
}

/** 合併窗口：同元素、同目標、0.45 秒內、2.5 m 內嘅命中合併成一個數字 */
const MERGE_WINDOW_SEC = 0.45;
const MERGE_DIST_M = 2.5;
/** 大傷害門檻：彈出更大、帶震動同「重擊」光暈 */
const BIG_HIT = 220;

/**
 * 頭頂浮動傷害數字層（純 DOM 投影，零額外 WebGL draw call）。
 * 手感 T13a：
 * - 持續技能（火龍捲、旋風每跳）同元素連續命中合併成一個累加數字，每次加數彈一下，唔再洗版；
 * - 大傷害／弱點：出場過衝放大再回彈＋短暫震動；
 * - 每個元素有自己嘅動態：雷左右抖、風向側飄、火快升閃爍、冰先停一停再慢升、土下墜再彈起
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
    const rounded = Math.round(amount);
    if (rounded <= 0) return;

    // 1) 合併：搵最近一個同元素、未太舊、距離近嘅普通數字
    if (!isWeakPoint) {
      for (let i = this.items.length - 1; i >= 0; i--) {
        const it = this.items[i]!;
        if (it.kind !== kind || it.playerHit !== playerHit || it.weak) continue;
        if (it.age > MERGE_WINDOW_SEC) continue;
        if (it.worldPos.distanceTo(worldPos) > MERGE_DIST_M) continue;
        it.total += rounded;
        it.valEl.textContent = `-${it.total}`;
        // 重新計時、輕微放大，數字越加越大（上限 1.7）
        it.age = Math.min(it.age, 0.12);
        it.popAge = 0;
        it.popPower = Math.min(1, 0.35 + rounded / 300);
        it.sizeMul = Math.min(1.7, sizeFor(it.total, false) + 0.06);
        it.duration = Math.min(1.4, it.duration + 0.08);
        if (it.total >= BIG_HIT) it.el.classList.add('big');
        return;
      }
    }

    // 2) 新數字
    const big = rounded >= BIG_HIT;
    const cls = playerHit
      ? 'dmg-num player-hit'
      : `dmg-num ${kind}${isWeakPoint ? ' weakpoint' : ''}${big ? ' big' : ''}`;
    let valEl: HTMLElement;
    let el: HTMLDivElement;
    if (isWeakPoint && !playerHit) {
      valEl = h('span', { class: 'dmg-weak-val' }, `-${rounded}`);
      el = h('div', { class: cls }, h('span', { class: 'dmg-weak-tag' }, '弱點'), valEl);
    } else {
      valEl = h('span', {}, `-${rounded}`);
      el = h('div', { class: cls }, valEl);
    }
    this.layer.append(el);
    this.items.push({
      el,
      valEl,
      worldPos: worldPos.clone(),
      age: 0,
      duration: isWeakPoint ? 1.15 : big ? 1.05 : 0.85,
      // R7-3（第 7 次評審：雷系 -900 壓住 Boss 身體、遮住命中點）：雷系數字推去命中點右邊
      offsetX: kind === 'lightning' ? 95 + Math.random() * 20 : (Math.random() - 0.5) * 34,
      sizeMul: sizeFor(rounded, isWeakPoint && !playerHit),
      kind,
      playerHit,
      weak: isWeakPoint,
      total: rounded,
      popAge: 0,
      popPower: isWeakPoint || big ? 1 : 0.5,
      seed: Math.random() * 10,
    });
  }

  update(dt: number, camera: PerspectiveCamera): void {
    const w = window.innerWidth;
    const hPx = window.innerHeight;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i]!;
      it.age += dt;
      it.popAge += dt;
      if (it.age >= it.duration) {
        it.el.remove();
        this.items.splice(i, 1);
        continue;
      }
      const p = it.age / it.duration;
      const m = elementMotion(it, p);
      this.proj.copy(it.worldPos);
      this.proj.y += m.riseM;
      this.proj.project(camera);
      if (this.proj.z > 1) {
        it.el.style.opacity = '0';
        continue;
      }
      // 彈跳：出現／加數嗰刻過衝放大，0.16 秒內回落（阻尼正弦）
      const pop = it.popAge < 0.16
        ? Math.sin((it.popAge / 0.16) * Math.PI) * (0.22 + it.popPower * 0.38)
        : 0;
      // 大傷害、弱點：頭 0.18 秒震動
      const shake = it.popPower >= 1 && it.popAge < 0.18 ? (1 - it.popAge / 0.18) * 5 : 0;
      const sx = (this.proj.x * 0.5 + 0.5) * w + it.offsetX + m.dxPx + Math.sin(it.popAge * 90 + it.seed) * shake;
      const sy = (-this.proj.y * 0.5 + 0.5) * hPx - p * 26 + m.dyPx + Math.cos(it.popAge * 77 + it.seed) * shake;
      const intro = p < 0.12 ? 0.7 + (p / 0.12) * 0.5 : 1.2 - p * 0.28;
      const scale = (intro + pop) * it.sizeMul;
      it.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)}, ${(scale * m.squashY).toFixed(3)})`;
      const fade = p > 0.65 ? Math.max(0, 1 - (p - 0.65) / 0.35) : 1;
      it.el.style.opacity = String(fade * m.alpha);
    }
  }

  /** 顯示／隱藏整個傷害數字層（供展示模式 H 鍵切換使用，保留現有浮動數字） */
  setVisible(visible: boolean): void {
    this.layer.classList.toggle('hidden', !visible);
  }

  clear(): void {
    for (const it of this.items) it.el.remove();
    this.items.length = 0;
  }
}

/** 按傷害決定字體放大（弱點暴擊更大更耀眼） */
function sizeFor(amount: number, weak: boolean): number {
  // R7-2（第 7 次評審：大招 -2600 字細過火光）：大招級傷害字放大到普通重擊約 1.6 倍
  if (amount >= 2000) return 2.5;
  const dmgScale = Math.min(1.55, 0.92 + Math.sqrt(Math.max(0, amount) / 120) * 0.28);
  return weak ? Math.max(1.48, dmgScale * 1.24) : dmgScale;
}

interface Motion {
  /** 世界座標上升（m） */
  riseM: number;
  dxPx: number;
  dyPx: number;
  squashY: number;
  alpha: number;
}

/** 每個元素嘅數字動態（p＝0..1 生命進度） */
function elementMotion(it: FloatingPopup, p: number): Motion {
  const t = it.age;
  if (it.playerHit) return { riseM: p * 0.9, dxPx: 0, dyPx: 0, squashY: 1, alpha: 1 };
  switch (it.kind) {
    case 'lightning':
      // 雷：頭 0.35 秒左右急抖、亮度閃爍
      return {
        riseM: p * 1.15,
        dxPx: t < 0.35 ? Math.sin(t * 95 + it.seed) * 4 * (1 - t / 0.35) : 0,
        dyPx: 0,
        squashY: 1,
        // R6-3（第 6 次評審：-900 灰色半透明睇唔清）：閃爍以前會跌到半透明，截圖撞正就灰 → 保持全不透明，淨係靠抖動
        alpha: 1,
      };
    case 'wind':
      // 風：向一邊飄走
      return { riseM: p * 0.95, dxPx: p * p * 46 * (it.seed > 5 ? 1 : -1), dyPx: 0, squashY: 1, alpha: 1 };
    case 'fire':
      // 火：升得快、輕微閃爍
      return { riseM: p * 1.45, dxPx: Math.sin(t * 9 + it.seed) * 3, dyPx: 0, squashY: 1, alpha: 0.88 + 0.12 * Math.sin(t * 31 + it.seed) };
    case 'ice': {
      // 冰：頭 0.18 秒凝住唔郁，之後慢慢升
      const hold = Math.max(0, t - 0.18) / Math.max(0.01, it.duration - 0.18);
      return { riseM: hold * 0.8, dxPx: 0, dyPx: 0, squashY: 1, alpha: 1 };
    }
    case 'earth': {
      // 土：先向下墜一下再彈起，出場壓扁
      const drop = t < 0.14 ? Math.sin((t / 0.14) * Math.PI) * 14 : 0;
      const squash = t < 0.12 ? 0.78 + (t / 0.12) * 0.22 : 1;
      return { riseM: p * 1.0, dxPx: 0, dyPx: drop, squashY: squash, alpha: 1 };
    }
    default:
      return { riseM: p * 1.2, dxPx: 0, dyPx: 0, squashY: 1, alpha: 1 };
  }
}
