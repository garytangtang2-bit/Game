import {
  type AnimationAction, type AnimationClip, AnimationMixer, LoopOnce, LoopRepeat, type Object3D,
} from 'three';
import { CAST_CLIP_NAME, CAST_RELEASE_RATIO, CROSSFADE, type CastKind, LOOP_CLIPS } from './AnimConfig';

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
  action: AnimationAction;
  releaseTime: number;
  resolved: boolean;
  resolve: () => void;
}

/**
 * 封裝 Three.js AnimationMixer：處理交叉淡入（0.15–0.25s）、單次／循環切換與施法出招幀 Promise。
 */
export class CharacterAnimController {
  readonly mixer: AnimationMixer;
  private readonly actions = new Map<string, AnimationAction>();
  private currentName = '';
  private currentAction: AnimationAction | null = null;
  private pendingCast: PendingCast | null = null;
  private castTimer = 0;
  private castDuration = 0;
  private castReleaseTime = 0;

  constructor(root: Object3D, clips: readonly AnimationClip[]) {
    this.mixer = new AnimationMixer(root);
    for (const clip of clips) {
      const action = this.mixer.clipAction(clip);
      if (LOOP_CLIPS.has(clip.name)) {
        action.setLoop(LoopRepeat, Infinity);
      } else {
        action.setLoop(LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(clip.name, action);
    }
    this.play('Idle', 0);
  }

  get activeClip(): string {
    return this.currentName;
  }

  get isCasting(): boolean {
    return this.castTimer > 0;
  }

  /** 切換動畫並執行平滑交叉淡入 */
  play(name: string, fade: number = CROSSFADE.normal, forceRestart = false): AnimationAction | null {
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
   * 播放施法動畫，並回傳 Promise 於「出招幀」時 resolve。
   * 可傳入 maxReleaseSec 上限（例如雷龍 0.30 秒快速蓄力出龍，避免長動畫空檔）。
   */
  cast(kind: CastKind, maxReleaseSec?: number): Promise<void> {
    this.cancelCast();
    const clipName = CAST_CLIP_NAME[kind];
    const action = this.play(clipName, CROSSFADE.fast, true);
    if (!action) return Promise.resolve();

    const duration = Math.max(0.25, action.getClip().duration);
    const defaultRelease = duration * CAST_RELEASE_RATIO[kind];
    const releaseTime = maxReleaseSec !== undefined ? Math.min(defaultRelease, maxReleaseSec) : defaultRelease;
    if (maxReleaseSec !== undefined && defaultRelease > maxReleaseSec) {
      // 加快動畫播放速率令手勢與 0.3 秒出招瞬間精準對齊
      const speed = Math.min(2.6, defaultRelease / Math.max(0.12, maxReleaseSec));
      action.setEffectiveTimeScale(speed);
      this.castDuration = duration / speed;
    } else {
      this.castDuration = kind === 'channel' ? Math.min(duration, 0.9) : duration;
    }
    this.castTimer = this.castDuration;
    this.castReleaseTime = releaseTime;

    return new Promise<void>((resolve) => {
      this.pendingCast = { action, releaseTime, resolved: false, resolve };
    });
  }

  /** 回傳目前施法分階段資訊（參照 meteor-strike.js getStageInfo，以 smoothstep 平滑切換各特效層） */
  getCastStageInfo(): CastStageInfo {
    if (this.castTimer <= 0 || this.castDuration <= 0.001) {
      return { stage: 'idle', progress: 0, runeLevel: 0, releaseBurst: 0, clothPulse: 0 };
    }
    const elapsed = Math.max(0, this.castDuration - this.castTimer);
    const rel = Math.max(0.08, this.castReleaseTime);
    const progress = Math.min(1, elapsed / this.castDuration);

    if (elapsed < rel * 0.25) {
      const k = smoothstep01(0, rel * 0.25, elapsed);
      return { stage: 'anticipation', progress, runeLevel: k * 0.45, releaseBurst: 0, clothPulse: k * 0.35 };
    }
    if (elapsed < rel) {
      const k = smoothstep01(rel * 0.25, rel, elapsed);
      return { stage: 'charge', progress, runeLevel: 0.45 + k * 0.55, releaseBurst: 0, clothPulse: 0.35 + k * 0.45 };
    }
    if (elapsed < rel + 0.22) {
      const k = smoothstep01(rel, rel + 0.22, elapsed);
      return { stage: 'release', progress, runeLevel: 1.0 - k * 0.25, releaseBurst: 1.0 - k * 0.35, clothPulse: 1.0 - k * 0.2 };
    }
    const fade = 1 - smoothstep01(rel + 0.22, this.castDuration, elapsed);
    return { stage: 'followthrough', progress, runeLevel: fade * 0.75, releaseBurst: fade * 0.65, clothPulse: fade * 0.8 };
  }

  /** 強制結束施法狀態（重置或新施法打斷時安全 resolve，避免呼叫端卡死） */
  cancelCast(): void {
    if (this.pendingCast && !this.pendingCast.resolved) {
      this.pendingCast.resolved = true;
      this.pendingCast.resolve();
    }
    this.pendingCast = null;
    this.castTimer = 0;
    this.castDuration = 0;
    this.castReleaseTime = 0;
  }

  update(dt: number): void {
    if (dt <= 0) return;
    this.mixer.update(dt);
    if (this.pendingCast) {
      const elapsed = this.castDuration - Math.max(0, this.castTimer - dt);
      if (!this.pendingCast.resolved && elapsed >= this.pendingCast.releaseTime) {
        this.pendingCast.resolved = true;
        this.pendingCast.resolve();
      }
    }
    if (this.castTimer > 0) {
      this.castTimer = Math.max(0, this.castTimer - dt);
      if (this.castTimer === 0) this.pendingCast = null;
    }
  }

  dispose(): void {
    this.cancelCast();
    this.mixer.stopAllAction();
  }
}
