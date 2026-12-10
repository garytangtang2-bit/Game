import { Euler, Group, Vector3, type Camera, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { SkillImpactLayers } from './SkillImpactLayers';
import { elementIndex, gameAudio } from '../audio';
import type { DestructionSystem } from '../arena/destruction/DestructionSystem';
import { sampleIslandHeight } from '../arena/islandGeo';
import type { SkillTuning } from '../arena/tuning';
import type { Input } from '../core/Input';
import type { Time } from '../core/Time';
import type { CastKind } from '../gameplay/character/AnimConfig';
import type { ThirdPersonCamera } from '../gameplay/camera/ThirdPersonCamera';
import type {
  CombatSkillKind, CombatTarget, DamageEvent, FighterId, SkillHazard,
} from '../gameplay/combat/types';
import type { MageAvatar } from '../gameplay/player/MageAvatar';
import type { PlayerController } from '../gameplay/player/PlayerController';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { QualityLevel } from '../render/Quality';
import type { RenderPipeline } from '../render/RenderPipeline';
import type { UiState } from '../ui/UiState';
import { BARRAGE_MAX_CIRCLES, BasicBarrageCircles } from '../vfx/BasicBarrageCircles';
import { CastCharge } from '../vfx/CastCharge';
import { CAST_CHARGE_SPECS, type CastChargeKind, type CastPhase } from '../vfx/CastChargeConfig';
import type { VfxManager } from '../vfx/VfxManager';
import { AIM_MAX_DISTANCE, AimRaycaster } from './AimRaycaster';
import { BasicAttackSystem, type BasicAttackHitInfo } from './BasicAttackSystem';
import { CastJuice } from './CastJuice';
import { createChargeTuning, getChargeDuration, type ChargeTuning } from './ChargeTuning';
import { SkyStrikeSkill } from './SkyStrikeSkill';
import { FIRE_GOD_SWORD, ULT_SWORD_IMPACT_SEC } from './fireGodSword';
import { FireTornadoSkill } from './FireTornadoSkill';
import { skillCallout } from '../ui/SkillCallout';
import { EnergyBladeVisuals } from './EnergyBladeVisuals';
import { deflectables } from '../gameplay/combat/Deflectables';
import { handArcsPolicy } from './HandLightningArcs';
import { GlacierSpikeSkill } from './GlacierSpikeSkill';
import { LightningDragonSkill } from './LightningDragonSkill';
import { MeteorFallSkill } from './MeteorFallSkill';
import { UltimatePillarSkill } from './UltimatePillarSkill';
import { WindCycloneSkill } from './WindCycloneSkill';
import {
  ELEMENT_META, ELEMENT_ORDER, type AimResult, type ElementId, type HandSide,
  type SkillEffect, type SkillsHudSnapshot,
} from './types';

export type { CastChargeKind, CastPhase };

/** 左鍵按住幾耐（秒）就由「普攻」轉入「蓄力」 */
const BASIC_HOLD_START_SEC = 0.28;
/**
 * 法陣齊射（Gary 12-11：長按唔再係一粒大普攻，而係身邊展開好多個法陣，放手齊射）：
 * 入蓄力即開第 1 個法陣，之後每 0.11 秒多開一個，最多 8 個（Gary 12-11 定上限；約 1.1 秒開滿）；
 * 放手後按出現次序每 0.045 秒射一發普攻（8 發約 0.35 秒射完）。
 */
const BARRAGE_SPAWN_SEC = 0.11;
const BARRAGE_FIRE_SEC = 0.045;
/** 每發落點隨機散開半徑（m），等 12 發唔會全部撞落同一點 */
const BARRAGE_AIM_JITTER = 0.45;
/** 法陣排列中心＝腳底上幾高（m，大約心口） */
const BARRAGE_CHEST_Y = 1.35;
/** 普攻蓄力期間移動速度倍率 */
const BASIC_CHARGE_MOVE_MUL = 0.6;

/** 施法階段回呼簽名（供角色動畫任務依 kind / phase / progress 擺動肢體） */
export type CastPhaseListener = (kind: CastChargeKind, phase: CastPhase, progress: number) => void;

/** window.__game.debugCharge(kind) 回傳之驗證資訊 */
export interface DebugChargeResult {
  readonly kind: CastChargeKind;
  readonly durationSec: number;
  readonly drawCalls: number;
  readonly hasTargetTelegraph: boolean;
}

const globalCastPhaseListeners = new Set<CastPhaseListener>();

/** 模組層級訂閱玩家施法階段事件（charge / release / recover） */
export function onCastPhase(listener: CastPhaseListener): () => void {
  globalCastPhaseListeners.add(listener);
  return () => { globalCastPhaseListeners.delete(listener); };
}

interface ActiveCastCharge {
  kind: CastChargeKind;
  hand: HandSide;
  phase: CastPhase;
  elapsed: number;
  duration: number;
  recoverElapsed: number;
  debugPreview: boolean;
  lockedTargetPos: Vector3;
  hasTargetLock: boolean;
  token: number;
}

const UP = new Vector3(0, 1, 0);

/**
 * 各玩家技能之受擊寬容半徑增量（m，無彈道吸附，依招式體積 0.8–1.5 m 補償；
 * 範圍技則擴大目標判定半徑以確保視覺範圍內敵人必中）。
 */
const SKILL_HIT_EXTRA_RADIUS: Readonly<Record<CombatSkillKind, number>> = {
  ice: 0.36,       // 冰矢原 +0.52 → 總額外寬容 0.88 m
  fire: 0.35,      // 火龍捲原 +1.05 → 總額外寬容 1.40 m
  wind: 0.45,      // 風刃旋風擴大以貼合視覺旋風體積
  lightning: 0.55, // 雷龍範圍補償
  earth: 0.60,     // 隕石爆心範圍補償
  ultimate: 0.55,  // 天降光柱範圍補償
};

export type WorldHitCallback = (kind: 'basic' | 'skill', hitPos: Vector3, isBuilding: boolean, bricksBroken: number) => void;

/**
 * 技能與普攻總管：
 * - 1–5 數字鍵、滑鼠滾輪、Q／E 選擇 5 個元素技能（每招獨立冷卻）；
 * - 左鍵短按出普攻（3 段連招）；撳住身邊逐個展開法陣（最多 8 個），放手齊射；
 * - 右鍵施放所選元素技能（全部沿螢幕正中準星射線發出，無距離上限與無吸附）；
 * - F 鍵大招落於準星命中點。
 */

// 火神劍大招參數搬咗去 ./fireGodSword（大招運鏡同技能共用同一份時間同高度）
/** Gary 12-10：大招放招後主角留喺半空嘅秒數（火神劍約 1.2 s 命中）同落地秒數 */
const ULT_HOVER_HOLD_SEC = ULT_SWORD_IMPACT_SEC + 0.6;
const ULT_HOVER_DESCEND_SEC = 0.6;

export class SkillManager {
  readonly group = new Group();
  readonly juice: CastJuice;
  readonly basicAttack: BasicAttackSystem;
  readonly ultimate: UltimatePillarSkill;
  /** R2-3：放非雷元素後壓住手部電弧嘅剩餘秒數 */
  private arcSuppressSec = 0;
  /** G11 技能打碎半空巨石：判定窗口、技能路線、元素同暫存 */
  private rockBreakWindow = 0;
  private rockBreakElement: ElementId = 'fire';
  private readonly rockBreakFrom = new Vector3();
  private readonly rockBreakTo = new Vector3();
  private readonly rockBreakT = { t: 0 };
  private readonly tmpRockBreakPos = new Vector3();
  /** G12 右鍵能量刃：揮劍時間、冷卻、今刀已切中、撳住格擋 */
  private readonly blade = new EnergyBladeVisuals();
  private swingAge = 99;
  private swingCd = 0;
  private swingCount = 0;
  private swingCut = false;
  private swingHitBoss = false;
  private guardHold = 0;
  private guarding = false;
  private readonly swordFwd = new Vector3();
  private readonly swordFront = new Vector3();
  private readonly swordRot = new Euler();
  private readonly tmpSwordPos = new Vector3();
  /** 玩家大招：火神劍（H4） */
  readonly ultSword: SkyStrikeSkill;
  readonly castCharge = new CastCharge();
  readonly chargeTuning: ChargeTuning = createChargeTuning();
  private readonly aim: AimRaycaster;
  private readonly skills = new Map<ElementId, SkillEffect>();
  private readonly cooldowns: Record<ElementId, number> = { fire: 0, ice: 0, lightning: 0, wind: 0, earth: 0 };
  private readonly cooldownMax: Record<ElementId, number> = { fire: 6.0, ice: 2.0, lightning: 6.0, wind: 4.0, earth: 8.0 };
  private readonly tmpHandPos = new Vector3();
  private readonly tmpTargetPos = new Vector3();
  private readonly castPhaseListeners = new Set<CastPhaseListener>();
  private activeCharge: ActiveCastCharge | null = null;
  /** 普攻長按蓄力：左鍵連續按住秒數（真實時間） */
  private basicHoldSec = 0;
  /** 短按緩衝：未夠冷卻嘅短按保留 0.2 秒，避免快速連點食按 */
  private basicPressQueued = 0;
  /** 普攻蓄力中 */
  private basicCharging = false;
  /** 入咗蓄力之後經過秒數 */
  private basicChargeSec = 0;
  /** 蓄力連續值（0..3，畀 HUD 用；12 個法陣開滿＝3） */
  private basicChargeLevelF = 0;
  /** 蓄力開始時鎖定嘅元素（中途轉技能唔影響呢一發） */
  private basicChargeElement: ElementId = 'fire';
  /** 法陣齊射：身邊法陣（視覺）、已開法陣數、齊射進度 */
  private readonly barrage = new BasicBarrageCircles();
  private barrageOpened = 0;
  private barrageSpawnTimer = 0;
  /** 齊射中：要射幾多發、射到第幾發、下一發倒數 */
  private barrageToFire = 0;
  private barrageFireIdx = 0;
  private barrageFireTimer = 0;
  private barrageFireElement: ElementId = 'fire';
  private readonly tmpBarragePos = new Vector3();
  private readonly tmpBarrageAim = new Vector3();
  private readonly tmpChest = new Vector3();

  selectedSkillIndex = 0;
  energy: number;
  lastAim: AimResult = {
    point: new Vector3(0, 0, -400),
    normal: UP.clone(),
    direction: new Vector3(0, 0, -1),
    flatDirection: new Vector3(0, 0, -1),
    hit: false,
    distance: 400,
    targetKind: 'none',
    locked: false,
  };
  private castGen = 0;
  private targets: readonly CombatTarget[] = [];
  private damageHandler: (ev: DamageEvent) => void = () => {};
  private worldHitHandler: WorldHitCallback = () => {};
  private readonly hazards: SkillHazard[] = [];

  constructor(
    private readonly physics: PhysicsWorld,
    time: Time,
    private readonly camera: ThirdPersonCamera,
    private readonly pipeline: RenderPipeline,
    private readonly player: PlayerController,
    private readonly avatar: MageAvatar,
    private readonly destruction: DestructionSystem,
    private readonly tuning: SkillTuning,
    private readonly vfx: VfxManager,
  ) {
    this.group.name = 'skillManager';
    this.energy = tuning.energyMax;
    this.aim = new AimRaycaster(physics);
    this.juice = new CastJuice(time, camera, pipeline, tuning);
    this.basicAttack = new BasicAttackSystem(physics, destruction, vfx);

    // 火系＝巨型火球（I4，火神劍全畫面爆炸穹頂太大）；土系用清晰單粒火隕石（I1）
    const fire = new FireTornadoSkill(vfx);
    const ice = new GlacierSpikeSkill(vfx);
    const lightning = new LightningDragonSkill(vfx);
    const wind = new WindCycloneSkill(vfx);
    // Gary 2026-12-10：極大末日隕石前段白色雲同符文圈遮晒畫面，唔知自己放咗乜 → 換返清晰嘅單粒火隕石
    const earth = new MeteorFallSkill(vfx);
    this.ultimate = new UltimatePillarSkill(vfx);
    // H4（Gary 2026-12-10 二揀一揀咗火神劍做大招）：釋放時由目標上空劈落火神劍快版，1 s 劈地、3.4 s 完
    this.ultSword = new SkyStrikeSkill(vfx, FIRE_GOD_SWORD);
    this.skills.set('fire', fire);
    this.skills.set('ice', ice);
    this.skills.set('lightning', lightning);
    this.skills.set('wind', wind);
    this.skills.set('earth', earth);

    for (const el of ELEMENT_ORDER) {
      this.cooldownMax[el] = this.getSkillCostAndCooldown(el).cd;
    }

    this.group.add(
      this.castCharge.group,
      this.basicAttack.group,
      this.barrage.group,
      fire.group, ice.group, lightning.group, wind.group, earth.group, this.ultimate.group, this.ultSword.group,
    );
    // G12：右鍵能量刃（掛法杖頂）同符文盾（世界空間）
    avatar.attachToStaffTip(this.blade.blade);
    this.group.add(this.blade.shield);
    this.syncHandColors();
  }

  get selectedElement(): ElementId {
    return ELEMENT_ORDER[this.selectedSkillIndex]!;
  }

  /** 目前是否正處於法術蓄力前搖（供 Game.ts 套用 40% 移動速度倍率；允許飛行） */
  get isCharging(): boolean {
    return this.activeCharge !== null && this.activeCharge.phase === 'charge';
  }

  /** 蓄力期間移動速度倍率（技能蓄力預設 0.40；普攻蓄力 0.60） */
  get chargeMoveSpeedMul(): number {
    return this.activeCharge ? this.chargeTuning.chargeMoveSpeedMul : BASIC_CHARGE_MOVE_MUL;
  }

  /** 普攻長按蓄力中（供 Game.ts 減慢移動） */
  get isBasicCharging(): boolean {
    return this.basicCharging;
  }

  /** 普攻蓄力段數連續值（0..3；未蓄力時 -1），畀 HUD 同除錯用 */
  get basicChargeProgress(): number {
    return this.basicCharging ? this.basicChargeLevelF : -1;
  }

  /** 訂閱玩家施法階段事件（charge / release / recover），回傳取消訂閱函式 */
  onCastPhase(listener: CastPhaseListener): () => void {
    this.castPhaseListeners.add(listener);
    return () => { this.castPhaseListeners.delete(listener); };
  }

  /** 套用畫質等級至蓄力粒子密度 */
  applyQuality(level: QualityLevel): void {
    this.castCharge.applyQuality(level);
  }

  /** 載入時預熱全元素蓄力著色器 */
  prewarmCharge(renderer: WebGLRenderer, camera: Camera, scene?: Scene): void {
    this.castCharge.prewarm(renderer, camera, scene);
  }

  private emitCastPhase(kind: CastChargeKind, phase: CastPhase, progress: number): void {
    for (const fn of this.castPhaseListeners) fn(kind, phase, progress);
    for (const fn of globalCastPhaseListeners) fn(kind, phase, progress);
  }

  /** 每幀更新能量、各技能獨立冷卻、1–5／滾輪／Q E 選招、左鍵普攻連發、右鍵技能與準星射線 */
  update(gameDt: number, realDt: number, elapsed: number, input: Input, simulating: boolean): void {
    this.juice.update(realDt);
    this.impactLayers.update(gameDt);
    let holdingBasic = false;

    if (simulating) {
      this.energy = Math.min(this.tuning.energyMax, this.energy + this.tuning.energyRegen * gameDt);
      for (const el of ELEMENT_ORDER) {
        if (this.cooldowns[el] > 0) this.cooldowns[el] = Math.max(0, this.cooldowns[el] - gameDt);
      }

      // G13（Gary 12-10）：數字鍵 1–5 撳落即刻施放對應技能（同時切換普攻元素），唔使再揀完撳右鍵
      const slotKeys = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5'] as const;
      for (let i = 0; i < slotKeys.length; i++) {
        if (input.consumePress(slotKeys[i]!, 0.16)) {
          this.selectSkill(i);
          if (!this.isCharging) this.tryCastElement(ELEMENT_ORDER[i]!, false);
          break;
        }
      }

      // Q／滾輪上 與 E／滾輪下 循環切換
      if (input.consumePress('skillPrev', 0.16)) this.selectSkill(this.selectedSkillIndex - 1);
      if (input.consumePress('skillNext', 0.16)) this.selectSkill(this.selectedSkillIndex + 1);

      // 每幀取樣鏡頭螢幕中心 400 m 射線（無吸附）
      this.lastAim = this.samplePlayerAim(this.camera.camera);

      // 左鍵：短按即刻出普攻（3 段連招）；按住超過 0.28 秒轉入法陣齊射蓄力，放手每個法陣各射一發
      //（技能蓄力讀條期間唔接受普攻，唔會打斷大招前搖；齊射未射完唔接新嘅左鍵）
      const lightDown = !this.isCharging && this.barrageToFire === 0 && input.isDown('light');
      if (input.consumePress('light', 0.12) && !this.isCharging && this.barrageToFire === 0) this.basicPressQueued = 0.2;
      this.basicPressQueued = Math.max(0, this.basicPressQueued - realDt);
      if (this.basicCharging) {
        if (lightDown) this.stepBasicCharge(realDt);
        else this.releaseBasicCharge();
      } else {
        if (this.basicPressQueued > 0 && this.basicAttack.canFire()) {
          this.basicPressQueued = 0;
          this.fireBasicNow(false);
        }
        if (lightDown) {
          this.basicHoldSec += realDt;
          if (this.basicHoldSec >= BASIC_HOLD_START_SEC) this.beginBasicCharge();
        } else {
          this.basicHoldSec = 0;
        }
      }
      holdingBasic = lightDown || this.basicCharging;

      // G12（Gary 12-10）：右鍵變能量刃——撳一下揮劍（切開 Boss 能量球／擲石、近身斬 Boss），
      // 撳住 0.22 s 以上身前展開符文盾格擋正面攻擊；技能改由 1–5 直接施放
      if (input.consumePress('heavy', 0.16)) this.startSwordSwing();
      const heavyDown = input.isDown('heavy');
      this.guardHold = heavyDown ? this.guardHold + realDt : 0;
      this.guarding = heavyDown && this.guardHold >= 0.22 && !this.isCharging;
    }

    this.stepCastCharge(realDt);
    this.stepBarrage(realDt);

    this.basicAttack.update(
      gameDt,
      holdingBasic,
      this.targets,
      this.damageHandler,
      (info: BasicAttackHitInfo) => {
        if (info.isBuilding) {
          this.worldHitHandler('basic', info.hitPos, true, info.bricksBroken);
          if (info.bricksBroken > 0) {
            this.vfx.spawn('presets/smoke-puff', { position: info.hitPos, size: 0.45, color: '#c4b8a8' });
          }
        }
      },
    );
    const camPos = this.camera.camera.position;
    for (const s of this.skills.values()) s.update(gameDt, elapsed, camPos);
    this.ultimate.update(realDt);
    this.ultSword.update(gameDt);
    this.updateDodgeSlash();
    this.updateSkillRockBreak(realDt);
    this.updateSword(realDt);
    // R2-3：手部紫色電弧只喺放雷時全開；放其他元素後 1.5 s 內完全唔出，平時（飛行／衝刺）細細地
    this.arcSuppressSec = Math.max(0, this.arcSuppressSec - realDt);
    const castingLightning = this.activeCharge?.kind === 'lightning';
    // R3-6（第 3 次評審：放雷時手部電弧向畫面左外亂飛、拉走視線）：放雷時上限 1.6 → 0.7
    // Gary 12-10：正常狀態左手唔應該有雷電（舊目標圖遺留）→ 淨係蓄力放雷嗰陣先出，普攻／飛行／衝刺／其他元素一律 0
    handArcsPolicy.maxLevel = castingLightning ? 0.7 : 0;
    // 電弧收短到約 0.4–0.8 m（R4-2：0.45 時仍然向左右橫飛拉走視線），只喺手掌附近跳
    handArcsPolicy.reachScale = 0.2;
  }

  /** 選擇技能索引（0..4 循環）並同步角色雙手元素光色 */
  selectSkill(index: number): void {
    const n = ELEMENT_ORDER.length;
    this.selectedSkillIndex = ((index % n) + n) % n;
    this.syncHandColors();
  }

  /** 立即沿目前鏡頭準星方向發射一發普攻（3 段連招：杖頭斜揮 → 左推掌 → 轉身雙推） */
  fireBasicNow(ignoreInterval = true): AimResult {
    this.lastAim = this.samplePlayerAim(this.camera.camera);
    const comboKind = this.basicAttack.advanceComboCastKind();
    this.avatar.getCastOriginWorldPosition(comboKind, this.tmpHandPos);
    const firedHand = this.basicAttack.fire(
      'player',
      this.tmpHandPos,
      this.lastAim.point,
      this.selectedElement,
      ignoreInterval,
    );
    if (firedHand) {
      void this.avatar.cast(comboKind);
      if (comboKind === 'basic3') {
        this.avatar.pulseHandGlow('left', 0.95);
        this.avatar.pulseHandGlow('right', 0.95);
      } else {
        this.avatar.pulseHandGlow(comboKind === 'basic2' ? 'left' : 'right', 0.95);
      }
      // 普攻不蓄力：僅於發射點觸發 0.08 s 閃光並通知施法階段 hook
      if (!this.isCharging) {
        this.castCharge.playBasicFlash(
          this.player.position,
          this.tmpHandPos,
          ELEMENT_META[this.selectedElement].color,
          this.chargeTuning.basicFlashSec,
        );
      }
      this.emitCastPhase('basic', 'release', 1);
    }
    return this.lastAim;
  }

  /** 入蓄力：雙手推掌動作定住，身邊即刻展開第 1 個法陣 */
  private beginBasicCharge(): void {
    this.basicCharging = true;
    this.basicChargeSec = 0;
    this.basicChargeLevelF = 0;
    this.basicPressQueued = 0;
    this.basicChargeElement = this.selectedElement;
    // 齊射蓄力姿勢：用雷招起手定格（右手法杖高舉過頭、左手前指，似指揮身邊法陣；12-11 側面定格比較 8 款揀）
    this.avatar.beginChargeHold('lightning', 0.4);
    this.barrage.setElement(this.basicChargeElement);
    this.updateBarrageFrame();
    this.barrageOpened = 0;
    this.barrageSpawnTimer = 0;
    this.openNextBarrageCircle();
  }

  /** 開下一個法陣：法陣閃現＋手光脈衝＋輕微震鏡＋細聲提示 */
  private openNextBarrageCircle(): void {
    if (this.barrageOpened >= BARRAGE_MAX_CIRCLES) return;
    const i = this.barrageOpened++;
    this.barrage.open(i);
    const el = this.basicChargeElement;
    this.avatar.pulseHandGlow(i % 2 === 0 ? 'right' : 'left', 1.1 + 0.05 * i);
    this.camera.addTrauma(0.025);
    this.barrage.slotPosition(i, this.tmpBarragePos);
    gameAudio.play('basicCast', this.tmpBarragePos, 0.35 + 0.03 * i, elementIndex(el));
  }

  /** 蓄力中每幀：按時開新法陣、更新 HUD 進度、儲能音升調 */
  private stepBasicCharge(realDt: number): void {
    this.basicChargeSec += realDt;
    this.barrageSpawnTimer += realDt;
    while (this.barrageSpawnTimer >= BARRAGE_SPAWN_SEC && this.barrageOpened < BARRAGE_MAX_CIRCLES) {
      this.barrageSpawnTimer -= BARRAGE_SPAWN_SEC;
      this.openNextBarrageCircle();
    }
    this.basicChargeLevelF = (3 * this.barrageOpened) / BARRAGE_MAX_CIRCLES;
    this.camera.setBarrageFraming(this.barrageOpened / BARRAGE_MAX_CIRCLES);
    const el = this.basicChargeElement;
    gameAudio.onCastPhase(elementIndex(el), 'charge', Math.max(0.01, Math.min(1, this.basicChargeLevelF / 3)));
  }

  /** 放手：開咗幾多個法陣就排隊射幾多發（stepBarrage 逐發射出） */
  private releaseBasicCharge(): void {
    const n = this.barrageOpened;
    const el = this.basicChargeElement;
    this.basicCharging = false;
    this.basicHoldSec = 0;
    this.basicChargeLevelF = 0;
    this.camera.setBarrageFraming(0);
    if (n <= 0) {
      this.avatar.releaseChargeHold(1.0);
      return;
    }
    this.barrageToFire = n;
    this.barrageFireIdx = 0;
    this.barrageFireTimer = 0;
    this.barrageFireElement = el;
    // 放手接雷招出手段（剩約 0.42 s，啱啱夾住 12 發齊射 0.5 s）
    this.avatar.releaseChargeHold(1.3);
    gameAudio.onCastPhase(elementIndex(el), 'release', 1);
    this.camera.addTrauma(0.08 + 0.012 * n);
    // 齊射後坐：鏡頭向後彈（法陣愈多彈愈遠，12 個 0.22 m）
    this.camera.addBackKick(0.04 + 0.015 * n, 0.32);
    this.emitCastPhase('basic', 'release', 1);
  }

  /** 每幀：法陣跟主角同準星、齊射逐發出手（每發由對應法陣中心飛向準星，落點輕微散開） */
  private stepBarrage(realDt: number): void {
    this.updateBarrageFrame();
    if (this.barrageToFire > 0) {
      this.barrageFireTimer -= realDt;
      while (this.barrageFireTimer <= 0 && this.barrageFireIdx < this.barrageToFire) {
        const i = this.barrageFireIdx++;
        this.barrage.slotPosition(i, this.tmpBarragePos);
        this.tmpBarrageAim.copy(this.lastAim.point);
        this.tmpBarrageAim.x += (Math.random() * 2 - 1) * BARRAGE_AIM_JITTER;
        this.tmpBarrageAim.y += (Math.random() * 2 - 1) * BARRAGE_AIM_JITTER;
        this.tmpBarrageAim.z += (Math.random() * 2 - 1) * BARRAGE_AIM_JITTER;
        this.basicAttack.fire('player', this.tmpBarragePos, this.tmpBarrageAim, this.barrageFireElement, true, 0, true);
        this.barrage.fire(i);
        this.avatar.pulseHandGlow(i % 2 === 0 ? 'right' : 'left', 1.5);
        this.camera.addTrauma(0.03);
        this.barrageFireTimer += BARRAGE_FIRE_SEC;
      }
      if (this.barrageFireIdx >= this.barrageToFire) {
        this.barrageToFire = 0;
        this.barrageFireIdx = 0;
        this.barrageOpened = 0;
      }
    }
    this.barrage.update(realDt);
  }

  /** 法陣排列座標系：主角心口＋鏡頭準星方向 */
  private updateBarrageFrame(): void {
    const p = this.player.position;
    this.tmpChest.set(p.x, p.y + BARRAGE_CHEST_Y, p.z);
    this.barrage.setFrame(this.tmpChest, this.lastAim.direction);
  }

  /** 中斷普攻蓄力（放技能、大招、重置時），唔出招，法陣淡出 */
  private cancelBasicCharge(): void {
    if (!this.basicCharging) return;
    this.basicCharging = false;
    this.basicHoldSec = 0;
    this.basicChargeLevelF = 0;
    this.barrageOpened = 0;
    this.camera.setBarrageFraming(0);
    this.barrage.cancelAll();
    this.avatar.releaseChargeHold(1.0);
  }

  /** 取得指定施法動作 ID 的實際發射點世界座標（供發射與 debugCastPoses 共用） */
  getCastOriginForKind(kind: CastKind, out: Vector3): Vector3 {
    return this.avatar.getCastOriginWorldPosition(kind, out);
  }

  private resolveChargeOrigin(kind: CastChargeKind, hand: HandSide, out: Vector3): Vector3 {
    if (kind === 'basic') {
      return this.avatar.getCastOriginWorldPosition(this.basicAttack.peekComboCastKind(), out);
    }
    if (kind === 'fire' || kind === 'ice' || kind === 'lightning' || kind === 'wind' || kind === 'earth' || kind === 'ultimate') {
      return this.avatar.getCastOriginWorldPosition(kind, out);
    }
    return this.avatar.getHandWorldPosition(hand, out);
  }

  /** 依目前所選技能施放（供右鍵與 debugFire('skill') 共用） */
  castSelectedSkill(ignoreCost = false): { fired: boolean; element: ElementId; aim: AimResult } {
    this.lastAim = this.samplePlayerAim(this.camera.camera);
    const element = this.selectedElement;
    const fired = this.tryCastElement(element, ignoreCost);
    return { fired, element, aim: this.lastAim };
  }

  /** 嘗試施放指定元素技能（檢查獨立冷卻與能量），先進入對應蓄力前搖再於釋放瞬間發射 */
  tryCastElement(element: ElementId, ignoreCost = false): boolean {
    if (this.isCharging) return false;
    const meta = ELEMENT_META[element];
    const effect = this.skills.get(element);
    if (!meta.unlocked || !effect) return false;

    const { cost, cd } = this.getSkillCostAndCooldown(element);
    if (!ignoreCost && (this.cooldowns[element] > 0 || this.energy < cost)) {
      // 能量不足（冷卻完但唔夠能量）時播放提示音
      if (this.cooldowns[element] <= 0) gameAudio.play('noEnergy');
      return false;
    }

    if (!ignoreCost) {
      this.energy = Math.max(0, this.energy - cost);
      this.cooldowns[element] = cd;
      this.cooldownMax[element] = cd;
    }

    const hand: HandSide = element === 'fire' || element === 'lightning' || element === 'wind' ? 'left' : 'right';
    const dur = getChargeDuration(this.chargeTuning, element);
    this.beginCharge(element, hand, dur, false);
    void this.avatar.cast(meta.castKind, dur);
    // Gary 2026-12-10：放技能完全唔需要技能名彈字（I2 撤回）；閃避斬擊「斬落！」保留
    if (element !== 'lightning') this.arcSuppressSec = 1.5;
    // G11：記低今次技能路線（主角胸口 → 準星落點），之後 0.9 s 內用嚟判定有冇打中半空巨石
    this.rockBreakFrom.copy(this.player.position).setY(this.player.position.y + 1.3);
    this.rockBreakTo.copy(this.lastAim.point);
    this.rockBreakElement = element;
    this.rockBreakWindow = 0.9;
    return true;
  }

  private beginCharge(kind: CastChargeKind, hand: HandSide, durationSec: number, debugPreview: boolean): void {
    this.cancelBasicCharge();
    const aim = this.samplePlayerAim(this.camera.camera);
    this.lastAim = aim;
    const targetY = aim.hit ? aim.point.y : sampleIslandHeight(aim.point.x, aim.point.z);
    const lockedTarget = new Vector3(aim.point.x, targetY, aim.point.z);
    this.activeCharge = {
      kind,
      hand,
      phase: 'charge',
      elapsed: 0,
      duration: Math.max(0.05, durationSec),
      recoverElapsed: 0,
      debugPreview,
      lockedTargetPos: lockedTarget,
      hasTargetLock: CAST_CHARGE_SPECS[kind].hasTargetTelegraph,
      token: this.castGen,
    };
    this.resolveChargeOrigin(kind, hand, this.tmpHandPos);
    this.castCharge.setResponseLimits(
      this.chargeTuning.chargeEnvDarkenMax,
      this.chargeTuning.chargeCameraPushIn,
      this.chargeTuning.chargeFovSqueezeDeg,
    );
    this.castCharge.setAnchors(this.player.position, this.tmpHandPos, lockedTarget);
    this.castCharge.start(kind, this.activeCharge.duration);
    // 大招蓄力：上升音＋D 大三和弦 pad（長度對齊蓄力時間，延續到光柱）
    if (kind === 'ultimate' && !debugPreview) gameAudio.play('ultCast', this.player.position, 1, this.activeCharge.duration);
    this.avatar.pulseHandGlow(hand, kind === 'ultimate' || kind === 'earth' ? 2.4 : 1.7);
    if (kind === 'ultimate') this.avatar.pulseHandGlow('left', 2.4);
    this.emitCastPhase(kind, 'charge', 0);
  }

  private stepCastCharge(realDt: number): void {
    const ch = this.activeCharge;
    if (!ch) {
      this.castCharge.update(realDt);
      const r = this.castCharge.getWorldResponse();
      this.juice.setChargeDim(r.envDarkness);
      this.juice.setChargeCamera(r.cameraPushIn, r.fovSqueezeDeg);
      return;
    }

    this.resolveChargeOrigin(ch.kind, ch.hand, this.tmpHandPos);
    if (ch.phase === 'charge') {
      ch.elapsed += realDt;
      const p = Math.min(1, ch.elapsed / ch.duration);
      // 地面鎖定法陣於蓄力前 85% 追蹤準星，尾段鎖死落點強化壓迫感
      if (ch.hasTargetLock && p < 0.85) {
        const aim = this.samplePlayerAim(this.camera.camera);
        this.lastAim = aim;
        const ty = aim.hit ? aim.point.y : sampleIslandHeight(aim.point.x, aim.point.z);
        this.tmpTargetPos.set(aim.point.x, ty, aim.point.z);
        ch.lockedTargetPos.lerp(this.tmpTargetPos, Math.min(1, realDt * 18));
      }
      this.castCharge.setAnchors(this.player.position, this.tmpHandPos, ch.lockedTargetPos);
      this.castCharge.setProgress(p);
      this.emitCastPhase(ch.kind, 'charge', p);

      if (ch.kind === 'ultimate') {
        // Gary 12-10 武俠御劍：頭 60%（約 0.84 s）喺地上打馬步推掌、弓步掄杖、金雞獨立，之後先一躍而起舉杖
        const jx = Math.max(0, (p - 0.6) / 0.4);
        const lift = 1.85 * (1 - Math.pow(1 - jx, 2.0));
        this.avatar.setUltFloat(lift, true);
      }

      if (ch.elapsed >= ch.duration) {
        this.releaseActiveCharge(ch);
      }
    } else {
      ch.recoverElapsed += realDt;
      const rp = Math.min(1, ch.recoverElapsed / Math.max(0.05, this.chargeTuning.recoverSec));
      this.castCharge.setAnchors(this.player.position, this.tmpHandPos, ch.lockedTargetPos);
      this.castCharge.update(realDt);
      this.emitCastPhase(ch.kind, 'recover', rp);
      // H4 之後：大招改火神劍，冇光柱負責收返浮空 → 收招階段將主角放返落地
      // Gary 12-10「太 Hea」：以前一放招就落地，劈落期間企喺地下 → 浮喺半空 1.6 s（火神劍命中後）先用 0.6 s 落地
      let ultDone = true;
      if (ch.kind === 'ultimate') {
        const e = ch.recoverElapsed;
        const k = e < ULT_HOVER_HOLD_SEC ? 0 : Math.min(1, (e - ULT_HOVER_HOLD_SEC) / ULT_HOVER_DESCEND_SEC);
        this.avatar.setUltFloat(1.85 * (1 - k * k * (3 - 2 * k)), false);
        ultDone = k >= 1;
      }
      if (rp >= 1 && ultDone) this.activeCharge = null;
    }

    const resp = this.castCharge.getWorldResponse();
    this.juice.setChargeDim(resp.envDarkness);
    this.juice.setChargeCamera(resp.cameraPushIn, resp.fovSqueezeDeg);
    if (resp.pulseTrauma > 0) this.camera.addTrauma(resp.pulseTrauma * realDt * 6.0);
  }

  private releaseActiveCharge(ch: ActiveCastCharge): void {
    ch.phase = 'recover';
    ch.recoverElapsed = 0;
    this.castCharge.triggerRelease();
    this.emitCastPhase(ch.kind, 'release', 1);
    if (ch.token !== this.castGen || ch.debugPreview) {
      this.juice.triggerCast(ch.kind === 'ultimate' ? 0.34 : 0.20, 0.72);
      return;
    }

    const aimRelease = this.samplePlayerAim(this.camera.camera);
    this.lastAim = aimRelease;
    this.resolveChargeOrigin(ch.kind, ch.hand, this.tmpHandPos);
    if (ch.kind === 'ultimate') {
      this.launchUltimateAtRelease(aimRelease);
      return;
    }
    if (ch.kind === 'basic') return;
    const effect = this.skills.get(ch.kind);
    if (!effect) return;

    const isLightning = ch.kind === 'lightning';
    if (isLightning) {
      this.avatar.pulseHandGlow(ch.hand, 3.0);
      this.juice.triggerSkyDarken(0.55);
    }
    const castTrauma = ch.kind === 'earth' ? 0.38 : isLightning ? 0.42 : 0.24;
    this.juice.triggerCast(castTrauma, isLightning ? 0.78 : 0.82);
    effect.cast({
      casterId: 'player',
      hand: ch.hand,
      casterPos: this.player.position,
      handPos: this.tmpHandPos.clone(),
      aim: aimRelease,
      physics: this.physics,
      destruction: this.destruction,
      tuning: this.tuning,
      targets: this.getForgivingTargets(ch.kind, 'player'),
      onImpact: (bricks, trauma, bloom) => this.juice.triggerImpact(bricks, trauma, bloom),
      onDamage: this.damageHandler,
      onWorldHit: (hitPos, isBuilding) => this.worldHitHandler('skill', hitPos, isBuilding, 0),
      onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
      onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt, kind),
      onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
      onGroundRubble: (pos, count, speed) => this.rubbleHandler(pos, count, speed),
    });
  }

  /** R5-6：隕石等落地技能噴實體碎石（Game 接去 Boss 碎石池） */
  private rubbleHandler: (pos: Vector3, count: number, speed: number) => void = () => {};
  setRubbleHandler(fn: (pos: Vector3, count: number, speed: number) => void): void { this.rubbleHandler = fn; }
  /** GL3：技能命中附加層（經 rubbleHandler 噴碎石，handler 之後先設都得） */
  private impactLayersInst: SkillImpactLayers | null = null;
  private get impactLayers(): SkillImpactLayers {
    if (!this.impactLayersInst) this.impactLayersInst = new SkillImpactLayers(this.vfx, (p, c, s) => this.rubbleHandler(p, c, s));
    return this.impactLayersInst;
  }

  setCombatCallbacks(
    targets: readonly CombatTarget[],
    onDamage: (ev: DamageEvent) => void,
    onWorldHit?: WorldHitCallback,
  ): void {
    this.targets = targets;
    // GL3：所有技能命中先交畀附加層疊次爆／地痕／碎石／短煙，再照常結算傷害
    this.damageHandler = (ev) => {
      this.impactLayers.onHit(ev);
      onDamage(ev);
    };
    this.worldHitHandler = onWorldHit ?? (() => {});
  }

  getIncomingHazards(forFighter: FighterId): readonly SkillHazard[] {
    this.hazards.length = 0;
    for (const s of this.skills.values()) s.collectHazards?.(this.hazards);
    this.ultimate.collectHazards(this.hazards);
    this.ultSword.collectHazards(this.hazards);
    return this.hazards.filter((h) => h.casterId !== forFighter);
  }

  /** 對手 AI 施放技能 */
  castForOpponent(
    element: CombatSkillKind,
    casterPos: Vector3,
    handPos: Vector3,
    targetPos: Vector3,
    onCasterFloat?: (height: number, raising: boolean) => void,
  ): void {
    const flat = new Vector3(targetPos.x - casterPos.x, 0, targetPos.z - casterPos.z);
    const dist = Math.max(0.01, flat.length());
    flat.divideScalar(dist);
    const dir = targetPos.clone().sub(handPos).normalize();
    const aim: AimResult = {
      point: targetPos.clone(), normal: UP.clone(), direction: dir,
      flatDirection: flat, hit: true, distance: dist, targetKind: 'enemy',
    };
    if (element === 'ultimate') {
      this.ultimate.cast({
        casterId: 'opponent', hand: 'right', casterPos: casterPos.clone(), handPos: handPos.clone(),
        aim, physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: this.targets,
        onImpact: (b, t, bl) => this.juice.triggerImpact(b, t * 0.65, bl * 0.6),
        onDamage: this.damageHandler,
        onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt * 0.55, kind),
        onImpactFrame: (hitPos) => { this.pipeline.playImpactStyle('ultimate', hitPos); },
        onCasterFloat: onCasterFloat ?? (() => {}),
      });
      return;
    }
    const effect = this.skills.get(element);
    if (!effect) return;
    effect.cast({
      casterId: 'opponent',
      hand: element === 'fire' || element === 'lightning' || element === 'wind' ? 'left' : 'right',
      casterPos: casterPos.clone(), handPos: handPos.clone(), aim,
      physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: this.targets,
      onImpact: (b, t, bl) => this.juice.triggerImpact(b, t * 0.55, bl * 0.5),
      onDamage: this.damageHandler,
      onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
      onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt * 0.55, kind),
      onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
      onGroundRubble: (pos, count, speed) => this.rubbleHandler(pos, count, speed),
    });
  }

  /**
   * 玩家施放大招「星劍焚界」（F 鍵，先滿層蓄力再於釋放瞬間貫地引爆）。
   * @param windupSec 指定蓄力秒數（T14c 電影式前搖傳入 2.8 s；施法動作會自動調速令出手幀對齊）；
   *                  省略則用 skillCharge.json 嘅 1.4 s
   */
  castPlayerUltimate(windupSec?: number): AimResult {
    const aim = this.samplePlayerAim(this.camera.camera);
    this.lastAim = aim;
    const dur = windupSec ?? getChargeDuration(this.chargeTuning, 'ultimate');
    this.beginCharge('ultimate', 'right', dur, false);
    this.arcSuppressSec = dur + 3.5;
    void this.avatar.cast('ultimate', dur);
    return aim;
  }

  private launchUltimateAtRelease(aim: AimResult): void {
    this.avatar.pulseHandGlow('left', 3.0);
    this.avatar.pulseHandGlow('right', 3.0);
    this.avatar.getCastOriginWorldPosition('ultimate', this.tmpHandPos);
    this.juice.triggerCast(0.38, 0.85);
    // H4：大招改火神劍（原星劍光柱 UltimatePillarSkill 保留俾對手用）。
    // 大招自動鎖定 60 m 內最近嘅敵人：電影運鏡期間玩家冇得瞄準，劈喺自己面前會被火焰遮晒畫面
    let lockAim = aim;
    let best = 60;
    for (const t of this.targets) {
      if (t.id === 'player' || !t.alive) continue;
      const dist = t.position.distanceTo(this.player.position);
      if (dist < best) {
        best = dist;
        const p = t.position.clone();
        p.y = sampleIslandHeight(p.x, p.z);
        const dir = p.clone().sub(this.player.position).normalize();
        const flat = dir.clone().setY(0).normalize();
        lockAim = { ...aim, point: p, normal: new Vector3(0, 1, 0), direction: dir, flatDirection: flat, hit: true };
      }
    }
    this.ultSword.cast({
      casterId: 'player', hand: 'right', casterPos: this.player.position,
      handPos: this.tmpHandPos.clone(), aim: lockAim, physics: this.physics,
      destruction: this.destruction, tuning: this.tuning, targets: this.getForgivingTargets('ultimate', 'player'),
      onImpact: (b, t, bl) => this.juice.triggerImpact(b, t, bl),
      onDamage: this.damageHandler,
      onWorldHit: (hitPos, isBuilding) => this.worldHitHandler('skill', hitPos, isBuilding, 0),
      onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
      onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt, kind),
      onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
      onGroundRubble: (pos, count, speed) => this.rubbleHandler(pos, count, speed),
      onImpactFrame: (hitPos) => { this.pipeline.playImpactStyle('ultimate', hitPos); },
    });
  }

  /** 原地播放指定法術的完整蓄力演出而不發射彈體或造成傷害（供 window.__game.debugCharge 使用） */
  debugCharge(kind: CastChargeKind): DebugChargeResult {
    const dur = getChargeDuration(this.chargeTuning, kind);
    const hand: HandSide = kind === 'fire' || kind === 'lightning' || kind === 'wind' ? 'left' : 'right';
    this.avatar.getHandWorldPosition(hand, this.tmpHandPos);
    if (kind === 'basic') {
      this.activeCharge = null;
      this.castCharge.playBasicFlash(
        this.player.position,
        this.tmpHandPos,
        ELEMENT_META[this.selectedElement].color,
        dur,
      );
      this.castCharge.seek(dur * 0.5);
      const drawCalls = this.castCharge.getActiveDrawCalls();
      this.castCharge.seek(0.001);
      return { kind, durationSec: dur, drawCalls, hasTargetTelegraph: false };
    }
    this.beginCharge(kind, hand, dur, true);
    if (kind === 'ultimate') {
      void this.avatar.cast('ultimate', dur);
    } else {
      void this.avatar.cast(ELEMENT_META[kind].castKind, dur);
    }
    // 暫取樣中段以量測實際蓄力 Draw Calls，隨後回到起點正常播放
    this.castCharge.seek(dur * 0.6);
    const drawCalls = this.castCharge.getActiveDrawCalls();
    this.castCharge.seek(0.001);
    return {
      kind,
      durationSec: dur,
      drawCalls,
      hasTargetTelegraph: CAST_CHARGE_SPECS[kind].hasTargetTelegraph,
    };
  }

  /** 格擋／彈反特效（presets/prism-parry） */
  triggerParry(position: Vector3, normal?: Vector3): void {
    this.vfx.spawn('presets/prism-parry', { position, normal, size: 1.0, color: '#ffe3a0' });
  }

  /** 截圖預設（?shot=keyart）專用展示 */
  triggerKeyartShowcase(playerPos: Vector3, oppPos: Vector3, onlyDragon = false): void {
    const flatToOpp = new Vector3(oppPos.x - playerPos.x, 0, oppPos.z - playerPos.z).normalize();
    const dragonTarget = new Vector3(
      playerPos.x * 0.32 + oppPos.x * 0.68 - 1.2,
      sampleIslandHeight(playerPos.x * 0.32 + oppPos.x * 0.68 - 1.2, playerPos.z * 0.32 + oppPos.z * 0.68),
      playerPos.z * 0.32 + oppPos.z * 0.68,
    );
    const dragonDir = dragonTarget.clone().sub(playerPos).setY(0).normalize();
    const leftHand = playerPos.clone().add(new Vector3(-0.42, 1.02, -0.25));
    this.skills.get('lightning')?.cast({
      casterId: 'player', hand: 'left', casterPos: playerPos.clone(), handPos: leftHand,
      aim: { point: dragonTarget, normal: UP.clone(), direction: dragonDir, flatDirection: dragonDir, hit: true, distance: 15, targetKind: 'terrain' },
      physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
    if (onlyDragon) return;

    const fireDir = new Vector3(flatToOpp.x - 0.16, 0, flatToOpp.z).normalize();
    const fireHand = playerPos.clone().add(new Vector3(0.38, 0.94, -0.32));
    this.skills.get('fire')?.cast({
      casterId: 'player', hand: 'right', casterPos: playerPos.clone(), handPos: fireHand,
      aim: { point: dragonTarget, normal: UP.clone(), direction: fireDir, flatDirection: fireDir, hit: true, distance: 15, targetKind: 'terrain' },
      physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
    const iceEnd = new Vector3(playerPos.x + 3.2, sampleIslandHeight(playerPos.x + 3.2, playerPos.z - 3.6), playerPos.z - 3.6);
    const oppHand = oppPos.clone().add(new Vector3(-0.35, 0.95, 0.35));
    const iceDir = iceEnd.clone().sub(oppHand).normalize();
    this.skills.get('ice')?.cast({
      casterId: 'opponent', hand: 'right', casterPos: oppPos.clone(), handPos: oppHand,
      aim: { point: iceEnd, normal: UP.clone(), direction: iceDir, flatDirection: iceDir.clone().setY(0).normalize(), hit: true, distance: 12, targetKind: 'terrain' },
      physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
  }

  /** 除錯驗證用：無視魔力與冷卻，以當前鏡頭方向（無吸附）直接施放指定技能 */
  castDemoSkill(element: CombatSkillKind): AimResult {
    if (element === 'ultimate') return this.castPlayerUltimate();
    const idx = ELEMENT_ORDER.indexOf(element);
    if (idx >= 0) this.selectSkill(idx);
    const aim = this.samplePlayerAim(this.camera.camera);
    this.lastAim = aim;
    this.tryCastElement(element, true);
    return aim;
  }

  /** 除錯效能測試：無視冷卻與能量，在 2 秒內輪流連放 10 招壓測 FPS */
  triggerBurstTest(camera: PerspectiveCamera): void {
    const token = this.castGen;
    for (let i = 0; i < 10; i++) {
      window.setTimeout(() => {
        if (token !== this.castGen) return;
        const elem = ELEMENT_ORDER[i % ELEMENT_ORDER.length]!;
        const effect = this.skills.get(elem);
        if (!effect) return;
        const hand: HandSide = i % 2 === 0 ? 'left' : 'right';
        const aim = this.samplePlayerAim(camera);
        this.avatar.getHandWorldPosition(hand, this.tmpHandPos);
        effect.cast({
          casterId: 'player', hand, casterPos: this.player.position, handPos: this.tmpHandPos.clone(),
          aim, physics: this.physics, destruction: this.destruction, tuning: this.tuning,
          targets: this.getForgivingTargets(elem, 'player'),
          onImpact: (b, t, bl) => this.juice.triggerImpact(b, t, bl),
          onDamage: this.damageHandler,
          onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
          onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt, kind),
          onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
      onGroundRubble: (pos, count, speed) => this.rubbleHandler(pos, count, speed),
        });
      }, i * 180);
    }
  }

  getSkillCostAndCooldown(elem: ElementId): { cost: number; cd: number } {
    switch (elem) {
      case 'fire': return { cost: this.tuning.fireCost, cd: this.tuning.fireCooldown };
      case 'ice': return { cost: this.tuning.iceCost, cd: this.tuning.iceCooldown };
      case 'lightning': return { cost: this.tuning.lightningCost, cd: this.tuning.lightningCooldown };
      case 'wind': return { cost: this.tuning.windCost, cd: this.tuning.windCooldown };
      case 'earth': return { cost: this.tuning.earthCost, cd: this.tuning.earthCooldown };
      default: return { cost: 30, cd: 3.0 };
    }
  }

  /** 依技能體積為非施法者目標提供寬容受擊半徑（無吸附，僅擴大碰撞掃掠／範圍判定） */
  /**
   * H8 閃避斬擊：閃避頭 0.35 s 內，6.5 m 內有 Boss 擲過嚟嘅巨石就一刀斬落
   * （巨石半空碎開、冇傷害）＋短暫慢鏡＋『斬落！』字，獎勵玩家主動迎上去閃
   */
  /**
   * G11（Gary：佢揼石頭，我哋嘅技能可以破壞石頭；參考片 15–17 s）：
   * 放技能後 0.9 s 內，Boss 擲出嘅巨石如果喺「主角胸口 → 準星落點」線段 3.5 m 內，
   * 就喺技能飛到巨石位置嗰刻（0.25 s 前搖 + 0.7 s × 線段比例）喺半空打碎
   */
  private updateSkillRockBreak(realDt: number): void {
    if (this.rockBreakWindow <= 0) return;
    this.rockBreakWindow = Math.max(0, this.rockBreakWindow - realDt);
    const elapsed = 0.9 - this.rockBreakWindow;
    const rock = deflectables.nearestToSegment(this.rockBreakFrom, this.rockBreakTo, 3.5, this.rockBreakT);
    if (!rock || elapsed < 0.25 + 0.7 * this.rockBreakT.t) return;
    const at = this.tmpRockBreakPos.copy(rock.position);
    rock.deflect();
    this.rockBreakWindow = 0;
    this.spawnElementBreak(at, this.rockBreakElement);
    this.juice.triggerImpact(0, 0.45, 0.6);
    this.juice.triggerSlowMo(0.12, 0.35);
  }

  /**
   * 技能打碎 Boss 擲石／能量球嘅爆發：按元素揀特效（Gary 12-11：以前一律 energy-burst，
   * 嗰個特效唔跟顏色、成日似雷電，火冰風土打碎都出雷電唔合理）
   */
  private spawnElementBreak(at: Vector3, element: ElementId): void {
    const color = ELEMENT_META[element].color;
    switch (element) {
      case 'fire':
        this.vfx.spawn('presets/fire-explosion', { position: at, size: 1.3, color: '#ff7a2a' });
        break;
      case 'ice':
        this.vfx.spawn('presets/ice-shatter', { position: at, size: 1.4, color: '#9eeaff' });
        break;
      case 'lightning':
        this.vfx.spawn('presets/energy-burst', { position: at, size: 1.6, color });
        break;
      case 'wind':
        this.vfx.spawn('presets/billowing-airburst', { position: at, size: 1.3, color: '#a8f7ff' });
        break;
      case 'earth':
        this.vfx.spawn('presets/smoke-puff', { position: at, size: 1.2, color: '#b89a74' });
        break;
    }
    this.vfx.spawn('presets/shockwave', { position: at, size: 1.2, color });
  }

  /** G12：是否正在用符文盾格擋（Game.ts 受擊時查詢） */
  get isGuarding(): boolean {
    return this.guarding;
  }

  /** G12：主角面向（鏡頭水平前方） */
  getSwordForward(out: Vector3): Vector3 {
    return this.camera.getLookDirection(out).setY(0).normalize();
  }

  /** G12：格擋成功（Game.ts 喺正面攻擊被盾擋住時呼叫） */
  onGuardBlock(at: Vector3): void {
    this.blade.flashShield();
    this.vfx.spawn('presets/energy-burst', { position: at, size: 1.3, color: '#8ff0ff' });
    this.juice.triggerCast(0.3, 0.7);
    gameAudio.play('windSlash', at, 0.9);
  }

  /** G12：揮一刀——播揮杖動作、身前一道青白月牙刀光；判定喺 updateSword 頭 0.28 s */
  private startSwordSwing(): void {
    if (this.swingCd > 0 || this.isCharging) return;
    this.swingCd = 0.3;
    this.swingAge = 0;
    this.swingCut = false;
    this.swingHitBoss = false;
    this.swingCount++;
    void this.avatar.cast('basic1', 0.09);
    this.getSwordForward(this.swordFwd);
    const yaw = Math.atan2(this.swordFwd.x, this.swordFwd.z);
    // 月牙要企直面向鏡頭（YXZ：先側斜、再企直、最後轉向面向），平放會因鏡頭近水平變成一條線
    this.swordRot.set(Math.PI / 2, yaw, this.swingCount % 2 ? 0.35 : -0.35, 'YXZ');
    this.tmpSwordPos.copy(this.player.position).addScaledVector(this.swordFwd, 1.8);
    this.tmpSwordPos.y += 1.3;
    // R5-4：刀光放大 1.5 倍（1.9 → 2.85），截圖都睇得出係一刀
    this.vfx.spawn('presets/azure-sweep', { position: this.tmpSwordPos, rotation: this.swordRot, size: 2.85, color: '#8eeaff' });
    gameAudio.play('windSlash', this.tmpSwordPos, 0.75);
  }

  /** G12：每幀——刀光判定（切開能量球／擲石、近身斬 Boss）、能量刃同符文盾顯示 */
  private updateSword(realDt: number): void {
    this.swingCd = Math.max(0, this.swingCd - realDt);
    this.swingAge += realDt;
    this.getSwordForward(this.swordFwd);
    if (this.swingAge < 0.28) {
      this.swordFront.copy(this.player.position).addScaledVector(this.swordFwd, 2.2);
      this.swordFront.y += 1.3;
      if (!this.swingCut) {
        // 刀光範圍：身前 2.2 m 為中心 4 m 內嘅可破壞飛行物
        const target = deflectables.nearest(this.swordFront, 4.0);
        if (target) {
          this.swingCut = true;
          const at = this.tmpSwordPos.copy(target.position);
          target.deflect();
          // Gary 12-11「右鍵劍破壞對方技能好醜」：舊版大白刀光＋energy-burst（似雷電火花團）→
          // 改做 00gamedevs thousand-slashes 青色交叉劍弧（一眼睇到係「斬開」）＋白色碎片＋細白衝擊環
          this.vfx.spawn('standalone/thousand-slashes', { position: at, size: 0.38, color: '#a8ecff' });
          this.vfx.spawn('presets/prism-parry', { position: at, size: 0.9, color: '#e8fbff' });
          this.vfx.spawn('presets/shockwave', { position: at, size: 0.9, color: '#dff6ff' });
          // R5-4：切中嗰下 100 ms 近乎定格（hit-stop），再接返正常
          this.juice.triggerSlowMo(0.1, 0.03);
          this.juice.triggerCast(0.34, 0.9);
          skillCallout.showText('斬落！', '#d8faff');
        }
      }
      if (!this.swingHitBoss) {
        for (const t of this.targets) {
          if (t.id === 'player' || !t.alive) continue;
          const dx = t.position.x - this.swordFront.x;
          const dz = t.position.z - this.swordFront.z;
          if (Math.hypot(dx, dz) <= t.radius + 2.2) {
            this.swingHitBoss = true;
            this.damageHandler({
              targetId: t.id, attackerId: 'player', amount: 120, kind: 'lightning',
              hitPos: this.swordFront.clone(), knockback: new Vector3(), slowSec: 0,
            });
          }
        }
      }
    }
    this.blade.setBladeOut(this.swingAge < 0.55 || this.guarding);
    this.blade.setGuard(this.guarding);
    this.blade.update(realDt, this.player.position, this.swordFwd);
  }

  private updateDodgeSlash(): void {
    const t = this.player.dashElapsed;
    if (t <= 0 || t > 0.35) return;
    const target = deflectables.nearest(this.player.position, 6.5);
    if (!target) return;
    target.deflect();
    this.avatar.pulseHandGlow('right', 2.5);
    this.juice.triggerSlowMo(0.18, 0.3);
    this.juice.triggerCast(0.32, 0.8);
    skillCallout.showText('斬落！', '#fff2c4');
  }

  private getForgivingTargets(kind: CombatSkillKind, casterId: FighterId): readonly CombatTarget[] {
    const extra = SKILL_HIT_EXTRA_RADIUS[kind];
    if (extra <= 0) return this.targets;
    return this.targets.map((t) => {
      if (t.id === casterId) return t;
      return {
        id: t.id,
        get position() { return t.position; },
        get velocity() { return t.velocity; },
        get alive() { return t.alive; },
        radius: t.radius + extra,
        height: t.height + 0.25,
      };
    });
  }

  /** 純螢幕正中 400 m 射線瞄準（已移除 T5a3 瞄準吸附） */
  samplePlayerAim(camera: PerspectiveCamera): AimResult {
    return this.aim.sample(camera, AIM_MAX_DISTANCE, this.targets);
  }

  /** 每幀同步技能、普攻與準星資料到 UiState（供 UI agent 直接讀取） */
  syncUiState(uiState: UiState): void {
    uiState.aimTarget = this.lastAim.targetKind;
    uiState.aimDistance = this.lastAim.distance;
    uiState.setSelectedSkill(this.selectedSkillIndex);
    uiState.basicAttackFiring = this.basicAttack.isFiring;
    uiState.basicAttackSpread = this.basicAttack.crosshairSpread;
    uiState.basicChargeLevel = this.basicChargeProgress;
    uiState.energy = this.energy;
    uiState.energyMax = this.tuning.energyMax;
    for (let i = 0; i < ELEMENT_ORDER.length; i++) {
      const el = ELEMENT_ORDER[i]!;
      const { cost } = this.getSkillCostAndCooldown(el);
      uiState.updateSkillSlot(i, this.cooldowns[el], this.cooldownMax[el], cost, this.energy);
    }
  }

  /** 相容舊版 Hud.ts 之快照（左鍵普攻元素、右鍵所選技能與其冷卻） */
  getHudSnapshot(): SkillsHudSnapshot {
    const sel = this.selectedElement;
    return {
      energy: this.energy,
      energyMax: this.tuning.energyMax,
      left: { element: sel, cooldown: 0, cooldownMax: 0.22 },
      right: { element: sel, cooldown: this.cooldowns[sel], cooldownMax: this.cooldownMax[sel] },
      selectedIndex: this.selectedSkillIndex,
      selectedElement: sel,
      aimTarget: this.lastAim.targetKind,
      aimHit: this.lastAim.hit,
      aimLocked: this.lastAim.targetKind === 'enemy',
    };
  }

  private syncHandColors(): void {
    const m = ELEMENT_META[this.selectedElement];
    this.avatar.setHandElementColors(m.color, m.glowColor);
  }

  prepareWarmup(_camera: PerspectiveCamera): void {
    // 所有 00GameDevs 魔法特效已統一交由 VfxManager.prewarm() 預熱
  }

  reset(): void {
    this.castGen++;
    this.activeCharge = null;
    this.basicCharging = false;
    this.basicHoldSec = 0;
    this.basicPressQueued = 0;
    this.basicChargeLevelF = 0;
    this.barrageOpened = 0;
    this.barrageToFire = 0;
    this.barrageFireIdx = 0;
    this.barrage.reset();
    this.castCharge.reset();
    this.energy = this.tuning.energyMax;
    for (const el of ELEMENT_ORDER) this.cooldowns[el] = 0;
    this.basicAttack.reset();
    this.juice.reset();
    this.pipeline.resetImpactFrame();
    for (const s of this.skills.values()) s.reset();
    this.ultimate.reset();
    this.ultSword.reset();
    this.syncHandColors();
  }

  dispose(): void {
    this.castGen++;
    this.activeCharge = null;
    this.castCharge.dispose();
    this.basicAttack.dispose();
    for (const s of this.skills.values()) s.dispose();
    this.ultimate.dispose();
    this.ultSword.dispose();
  }
}
