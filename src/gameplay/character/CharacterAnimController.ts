import {
  type AnimationAction, type AnimationClip, AnimationMixer, LoopOnce, LoopRepeat, type Object3D,
} from 'three';
import {
  CAST_CLIP_SPECS, CROSSFADE, type CastKind, LOOP_CLIPS,
} from './AnimConfig';
import { buildAllProceduralCastClips } from './castClips';

/** 參照 00GameDevs meteor-strike.js getStageInfo 的施法四段時序狀態 */
export type CastStageId = 'idle' | 'anticipation' | 'charge' | 'release' | 'followthrough';

export interface CastStageInfo {
  readonly stage: CastStageId;
  readonly progress: number;
  readonly runeLevel: number;
  readonly releaseBurst: number;
  readonly clothPulse: number;
}

function smoothstep01(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / Math.max(1e-4, b - a)));
  return t * t * (3 - 2 * t);
}

interface PendingCast {
  kind: CastKind;
  action: AnimationAction;
  upperOnly: boolean;
  releaseTime: number;
  resolved: boolean;
  resolve: () => void;
}

/**
 * 封裝 Three.js AnimationMixer：
 * - 自動於載入時建置全套 9 招程序化施法動畫（全身＋上半身分層）與下半身移動軌道；
 * - 跑動／飛行時採「上半身施法＋下半身繼續跑或飛」分層疊播；企定時採全身版本呈現下蹲與單膝跪低；
 * - 支援依每招實際蓄力／發射時間精準對齊出手幀。
 */
export class CharacterAnimController {
  readonly mixer: AnimationMixer;
  private readonly actions = new Map<string, AnimationAction>();
  private baseLocoName = 'Idle';
  private currentName = '';
  private currentAction: AnimationAction | null = null;
  private castOverlayAction: AnimationAction | null = null;
  private pendingCast: PendingCast | null = null;
  private castKind: CastKind | null = null;
  private castUpperOnly = false;
  private castTimer = 0;
  /** 蓄力定格：true＝施法動作播到出手前一刻（出手幀 90%）就定住，直到 setCastHold(false) */
  private castHold = false;
  /** 已經定住緊 */
  private castHeld = false;
  private castDuration = 0;
  private castReleaseTime = 0;
  private castTimeScale = 1;

  constructor(root: Object3D, clips: readonly AnimationClip[]) {
    this.mixer = new AnimationMixer(root);
    const allClips = buildAllProceduralCastClips(root, clips);
    for (const clip of allClips) {
      const action = this.mixer.clipAction(clip);
      const baseName = clip.name.endsWith('_Lower') ? clip.name.slice(0, -6) : clip.name;
      if (LOOP_CLIPS.has(baseName)) {
        action.setLoop(LoopRepeat, Infinity);
      } else {
        action.setLoop(LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(clip.name, action);
    }
    this.play('Idle', 0);
  }

  get activeClip(): string { return this.currentName; }
  get isCasting(): boolean { return this.castTimer > 0; }
  get activeCastKind(): CastKind | null { return this.castTimer > 0 ? this.castKind : null; }
  get isFullBodyCast(): boolean { return this.castTimer > 0 && !this.castUpperOnly; }
  get isUpperBodyCast(): boolean { return this.castTimer > 0 && this.castUpperOnly; }

  /** 切換移動／一般動畫；若正處於上半身分層施法，自動切至對應 _Lower 下半身軌道避免覆蓋雙手 */
  play(name: string, fade: number = CROSSFADE.normal, forceRestart = false): AnimationAction | null {
    const isLoco = !name.startsWith('Cast_');
    if (isLoco) this.baseLocoName = name;
    const resolvedName = isLoco && this.castUpperOnly && this.castTimer > 0
      ? (this.actions.has(`${name}_Lower`) ? `${name}_Lower` : name)
      : name;
    return this.playInternal(resolvedName, fade, forceRestart);
  }

  private playInternal(name: string, fade: number, forceRestart: boolean): AnimationAction | null {
    const next = this.actions.get(name);
    if (!next) return null;
    if (this.currentName === name && !forceRestart) return next;

    const prev = this.currentAction;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && prev !== next && fade > 0) {
      prev.crossFadeTo(next, fade, false);
    } else if (prev && prev !== next) {
      prev.stop();
    }
    this.currentName = name;
    this.currentAction = next;
    return next;
  }

  /**
   * 播放專屬施法動畫，於「出招幀」resolve Promise。
   * @param targetReleaseSec 若指定（如 skillCharge 蓄力時間），自動微調播放速率令出手幀精準對齊發射時刻
   * @param upperOnly true＝跑動／飛行時只播上半身施法、下半身繼續跑或飛；false＝企定時播全身版
   */
  cast(kind: CastKind, targetReleaseSec?: number, upperOnly = false): Promise<void> {
    this.cancelCast();
    const spec = CAST_CLIP_SPECS[kind];
    const useUpper = upperOnly && kind !== 'ultimate';
    const clipName = useUpper ? spec.upperClipName : spec.clipName;
    const targetAction = this.actions.get(clipName);
    if (!targetAction) return Promise.resolve();

    const rawDur = Math.max(0.20, targetAction.getClip().duration);
    const defaultRelease = rawDur * spec.releaseRatio;
    const speed = targetReleaseSec !== undefined
      ? Math.max(0.35, Math.min(3.2, defaultRelease / Math.max(0.06, targetReleaseSec)))
      : 1.0;

    this.castKind = kind;
    this.castUpperOnly = useUpper;
    this.castTimeScale = speed;
    this.castDuration = rawDur / speed;
    this.castReleaseTime = defaultRelease / speed;
    this.castTimer = this.castDuration;

    if (useUpper) {
      this.ensureLowerLocomotion();
      targetAction.reset().setEffectiveTimeScale(speed).setEffectiveWeight(1).fadeIn(0.08).play();
      this.castOverlayAction = targetAction;
    } else {
      const act = this.playInternal(clipName, CROSSFADE.fast, true);
      act?.setEffectiveTimeScale(speed);
    }

    return new Promise<void>((resolve) => {
      this.pendingCast = {
        kind, action: targetAction, upperOnly: useUpper,
        releaseTime: this.castReleaseTime, resolved: false, resolve,
      };
    });
  }

  /** 施法途中若由企定轉為跑／飛（或停步），同步切換全身版與上半身分層並對齊時間點 */
  syncCastLayer(upperOnly: boolean): void {
    if (this.castTimer <= 0 || !this.castKind || this.castKind === 'ultimate') return;
    if (upperOnly === this.castUpperOnly) return;
    const spec = CAST_CLIP_SPECS[this.castKind];
    const elapsedClip = (this.castDuration - this.castTimer) * this.castTimeScale;
    this.castUpperOnly = upperOnly;
    if (upperOnly) {
      this.ensureLowerLocomotion();
      const up = this.actions.get(spec.upperClipName);
      if (up) {
        up.reset().setEffectiveTimeScale(this.castTimeScale).setEffectiveWeight(1).play();
        up.time = Math.min(up.getClip().duration - 1e-4, Math.max(0, elapsedClip));
        this.castOverlayAction = up;
      }
    } else {
      this.stopOverlay();
      const full = this.playInternal(spec.clipName, 0.08, true);
      if (full) {
        full.setEffectiveTimeScale(this.castTimeScale);
        full.time = Math.min(full.getClip().duration - 1e-4, Math.max(0, elapsedClip));
      }
    }
    // 蓄力定格中切換上下身分層：新動作都要定住
    if (this.castHeld) this.applyCastTimeScale(0);
  }

  /**
   * 蓄力定格開關（普攻長按蓄力用）：
   * - on＝true：目前施法動作播到出手前一刻定住，唔會出手亦唔會收招；
   * - on＝false：由定格位置以原速（× resumeSpeedMul）接落去，即刻推出出手幀同收招。
   */
  setCastHold(on: boolean, resumeSpeedMul = 1): void {
    if (on) {
      this.castHold = this.castTimer > 0;
      return;
    }
    if (!this.castHold) return;
    this.castHold = false;
    if (!this.castHeld) return;
    this.castHeld = false;
    // 定格期間 castTimer 冇行；按新速度重算剩餘時間，令 getCastStageInfo 同收招時間一致
    const elapsed = this.castDuration - this.castTimer;
    const remainingClip = this.castTimer * this.castTimeScale;
    this.castTimeScale = Math.max(0.35, resumeSpeedMul);
    this.castTimer = remainingClip / this.castTimeScale;
    this.castDuration = elapsed + this.castTimer;
    this.applyCastTimeScale(this.castTimeScale);
  }

  /** 蓄力定格中？ */
  get isCastHeld(): boolean { return this.castHeld; }

  private applyCastTimeScale(scale: number): void {
    if (this.castUpperOnly) this.castOverlayAction?.setEffectiveTimeScale(scale);
    else this.currentAction?.setEffectiveTimeScale(scale);
  }

  /** 除錯用：即時定格至指定招式的出手幀（供 debugCastPoses 量測杖頭／掌心與發射點距離） */
  sampleCastAtRelease(kind: CastKind): { releaseSec: number; durationSec: number } {
    this.cancelCast();
    this.mixer.stopAllAction();
    const spec = CAST_CLIP_SPECS[kind];
    const act = this.actions.get(spec.clipName);
    if (!act) return { releaseSec: 0, durationSec: 0 };
    const dur = act.getClip().duration;
    const rel = dur * spec.releaseRatio;
    act.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    act.time = rel;
    this.currentAction = act;
    this.currentName = spec.clipName;
    this.mixer.update(0);
    return { releaseSec: Number(rel.toFixed(3)), durationSec: Number(dur.toFixed(3)) };
  }

  /** 回傳目前施法分階段資訊（預備 → 蓄力 → 出手 → 收招） */
  getCastStageInfo(): CastStageInfo {
    if (this.castTimer <= 0 || this.castDuration <= 0.001) {
      return { stage: 'idle', progress: 0, runeLevel: 0, releaseBurst: 0, clothPulse: 0 };
    }
    const elapsed = Math.max(0, this.castDuration - this.castTimer);
    const rel = Math.max(0.06, this.castReleaseTime);
    const progress = Math.min(1, elapsed / this.castDuration);

    if (elapsed < rel * 0.25) {
      const k = smoothstep01(0, rel * 0.25, elapsed);
      return { stage: 'anticipation', progress, runeLevel: k * 0.45, releaseBurst: 0, clothPulse: k * 0.35 };
    }
    if (elapsed < rel) {
      const k = smoothstep01(rel * 0.25, rel, elapsed);
      return { stage: 'charge', progress, runeLevel: 0.45 + k * 0.55, releaseBurst: 0, clothPulse: 0.35 + k * 0.45 };
    }
    if (elapsed < rel + 0.20) {
      const k = smoothstep01(rel, rel + 0.20, elapsed);
      return { stage: 'release', progress, runeLevel: 1.0 - k * 0.25, releaseBurst: 1.0 - k * 0.35, clothPulse: 1.0 - k * 0.2 };
    }
    const fade = 1 - smoothstep01(rel + 0.20, this.castDuration, elapsed);
    return { stage: 'followthrough', progress, runeLevel: fade * 0.75, releaseBurst: fade * 0.65, clothPulse: fade * 0.8 };
  }

  /**
   * G20 施法時間扭曲（真實經過秒數 → 動畫時間）：
   * - 預備：頭 70% 時間只行到出手動作嘅 45%（慢慢儲力，尾段減速近乎停頓＝「儲滿」）
   * - 爆發：之後 30% 時間由 45% 加速衝到出手幀（easeIn，最後一刻最快）
   * - 定格：出手後 0.06 s 幾乎唔郁（衝擊定格）
   * - 收招：餘下時間 easeOut（先快後慢收返）
   * 出手幀對應嘅真實時間同原本一樣，技能發射時機唔受影響。
   */
  private warpCastClipTime(e: number, clipDur: number, releaseRatio: number): number {
    const r = Math.max(0.05, this.castReleaseTime);
    const d = Math.max(r + 0.01, this.castDuration);
    const R = clipDur * releaseRatio;
    if (e < r) {
      const u = e / r;
      if (u <= 0.7) return R * 0.45 * smoothstep01(0, 0.7, u);
      const x = (u - 0.7) / 0.3;
      return R * (0.45 + 0.55 * x * x);
    }
    const freeze = Math.min(0.06, (d - r) * 0.3);
    const span = clipDur - R;
    if (e < r + freeze) return R + span * 0.03 * ((e - r) / Math.max(1e-4, freeze));
    const x = Math.min(1, (e - r - freeze) / Math.max(1e-4, d - r - freeze));
    const easeOut = 1 - Math.pow(1 - x, 2.5);
    return Math.min(clipDur - 1e-4, R + span * (0.03 + 0.97 * easeOut));
  }

  /** 強制結束施法狀態（重置或新施法打斷時安全 resolve） */
  cancelCast(): void {
    if (this.pendingCast && !this.pendingCast.resolved) {
      this.pendingCast.resolved = true;
      this.pendingCast.resolve();
    }
    this.stopOverlay();
    this.pendingCast = null;
    this.castKind = null;
    this.castUpperOnly = false;
    this.castTimer = 0;
    this.castDuration = 0;
    this.castReleaseTime = 0;
    this.castHold = false;
    this.castHeld = false;
  }

  update(dt: number): void {
    if (dt <= 0) return;
    // 蓄力定格：播到出手幀 90% 就停住動作時間，castTimer 同出手 Promise 都暫停
    if (this.castHold && !this.castHeld && this.castTimer > 0) {
      const elapsed = this.castDuration - this.castTimer;
      if (elapsed + dt >= this.castReleaseTime * 0.9) {
        this.castHeld = true;
        this.applyCastTimeScale(0);
      }
    }
    // G20（Gary：人物動作冇力量感）：施法時間扭曲——出手時刻（真實秒）唔變，只係重新分配動作節奏
    if (this.castTimer > 0 && this.castKind && !this.castHeld) {
      const act = this.castUpperOnly ? this.castOverlayAction : this.currentAction;
      if (act) {
        const eNext = this.castDuration - Math.max(0, this.castTimer - dt);
        const clipDur = act.getClip().duration;
        // 大招例外：出手後嘅「御劍 → 命中收劍訣」要同火神劍命中時刻（約 2.57 s）對齊，扭曲緩出會令收劍訣提早一秒出現 → 線性播放
        act.time = this.castKind === 'ultimate'
          ? Math.min(clipDur - 1e-4, eNext * clipDur / Math.max(0.01, this.castDuration))
          : this.warpCastClipTime(eNext, clipDur, CAST_CLIP_SPECS[this.castKind].releaseRatio);
        act.setEffectiveTimeScale(0);
      }
    }
    this.mixer.update(dt);
    if (this.castHeld) return;
    if (this.pendingCast) {
      const elapsed = this.castDuration - Math.max(0, this.castTimer - dt);
      if (!this.pendingCast.resolved && elapsed >= this.pendingCast.releaseTime) {
        this.pendingCast.resolved = true;
        this.pendingCast.resolve();
      }
    }
    if (this.castTimer > 0) {
      this.castTimer = Math.max(0, this.castTimer - dt);
      if (this.castTimer === 0) {
        const wasUpper = this.castUpperOnly;
        this.pendingCast = null;
        this.castKind = null;
        this.castUpperOnly = false;
        if (wasUpper) {
          this.stopOverlay(0.14);
          this.restoreFullLocomotion();
        }
      }
    }
  }

  private ensureLowerLocomotion(): void {
    const lowerName = `${this.baseLocoName}_Lower`;
    if (!this.actions.has(lowerName) || this.currentName === lowerName) return;
    const prevTime = this.currentAction?.time ?? 0;
    const act = this.playInternal(lowerName, 0.08, false);
    if (act) act.time = prevTime % Math.max(0.01, act.getClip().duration);
  }

  private restoreFullLocomotion(): void {
    const prevTime = this.currentAction?.time ?? 0;
    const act = this.playInternal(this.baseLocoName, 0.14, false);
    if (act) act.time = prevTime % Math.max(0.01, act.getClip().duration);
  }

  private stopOverlay(fadeOutSec = 0): void {
    if (!this.castOverlayAction) return;
    if (fadeOutSec > 0) this.castOverlayAction.fadeOut(fadeOutSec);
    else this.castOverlayAction.stop();
    this.castOverlayAction = null;
  }

  dispose(): void {
    this.cancelCast();
    this.mixer.stopAllAction();
  }
}
