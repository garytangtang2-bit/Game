import { Vector3 } from 'three';
import type { GameAudio } from './GameAudio';

/** 玩家音效狀態追蹤：施法儲能循環音、飛行風聲、起飛／降落、衝刺風切。 */

/** 飛行風聲／起飛降落偵測需要嘅玩家狀態（PlayerController 結構相容） */
export interface AudioPlayerState {
  readonly position: Vector3;
  readonly velocity: Vector3;
  readonly verticalSpeed: number;
  readonly isFlying: boolean;
  readonly isBoosting: boolean;
  readonly dashing: boolean;
}

/**
 * 玩家相關音效狀態追蹤：
 * - 施法蓄力：儲能循環音跟進度升調、跟住玩家移動；釋放時收聲＋whoomp；0.4 秒冇事件自動收聲；
 * - 飛行：風聲強度跟速度、起飛／降落邊緣觸發；
 * - 衝刺：起步邊緣觸發風切。
 */
export class PlayerAudioTracker {
  readonly pos = new Vector3();
  private wasFlying = false;
  private wasDashing = false;
  private chargeToken = 0;
  private chargeSeen = 0;

  constructor(private readonly audio: GameAudio) {}

  onCastPhase(elementIdx: number, phase: 'charge' | 'release' | 'recover', progress: number): void {
    const engine = this.audio.engine;
    if (!engine) return;
    if (phase === 'charge') {
      if (progress <= 0 || this.chargeToken === 0) {
        this.audio.stopLoop(this.chargeToken, 0.05);
        this.chargeToken = this.audio.startLoop('charge', this.pos, 1, elementIdx);
      }
      this.audio.controlLoop(this.chargeToken, progress);
      this.chargeSeen = engine.now;
    } else if (phase === 'release' && this.chargeToken !== 0) {
      this.audio.stopLoop(this.chargeToken, 0.07);
      this.chargeToken = 0;
      this.audio.play('castRelease', this.pos, 1, elementIdx);
    }
  }

  update(player: AudioPlayerState): void {
    const engine = this.audio.engine;
    if (!engine) return;
    this.pos.copy(player.position);
    const v = player.velocity;
    const speed = Math.sqrt(v.x * v.x + v.z * v.z + player.verticalSpeed * player.verticalSpeed);
    this.audio.wind?.update(speed, player.isFlying, player.isBoosting);
    if (player.isFlying !== this.wasFlying) {
      this.audio.play(player.isFlying ? 'flightTakeoff' : 'flightLand', this.pos);
      this.wasFlying = player.isFlying;
    }
    if (player.dashing && !this.wasDashing) this.audio.play('dash', this.pos);
    this.wasDashing = player.dashing;

    if (this.chargeToken !== 0) {
      this.audio.moveLoop(this.chargeToken, this.pos);
      if (engine.now - this.chargeSeen > 0.4) {
        this.audio.stopLoop(this.chargeToken, 0.1);
        this.chargeToken = 0;
      }
    }
  }
}
