import { Vector3, type Camera, type Object3D, type Scene, type WebGLRenderer } from 'three';
import type { Time } from '../../core/Time';
import type { QualityLevel } from '../../render/Quality';
import { DodgeIndicator } from '../../ui/DodgeIndicator';
import { HurtVignette } from '../../ui/HurtVignette';
import type { VfxManager } from '../../vfx/VfxManager';
import type { ThirdPersonCamera } from '../camera/ThirdPersonCamera';
import { AfterimagePool } from '../character/AfterimagePool';
import type { DamageEvent } from '../combat/types';
import type { MageAvatar } from './MageAvatar';
import type { PlayerController } from './PlayerController';

/** 重擊門檻：≥150 傷害＝更大擊退＋彈起＋0.5 秒硬直 */
export const HEAVY_HURT_DAMAGE = 150;
/** 受擊後無敵秒數 */
const HURT_IFRAME_SEC = 0.6;
/** 地面閃避頭 0.25 秒無敵 */
const DODGE_IFRAME_SEC = 0.25;
/** 殘影取樣時刻（閃避開始後秒數；低畫質只用頭 2 個） */
const GHOST_TIMES = [0, 0.06, 0.12, 0.18] as const;
/** 大落差落地硬直門檻（米）同硬直秒數 */
const BIG_FALL_M = 3.5;
const BIG_FALL_LAG_SEC = 0.15;
/** 完美閃避世界慢動作（真實秒數）同倍率 */
const PERFECT_SLOW_SEC = 0.34;
const PERFECT_SLOW_SCALE = 0.22;

export interface PlayerFeelDeps {
  readonly ui: HTMLElement;
  readonly scene: Scene;
  readonly player: PlayerController;
  readonly avatar: MageAvatar;
  readonly camera: ThirdPersonCamera;
  readonly vfx: VfxManager;
  readonly time: Time;
  readonly getQuality: () => QualityLevel;
  /** false＝大招運鏡等其他系統正在控制世界慢動作，唔好掂 */
  readonly canWorldSlow: () => boolean;
  /** true＝HUD 隱藏中（大招運鏡），閃避圖示一齊收起 */
  readonly isHudHidden: () => boolean;
}

/** 最近一次受擊資料（debugPlayerFeel 用） */
export interface PlayerHurtInfo {
  amount: number;
  kind: string;
  heavy: boolean;
  knockbackM: number;
  knockbackSec: number;
  staggerSec: number;
  dirX: number;
  dirZ: number;
  atSec: number;
}

export interface PlayerFeelReport {
  readonly invulnerable: boolean;
  readonly invulnRemaining: number;
  readonly dodgeInvulnerable: boolean;
  readonly dodgeElapsed: number;
  readonly dodgeCooldown: number;
  readonly dodgeCooldownMax: number;
  readonly knockbackRemaining: number;
  readonly staggerRemaining: number;
  readonly landingLagRemaining: number;
  readonly lastHurt: PlayerHurtInfo | null;
  readonly absorbedByIFrames: number;
  readonly perfectDodges: number;
  readonly lastFallM: number;
  readonly afterimagesActive: number;
  readonly afterimagesMax: number;
  readonly cameraDistance: number;
  readonly cameraFov: number;
  readonly vignetteOpacity: number;
  readonly worldSlow: number;
}

/**
 * 主角手感總控（T13b）：受擊擊退／硬直／紅邊／鏡頭後彈、受擊無敵幀、地面閃避（無敵、殘影、起步塵、FOV、
 * 冷卻圖示、完美閃避）、起跳擠壓、落地按落差揚塵同硬直、跑步細塵。
 * Game 只需要：absorbHit()（判斷係咪無敵）、onHurt()（扣血之後）、update()（每幀）、prewarm()、reset()。
 */
export class PlayerFeel {
  readonly afterimages = new AfterimagePool();
  readonly vignette: HurtVignette;
  readonly dodgeIndicator: DodgeIndicator;

  private invulnTimer = 0;
  private hurtInfo: PlayerHurtInfo = {
    amount: 0, kind: '', heavy: false, knockbackM: 0, knockbackSec: 0, staggerSec: 0, dirX: 0, dirZ: 0, atSec: 0,
  };
  private hasHurt = false;
  private absorbed = 0;
  private perfectDodges = 0;
  private perfectUsedThisDodge = false;
  private perfectSlowTimer = 0;
  private perfectSlowOwned = false;

  private wasDashing = false;
  private ghostIdx = 0;
  private wasGrounded = true;
  private airPeakY = 0;
  private airFlew = false;
  private lastFallM = 0;
  private runDustTimer = 0;
  private runDustSide = 1;

  private readonly tmpPos = new Vector3();
  private readonly tmpNormal = new Vector3();

  constructor(private readonly d: PlayerFeelDeps) {
    this.vignette = new HurtVignette(d.ui);
    this.dodgeIndicator = new DodgeIndicator(d.ui);
    d.scene.add(this.afterimages.group);
  }

  /** 主角模型載入後建立殘影池並預熱殘影材質（蒙皮版＋剛體版 program） */
  prewarm(renderer: WebGLRenderer, camera: Camera): void {
    const exclude = new Set<Object3D>();
    const cloth = this.d.avatar.clothObject;
    if (cloth) exclude.add(cloth);
    this.d.avatar.root.updateMatrixWorld(true);
    this.afterimages.build(this.d.avatar.modelRoot, GHOST_TIMES.length, exclude);
    this.afterimages.prewarm(renderer, camera, this.d.scene);
  }

  /** 而家係咪無敵（受擊無敵幀或閃避無敵幀） */
  get invulnerable(): boolean {
    return this.invulnTimer > 0 || this.dodgeInvulnerable;
  }

  private get dodgeInvulnerable(): boolean {
    const p = this.d.player;
    return p.dashing && !p.isFlying && p.dashElapsed < DODGE_IFRAME_SEC;
  }

  /**
   * 扣血之前叫：無敵中回傳 true（呢下唔扣血、唔擊退）。
   * 閃避無敵幀內被 Boss 打中＝完美閃避：稜鏡彈反火花＋短暫世界慢動作＋「完美閃避」字樣（每次閃避只觸發一次）。
   */
  absorbHit(ev: DamageEvent): boolean {
    if (this.invulnTimer > 0) {
      this.absorbed++;
      return true;
    }
    if (!this.dodgeInvulnerable) return false;
    this.absorbed++;
    if (!this.perfectUsedThisDodge && ev.attackerId === 'opponent') {
      this.perfectUsedThisDodge = true;
      this.perfectDodges++;
      const feet = this.d.avatar.root.position;
      this.tmpPos.set(feet.x, feet.y + 1.15, feet.z);
      // 火花朝住攻擊嚟嘅方向（擊退方向嘅反方向）
      this.tmpNormal.set(-ev.knockback.x, 0, -ev.knockback.z);
      if (this.tmpNormal.lengthSq() < 1e-4) this.tmpNormal.set(-Math.sin(this.d.player.yaw), 0, -Math.cos(this.d.player.yaw));
      this.tmpNormal.normalize();
      this.d.vfx.spawn('presets/prism-parry', { position: this.tmpPos, normal: this.tmpNormal, size: 1.15, color: '#ffe3a0' });
      this.dodgeIndicator.flashPerfect();
      this.d.camera.addTrauma(0.12);
      if (this.d.canWorldSlow()) {
        this.d.time.setWorldSlow(PERFECT_SLOW_SCALE);
        this.perfectSlowTimer = PERFECT_SLOW_SEC;
        this.perfectSlowOwned = true;
      }
    }
    return true;
  }

  /**
   * 扣血之後叫（死亡都叫，擊退照做）：按傷害擊退 1–4 m、重擊彈起＋0.5 秒硬直、方向性受擊動作、
   * 紅邊強度跟傷害、鏡頭後彈；未死就開 0.6 秒無敵幀。
   */
  onHurt(ev: DamageEvent, hpRatioAfter: number): void {
    const p = this.d.player;
    const amt = ev.amount;
    const heavy = amt >= HEAVY_HURT_DAMAGE;
    // 擊退距離：110 → 約 1.1 m、340 → 3.2 m、420 → 4 m
    const dist = Math.max(1, Math.min(4, 1 + (amt - 100) / 107));
    const dur = heavy ? 0.4 : 0.25;
    const stagger = heavy ? 0.5 : 0;

    // 方向：優先用攻擊帶嘅擊退向量（Boss 已算好「遠離攻擊源」），否則由命中點推開，再唔得就向後
    let dx = ev.knockback.x;
    let dz = ev.knockback.z;
    if (dx * dx + dz * dz < 1e-4) {
      const feet = this.d.avatar.root.position;
      dx = feet.x - ev.hitPos.x;
      dz = feet.z - ev.hitPos.z;
    }
    if (dx * dx + dz * dz < 1e-4) {
      dx = Math.sin(p.yaw);
      dz = Math.cos(p.yaw);
    }
    const len = Math.hypot(dx, dz);
    dx /= len;
    dz /= len;
    p.applyHurtKnockback(dx, dz, dist, dur, heavy ? 4.2 : 0, stagger);

    const alive = hpRatioAfter > 0;
    if (alive) {
      this.d.avatar.triggerHit(ev.slowSec, heavy);
      this.invulnTimer = HURT_IFRAME_SEC;
    }
    this.d.avatar.triggerHurtRecoil(dx, dz, p.yaw, heavy ? 1.2 : 0.6);
    // R3-2（第 3 次評審：玩家受擊幾乎冇反饋）：輕傷紅邊下限 0.4 → 0.7，光猛場景都睇得到「中咗」
    this.vignette.hit(Math.max(0.7, Math.min(1, 0.45 + amt / 450)));
    this.d.camera.addBackKick(heavy ? 0.5 : 0.24, heavy ? 0.42 : 0.3);
    if (heavy && !p.isFlying) {
      const feet = this.d.avatar.root.position;
      this.tmpPos.set(feet.x, feet.y + 0.05, feet.z);
      this.d.vfx.spawn('presets/smoke-puff', { position: this.tmpPos, size: 0.5, color: '#cfc7be' });
    }

    const h = this.hurtInfo;
    h.amount = amt;
    h.kind = ev.kind;
    h.heavy = heavy;
    h.knockbackM = dist;
    h.knockbackSec = dur;
    h.staggerSec = stagger;
    h.dirX = dx;
    h.dirZ = dz;
    h.atSec = this.d.time.realElapsed;
    this.hasHurt = true;
  }

  /**
   * 每幀（對戰模擬中）：gameDt＝世界時間（無敵幀、殘影淡出）、realDt＝真實時間（UI、慢動作收尾）。
   * 必須喺 avatar.update 之後（殘影要取最新骨骼姿勢）、camera.update 之前（FOV／後彈當幀生效）。
   */
  update(realDt: number, gameDt: number, hpRatio: number): void {
    const p = this.d.player;
    this.invulnTimer = Math.max(0, this.invulnTimer - gameDt);
    this.d.avatar.setIFrameBlink(this.invulnTimer > 0 && hpRatio > 0);

    this.updateDodge();
    this.afterimages.update(gameDt);
    this.updatePerfectSlow(realDt);
    this.updateLandingAndDust(gameDt);

    const cdMax = Math.max(0.01, p.tuning.dashCooldown);
    this.dodgeIndicator.update(realDt, p.isFlying ? 0 : p.dashCooldownTimer / cdMax, this.d.isHudHidden());
    this.vignette.update(realDt, hpRatio);
  }

  private updateDodge(): void {
    const p = this.d.player;
    // 地面閃避或飛行瞬移都出殘影（飛行瞬移無無敵幀，見 dodgeInvulnerable）
    const dashing = (p.dashing && !p.isFlying) || p.blinking;
    if (dashing && !this.wasDashing) {
      // 閃避起步：腳下揚塵＋細風壓圈
      this.ghostIdx = 0;
      this.perfectUsedThisDodge = false;
      const feet = this.d.avatar.root.position;
      this.tmpPos.set(feet.x, feet.y + 0.04, feet.z);
      this.d.vfx.spawn('presets/smoke-puff', { position: this.tmpPos, size: 0.52, color: '#cfc7be' });
      this.d.vfx.spawn('presets/shockwave', { position: this.tmpPos, size: 0.36, color: '#f3e4cc' });
      this.afterimages.setMaxActive(this.d.getQuality() === 'low' ? 2 : GHOST_TIMES.length);
    }
    if (dashing) {
      const maxGhosts = this.afterimages.maxActive;
      const t = p.blinking ? p.blinkElapsed : p.dashElapsed;
      if (this.ghostIdx < maxGhosts && t >= (GHOST_TIMES[this.ghostIdx] ?? Infinity)) {
        this.d.avatar.modelRoot.updateMatrixWorld(true);
        // 第一個殘影最實，之後逐個淡啲
        this.afterimages.capture(this.d.avatar.root.position.y, 0.3, 0.85 - this.ghostIdx * 0.12);
        this.ghostIdx++;
      }
    }
    this.d.camera.setDodgeActive(dashing);
    this.wasDashing = dashing;
  }

  /** 完美閃避慢動作：最後 40% 時間線性收返正常速度；被大招運鏡接手就放手 */
  private updatePerfectSlow(realDt: number): void {
    if (!this.perfectSlowOwned) return;
    if (!this.d.canWorldSlow()) {
      this.perfectSlowOwned = false;
      this.perfectSlowTimer = 0;
      return;
    }
    this.perfectSlowTimer = Math.max(0, this.perfectSlowTimer - realDt);
    const tail = PERFECT_SLOW_SEC * 0.4;
    const k = this.perfectSlowTimer >= tail ? 0 : 1 - this.perfectSlowTimer / tail;
    this.d.time.setWorldSlow(PERFECT_SLOW_SCALE + (1 - PERFECT_SLOW_SCALE) * k);
    if (this.perfectSlowTimer <= 0) {
      this.d.time.setWorldSlow(1);
      this.perfectSlowOwned = false;
    }
  }

  /** 起跳擠壓、落地按落差揚塵／壓扁／硬直、跑步細塵 */
  private updateLandingAndDust(gameDt: number): void {
    const p = this.d.player;
    const feet = this.d.avatar.root.position;
    const grounded = p.grounded && !p.isFlying;
    if (!grounded) {
      if (this.wasGrounded) {
        this.airPeakY = feet.y;
        this.airFlew = p.isFlying;
        // 起跳：先壓扁 6% 再彈成拉長
        if (p.verticalSpeed > 3) this.d.avatar.punchSquash(-0.06, 3.6);
      }
      this.airPeakY = Math.max(this.airPeakY, feet.y);
      if (p.isFlying) this.airFlew = true;
    } else if (!this.wasGrounded && !this.airFlew) {
      // 飛行降落已有自己嘅塵同屈膝（Game.onFlightExit），呢度只處理跳／跌
      const fall = Math.max(0, this.airPeakY - feet.y);
      this.lastFallM = fall;
      const f = Math.min(1, fall / 5);
      this.d.avatar.addSquash(-(0.035 + 0.075 * f));
      if (fall > 1.2) this.d.avatar.triggerLandingCushion(0.95 + 0.35 * f);
      if (fall > 0.6) {
        this.tmpPos.set(feet.x, feet.y + 0.04, feet.z);
        this.d.vfx.spawn('presets/smoke-puff', { position: this.tmpPos, size: 0.26 + 0.38 * f, color: '#d2c9bd' });
      }
      if (fall >= BIG_FALL_M) {
        p.applyLandingLag(BIG_FALL_LAG_SEC);
        this.d.vfx.spawn('presets/shockwave', { position: this.tmpPos, size: 0.4 + 0.3 * f, color: '#e6d6bf' });
        this.d.camera.addImpulseShake(0.06 + 0.08 * f, 0.22);
      }
    }
    this.wasGrounded = grounded;

    // 跑步細塵：左右腳交替、每 0.34 秒一啲（低畫質唔出）
    const speed = p.horizontalSpeed;
    if (grounded && !p.dashing && speed > 4.2 && this.d.getQuality() !== 'low') {
      this.runDustTimer -= gameDt;
      if (this.runDustTimer <= 0) {
        this.runDustTimer = 0.34;
        this.runDustSide = -this.runDustSide;
        const rx = Math.cos(p.yaw) * 0.14 * this.runDustSide;
        const rz = -Math.sin(p.yaw) * 0.14 * this.runDustSide;
        const inv = 1 / Math.max(0.01, speed);
        this.tmpPos.set(feet.x + rx - p.velocity.x * inv * 0.25, feet.y + 0.03, feet.z + rz - p.velocity.z * inv * 0.25);
        this.d.vfx.spawn('presets/smoke-puff', { position: this.tmpPos, size: 0.2, color: '#d8cfc2' });
      }
    } else {
      this.runDustTimer = Math.min(this.runDustTimer, 0.1);
    }
  }

  report(): PlayerFeelReport {
    const p = this.d.player;
    return {
      invulnerable: this.invulnerable,
      invulnRemaining: Number(Math.max(this.invulnTimer, this.dodgeInvulnerable ? DODGE_IFRAME_SEC - p.dashElapsed : 0).toFixed(3)),
      dodgeInvulnerable: this.dodgeInvulnerable,
      dodgeElapsed: Number(p.dashElapsed.toFixed(3)),
      dodgeCooldown: Number(p.dashCooldownTimer.toFixed(3)),
      dodgeCooldownMax: p.tuning.dashCooldown,
      knockbackRemaining: Number(p.knockbackRemaining.toFixed(3)),
      staggerRemaining: Number(p.staggerRemaining.toFixed(3)),
      landingLagRemaining: Number(p.landingLagRemaining.toFixed(3)),
      lastHurt: this.hasHurt ? { ...this.hurtInfo } : null,
      absorbedByIFrames: this.absorbed,
      perfectDodges: this.perfectDodges,
      lastFallM: Number(this.lastFallM.toFixed(2)),
      afterimagesActive: this.afterimages.activeCount,
      afterimagesMax: this.afterimages.maxActive,
      cameraDistance: Number(this.d.camera.currentDistanceM.toFixed(3)),
      cameraFov: Number(this.d.camera.camera.fov.toFixed(2)),
      vignetteOpacity: Number(this.vignette.currentOpacity.toFixed(3)),
      worldSlow: this.d.time.worldSlowScale,
    };
  }

  /** 開局／重來／返標題：清晒狀態，慢動作如果係自己開嘅就還原 */
  reset(): void {
    this.invulnTimer = 0;
    this.hasHurt = false;
    this.perfectUsedThisDodge = false;
    if (this.perfectSlowOwned) this.d.time.setWorldSlow(1);
    this.perfectSlowOwned = false;
    this.perfectSlowTimer = 0;
    this.wasDashing = false;
    this.ghostIdx = 0;
    this.wasGrounded = true;
    this.airFlew = false;
    this.runDustTimer = 0;
    this.afterimages.reset();
    this.vignette.reset();
    this.dodgeIndicator.reset();
    this.d.camera.setDodgeActive(false);
    this.d.avatar.setIFrameBlink(false);
  }
}
