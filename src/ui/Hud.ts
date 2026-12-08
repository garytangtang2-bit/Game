import { ELEMENT_META, ELEMENT_ORDER, type SkillsHudSnapshot } from '../skills/types';
import { h } from './dom';

interface HandSlotDom {
  root: HTMLDivElement;
  elem: HTMLSpanElement;
  skill: HTMLSpanElement;
  cd: HTMLSpanElement;
}

/**
 * 遊戲中 HUD：
 * - 畫面正中瞄準準星
 * - 左右手元素槽（L/R + Q/E 輪換與冷卻顯示）＋ 5 元素狀態列
 * - 魔力能量條、懸浮體力條與操作提示
 */
export class Hud {
  readonly el: HTMLDivElement;
  private readonly crosshair: HTMLDivElement;
  private readonly staminaFill: HTMLDivElement;
  private readonly energyFill: HTMLDivElement;
  private readonly energyLabel: HTMLSpanElement;
  private readonly dashLabel: HTMLSpanElement;
  private readonly leftSlot: HandSlotDom;
  private readonly rightSlot: HandSlotDom;
  private readonly elemBadges = new Map<string, HTMLSpanElement>();

  constructor(parent: HTMLElement) {
    this.crosshair = h('div', { class: 'hud-crosshair' });
    this.staminaFill = h('div', { class: 'hud-bar-fill' });
    this.energyFill = h('div', { class: 'hud-bar-fill mana' });
    this.energyLabel = h('span', { class: 'hud-mana-val' }, '100 / 100');
    this.dashLabel = h('span', { class: 'hud-dash-status' }, '衝刺 就緒');
    this.leftSlot = this.buildHandSlot('L · Q切', 'fire');
    this.rightSlot = this.buildHandSlot('R · E切', 'ice');

    const badges = ELEMENT_ORDER.map((id) => {
      const m = ELEMENT_META[id];
      const badge = h('span', {
        class: `hud-elem-badge${m.unlocked ? '' : ' locked'}`,
      }, m.name);
      badge.style.setProperty('--elem-col', m.color);
      this.elemBadges.set(id, badge);
      return badge;
    });

    this.el = h(
      'div',
      { class: 'hud hidden' },
      this.crosshair,
      h(
        'div',
        { class: 'hud-bottom' },
        h('div', { class: 'hud-hands' }, this.leftSlot.root, this.rightSlot.root),
        h(
          'div',
          { class: 'hud-meters' },
          h('div', { class: 'hud-elems' }, ...badges),
          h('div', { class: 'hud-label' }, h('span', {}, '魔力能量'), this.energyLabel),
          h('div', { class: 'hud-bar' }, this.energyFill),
          h('div', { class: 'hud-label' }, h('span', {}, '懸浮體力'), this.dashLabel),
          h('div', { class: 'hud-bar' }, this.staminaFill),
        ),
      ),
      h(
        'div',
        { class: 'hud-controls' },
        'WASD 移動 ｜ Space 跳／懸浮 ｜ Shift 衝刺 ｜ 左／右鍵 施法 ｜ Q／E 切換左右手元素 ｜ Esc 暫停',
      ),
    );
    parent.append(this.el);
  }

  private buildHandSlot(keyHint: string, initElem: SkillsHudSnapshot['left']['element']): HandSlotDom {
    const m = ELEMENT_META[initElem];
    const elem = h('span', { class: 'hud-hand-elem' }, m.name);
    const skill = h('span', { class: 'hud-hand-skill' }, m.skillName);
    const cd = h('span', { class: 'hud-hand-cd' }, '');
    const root = h(
      'div',
      { class: 'hud-hand' },
      h('span', { class: 'hud-hand-key' }, keyHint),
      elem,
      skill,
      cd,
    );
    root.style.setProperty('--elem-col', m.color);
    return { root, elem, skill, cd };
  }

  setVisible(visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
  }

  update(
    stamina: number,
    staminaMax: number,
    dashCooldown: number,
    hovering: boolean,
    skills?: SkillsHudSnapshot,
  ): void {
    const pct = Math.max(0, Math.min(100, (stamina / Math.max(1, staminaMax)) * 100));
    this.staminaFill.style.transform = `scaleX(${pct / 100})`;
    this.staminaFill.classList.toggle('active', hovering);
    if (dashCooldown > 0.02) {
      this.dashLabel.textContent = `衝刺 ${dashCooldown.toFixed(1)}s`;
      this.dashLabel.classList.add('cooling');
    } else {
      this.dashLabel.textContent = '衝刺 就緒';
      this.dashLabel.classList.remove('cooling');
    }
    if (!skills) return;

    const ePct = Math.max(0, Math.min(1, skills.energy / Math.max(1, skills.energyMax)));
    this.energyFill.style.transform = `scaleX(${ePct})`;
    this.energyLabel.textContent = `${Math.floor(skills.energy)} / ${Math.round(skills.energyMax)}`;
    this.crosshair.classList.toggle('hit', skills.aimHit);
    this.updateHand(this.leftSlot, skills.left.element, skills.left.cooldown);
    this.updateHand(this.rightSlot, skills.right.element, skills.right.cooldown);

    for (const [id, badge] of this.elemBadges) {
      const equipped = id === skills.left.element || id === skills.right.element;
      badge.classList.toggle('equipped', equipped);
    }
  }

  private updateHand(dom: HandSlotDom, elemId: SkillsHudSnapshot['left']['element'], cd: number): void {
    const m = ELEMENT_META[elemId];
    dom.elem.textContent = m.name;
    dom.skill.textContent = m.skillName;
    dom.root.style.setProperty('--elem-col', m.color);
    const cooling = cd > 0.03;
    dom.root.classList.toggle('cooling', cooling);
    dom.cd.textContent = cooling ? `${cd.toFixed(1)}s` : '';
  }
}
