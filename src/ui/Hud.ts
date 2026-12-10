import { ELEMENT_META, ELEMENT_ORDER, type ElementId, type SkillsHudSnapshot } from '../skills/types';
import { h } from './dom';
import { BASIC_ATTACK_SVG, BASIC_CHARGED_SVG, bossArmIconSvg, ELEMENT_SVG, hoodPortraitSvg, LOCK_SVG, mouseButtonSvg, ULT_SVG } from './hudIcons';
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
  subLabel: HTMLSpanElement;
}

interface SkillSlotDom {
  root: HTMLDivElement;
  sweep: HTMLDivElement;
  cdText: HTMLSpanElement;
  costText: HTMLSpanElement;
  wasCooling: boolean;
  flashTimer: number;
}

interface BossArmDom {
  root: HTMLDivElement;
  fill: HTMLDivElement;
}

const ENERGY_SEGMENTS = 10;

/**
 * 戰鬥 HUD（對照 docs/concept/magic-duel-keyart.png，全部讀 ReadonlyUiState）：
 * - 畫面正中：細十字準星（1px 暗邊、元素色、指敵變紅收縮、普攻擴散、四斜線命中標記）
 * - 頂部左：玩家血條；頂部中：古岩守衛大血條（橙金漸變＋白色受傷延遲條＋狂暴紅框脈動＋左右手臂耐久圖示）
 * - 底部中：5 格金屬框技能列（按鍵數字、能量消耗、冷卻掃描與完成閃光、能量不足變灰紅字）＋分格能量條
 * - 左下：「左鍵：普攻元素」與「右鍵：所選技能」雙元素圈（附滑鼠圖示提示）
 * - 右下：大招儲能圓環
 */
export class Hud {
  readonly el: HTMLDivElement;
  private readonly crosshair: HTMLDivElement;
  private readonly hitMarker: HTMLDivElement;
  private hitMarkerTimer = 0;
  private unsubHit: (() => void) | null = null;
  private readonly playerHpFill: HTMLDivElement;
  private readonly playerHpText: HTMLSpanElement;
  private readonly bossPanel: HTMLDivElement;
  private readonly bossNameEl: HTMLSpanElement;
  private readonly bossHpFill: HTMLDivElement;
  private readonly bossHpTrail: HTMLDivElement;
  private readonly bossHpText: HTMLSpanElement;
  private readonly bossArmL: BossArmDom;
  private readonly bossArmR: BossArmDom;
  private bossTrailRatio = 1;
  private lastHudUpdateMs = 0;
  private readonly leftOrb: OrbDom;
  private readonly rightOrb: OrbDom;
  private readonly skillSlots = new Map<ElementId, SkillSlotDom>();
  private readonly energySegs: HTMLDivElement[] = [];
  private readonly ultRing: HTMLDivElement;
  private readonly ultKeyBadge: HTMLSpanElement;
  private readonly ultPctText: HTMLSpanElement;

  constructor(parent: HTMLElement) {
    this.hitMarker = h(
      'div',
      { class: 'hud-hitmarker' },
      h('span', { class: 'hm-bar hm-tl' }),
      h('span', { class: 'hm-bar hm-tr' }),
      h('span', { class: 'hm-bar hm-bl' }),
      h('span', { class: 'hm-bar hm-br' }),
    );
    this.crosshair = h(
      'div',
      { class: 'hud-crosshair' },
      h('span', { class: 'hud-xhair-arm top' }),
      h('span', { class: 'hud-xhair-arm bottom' }),
      h('span', { class: 'hud-xhair-arm left' }),
      h('span', { class: 'hud-xhair-arm right' }),
      h('span', { class: 'hud-xhair-dot' }),
      h('span', { class: 'hud-crosshair-lock' }),
      this.hitMarker,
    );
    this.playerHpFill = h('div', { class: 'hud-hp-fill player' });
    this.playerHpText = h('span', { class: 'hud-hp-num' }, '4200 / 4200');
    this.bossNameEl = h('span', { class: 'boss-bar-name' }, '古岩守衛');
    this.bossHpText = h('span', { class: 'boss-bar-num' }, '3000 / 3000');
    this.bossHpTrail = h('div', { class: 'boss-hp-trail' });
    this.bossHpFill = h('div', { class: 'boss-hp-fill' });
    this.bossArmL = this.buildBossArm('left', '左臂');
    this.bossArmR = this.buildBossArm('right', '右臂');
    this.bossPanel = h(
      'div',
      { class: 'boss-bar-panel' },
      h('div', { class: 'boss-bar-head' }, this.bossNameEl, this.bossHpText),
      h(
        'div',
        { class: 'boss-hp-track' },
        this.bossHpTrail, this.bossHpFill,
        // 階段刻度：66% 覺醒、33% 狂怒
        h('div', { class: 'boss-phase-tick', style: 'left: 66%' }),
        h('div', { class: 'boss-phase-tick p3', style: 'left: 33%' }),
      ),
      h('div', { class: 'boss-arms-row' }, this.bossArmL.root, this.bossArmR.root),
    );

    const topLeft = this.buildHpBlock('player', this.playerHpFill, this.playerHpText);
    this.leftOrb = this.buildOrb('left', '普攻', 'fire');
    this.rightOrb = this.buildOrb('right', '劍', 'fire'); // G12：右鍵改能量刃

    const skillCards = ELEMENT_ORDER.map((id, idx) => {
      const m = ELEMENT_META[id];
      const icon = h('div', { class: 'hud-skill-icon' });
      icon.innerHTML = ELEMENT_SVG[id];
      const sweep = h('div', { class: 'hud-skill-sweep' });
      const cdText = h('span', { class: 'hud-skill-cd' }, '');
      const keyBadge = h('span', { class: 'hud-skill-key' }, String(idx + 1));
      const costText = h('span', { class: 'hud-skill-cost' }, '30');
      const card = h(
        'div',
        { class: `hud-skill-slot${m.unlocked ? '' : ' locked'}` },
        icon,
        sweep,
        cdText,
        keyBadge,
        costText,
      );
      if (!m.unlocked) {
        const lockEl = h('div', { class: 'hud-skill-lock' });
        lockEl.innerHTML = LOCK_SVG;
        card.append(lockEl);
      }
      card.style.setProperty('--elem-col', m.color);
      this.skillSlots.set(id, {
        root: card,
        sweep,
        cdText,
        costText,
        wasCooling: false,
        flashTimer: 0,
      });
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
      h('div', { class: 'hud-top-bar' }, topLeft),
      this.bossPanel,
      h('div', { class: 'hud-bottom-left' }, this.leftOrb.root, this.rightOrb.root),
      h(
        'div',
        { class: 'hud-bottom-center' },
        h('div', { class: 'hud-skill-row' }, ...skillCards),
        h('div', { class: 'hud-energy-frame' }, segWrap),
      ),
      h('div', { class: 'hud-bottom-right' }, this.ultRing),
      h('div', { class: 'hud-hint-bar' }, '左鍵 普攻 ｜ 右鍵 劍／撳住擋 ｜ 1–5 放技能 ｜ Space 跳／飛 ｜ Shift 衝刺／瞬移 ｜ F 大招 ｜ P 展示模式 ｜ H 按鍵表 ｜ Esc 暫停'),
    );
    parent.append(this.el);
  }

  private buildBossArm(side: 'left' | 'right', label: string): BossArmDom {
    const icon = h('div', { class: 'boss-arm-icon' });
    icon.innerHTML = bossArmIconSvg(side);
    const fill = h('div', { class: 'boss-arm-fill' });
    const track = h('div', { class: 'boss-arm-track' }, fill);
    const root = h(
      'div',
      { class: `boss-arm-badge ${side}` },
      icon,
      h('div', { class: 'boss-arm-meta' }, h('span', { class: 'boss-arm-label' }, label), track),
    );
    return { root, fill };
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

  private buildOrb(side: 'left' | 'right', caption: string, initElem: ElementId): OrbDom {
    const icon = h('div', { class: 'hud-orb-icon' });
    icon.innerHTML = (side === 'left' ? BASIC_ATTACK_SVG : ELEMENT_SVG)[initElem];
    const sweep = h('div', { class: 'hud-orb-sweep' });
    const cdText = h('span', { class: 'hud-orb-cd' }, '');
    const badge = h('span', { class: 'hud-orb-badge' });
    badge.innerHTML = `${mouseButtonSvg(side)}<span>${caption}</span>`;
    const subLabel = h('span', { class: 'hud-orb-sub' }, ELEMENT_META[initElem].name);
    const root = h(
      'div',
      { class: `hud-orb ${side}` },
      h('div', { class: 'hud-orb-ring' }, icon, sweep, cdText),
      badge,
      subLabel,
    );
    root.style.setProperty('--elem-col', ELEMENT_META[initElem].color);
    return { root, icon, sweep, cdText, subLabel };
  }

  /** 綁定 ReadonlyUiState，訂閱 onHit 事件於每次命中時閃動四斜線 hit marker（0.15 s） */
  bindUiState(uiState: ReadonlyUiState): void {
    this.unsubHit?.();
    this.unsubHit = uiState.onHit((_kind, damage, isEnemy, _screenPos, isCrit) => {
      this.hitMarker.classList.remove('active', 'crit', 'building');
      void this.hitMarker.offsetWidth;
      if (!isEnemy) {
        this.hitMarker.classList.add('active', 'building');
      } else if (isCrit || damage >= 260) {
        this.hitMarker.classList.add('active', 'crit');
      } else {
        this.hitMarker.classList.add('active');
      }
      window.clearTimeout(this.hitMarkerTimer);
      this.hitMarkerTimer = window.setTimeout(() => {
        this.hitMarker.classList.remove('active', 'crit', 'building');
      }, 150);
    });
  }

  setVisible(visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
  }

  update(s: DuelHudState, uiState?: ReadonlyUiState): void {
    const pHp = uiState ? uiState.playerHp : s.playerHp;
    const pMax = uiState ? uiState.playerMaxHp : s.playerMaxHp;
    const bHp = uiState ? uiState.bossHp : s.opponentHp;
    const bMax = uiState ? uiState.bossMaxHp : s.opponentMaxHp;
    const pRatio = Math.max(0, Math.min(1, pHp / Math.max(1, pMax)));
    const bRatio = Math.max(0, Math.min(1, bHp / Math.max(1, bMax)));
    this.playerHpFill.style.transform = `scaleX(${pRatio})`;
    this.playerHpText.textContent = `${Math.ceil(pHp)} / ${Math.round(pMax)}`;

    // 頂部中央「古岩守衛」大血條＋白色受傷延遲條＋狂暴脈動＋左右手臂耐久
    const nowMs = performance.now();
    const hudDt = this.lastHudUpdateMs > 0 ? Math.min(0.1, (nowMs - this.lastHudUpdateMs) / 1000) : 0.016;
    this.lastHudUpdateMs = nowMs;
    if (bRatio >= this.bossTrailRatio) {
      this.bossTrailRatio = bRatio;
    } else {
      this.bossTrailRatio = Math.max(bRatio, this.bossTrailRatio - hudDt * 0.42);
    }
    const bossName = uiState ? uiState.bossName : '古岩守衛';
    if (this.bossNameEl.textContent !== bossName) this.bossNameEl.textContent = bossName;
    this.bossHpFill.style.transform = `scaleX(${bRatio.toFixed(4)})`;
    this.bossHpTrail.style.transform = `scaleX(${this.bossTrailRatio.toFixed(4)})`;
    this.bossHpText.textContent = `${Math.ceil(bHp)} / ${Math.round(bMax)}`;
    this.bossPanel.classList.toggle('enraged', Boolean(uiState?.bossEnraged));
    this.bossPanel.classList.toggle('defeated', uiState ? !uiState.bossAlive : bHp <= 0);
    if (uiState) {
      const lRatio = uiState.bossLeftArmBroken ? 0 : Math.max(0, Math.min(1, uiState.bossLeftArmHp / Math.max(1, uiState.bossLeftArmMaxHp)));
      const rRatio = uiState.bossRightArmBroken ? 0 : Math.max(0, Math.min(1, uiState.bossRightArmHp / Math.max(1, uiState.bossRightArmMaxHp)));
      this.bossArmL.fill.style.transform = `scaleX(${lRatio.toFixed(4)})`;
      this.bossArmR.fill.style.transform = `scaleX(${rRatio.toFixed(4)})`;
      this.bossArmL.root.classList.toggle('broken', uiState.bossLeftArmBroken);
      this.bossArmR.root.classList.toggle('broken', uiState.bossRightArmBroken);
    }

    const sk = s.skills;
    const isEnemyTarget = uiState ? uiState.aimTarget === 'enemy' : sk.aimLocked;
    const elemColor = uiState ? uiState.elementColor : ELEMENT_META[sk.selectedElement].color;
    const spread = uiState ? uiState.basicAttackSpread : 0;
    this.crosshair.style.setProperty('--xhair-col', elemColor);
    this.crosshair.style.setProperty('--xhair-spread', `${(spread * 7.5).toFixed(2)}px`);
    this.crosshair.classList.toggle('hit', sk.aimHit);
    this.crosshair.classList.toggle('locked', isEnemyTarget);
    this.crosshair.classList.toggle('enemy', isEnemyTarget);

    const basicElem = uiState ? uiState.basicAttackElement : sk.left.element;
    const selElem = uiState ? uiState.selectedElement : sk.selectedElement;
    const selSlot = uiState ? uiState.skills[uiState.selectedSkillIndex] : undefined;
    const rightCd = selSlot ? selSlot.cooldownRemaining : sk.right.cooldown;
    const rightCdMax = selSlot ? selSlot.cooldownTotal : sk.right.cooldownMax;
    const curEnergy = uiState ? uiState.energy : sk.energy;
    const maxEnergy = uiState ? uiState.energyMax : sk.energyMax;

    // 普攻長按蓄力：圖示換蓄力版、能量環跟段數填滿、滿 3 段閃動
    const chg = uiState ? uiState.basicChargeLevel : -1;
    const chgLevel = chg >= 0 ? Math.floor(chg) : 0;
    const basicSub = chg >= 0
      ? (chgLevel > 0 ? `蓄力 ${chgLevel} 段` : '蓄力中')
      : `${ELEMENT_META[basicElem].name}・普攻`;
    this.updateOrb(this.leftOrb, basicElem, 0, 1, basicSub, false, chg >= 0);
    const lr = this.leftOrb.root;
    lr.classList.toggle('charging', chg >= 0);
    if (chg >= 0) {
      lr.style.setProperty('--chg', (Math.min(3, chg) / 3).toFixed(3));
      lr.dataset['chgLevel'] = String(chgLevel);
    } else if (lr.dataset['chgLevel'] !== undefined) {
      delete lr.dataset['chgLevel'];
    }
    this.updateOrb(
      this.rightOrb,
      selElem,
      rightCd,
      rightCdMax,
      ELEMENT_META[selElem].skillName,
      Boolean(selSlot && curEnergy < selSlot.energyCost),
    );

    if (uiState) {
      for (const slot of uiState.skills) {
        const dom = this.skillSlots.get(slot.element);
        if (!dom) continue;
        dom.root.classList.toggle('equipped', slot.index === uiState.selectedSkillIndex);
        this.updateSkillSlot(dom, slot.cooldownRemaining, slot.cooldownTotal, slot.energyCost, curEnergy);
      }
    } else {
      for (const [id, dom] of this.skillSlots) {
        dom.root.classList.toggle('equipped', id === sk.selectedElement);
      }
    }

    const filled = (curEnergy / Math.max(1, maxEnergy)) * ENERGY_SEGMENTS;
    for (let i = 0; i < ENERGY_SEGMENTS; i++) {
      const segAmt = Math.max(0, Math.min(1, filled - i));
      const seg = this.energySegs[i]!;
      seg.style.opacity = segAmt > 0.05 ? String(0.35 + segAmt * 0.65) : '0.12';
      seg.classList.toggle('lit', segAmt >= 0.85);
    }

    const ult = Math.max(0, Math.min(100, uiState ? uiState.ultCharge : s.ultCharge));
    const ready = uiState ? uiState.ultReady : ult >= 100;
    this.ultRing.style.setProperty('--ult-deg', `${(ult * 3.6).toFixed(1)}deg`);
    this.ultRing.classList.toggle('ready', ready);
    this.ultPctText.textContent = ready ? 'F 大招' : `${Math.floor(ult)}%`;
  }

  private updateSkillSlot(
    dom: SkillSlotDom,
    cd: number,
    cdMax: number,
    cost: number,
    curEnergy: number,
  ): void {
    const cooling = cd > 0.04;
    const ratio = cdMax > 0 ? Math.max(0, Math.min(1, cd / cdMax)) : 0;
    dom.root.classList.toggle('cooling', cooling);
    dom.root.classList.toggle('low-energy', curEnergy < cost);
    dom.sweep.style.setProperty('--cd-deg', `${(ratio * 360).toFixed(1)}deg`);
    dom.cdText.textContent = cooling ? cd.toFixed(1) : '';
    dom.costText.textContent = String(Math.round(cost));

    if (dom.wasCooling && !cooling) {
      dom.root.classList.remove('cd-ready');
      void dom.root.offsetWidth;
      dom.root.classList.add('cd-ready');
      window.clearTimeout(dom.flashTimer);
      dom.flashTimer = window.setTimeout(() => dom.root.classList.remove('cd-ready'), 360);
    }
    dom.wasCooling = cooling;
  }

  private updateOrb(
    orb: OrbDom,
    elem: ElementId,
    cd: number,
    cdMax: number,
    subText: string,
    lowEnergy: boolean,
    charged = false,
  ): void {
    const m = ELEMENT_META[elem];
    const iconKey = charged ? `${elem}:charged` : elem;
    if (orb.root.dataset['elem'] !== iconKey) {
      orb.root.dataset['elem'] = iconKey;
      orb.root.style.setProperty('--elem-col', m.color);
      const isLeft = orb.root.classList.contains('left');
      const iconMap = isLeft ? (charged ? BASIC_CHARGED_SVG : BASIC_ATTACK_SVG) : ELEMENT_SVG;
      orb.icon.innerHTML = iconMap[elem];
    }
    if (orb.subLabel.textContent !== subText) orb.subLabel.textContent = subText;
    const ratio = cdMax > 0 ? Math.max(0, Math.min(1, cd / cdMax)) : 0;
    const cooling = cd > 0.04;
    orb.root.classList.toggle('cooling', cooling);
    orb.root.classList.toggle('low-energy', lowEnergy);
    orb.sweep.style.setProperty('--cd-deg', `${(ratio * 360).toFixed(1)}deg`);
    orb.cdText.textContent = cooling ? cd.toFixed(1) : '';
  }
}
