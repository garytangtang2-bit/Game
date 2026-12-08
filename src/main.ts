import './ui/hud.css';
import { Bench } from './core/Bench';
import { createBus } from './core/Events';
import { startKeyartShot } from './core/KeyartShot';
import { isSafari } from './core/Platform';
import { loadSettings } from './core/Settings';
import { Game } from './Game';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { installAtmosphereShaders } from './render/Atmosphere';
import { showToast } from './ui/Toast';
import { TitleScreen } from './ui/TitleScreen';

declare global {
  interface Window {
    __game?: Game;
  }
}

/**
 * 進入點：
 *  1. 安裝全域 shader chunk（霧）—— 必須在任何材質編譯前
 *  2. 初始化 Rapier（WASM）
 *  3. 建立遊戲、建置場景、預編譯 shader
 *  4. 顯示開始按鈕；?bench 則直接進入基準測試
 */
async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  const ui = document.querySelector<HTMLDivElement>('#ui');
  if (!canvas || !ui) throw new Error('找不到 #game 或 #ui');

  const params = new URLSearchParams(location.search);
  const bench = params.has('bench');
  const settings = loadSettings();
  const q = params.get('q');
  if (q === 'low' || q === 'medium' || q === 'high') settings.quality = q;

  installAtmosphereShaders();
  const bus = createBus();
  const title = new TitleScreen(ui);
  title.setProgress(0.05, '初始化物理引擎');

  const physics = await PhysicsWorld.create();
  title.setProgress(0.25, '建立渲染器');

  const debugMode = params.has('debug');
  const shot = params.get('shot');
  // 除錯或截圖模式啟用 preserveDrawingBuffer，供 debugSampleColor / toDataURL 量度使用
  const preserveBuffer = debugMode || shot !== null || params.get('preserveBuffer') === '1';
  const game = new Game(canvas, ui, bus, settings, physics, title, debugMode, preserveBuffer);
  // 自動化測試／除錯／截圖用：把遊戲實例掛到 window.__game（提供 debugSampleColor 等工具）
  if (debugMode || shot !== null) window.__game = game;
  await game.init((p, label) => title.setProgress(p, label));

  if (shot === 'keyart') {
    startKeyartShot(game);
    return;
  }

  if (bench) {
    const b = new Bench(game, {
      duration: Number(params.get('t') ?? 40) || 40,
      warmup: 3,
      dynamicResolution: params.get('dr') === '1',
    });
    b.start();
    return;
  }

  title.setReady();
  title.onStart = () => void game.startFromTitle();
  if (isSafari()) {
    showToast(ui, '你正在使用 Safari。本作可以正常遊玩，但 Chrome 的效能與 Pointer Lock 體驗較佳，建議改用 Chrome。');
  }
}

boot().catch((err: unknown) => {
  console.error(err);
  const msg = err instanceof Error ? err.message : String(err);
  const ui = document.querySelector('#ui');
  if (ui) ui.textContent = `載入失敗：${msg}`;
});
