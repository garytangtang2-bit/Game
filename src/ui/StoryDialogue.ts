import { h } from './dom';
import './story.css';
import {
  STORY_SPEAKERS, type StoryLine, type StoryScript, type StorySpeaker, type StorySpeakerId,
} from '../story/storyScripts';

/** 逐字打出速度（每秒字數） */
const TYPE_CHARS_PER_SEC = 30;
/** 黑幕淡入／淡出時間（毫秒，同 story.css 一致） */
const FADE_MS = 420;

/** 單個角色立繪卡（2.5D：斜光帶＋速度線＋隨滑鼠傾側嘅立繪層＋邊緣光） */
interface CharCard {
  readonly speaker: StorySpeaker;
  readonly root: HTMLDivElement;
}

/**
 * 劇情對白層（Gary 2026-12-11）：
 * - 全黑背景；講者立繪按企位由左／右衝入（斜切＋回彈＋斜光帶＋速度線），講緊嗰個光、另一個壓暗退後
 * - 滑鼠移動時立繪按透視輕微傾側（2.5D 視差）；石像怒吼句震畫面
 * - 對白框逐字打出；打緊字㩒 → 即時顯示全句，打完㩒 → 下一句；最後一句之後顯示提示，再㩒一下結束
 * - 只接受滑鼠左鍵、Space、Enter（唔用 Ctrl／Cmd 組合鍵）；右上角「略過」可直接跳過
 */
export class StoryDialogue {
  private readonly root: HTMLDivElement;
  private readonly stage: HTMLDivElement;
  private readonly box: HTMLDivElement;
  private readonly nameEl: HTMLDivElement;
  private readonly textEl: HTMLDivElement;
  private readonly nextEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  private readonly cards = new Map<StorySpeakerId, CharCard>();
  private readonly onSideNow: { left: StorySpeakerId | null; right: StorySpeakerId | null } = { left: null, right: null };

  private script: StoryScript | null = null;
  private lineIdx = -1;
  private typed = 0;
  private typeTimer = 0;
  private waitingFinal = false;
  private resolveFn: (() => void) | null = null;
  private shakeTimer = 0;

  constructor(parent: HTMLElement) {
    this.stage = h('div', { class: 'story-stage' });
    this.nameEl = h('div', { class: 'story-name' }, '');
    this.textEl = h('div', { class: 'story-text' }, '');
    this.nextEl = h('div', { class: 'story-next' }, '▼');
    this.box = h('div', { class: 'story-box' }, this.nameEl, this.textEl, this.nextEl);
    this.hintEl = h('div', { class: 'story-hint' }, '');
    const skip = h('button', { class: 'story-skip', type: 'button' }, '略過 ▶▶');
    skip.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.finish();
    });
    this.root = h('div', { class: 'story-overlay hidden' }, this.stage, this.box, this.hintEl, skip);
    this.root.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.advance();
    });
    this.root.addEventListener('pointermove', (e) => {
      // 2.5D 視差：滑鼠相對畫面中心（-1..1）寫入 CSS 變數，立繪層按透視傾側
      const mx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const my = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      this.root.style.setProperty('--mx', mx.toFixed(3));
      this.root.style.setProperty('--my', my.toFixed(3));
    });
    window.addEventListener('keydown', (e) => {
      if (!this.active || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        this.advance();
      }
    });
    parent.append(this.root);
  }

  get active(): boolean {
    return this.resolveFn !== null;
  }

  /** 播放一段劇情；全部講完（或者略過）先 resolve */
  play(script: StoryScript): Promise<void> {
    this.finishSilently();
    this.script = script;
    this.lineIdx = -1;
    this.waitingFinal = false;
    this.hintEl.textContent = '';
    this.hintEl.classList.remove('show');
    this.box.classList.remove('show');
    this.root.classList.remove('hidden', 'fade-out');
    // 下一格先加 show，令黑幕淡入動畫生效
    requestAnimationFrame(() => this.root.classList.add('show'));
    return new Promise<void>((resolve) => {
      this.resolveFn = resolve;
      window.setTimeout(() => {
        if (this.script === script && this.lineIdx === -1) this.nextLine();
      }, FADE_MS * 0.6);
    });
  }

  /** 每格由遊戲主迴圈呼叫：逐字打出、震畫面計時 */
  update(dtSec: number): void {
    if (!this.active || !this.script) return;
    const line = this.script.lines[this.lineIdx];
    if (line && this.typed < line.text.length) {
      this.typeTimer += dtSec * TYPE_CHARS_PER_SEC;
      const add = Math.floor(this.typeTimer);
      if (add > 0) {
        this.typeTimer -= add;
        this.typed = Math.min(line.text.length, this.typed + add);
        this.textEl.textContent = line.text.slice(0, this.typed);
        if (this.typed >= line.text.length) this.nextEl.classList.add('show');
      }
    }
    if (this.shakeTimer > 0) {
      this.shakeTimer -= dtSec;
      if (this.shakeTimer <= 0) this.stage.classList.remove('shake');
    }
  }

  /** 㩒一下：打緊字就補完整句；打完就下一句；最後提示出咗就結束 */
  private advance(): void {
    if (!this.active || !this.script) return;
    if (this.waitingFinal) {
      this.finish();
      return;
    }
    const line = this.script.lines[this.lineIdx];
    if (!line) return;
    if (this.typed < line.text.length) {
      this.typed = line.text.length;
      this.textEl.textContent = line.text;
      this.nextEl.classList.add('show');
      return;
    }
    this.nextLine();
  }

  private nextLine(): void {
    if (!this.script) return;
    this.lineIdx++;
    const line = this.script.lines[this.lineIdx];
    if (!line) {
      // 全部講完：收起對白框，顯示最後提示（例如「點擊開始戰鬥」）
      this.waitingFinal = true;
      this.box.classList.remove('show');
      this.hintEl.textContent = this.script.finalHint;
      this.hintEl.classList.add('show');
      for (const c of this.cards.values()) c.root.classList.remove('is-active');
      return;
    }
    this.showLine(line);
  }

  private showLine(line: StoryLine): void {
    const sp = STORY_SPEAKERS[line.speaker];
    this.bringIn(sp);
    // 講緊嘅光、其他壓暗
    for (const [id, c] of this.cards) {
      c.root.classList.toggle('is-active', id === sp.id);
      c.root.classList.toggle('is-idle', id !== sp.id);
    }
    this.root.style.setProperty('--speaker-color', sp.color);
    this.box.classList.toggle('from-right', sp.side === 'right');
    this.nameEl.textContent = sp.name;
    this.textEl.textContent = '';
    this.nextEl.classList.remove('show');
    this.typed = 0;
    this.typeTimer = 0;
    // 對白框每句重新彈入
    this.box.classList.remove('show', 'pop');
    void this.box.offsetWidth;
    this.box.classList.add('show', 'pop');
    if (line.shake) {
      this.stage.classList.remove('shake');
      void this.stage.offsetWidth;
      this.stage.classList.add('shake');
      this.shakeTimer = 0.45;
    }
  }

  /** 講者未喺場：由佢嗰邊衝入；同一邊原本有其他人（石像 → 神秘人）就先將舊嗰個推走 */
  private bringIn(sp: StorySpeaker): void {
    const current = this.onSideNow[sp.side];
    if (current === sp.id && this.cards.has(sp.id)) return;
    if (current && current !== sp.id) {
      const old = this.cards.get(current);
      if (old) {
        old.root.classList.add('exit');
        const el = old.root;
        window.setTimeout(() => el.remove(), 420);
        this.cards.delete(current);
      }
    }
    const card = this.makeCard(sp);
    this.cards.set(sp.id, card);
    this.onSideNow[sp.side] = sp.id;
    this.stage.append(card.root);
    // 重新觸發入場動畫
    void card.root.offsetWidth;
    card.root.classList.add('enter');
  }

  private makeCard(sp: StorySpeaker): CharCard {
    const img = h('img', {
      class: 'story-char-img', alt: sp.name, draggable: 'false',
      src: `${import.meta.env.BASE_URL}${sp.portrait}`,
    });
    const tilt = h('div', { class: 'story-char-tilt' },
      h('div', { class: 'story-char-glow' }), img, h('div', { class: 'story-char-rim' }));
    const root = h('div', { class: `story-char side-${sp.side} char-${sp.id}` },
      h('div', { class: 'story-char-slash' }),
      h('div', { class: 'story-char-lines' }),
      tilt);
    root.style.setProperty('--c', sp.color);
    // 立繪檔未有（神秘人等 Gary 生成）：改顯示剪影＋發光眼（神秘人本身就係只見輪廓嘅設定）
    img.addEventListener('error', () => root.classList.add('missing'));
    return { speaker: sp, root };
  }

  private finish(): void {
    if (!this.active) return;
    const resolve = this.resolveFn;
    this.resolveFn = null;
    this.waitingFinal = false;
    this.root.classList.add('fade-out');
    this.root.classList.remove('show');
    window.setTimeout(() => {
      if (this.active) return;
      this.root.classList.add('hidden');
      this.root.classList.remove('fade-out');
      this.clearStage();
    }, FADE_MS);
    resolve?.();
  }

  /** 新一段劇情開始前清走上一段殘留（唔觸發 resolve） */
  private finishSilently(): void {
    this.resolveFn = null;
    this.clearStage();
  }

  private clearStage(): void {
    for (const c of this.cards.values()) c.root.remove();
    this.cards.clear();
    this.onSideNow.left = null;
    this.onSideNow.right = null;
    this.stage.classList.remove('shake');
    this.box.classList.remove('show', 'pop');
    this.hintEl.classList.remove('show');
  }
}
