import type { GameBus } from '../core/Events';
import { saveSettings, type Settings } from '../core/Settings';
import { QUALITY_LABELS, QUALITY_LEVELS, type QualityLevel } from '../render/Quality';
import { h } from './dom';

type RangeKey = 'sensitivity' | 'cameraShake' | 'masterVolume' | 'sfxVolume' | 'musicVolume';
/** 0..1 → 百分比文字（0 顯示「關」） */
const pct = (v: number): string => (v === 0 ? '關' : `${Math.round(v * 100)}%`);

/**
 * 暫停選單：繼續、設定、重新開始、返回首頁。
 * 只列出目前已實際生效的設定（畫質、滑鼠、鏡頭、動態解析度、主音量／音效／音樂三條滑桿與靜音）；
 * 每次改動即寫入 localStorage 並廣播 settings:changed。
 */
export class PauseMenu {
  readonly el: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly mainView: HTMLDivElement;
  private readonly settingsView: HTMLDivElement;
  onResume: (() => void) | null = null;

  constructor(parent: HTMLElement, private readonly bus: GameBus, private readonly settings: Settings) {
    this.hint = h('div', { class: 'hint' });
    const resume = h('button', { class: 'ink-btn', type: 'button' }, '繼續');
    const openSettings = h('button', { class: 'ink-btn', type: 'button' }, '設定');
    const restart = h('button', { class: 'ink-btn', type: 'button' }, '重新開始');
    const toTitle = h('button', { class: 'ink-btn', type: 'button' }, '返回首頁');
    resume.addEventListener('click', () => this.onResume?.());
    openSettings.addEventListener('click', () => this.showView('settings'));
    restart.addEventListener('click', () => bus.emit('game:restart', {}));
    toTitle.addEventListener('click', () => bus.emit('game:toTitle', {}));
    this.mainView = h('div', { class: 'view' }, resume, openSettings, restart, toTitle);

    const back = h('button', { class: 'ink-btn', type: 'button' }, '返回');
    back.addEventListener('click', () => this.showView('main'));
    this.settingsView = h('div', { class: 'view', hidden: true },
      this.selectRow('畫質', 'quality', QUALITY_LEVELS.map((q) => [q, QUALITY_LABELS[q]] as const)),
      this.rangeRow('滑鼠靈敏度', 'sensitivity', 0.2, 3, 0.05, (v) => v.toFixed(2)),
      this.checkRow('反轉 Y 軸', 'invertY'),
      this.rangeRow('鏡頭震動', 'cameraShake', 0, 1, 0.05, (v) => (v === 0 ? '關' : `${Math.round(v * 100)}%`)),
      this.checkRow('動態解析度', 'dynamicResolution'),
      this.rangeRow('主音量', 'masterVolume', 0, 1, 0.05, pct),
      this.rangeRow('音效', 'sfxVolume', 0, 1, 0.05, pct),
      this.rangeRow('音樂', 'musicVolume', 0, 1, 0.05, pct),
      this.checkRow('靜音', 'muted'),
      back,
    );

    const clickBanner = h('div', { class: 'pause-click-prompt' }, '點擊畫面繼續');
    const panel = h('div', { class: 'panel', role: 'dialog', 'aria-label': '暫停選單' },
      h('h2', {}, '暫停'),
      clickBanner,
      this.mainView,
      this.settingsView,
      this.hint,
    );
    this.el = h('div', { class: 'pause', 'aria-hidden': 'true' }, panel);
    // 點擊半透明遮罩背景亦可直接繼續（點入選單卡片不重複觸發）
    this.el.addEventListener('click', (ev) => {
      if (ev.target === this.el && this.isOpen) this.onResume?.();
    });
    clickBanner.addEventListener('click', () => {
      if (this.isOpen) this.onResume?.();
    });
    parent.append(this.el);
  }

  open(hint = ''): void {
    this.showView('main');
    this.hint.textContent = hint;
    this.el.classList.add('open');
    this.el.setAttribute('aria-hidden', 'false');
  }

  close(): void {
    this.el.classList.remove('open');
    this.el.setAttribute('aria-hidden', 'true');
  }

  setHint(text: string): void {
    this.hint.textContent = text;
  }

  get isOpen(): boolean {
    return this.el.classList.contains('open');
  }

  private showView(v: 'main' | 'settings'): void {
    this.mainView.hidden = v !== 'main';
    this.settingsView.hidden = v !== 'settings';
  }

  private commit<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.settings[key] = value;
    saveSettings(this.settings);
    this.bus.emit('settings:changed', { settings: this.settings, key });
  }

  private rangeRow(label: string, key: RangeKey, min: number, max: number, step: number, fmt: (v: number) => string): HTMLElement {
    const value = h('span', { class: 'value' }, fmt(this.settings[key]));
    const input = h('input', { type: 'range', min, max, step, value: this.settings[key] });
    input.addEventListener('input', () => {
      const v = Number(input.value);
      value.textContent = fmt(v);
      this.commit(key, v);
    });
    return h('label', { class: 'setting' }, h('span', {}, label), input, value);
  }

  private checkRow(label: string, key: 'invertY' | 'dynamicResolution' | 'muted'): HTMLElement {
    const input = h('input', { type: 'checkbox', checked: this.settings[key] });
    input.addEventListener('change', () => this.commit(key, input.checked));
    return h('label', { class: 'setting' }, h('span', {}, label), input, h('span', {}));
  }

  private selectRow(label: string, key: 'quality', options: readonly (readonly [QualityLevel, string])[]): HTMLElement {
    const select = h('select', {});
    for (const [v, text] of options) {
      const o = h('option', { value: v }, text);
      if (v === this.settings[key]) o.selected = true;
      select.append(o);
    }
    select.addEventListener('change', () => {
      const v = select.value;
      if (v === 'low' || v === 'medium' || v === 'high') this.commit(key, v);
    });
    return h('label', { class: 'setting' }, h('span', {}, label), select, h('span', {}));
  }
}
