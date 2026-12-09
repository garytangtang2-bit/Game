import type { TerrainDeformEvent } from '../arena/terrain/types';
import type { CastChargeKind, CastPhase } from '../vfx/CastChargeConfig';
import { gameAudio } from './GameAudio';
import { EL_ULT, elementIndex } from './recipes/common';

/** 經現有事件接駁音效：玩家施法階段（蓄力／釋放）、地形變形印記、全部按鈕 hover／click。 */

/** SkillManager 結構相容介面（只用到施法階段訂閱） */
interface CastPhaseSource {
  onCastPhase(listener: (kind: CastChargeKind, phase: CastPhase, progress: number) => void): () => void;
}

/** TerrainDeformer 結構相容介面（只用到變形事件訂閱） */
interface TerrainEventSource {
  addListener(fn: (event: TerrainDeformEvent) => void): void;
}

const TERRAIN_KIND_INDEX: Readonly<Record<TerrainDeformEvent['kind'], number>> = {
  crater: 0,
  scorch: 1,
  trench: 2,
  fissure: 3,
};

/** 按鈕類 UI 元素（hover／click 音效） */
const UI_SELECTOR = 'button, .ink-btn, .pause-click-prompt, select, input[type="checkbox"]';

let installed = false;

/**
 * 經現有事件接駁音效（唔使改技能蓄力、地形、UI 各自嘅程式）：
 * 1) 玩家施法階段 → 儲能音（循環，跟進度升調）＋釋放 whoomp；
 * 2) 地形變形印記（隕石坑、焦灼、溝槽、熔岩地裂）→ 地形打窿聲；
 * 3) 全部按鈕 hover／click → UI 音效（事件委派，一個監聽器搞掂）。
 */
export function installAudioHooks(skills: CastPhaseSource, terrain: TerrainEventSource): void {
  if (installed) return;
  installed = true;

  skills.onCastPhase((kind, phase, progress) => {
    if (kind === 'basic') return;
    const idx = kind === 'ultimate' ? EL_ULT : elementIndex(kind);
    gameAudio.onCastPhase(idx, phase, progress);
  });

  terrain.addListener((ev) => {
    // 半徑換算強度：2 m ≈ 0.4、8 m ≈ 1.2
    const amp = Math.min(1.2, 0.2 + ev.radius * 0.125);
    gameAudio.play('terrainCrater', ev.center, amp, TERRAIN_KIND_INDEX[ev.kind]);
  });

  document.addEventListener('pointerover', (e) => {
    const el = uiTarget(e.target);
    if (!el || el.hasAttribute('disabled')) return;
    // 只喺指標由外面進入按鈕時觸發（喺按鈕內部子元素之間移動唔重複響）
    const from = e.relatedTarget;
    if (from instanceof Node && el.contains(from)) return;
    gameAudio.play('uiHover');
  });
  document.addEventListener('click', (e) => {
    const el = uiTarget(e.target);
    if (!el || el.hasAttribute('disabled')) return;
    gameAudio.play('uiClick');
  });
}

function uiTarget(target: EventTarget | null): Element | null {
  return target instanceof Element ? target.closest(UI_SELECTOR) : null;
}
