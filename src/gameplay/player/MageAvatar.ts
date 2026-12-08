import {
  Box3, DoubleSide, Group, Mesh, MeshBasicMaterial, RingGeometry, Vector3, type WebGLRenderer,
} from 'three';
import { getGltfLoader } from '../../render/Loaders';
import { CROSSFADE, type CastKind, TARGET_CHAR_HEIGHT } from '../character/AnimConfig';
import { CharacterAnimController } from '../character/CharacterAnimController';
import { HitFlashController } from '../character/HitFlash';
import { FlowingCape, HandGlowRig, styleKayKitModel } from '../character/KayKitRig';
import { HandLightningArcs } from '../../skills/HandLightningArcs';

export interface MageMotionState {
  velocity: Vector3;
  verticalSpeed: number;
  yaw: number;
  grounded: boolean;
  dashing: boolean;
  hovering: boolean;
}

/**
 * 主角紅袍兜帽法師（KayKit Rogue_Hooded 改色：紅袍＋金邊＋動態紅披風＋雙手火／紫電光）。
 */
export class MageAvatar {
  readonly root = new Group();
  private readonly modelHolder = new Group();
  private readonly hoverRing: Mesh;
  private readonly hoverRingMat: MeshBasicMaterial;
  private anim: CharacterAnimController | null = null;
  private cape: FlowingCape | null = null;
  private handGlow: HandGlowRig | null = null;
  private handArcs: HandLightningArcs | null = null;
  private readonly hitFlash = new HitFlashController();

  private phase = 0;
  private wasGrounded = true;
  private wasDashing = false;
  private jumpStartTimer = 0;
  private landTimer = 0;
  private hitTimer = 0;
  private dead = false;
  private hitToggle = false;
  private handBoostL = 0;
  private handBoostR = 0;
  private arcHoldTimer = 0;
  private forcedArcLevel = 0;
  private ultFloatHeight = 0;
  private ultRaising = false;
  private readonly tmpArcPos = new Vector3();

  constructor() {
    this.root.name = 'mageAvatar';
    this.root.add(this.modelHolder);

    // 懸浮時腳底淡入的魔法光環
    this.hoverRingMat = new MeshBasicMaterial({
      color: '#ffaa55', transparent: true, opacity: 0, side: DoubleSide, depthWrite: false,
    });
    this.hoverRing = new Mesh(new RingGeometry(0.32, 0.44, 20), this.hoverRingMat);
    this.hoverRing.rotation.x = -Math.PI / 2;
    this.hoverRing.position.y = 0.04;
    this.root.add(this.hoverRing);
  }

  /** 非同步載入處理後的 KayKit 紅袍法師模型，對齊碰撞膠囊高度並貼地 */
  async load(renderer: WebGLRenderer): Promise<void> {
    const gltf = await getGltfLoader(renderer).loadAsync('./assets/models/mage_player.glb');
    const model = gltf.scene;
    model.rotation.y = Math.PI; // KayKit 正面朝 +Z，轉向 -Z 對齊 PlayerController
    const box = new Box3().setFromObject(model);
    const height = Math.max(0.1, box.max.y - box.min.y);
    const scale = TARGET_CHAR_HEIGHT / height;
    model.scale.setScalar(scale);
    model.position.y = -box.min.y * scale;

    // 主角專屬暖紅跟隨補光與暖金邊緣光：只套用於角色材質，確保紅袍背面在任何角度都鮮紅立體不變啡黑
    styleKayKitModel(model, '#ff9c5c', 0.30, {
      fillHex: '#ffaa6e',
      fillStrength: 0.42,
      rimPower: 3.4,
    });
    this.cape = new FlowingCape({
      baseHex: '#ba1a28',
      darkHex: '#630d18',
      trimHex: '#ebb43e',
      trimLightHex: '#fff3ad',
      rimHex: '#ffb870',
      fillHex: '#ffaa6e',
      fillStrength: 0.34,
    });
    (model.getObjectByName('chest') ?? model).add(this.cape.mesh);

    // 施法與懸浮時左手火／電光、右手元素光；2–4 m 紫電弧掛於 root（1:1 真實公尺比例）並每幀對齊左手
    this.handGlow = new HandGlowRig('#ff7a1c', '#a855ff');
    this.handArcs = new HandLightningArcs();
    const leftHand = model.getObjectByName('hand.l') ?? model;
    leftHand.add(this.handGlow.left);
    (model.getObjectByName('hand.r') ?? model).add(this.handGlow.right);
    this.root.add(this.handArcs.mesh);

    this.modelHolder.add(model);
    this.hitFlash.bind(model);
    this.anim = new CharacterAnimController(model, gltf.animations);
  }

  /** 預留施法 API：於出招幀（或 maxReleaseSec 上限）resolve */
  cast(kind: CastKind, maxReleaseSec?: number): Promise<void> {
    if (!this.anim) return Promise.resolve();
    return this.anim.cast(kind, maxReleaseSec);
  }

  /** 更新左右手裝備元素對應的魔光顏色 */
  setHandElementColors(leftHex: string, rightHex: string): void {
    this.handGlow?.setColors(leftHex, rightHex);
  }

  /** 施法瞬間加劇指定手部發光並觸發 2–4 m 紫色電弧放電（自動衰減） */
  pulseHandGlow(hand: 'left' | 'right', strength = 1.6): void {
    if (hand === 'left') this.handBoostL = Math.max(this.handBoostL, strength);
    else this.handBoostR = Math.max(this.handBoostR, strength);
    this.arcHoldTimer = Math.max(this.arcHoldTimer, 1.15);
  }

  /** 大招讀條專用：浮空高度（m）與雙手高舉施法姿勢 */
  setUltFloat(height: number, raising: boolean): void {
    this.ultFloatHeight = Math.max(0, height);
    if (raising && !this.ultRaising) {
      this.anim?.cancelCast();
      this.anim?.play('Spellcast_Raise', CROSSFADE.fast, true);
      this.handBoostL = Math.max(this.handBoostL, 2.8);
      this.handBoostR = Math.max(this.handBoostR, 2.8);
    }
    this.ultRaising = raising;
  }

  /** 截圖展示用：強制維持左手紫色電弧強度與指定動畫姿勢 */
  setShowcaseArcs(level: number, animName?: string): void {
    this.forcedArcLevel = level;
    if (animName) this.anim?.play(animName, 0, false);
  }

  /** 取得指定手部世界座標（模型未載入時回退至胸口前方） */
  getHandWorldPosition(hand: 'left' | 'right', out: Vector3): Vector3 {
    const node = hand === 'left' ? this.handGlow?.left : this.handGlow?.right;
    if (node) {
      this.root.updateMatrixWorld(true);
      return node.getWorldPosition(out);
    }
    return out.copy(this.root.position).setY(this.root.position.y + 0.9);
  }

  /** 受擊回饋：播放 Hit_A／Hit_B 與 0.1 秒閃白 */
  triggerHit(slowSec = 0): void {
    if (this.dead) return;
    this.hitFlash.triggerFlash(0.1);
    if (slowSec > 0) this.hitFlash.setSlowRemaining(slowSec);
    this.hitTimer = 0.28;
    this.hitToggle = !this.hitToggle;
    this.anim?.cancelCast();
    this.anim?.play(this.hitToggle ? 'Hit_A' : 'Hit_B', CROSSFADE.fast, true);
  }

  /** 死亡演出：鎖定播放 Death_A */
  triggerDeath(): void {
    if (this.dead) return;
    this.dead = true;
    this.hitFlash.triggerFlash(0.12);
    this.anim?.cancelCast();
    this.anim?.play('Death_A', CROSSFADE.fast, true);
  }

  reset(): void {
    this.phase = 0;
    this.wasGrounded = true;
    this.wasDashing = false;
    this.jumpStartTimer = 0;
    this.landTimer = 0;
    this.hitTimer = 0;
    this.dead = false;
    this.handBoostL = 0;
    this.handBoostR = 0;
    this.arcHoldTimer = 0;
    this.forcedArcLevel = 0;
    this.ultFloatHeight = 0;
    this.ultRaising = false;
    this.modelHolder.position.set(0, 0, 0);
    this.hoverRingMat.opacity = 0;
    this.hitFlash.reset();
    this.anim?.cancelCast();
    this.anim?.play('Idle', 0);
  }

  update(dt: number, state: MageMotionState): void {
    if (dt <= 0) return;
    const speed = Math.hypot(state.velocity.x, state.velocity.z);
    this.phase += dt * (state.hovering ? 4.2 : 2.6);

    // 大招浮空 2 m 或懸浮微上下浮動，其餘狀態腳底嚴格貼地
    const baseY = state.hovering ? 0.08 + Math.sin(this.phase) * 0.055 : 0;
    const targetY = this.ultFloatHeight > 0.01
      ? this.ultFloatHeight + Math.sin(this.phase * 1.4) * 0.07
      : baseY;
    this.modelHolder.position.y += (targetY - this.modelHolder.position.y) * Math.min(1, dt * 10);

    // 懸浮光環與雙手魔光
    const targetRing = this.ultFloatHeight > 0.05 ? 0.95 : state.hovering ? 0.72 : 0;
    this.hoverRingMat.opacity += (targetRing - this.hoverRingMat.opacity) * Math.min(1, dt * 10);
    this.hoverRing.position.y = Math.max(0.04, this.modelHolder.position.y + 0.04);
    this.hoverRing.rotation.z += dt * (this.ultFloatHeight > 0.05 ? 5.2 : 2.4);
    const glowTarget = this.ultRaising ? 2.1 : this.anim?.isCasting ? 1.15 : state.hovering ? 0.72 : state.dashing ? 0.55 : 0.18;
    this.handBoostL = Math.max(0, this.handBoostL - dt * 2.4);
    this.handBoostR = Math.max(0, this.handBoostR - dt * 2.4);
    this.arcHoldTimer = Math.max(0, this.arcHoldTimer - dt);
    this.handGlow?.update(dt, this.dead ? 0 : glowTarget, this.handBoostL, this.handBoostR);
    // 施法中或剛出招 1.15 秒內主角左手爆發 2–4 m 紫色多分支電弧（掛於 root 對齊手心）
    if (this.handArcs && this.handGlow) {
      this.root.updateMatrixWorld(true);
      this.handGlow.left.getWorldPosition(this.tmpArcPos);
      this.root.worldToLocal(this.tmpArcPos);
      this.handArcs.mesh.position.copy(this.tmpArcPos);
    }
    const arcTarget = this.dead
      ? 0
      : Math.max(
        this.forcedArcLevel,
        this.anim?.isCasting || this.arcHoldTimer > 0
          ? 1.45
          : Math.max(this.handBoostL * 0.9, state.hovering ? 0.95 : state.dashing ? 0.65 : 0),
      );
    this.handArcs?.update(dt, arcTarget);
    this.cape?.update(dt, speed, state.verticalSpeed, state.dashing);
    this.hitFlash.update(dt);

    if (this.anim) {
      if (!this.dead) this.updateLocomotionAnim(dt, state, speed);
      this.anim.update(dt);
    }
    this.wasGrounded = state.grounded;
    this.wasDashing = state.dashing;
  }

  private updateLocomotionAnim(dt: number, state: MageMotionState, speed: number): void {
    const anim = this.anim!;
    this.jumpStartTimer = Math.max(0, this.jumpStartTimer - dt);
    this.landTimer = Math.max(0, this.landTimer - dt);
    this.hitTimer = Math.max(0, this.hitTimer - dt);
    if (anim.isCasting || this.hitTimer > 0 || this.forcedArcLevel > 0 || this.ultRaising) return;

    // 計算相對角色面向的本地前後／左右分量（前 = -Z，右 = +X）
    const fx = -Math.sin(state.yaw);
    const fz = -Math.cos(state.yaw);
    const rx = Math.cos(state.yaw);
    const rz = -Math.sin(state.yaw);
    const localFwd = state.velocity.x * fx + state.velocity.z * fz;
    const localRight = state.velocity.x * rx + state.velocity.z * rz;

    if (state.dashing) {
      const clip = Math.abs(localRight) > Math.abs(localFwd) * 1.15
        ? (localRight >= 0 ? 'Dodge_Right' : 'Dodge_Left')
        : (localFwd < -0.2 ? 'Dodge_Backward' : 'Dodge_Forward');
      anim.play(clip, CROSSFADE.fast, !this.wasDashing);
      return;
    }
    if (!state.grounded) {
      if (this.wasGrounded && state.verticalSpeed > 1.0) {
        this.jumpStartTimer = 0.22;
        anim.play('Jump_Start', CROSSFADE.fast, true);
      } else if (this.jumpStartTimer <= 0) {
        anim.play('Jump_Idle', state.hovering ? CROSSFADE.smooth : CROSSFADE.normal);
      }
      return;
    }
    if (!this.wasGrounded) {
      this.landTimer = 0.2;
      anim.play('Jump_Land', CROSSFADE.fast, true);
      return;
    }
    if (this.landTimer > 0 && speed < 1.2) return;
    if (speed < 0.35) {
      anim.play('Idle', CROSSFADE.smooth);
    } else if (Math.abs(localRight) > Math.abs(localFwd) * 1.15) {
      anim.play(localRight >= 0 ? 'Running_Strafe_Right' : 'Running_Strafe_Left', CROSSFADE.normal);
    } else if (localFwd < -0.25) {
      anim.play('Walking_Backwards', CROSSFADE.normal);
    } else {
      anim.play('Running_A', CROSSFADE.normal);
    }
  }
}
