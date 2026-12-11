/**
 * 開場／結局劇情對白（Gary 2026-12-11：黑底、左右輪流彈出 2.5D 立繪、逐句㩒滑鼠推進）。
 * 立繪檔放 public/story/，由 Gary 用 Nano Banana 生成後覆蓋同名檔（提示詞見 docs/STORY_PORTRAITS.md）。
 */

/** 劇情角色編號 */
export type StorySpeakerId = 'hero' | 'golem' | 'mystery';

/** 角色設定：顯示名、企位、立繪路徑（相對 public/）、主題色（名牌、斜光帶、邊緣光） */
export interface StorySpeaker {
  readonly id: StorySpeakerId;
  readonly name: string;
  readonly side: 'left' | 'right';
  readonly portrait: string;
  readonly color: string;
}

export const STORY_SPEAKERS: Readonly<Record<StorySpeakerId, StorySpeaker>> = {
  hero: { id: 'hero', name: '紅袍魔法師', side: 'left', portrait: 'story/hero.jpg', color: '#ff7a3c' },
  golem: { id: 'golem', name: '古岩守衛', side: 'right', portrait: 'story/golem.jpg', color: '#ffb347' },
  mystery: { id: 'mystery', name: '？？？', side: 'right', portrait: 'story/mystery.jpg', color: '#b27cff' },
};

/** 一句對白：講者、內容；shake = 講呢句時畫面震一下（石像怒吼等） */
export interface StoryLine {
  readonly speaker: StorySpeakerId;
  readonly text: string;
  readonly shake?: boolean;
}

/** 一段劇情：對白＋最後一下點擊嘅提示字 */
export interface StoryScript {
  readonly id: 'intro' | 'ending';
  readonly lines: readonly StoryLine[];
  readonly finalHint: string;
}

/** 開場：主角踏入古堡廣場，石像守衛甦醒前嘅對峙（結尾交代「你唔出手佢唔郁」） */
export const INTRO_SCRIPT: StoryScript = {
  id: 'intro',
  lines: [
    { speaker: 'hero', text: '這次是石魔像嗎……' },
    { speaker: 'golem', text: '……擅闖古堡者。', shake: true },
    { speaker: 'golem', text: '千年以來，沒有人能活著踏過這座廣場。' },
    { speaker: 'hero', text: '我只是來取回被封印的元素之力。讓開吧。' },
    { speaker: 'golem', text: '想要力量？那就用你的魔法，證明你配得上它。' },
    { speaker: 'hero', text: '好啊——就讓我看看，你的岩石到底有多硬。' },
    { speaker: 'golem', text: '……先出手吧，人類。', shake: true },
  ],
  finalHint: '點擊開始戰鬥',
};

/** 結局：守衛崩塌，神秘人現身留伏筆 */
export const ENDING_SCRIPT: StoryScript = {
  id: 'ending',
  lines: [
    { speaker: 'golem', text: '……這股魔力……你……確實……', shake: true },
    { speaker: 'hero', text: '呼……總算結束了。' },
    { speaker: 'mystery', text: '呵呵……竟然真的能擊倒古岩守衛。' },
    { speaker: 'hero', text: '誰？！' },
    { speaker: 'mystery', text: '元素封印的碎片，可不止這一塊。' },
    { speaker: 'mystery', text: '我們很快會再見面的——紅袍的魔法師。' },
    { speaker: 'hero', text: '……等等！' },
  ],
  finalHint: '點擊查看戰果',
};
