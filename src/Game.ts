import { Scene, Vector3 } from 'three';
import { EXPLOSION_PRESETS } from './arena/destruction/types';
import { ArenaLevel } from './arena/ArenaLevel';
import { setupArenaDebugGui, type DebugGuiHandle } from './arena/debugGui';
import { createTuning, type ArenaTuning } from './arena/tuning';
import { CollisionGroups } from './physics/Groups';
import type { GameBus } from './core/Events';
import { Input } from './core/Input';
import type { Settings } from './core/Settings';
import { FIXED_DT, Time } from './core/Time';
import { ThirdPersonCamera } from './gameplay/camera/ThirdPersonCamera';
import { Opponent } from './gameplay/opponent/Opponent';
import { MageAvatar } from './gameplay/player/MageAvatar';
import { PlayerController } from './gameplay/player/PlayerController';
import type { PhysicsWorld } from './physics/PhysicsWorld';
import { Atmosphere } from './render/Atmosphere';
import { LAYER_DETAIL, LAYER_PROP } from './render/Layers';
import { disposeLoaders } from './render/Loaders';
import { QUALITY_LABELS } from './render/Quality';
import { RenderPipeline } from './render/RenderPipeline';
import { DebugPanel } from './ui/DebugPanel';
import { Hud } from './ui/Hud';
import { PauseMenu } from './ui/PauseMenu';
import { TitleScreen } from './ui/TitleScreen';

export type GameState = 'loading' | 'title' | 'playing' | 'paused' | 'bench';
export type FrameHook = (realDt: number) => void;

/**
 * 遊戲總管：持有各系統、主迴圈與狀態切換。
 */
export class Game {
  state: GameState = 'loading';
  readonly scene = new Scene();
  readonly time = new Time();
  readonly tuning: ArenaTuning = createTuning();
  readonly input: Input;
  readonly pipeline: RenderPipeline;
  readonly camera: ThirdPersonCamera;
  readonly atmosphere: Atmosphere;
  readonly level: ArenaLevel;
  readonly player: PlayerController;
  readonly avatar: MageAvatar;
  readonly opponent: Opponent;
  readonly hud: Hud;
  readonly debug: DebugPanel | null;
  readonly pause: PauseMenu;
  readonly title: TitleScreen;
  frameHook: FrameHook | null = null;

  private readonly look = { x: 0, y: 0 };
  private readonly rayOrigin = new Vector3();
  private readonly rayDir = new Vector3();
  private readonly hitPoint = new Vector3();
  private readonly sliceEnd = new Vector3();
  private debugGui: DebugGuiHandle | null = null;
  private titleAngle = 0;
  private physicsDebug = false;
  private frameMsAcc = 0;
  private frameMsMax = 0;
  private frameCount = 0;
  private frameMsAvg = 16.7;
  private frameMsPeak = 16.7;
  private frameWindow = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly ui: HTMLElement,
    private readonly bus: GameBus,
    private readonly settings: Settings,
    readonly physics: PhysicsWorld,
    title: TitleScreen,
    private readonly debugMode: boolean,
  ) {
    this.title = title;
    this.input = new Input(canvas, bus);
    this.input.setClock(() => this.time.realElapsed);
    this.camera = new ThirdPersonCamera(physics);
    this.camera.camera.layers.enable(LAYER_DETAIL);
    this.camera.camera.layers.enable(LAYER_PROP);

    this.pipeline = new RenderPipeline(canvas, this.scene, this.camera.camera);
    this.atmosphere = new Atmosphere(this.scene, this.camera.camera, this.pipeline.renderer);
    this.pipeline.onResize = () => this.atmosphere.updateFrustums();

    this.level = new ArenaLevel(this.scene, physics, this.tuning, this.atmosphere.sunDirection);
    this.avatar = new MageAvatar();
    this.scene.add(this.avatar.root);
    this.opponent = new Opponent(this.level.opponentStart, this.level.playerStart);
    this.scene.add(this.opponent.root);
    this.player = new PlayerController(physics, this.level.playerStart, this.level.playerStartYaw, this.tuning.move);
    physics.bind(this.player.body, this.avatar.root);

    this.hud = new Hud(ui);
    this.debug = debugMode ? new DebugPanel(ui) : null;
    this.pause = new PauseMenu(ui, bus, settings);
    this.wireEvents();
  }

  /** 建立程序化天空、套用畫質、預編譯著色器 */
  async init(progress: (p: number, label: string) => void): Promise<void> {
    progress(0.45, '構築浮空島與載入角色');
    await nextFrame();
    await Promise.all([
      this.avatar.load(this.pipeline.renderer),
      this.opponent.load(this.pipeline.renderer),
    ]);
    disposeLoaders();
    this.atmosphere.initProceduralSky(this.tuning.light, this.tuning.fog);
    this.level.applyTuning(this.tuning, this.atmosphere.sunDirection);
    this.atmosphere.registerScene(this.scene);
    this.applyQuality();
    this.applySettings();

    progress(0.75, '編譯著色器');
    await nextFrame();
    this.physics.step();
    this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
    this.avatar.reset();
    this.camera.reset(this.level.playerStartYaw);

    const r = this.pipeline.renderer;
    if (r.extensions.has('KHR_parallel_shader_compile')) await r.compileAsync(this.scene, this.camera.camera);
    else r.compile(this.scene, this.camera.camera);

    if (this.debugMode && this.debug) {
      this.setupDebugGui(this.debug);
      this.debug.setVisible(true);
    }
    progress(1, '就緒');
    this.state = 'title';
    this.pipeline.setPixelRatioOverride(1.0);
    this.pipeline.renderer.setAnimationLoop(this.frame);
  }

  /** 由「開始遊戲」點擊觸發（使用者手勢內） */
  async startFromTitle(): Promise<void> {
    if (this.state !== 'title') return;
    this.title.hide();
    this.pipeline.setPixelRatioOverride(null);
    this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
    this.avatar.reset();
    this.camera.reset(this.level.playerStartYaw);
    this.enterPlaying();
    const ok = await this.input.requestPointerLock();
    if (!ok) this.enterPause('pointerlock', '請點擊「繼續」以鎖定滑鼠');
  }

  private enterPlaying(): void {
    this.state = 'playing';
    this.pause.close();
    this.hud.setVisible(true);
    this.input.setEnabled(true);
    this.time.resetClock();
    this.pipeline.dynamicRes.reset();
  }

  private enterPause(reason: 'user' | 'pointerlock' | 'blur', hint = ''): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.hud.setVisible(false);
    this.input.setEnabled(false);
    this.input.exitPointerLock();
    this.pause.open(hint);
    this.bus.emit('game:pause', { reason });
  }

  private async resume(): Promise<void> {
    if (this.state !== 'paused') return;
    const ok = await this.input.requestPointerLock();
    if (!ok) {
      this.pause.setHint('瀏覽器暫時拒絕鎖定滑鼠，請稍候一秒再按「繼續」');
      return;
    }
    this.enterPlaying();
    this.bus.emit('game:resume', {});
  }

  private restart(): void {
    this.level.reset();
    this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
    this.avatar.reset();
    this.opponent.reset(this.level.opponentStart, this.level.playerStart);
    this.camera.reset(this.level.playerStartYaw);
    if (this.state === 'paused') void this.resume();
  }

  private toTitle(): void {
    this.state = 'title';
    this.hud.setVisible(false);
    this.input.setEnabled(false);
    this.input.exitPointerLock();
    this.pause.close();
    this.pipeline.setPixelRatioOverride(1.0);
    this.title.show();
  }

  private wireEvents(): void {
    this.input.onDebugToggle = () => {
      if (!this.debug) return;
      const v = this.debug.toggle();
      this.bus.emit('debug:toggle', { visible: v });
    };
    this.input.onPauseKey = () => {
      if (this.state === 'playing') this.enterPause('user');
      else if (this.state === 'paused') void this.resume();
    };
    this.pause.onResume = () => void this.resume();
    this.bus.on('pointerlock:changed', ({ locked }) => {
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
    this.pipeline.applyBloomTuning(this.tuning.bloom);
    this.atmosphere.applyQuality(this.pipeline.preset);
    this.atmosphere.applyLightAndFog(this.tuning.light, this.tuning.fog);
    this.level.applyQuality(this.settings.quality);
    this.level.applyTuning(this.tuning, this.atmosphere.sunDirection);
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

  private readonly frame = (now: number): void => {
    const steps = this.time.begin(now);
    const realDt = this.time.realDelta;
    const simulating = this.state === 'playing' || this.state === 'bench';

    if (simulating) {
      for (let i = 0; i < steps; i++) {
        this.player.fixedUpdate(FIXED_DT, this.input, this.camera.forwardYaw);
        this.physics.step();
        // 跌出浮空島外自動重生回島中央
        if (this.player.position.y < this.level.fallRespawnY) {
          this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
          this.avatar.reset();
        }
      }
    }
    this.physics.interpolate(this.time.alpha);
    this.avatar.update(simulating ? realDt : 0, {
      velocity: this.player.velocity,
      verticalSpeed: this.player.verticalSpeed,
      yaw: this.player.yaw,
      grounded: this.player.grounded,
      dashing: this.player.dashing,
      hovering: this.player.hovering,
    });
    this.opponent.update(realDt);

    if (simulating) {
      this.input.consumeLook(this.look);
      if (this.debugMode) this.handleDebugDestructionInput();
      this.frameHook?.(realDt);
      this.camera.update(realDt, this.look, this.avatar.root.position);
      this.hud.update(
        this.player.stamina,
        this.tuning.move.staminaMax,
        this.player.dashCooldownTimer,
        this.player.hovering,
      );
    } else if (this.state === 'title' || this.state === 'loading') {
      this.updateTitleCamera(realDt);
    }

    this.level.update(realDt, this.time.realElapsed);
    this.atmosphere.update();
    if (this.physicsDebug) this.physics.updateDebug();
    this.pipeline.render(realDt);
    if (simulating) this.pipeline.dynamicRes.update(realDt);
    this.updateDebugStats(realDt);
    this.input.endFrame();
  };

  /** 標題畫面：高空緩緩環繞浮空島，望向島中央與夕陽雲海 */
  private updateTitleCamera(dt: number): void {
    this.titleAngle += dt * 0.08;
    const r = 68;
    const cam = this.camera.camera;
    cam.position.set(Math.sin(this.titleAngle) * r, 24 + Math.sin(this.titleAngle * 1.5) * 3, Math.cos(this.titleAngle) * r);
    cam.lookAt(0, 2, 0);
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
    if (!this.debug || !this.debug.isVisible) return;
    const s = this.pipeline.stats;
    const activeBodies = this.physics.countActiveBodies();
    this.debugGui?.setDynamicBodyCount(activeBodies);
    this.debug.update(realDt, {
      fps: 1000 / this.frameMsAvg,
      frameMsAvg: this.frameMsAvg,
      frameMsMax: this.frameMsPeak,
      drawCalls: s.drawCalls,
      triangles: s.triangles,
      activeBodies,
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

  /** ?debug 測試破壞：左鍵向準星射測試炸彈（使用中爆半徑 4 m），右鍵由主角前方切一條 15 m 直線 slice */
  private handleDebugDestructionInput(): void {
    const force = this.tuning.destruction.explosionForce;
    if (this.input.consumePress('light')) {
      const cam = this.camera.camera;
      cam.getWorldPosition(this.rayOrigin);
      cam.getWorldDirection(this.rayDir);
      const ray = new this.physics.R.Ray(
        { x: this.rayOrigin.x, y: this.rayOrigin.y, z: this.rayOrigin.z },
        { x: this.rayDir.x, y: this.rayDir.y, z: this.rayDir.z },
      );
      const hit = this.physics.world.castRay(ray, 90, true, undefined, CollisionGroups.cameraQuery);
      const dist = hit ? hit.timeOfImpact : 42;
      this.hitPoint.copy(this.rayOrigin).addScaledVector(this.rayDir, dist);
      const n = this.level.destruction.explode(
        this.hitPoint,
        EXPLOSION_PRESETS.medium.radius,
        force,
        EXPLOSION_PRESETS.medium.upward,
      );
      if (n > 0) this.camera.addTrauma(0.32);
    }
    if (this.input.consumePress('heavy')) {
      const cam = this.camera.camera;
      cam.getWorldDirection(this.rayDir);
      this.rayDir.y = 0;
      if (this.rayDir.lengthSq() < 0.001) this.rayDir.set(0, 0, -1);
      else this.rayDir.normalize();
      this.rayOrigin.copy(this.player.position).add(new Vector3(0, 1.2, 0)).addScaledVector(this.rayDir, 1.2);
      this.sliceEnd.copy(this.rayOrigin).addScaledVector(this.rayDir, 15);
      const n = this.level.destruction.slice(this.rayOrigin, this.sliceEnd, 2.4, force * 0.9);
      if (n > 0) this.camera.addTrauma(0.38);
    }
  }

  private setupDebugGui(panel: DebugPanel): void {
    this.debugGui = setupArenaDebugGui(panel.gui, this.tuning, this.settings, {
      onQualityChange: (v) => {
        this.settings.quality = v;
        this.bus.emit('settings:changed', { settings: this.settings, key: 'quality' });
      },
      onDynamicResChange: (v) => {
        this.settings.dynamicResolution = v;
        this.bus.emit('settings:changed', { settings: this.settings, key: 'dynamicResolution' });
      },
      onPhysicsWireframeChange: (v) => {
        this.physicsDebug = v;
        this.physics.setDebugVisible(this.scene, v);
      },
      onTimeScaleChange: (v) => {
        this.time.timeScale = v;
      },
      onLightOrFogChange: () => {
        this.atmosphere.applyLightAndFog(this.tuning.light, this.tuning.fog);
        this.level.applyTuning(this.tuning, this.atmosphere.sunDirection);
      },
      onBloomChange: () => this.pipeline.applyBloomTuning(this.tuning.bloom),
      onCloudsChange: () => this.level.applyTuning(this.tuning, this.atmosphere.sunDirection),
      onTestShake: () => this.camera.addTrauma(0.6),
      onResetBuildings: () => this.level.destruction.reset(),
    });
  }

  enterBench(): void {
    this.title.hide();
    this.pipeline.setPixelRatioOverride(null);
    this.state = 'bench';
    this.input.setEnabled(false);
    this.time.resetClock();
  }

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
