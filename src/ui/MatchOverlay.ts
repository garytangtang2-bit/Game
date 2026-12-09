import { gameAudio } from '../audio';
import type { MatchStats } from '../gameplay/MatchDirector';
import { h } from './dom';

/** 轉階段橫幅文字 */
const PHASE_TEXT: Record<2 | 3, { title: string; sub: string }> = {
  2: { title: '覺醒', sub: '古岩守衛 符文燃起・動作加快' },
  3: { title: '狂怒', sub: '古岩守衛 岩核暴走・連招不斷' },
};

/** 評級說明 */
const RANK_NOTE: Record<'S' | 'A' | 'B', string> = {
  S: '完美討伐',
  A: '漂亮勝利',
  B: '艱苦取勝',
};

/**
 * 開局倒數橫幅（「3、2、1、開戰！」）、Boss 轉階段橫幅，與勝負結算畫面：
 * 勝利顯示 S／A／B 評級印章＋戰績（用時、剩餘生命、造成傷害、弱點命中、承受傷害）；
 * 敗北顯示 Boss 剩餘血量同戰績，鼓勵再嚟一局。
 */
export class MatchOverlay {
  private readonly banner: HTMLDivElement;
  private readonly phaseBanner: HTMLDivElement;
  private readonly phaseTitle: HTMLDivElement;
  private readonly phaseSub: HTMLDivElement;
  private phaseHideTimer = 0;
  private readonly resultEl: HTMLDivElement;
  private readonly resultTitle: HTMLHeadingElement;
  private readonly resultSubtitle: HTMLParagraphElement;
  private readonly rankEl: HTMLDivElement;
  private readonly rankLetter: HTMLSpanElement;
  private readonly rankNote: HTMLSpanElement;
  private readonly statsEl: HTMLDListElement;
  onRematch: (() => void) | null = null;
  onToTitle: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.banner = h('div', { class: 'countdown-banner' }, '');
    this.phaseTitle = h('div', { class: 'phase-banner-title' }, '');
    this.phaseSub = h('div', { class: 'phase-banner-sub' }, '');
    this.phaseBanner = h('div', { class: 'phase-banner' }, this.phaseTitle, this.phaseSub);
    this.resultTitle = h('h2', { class: 'match-result-title' }, '勝利');
    this.resultSubtitle = h('p', { class: 'match-result-sub' }, '古岩守衛 已被擊敗');
    this.rankLetter = h('span', { class: 'rank-letter' }, 'S');
    this.rankNote = h('span', { class: 'rank-note' }, '');
    this.rankEl = h('div', { class: 'match-rank' }, this.rankLetter, this.rankNote);
    this.statsEl = h('dl', { class: 'match-stats' });

    const rematchBtn = h('button', { class: 'ink-btn', type: 'button' }, '再來一局');
    rematchBtn.addEventListener('click', () => this.onRematch?.());
    const titleBtn = h('button', { class: 'ink-btn', type: 'button' }, '返回標題');
    titleBtn.addEventListener('click', () => this.onToTitle?.());

    this.resultEl = h(
      'div',
      { class: 'match-result' },
      h(
        'div',
        { class: 'match-result-card' },
        this.resultTitle, this.resultSubtitle, this.rankEl, this.statsEl,
        h('div', { class: 'match-result-btns' }, rematchBtn, titleBtn),
      ),
    );
    parent.append(this.banner, this.phaseBanner, this.resultEl);
  }

  /** 顯示或隱藏開局倒數文字 */
  setCountdownText(text: string | null): void {
    if (!text) {
      this.banner.classList.remove('show');
      return;
    }
    this.banner.textContent = text;
    this.banner.classList.add('show');
  }

  /** Boss 轉階段橫幅（約 2.4 秒後自動收起） */
  showPhaseBanner(phase: 2 | 3): void {
    const t = PHASE_TEXT[phase];
    this.phaseTitle.textContent = t.title;
    this.phaseSub.textContent = t.sub;
    this.phaseBanner.classList.toggle('p3', phase === 3);
    // 重新觸發 CSS 動畫
    this.phaseBanner.classList.remove('show');
    void this.phaseBanner.offsetWidth;
    this.phaseBanner.classList.add('show');
    window.clearTimeout(this.phaseHideTimer);
    this.phaseHideTimer = window.setTimeout(() => this.phaseBanner.classList.remove('show'), 2400);
  }

  /** 顯示勝負結算畫面（勝利：評級印章＋戰績；敗北：Boss 剩餘血量＋戰績） */
  showResult(victory: boolean, stats: MatchStats | null = null): void {
    this.banner.classList.remove('show');
    this.phaseBanner.classList.remove('show');
    this.resultTitle.textContent = victory ? '勝利' : '敗北';
    this.resultSubtitle.textContent = victory
      ? '古岩守衛 已被擊敗'
      : stats
        ? `古岩守衛 仲剩 ${Math.max(1, Math.round(stats.bossHpRatio * 100))}% 生命`
        : '古岩守衛 依然屹立於浮空島';
    this.resultTitle.classList.toggle('win', victory);
    this.resultTitle.classList.toggle('lose', !victory);
    this.resultSubtitle.classList.toggle('win', victory);

    const rank = stats?.rank ?? null;
    this.rankEl.style.display = rank ? '' : 'none';
    this.rankEl.className = `match-rank${rank ? ` rank-${rank.toLowerCase()}` : ''}`;
    if (rank) {
      this.rankLetter.textContent = rank;
      this.rankNote.textContent = RANK_NOTE[rank];
    }

    this.statsEl.replaceChildren();
    if (stats) {
      const rows: [string, string][] = [
        ['用時', formatTime(stats.timeSec)],
        ['剩餘生命', `${Math.round(Math.max(0, stats.hpRatio) * 100)}%`],
        ['造成傷害', String(stats.damageDealt)],
        ['弱點命中', String(stats.weakHits)],
        ['承受傷害', String(stats.damageTaken)],
      ];
      for (const [k, v] of rows) this.statsEl.append(h('dt', {}, k), h('dd', {}, v));
    }
    this.statsEl.style.display = stats ? '' : 'none';

    // 印章動畫由 .open 觸發，重新加 class 以重播
    this.resultEl.classList.remove('open');
    void this.resultEl.offsetWidth;
    this.resultEl.classList.add('open');
    gameAudio.play(victory ? 'victory' : 'defeat');
  }

  hideAll(): void {
    this.banner.classList.remove('show');
    this.phaseBanner.classList.remove('show');
    window.clearTimeout(this.phaseHideTimer);
    this.resultEl.classList.remove('open');
  }
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
