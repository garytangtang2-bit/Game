/**
 * 程序化音效同背景音樂（全部 Web Audio 即時合成，冇任何音效檔）。
 * 遊戲各系統只需 `import { gameAudio } from '../audio'` 再喺出招／命中位置呼叫 play / startLoop。
 */
export { gameAudio, type AudioPlayerState } from './GameAudio';
export { installAudioHooks } from './AudioHooks';
export { elementIndex } from './recipes/common';
export type { AudioDebugReport } from './AudioDebug';
export type { SfxId } from './SfxRegistry';
