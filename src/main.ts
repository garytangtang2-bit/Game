import './ui/hud.css';
import { Bench } from './core/Bench';
import { bootMark } from './core/BootTiming';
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

  bootMark('JS 開始執行');
  // 測試用：?coldcache 喺每個 shader 尾加隨機註解，令 Chrome 磁碟 shader cache 失效，模擬第一次開網頁
  if (new URLSearchParams(location.search).has('coldcache')) {
    const nonce = Math.random().toString(36).slice(2);
    const orig = WebGL2RenderingContext.prototype.shaderSource;
    WebGL2RenderingContext.prototype.shaderSource = function (this: WebGL2RenderingContext, sh: WebGLShader, src: string): void {
      orig.call(this, sh, `${src}
// coldcache ${nonce}`);
    };
  }
  installAtmosphereShaders();
  const bus = createBus();
  const title = new TitleScreen(ui);
  title.setProgress(0.05, '初始化物理引擎');

  const physics = await PhysicsWorld.create();
  bootMark('Rapier 初始化');
  title.setProgress(0.25, '建立渲染器');

  const debugMode = params.has('debug');
  const shot = params.get('shot');
  // 除錯或截圖模式啟用 preserveDrawingBuffer，供 debugSampleColor / toDataURL 量度使用
  const preserveBuffer = debugMode || shot !== null || params.get('preserveBuffer') === '1';
  const game = new Game(canvas, ui, bus, settings, physics, title, debugMode, preserveBuffer);
  // 除錯／覆核用：掛載 window.__game（提供 debugSkillDemo、debugSampleColor 等驗證工具）
  window.__game = game;
  // ?perfprobe：喺玩家部機自動量效能瓶頸（Gary 12-11 MacBook Air 甩機）
  if (params.has('perfprobe')) game.startPerfProbe();
  bootMark('建立 Game（場景建置）');
  await game.init((p, label) => title.setProgress(p, label));

  if (shot === 'keyart') {
    startKeyartShot(game);
    return;
  }

  if (bench) {
    // 基準測試要量正常遊玩效能，先等背景預熱完成，避免第一次施法嘅編譯計入
    await game.warmupDeferred(() => undefined);
    const b = new Bench(game, {
      duration: Number(params.get('t') ?? 40) || 40,
      warmup: 3,
      dynamicResolution: params.get('dr') === '1',
    });
    b.start();
    return;
  }

  // 標題畫面已經出咗；特效喺背景預熱，完成先俾撳開始（掣上顯示準備進度）
  title.onStart = () => void game.startFromTitle();
  title.setPreparing(0);
  await game.warmupDeferred((p) => title.setPreparing(p));
  title.setReady();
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
