import { ELEMENT_META, ELEMENT_ORDER, type ElementId, type SkillsHudSnapshot } from '../skills/types';
import { h } from './dom';
import { ELEMENT_SVG, hoodPortraitSvg, LOCK_SVG, ULT_SVG } from './hudIcons';
import type { ReadonlyUiState } from './UiState';

export interface DuelHudState {
  readonly playerHp: number;
  readonly playerMaxHp: number;
  readonly opponentHp: number;
  readonly opponentMaxHp: number;
  readonly ultCharge: number;
  readonly skills: SkillsHudSnapshot;
}

interface OrbDom {
  root: HTMLDivElement;
  icon: HTMLDivElement;
  sweep: HTMLDivElement;
  cdText: HTMLSpanElement;
}

const ENERGY_SEGMENTS = 10;

/**
 * 戰鬥 HUD（對照 docs/concept/magic-duel-keyart.png 重做）：
 * - 頂部左：紅兜帽菱形頭像＋斜角紅色血條＋數值
 * - 頂部右：紫兜帽菱形頭像＋斜角紫色血條＋數值
 * - 底部中：5 格金屬框技能列（未開放變灰加鎖）＋分格青藍能量條
 * - 左下：L／R 雙圓形元素球＋冷卻轉圈
 * - 右下：大招儲能圓環（造成傷害累積，T5 開放施放）
 */
export class Hud {
  readonly el: HTMLDivElement;
  private readonly crosshair: HTMLDivElement;
  private readonly hitMarker: HTMLDivElement;
  private hitMarkerTimer = 0;
  private unsubHit: (() => void) | null = null;
  private readonly playerHpFill: HTMLDivElement;
  private readonly playerHpText: HTMLSpanElement;
  private readonly oppHpFill: HTMLDivElement;
  private readonly oppHpText: HTMLSpanElement;
  private readonly leftOrb: OrbDom;
  private readonly rightOrb: OrbDom;
  private readonly skillSlots = new Map<ElementId, HTMLDivElement>();
  private readonly energySegs: HTMLDivElement[] = [];
  private readonly ultRing: HTMLDivElement;
  private readonly ultKeyBadge: HTMLSpanElement;
  private readonly ultPctText: HTMLSpanElement;

  constructor(parent: HTMLElement) {
    this.hitMarker = h('div', { class: 'hud-hitmarker' });
    this.crosshair = h('div', { class: 'hud-crosshair' }, h('span', { class: 'hud-crosshair-lock' }), this.hitMarker);
    this.playerHpFill = h('div', { class: 'hud-hp-fill player' });
    this.playerHpText = h('span', { class: 'hud-hp-num' }, '4200 / 4200');
    this.oppHpFill = h('div', { class: 'hud-hp-fill opponent' });
    this.oppHpText = h('span', { class: 'hud-hp-num right' }, '4200 / 4200');

    const topLeft = this.buildHpBlock('player', this.playerHpFill, this.playerHpText);
    const topRight = this.buildHpBlock('opponent', this.oppHpFill, this.oppHpText);
    this.leftOrb = this.buildOrb('L', 'fire');
    this.rightOrb = this.buildOrb('R', 'ice');

    const skillCards = ELEMENT_ORDER.map((id) => {
      const m = ELEMENT_META[id];
      const card = h('div', { class: `hud-skill-slot${m.unlocked ? '' : ' locked'}` });
      card.style.setProperty('--elem-col', m.color);
      card.innerHTML = `<div class="hud-skill-icon">${ELEMENT_SVG[id]}</div>`
        + (m.unlocked ? '' : `<div class="hud-skill-lock">${LOCK_SVG}</div>`);
      this.skillSlots.set(id, card);
      return card;
    });

    const segWrap = h('div', { class: 'hud-energy-segs' });
    for (let i = 0; i < ENERGY_SEGMENTS; i++) {
      const seg = h('div', { class: 'hud-energy-seg' });
      this.energySegs.push(seg);
      segWrap.append(seg);
    }

    this.ultKeyBadge = h('span', { class: 'hud-ult-key' }, 'F');
    this.ultPctText = h('span', { class: 'hud-ult-pct' }, '0%');
    const ultCore = h('div', { class: 'hud-ult-core' });
    ultCore.innerHTML = ULT_SVG;
    this.ultRing = h('div', { class: 'hud-ult-ring' }, ultCore, this.ultKeyBadge, this.ultPctText);

    this.el = h(
      'div',
      { class: 'hud-duel hidden' },
      this.crosshair,
      h('div', { class: 'hud-top-bar' }, topLeft, topRight),
      h('div', { class: 'hud-bottom-left' }, this.leftOrb.root, this.rightOrb.root),
      h(
        'div',
        { class: 'hud-bottom-center' },
        h('div', { class: 'hud-skill-row' }, ...skillCards),
        h('div', { class: 'hud-energy-frame' }, segWrap),
      ),
      h('div', { class: 'hud-bottom-right' }, this.ultRing),
      h('div', { class: 'hud-hint-bar' }, 'WASD 移動 ｜ Space 跳／懸浮 ｜ Shift 衝刺 ｜ 左／右鍵 施法 ｜ Q／E 切換元素 ｜ F 大招 ｜ Esc 暫停'),
    );
    parent.append(this.el);
  }

  private buildHpBlock(side: 'player' | 'opponent', fill: HTMLDivElement, text: HTMLSpanElement): HTMLDivElement {
    const portrait = h('div', { class: `hud-diamond ${side}` });
    portrait.innerHTML = `<div class="hud-diamond-inner">${hoodPortraitSvg(side)}</div>`;
    const track = h('div', { class: `hud-hp-track ${side}` }, fill);
    const col = h('div', { class: `hud-hp-col ${side}` }, text, track);
    return side === 'player'
      ? h('div', { class: 'hud-hp-group left' }, portrait, col)
      : h('div', { class: 'hud-hp-group right' }, col, portrait);
  }

  private buildOrb(badge: 'L' | 'R', initElem: ElementId): OrbDom {
    const icon = h('div', { class: 'hud-orb-icon' });
    icon.innerHTML = ELEMENT_SVG[initElem];
    const sweep = h('div', { class: 'hud-orb-sweep' });
    const cdText = h('span', { class: 'hud-orb-cd' }, '');
    const root = h(
      'div',
      { class: 'hud-orb' },
      h('div', { class: 'hud-orb-ring' }, icon, sweep, cdText),
      h('span', { class: 'hud-orb-badge' }, badge),
    );
    root.style.setProperty('--elem-col', ELEMENT_META[initElem].color);
    return { root, icon, sweep, cdText };
  }

  /** 綁定 ReadonlyUiState，訂閱 onHit 事件於每次命中敵人時顯示準星 hit marker */
  bindUiState(uiState: ReadonlyUiState): void {
    this.unsubHit?.();
    this.unsubHit = uiState.onHit((kind, damage, isEnemy) => {
      if (!isEnemy || damage <= 0) return;
      this.hitMarker.classList.remove('active', 'skill');
      // 強制 reflow 令連發命中都能重新播放彈出動畫
      void this.hitMarker.offsetWidth;
      this.hitMarker.classList.add('active');
      if (kind === 'skill') this.hitMarker.classList.add('skill');
      window.clearTimeout(this.hitMarkerTimer);
      this.hitMarkerTimer = window.setTimeout(() => {
        this.hitMarker.classList.remove('active', 'skill');
      }, 200);
    });
  }

  setVisible(visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
  }

  update(s: DuelHudState, uiState?: ReadonlyUiState): void {
    const pRatio = Math.max(0, Math.min(1, s.playerHp / Math.max(1, s.playerMaxHp)));
    const oRatio = Math.max(0, Math.min(1, s.opponentHp / Math.max(1, s.opponentMaxHp)));
    this.playerHpFill.style.transform = `scaleX(${pRatio})`;
    this.playerHpText.textContent = `${Math.ceil(s.playerHp)} / ${Math.round(s.playerMaxHp)}`;
    this.oppHpFill.style.transform = `scaleX(${oRatio})`;
    this.oppHpText.textContent = `${Math.ceil(s.opponentHp)} / ${Math.round(s.opponentMaxHp)}`;

    const sk = s.skills;
    const isEnemyTarget = uiState ? uiState.aimTarget === 'enemy' : sk.aimLocked;
    this.crosshair.classList.toggle('hit', sk.aimHit);
    this.crosshair.classList.toggle('locked', isEnemyTarget);
    this.crosshair.classList.toggle('enemy', isEnemyTarget);
    this.updateOrb(this.leftOrb, sk.left.element, sk.left.cooldown, sk.left.cooldownMax);
    this.updateOrb(this.rightOrb, sk.right.element, sk.right.cooldown, sk.right.cooldownMax);

    for (const [id, card] of this.skillSlots) {
      card.classList.toggle('equipped', id === sk.selectedElement);
    }

    const filled = (sk.energy / Math.max(1, sk.energyMax)) * ENERGY_SEGMENTS;
    for (let i = 0; i < ENERGY_SEGMENTS; i++) {
      const segAmt = Math.max(0, Math.min(1, filled - i));
      const seg = this.energySegs[i]!;
      seg.style.opacity = segAmt > 0.05 ? String(0.35 + segAmt * 0.65) : '0.12';
      seg.classList.toggle('lit', segAmt >= 0.85);
    }

    const ult = Math.max(0, Math.min(100, s.ultCharge));
    const ready = ult >= 100;
    this.ultRing.style.setProperty('--ult-deg', `${(ult * 3.6).toFixed(1)}deg`);
    this.ultRing.classList.toggle('ready', ready);
    this.ultPctText.textContent = ready ? 'F 大招' : `${Math.floor(ult)}%`;
  }

  private updateOrb(orb: OrbDom, elem: ElementId, cd: number, cdMax: number): void {
    const m = ELEMENT_META[elem];
    if (orb.root.dataset['elem'] !== elem) {
      orb.root.dataset['elem'] = elem;
      orb.root.style.setProperty('--elem-col', m.color);
      orb.icon.innerHTML = ELEMENT_SVG[elem];
    }
    const ratio = cdMax > 0 ? Math.max(0, Math.min(1, cd / cdMax)) : 0;
    const cooling = cd > 0.04;
    orb.root.classList.toggle('cooling', cooling);
    orb.sweep.style.setProperty('--cd-deg', `${(ratio * 360).toFixed(1)}deg`);
    orb.cdText.textContent = cooling ? cd.toFixed(1) : '';
  }
}
