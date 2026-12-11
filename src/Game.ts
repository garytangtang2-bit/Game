import { deflectables } from './gameplay/combat/Deflectables';
import { bootMark, bootReport } from './core/BootTiming';
import { Euler, HalfFloatType, InstancedMesh, Matrix4, Scene, Vector3, WebGLRenderTarget, type Object3D } from 'three';
import { ArenaLevel } from './arena/ArenaLevel';
import {
  collectBuildingSurfaceReport, type BuildingSurfaceDebugReport,
} from './arena/destruction/BuildingSurfaceDebug';
import { gameAudio, installAudioHooks, type AudioDebugReport } from './audio';
import {
  runGroundDebugReport, runGroundSurfaceDebug,
  type GroundDebugReport, type GroundSurfaceDebugReport,
} from './arena/ground/GroundDebugReport';
import { sampleIslandHeight } from './arena/islandGeo';
import type { SetpieceCameraStop, SetpieceDebugReport } from './arena/setpieces/types';
import { runShaderCheck } from './arena/sky/ShaderCheck';
import { setupArenaDebugGui, type DebugGuiHandle } from './arena/debugGui';
import { createTuning, type ArenaTuning } from './arena/tuning';
import type { GameBus } from './core/Events';
import { Input } from './core/Input';
import { collectPerfDebugReport, type PerfDebugReport } from './core/PerfDebug';
import type { Settings } from './core/Settings';
import { FIXED_DT, Time } from './core/Time';
import { IntroSequence } from './gameplay/camera/IntroCamera';
import { PhotoCamera } from './gameplay/camera/PhotoCamera';
import { ThirdPersonCamera } from './gameplay/camera/ThirdPersonCamera';
import { PlayerFeel, type PlayerFeelReport } from './gameplay/player/PlayerFeel';
import { MatchDirector, type MatchStats } from './gameplay/MatchDirector';
import { ULT_CAM_SHOTS, UltCinematicCamera } from './gameplay/camera/UltCinematicCamera';
import {
  measureBossGlowRatio, runBossFirstUseTest, StoneGolemBoss,
  type BossDebugAction, type BossFirstUseReport, type FirstUseProgramsReport,
} from './gameplay/boss';
import { LightCountMonitor, type LightCountReport } from './gameplay/boss/BossFirstUseDebug';
import { COMBAT_CONST, type CombatSkillKind, type CombatTarget, type DamageEvent } from './gameplay/combat/types';
import { runDebugCastPoses, type CastPosesDebugReport } from './gameplay/player/CastPoseDebugRunner';
import { runDebugClipTest, type ClipTestReport } from './gameplay/player/ClipTestRunner';
import { MageAvatar } from './gameplay/player/MageAvatar';
import { PlayerController } from './gameplay/player/PlayerController';
import type { PhysicsWorld } from './physics/PhysicsWorld';
import { Atmosphere } from './render/Atmosphere';
import { LAYER_DETAIL, LAYER_PROP } from './render/Layers';
import { disposeLoaders } from './render/Loaders';
import { QUALITY_LABELS } from './render/Quality';
import { ZeroScaleCull } from './render/ZeroScaleCull';
import { PerfProbe } from './core/PerfProbe';
import { RenderPipeline } from './render/RenderPipeline';
import { UltSkyShift } from './render/UltSkyShift';
import { bindChargeDebugGui, getChargeDuration } from './skills/ChargeTuning';
import { SkillManager, type CastChargeKind, type DebugChargeResult } from './skills/SkillManager';
import {
  ULT_SKY_FADE_SEC, ULT_WINDUP_SEC, ULT_WORLD_SLOW, UltCinematicDirector,
} from './skills/UltCinematicDirector';
import { ULT_RELEASE_TO_FINALE_SEC } from './skills/UltimatePillarSkill';
import type { ElementId } from './skills/types';
import { CinematicBars } from './ui/CinematicBars';
import { DamageNumbers } from './ui/DamageNumbers';
import { DebugPanel } from './ui/DebugPanel';
import { EnemyMarker } from './ui/EnemyMarker';
import { HelpOverlay } from './ui/HelpOverlay';
import { Hud } from './ui/Hud';
import { MatchOverlay } from './ui/MatchOverlay';
import { StoryDialogue } from './ui/StoryDialogue';
import { ImpactRuneRing, ImpactWashOverlay } from './ui/ImpactRuneRing';
import type { ImpactStyleId } from './vfx/impactStyles';
import { ENDING_SCRIPT, INTRO_SCRIPT } from './story/storyScripts';
import { PauseMenu } from './ui/PauseMenu';
import { SpeedLines } from './ui/SpeedLines';
import { TitleScreen } from './ui/TitleScreen';
import { UiState, type AimTargetKind, type ScreenPoint } from './ui/UiState';
import { BossVfx } from './vfx/BossVfx';
import type { VfxHandle } from './vfx/types';
import { resolveVfxId, VFX_IDS, VFX_LIBRARY } from './vfx/VfxLibrary';
import { UltChargeShow } from './vfx/UltChargeShow';
import { VfxManager } from './vfx/VfxManager';

export type GameState = 'loading' | 'title' | 'intro' | 'playing' | 'paused' | 'photo' | 'ended' | 'bench';
/** 展示模式介面顯示階段：預設只留提示 → 全隱藏 → 全顯示（含戰鬥 HUD 與傷害數字） */
type PhotoHudMode = 'hint-only' | 'all-hidden' | 'all-visible';
export type FrameHook = (realDt: number) => void;

export interface SkillDemoResult {
  skill: CombatSkillKind;
  hit: boolean;
  hitCount: number;
  totalDamage: number;
  hpBefore: number;
  hpAfter: number;
  aimLocked: boolean;
  distance: number;
}

interface SkillDemoWatch {
  skill: CombatSkillKind | 'basic';
  mode: 'basic' | 'skill' | 'demo';
  element: CombatSkillKind;
  aimTarget: AimTargetKind;
  hpBefore: number;
  hitCount: number;
  totalDamage: number;
  bricksBroken: number;
  aimLocked: boolean;
  distance: number;
  remainingSec: number;
  resolve: (res: SkillDemoResult | DebugFireResult) => void;
}

export interface DebugAimResult {
  yaw: number;
  pitch: number;
  aimTarget: AimTargetKind;
  distance: number;
  point: { x: number; y: number; z: number };
}

export interface DebugFireResult {
  mode: 'basic' | 'skill';
  element: ElementId;
  fired: boolean;
  aimTarget: AimTargetKind;
  distance: number;
  hit: boolean;
  hitCount: number;
  totalDamage: number;
  bricksBroken: number;
  hpBefore: number;
  hpAfter: number;
}

export interface DebugHitTestResult {
  shots: number;
  hits: number;
  hitRate: number;
  avgSpeed: number;
  peakSpeed: number;
  passed: boolean;
}

export interface ColorSampleResult {
  r: number;
  g: number;
  b: number;
  a: number;
  hex: string;
  samples: number;
  method: 'readPixels' | 'canvas2d';
  preserveDrawingBuffer: boolean;
  /** 除錯備援：若無法直接 readPixels，可由此 dataURL 核對原圖 */
  dataUrl?: string;
}

export interface StoneSampleRegion {
  rect: { x: number; y: number; w: number; h: number };
  color: ColorSampleResult;
}

export interface StoneRockLibSample extends StoneSampleRegion {
  worldPos?: { x: number; y: number; z: number };
  distance?: number;
  aimed?: boolean;
}

export interface StoneDebugReport {
  playerPos: { x: number; y: number; z: number };
  camera: { yaw: number; pitch: number };
  viewport: { w: number; h: number };
  towerShadow: StoneSampleRegion;
  rock: StoneSampleRegion;
  rockLib: StoneRockLibSample;
  ground: StoneSampleRegion;
}

export interface CloudDebugReport {
  camera: { pos: { x: number; y: number; z: number }; lookAt: { x: number; y: number; z: number } };
  viewport: { w: number; h: number };
  quality: string;
  cloudDrawCalls: number;
  totalDrawCalls: number;
  shaderFailures: number;
  cloudAverage: ColorSampleResult;
  regions: {
    sunlitCloud: StoneSampleRegion;
    shadowCloud: StoneSampleRegion;
    islandMist: StoneSampleRegion;
    lowerSea: StoneSampleRegion;
  };
}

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
  /** S2 展示模式自由鏡頭 */
  readonly photoCamera = new PhotoCamera();
  readonly atmosphere: Atmosphere;
  readonly level: ArenaLevel;
  readonly ultSkyShift: UltSkyShift;
  readonly ultChargeShow: UltChargeShow;
  /** T14c 大招前搖演出總導（世界慢動作、鎖控制、預設運鏡、黑邊、天地變色時間線） */
  readonly ultCinematic: UltCinematicDirector;
  readonly player: PlayerController;
  readonly avatar: MageAvatar;
  readonly opponent: StoneGolemBoss;
  readonly vfx: VfxManager;
  readonly bossVfx: BossVfx;
  readonly skills: SkillManager;
  readonly hud: Hud;
  readonly enemyMarker: EnemyMarker;
  readonly helpOverlay: HelpOverlay;
  readonly speedLines: SpeedLines;
  /** 唯讀 UI 狀態與命中事件匯流排（供 UI agent 直接讀取與訂閱 onHit） */
  readonly uiState = new UiState();
  readonly damageNumbers: DamageNumbers;
  readonly matchOverlay: MatchOverlay;
  /** 開場／結局劇情對白（Gary 2026-12-11）；網址加 ?nostory 可略過（除錯腳本用） */
  readonly story: StoryDialogue;
  private readonly skipStory = new URLSearchParams(location.search).has('nostory');
  /** Boss 係咪已被喚醒：開局企定唔郁，主角第一下打中先開始行動（Gary 2026-12-11） */
  private bossAwake = false;
  /** 開場劇情播緊（防止重複觸發開始） */
  private storyStarting = false;
  /** 衝擊幀金色符文魔法陣覆蓋層 */
  private readonly impactRuneRing: ImpactRuneRing;
  private readonly impactWash: ImpactWashOverlay;
  /** 上次非大招衝擊幀觸發時間（performance.now 毫秒）：技能多段命中唔會每段都閃 */
  private lastImpactStyleMs = -1e9;
  readonly debug: DebugPanel | null;
  readonly pause: PauseMenu;
  readonly title: TitleScreen;
  frameHook: FrameHook | null = null;

  private playerHp: number = COMBAT_CONST.maxHp;
  private readonly playerMaxHp: number = COMBAT_CONST.maxHp;
  private ultCharge = 0;
  private readonly intro = new IntroSequence();
  private goBannerTimer = 0;
  private endDelayTimer = -1;
  /** A4：轉階段慢動作、最後一擊環繞鏡頭、戰績評級 */
  private readonly director: MatchDirector;
  private pendingStats: MatchStats | null = null;
  private readonly tmpFinisherCenter = new Vector3();
  private readonly tmpGuardFwd = new Vector3();
  private pendingVictory = false;
  private readonly screenFlashEl: HTMLDivElement;
  /** S2 展示模式角落操作提示與目前 HUD 顯示階段 */
  private readonly photoHintEl: HTMLDivElement;
  private photoHudMode: PhotoHudMode = 'hint-only';
  private screenFlashAlpha = 0;
  private screenFlashPeak = 0;
  private screenFlashAge = 0;
  private screenFlashDuration = 0.14;
  private readonly look = { x: 0, y: 0 };
  private readonly tmpCamLook = new Vector3();
  private readonly tmpProj = new Vector3();
  /** R8-3：技能傷害數字錨點（Boss 胸口） */
  private readonly tmpDmgNumPos = new Vector3();
  private readonly tmpCorePos = new Vector3();
  private readonly bossStartPos = new Vector3();
  private debugFallbackActive = false;
  private readonly canvasEl: HTMLCanvasElement;
  private debugGui: DebugGuiHandle | null = null;
  private titleAngle = 0;
  private physicsDebug = false;
  private frameMsAcc = 0;
  private frameMsMax = 0;
  private frameCount = 0;
  private frameMsAvg = 16.7;
  private frameMsPeak = 16.7;
  private frameWindow = 0;
  /** T13b 主角手感（受擊擊退／無敵幀／閃避殘影／紅邊／落地塵） */
  private readonly playerFeel: PlayerFeel;
  private skillDemoWatch: SkillDemoWatch | null = null;
  private lastFirstUsePrograms: FirstUseProgramsReport | null = null;
  private setpieceCamStop: SetpieceCameraStop | null = null;
  private readonly lightMonitor = new LightCountMonitor();
  private readonly cinematicBars: CinematicBars;
  private readonly tmpUltFocus = new Vector3();
  private readonly tmpUltFace = new Vector3();
  /** 飛行瞬移風刃：上一幀係咪瞬移緊、風刃朝向 */
  private wasBlinking = false;
  private readonly tmpBlinkRot = new Euler();
  private readonly tmpUltTarget = new Vector3();
  /** 閒置特效剔除（Gary 12-11：Mac 甩機；閒置特效佔每格 57% draw call） */
  readonly idleCull = new ZeroScaleCull();
  private idleCullRoots: Object3D[] | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly ui: HTMLElement,
    private readonly bus: GameBus,
    private readonly settings: Settings,
    readonly physics: PhysicsWorld,
    title: TitleScreen,
    private readonly debugMode: boolean,
    preserveDrawingBuffer = debugMode,
  ) {
    this.canvasEl = canvas;
    this.title = title;
    this.input = new Input(canvas, bus);
    this.input.setClock(() => this.time.realElapsed);
    this.camera = new ThirdPersonCamera(physics);
    this.camera.syncDefaultTuning(this.tuning.camera);
    this.camera.camera.layers.enable(LAYER_DETAIL);
    this.camera.camera.layers.enable(LAYER_PROP);

    this.pipeline = new RenderPipeline(canvas, this.scene, this.camera.camera, preserveDrawingBuffer);
    this.atmosphere = new Atmosphere(this.scene, this.camera.camera, this.pipeline.renderer);
    this.pipeline.onResize = () => this.atmosphere.updateFrustums();

    // 關卡雲海、草地透光與遠景剪影維持對準天空太陽 sunDiscDirection，與主光分離
    this.level = new ArenaLevel(this.scene, physics, this.tuning, this.atmosphere.sunDiscDirection);
    this.ultSkyShift = new UltSkyShift({
      atmosphere: this.atmosphere,
      cloudSea: this.level.cloudSea,
      distantTargets: [this.level.terrain, this.level.setpieces],
    });
    this.ultChargeShow = new UltChargeShow();
    this.scene.add(this.ultChargeShow.group);
    this.avatar = new MageAvatar(physics);
    this.scene.add(this.avatar.root, this.avatar.trailPool.mesh);
    this.player = new PlayerController(physics, this.level.playerStart, this.level.playerStartYaw, this.tuning.move);
    physics.bind(this.player.body, this.avatar.root);
    // 起飛風壓波紋與細塵＋降落屈膝緩衝（使用 00GameDevs 現有 presets/shockwave 與 smoke-puff）
    this.player.onFlightEnter(() => {
      this.vfx.spawn('presets/shockwave', { position: this.player.position, size: 0.78, color: '#e6f4ff' });
      this.vfx.spawn('presets/smoke-puff', { position: this.player.position, size: 0.56, color: '#d8d2c8' });
    });
    this.player.onFlightExit(() => {
      this.avatar.triggerLandingCushion(1.05);
      this.vfx.spawn('presets/smoke-puff', { position: this.player.position, size: 0.42, color: '#cfc7be' });
    });
    this.vfx = new VfxManager(settings.quality);
    this.bossVfx = new BossVfx(this.vfx);
    this.scene.add(this.vfx.group);
    // 開局 Boss 位於玩家前方約 35 m（北側高台軸線）由地面破土組裝升起
    this.bossStartPos.set(0, sampleIslandHeight(0, -25.0), -25.0);
    this.opponent = new StoneGolemBoss(
      physics, this.atmosphere.sunDiscDirection, this.bossVfx, this.vfx,
      this.level.destruction, this.level.terrain.deformer,
      this.bossStartPos, this.level.playerStart,
    );
    this.scene.add(this.opponent.root, this.opponent.worldDebrisGroup);
    // 擲石／碎石貼近鏡頭時縮細，唔遮畫面（第 9 次評審）
    this.opponent.debris.cameraPos = this.camera.camera.position;
    this.opponent.onStomp = (footPos) => {
      const dist = footPos.distanceTo(this.player.position);
      if (dist < 34) {
        const falloff = Math.max(0.08, 1 - dist / 34);
        // 腳步震動：距離越近越大，最大約 0.25 m，0.25 s 衰減
        this.camera.addImpulseShake(0.25 * falloff, 0.25);
        this.camera.addTrauma(falloff * 0.16);
      }
    };
    this.opponent.onImpact = (kind, pos, radius) => {
      if (kind === 'orbNear') {
        // R7-4（第 7 次評審）：熔岩球迎面飛近一下輕震（位移 0.12 m、0.15 s），提示「嚟緊喇」
        this.camera.addImpulseShake(0.12, 0.15);
        this.camera.addTrauma(0.12);
        return;
      }
      const dist = pos.distanceTo(this.player.position);
      const scale = Math.max(0.22, 1 - dist / Math.max(22, radius * 4.5));
      const base = kind === 'smash' || kind === 'death' ? 0.62 : kind === 'enrage' ? 0.48 : 0.34;
      this.camera.addTrauma(base * scale);
      if (kind === 'smash' || kind === 'death' || kind === 'enrage') {
        this.camera.addImpulseShake((kind === 'smash' ? 0.44 : 0.38) * scale, 0.34);
      }
    };
    this.skills = new SkillManager(
      physics, this.time, this.camera, this.pipeline, this.player,
      this.avatar, this.level.destruction, this.tuning.skills, this.vfx,
    );
    this.scene.add(this.skills.group);
    this.wireWorldVfxHooks();

    this.hud = new Hud(ui);
    this.hud.bindUiState(this.uiState);
    this.enemyMarker = new EnemyMarker(ui);
    this.helpOverlay = new HelpOverlay(ui);
    this.speedLines = new SpeedLines(ui);
    this.damageNumbers = new DamageNumbers(ui);
    this.screenFlashEl = document.createElement('div');
    this.screenFlashEl.className = 'screen-flash';
    ui.append(this.screenFlashEl);
    this.photoHintEl = document.createElement('div');
    this.photoHintEl.className = 'photo-mode-hint hidden';
    this.photoHintEl.textContent = '展示模式：WASD 移動・Space／C 升降・Shift 加速・H 介面・P 返回';
    ui.append(this.photoHintEl);
    this.skills.juice.setVisualHooks(
      (amt) => this.atmosphere.setSkyDarken(amt),
      (intensity, kind) => this.triggerScreenFlash(intensity, kind),
      (amt) => this.atmosphere.setUltDim(amt),
    );
    // 黑邊插喺暫停選單之前（DOM 次序較前），暫停時選單仍然蓋喺黑邊上面
    this.cinematicBars = new CinematicBars(ui);
    this.director = new MatchDirector(this.time);
    this.playerFeel = new PlayerFeel({
      ui, scene: this.scene, player: this.player, avatar: this.avatar, camera: this.camera,
      vfx: this.vfx, time: this.time,
      getQuality: () => this.settings.quality,
      canWorldSlow: () => !this.ultCinematic.active,
      isHudHidden: () => this.ultCinematic.hidesHud,
    });
    this.ultCinematic = new UltCinematicDirector({
      time: this.time,
      input: this.input,
      skyShift: this.ultSkyShift,
      chargeShow: this.ultChargeShow,
      camera: new UltCinematicCamera((o, d, max, min) => this.camera.probeSafeDistance(o, d, max, min)),
      bars: this.cinematicBars,
      onHudHidden: (hidden) => this.applyCinematicHud(hidden),
    });
    this.matchOverlay = new MatchOverlay(ui);
    this.story = new StoryDialogue(ui);
    this.impactRuneRing = new ImpactRuneRing(ui);
    this.impactWash = new ImpactWashOverlay(ui);
    this.debug = debugMode ? new DebugPanel(ui) : null;
    this.pause = new PauseMenu(ui, bus, settings);
    this.wireCombat();
    this.wireEvents();
    installAudioHooks(this.skills, this.level.terrain.deformer);
    // 遊戲進行中或展示模式下點擊畫布即請求進入 Pointer Lock（?debug 若無法鎖定則自動切換為 debug-fallback）
    canvas.addEventListener('pointerdown', () => {
      if ((this.state === 'playing' || this.state === 'intro' || this.state === 'photo') && !this.input.isPointerLocked) {
        void this.tryLockPointer();
      }
    });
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
    bootMark('載入主角同 Boss 模型');
    this.atmosphere.initProceduralSky(this.tuning.light, this.tuning.fog);
    this.level.applyTuning(this.tuning, this.atmosphere.sunDiscDirection);
    this.atmosphere.registerScene(this.scene);
    this.applyQuality();
    this.applySettings();
    // 於全部預熱前鎖定固定燈池基準（包含 Atmosphere 主光＋半球光、CastCharge 點光源與 VfxManager 固定燈池）
    this.lightMonitor.record(this.scene, this.camera.camera, 0);

    bootMark('天空、品質設定');
    progress(0.75, '編譯著色器與預熱技能物件池');
    await nextFrame();
    this.physics.step();
    this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
    this.avatar.reset();
    this.skills.reset();
    this.camera.reset(this.level.playerStartYaw);
    // 先對準競技場視角並暫時啟用所有技能物件池與手部電弧，讓 compile + 實際管線渲染一次預熱全部 shader 與 GPU 緩衝
    this.camera.update(0, { x: 0, y: 0 }, this.avatar.root.position);
    this.camera.camera.updateMatrixWorld(true);
    this.avatar.pulseHandGlow('left', 1.4);
    this.avatar.update(0.03, {
      velocity: this.player.velocity,
      verticalSpeed: 0,
      yaw: this.player.yaw,
      grounded: true,
      dashing: false,
      hovering: false,
    });
    this.syncVfxSceneGrade();
    this.skills.prepareWarmup(this.camera.camera);
    this.pipeline.setImpactFrameSubjects([this.avatar.root, this.opponent.root]);
    // 只等場景、角色、Boss 嘅 shader 就出標題畫面；技能／Boss 特效改喺標題畫面背景預熱（warmupDeferred）。
    // 注意：正式畫面經後處理畫落 HalfFloat render target，shader 版本（線性色彩、冇 tone mapping）同直接畫去畫面唔同，
    // 所以要喺同類 render target 下 compile，否則之後每次渲染都要逐個同步補編譯（冇 cache 時成個場景 16 秒）
    {
      const r0 = this.pipeline.renderer;
      const warmRT = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
      const prevRT = r0.getRenderTarget();
      r0.setRenderTarget(warmRT);
      const pending = r0.compileAsync(this.scene, this.camera.camera);
      r0.setRenderTarget(prevRT);
      await pending;
      warmRT.dispose();
    }
    bootMark('平行編譯場景 shader');

    // 預熱建築破壞系統（全部 archParts / fractureShards / 煙塵裂紋與陰影 depth program）與 Boss 材質／核心／粒子池
    const r = this.pipeline.renderer;
    this.level.destruction.prewarm(r, this.camera.camera, this.scene);
    bootMark('預熱：建築破壞');
    this.level.ground.prewarm(r, this.camera.camera, this.scene);
    this.level.setpieces.prewarm(r, this.camera.camera, this.scene);
    bootMark('預熱：地面、場景佈景');
    this.opponent.prewarm(r, this.camera.camera, this.scene);
    this.playerFeel.prewarm(r, this.camera.camera);
    bootMark('預熱：Boss、手感');

    // 預熱 Boss 碎片池、塵土碎石火星池、投石巨岩與地形裂縫變形路徑（CraterEjecta＋DeformableTerrainMaterial＋Rapier 地形塊）
    const warmupPos = new Vector3(0, sampleIslandHeight(0, -14), -14);
    this.opponent.debris.setWarmupVisible(true, warmupPos);
    this.opponent.effects.setWarmupVisible(true, warmupPos);
    this.level.terrain.deformer.stamp('fissure', warmupPos, 3.6, 1.35, new Vector3(0, 0, 1), { length: 10.5 });
    this.level.terrain.deformer.stamp('scorch', warmupPos, 2.2, 0.25);
    this.level.terrain.update(0.016, 0.016, this.camera.camera);

    r.shadowMap.needsUpdate = true;
    {
      // 同上：喺 render target 下 compile，唔好編譯用唔着嘅畫面版本
      const warmRT = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
      const prevRT = r.getRenderTarget();
      r.setRenderTarget(warmRT);
      r.compile(this.scene, this.camera.camera);
      r.setRenderTarget(prevRT);
      warmRT.dispose();
    }
    bootMark('全場景 compile');
    // 實際跑過一次完整後處理與陰影管線，強制驅動完成 PSO 連結與 InstancedMesh/Points 緩衝上傳，消除首次施法卡頓
    const progBeforeFirst = r.info.programs?.length ?? 0;
    this.pipeline.render(0);
    bootMark('第一次完整渲染');
    if (this.debugMode) {
      // 除錯：列出第一次完整渲染先新增嘅 program（應該係陰影深度、後處理），用嚟追開場時間
      const progs = (r.info.programs ?? []) as unknown as readonly { name: string; cacheKey: string }[];
      const added = progs.slice(progBeforeFirst);
      const byName = new Map<string, number>();
      for (const p of added) byName.set(p.name || p.cacheKey.slice(0, 40), (byName.get(p.name || p.cacheKey.slice(0, 40)) ?? 0) + 1);
      console.info('[FirstRenderPrograms]', added.length, JSON.stringify([...byName.entries()].sort((x, y) => y[1] - x[1]).slice(0, 25)));
    }
    this.opponent.debris.setWarmupVisible(false);
    this.opponent.effects.setWarmupVisible(false);
    this.level.reset();
    this.vfx.reset();
    this.skills.reset();
    this.avatar.reset();
    this.camera.reset(this.level.playerStartYaw);
    this.lightMonitor.record(this.scene, this.camera.camera, 0);

    if (this.debugMode && this.debug) {
      this.setupDebugGui(this.debug);
      this.debug.setVisible(true);
    }
    bootMark('收尾、重置');
    if (this.debugMode) console.info('[BootTiming]', JSON.stringify(bootReport()));
    progress(1, '就緒');
    this.state = 'title';
    this.pipeline.setPixelRatioOverride(1.0);
    this.pipeline.renderer.setAnimationLoop(this.frame);
  }

  /** 由「開始遊戲」點擊觸發（使用者手勢內）：播放 2 秒競技場掃鏡＋3-2-1-開戰倒數 */
  /** 背景預熱是否完成（完成先俾撳「開始遊戲」；除錯腳本亦用呢個判斷） */
  warmupDone = false;

  /**
   * 標題畫面出現之後喺背景預熱技能、Boss、蓄力、大招、衝擊幀特效：
   * 冇 shader cache（第一次開網頁）時呢部分要 15–20 秒，以前會卡住載入畫面，
   * 而家標題鏡頭照郁，玩家睇標題期間完成。全部步驟之間讓出一格，避免標題畫面停頓
   */
  async warmupDeferred(progress: (p: number) => void): Promise<void> {
    const r = this.pipeline.renderer;
    const cam = this.camera.camera;
    progress(0.05);
    await this.vfx.prewarmBatches([{ ids: VFX_IDS }, this.bossVfx.prewarmBatch], r, cam, this.scene);
    bootMark('背景預熱：技能同 Boss 特效');
    progress(0.85);
    await nextFrame();
    this.skills.prewarmCharge(r, cam, this.scene);
    await nextFrame();
    this.ultChargeShow.prewarm(r, cam, this.scene);
    await nextFrame();
    this.pipeline.prewarmImpactFrame();
    bootMark('背景預熱：蓄力、大招、衝擊幀');
    this.vfx.reset();
    // GL3：技能命中附加層會同技能本身同時用呢幾款，預留多幾個實例，第一次命中唔會卡
    for (const [id, n] of [
      ['presets/fire-explosion', 3], ['presets/shockwave', 4], ['presets/magma-fissure', 2], ['presets/smoke-puff', 3],
      ['presets/energy-burst', 3], ['presets/ice-shatter', 3], ['presets/billowing-airburst', 3],
      // R8-1：風系每下連擊 3 道刀光、3 段連擊會疊 → 預留 9 個
      ['presets/azure-sweep', 9], ['presets/shockwave', 6],
    ] as const) this.vfx.reserve(id, n);
    this.skills.reset();
    this.lightMonitor.record(this.scene, cam, 0);
    this.warmupDone = true;
    if (this.debugMode) console.info('[BootTiming]', JSON.stringify(bootReport()));
    progress(1);
  }

  async startFromTitle(): Promise<void> {
    if (this.state !== 'title' || this.storyStarting) return;
    gameAudio.unlock();
    this.title.hide();
    // 開場劇情：黑幕對白播完（最後一下點擊）先開始掃鏡倒數；Pointer Lock 喺最後一下點擊嘅使用者手勢內請求
    if (!this.skipStory) {
      this.storyStarting = true;
      await this.story.play(INTRO_SCRIPT);
      this.storyStarting = false;
    }
    this.pipeline.setPixelRatioOverride(null);
    this.startMatchIntro();
    await this.tryLockPointer();
  }

  /** 嘗試進入 Pointer Lock；?debug 下若環境不支援則啟用 debug-fallback 且不自動暫停 */
  private async tryLockPointer(): Promise<boolean> {
    const ok = await this.input.requestPointerLock();
    if (ok) {
      this.debugFallbackActive = false;
      this.input.debugFallback = false;
      this.uiState.pointerLockState = this.input.isPointerLocked ? 'locked' : 'unlocked';
      return true;
    }
    if (this.debugMode) {
      this.debugFallbackActive = true;
      this.input.debugFallback = true;
      this.uiState.pointerLockState = 'debug-fallback';
      return true;
    }
    this.uiState.pointerLockState = 'unlocked';
    return false;
  }

  /** 重置雙方狀態並進入開局掃鏡與倒數階段 */
  private startMatchIntro(): void {
    this.ultCinematic.cancel();
    this.level.reset();
    this.vfx.reset();
    this.skills.reset();
    this.playerFeel.reset();
    this.director.reset();
    this.pendingStats = null;
    this.damageNumbers.clear();
    this.matchOverlay.hideAll();
    this.playerHp = this.playerMaxHp;
    this.ultCharge = 0;
    this.endDelayTimer = -1;
    this.goBannerTimer = 0;
    this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
    this.player.controlsEnabled = false;
    this.avatar.reset();
    this.bossStartPos.set(0, sampleIslandHeight(0, -25.0), -25.0);
    this.opponent.reset(this.bossStartPos, this.level.playerStart, true);
    this.opponent.aiEnabled = false;
    this.bossAwake = false;
    this.camera.reset(this.level.playerStartYaw);
    this.intro.reset(
      this.level.playerStart,
      this.tuning.camera.pivotHeight,
      this.tuning.camera.shoulderOffset,
      this.tuning.camera.distance,
      this.level.playerStartYaw,
      this.bossStartPos,
    );
    this.pause.close();
    this.photoHintEl.classList.add('hidden');
    this.input.setPhotoMode(false);
    this.damageNumbers.setVisible(true);
    this.hud.setVisible(true);
    this.enemyMarker.setVisible(true);
    this.syncHud();
    this.input.setEnabled(false);
    this.time.resetClock();
    this.state = 'intro';
  }

  private enterPlaying(): void {
    this.state = 'playing';
    this.pause.close();
    // 大招運鏡中途暫停再繼續：HUD 維持隱藏，直至鏡頭交返第三人稱
    const showHud = !this.ultCinematic.hidesHud;
    this.hud.setVisible(showHud);
    this.enemyMarker.setVisible(showHud);
    this.player.controlsEnabled = this.playerHp > 0;
    // Boss 未被打中之前保持靜止（開場劇情：「……先出手吧，人類。」）
    this.opponent.aiEnabled = this.bossAwake && this.opponent.alive && this.playerHp > 0;
    this.syncHud();
    this.input.setEnabled(true);
    this.time.resetClock();
    this.pipeline.dynamicRes.reset();
  }

  private syncHud(): void {
    this.skills.syncUiState(this.uiState);
    this.opponent.syncUiState(this.uiState);
    this.uiState.playerHp = this.playerHp;
    this.uiState.playerMaxHp = this.playerMaxHp;
    this.uiState.opponentHp = this.opponent.hp;
    this.uiState.opponentMaxHp = this.opponent.maxHp;
    this.uiState.ultCharge = this.ultCharge;
    this.uiState.ultReady = this.ultCharge >= 100;
    this.uiState.isFlying = this.player.isFlying;
    this.uiState.isBoosting = this.player.isBoosting;
    this.uiState.isDashing = this.player.dashing;
    this.uiState.altitude = this.player.altitude;
    this.uiState.pointerLockState = this.input.isPointerLocked
      ? 'locked'
      : this.debugFallbackActive
        ? 'debug-fallback'
        : 'unlocked';

    this.hud.update({
      playerHp: this.playerHp,
      playerMaxHp: this.playerMaxHp,
      opponentHp: this.opponent.hp,
      opponentMaxHp: this.opponent.maxHp,
      ultCharge: this.ultCharge,
      skills: this.skills.getHudSnapshot(),
    }, this.uiState);
  }

  private enterPause(reason: 'user' | 'pointerlock' | 'blur', hint = ''): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.hud.setVisible(false);
    this.enemyMarker.setVisible(false);
    this.helpOverlay.hideAll();
    this.speedLines.hide();
    this.input.setEnabled(false);
    this.input.exitPointerLock();
    this.uiState.pointerLockState = 'unlocked';
    this.pause.open(hint);
    this.bus.emit('game:pause', { reason });
    gameAudio.setPaused(true);
  }

  private async resume(): Promise<void> {
    if (this.state !== 'paused') return;
    const ok = await this.tryLockPointer();
    if (!ok) {
      this.pause.setHint('瀏覽器暫時拒絕鎖定滑鼠，請稍候一秒再按「繼續」');
      return;
    }
    this.enterPlaying();
    this.bus.emit('game:resume', {});
    gameAudio.setPaused(false);
  }

  private restart(): void {
    this.startMatchIntro();
    void this.tryLockPointer();
  }

  /** 進入展示模式（P 鍵）：凍結全部戰鬥、動畫、物理與特效，切換至自由鏡頭並預設隱藏 HUD */
  private enterPhotoMode(): void {
    if (this.state !== 'playing') return;
    this.state = 'photo';
    this.photoCamera.enter(this.camera.camera, this.player.position);
    this.input.setEnabled(false);
    this.input.setPhotoMode(true);
    this.helpOverlay.hideAll();
    this.speedLines.hide();
    this.photoHudMode = 'hint-only';
    this.applyPhotoHud();
    gameAudio.setPaused(true);
  }

  /** 退出展示模式（P 鍵或 Esc）：完全還原第三人稱鏡頭、HUD 與遊戲時間線 */
  private exitPhotoMode(): void {
    if (this.state !== 'photo') return;
    this.input.setPhotoMode(false);
    this.photoCamera.exit(this.camera.camera);
    this.photoHintEl.classList.add('hidden');
    const showHud = !this.ultCinematic.hidesHud && this.endDelayTimer < 0;
    this.hud.setVisible(showHud);
    this.enemyMarker.setVisible(showHud);
    this.damageNumbers.setVisible(true);
    this.playerFeel.dodgeIndicator.el.style.visibility = '';
    this.playerFeel.vignette.el.style.visibility = '';
    this.state = 'playing';
    this.input.setEnabled(true);
    this.time.resetClock();
    this.pipeline.dynamicRes.reset();
    gameAudio.setPaused(false);
  }

  /** 展示模式下按 H 循環切換介面：只留提示 → 全隱藏（連提示） → 全顯示（含戰鬥 HUD 與傷害數字） */
  private cyclePhotoHud(): void {
    this.photoHudMode = this.photoHudMode === 'hint-only'
      ? 'all-hidden'
      : this.photoHudMode === 'all-hidden'
        ? 'all-visible'
        : 'hint-only';
    this.applyPhotoHud();
  }

  private applyPhotoHud(): void {
    const showBattleHud = this.photoHudMode === 'all-visible';
    const showHint = this.photoHudMode !== 'all-hidden';
    this.hud.setVisible(showBattleHud);
    this.enemyMarker.setVisible(showBattleHud);
    this.damageNumbers.setVisible(showBattleHud);
    this.playerFeel.dodgeIndicator.el.style.visibility = showBattleHud ? '' : 'hidden';
    this.playerFeel.vignette.el.style.visibility = showBattleHud ? '' : 'hidden';
    this.photoHintEl.classList.toggle('hidden', !showHint);
  }

  private toTitle(): void {
    this.ultCinematic.cancel();
    this.state = 'title';
    this.hud.setVisible(false);
    this.enemyMarker.setVisible(false);
    this.helpOverlay.hideAll();
    this.speedLines.hide();
    this.matchOverlay.hideAll();
    this.playerFeel.reset();
    this.director.reset();
    this.damageNumbers.clear();
    this.input.setEnabled(false);
    this.input.exitPointerLock();
    this.pause.close();
    this.photoHintEl.classList.add('hidden');
    this.input.setPhotoMode(false);
    this.damageNumbers.setVisible(true);
    this.pipeline.setPixelRatioOverride(1.0);
    this.title.show();
  }

  /** 綁定雙方可受擊目標與傷害結算回呼 */
  private wireCombat(): void {
    const self = this;
    const playerTarget: CombatTarget = {
      id: 'player',
      get position() { return self.player.position; },
      get velocity() { return self.player.velocity; },
      get alive() { return self.playerHp > 0; },
      radius: 0.42,
      height: 1.75,
    };
    const oppTarget: CombatTarget = {
      id: 'opponent',
      get position() { return self.opponent.position; },
      get velocity() { return self.opponent.velocity; },
      get alive() { return self.opponent.alive; },
      radius: self.opponent.radius,
      height: self.opponent.height,
    };
    // R5-6：隕石等落地技能噴實體碎石，借用 Boss 碎石池
    this.skills.setRubbleHandler((pos, count, speed) => this.opponent.spawnRubble(pos, count, speed));
    this.skills.setCombatCallbacks(
      [playerTarget, oppTarget],
      (ev) => this.handleDamage(ev),
      (kind, hitPos, isBuilding, bricksBroken) => {
        if (isBuilding) {
          this.uiState.emitHit(kind, 0, false, this.projectToScreen(hitPos));
          if (this.skillDemoWatch) this.skillDemoWatch.bricksBroken += Math.max(1, bricksBroken);
        }
      },
    );
    this.matchOverlay.onRematch = () => this.restart();
    this.matchOverlay.onToTitle = () => this.toTitle();
  }

  /** 將世界座標投影至螢幕 CSS 像素座標（供 UiState.onHit 顯示 hit marker 與傷害數字） */
  private projectToScreen(worldPos: Vector3): ScreenPoint {
    this.tmpProj.copy(worldPos).project(this.camera.camera);
    const w = this.canvasEl.clientWidth || window.innerWidth;
    const h = this.canvasEl.clientHeight || window.innerHeight;
    return {
      x: (this.tmpProj.x * 0.5 + 0.5) * w,
      y: (-this.tmpProj.y * 0.5 + 0.5) * h,
    };
  }

  /** 上次命中停頓嘅真實時間（秒），用嚟限流持續傷害（火龍捲、旋風每跳） */
  private lastHitStopAt = -1;

  /**
   * 命中停頓（手感 T13a）：打中嗰刻凍結遊戲時間，按份量分級——
   * 普攻 45 ms、一般技能 70 ms、雷／地 90 ms、大招 120 ms，弱點 ×1.3（上限 140 ms）。
   * 細傷害（< 40，持續技能每跳）唔停；兩次停頓最少相隔 0.2 秒，連擊唔會累積到卡住。
   */
  private applyHitStop(ev: DamageEvent, dmg: number, weak: boolean): void {
    if (dmg < 40 && !weak) return;
    const now = this.time.realElapsed;
    if (now - this.lastHitStopAt < 0.2) return;
    // 普攻：普通 45 ms；蓄力彈按傷害 60／80／100 ms
    let sec = ev.isBasic ? (dmg >= 300 ? 0.1 : dmg >= 200 ? 0.08 : dmg >= 120 ? 0.06 : 0.045)
      // GA1（Gary：打擊感好重要）：技能停頓 70 → 100 ms、雷土 90 → 120 ms、大招級 120 → 160 ms
      : ev.kind === 'ultimate' || dmg >= 2000 ? 0.16
      : ev.kind === 'earth' || ev.kind === 'lightning' ? 0.12
      // 實測風刃三段連斬每下 150、每下 0.1 s 停頓會連埋 531 ms 一頓一頓 → 細傷害多段招 60 ms
      : dmg >= 300 ? 0.1 : 0.06;
    if (weak) sec = Math.min(0.18, sec * 1.3);
    this.time.hitstop(sec);
    // GA1：技能重擊（≥ 600）加一下鏡頭衝擊震，停頓完即刻感到撞擊
    // R7-8（第 7 次評審：大招同普通技層次差距唔夠，要 1×／3×）：普通技 0.15–0.2 m、大招級 0.6 m＋0.36 s
    if (!ev.isBasic && dmg >= 600) {
      const ult = ev.kind === 'ultimate' || dmg >= 2000;
      this.camera.addImpulseShake(ult ? 0.6 : Math.min(0.2, 0.08 + dmg / 7500), ult ? 0.36 : 0.22);
    }
    this.lastHitStopAt = now;
  }

  private handleDamage(ev: DamageEvent): void {
    if (this.state !== 'playing' || this.endDelayTimer >= 0) return;
    if (ev.targetId === 'opponent') {
      if (!this.opponent.alive) return;
      const hitRes = this.opponent.takeHit(ev.amount, ev.hitPos, ev.slowSec, ev.kind);
      const dmg = hitRes.finalDamage;
      // 第一下打中：喚醒 Boss（開始行動同反擊），橫幅提示＋鏡頭震
      if (!this.bossAwake && ev.attackerId === 'player') {
        this.bossAwake = true;
        this.opponent.aiEnabled = this.opponent.alive && this.playerHp > 0;
        this.matchOverlay.setCountdownText('古岩守衛 甦醒！');
        this.goBannerTimer = 1.2;
        this.camera.addTrauma(0.3);
      }
      const hitKind = ev.isBasic ? 'basic' : 'skill';
      if (ev.attackerId === 'player') {
        this.uiState.emitHit(hitKind, dmg, true, this.projectToScreen(ev.hitPos), hitRes.isWeakPoint);
      }
      if (
        this.skillDemoWatch
        && ev.attackerId === 'player'
        && (this.skillDemoWatch.mode === 'basic'
          ? Boolean(ev.isBasic)
          : ev.kind === this.skillDemoWatch.element)
      ) {
        this.skillDemoWatch.hitCount++;
        this.skillDemoWatch.totalDamage += dmg;
      }
      if (ev.kind !== 'ultimate') {
        this.ultCharge = Math.min(100, this.ultCharge + dmg * COMBAT_CONST.ultChargeDamageScale);
      }
      if (ev.attackerId === 'player') this.director.recordDealt(dmg, hitRes.isWeakPoint);
      if (hitRes.phaseNow !== 0) this.onBossPhase(hitRes.phaseNow);
      // R8-3（第 8 次評審：火冰風土 -900 飄喺主角頭側，似主角自己受傷）：
      // 技能 hitPos 多數係 Boss 腳底 +1.25–1.5 m（Boss 高 15 m＝腳眼），第三身鏡頭由主角背後望，
      // 投影落主角頭側 → 技能數字錨點升到 Boss 中軸 55% 高（胸口）；普攻係真命中點，照用
      let numPos = ev.hitPos;
      const chestY = this.opponent.position.y + this.opponent.height * 0.55;
      if (!ev.isBasic && ev.hitPos.y < chestY) {
        numPos = this.tmpDmgNumPos.set(this.opponent.position.x, chestY, this.opponent.position.z);
      }
      this.damageNumbers.spawn(numPos, dmg, ev.kind, false, hitRes.isWeakPoint);
      // G15（Gary：冇畫面震動）：火 0.1、風 0.18 震到睇唔到 → 全部提高，大招最勁
      // R7-8（大招 vs 普通技要 3×）：技能本身 onImpact 已加 0.24–0.48，疊埋呢度普通技總和壓到 ≈ 0.5
      // （震幅∝trauma^1.5 → 0.35），大招 1.0（上限）→ 約 3×；位移衝擊震同 hit-stop 照舊保留打擊感
      const hitTrauma = (ev.kind === 'ultimate' ? 0.6 : ev.kind === 'earth' ? 0.2
        : ev.kind === 'lightning' ? 0.2 : ev.kind === 'ice' ? 0.32 : ev.kind === 'wind' ? 0.24
        : ev.kind === 'fire' ? 0.26 : 0.12)
        * (hitRes.isWeakPoint ? 1.35 : 1.0);
      this.camera.addTrauma(hitTrauma);
      if (ev.attackerId === 'player') this.applyHitStop(ev, dmg, hitRes.isWeakPoint);
      // 衝擊幀（Gary 12-10 參考片逐格分析）：火 → 火金三段；土／風 → 白墨＋紅黑碎塊；雷、冰 → 紫墨＋魔法陣
      if (ev.attackerId === 'player' && !ev.isBasic && ev.kind !== 'ultimate' && this.opponent.alive) {
        // Gary 12-11：冰／風／土改用自己顏色（以前冰用紫、風土用紅黑）；雷保持紫
        const style: ImpactStyleId = ev.kind === 'lightning' ? 'arcane'
          : ev.kind === 'fire' ? 'fire' : ev.kind === 'ice' ? 'ice' : ev.kind === 'wind' ? 'wind' : 'earth';
        this.playImpactStyle(style, ev.hitPos, 1.4);
      }
      if (!this.opponent.alive) this.beginMatchEnd(true);
    } else {
      // 大招前搖期間主角無敵（Boss 攻擊喺慢動作中照樣進行，但唔會扣血或者擊退）
      if (this.ultCinematic.blocksPlayerDamage) return;
      if (this.playerHp <= 0) return;
      // G12：撳住右鍵符文盾格擋——攻擊嚟自主角正面（擊退方向反過嚟同面向夾角 < 約 84°）就完全擋走
      if (this.skills.isGuarding) {
        const fwd = this.skills.getSwordForward(this.tmpGuardFwd);
        const kb = ev.knockback;
        const kl = Math.hypot(kb.x, kb.z);
        const fromFront = kl < 1e-3 || (-(kb.x * fwd.x + kb.z * fwd.z) / kl) > 0.1;
        if (fromFront) {
          this.skills.onGuardBlock(ev.hitPos);
          return;
        }
      }
      // T13b：受擊後 0.6 秒／閃避頭 0.25 秒無敵（閃避中被打中＝完美閃避演出）
      if (this.playerFeel.absorbHit(ev)) return;
      this.director.recordTaken(Math.min(this.playerHp, ev.amount));
      this.playerHp = Math.max(0, this.playerHp - ev.amount);
      if (ev.kind !== 'ultimate') {
        this.ultCharge = Math.min(100, this.ultCharge + ev.amount * COMBAT_CONST.ultChargeTakenScale);
      }
      gameAudio.play('playerHurt', this.player.position, 1, this.playerHp === 0 ? 1 : 0);
      // T13b：按傷害擊退 1–4 m、重擊硬直、方向受擊動作、紅邊、鏡頭後彈、無敵幀
      this.playerFeel.onHurt(ev, this.playerHp / this.playerMaxHp);
      if (ev.slowSec > 0) this.player.applySlow(ev.slowSec);
      this.damageNumbers.spawn(ev.hitPos, ev.amount, ev.kind, true);
      if (ev.kind === 'earth' || ev.kind === 'ultimate') this.playImpactStyle('hurt', ev.hitPos, 1.0);
      const hurtTrauma = ev.kind === 'ultimate' ? 0.48 : ev.kind === 'earth' ? 0.52
        : ev.kind === 'lightning' ? 0.38 : ev.kind === 'ice' ? 0.34 : ev.kind === 'wind' ? 0.24 : 0.16;
      this.camera.addTrauma(hurtTrauma);
      if (this.playerHp === 0) {
        this.avatar.triggerDeath();
        this.beginMatchEnd(false);
      }
    }
  }

  /**
   * 播風格化衝擊幀；minGapSec > 0 時同上一次相隔唔夠就略過（多段技能只閃第一下）。
   * 大招運鏡中唔插其他衝擊幀（大招有自己嘅終結序列）
   */
  private playImpactStyle(style: ImpactStyleId, worldPos: Vector3, minGapSec: number): void {
    const now = performance.now();
    if (minGapSec > 0 && now - this.lastImpactStyleMs < minGapSec * 1000) return;
    if (style !== 'finisher' && this.ultCinematic.active) return;
    if (this.pipeline.playImpactStyle(style, worldPos)) this.lastImpactStyleMs = now;
  }

  /** 網址 ?perfprobe：撳開始遊戲後自動逐項量 FPS，喺畫面列結果表（Gary 12-11 Mac 甩機，要喺 Mac 度量） */
  startPerfProbe(): void {
    const probe = new PerfProbe({
      renderer: this.pipeline.renderer,
      scene: this.scene,
      getState: () => this.state,
      getQuality: () => this.settings.quality,
      setBossAi: (on) => { this.opponent.aiEnabled = on; },
      aimAtBoss: () => { this.camera.yaw = 0.01; this.camera.pitch = -0.1; },
      setPixelRatioOverride: (v) => this.pipeline.setPixelRatioOverride(v),
      setAoEnabled: (on) => this.pipeline.setAoEnabled(on),
      setAaEnabled: (on) => this.pipeline.setAaEnabled(on),
      frame: (now) => this.frame(now),
    }, this.ui);
    void probe.run().catch((err: unknown) => console.warn('[PerfProbe] 失敗', err));
  }

  /** 除錯：?debug 下 window.__game.debugImpact('earth') 喺 Boss 核心播指定衝擊幀 */
  debugImpact(style: ImpactStyleId): boolean {
    if (!this.debugMode) return false;
    this.opponent.getCoreWorldPos(this.tmpCorePos);
    return this.pipeline.playImpactStyle(style, this.tmpCorePos);
  }

  private beginMatchEnd(victory: boolean): void {
    this.pendingVictory = victory;
    this.pendingStats = this.director.finish(
      victory, this.playerHp / this.playerMaxHp, this.opponent.hp / this.opponent.maxHp,
    );
    this.player.controlsEnabled = false;
    this.opponent.aiEnabled = false;
    this.input.setEnabled(false);
    if (victory) {
      // 最後一擊：大招運鏡（如有）讓位，命中停頓 → 慢動作 → 鏡頭環繞崩塌，HUD 收起
      this.ultCinematic.cancel();
      this.endDelayTimer = MatchDirector.FINISHER_SEC;
      this.time.hitstop(0.14);
      this.tmpFinisherCenter.copy(this.opponent.position);
      this.tmpFinisherCenter.y += 6.5;
      this.director.beginFinisher(this.tmpFinisherCenter, this.camera.camera, this.player.position);
      this.playImpactStyle('finisher', this.tmpFinisherCenter, 0);
      this.triggerScreenFlash(0.42, 'ultimate');
      this.hud.setVisible(false);
      this.enemyMarker.setVisible(false);
      this.helpOverlay.hideAll();
      this.speedLines.hide();
      this.damageNumbers.clear();
    } else {
      this.endDelayTimer = MatchDirector.DEFEAT_SEC;
      this.director.beginDefeat();
    }
  }

  /** Boss 轉階段：慢動作脈衝、橫幅、閃光（大招運鏡中只出橫幅，唔搶慢動作） */
  private onBossPhase(phase: 2 | 3): void {
    this.director.phasePulse();
    this.opponent.getCoreWorldPos(this.tmpCorePos);
    this.playImpactStyle('arcane', this.tmpCorePos, 0);
    this.matchOverlay.showPhaseBanner(phase);
    if (!this.ultCinematic.active) this.triggerScreenFlash(phase === 3 ? 0.32 : 0.22, 'earth');
  }

  private wireEvents(): void {
    this.input.onDebugToggle = () => {
      if (!this.debug) return;
      const v = this.debug.toggle();
      this.bus.emit('debug:toggle', { visible: v });
    };
    this.input.onPhotoToggle = () => {
      if (this.state === 'playing') this.enterPhotoMode();
      else if (this.state === 'photo') this.exitPhotoMode();
    };
    this.input.onPauseKey = () => {
      if (this.state === 'photo') this.exitPhotoMode();
      else if (this.state === 'playing') this.enterPause('user');
      else if (this.state === 'paused') void this.resume();
    };
    this.input.onHelpToggle = () => {
      if (this.state === 'photo') this.cyclePhotoHud();
      else this.uiState.toggleHelp();
    };
    this.pause.onResume = () => void this.resume();
    this.bus.on('pointerlock:changed', ({ locked }) => {
      if (locked) {
        this.debugFallbackActive = false;
        this.input.debugFallback = false;
        this.uiState.pointerLockState = 'locked';
        return;
      }
      if (this.debugMode && this.debugFallbackActive) {
        this.uiState.pointerLockState = 'debug-fallback';
        return;
      }
      this.uiState.pointerLockState = 'unlocked';
      // 展示模式中按 Esc 會先由瀏覽器解除 Pointer Lock：等同按 P 退出展示模式，避免與暫停選單衝突
      if (this.state === 'photo') this.exitPhotoMode();
      else if (this.state === 'playing') this.enterPause('pointerlock');
    });
    this.bus.on('game:restart', () => this.restart());
    this.bus.on('game:toTitle', () => this.toTitle());
    this.bus.on('camera:shake', ({ trauma }) => this.camera.addTrauma(trauma));
    this.bus.on('settings:changed', ({ key }) => {
      if (key === 'quality') this.applyQuality();
      else this.applySettings();
    });
  }

  /** 技能同特效池嘅根節點（第一次用先搵，之後重用） */
  private getIdleCullRoots(): readonly Object3D[] {
    if (!this.idleCullRoots) {
      this.idleCullRoots = ['skillManager', 'vfxManager']
        .map((n) => this.scene.getObjectByName(n))
        .filter((o): o is Object3D => o !== undefined);
    }
    return this.idleCullRoots;
  }

  private applyQuality(): void {
    this.pipeline.applyQuality(this.settings.quality);
    this.pipeline.applyBloomTuning(this.tuning.bloom);
    this.pipeline.applyPostTuning(this.tuning.post);
    this.atmosphere.applyQuality(this.pipeline.preset);
    this.atmosphere.applyLightAndFog(this.tuning.light, this.tuning.fog);
    // 確保螢幕空間 god rays 與光暈始終鎖定天空太陽圓盤，不跟主光源走
    this.pipeline.setSunDirection(this.atmosphere.sunDiscDirection);
    this.level.applyQuality(this.settings.quality);
    this.level.applyTuning(this.tuning, this.atmosphere.sunDiscDirection);
    this.vfx.applyQuality(this.settings.quality);
    this.skills.applyQuality(this.settings.quality);
    this.ultChargeShow.applyQuality(this.settings.quality);
    this.bus.emit('quality:applied', { level: this.settings.quality });
  }

  private applySettings(): void {
    this.camera.sensitivity = this.settings.sensitivity;
    this.camera.invertY = this.settings.invertY;
    this.camera.shakeScale = this.settings.cameraShake;
    this.photoCamera.sensitivity = this.settings.sensitivity;
    this.photoCamera.invertY = this.settings.invertY;
    gameAudio.applySettings(this.settings);
    this.applyCameraTuning();
    const dr = this.pipeline.dynamicRes;
    dr.enabled = this.settings.dynamicResolution;
    if (!dr.enabled && dr.scale !== 1) dr.reset();
  }

  private applyCameraTuning(): void {
    this.camera.shoulderOffset = this.tuning.camera.shoulderOffset;
    this.camera.pivotHeight = this.tuning.camera.pivotHeight;
    this.camera.distance = this.tuning.camera.distance;
  }

  private readonly frame = (now: number): void => {
    const photo = this.state === 'photo';
    const steps = photo ? this.time.beginFrozen(now) : this.time.begin(now);
    const realDt = this.time.realDelta;
    const gameDt = this.time.delta;
    // 主角時間：大招前搖世界慢動作期間照真實時間（施法動作、披風、手光唔會慢）
    const heroDt = this.time.heroDelta;
    const simulating = this.state === 'playing' || this.state === 'bench';
    this.story.update(realDt);
    this.impactRuneRing.update(this.pipeline.impactRing);
    this.impactWash.update(this.pipeline.impactWash);

    if (simulating) {
      // Boss 死咗之後都要繼續推進 AI 死亡狀態（崩塌進度由佢驅動）；以前結尾就停咗 think，
      // 死亡進度停留喺死前狀態數值，24 塊石一下子全部散晒，崩塌動畫從來冇播過
      if (this.state === 'playing' && (this.endDelayTimer < 0 || !this.opponent.alive)) {
        this.opponent.think(gameDt, this.player.position, this.playerHp > 0, (ev) => this.handleDamage(ev));
      }
      for (let i = 0; i < steps; i++) {
        this.camera.getLookDirection(this.tmpCamLook);
        // 蓄力期間允許以 40% 移速走動並允許飛行（不改動 PlayerController 檔案）
        // 技能蓄力 40%、普攻長按蓄力 60% 移速
        const charging = this.skills.isCharging || this.skills.isBasicCharging;
        const savedRun = this.tuning.move.runSpeed;
        const savedDash = this.tuning.move.dashSpeed;
        if (charging) {
          const mul = this.skills.chargeMoveSpeedMul;
          this.tuning.move.runSpeed = savedRun * mul;
          this.tuning.move.dashSpeed = savedDash * mul;
          if (this.player.isFlying) this.player.applySlow(FIXED_DT * 1.5);
        }
        this.player.fixedUpdate(FIXED_DT, this.input, this.camera.forwardYaw, this.tmpCamLook);
        if (charging) {
          this.tuning.move.runSpeed = savedRun;
          this.tuning.move.dashSpeed = savedDash;
        }
        this.opponent.fixedUpdate(FIXED_DT);
        this.physics.step();
        this.resolveFighterSeparation();
        // 跌出浮空島外自動重生回島內出生點
        if (this.player.position.y < this.level.fallRespawnY) {
          this.player.teleport(this.level.playerStart, this.level.playerStartYaw);
        }
      }
    } else if (this.state === 'intro') {
      // 開局過場中同步推進 Boss 破土升起狀態（不攻擊）
      this.opponent.think(realDt, this.player.position, true, () => {});
    }
    if (!photo) {
      this.physics.interpolate(this.time.alpha);
      this.avatar.update(simulating || this.state === 'ended' ? heroDt : realDt, {
        velocity: this.player.velocity,
        verticalSpeed: this.player.verticalSpeed,
        yaw: this.player.yaw,
        grounded: this.player.grounded,
        dashing: this.player.dashing,
        hovering: this.player.hovering,
        isFlying: this.player.isFlying,
        isBoosting: this.player.isBoosting,
        localAcceleration: this.player.localAcceleration,
      });
      // 結算畫面背後 Boss 崩塌未完都要行完
      if (this.state === 'ended' && !this.opponent.alive) {
        this.opponent.think(realDt, this.player.position, this.playerHp > 0, (ev) => this.handleDamage(ev));
      }
      this.opponent.update(simulating ? gameDt : realDt);
    }

    if (this.state === 'intro') {
      const res = this.intro.update(realDt, this.camera.camera);
      this.matchOverlay.setCountdownText(res.banner);
      if (res.done) {
        this.goBannerTimer = 0.75;
        this.enterPlaying();
        this.helpOverlay.triggerIntroHint();
        if (!this.input.isPointerLocked) {
          if (this.debugMode) {
            this.debugFallbackActive = true;
            this.input.debugFallback = true;
            this.uiState.pointerLockState = 'debug-fallback';
          } else {
            this.enterPause('pointerlock', '請點擊「繼續」以鎖定滑鼠');
          }
        }
      }
    } else if (simulating) {
      if (this.goBannerTimer > 0) {
        this.goBannerTimer = Math.max(0, this.goBannerTimer - realDt);
        if (this.goBannerTimer === 0) this.matchOverlay.setCountdownText(null);
      }
      if (this.endDelayTimer >= 0) {
        this.endDelayTimer -= realDt;
        if (this.endDelayTimer <= 0) {
          this.endDelayTimer = -1;
          this.ultCinematic.cancel();
          this.director.endPresentation();
          this.state = 'ended';
          this.input.exitPointerLock();
          this.hud.setVisible(false);
          this.enemyMarker.setVisible(false);
          // 打贏：先播結局劇情（守衛崩塌、神秘人現身），㩒完先出戰果
          if (this.pendingVictory && !this.skipStory) {
            const stats = this.pendingStats;
            void this.story.play(ENDING_SCRIPT).then(() => {
              if (this.state === 'ended') this.matchOverlay.showResult(true, stats);
            });
          } else {
            this.matchOverlay.showResult(this.pendingVictory, this.pendingStats);
          }
        }
      }
      this.input.consumeLook(this.look);
      this.frameHook?.(realDt);
      this.playerFeel.update(realDt, gameDt, this.playerHp / this.playerMaxHp);
      // 飛行瞬移起步：喺起點噴一道青白風刃（00gamedevs azure-sweep），沿瞬移方向，交代「一下撕開空氣」
      const blinkNow = this.player.blinking;
      if (blinkNow && !this.wasBlinking) {
        const v = this.player.worldVelocity;
        this.tmpBlinkRot.set(0, Math.atan2(v.x, v.z), 0);
        this.vfx.spawn('presets/azure-sweep', {
          position: this.avatar.root.position.clone().setY(this.avatar.root.position.y + 1.1),
          rotation: this.tmpBlinkRot,
          size: 3.2,
          color: '#9fe8ff',
        });
      }
      this.wasBlinking = blinkNow;
      this.camera.setBoostActive(this.player.isFlying && this.player.isBoosting);
      this.camera.update(realDt, this.look, this.avatar.root.position);
      // 大招（F 鍵，禁 Cmd／Ctrl 組合鍵已由 Input 攔截）：能量滿 100% 時進入 2.8 s 電影式前搖，再落於準星命中點
      if (
        this.endDelayTimer < 0 && this.ultCharge >= 100 && !this.ultCinematic.active
        && this.input.consumePress('ultimate', 0.16)
      ) {
        this.beginUltCinematic();
      }
      this.skills.update(gameDt, realDt, this.time.elapsed, this.input, this.endDelayTimer < 0);
      // 必須喺第三人稱鏡頭同技能（準星取樣、釋放）之後：預設運鏡覆寫鏡頭位姿
      this.updateUltCinematic(realDt);
      // A4：戰鬥計時、慢動作脈衝、最後一擊環繞鏡頭（喺所有鏡頭邏輯之後覆寫）
      if (this.state === 'playing' && this.endDelayTimer < 0) this.director.tickFight(realDt);
      this.director.update(realDt, this.ultCinematic.active);
      this.director.applyCamera(this.camera.camera);
      this.updateSkillDemoWatch(realDt);
      this.damageNumbers.update(realDt, this.camera.camera);
      this.enemyMarker.update(
        this.camera.camera, this.opponent.position,
        this.opponent.hp, this.opponent.maxHp, this.opponent.alive,
        15.8, this.uiState.bossTelegraphProgress, this.uiState.bossEnraged,
      );
      this.syncHud();
      this.helpOverlay.update(realDt, this.uiState, this.state === 'playing');
      this.speedLines.update(realDt, this.uiState.isFlying && this.uiState.isBoosting);
    } else if (photo) {
      // 展示模式：僅以真實時間驅動自由鏡頭；若玩家按 H 顯示 HUD，則以 dt=0 重投影傷害數字與敵人標記
      this.input.consumeLook(this.look);
      this.photoCamera.update(realDt, this.input, this.camera.camera, this.look);
      if (this.photoHudMode === 'all-visible') {
        this.damageNumbers.update(0, this.camera.camera);
        this.enemyMarker.update(
          this.camera.camera, this.opponent.position,
          this.opponent.hp, this.opponent.maxHp, this.opponent.alive,
          15.8, this.uiState.bossTelegraphProgress, this.uiState.bossEnraged,
        );
      }
    } else if (this.state === 'title' || this.state === 'loading') {
      this.updateTitleCamera(realDt);
    }
    if (this.setpieceCamStop) {
      this.camera.camera.position.copy(this.setpieceCamStop.camPos);
      this.camera.camera.lookAt(this.setpieceCamStop.target);
      this.camera.camera.updateMatrixWorld(true);
    }

    this.vfx.update(photo ? 0 : (simulating ? gameDt : realDt), photo ? 0 : realDt, this.camera.camera, photo);
    this.level.update(photo ? 0 : (simulating ? gameDt : realDt), this.time.elapsed, this.camera.camera, this.player.position, this.opponent.position);
    this.atmosphere.update();
    this.syncVfxSceneGrade();
    gameAudio.update(realDt, this.camera.camera, this.player, this.state === 'playing' && this.opponent.alive && this.playerHp > 0);
    if (!photo) this.updateScreenFlash(realDt);
    if (this.physicsDebug) this.physics.updateDebug();
    this.lightMonitor.record(this.scene, this.camera.camera, this.time.realElapsed);
    this.idleCull.update(this.getIdleCullRoots());
    this.pipeline.render(photo ? 0 : realDt);
    if (simulating) this.pipeline.dynamicRes.update(realDt);
    this.updateDebugStats(realDt);
    this.input.endFrame();
  };

  /**
   * 開大招（T14c）：扣能量 → 主角原地站定 → 以 2.8 s 蓄力開始施法動作與 CastCharge →
   * 導演接手世界慢動作、鎖控制、預設運鏡、黑邊、天地變色與儲能魔法陣。傷害與消耗同舊版一樣。
   */
  private beginUltCinematic(): void {
    this.ultCharge = 0;
    // R5-3：開大招即刻中斷 Boss 招式、打碎飛行攻擊——慢動作拖住嘅擲石唔會喺 Boss 身前遮住命中畫面，亦唔會喺運鏡中打中主角
    this.opponent.interruptForUlt();
    deflectables.deflectAll();
    // 前搖期間物理世界慢動作，唔清走水平速度會見到主角慢鏡滑行
    this.player.velocity.x = 0;
    this.player.velocity.z = 0;
    const aim = this.skills.castPlayerUltimate(ULT_WINDUP_SEC);
    // 運鏡用嘅落點：準星射空（400 m）時收窄到主角前方最遠 45 m，確保高空廣角能同框
    const feet = this.avatar.root.position;
    this.tmpUltTarget.copy(aim.point).sub(feet);
    this.tmpUltTarget.y = 0;
    const flat = this.tmpUltTarget.length();
    if (flat > 45) {
      this.tmpUltTarget.multiplyScalar(45 / flat).add(feet);
      this.tmpUltTarget.y = sampleIslandHeight(this.tmpUltTarget.x, this.tmpUltTarget.z);
    } else {
      this.tmpUltTarget.copy(aim.point);
    }
    // 火神劍會自動鎖定 60 m 內嘅敵人（SkillManager.launchUltimateAtRelease）→ 運鏡落點用同一個位置，劍同鏡頭先對得上
    const opp = this.opponent;
    if (opp.alive && opp.position.distanceTo(this.player.position) < 60) {
      this.tmpUltTarget.set(opp.position.x, sampleIslandHeight(opp.position.x, opp.position.z), opp.position.z);
    }
    this.ultCinematic.start(this.camera.camera, feet, this.player.yaw, this.tmpUltTarget);
    this.syncHud();
  }

  /**
   * 每幀推進大招前搖演出（焦點：胸前合掌位同面部，跟住主角浮空）。
   * 注意：avatar 手部／發射點錨點實測停喺模型原點（腳底＋浮空），唔跟手骨，
   * 所以運鏡焦點用 1.75 m 身形比例推算，唔靠錨點。
   */
  private updateUltCinematic(realDt: number): void {
    if (!this.ultCinematic.active) return;
    const feet = this.avatar.root.position;
    const float = this.avatar.getBodyFloatOffset();
    const yaw = this.player.yaw;
    // 合掌位：胸口高 1.38 m、身前 0.28 m
    this.tmpUltFocus.set(feet.x - Math.sin(yaw) * 0.28, feet.y + 1.38 + float, feet.z - Math.cos(yaw) * 0.28);
    // 面部：1.58 m（兜帽下眼睛高度）
    this.tmpUltFace.copy(feet);
    this.tmpUltFace.y += 1.58 + float;
    this.ultCinematic.update(realDt, this.camera.camera, feet, float, this.tmpUltFocus, this.tmpUltFace);
  }

  /** 大招運鏡 HUD 淡出／淡入（CSS opacity 過渡）；只喺對戰中恢復，暫停／標題由各自流程處理 */
  private applyCinematicHud(hidden: boolean): void {
    if (hidden) {
      this.hud.setVisible(false);
      this.enemyMarker.setVisible(false);
      this.helpOverlay.hideAll();
      this.speedLines.hide();
    } else if (this.state === 'playing') {
      this.hud.setVisible(true);
      this.enemyMarker.setVisible(true);
    }
  }

  /** 全畫面元素閃光：雷龍峰值 ≤0.45、隕石 ≤0.40、大招金白閃光峰值 ≤0.50 */
  private triggerScreenFlash(intensity: number, kind: 'lightning' | 'earth' | 'ultimate'): void {
    const cap = kind === 'ultimate' ? 0.50 : kind === 'lightning' ? 0.45 : 0.40;
    const dur = kind === 'ultimate' ? 0.24 : kind === 'lightning' ? 0.14 : 0.18;
    const clamped = Math.min(cap, Math.max(0, intensity));
    this.screenFlashPeak = Math.max(this.screenFlashAlpha, clamped);
    this.screenFlashAlpha = this.screenFlashPeak;
    this.screenFlashAge = 0;
    this.screenFlashDuration = dur;
    this.screenFlashEl.className = `screen-flash ${kind}`;
    this.screenFlashEl.style.opacity = this.screenFlashAlpha.toFixed(3);
  }

  private updateScreenFlash(realDt: number): void {
    if (this.screenFlashAlpha <= 0.002) return;
    this.screenFlashAge += realDt;
    const t = Math.min(1, this.screenFlashAge / Math.max(0.05, this.screenFlashDuration));
    this.screenFlashAlpha = t >= 1 ? 0 : this.screenFlashPeak * Math.pow(1 - t, 1.85);
    if (this.screenFlashAlpha <= 0.002) this.screenFlashAlpha = 0;
    this.screenFlashEl.style.opacity = this.screenFlashAlpha.toFixed(3);
  }

  /**
   * 標題畫面：每 TITLE_SHOT_SEC 秒切一個近鏡（主角環繞 → 北城牆推軌 → 西南塔環繞 → 石魔像仰視 → 浮空島全景），
   * 鏡頭喺鏡內慢慢移動。以前得一個 68 m 外高空環繞鏡，乜都好細，第一眼睇唔到細節（Gary 2026-12-09）
   */
  private updateTitleCamera(dt: number): void {
    this.titleAngle += dt;
    const SHOT_SEC = 7;
    const shot = Math.floor(this.titleAngle / SHOT_SEC) % 5;
    const k = (this.titleAngle % SHOT_SEC) / SHOT_SEC; // 鏡內進度 0..1
    const e = k * k * (3 - 2 * k);
    const cam = this.camera.camera;
    const p = this.player.position;
    const b = this.bossStartPos;
    if (shot === 0) {
      // 主角：低角度慢慢繞到正面，望胸口
      const a = 2.2 + e * 1.3;
      cam.position.set(p.x + Math.sin(a) * 4.6, p.y + 1.1, p.z + Math.cos(a) * 4.6);
      // 望主角側邊 1.7 m，令主角企喺畫面左三分一，唔俾中間標題字遮住
      cam.lookAt(p.x - Math.cos(a) * 1.7, p.y + 1.15, p.z + Math.sin(a) * 1.7);
    } else if (shot === 1) {
      // 北城牆同主鐘樓：貼地推軌
      cam.position.set(-16 + e * 12, 3.2 + e * 0.8, -11 - e * 2);
      cam.lookAt(8, 6, -24);
    } else if (shot === 2) {
      // 西南圓塔：環繞仰望
      const a = 0.3 + e * 0.9;
      cam.position.set(-18.5 + Math.sin(a) * 15, 4.5 + e * 3, 19 + Math.cos(a) * 15);
      cam.lookAt(-18.5, 8, 19);
    } else if (shot === 3) {
      // 古岩守衛：正面低角度仰視，慢慢推近
      const d = 20 - e * 5;
      cam.position.set(b.x + 3 - e * 6, b.y + 2.2, b.z + d);
      cam.lookAt(b.x + 7.5, b.y + 7, b.z); // 石魔像偏左，避開中間標題
    } else {
      // 浮空島全景（比以前近：48 m）
      const a = 0.6 + e * 0.7;
      cam.position.set(Math.sin(a) * 48, 17 + e * 3, Math.cos(a) * 48);
      cam.lookAt(0, 3, 0);
    }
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
      qualityLevel: this.pipeline.level,
    });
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
        this.skills.juice.setBaseTimeScale(v);
      },
      onLightOrFogChange: () => {
        this.atmosphere.applyLightAndFog(this.tuning.light, this.tuning.fog);
        this.pipeline.setSunDirection(this.atmosphere.sunDiscDirection);
        this.level.applyTuning(this.tuning, this.atmosphere.sunDiscDirection);
        this.syncVfxSceneGrade();
      },
      onBloomChange: () => this.pipeline.applyBloomTuning(this.tuning.bloom),
      onPostChange: () => this.pipeline.applyPostTuning(this.tuning.post),
      onCloudsChange: () => this.level.applyTuning(this.tuning, this.atmosphere.sunDiscDirection),
      onTestShake: () => this.camera.addTrauma(0.6),
      onResetBuildings: () => this.level.destruction.reset(),
      onSkillBurstTest: () => this.skills.triggerBurstTest(this.camera.camera),
      onCameraChange: () => this.applyCameraTuning(),
    });
    bindChargeDebugGui(panel.gui, this.skills.chargeTuning, (k) => { this.debugCharge(k); });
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

  /** 防止主角穿入巨型石魔像多部位碰撞體（經 Rapier 牆體檢查絕不推入牆內） */
  private resolveFighterSeparation(): void {
    if (this.playerHp <= 0) return;
    this.opponent.colliders.resolvePlayerSeparation(
      this.player.body, this.player.collider, this.player.controller,
      this.player.velocity, this.opponent.position, this.opponent.alive,
    );
  }

  /** 除錯防穿模測試（window.__game.debugClipTest）：將主角推向各主島建築面與對手，回報最大穿透深度（須 < 0.03 m） */
  debugClipTest(stepsPerCase = 120): ClipTestReport {
    this.ensureDebugPlaying(true);
    return runDebugClipTest({
      physics: this.physics,
      input: this.input,
      player: this.player,
      avatar: this.avatar,
      opponent: this.opponent,
      playerAlive: this.playerHp > 0,
    }, stepsPerCase);
  }

  /**
   * T13b 手感除錯（window.__game.debugPlayerFeel()）：無敵狀態／剩餘、最近受擊、閃避冷卻、擊退／硬直、
   * 鏡頭距離同 FOV、紅邊不透明度、殘影數，另附目前 shader program 總數（驗 0 新 program 用）。
   */
  debugPlayerFeel(): PlayerFeelReport & { programs: number; playerHp: number } {
    return {
      ...this.playerFeel.report(),
      programs: this.pipeline.renderer.info.programs?.length ?? 0,
      playerHp: this.playerHp,
    };
  }

  /**
   * T13b 模擬 Boss 打中主角（window.__game.debugHurtPlayer(amount?)）：走正式 handleDamage 流程，
   * 擊退方向＝由 Boss 推開；血量唔夠就先補滿，方便連續測試。
   */
  debugHurtPlayer(amount = 340): PlayerFeelReport & { programs: number; playerHp: number } {
    this.ensureDebugPlaying(true);
    if (this.playerHp <= amount) this.playerHp = this.playerMaxHp;
    const pp = this.player.position;
    const kb = new Vector3(pp.x - this.opponent.position.x, 0, pp.z - this.opponent.position.z);
    if (kb.lengthSq() < 1e-4) kb.set(0, 0, 1);
    kb.normalize().multiplyScalar(13).setY(8);
    this.handleDamage({
      targetId: 'player', attackerId: 'opponent', amount, kind: amount >= 150 ? 'earth' : 'ultimate',
      hitPos: pp, knockback: kb, slowSec: 0,
    });
    return this.debugPlayerFeel();
  }

  /** T13b 除錯：下一個物理步強制地面閃避（之後 0.25 秒內 debugHurtPlayer 會觸發完美閃避） */
  debugDodge(): void {
    this.ensureDebugPlaying(true);
    this.player.debugForceDash();
  }

  /** 確保除錯指令呼叫時處於可模擬狀態，且在無 Pointer Lock 時自動切入 debug-fallback */
  private ensureDebugPlaying(disableOppAi = false): void {
    if (!this.input.isPointerLocked) {
      this.debugFallbackActive = true;
      this.input.debugFallback = true;
      this.uiState.pointerLockState = 'debug-fallback';
    }
    if (this.state !== 'playing') {
      const wasTitleOrEnd = this.state === 'title' || this.state === 'ended' || this.state === 'intro';
      this.title.hide();
      this.pause.close();
      this.matchOverlay.hideAll();
      this.pipeline.setPixelRatioOverride(null);
      this.endDelayTimer = -1;
      this.playerHp = Math.max(1, this.playerHp);
      this.state = 'playing';
      this.hud.setVisible(true);
      this.enemyMarker.setVisible(true);
      this.player.controlsEnabled = true;
      this.input.setEnabled(true);
      if (wasTitleOrEnd || disableOppAi) this.opponent.aiEnabled = false;
      this.time.resetClock();
    } else if (disableOppAi) {
      this.opponent.aiEnabled = false;
    }
  }

  /**
   * 除錯瞄準函式（window.__game.debugAim）：
   * 直接設定鏡頭 yaw 與 pitch（弧度，套用 -60° 至 +70° 限制）並更新角色朝向與準星取樣。
   */
  debugAim(yawRad: number, pitchRad: number): DebugAimResult {
    this.camera.setAim(yawRad, pitchRad);
    this.player.faceYaw(this.camera.yaw);
    this.physics.interpolate(1);
    this.camera.update(0, { x: 0, y: 0 }, this.avatar.root.position);
    this.camera.camera.updateMatrixWorld(true);
    const aim = this.skills.samplePlayerAim(this.camera.camera);
    this.skills.lastAim = aim;
    this.syncHud();
    return {
      yaw: this.camera.yaw,
      pitch: this.camera.pitch,
      aimTarget: aim.targetKind,
      distance: Number(aim.distance.toFixed(2)),
      point: {
        x: Number(aim.point.x.toFixed(2)),
        y: Number(aim.point.y.toFixed(2)),
        z: Number(aim.point.z.toFixed(2)),
      },
    };
  }

  /**
   * 除錯開火函式（window.__game.debugFire）：
   * 以目前鏡頭方向（無吸附）發射普攻或所選技能，並回傳命中與傷害／破磚結果。
   */
  debugFire(mode: 'basic' | 'skill'): Promise<DebugFireResult> {
    if (this.skillDemoWatch) this.finishSkillDemoWatch(this.skillDemoWatch);
    this.ensureDebugPlaying(false);
    const hpBefore = this.opponent.hp;

    if (mode === 'basic') {
      const element = this.skills.selectedElement;
      const aim = this.skills.fireBasicNow(true);
      this.syncHud();
      const watchSec = Math.min(1.6, Math.max(0.55, aim.distance / 70 + 0.35));
      return new Promise<DebugFireResult>((resolve) => {
        this.skillDemoWatch = {
          skill: 'basic', mode: 'basic', element, aimTarget: aim.targetKind,
          hpBefore, hitCount: 0, totalDamage: 0, bricksBroken: 0,
          aimLocked: aim.targetKind === 'enemy', distance: Number(aim.distance.toFixed(2)),
          remainingSec: watchSec,
          resolve: resolve as (res: SkillDemoResult | DebugFireResult) => void,
        };
      });
    }

    const { fired, element, aim } = this.skills.castSelectedSkill(true);
    this.syncHud();
    const chargeSec = getChargeDuration(this.skills.chargeTuning, element);
    const watchSec = chargeSec + (element === 'earth' ? 2.6 : element === 'fire' ? 2.4
      : element === 'wind' ? 2.2 : element === 'lightning' ? 2.1 : 1.8);
    return new Promise<DebugFireResult>((resolve) => {
      this.skillDemoWatch = {
        skill: element, mode: 'skill', element, aimTarget: aim.targetKind,
        hpBefore, hitCount: 0, totalDamage: 0, bricksBroken: 0,
        aimLocked: aim.targetKind === 'enemy', distance: Number(aim.distance.toFixed(2)),
        remainingSec: fired ? watchSec : 0.05,
        resolve: resolve as (res: SkillDemoResult | DebugFireResult) => void,
      };
    });
  }

  /**
   * 除錯驗證函式（window.__game.debugSkillDemo）：
   * 先透過 debugAim 精準將過肩鏡頭準星對準對手胸口（完全不用吸附），再開火並回傳命中結果。
   */
  debugSkillDemo(skill: CombatSkillKind): Promise<SkillDemoResult> {
    if (this.skillDemoWatch) this.finishSkillDemoWatch(this.skillDemoWatch);
    this.ensureDebugPlaying(true);
    if (!this.opponent.alive) {
      this.opponent.reset(this.bossStartPos, this.player.position, false);
      this.opponent.aiEnabled = false;
    }

    // 迭代求解過肩鏡頭偏移下的精準 (yaw, pitch)，令準星射線直指巨型石魔像胸口核心（無吸附）
    const pPos = this.player.position;
    this.opponent.getCoreWorldPos(this.tmpCorePos);
    let yaw = Math.atan2(-(this.tmpCorePos.x - pPos.x), -(this.tmpCorePos.z - pPos.z));
    let pitch = -0.18;
    for (let iter = 0; iter < 4; iter++) {
      this.debugAim(yaw, pitch);
      const camPos = this.camera.camera.position;
      const vx = this.tmpCorePos.x - camPos.x;
      const vy = this.tmpCorePos.y - camPos.y;
      const vz = this.tmpCorePos.z - camPos.z;
      yaw = Math.atan2(-vx, -vz);
      pitch = Math.atan2(-vy, Math.hypot(vx, vz));
    }
    this.debugAim(yaw, pitch);

    const hpBefore = this.opponent.hp;
    const dist = Math.hypot(this.tmpCorePos.x - pPos.x, this.tmpCorePos.z - pPos.z);
    if (skill === 'ultimate') {
      this.ultCharge = 100;
      this.syncHud();
    }
    const aim = this.skills.castDemoSkill(skill);
    if (skill === 'ultimate') this.ultCharge = 0;
    this.syncHud();

    const chargeSec = getChargeDuration(this.skills.chargeTuning, skill);
    const watchSec = chargeSec + (skill === 'ultimate' ? 3.9 : skill === 'earth' ? 2.6
      : skill === 'fire' ? 2.4 : skill === 'wind' ? 2.2 : skill === 'lightning' ? 2.1 : 1.8);
    return new Promise<SkillDemoResult>((resolve) => {
      this.skillDemoWatch = {
        skill, mode: 'demo', element: skill, aimTarget: aim.targetKind,
        hpBefore, hitCount: 0, totalDamage: 0, bricksBroken: 0,
        aimLocked: aim.targetKind === 'enemy', distance: Number(dist.toFixed(2)),
        remainingSec: watchSec,
        resolve: resolve as (res: SkillDemoResult | DebugFireResult) => void,
      };
    });
  }

  /**
   * 除錯命中率實測（?debug 下 window.__game.debugHitTest()）：
   * 在相距 15 m 開闊處啟動對手正常 AI，朝對手當前胸口位置（純瞄準、無預判吸附）連射 20 發普攻，
   * 並回報命中率（目標 ≥ 60%）與對手平均／峰值水平移動速度。
   */
  async debugHitTest(shots = 20): Promise<DebugHitTestResult | null> {
    if (!this.debugMode) {
      console.warn('[debugHitTest] 請在網址加上 ?debug 後再使用 debugHitTest');
      return null;
    }
    this.ensureDebugPlaying(false);
    const oppStart = new Vector3(0, sampleIslandHeight(0, -7.5), -7.5);
    const playerStart = new Vector3(0, sampleIslandHeight(0, 7.5), 7.5);
    this.player.teleport(playerStart, 0);
    this.opponent.reset(oppStart, playerStart, false);
    this.opponent.aiEnabled = true;
    this.skills.reset();
    this.playerHp = this.playerMaxHp;

    let hits = 0;
    let speedSum = 0;
    let speedSamples = 0;
    let peakSpeed = 0;
    const unsub = this.uiState.onHit((kind, damage, isEnemy) => {
      if (kind === 'basic' && isEnemy && damage > 0) hits++;
    });

    const aimAtOpponentNow = (): void => {
      const pPos = this.player.position;
      this.opponent.getCoreWorldPos(this.tmpCorePos);
      let yaw = Math.atan2(-(this.tmpCorePos.x - pPos.x), -(this.tmpCorePos.z - pPos.z));
      let pitch = -0.18;
      for (let iter = 0; iter < 3; iter++) {
        this.debugAim(yaw, pitch);
        const camPos = this.camera.camera.position;
        const vx = this.tmpCorePos.x - camPos.x;
        const vy = this.tmpCorePos.y - camPos.y;
        const vz = this.tmpCorePos.z - camPos.z;
        yaw = Math.atan2(-vx, -vz);
        pitch = Math.atan2(-vy, Math.hypot(vx, vz));
      }
      this.debugAim(yaw, pitch);
    };

    const prevHook = this.frameHook;
    this.frameHook = (dt: number) => {
      prevHook?.(dt);
      const v = this.opponent.velocity;
      const spd = Math.hypot(v.x, v.z);
      speedSum += spd;
      speedSamples++;
      if (spd > peakSpeed) peakSpeed = spd;
    };

    try {
      for (let i = 0; i < shots; i++) {
        if (!this.opponent.alive) this.opponent.hp = this.opponent.maxHp;
        aimAtOpponentNow();
        this.skills.fireBasicNow(true);
        await new Promise<void>((r) => window.setTimeout(r, 260));
      }
      await new Promise<void>((r) => window.setTimeout(r, 450));
    } finally {
      this.frameHook = prevHook;
      unsub();
    }

    const hitRate = shots > 0 ? hits / shots : 0;
    const avgSpeed = speedSamples > 0 ? speedSum / speedSamples : 0;
    const result: DebugHitTestResult = {
      shots,
      hits,
      hitRate: Number((hitRate * 100).toFixed(1)),
      avgSpeed: Number(avgSpeed.toFixed(2)),
      peakSpeed: Number(peakSpeed.toFixed(2)),
      passed: hitRate >= 0.6 && avgSpeed <= 3.5 && peakSpeed <= 7.2,
    };
    console.log(
      `[debugHitTest] 命中: ${result.hits}/${result.shots} (${result.hitRate}%) | 對手平均速度: ${result.avgSpeed} m/s | 峰值速度: ${result.peakSpeed} m/s | 達標: ${result.passed ? '是' : '否'}`,
      result,
    );
    return result;
  }

  private updateSkillDemoWatch(gameDt: number): void {
    const w = this.skillDemoWatch;
    if (!w) return;
    w.remainingSec -= Math.max(0, gameDt);
    const basicDone = w.mode === 'basic' && (w.hitCount > 0 || w.bricksBroken > 0);
    if (w.remainingSec <= 0 || !this.opponent.alive || basicDone) {
      this.finishSkillDemoWatch(w);
    }
  }

  private finishSkillDemoWatch(w: SkillDemoWatch): void {
    if (this.skillDemoWatch === w) this.skillDemoWatch = null;
    if (w.mode === 'basic' || w.mode === 'skill') {
      const fireRes: DebugFireResult = {
        mode: w.mode,
        element: (w.element === 'ultimate' ? this.skills.selectedElement : w.element),
        fired: true,
        aimTarget: w.aimTarget,
        distance: w.distance,
        hit: w.totalDamage > 0 || w.bricksBroken > 0,
        hitCount: w.hitCount,
        totalDamage: w.totalDamage,
        bricksBroken: w.bricksBroken,
        hpBefore: w.hpBefore,
        hpAfter: this.opponent.hp,
      };
      console.log(
        `[debugFire] mode=${fireRes.mode} elem=${fireRes.element} | 命中: ${fireRes.hit ? '是' : '否'} | 傷害: ${fireRes.totalDamage} | 破磚: ${fireRes.bricksBroken} | 準星目標: ${fireRes.aimTarget} | 距離: ${fireRes.distance}m`,
        fireRes,
      );
      w.resolve(fireRes);
      return;
    }

    const res: SkillDemoResult = {
      skill: w.element,
      hit: w.totalDamage > 0,
      hitCount: w.hitCount,
      totalDamage: w.totalDamage,
      hpBefore: w.hpBefore,
      hpAfter: this.opponent.hp,
      aimLocked: w.aimLocked,
      distance: w.distance,
    };
    console.log(
      `[debugSkillDemo] skill=${res.skill} | 命中: ${res.hit ? '是' : '否'} | 傷害: ${res.totalDamage} (${res.hitCount} 次) | 對手 HP: ${res.hpBefore} -> ${res.hpAfter} | 瞄準紅點: ${res.aimLocked} | 距離: ${res.distance}m`,
      res,
    );
    w.resolve(res);
  }

  /**
   * 除錯量度函式（window.__game.debugSampleColor）：
   * 以畫布左上角為原點（CSS 像素座標，自動依 DPR 映射至繪圖緩衝區），取 [x, y, w, h] 區域平均 sRGB。
   * 優先同步補繪一幀並以 WebGL readPixels 讀取後處理最終畫面；若失敗則改用 2D canvas + toDataURL 備援。
   */
  debugSampleColor(x: number, y: number, w: number, h: number): ColorSampleResult {
    this.pipeline.render(0);
    const canvas = this.pipeline.renderer.domElement;
    const gl = this.pipeline.renderer.getContext();
    const bufW = canvas.width;
    const bufH = canvas.height;
    const cssW = Math.max(1, canvas.clientWidth || bufW);
    const cssH = Math.max(1, canvas.clientHeight || bufH);
    const scaleX = bufW / cssW;
    const scaleY = bufH / cssH;

    const px = Math.max(0, Math.min(bufW - 1, Math.round(x * scaleX)));
    const py = Math.max(0, Math.min(bufH - 1, Math.round(y * scaleY)));
    const pw = Math.max(1, Math.min(bufW - px, Math.round(w * scaleX)));
    const ph = Math.max(1, Math.min(bufH - py, Math.round(h * scaleY)));
    const count = pw * ph;

    // 優先使用 WebGL readPixels（注意 WebGL Y 軸由底部起算，需上下翻轉）
    const pixels = new Uint8Array(count * 4);
    const glY = bufH - py - ph;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(px, glY, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let aSum = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      rSum += pixels[i] ?? 0;
      gSum += pixels[i + 1] ?? 0;
      bSum += pixels[i + 2] ?? 0;
      aSum += pixels[i + 3] ?? 0;
    }

    if (aSum > 0) {
      const r = Math.round(rSum / count);
      const g = Math.round(gSum / count);
      const b = Math.round(bSum / count);
      const a = Math.round(aSum / count);
      return {
        r, g, b, a,
        hex: `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`,
        samples: count,
        method: 'readPixels',
        preserveDrawingBuffer: this.pipeline.preserveDrawingBuffer,
      };
    }

    // 備援：透過 preserveDrawingBuffer 搭配離屏 2D canvas 與 toDataURL 擷取平均色
    const tmp = document.createElement('canvas');
    tmp.width = pw;
    tmp.height = ph;
    const ctx = tmp.getContext('2d');
    if (ctx) {
      ctx.drawImage(canvas, px, py, pw, ph, 0, 0, pw, ph);
      const img = ctx.getImageData(0, 0, pw, ph).data;
      rSum = 0; gSum = 0; bSum = 0; aSum = 0;
      for (let i = 0; i < img.length; i += 4) {
        rSum += img[i] ?? 0;
        gSum += img[i + 1] ?? 0;
        bSum += img[i + 2] ?? 0;
        aSum += img[i + 3] ?? 0;
      }
    }
    const r = Math.round(rSum / count);
    const g = Math.round(gSum / count);
    const b = Math.round(bSum / count);
    const a = Math.round(aSum / count);
    return {
      r, g, b, a,
      hex: `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`,
      samples: count,
      method: 'canvas2d',
      preserveDrawingBuffer: this.pipeline.preserveDrawingBuffer,
      dataUrl: canvas.toDataURL('image/png'),
    };
  }

  /** 綁定建築倒塌／大碎片落地、主角飛行降落之共用 00GameDevs 特效 */
  private wireWorldVfxHooks(): void {
    this.level.destruction.onCollapse = (ev) => {
      if (ev.phase === 'impact') {
        this.vfx.spawn('presets/smoke-puff', { position: ev.position, size: 0.7 + ev.intensity * 0.65, color: '#c8bfb2' });
        this.vfx.spawn('presets/shockwave', { position: ev.position, size: 0.52 + ev.intensity * 0.42, color: '#e6c9a2' });
      } else {
        this.vfx.spawn('presets/smoke-puff', { position: ev.position, size: 0.58, color: '#c8bfb2' });
      }
    };
    this.player.onFlightExit(() => {
      this.vfx.spawn('presets/smoke-puff', { position: this.player.position, size: 0.52, color: '#cfc7be' });
    });
  }

  /**
   * 除錯特效預覽（?debug 下透過 window.__game.debugVfx(id, x?, z?) 於鏡頭前方生成任意 00GameDevs 特效）。
   * 支援完整 ID（如 presets/shockwave）、短名稱（如 shockwave）與 impact-frame。
   */
  debugVfx(id: string, x?: number, z?: number): VfxHandle | 'impact-frame' | null {
    if (!this.debugMode) {
      console.warn('[debugVfx] 請在網址加上 ?debug 後再使用 debugVfx');
      return null;
    }
    this.ensureDebugPlaying(true);
    if (id === 'impact-frame' || id === 'standalone/impact-frame') {
      this.pipeline.triggerImpactFrame();
      return 'impact-frame';
    }
    const resolved = resolveVfxId(id);
    if (!resolved) {
      console.warn(`[debugVfx] 未知特效 ID: "${id}"，可用清單:`, [...VFX_IDS, 'standalone/impact-frame']);
      return null;
    }
    const cam = this.camera.camera;
    const fwd = new Vector3();
    cam.getWorldDirection(fwd);
    const meta = VFX_LIBRARY[resolved];
    const hasCoords = typeof x === 'number' && Number.isFinite(x) && typeof z === 'number' && Number.isFinite(z);
    const px = hasCoords ? x : cam.position.x + fwd.x * 10;
    const pz = hasCoords ? z : cam.position.z + fwd.z * 10;
    const groundY = sampleIslandHeight(px, pz);
    const isAirborne = meta.category === 'projectile' || meta.category === 'beam' || meta.category === 'shield';
    const pos = new Vector3(px, isAirborne ? Math.max(groundY + 1.4, cam.position.y - 0.2) : groundY + 0.05, pz);

    const endPos = pos.clone().addScaledVector(fwd, 12);
    return this.vfx.spawn(resolved, {
      position: pos,
      direction: fwd,
      travelSpeed: meta.category === 'projectile' ? 14 : undefined,
      endpoints: meta.category === 'beam' ? [pos, endPos] : undefined,
      progressMode: meta.category === 'indicator' ? 'auto' : undefined,
      groundY,
    });
  }

  /**
   * 除錯蓄力預覽（?debug 下呼叫 window.__game.debugCharge(kind)）：
   * 原地完整播放指定法術的蓄力法陣、元素特效與釋放閃光，但不發射彈體與傷害。
   */
  debugCharge(kind: CastChargeKind = 'ultimate'): DebugChargeResult | null {
    if (!this.debugMode) {
      console.warn('[debugCharge] 請在網址加上 ?debug 後再使用 debugCharge');
      return null;
    }
    this.ensureDebugPlaying(true);
    const res = this.skills.debugCharge(kind);
    console.log(
      `[debugCharge] kind=${res.kind} | duration=${res.durationSec}s | drawCalls=${res.drawCalls} | telegraph=${res.hasTargetTelegraph}`,
      res,
    );
    return res;
  }

  /**
   * 音訊除錯（window.__game.debugAudio()）：AudioContext 狀態、播放中聲音數（上限 24）、循環聲數、
   * 限幅後峰值電平（dBFS）、限流／順延統計、音樂對戰強度、飛行風聲強度、音量設定。
   */
  debugAudio(): AudioDebugReport {
    return gameAudio.debugReport();
  }

  /**
   * 除錯效能分析（?debug 下呼叫 window.__game.debugPerf()）：
   * 遍歷場景統計各頂層群組之 Draw Calls、三角形數與陰影投射量，並輸出 renderer.info。
   */
  debugPerf(): PerfDebugReport | null {
    if (!this.debugMode) {
      console.warn('[debugPerf] 請在網址加上 ?debug 後再使用 debugPerf');
      return null;
    }
    const report = collectPerfDebugReport(
      this.scene,
      this.pipeline.renderer,
      {
        sky: this.atmosphere.sky,
        clouds: this.level.cloudSea.group,
        avatar: this.avatar.root,
        opponent: this.opponent.root,
        vfx: this.vfx.group,
        skills: this.skills.group,
      },
      {
        quality: this.pipeline.level,
        renderScale: this.pipeline.dynamicRes.scale,
        pixelRatio: Number(this.pipeline.pixelRatio.toFixed(2)),
      },
    );
    console.group(`[debugPerf] quality=${report.quality} | scale=${report.renderScale} | pr=${report.pixelRatio}`);
    console.table(report.groups);
    console.log('Scene Walk Total:', report.sceneTotal);
    console.log('renderer.info:', report.rendererInfo);
    console.groupEnd();
    return report;
  }

  /**
   * 除錯 Boss 招式觸發（?debug 下呼叫 window.__game.debugBoss('smash'|'sweep'|'throw'|'beam'|'idle')）：
   * 立即令巨型石魔像對準玩家並施放指定招式（含完整預警、特效、建築破壞與地形裂縫），或切回待機。
   */
  debugBoss(action: BossDebugAction = 'smash'): { ok: boolean; action: BossDebugAction; state: string; hp: number } {
    this.ensureDebugPlaying(action === 'idle');
    if (!this.opponent.alive) {
      this.opponent.reset(this.bossStartPos, this.player.position, false);
    }
    this.opponent.aiEnabled = false;
    const ok = this.opponent.forceDebugAction(
      action,
      this.player.position,
      this.playerHp > 0,
      (ev) => this.handleDamage(ev),
    );
    this.syncHud();
    const res = { ok, action, state: this.opponent.state, hp: this.opponent.hp };
    console.log(`[debugBoss] action=${action} | state=${res.state} | hp=${res.hp}`, res);
    return res;
  }

  /**
   * 除錯 Boss 首次出招卡頓檢測（?debug 下呼叫 window.__game.debugBossFirstUse()）：
   * 依序施放重拳砸地、掃擊、投石、核心光束各一次並量測最慢單幀耗時（目標 ≤ 33 ms）與新編譯 program 數。
   */
  async debugBossFirstUse(): Promise<BossFirstUseReport | null> {
    if (!this.debugMode) {
      console.warn('[debugBossFirstUse] 請在網址加上 ?debug 後再使用 debugBossFirstUse');
      return null;
    }
    this.ensureDebugPlaying(true);
    if (!this.opponent.alive) {
      this.opponent.reset(this.bossStartPos, this.player.position, false);
    }
    this.opponent.aiEnabled = false;
    const report = await runBossFirstUseTest(
      (kind) => this.opponent.forceDebugAction(
        kind, this.player.position, this.playerHp > 0, (ev) => this.handleDamage(ev),
      ),
      () => {
        this.opponent.forceDebugAction('idle', this.player.position, true, () => {});
        this.syncHud();
      },
      this.pipeline.renderer,
      this.scene,
      33,
    );
    this.lastFirstUsePrograms = report.newPrograms;
    return report;
  }

  /**
   * 除錯首次出招新編譯 shader program 報告（window.__game.debugFirstUsePrograms()）：
   * 回傳上一次 debugBossFirstUse 期間新編譯的 program 數與對應場景物件路徑（目標 0 個）。
   */
  debugFirstUsePrograms(): FirstUseProgramsReport {
    if (!this.lastFirstUsePrograms) {
      const total = this.pipeline.renderer.info.programs?.length ?? 0;
      console.warn('[debugFirstUsePrograms] 尚未執行 debugBossFirstUse()，先回傳目前 program 總數');
      return { newProgramCount: 0, totalBefore: total, totalAfter: total, passed: true, programs: [] };
    }
    return this.lastFirstUsePrograms;
  }

  /**
   * 除錯 Boss 發光面積佔比量度（window.__game.debugBossGlowRatio()）：
   * 將 Boss 單獨渲染至 256×256 RenderTarget，計算自發光像素佔 Boss 可見像素百分比（目標 ≤ 8%）。
   */
  debugBossGlowRatio(): number {
    this.opponent.root.updateMatrixWorld(true);
    return measureBossGlowRatio(
      this.pipeline.renderer,
      this.scene,
      this.opponent.root,
      this.opponent.position,
      this.opponent.yaw,
    );
  }

  /**
   * 除錯場景可見燈數監控（window.__game.debugLightCount()）：
   * 回傳目前場景對主鏡頭的可見燈數（按類型）及自載入以來是否曾變動與變動紀錄。
   */
  debugLightCount(): LightCountReport {
    const report = this.lightMonitor.report(
      this.scene,
      this.camera.camera,
      this.vfx.lightPoolSize,
      this.vfx.activeProxyCount,
    );
    const c = report.current;
    console.log(
      `[debugLightCount] total=${c.total} (dir=${c.directional}, point=${c.point}, spot=${c.spot}, hemi=${c.hemisphere}) | 燈池=${report.poolSize} | 活躍代理燈=${report.activeProxyLights} | 曾變動: ${report.changed ? '是' : '否'} (已檢 ${report.framesChecked} 幀)`,
      report,
    );
    return report;
  }

  /**
   * T10a 石材與光照固定機位驗收（?debug 下呼叫 window.__game.debugStoneReport()）：
   * 將玩家移至 (-14, 3, 8)、鏡頭設為 yaw 2.4 / pitch -0.1，同步渲染並回傳塔身暗面、岩石與地面三區平均色。
   */
  debugStoneReport(): StoneDebugReport {
    this.ensureDebugPlaying(true);
    this.player.teleport(new Vector3(-14, 3, 8), 2.4);
    this.camera.setAim(2.4, -0.1);
    this.physics.interpolate(1);
    this.camera.update(0, { x: 0, y: 0 }, this.avatar.root.position);
    this.camera.camera.updateMatrixWorld(true);
    this.level.update(0, this.time.elapsed, this.camera.camera);
    this.pipeline.render(0);

    const w = Math.max(1, this.canvasEl.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvasEl.clientHeight || window.innerHeight);
    const sampleRegion = (rx: number, ry: number, rw: number, rh: number): StoneSampleRegion => {
      const rect = {
        x: Math.round(w * rx),
        y: Math.round(h * ry),
        w: Math.max(8, Math.round(w * rw)),
        h: Math.max(8, Math.round(h * rh)),
      };
      return { rect, color: this.debugSampleColor(rect.x, rect.y, rect.w, rect.h) };
    };

    const towerShadow = sampleRegion(0.44, 0.34, 0.08, 0.12);
    const rock = sampleRegion(0.68, 0.56, 0.08, 0.08);
    const ground = sampleRegion(0.46, 0.78, 0.10, 0.08);

    // T10a2：對準最近嘅 lib-angular-rock 取樣（優先同一機位視野內最近實例，無則暫時轉鏡對準後還原）
    const rockLib = this.sampleNearestLibRock(sampleRegion);

    const report: StoneDebugReport = {
      playerPos: { x: -14, y: 3, z: 8 },
      camera: { yaw: Number(this.camera.yaw.toFixed(3)), pitch: Number(this.camera.pitch.toFixed(3)) },
      viewport: { w, h },
      towerShadow,
      rock,
      rockLib,
      ground,
    };
    console.log(
      `[debugStoneReport] 塔身暗面=${report.towerShadow.color.hex} | 岩石=${report.rock.color.hex} | lib岩=${report.rockLib.color.hex} | 地面=${report.ground.color.hex}`,
      report,
    );
    return report;
  }

  private sampleNearestLibRock(
    sampleRegion: (rx: number, ry: number, rw: number, rh: number) => StoneSampleRegion,
  ): StoneRockLibSample {
    let rockMesh: InstancedMesh | null = null;
    this.scene.traverse((o) => {
      if (rockMesh || !(o instanceof InstancedMesh) || o.count <= 0) return;
      if (o.name === 'lib-angular-rock-0' || o.name.startsWith('lib-angular-rock-')) rockMesh = o;
    });
    if (!rockMesh) return sampleRegion(0.68, 0.56, 0.08, 0.08);

    const mesh = rockMesh as InstancedMesh;
    mesh.updateMatrixWorld(true);
    const cam = this.camera.camera;
    const camPos = cam.position;
    const m = new Matrix4();
    const wp = new Vector3();
    const ndc = new Vector3();
    let bestInView: { pos: Vector3; dist: number; rx: number; ry: number } | null = null;
    let bestGlobal: { pos: Vector3; dist: number } | null = null;

    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      wp.setFromMatrixPosition(m).applyMatrix4(mesh.matrixWorld);
      wp.y += 0.55;
      const dist = wp.distanceTo(camPos);
      if (!bestGlobal || dist < bestGlobal.dist) bestGlobal = { pos: wp.clone(), dist };
      ndc.copy(wp).project(cam);
      if (ndc.z > -1 && ndc.z < 1 && Math.abs(ndc.x) < 0.88 && Math.abs(ndc.y) < 0.88) {
        if (!bestInView || dist < bestInView.dist) {
          bestInView = { pos: wp.clone(), dist, rx: (ndc.x + 1) * 0.5, ry: (1 - ndc.y) * 0.5 };
        }
      }
    }

    if (bestInView) {
      const rw = 0.045;
      const rh = 0.055;
      const s = sampleRegion(
        Math.max(0.02, Math.min(1 - rw - 0.02, bestInView.rx - rw * 0.5)),
        Math.max(0.02, Math.min(1 - rh - 0.02, bestInView.ry - rh * 0.5)),
        rw,
        rh,
      );
      return {
        ...s,
        worldPos: { x: Number(bestInView.pos.x.toFixed(2)), y: Number(bestInView.pos.y.toFixed(2)), z: Number(bestInView.pos.z.toFixed(2)) },
        distance: Number(bestInView.dist.toFixed(2)),
        aimed: false,
      };
    }

    if (bestGlobal) {
      const prevPos = cam.position.clone();
      const prevQuat = cam.quaternion.clone();
      const dir = camPos.clone().sub(bestGlobal.pos).normalize();
      cam.position.copy(bestGlobal.pos).addScaledVector(dir, 4.2);
      cam.position.y = Math.max(cam.position.y, bestGlobal.pos.y + 0.8);
      cam.lookAt(bestGlobal.pos);
      cam.updateMatrixWorld(true);
      this.pipeline.render(0);
      const s = sampleRegion(0.47, 0.47, 0.06, 0.06);
      cam.position.copy(prevPos);
      cam.quaternion.copy(prevQuat);
      cam.updateMatrixWorld(true);
      this.pipeline.render(0);
      return {
        ...s,
        worldPos: { x: Number(bestGlobal.pos.x.toFixed(2)), y: Number(bestGlobal.pos.y.toFixed(2)), z: Number(bestGlobal.pos.z.toFixed(2)) },
        distance: Number(bestGlobal.dist.toFixed(2)),
        aimed: true,
      };
    }
    return sampleRegion(0.68, 0.56, 0.08, 0.08);
  }

  /**
   * T10d 雲海柔化固定機位驗收（?debug 下呼叫 window.__game.debugCloudReport()）：
   * 固定俯瞰主島與雲海鏡頭，同步渲染並回傳雲區域平均色、分區色樣、雲海與全場景 draw calls。
   */
  debugCloudReport(): CloudDebugReport {
    this.ensureDebugPlaying(true);
    const cam = this.camera.camera;
    const prevPos = cam.position.clone();
    const prevQuat = cam.quaternion.clone();
    const camPos = { x: 0, y: 34, z: 62 };
    const lookTarget = { x: 0, y: -7, z: -14 };
    cam.position.set(camPos.x, camPos.y, camPos.z);
    cam.lookAt(lookTarget.x, lookTarget.y, lookTarget.z);
    cam.updateMatrixWorld(true);
    this.pipeline.render(0);

    const w = Math.max(1, this.canvasEl.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvasEl.clientHeight || window.innerHeight);
    const sampleRegion = (rx: number, ry: number, rw: number, rh: number): StoneSampleRegion => {
      const rect = {
        x: Math.round(w * rx),
        y: Math.round(h * ry),
        w: Math.max(8, Math.round(w * rw)),
        h: Math.max(8, Math.round(h * rh)),
      };
      return { rect, color: this.debugSampleColor(rect.x, rect.y, rect.w, rect.h) };
    };

    const sunlitCloud = sampleRegion(0.08, 0.36, 0.18, 0.22);
    const shadowCloud = sampleRegion(0.74, 0.42, 0.18, 0.22);
    const islandMist = sampleRegion(0.28, 0.62, 0.16, 0.16);
    const lowerSea = sampleRegion(0.18, 0.78, 0.64, 0.18);
    const cloudAverage = this.debugSampleColor(
      Math.round(w * 0.08),
      Math.round(h * 0.72),
      Math.max(16, Math.round(w * 0.84)),
      Math.max(16, Math.round(h * 0.24)),
    );
    const cloudDrawCalls = this.level.cloudSea.getActiveDrawCalls();
    const totalDrawCalls = this.pipeline.stats.drawCalls;
    const shaderFailures = this.debugMode ? runShaderCheck(this.pipeline.renderer, this.scene, cam).length : 0;

    // 保留固定鏡頭一幀供截圖檢視後若需要可由遊戲迴圈自動接回
    cam.position.copy(prevPos);
    cam.quaternion.copy(prevQuat);
    cam.updateMatrixWorld(true);

    const report: CloudDebugReport = {
      camera: { pos: camPos, lookAt: lookTarget },
      viewport: { w, h },
      quality: this.pipeline.level,
      cloudDrawCalls,
      totalDrawCalls,
      shaderFailures,
      cloudAverage,
      regions: { sunlitCloud, shadowCloud, islandMist, lowerSea },
    };
    console.log(
      `[debugCloudReport] quality=${report.quality} | cloudAvg=${report.cloudAverage.hex} | sunlit=${sunlitCloud.color.hex} | shadow=${shadowCloud.color.hex} | cloudDC=${cloudDrawCalls} | totalDC=${totalDrawCalls} | shaderErr=${shaderFailures}`,
      report,
    );
    return report;
  }

  /**
   * 除錯地面細節報告（window.__game.debugGroundReport()）：
   * 切換至固定近景與俯瞰鏡頭取樣地面／草地／石路平均色，並回傳草、花、細節實例數與 draw calls。
   */
  debugGroundReport(): GroundDebugReport {
    const report = runGroundDebugReport({
      camera: this.camera.camera,
      renderer: this.pipeline.renderer,
      ground: this.level.ground,
      quality: this.pipeline.level,
      renderOnce: () => this.pipeline.render(0),
      sampleColor: (x, y, w, h) => this.debugSampleColor(x, y, w, h),
    });
    console.log(
      `[debugGroundReport] quality=${report.quality} | nearGround=${report.near.groundAvgColor.hex} | benchGround=${report.playerBench.groundAvgColor.hex} | nearGrass=${report.near.grassPatchColor.hex} | overview=${report.overview.islandAvgColor.hex} | maxGrass=${report.maxHeight.grassOverallMaxM}m | maxFlower=${report.maxHeight.flowerMaxM}m | heap=${report.memory.jsHeapUsedMB ?? 'n/a'}MB (groundBuf=${report.memory.groundBuffersKB.totalKB}KB) | nearDC=${report.drawCalls.nearFrameDrawCalls}`,
      report,
    );
    return report;
  }

  /**
   * T15b 地面石板與泥地表面除錯（?debug 下呼叫 window.__game.debugGroundSurface()）：
   * 回傳 draw calls、石板／碎石／草花各類實例數與 shader program 數。
   */
  debugGroundSurface(): GroundSurfaceDebugReport {
    const report = runGroundSurfaceDebug(this.pipeline.renderer, this.level.ground, this.pipeline.level);
    console.log(
      `[debugGroundSurface] quality=${report.quality} | groundDC=${report.drawCalls.groundMeshesVisible} | frameDC=${report.drawCalls.frameTotalDrawCalls} | surfaceInst=${report.instances.surfaceTotal} (slabs=${report.instances.flagstones}, curbs=${report.instances.curbs}, gravel=${report.instances.roadsideGravel}) | programs=${report.programs.rendererTotal} (groundMats=${report.programs.groundMaterials})`,
      report,
    );
    return report;
  }

  /**
   * T15a 建築石面細節除錯（?debug 下呼叫 window.__game.debugBuildingSurface(focus?)）：
   * 回傳建築破壞系統用咗嘅材質數、program 數與 2–6 m 近距截圖建議點位；可傳入索引或點位 id 立即移鏡檢視。
   */
  debugBuildingSurface(focus?: number | string): BuildingSurfaceDebugReport {
    if (focus !== undefined) this.ensureDebugPlaying(true);
    const report = collectBuildingSurfaceReport({
      destructionGroup: this.level.destruction.group,
      renderer: this.pipeline.renderer,
      camera: this.camera.camera,
      quality: this.pipeline.level,
      focus,
      renderOnce: () => this.pipeline.render(0),
    });
    console.log(
      `[debugBuildingSurface] quality=${report.quality} | materials=${report.materialCount} (bricks=${report.materialBreakdown.bricks}, arch=${report.materialBreakdown.archParts}, shards=${report.materialBreakdown.fractureShards}) | programs=${report.programCount} (buildingStone=${report.buildingProgramCount}) | shots=${report.closeupShots.length}`,
      report,
    );
    return report;
  }

  /**
   * 除錯場景佈置巡覽（window.__game.debugSetpieces()）：
   * 鏡頭依次由主島中心玩家視角出發，並於 25–40 m 遠觀各條瀑布與石拱橋，回傳數量、Draw Calls 與三角形數。
   */
  async debugSetpieces(holdMs = 1000): Promise<SetpieceDebugReport> {
    const stops = this.level.setpieces.getDebugStops();
    const visited: string[] = [];
    const cam = this.camera.camera;
    const prevPos = cam.position.clone();
    const prevQuat = cam.quaternion.clone();
    try {
      for (const stop of stops) {
        this.setpieceCamStop = stop;
        cam.position.copy(stop.camPos);
        cam.lookAt(stop.target);
        cam.updateMatrixWorld(true);
        visited.push(stop.id);
        const dist = stop.camPos.distanceTo(stop.target).toFixed(1);
        console.log(
          `[debugSetpieces] ${stop.kind}: ${stop.label} (${stop.id}) | dist=${dist}m | target=(${stop.target.x.toFixed(1)}, ${stop.target.y.toFixed(1)}, ${stop.target.z.toFixed(1)})`,
        );
        await new Promise<void>((resolve) => window.setTimeout(resolve, Math.max(0, holdMs)));
      }
    } finally {
      this.setpieceCamStop = null;
      cam.position.copy(prevPos);
      cam.quaternion.copy(prevQuat);
      cam.updateMatrixWorld(true);
    }
    const report = this.level.setpieces.buildDebugReport(visited);
    console.log(
      `[debugSetpieces] quality=${report.quality} | 瀑布=${report.waterfalls.count} (${report.waterfalls.drawCalls} DC) | 石橋=${report.bridges.count} (${report.bridges.drawCalls} DC) | 島邊霧層=${report.edgeMist.count} (${report.edgeMist.drawCalls} DC) | 總DC=${report.totalDrawCalls} | 總三角形=${report.totalTriangles}`,
      report,
    );
    return report;
  }

  /**
   * T14b 大招天地變色＋儲能魔法陣自動展示（?debug 下呼叫 window.__game.debugUltShow(seconds)）：
   * 以真實時間播放天地變色（0→1→0）、天頂旋轉雲渦、雲隙電光與多層儲能魔法陣匯聚，方便截圖與驗收。
   */
  async debugUltShow(seconds = 3.2): Promise<{
    durationSec: number;
    peakSkyWeight: number;
    chargeDrawCalls: number;
    lightsChanged: boolean;
  }> {
    this.ensureDebugPlaying(true);
    const dur = Math.max(0.6, seconds);
    const anchor = this.player.position.clone();
    this.ultSkyShift.setCenter(anchor);
    this.ultChargeShow.start(anchor);

    let peakWeight = 0;
    let peakDC = 0;
    let stopped = false;
    const startMs = performance.now();
    let prevMs = startMs;

    await new Promise<void>((resolve) => {
      const tick = (now: number): void => {
        const realDt = Math.min(0.05, Math.max(0.001, (now - prevMs) / 1000));
        prevMs = now;
        const elapsed = (now - startMs) / 1000;
        const u = Math.min(1, elapsed / dur);

        // 天地變色曲線：前 22% 迅速壓暗變紫、中段維持滿載、尾段 20% 完整還原至 0
        const w = u < 0.22
          ? u / 0.22
          : u < 0.80
            ? 1.0
            : Math.max(0, 1 - (u - 0.80) / 0.20);
        this.ultSkyShift.setCenter(this.player.position);
        this.ultSkyShift.setWeight(w);
        this.ultSkyShift.update(realDt);
        if (w > peakWeight) peakWeight = w;

        // 儲能進度：前 80% 由 0→1（尾段觸發強光收縮），之後平滑收尾
        this.ultChargeShow.setPosition(this.player.position);
        if (u < 0.80) {
          this.ultChargeShow.setProgress(Math.min(1, u / 0.80));
        } else if (!stopped) {
          stopped = true;
          this.ultChargeShow.setProgress(1);
          this.ultChargeShow.stop();
        }
        this.ultChargeShow.update(realDt);
        peakDC = Math.max(peakDC, this.ultChargeShow.getActiveDrawCalls());

        if (elapsed >= dur + 0.38) {
          this.ultSkyShift.setWeight(0);
          this.ultChargeShow.reset();
          resolve();
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    const lightRep = this.debugLightCount();
    return {
      durationSec: dur,
      peakSkyWeight: Number(peakWeight.toFixed(3)),
      chargeDrawCalls: peakDC,
      lightsChanged: lightRep.changed,
    };
  }

  /**
   * T14c 大招電影式前搖驗收（?debug 下呼叫 window.__game.debugUltCinematic()）：
   * 自動充滿大招能量，行同按 F 完全一樣嘅路徑，全程量度並回報——
   * 各段實際時間、前搖期間最低／平均 FPS、輸入是否全程鎖定、世界／主角時間倍率、
   * 天地變色峰值同最終是否還原、HUD 是否隱藏，以及燈數同 shader program 有冇變。
   */
  async debugUltCinematic(): Promise<{
    shots: typeof ULT_CAM_SHOTS;
    plannedSec: { windup: number; releaseToFinale: number; skyFade: number; worldSlow: number };
    measuredSec: { release: number; cameraReturned: number; inputUnlocked: number; skyRestored: number; total: number };
    fps: { min: number; avg: number; frames: number };
    windupWorldTimeRatio: number;
    windupHeroTimeRatio: number;
    inputLockedThroughWindup: boolean;
    inputUnlockedAfter: boolean;
    hudHiddenThroughWindup: boolean;
    playerHpUnchangedInWindup: boolean;
    peakSkyWeight: number;
    finalSkyWeight: number;
    lightsChanged: boolean;
    programsBefore: number;
    programsAfter: number;
    newPrograms: number;
  }> {
    this.ensureDebugPlaying(false);
    if (this.ultCinematic.active) this.ultCinematic.cancel();
    const renderer = this.pipeline.renderer;
    const programsBefore = renderer.info.programs?.length ?? 0;
    const lightsBefore = this.lightMonitor.report(this.scene, this.camera.camera, this.vfx.lightPoolSize, this.vfx.activeProxyCount);

    this.ultCharge = 100;
    this.syncHud();
    const hpBefore = this.playerHp;
    this.beginUltCinematic();

    let frames = 0;
    let dtSum = 0;
    let dtMax = 0;
    let worldSum = 0;
    let heroSum = 0;
    let realSum = 0;
    let lockedAll = true;
    let hudHiddenAll = true;
    let peakSky = 0;
    let releaseAt = -1;
    let camReturnAt = -1;
    let unlockAt = -1;
    let hpSame = true;
    const startMs = performance.now();
    let prevMs = startMs;

    await new Promise<void>((resolve) => {
      const tick = (now: number): void => {
        const dt = (now - prevMs) / 1000;
        prevMs = now;
        const dir = this.ultCinematic;
        const t = dir.elapsed;
        peakSky = Math.max(peakSky, this.ultSkyShift.getWeight());
        if (dir.inWindup) {
          // 只計前搖期間（暫停時唔計）
          if (this.state === 'playing' && dt > 0 && dt < 0.5) {
            frames++;
            dtSum += dt;
            dtMax = Math.max(dtMax, dt);
            worldSum += this.time.delta;
            heroSum += this.time.heroDelta;
            realSum += this.time.realDelta;
          }
          if (!this.input.isCinematicLocked || this.input.isDown('moveForward')) lockedAll = false;
          if (!dir.hidesHud) hudHiddenAll = false;
          if (this.playerHp !== hpBefore) hpSame = false;
        } else if (releaseAt < 0 && dir.active) {
          releaseAt = t;
        }
        if (camReturnAt < 0 && releaseAt >= 0 && !dir.controlsCamera) camReturnAt = t;
        if (unlockAt < 0 && releaseAt >= 0 && !this.input.isCinematicLocked) unlockAt = t;
        const elapsedReal = (now - startMs) / 1000;
        if (!dir.active || elapsedReal > 12) {
          resolve();
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    const totalSec = (performance.now() - startMs) / 1000;
    const lightsAfter = this.lightMonitor.report(this.scene, this.camera.camera, this.vfx.lightPoolSize, this.vfx.activeProxyCount);
    const programsAfter = renderer.info.programs?.length ?? 0;
    const avgDt = frames > 0 ? dtSum / frames : 0;
    const r3 = (v: number): number => Number(v.toFixed(3));
    const report = {
      shots: ULT_CAM_SHOTS,
      plannedSec: {
        windup: ULT_WINDUP_SEC,
        releaseToFinale: r3(ULT_RELEASE_TO_FINALE_SEC),
        skyFade: ULT_SKY_FADE_SEC,
        worldSlow: ULT_WORLD_SLOW,
      },
      measuredSec: {
        release: r3(releaseAt),
        cameraReturned: r3(camReturnAt),
        inputUnlocked: r3(unlockAt),
        skyRestored: r3(totalSec),
        total: r3(totalSec),
      },
      fps: {
        min: dtMax > 0 ? Number((1 / dtMax).toFixed(1)) : 0,
        avg: avgDt > 0 ? Number((1 / avgDt).toFixed(1)) : 0,
        frames,
      },
      windupWorldTimeRatio: realSum > 0 ? r3(worldSum / realSum) : 0,
      windupHeroTimeRatio: realSum > 0 ? r3(heroSum / realSum) : 0,
      inputLockedThroughWindup: lockedAll,
      inputUnlockedAfter: !this.input.isCinematicLocked,
      hudHiddenThroughWindup: hudHiddenAll,
      playerHpUnchangedInWindup: hpSame,
      peakSkyWeight: r3(peakSky),
      finalSkyWeight: r3(this.ultSkyShift.getWeight()),
      lightsChanged: lightsAfter.current.total !== lightsBefore.current.total
        || (!lightsBefore.changed && lightsAfter.changed),
      programsBefore,
      programsAfter,
      newPrograms: programsAfter - programsBefore,
    };
    console.log('[debugUltCinematic]', report);
    return report;
  }

  /**
   * 除錯主角全套 9 招專屬施法動作對齊檢驗（?debug 下呼叫 window.__game.debugCastPoses()）：
   * 逐招定格至出手幀並量度杖頭／掌心與實際發射點距離（須 < 0.15 m），同步回報寫實身形頭身比與身高。
   */
  debugCastPoses(): CastPosesDebugReport {
    this.ensureDebugPlaying(true);
    return runDebugCastPoses(this.avatar, (kind, out) => this.skills.getCastOriginForKind(kind, out));
  }

  /** 同步場景太陽方向、夕陽暖色、環境底色與霧參數至技能特效共用 uniform（零重新編譯） */
  private syncVfxSceneGrade(): void {
    this.vfx.sceneGrade.sync(
      this.scene,
      this.camera.camera,
      this.atmosphere.keyLightDirection,
      this.atmosphere.sunLight.color,
      this.atmosphere.hemiLight.groundColor,
    );
  }

  /**
   * 除錯開關技能特效場景調色（僅於 ?debug 模式生效，透過 uniform 強度 0/1 即時切換、零重新編譯）：
   * window.__game.debugVfxGrade(on)
   */
  debugVfxGrade(on: boolean): boolean {
    if (!this.debugMode) return false;
    this.vfx.sceneGrade.setEnabled(Boolean(on));
    return this.vfx.sceneGrade.isEnabled();
  }

  /** 巨型石魔像 Boss 別名（與 opponent 指向同一實例，方便 T9c2 與外部檢視） */
  get boss(): StoneGolemBoss {
    return this.opponent;
  }

  get uiRoot(): HTMLElement {
    return this.ui;
  }
}

function toHex2(v: number): string {
  return Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
}

function nextFrame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => r()));
}
