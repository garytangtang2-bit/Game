import { Scene, TextureLoader } from 'three';
import type { GameBus } from './core/Events';
import { Input } from './core/Input';
import { damp } from './core/MathUtil';
import type { Settings } from './core/Settings';
import { FIXED_DT, Time } from './core/Time';
import { ThirdPersonCamera } from './gameplay/camera/ThirdPersonCamera';
import { LAYER_DETAIL, LAYER_PROP } from './render/Layers';
import { PlaceholderAvatar } from './gameplay/player/PlaceholderAvatar';
import { PlayerController } from './gameplay/player/PlayerController';
import type { PhysicsWorld } from './physics/PhysicsWorld';
import { Atmosphere } from './render/Atmosphere';
import { QUALITY_LABELS } from './render/Quality';
import { RenderPipeline } from './render/RenderPipeline';
import sky from './data/sky.json';
import { DebugPanel } from './ui/DebugPanel';
import { PauseMenu } from './ui/PauseMenu';
import { TitleScreen } from './ui/TitleScreen';
import { JiangnanLevel } from './world/JiangnanLevel';
import { windUniforms } from './world/Wind';

export type GameState = 'loading' | 'title' | 'playing' | 'paused' | 'bench';

/** 一幀的固定步長回呼（基準測試等外部系統掛勾用） */
export type FrameHook = (realDt: number) => void;

/**
 * 遊戲總管：持有各系統、主迴圈與狀態切換。
 *
 * 每幀順序：
 *  1. Time.begin → 算出本幀要跑幾個固定步（0–3）
 *  2. 固定步：玩家控制 → 物理 step（1/60）
 *  3. 物理插值（alpha）→ 顯示物件位置
 *  4. 鏡頭（用真實時間，打擊停頓時鏡頭仍可震動）
 *  5. CSM 更新 → 後處理渲染
 *  6. 動態解析度、除錯統計、輸入緩衝清理
 */
export class Game {
  state: GameState = 'loading';
  readonly scene = new Scene();
  readonly time = new Time();
  readonly input: Input;
  readonly pipeline: RenderPipeline;
  readonly camera: ThirdPersonCamera;
  readonly atmosphere: Atmosphere;
  readonly level: JiangnanLevel;
  readonly player: PlayerController;
  readonly avatar: PlaceholderAvatar;
  readonly debug: DebugPanel;
  readonly pause: PauseMenu;
  readonly title: TitleScreen;
  frameHook: FrameHook | null = null;

  private readonly look = { x: 0, y: 0 };
  private titleAngle = 0;
  private physicsDebug = false;
  /** 除錯統計用的幀時間樣本 */
  private frameMsAcc = 0;
  private frameMsMax = 0;
  private frameCount = 0;
  private frameMsAvg = 16.7;
  private frameMsPeak = 16.7;
  private frameWindow = 0;
  private bobPhase = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly ui: HTMLElement,
    private readonly bus: GameBus,
    private readonly settings: Settings,
    readonly physics: PhysicsWorld,
    title: TitleScreen,
  ) {
    this.title = title;
    this.input = new Input(canvas, bus);
    this.input.setClock(() => this.time.realElapsed);
    this.camera = new ThirdPersonCamera(physics);
    // 主相機：共用圖層 + 精細建築 + 道具（低模版與陰影投影體只給反射、陰影相機）
    this.camera.camera.layers.enable(LAYER_DETAIL);
    this.camera.camera.layers.enable(LAYER_PROP);
    this.pipeline = new RenderPipeline(canvas, this.scene, this.camera.camera);
    this.atmosphere = new Atmosphere(this.scene, this.camera.camera, this.pipeline.renderer);
    this.pipeline.onResize = () => {
      this.atmosphere.updateFrustums();
      this.level.water?.setSize(this.pipeline.stats.width, this.pipeline.stats.height);
    };

    this.level = new JiangnanLevel(this.scene, physics);
    this.avatar = new PlaceholderAvatar();
    this.scene.add(this.avatar.root);
    this.player = new PlayerController(physics, this.level.playerStart, this.level.playerStartYaw);
    physics.bind(this.player.body, this.avatar.root);

    this.debug = new DebugPanel(ui);
    this.pause = new PauseMenu(ui, bus, settings);
    this.wireEvents();
  }

  /** 載入貼圖、建置場景並預先編譯 shader（避免首次出現物件時卡頓） */
  async init(progress: (p: number, label: string) => void): Promise<void> {
    progress(0.3, '載入貼圖');
    const renderer = this.pipeline.renderer;
    const [skyTex] = await Promise.all([
      new TextureLoader().loadAsync(`./assets/sky/${sky.background}`),
      this.level.load(renderer, this.pipeline.preset.anisotropy, this.atmosphere.sunDirection, this.atmosphere.sunColor, (p) => progress(0.3 + p * 0.3, '載入貼圖')),
    ]);
    progress(0.62, '暮色天光');
    await nextFrame();
    this.atmosphere.setSkyTexture(skyTex);
    progress(0.66, '構築水鄉');
    await nextFrame();
    this.level.build(this.atmosphere.horizonColor());
    this.atmosphere.registerScene(this.scene);
    this.applyQuality();
    this.applySettings();
    progress(0.8, '編譯著色器');
    await nextFrame();
    this.physics.step(); // 讓碰撞資料結構就緒（鏡頭查詢需要）
    this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
    this.camera.reset(this.level.playerStartYaw);
    // 支援平行編譯時用 compileAsync（不阻塞主執行緒），否則同步編譯
    const r = this.pipeline.renderer;
    if (r.extensions.has('KHR_parallel_shader_compile')) await r.compileAsync(this.scene, this.camera.camera);
    else r.compile(this.scene, this.camera.camera);
    this.setupDebugGui();
    progress(1, '就緒');
    this.state = 'title';
    this.pipeline.setPixelRatioOverride(1.0);
    this.pipeline.renderer.setAnimationLoop(this.frame);
  }

  // ───────────────────────── 狀態切換 ─────────────────────────

  /** 由「開始遊戲」點擊觸發（使用者手勢內） */
  async startFromTitle(): Promise<void> {
    if (this.state !== 'title') return;
    this.title.hide();
    this.pipeline.setPixelRatioOverride(null);
    this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
    this.camera.reset(this.level.playerStartYaw);
    this.enterPlaying();
    const ok = await this.input.requestPointerLock();
    if (!ok) this.enterPause('pointerlock', '請點擊「繼續」以鎖定滑鼠');
  }

  private enterPlaying(): void {
    this.state = 'playing';
    this.pause.close();
    this.input.setEnabled(true);
    this.time.resetClock();
    this.pipeline.dynamicRes.reset();
  }

  private enterPause(reason: 'user' | 'pointerlock' | 'blur', hint = ''): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.setEnabled(false);
    this.input.exitPointerLock();
    this.pause.open(hint);
    this.bus.emit('game:pause', { reason });
  }

  private async resume(): Promise<void> {
    if (this.state !== 'paused') return;
    const ok = await this.input.requestPointerLock();
    if (!ok) {
      // Chrome 在 Esc 解鎖後約 1 秒內拒絕重新鎖定
      this.pause.setHint('瀏覽器暫時拒絕鎖定滑鼠，請稍候一秒再按「繼續」');
      return;
    }
    this.enterPlaying();
    this.bus.emit('game:resume', {});
  }

  private restart(): void {
    this.level.reset();
    this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
    this.camera.reset(this.level.playerStartYaw);
    if (this.state === 'paused') void this.resume();
  }

  private toTitle(): void {
    this.state = 'title';
    this.input.setEnabled(false);
    this.input.exitPointerLock();
    this.pause.close();
    this.pipeline.setPixelRatioOverride(1.0);
    this.title.show();
  }

  private wireEvents(): void {
    this.input.onDebugToggle = () => {
      const v = this.debug.toggle();
      this.bus.emit('debug:toggle', { visible: v });
    };
    this.input.onPauseKey = () => {
      if (this.state === 'playing') this.enterPause('user');
      else if (this.state === 'paused') void this.resume();
    };
    this.pause.onResume = () => void this.resume();
    this.bus.on('pointerlock:changed', ({ locked }) => {
      // 瀏覽器的 Esc 解除鎖定 → 自動打開暫停選單
      if (!locked && this.state === 'playing') this.enterPause('pointerlock');
    });
    this.bus.on('game:restart', () => this.restart());
    this.bus.on('game:toTitle', () => this.toTitle());
    this.bus.on('camera:shake', ({ trauma }) => this.camera.addTrauma(trauma));
    this.bus.on('settings:changed', ({ key }) => {
      if (key === 'quality') this.applyQuality();
      else this.applySettings();
    });
  }

  private applyQuality(): void {
    this.pipeline.applyQuality(this.settings.quality);
    this.atmosphere.applyQuality(this.pipeline.preset);
    this.atmosphere.updateFrustums();
    this.level.applyQuality(this.pipeline.preset.waterReflection, this.pipeline.stats.width, this.pipeline.stats.height);
    this.bus.emit('quality:applied', { level: this.settings.quality });
  }

  private applySettings(): void {
    this.camera.sensitivity = this.settings.sensitivity;
    this.camera.invertY = this.settings.invertY;
    this.camera.shakeScale = this.settings.cameraShake;
    const dr = this.pipeline.dynamicRes;
    dr.enabled = this.settings.dynamicResolution;
    if (!dr.enabled && dr.scale !== 1) dr.reset();
  }

  // ───────────────────────── 主迴圈 ─────────────────────────

  private readonly frame = (now: number): void => {
    const steps = this.time.begin(now);
    const realDt = this.time.realDelta;
    const simulating = this.state === 'playing' || this.state === 'bench';

    if (simulating) {
      for (let i = 0; i < steps; i++) {
        this.player.fixedUpdate(FIXED_DT, this.input, this.camera.forwardYaw);
        this.physics.step();
      }
    }
    this.physics.interpolate(this.time.alpha);
    this.updateAvatarFeel(realDt);

    if (simulating) {
      this.input.consumeLook(this.look);
      this.frameHook?.(realDt);
      this.camera.update(realDt, this.look, this.avatar.root.position);
    } else if (this.state === 'title' || this.state === 'loading') {
      this.updateTitleCamera(realDt);
    }

    windUniforms.uTime.value = this.time.realElapsed;
    this.atmosphere.update();
    if (this.physicsDebug) this.physics.updateDebug();
    this.pipeline.render(realDt);
    if (simulating) this.pipeline.dynamicRes.update(realDt);
    this.updateDebugStats(realDt);
    this.input.endFrame();
  };

  /** 佔位角色的手感表現：依速度前傾、跑步起伏（正式模型改由動畫負責） */
  private updateAvatarFeel(dt: number): void {
    const speed = this.player.horizontalSpeed;
    const lean = Math.min(1, speed / 8.4) * 0.12;
    const b = this.avatar.body;
    b.rotation.x += (-lean - b.rotation.x) * damp(10, dt);
    this.bobPhase += dt * speed * 2.2;
    b.position.y = speed > 0.3 ? Math.abs(Math.sin(this.bobPhase)) * 0.035 : b.position.y * (1 - damp(12, dt));
  }

  /** 標題畫面：鏡頭懸在運河上方緩緩飄移，望向石拱橋與暮色（只在水面上方移動，不會穿進房屋） */
  private updateTitleCamera(dt: number): void {
    this.titleAngle += dt;
    const t = this.titleAngle;
    const cam = this.camera.camera;
    cam.position.set(-20 + Math.sin(t * 0.05) * 2.2, 3.2 + Math.sin(t * 0.07) * 0.6, 12 + Math.sin(t * 0.035) * 5);
    cam.lookAt(-20 + Math.sin(t * 0.03) * 3, 2.6, -40);
  }

  private updateDebugStats(realDt: number): void {
    const ms = realDt * 1000;
    this.frameMsAcc += ms;
    this.frameMsMax = Math.max(this.frameMsMax, ms);
    this.frameCount++;
    this.frameWindow += realDt;
    if (this.frameWindow >= 0.5) {
      this.frameMsAvg = this.frameMsAcc / this.frameCount;
      this.frameMsPeak = this.frameMsMax;
      this.frameMsAcc = 0;
      this.frameMsMax = 0;
      this.frameCount = 0;
      this.frameWindow = 0;
    }
    if (!this.debug.isVisible) return;
    const s = this.pipeline.stats;
    this.debug.update(realDt, {
      fps: 1000 / this.frameMsAvg,
      frameMsAvg: this.frameMsAvg,
      frameMsMax: this.frameMsPeak,
      drawCalls: s.drawCalls,
      triangles: s.triangles,
      activeBodies: this.physics.countActiveBodies(),
      totalBodies: this.physics.bodyCount,
      geometries: s.geometries,
      textures: s.textures,
      width: s.width,
      height: s.height,
      pixelRatio: s.pixelRatio,
      renderScale: s.renderScale,
      quality: QUALITY_LABELS[this.pipeline.level],
    });
  }

  private setupDebugGui(): void {
    const gui = this.debug.gui;
    const params = {
      quality: this.settings.quality,
      dynamicResolution: this.settings.dynamicResolution,
      physicsWireframe: false,
      wind: 1,
      shake: () => this.camera.addTrauma(0.6),
      timeScale: 1,
    };
    gui.add(params, 'quality', { 低: 'low', 中: 'medium', 高: 'high' }).name('畫質').onChange((v: Settings['quality']) => {
      this.settings.quality = v;
      this.bus.emit('settings:changed', { settings: this.settings, key: 'quality' });
    });
    gui.add(params, 'dynamicResolution').name('動態解析度').onChange((v: boolean) => {
      this.settings.dynamicResolution = v;
      this.bus.emit('settings:changed', { settings: this.settings, key: 'dynamicResolution' });
    });
    gui.add(params, 'physicsWireframe').name('物理碰撞線框').onChange((v: boolean) => {
      this.physicsDebug = v;
      this.physics.setDebugVisible(this.scene, v);
    });
    gui.add(params, 'wind', 0, 3, 0.05).name('風力').onChange((v: number) => {
      windUniforms.uWindStrength.value = v;
    });
    gui.add(params, 'timeScale', 0.1, 1, 0.05).name('時間倍率').onChange((v: number) => {
      this.time.timeScale = v;
    });
    gui.add(params, 'shake').name('測試鏡頭震動');
  }

  /** 基準測試模式：跳過標題，由腳本驅動 */
  enterBench(): void {
    this.title.hide();
    this.pipeline.setPixelRatioOverride(null);
    this.state = 'bench';
    this.input.setEnabled(false);
    this.time.resetClock();
  }

  /** 基準測試時暫時覆蓋動態解析度（不寫入玩家設定） */
  settingsOverrideDynamicRes(enabled: boolean): void {
    this.pipeline.dynamicRes.enabled = enabled;
    if (!enabled) this.pipeline.dynamicRes.reset();
  }

  get uiRoot(): HTMLElement {
    return this.ui;
  }
}

function nextFrame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => r()));
}
