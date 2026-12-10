import { deflectables } from '../gameplay/combat/Deflectables';
import type { PerspectiveCamera, Vector3 } from 'three';
import type { Input } from '../core/Input';
import type { Time } from '../core/Time';
import {
  ULT_CAM_BLEND_OUT_SEC, ULT_CAM_BLEND_START_SEC, ULT_CAM_WINDUP_SEC, type UltCinematicCamera,
} from '../gameplay/camera/UltCinematicCamera';
import type { UltSkyShift } from '../render/UltSkyShift';
import type { CinematicBars } from '../ui/CinematicBars';
import type { UltChargeShow } from '../vfx/UltChargeShow';
import { ULT_RELEASE_TO_FINALE_SEC } from './UltimatePillarSkill';

/** 大招前搖總長（秒，真實時間）＝預設運鏡高空廣角結束＝光束釋放時刻 */
export const ULT_WINDUP_SEC = ULT_CAM_WINDUP_SEC;
/** 前搖期間世界慢動作倍率（主角除外） */
export const ULT_WORLD_SLOW = 0.12;
/** 世界慢動作切入／切出秒數（避免一下子剎停） */
const SLOW_IN_SEC = 0.2;
const SLOW_OUT_SEC = 0.25;
/** 天地變色：前搖頭 1.2 s 由 0 推到 1，終結大爆後 1.5 s 還原 */
const SKY_RAMP_IN_SEC = 1.2;
export const ULT_SKY_FADE_SEC = 1.5;
/** 上下黑邊展開秒數 */
const BARS_IN_SEC = 0.3;

export type UltCinematicPhase = 'idle' | 'windup' | 'beam' | 'skyFade';

export interface UltCinematicDeps {
  readonly time: Time;
  readonly input: Input;
  readonly skyShift: UltSkyShift;
  readonly chargeShow: UltChargeShow;
  readonly camera: UltCinematicCamera;
  readonly bars: CinematicBars;
  /** HUD 隱藏／恢復回呼（由 Game 決定實際顯示哪些 UI） */
  readonly onHudHidden: (hidden: boolean) => void;
}

/** 0..1 五次平滑曲線 */
function smoother(x: number): number {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * 大招「星劍焚界」前搖演出總導（T14c）：
 * 由按下 F 起以真實時間推進一條時間線，統一控制——
 *  - 世界慢動作 0.12×（Time.setWorldSlow；主角經 Time.heroDelta 照真實時間郁）；
 *  - 天地變色權重（UltSkyShift）0→1，光束終結大爆後 1.5 s 還原到 0；
 *  - 儲能魔法陣進度（UltChargeShow）0→1，釋放瞬間平滑收起；
 *  - 預設運鏡（UltCinematicCamera）、上下黑邊、HUD 淡出；
 *  - 玩家輸入鎖（Input.setCinematicLock），鏡頭交返第三人稱嗰刻先解鎖。
 * 暫停時唔會被呼叫 update，時間線自然凍結；任何中途重置一律經 cancel() 完整還原。
 */
export class UltCinematicDirector {
  private t = 0;
  private phaseVal: UltCinematicPhase = 'idle';
  private hudHidden = false;

  constructor(private readonly deps: UltCinematicDeps) {}

  get phase(): UltCinematicPhase {
    return this.phaseVal;
  }

  /** 時間線進行中（含光束期同天色還原期） */
  get active(): boolean {
    return this.phaseVal !== 'idle';
  }

  /** 前搖中（慢動作＋鎖控制＋預設運鏡主段） */
  get inWindup(): boolean {
    return this.phaseVal === 'windup';
  }

  /** 開大招後經過嘅真實秒數 */
  get elapsed(): number {
    return this.t;
  }

  /**
   * 前搖同光束階段 Boss 唔可以傷害主角。12-10 實測：開大招前已經擲出嘅石俾前搖慢動作拖慢，
   * 喺光束打中 Boss（t 3.97）之後 t 4.44 先落地，玩家仲喺睇運鏡、避唔到（中 360）→ 成段光束階段都無敵
   */
  get blocksPlayerDamage(): boolean {
    return this.phaseVal === 'windup' || this.phaseVal === 'beam';
  }

  /** 而家 HUD 是否被演出隱藏 */
  get hidesHud(): boolean {
    return this.hudHidden;
  }

  /** 預設運鏡仍然控制緊鏡頭 */
  get controlsCamera(): boolean {
    return this.deps.camera.active;
  }

  /**
   * 開始前搖演出（大招能量檢查同扣除由呼叫者負責）。
   * @param cam 主鏡頭（當前第三人稱位姿會成為運鏡第 0 幀）
   * @param heroFeet 主角腳底
   * @param heroYaw 主角朝向
   * @param targetPoint 大招落點
   */
  start(cam: PerspectiveCamera, heroFeet: Vector3, heroYaw: number, targetPoint: Vector3): void {
    const d = this.deps;
    this.t = 0;
    this.phaseVal = 'windup';
    d.input.setCinematicLock(true);
    d.skyShift.setCenter(heroFeet);
    d.chargeShow.start(heroFeet);
    d.chargeShow.setProgress(0);
    d.camera.start(cam, heroFeet, heroYaw, targetPoint);
    this.setHudHidden(true);
  }

  /**
   * 每幀推進（只喺遊戲模擬中呼叫；必須喺第三人稱鏡頭同技能更新之後，方便覆寫鏡頭位姿）。
   * @param realDt 真實秒數（唔受慢動作影響）
   * @param heroFloat 主角模型浮空偏移
   * @param hands 合掌／杖頭發射點
   * @param face 面部位置
   */
  update(
    realDt: number, cam: PerspectiveCamera,
    heroFeet: Vector3, heroFloat: number, hands: Vector3, face: Vector3,
  ): void {
    if (this.phaseVal === 'idle') return;
    const d = this.deps;
    this.t += realDt;
    const t = this.t;
    const finaleAt = ULT_WINDUP_SEC + ULT_RELEASE_TO_FINALE_SEC;

    // 1) 階段切換：到釋放時刻收起儲能魔法陣（光束由 SkillManager 同一幀釋放）
    if (this.phaseVal === 'windup' && t >= ULT_WINDUP_SEC) {
      this.phaseVal = 'beam';
      // Gary 12-10「太 Hea」：以前一放招就收起多層魔法陣 → 劈落期間保留（0.8＝全部層數、唔再觸發強光收縮），大爆先收
      d.chargeShow.setProgress(0.8);
      // R5-3：大招釋放一刻打碎場上所有 Boss 飛行攻擊——慢動作拖住嘅擲石唔會再喺 Boss 身前遮住命中畫面
      deflectables.deflectAll();
    }
    if (this.phaseVal === 'beam' && t >= finaleAt) {
      this.phaseVal = 'skyFade';
      d.chargeShow.stop();
    }

    // 2) 世界慢動作：前搖 0.2 s 內降到 0.12×，釋放後 0.25 s 回復正常
    let slow = t < ULT_WINDUP_SEC
      ? 1 - (1 - ULT_WORLD_SLOW) * smoother(t / SLOW_IN_SEC)
      : ULT_WORLD_SLOW + (1 - ULT_WORLD_SLOW) * smoother((t - ULT_WINDUP_SEC) / SLOW_OUT_SEC);
    if (slow > 0.999) slow = 1;
    d.time.setWorldSlow(slow);

    // 3) 天地變色：前搖推滿、光束期維持、終結大爆後 1.5 s 還原
    const sky = this.phaseVal === 'windup'
      ? smoother(t / SKY_RAMP_IN_SEC)
      : this.phaseVal === 'beam'
        ? 1
        : 1 - smoother((t - finaleAt) / ULT_SKY_FADE_SEC);
    d.skyShift.setCenter(heroFeet);
    d.skyShift.setWeight(sky);
    d.skyShift.update(realDt);

    // 4) 儲能魔法陣：前搖進度 0→1（尾段自動強光收縮），釋放後 0.35 s 淡出
    if (this.phaseVal === 'windup') {
      d.chargeShow.setPosition(heroFeet);
      d.chargeShow.setProgress(t / ULT_WINDUP_SEC);
    } else if (this.phaseVal === 'beam') {
      d.chargeShow.setPosition(heroFeet);
    }
    d.chargeShow.update(realDt);

    // 5) 預設運鏡（交返完成後回傳 false）
    const camOn = d.camera.apply(cam, t, realDt, heroFeet, heroFloat, hands, face);

    // 6) 上下黑邊：前搖 0.3 s 展開，交返鏡頭期間同步收起
    const bars = t < ULT_WINDUP_SEC
      ? smoother(t / BARS_IN_SEC)
      : 1 - smoother((t - ULT_CAM_BLEND_START_SEC) / ULT_CAM_BLEND_OUT_SEC);
    d.bars.setWeight(bars);

    // 7) 鏡頭交返第三人稱嗰刻：解除輸入鎖、HUD 淡入
    if (!camOn && d.input.isCinematicLocked) {
      d.input.setCinematicLock(false);
      this.setHudHidden(false);
    }

    // 8) 天色完全還原 → 結束
    if (this.phaseVal === 'skyFade' && t >= finaleAt + ULT_SKY_FADE_SEC) {
      d.skyShift.setWeight(0);
      d.time.setWorldSlow(1);
      d.bars.setWeight(0);
      this.phaseVal = 'idle';
    }
  }

  /** 中途中止（重新開始、返標題、比賽結束）：即時完整還原時間、輸入、天色、魔法陣、鏡頭同黑邊 */
  cancel(): void {
    const d = this.deps;
    const wasActive = this.phaseVal !== 'idle' || d.input.isCinematicLocked;
    this.phaseVal = 'idle';
    this.t = 0;
    d.time.setWorldSlow(1);
    d.input.setCinematicLock(false);
    d.camera.stop();
    d.bars.setWeight(0);
    if (wasActive) {
      d.skyShift.reset();
      d.chargeShow.reset();
    }
    this.hudHidden = false;
  }

  private setHudHidden(hidden: boolean): void {
    if (this.hudHidden === hidden) return;
    this.hudHidden = hidden;
    this.deps.onHudHidden(hidden);
  }
}
