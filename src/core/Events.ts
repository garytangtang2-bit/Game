import type { QualityLevel } from '../render/Quality';
import { EventBus } from './EventBus';
import type { Settings } from './Settings';

/** 全域事件表：新增事件時在此登記型別 */
export interface GameEvents {
  'pointerlock:changed': { locked: boolean };
  /** 遊戲狀態：playing / paused 等 */
  'game:pause': { reason: 'user' | 'pointerlock' | 'blur' };
  'game:resume': Record<string, never>;
  'game:restart': Record<string, never>;
  'game:toTitle': Record<string, never>;
  'settings:changed': { settings: Readonly<Settings>; key: keyof Settings };
  'quality:applied': { level: QualityLevel };
  'camera:shake': { trauma: number };
  'debug:toggle': { visible: boolean };
}

export type GameBus = EventBus<GameEvents>;
export const createBus = (): GameBus => new EventBus<GameEvents>();
