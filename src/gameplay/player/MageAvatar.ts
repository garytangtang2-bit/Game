import {
  Box3, Group, type Mesh, type MeshStandardMaterial, Object3D, Vector3, type WebGLRenderer,
} from 'three';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { getGltfLoader } from '../../render/Loaders';
import { HandLightningArcs } from '../../skills/HandLightningArcs';
import { CROSSFADE, type CastKind, TARGET_CHAR_HEIGHT } from '../character/AnimConfig';
import { CastVfxRig } from '../character/CastVfxRig';
import { CharacterAnimController } from '../character/CharacterAnimController';
import {
  createAccessoryDetailMaterial, PLAYER_CHAR_STYLE, styleKayKitCharacter,
} from '../character/CharacterMaterials';
import {
  buildArcaneFocusMesh, buildBodyAccessoriesMesh, buildHoodTrimMesh, PLAYER_PART_PALETTE,
} from '../character/CharacterParts';
import { FlightTrailPool } from '../character/FlightTrailPool';
import { FootGroundIK } from '../character/FootGroundIK';
import { HitFlashController } from '../character/HitFlash';
import { type CharacterRenderStats, measureCharacterRenderStats } from '../character/KayKitRig';
import { ProceduralPoseRig } from '../character/ProceduralPoseRig';
import { PLAYER_CLOTH_PALETTE, ShaderCloth } from '../character/ShaderCloth';

export interface MageMotionState {
  velocity: Vector3;
  verticalSpeed: number;
  yaw: number;
  grounded: boolean;
  dashing: boolean;
  hovering: boolean;
  isFlying?: boolean;
  isBoosting?: boolean;
  localAcceleration?: Readonly<Vector3>;
}

/**
 * 主角紅袍兜帽法師（00GameDevs 標準重製：細節材質著色器、多零件肩披／腰包／兜帽金邊／魔晶法杖、
 * 頂點著色器次要動態披風與腰帶飄尾、單 DC 施法符文與蓄力粒子、雙腳貼地 IK）。
 */
export class MageAvatar {
  readonly root = new Group();
  /** 世界空間飛行風痕拖尾（由 Game 加入 scene，避免跟隨角色旋轉） */
  readonly trailPool = new FlightTrailPool();
  private readonly modelHolder = new Group();
  private readonly leftHandAnchor = new Object3D();
  private readonly rightHandAnchor = new Object3D();
  private readonly leftFootAnchor = new Object3D();
  private readonly rightFootAnchor = new Object3D();
  private readonly castVfx = new CastVfxRig('#ff7a1c', '#a855ff', '#ffaa55', 9527);
  private readonly footIK = new FootGroundIK();
  private readonly poseRig = new ProceduralPoseRig();
  private readonly hitFlash = new HitFlashController();

  private physics: PhysicsWorld | null = null;
  private anim: CharacterAnimController | null = null;
  private cloth: ShaderCloth | null = null;
  private handArcs: HandLightningArcs | null = null;
  private accMat: MeshStandardMaterial | null = null;
  private accTimeUniform: { value: number } | null = null;
  private readonly accMeshes: Mesh[] = [];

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
  private flightPitch = 0;
  private flightBank = 0;
  private glowSmooth = 0;
  private hoverSmooth = 0;
  private readonly tmpHandL = new Vector3();
  private readonly tmpHandR = new Vector3();
  private readonly tmpTrailHL = new Vector3();
  private readonly tmpTrailHR = new Vector3();
  private readonly tmpTrailFL = new Vector3();
  private readonly tmpTrailFR = new Vector3();

  constructor(physics?: PhysicsWorld) {
    this.physics = physics ?? null;
    this.root.name = 'mageAvatar';
    this.root.add(this.modelHolder);
    this.root.add(this.castVfx.mesh);
    this.leftHandAnchor.name = 'handAnchorL';
    this.rightHandAnchor.name = 'handAnchorR';
  }

  /** 注入物理世界以啟用逐腳射線貼地對齊 */
  setPhysics(physics: PhysicsWorld): void {
    this.physics = physics;
  }

  /** 非同步載入 KayKit 紅袍法師並組裝 00GameDevs 標準細節材質、配件、動態布料與施法特效層 */
  async load(renderer: WebGLRenderer): Promise<void> {
    const gltf = await getGltfLoader(renderer).loadAsync('./assets/models/mage_player.glb');
    const model = gltf.scene;
    model.rotation.y = Math.PI; // KayKit 正面朝 +Z，轉向 -Z 對齊 PlayerController
    const box = new Box3().setFromObject(model);
    const height = Math.max(0.1, box.max.y - box.min.y);
    const scale = TARGET_CHAR_HEIGHT / height;
    model.scale.setScalar(scale);
    model.position.y = -box.min.y * scale;

    // 1) 主體材質細節著色器（布紋、金飾微閃、皮革壓紋、夕陽輪廓光）並隱藏僵硬靜態 Rogue_Cape
    styleKayKitCharacter(model, PLAYER_CHAR_STYLE);

    // 2) assembleObject 風格多零件合併裝飾（共用 1 個細節材質，每骨僅 1 draw call）
    const acc = createAccessoryDetailMaterial(PLAYER_CHAR_STYLE);
    this.accMat = acc.material;
    this.accTimeUniform = acc.timeUniform;
    const chest = model.getObjectByName('chest') ?? model;
    const head = model.getObjectByName('head') ?? chest;
    const handL = model.getObjectByName('hand.l') ?? model;
    const handR = model.getObjectByName('hand.r') ?? model;

    const bodyAcc = buildBodyAccessoriesMesh(PLAYER_PART_PALETTE, acc.material, 11);
    const hoodAcc = buildHoodTrimMesh(PLAYER_PART_PALETTE, acc.material, 73);
    const focusAcc = buildArcaneFocusMesh(PLAYER_PART_PALETTE, acc.material, 149);
    chest.add(bodyAcc.mesh);
    head.add(hoodAcc.mesh);
    handR.add(focusAcc.mesh);
    this.accMeshes.push(bodyAcc.mesh, hoodAcc.mesh, focusAcc.mesh);

    // 3) GPU 頂點著色器次要動態布料（長披風＋雙腰帶飄尾＋分層袍擺，帶身體與雙腿動態球體防穿模約束）
    this.cloth = new ShaderCloth(PLAYER_CLOTH_PALETTE);
    chest.add(this.cloth.mesh);
    this.cloth.bind(model);

    // 4) 手部／腳部錨點與 2–4 m 紫色多分支電弧
    handL.add(this.leftHandAnchor);
    handR.add(this.rightHandAnchor);
    const footL = model.getObjectByName('foot.l') ?? model;
    const footR = model.getObjectByName('foot.r') ?? model;
    footL.add(this.leftFootAnchor);
    footR.add(this.rightFootAnchor);
    this.handArcs = new HandLightningArcs();
    this.root.add(this.handArcs.mesh);

    this.modelHolder.add(model);
    this.hitFlash.bind(this.modelHolder);
    this.footIK.bind(model);
    this.poseRig.bind(model);
    this.anim = new CharacterAnimController(model, gltf.animations);
  }

  /** 預留施法 API：於出招幀（或 maxReleaseSec 上限）resolve */
  cast(kind: CastKind, maxReleaseSec?: number): Promise<void> {
    if (!this.anim) return Promise.resolve();
    return this.anim.cast(kind, maxReleaseSec);
  }

  /** 更新左右手裝備元素對應的魔光與符文環顏色 */
  setHandElementColors(leftHex: string, rightHex: string): void {
    this.castVfx.setColors(leftHex, rightHex);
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
    const node = hand === 'left' ? this.leftHandAnchor : this.rightHandAnchor;
    if (node.parent) {
      this.root.updateMatrixWorld(true);
      return node.getWorldPosition(out);
    }
    return out.copy(this.root.position).setY(this.root.position.y + 0.9);
  }

  /** 回傳角色目前渲染 draw calls 與三角形統計（供驗證 ≤12 DC、≤40k tris） */
  getRenderStats(): CharacterRenderStats {
    return measureCharacterRenderStats(this.root);
  }

  /** 最近一次逐腳貼地取樣的最大誤差（m） */
  get footErrorM(): number {
    return this.footIK.maxFootErrorM;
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

  /** 外部觸發降落屈膝緩衝（例如 onFlightExit） */
  triggerLandingCushion(strength = 1.0): void {
    this.poseRig.triggerLandingCushion(strength);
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
    this.flightPitch = 0;
    this.flightBank = 0;
    this.glowSmooth = 0;
    this.hoverSmooth = 0;
    this.modelHolder.position.set(0, 0, 0);
    this.modelHolder.rotation.set(0, 0, 0);
    this.castVfx.reset();
    this.cloth?.reset();
    this.footIK.reset();
    this.poseRig.reset();
    this.trailPool.reset();
    this.hitFlash.reset();
    this.anim?.cancelCast();
    this.anim?.play('Idle', 0);
  }

  update(dt: number, state: MageMotionState): void {
    if (dt <= 0) return;
    const speed = Math.hypot(state.velocity.x, state.velocity.z);
    const flying = Boolean(state.isFlying ?? state.hovering);
    const boosting = Boolean(state.isBoosting);
    this.phase += dt * (flying ? 4.2 : 2.6);
    if (this.accTimeUniform) this.accTimeUniform.value += dt;

    // 1) 更新角色骨骼動畫並逐腳取樣地面高度（先跑動畫再算骨盆下沉量）
    if (this.anim) {
      if (!this.dead) this.updateLocomotionAnim(dt, state, speed);
      this.anim.update(dt);
    }
    this.footIK.sample(
      dt, this.physics, this.root,
      state.grounded, !this.dead && !flying && this.ultFloatHeight < 0.02,
    );

    // 2) 程序化姿勢疊加（彈簧阻尼飛行前傾≤35°／側傾≤30°、懸停微浮、加速拉直雙手後擺、降落屈膝、施法姿勢）
    const fx = -Math.sin(state.yaw);
    const fz = -Math.cos(state.yaw);
    const rx = Math.cos(state.yaw);
    const rz = -Math.sin(state.yaw);
    const localFwd = state.velocity.x * fx + state.velocity.z * fz;
    const localRight = state.velocity.x * rx + state.velocity.z * rz;
    const accelLat = state.localAcceleration ? state.localAcceleration.x : 0;
    if (!this.wasGrounded && state.grounded && !flying) {
      this.poseRig.triggerLandingCushion(0.95);
    }
    this.poseRig.update({
      dt,
      isFlying: flying,
      isBoosting: boosting,
      localFwd,
      localRight,
      localAccelX: accelLat,
      grounded: state.grounded,
      phase: this.phase,
    });
    this.flightPitch = this.poseRig.pitchRad;
    this.flightBank = this.poseRig.bankRad;
    this.modelHolder.rotation.set(this.flightPitch, 0, this.flightBank);

    // 3) 高度對齊與解析式兩骨 IK：套用骨盆高度＋降落緩衝下沉後把高腳抬上坡面／石階
    const baseY = flying
      ? 0.08 + Math.sin(this.phase) * (boosting ? 0.025 : 0.065)
      : this.footIK.hipOffsetY + this.poseRig.hipCushionY;
    const targetY = this.ultFloatHeight > 0.01
      ? this.ultFloatHeight + Math.sin(this.phase * 1.4) * 0.07
      : baseY;
    this.modelHolder.position.y += (targetY - this.modelHolder.position.y) * Math.min(1, dt * 12);
    this.footIK.solve(dt, this.root, this.root.position.y + this.modelHolder.position.y);

    // 4) 依施法分階段（meteor-strike.js getStageInfo 風格）驅動手光、掌心符文環、蓄力粒子與布料氣浪
    const castInfo = this.anim?.getCastStageInfo();
    const glowTarget = this.dead ? 0
      : this.ultRaising ? 2.1
      : castInfo && castInfo.stage !== 'idle' ? 0.85 + castInfo.runeLevel * 0.85
      : flying ? (boosting ? 1.15 : 0.78)
      : state.dashing ? 0.58 : 0.16;
    this.glowSmooth += (glowTarget - this.glowSmooth) * Math.min(1, dt * 12);
    this.handBoostL = Math.max(0, this.handBoostL - dt * 2.4);
    this.handBoostR = Math.max(0, this.handBoostR - dt * 2.4);
    this.arcHoldTimer = Math.max(0, this.arcHoldTimer - dt);

    const targetHover = this.ultFloatHeight > 0.05 ? 1.0 : flying ? (boosting ? 0.92 : 0.72) : 0;
    this.hoverSmooth += (targetHover - this.hoverSmooth) * Math.min(1, dt * 10);

    this.root.updateMatrixWorld(true);
    if (this.leftHandAnchor.parent) {
      this.leftHandAnchor.getWorldPosition(this.tmpHandL);
      this.root.worldToLocal(this.tmpHandL);
    } else {
      this.tmpHandL.set(-0.28, 0.78, -0.22);
    }
    if (this.rightHandAnchor.parent) {
      this.rightHandAnchor.getWorldPosition(this.tmpHandR);
      this.root.worldToLocal(this.tmpHandR);
    } else {
      this.tmpHandR.set(0.28, 0.78, -0.22);
    }

    const runeLevel = this.dead ? 0 : Math.max(
      this.ultRaising ? 1.0 : 0,
      castInfo?.runeLevel ?? 0,
      this.forcedArcLevel > 0.5 ? 0.95 : 0,
    );
    this.castVfx.update({
      dt,
      leftHandLocal: this.tmpHandL,
      rightHandLocal: this.tmpHandR,
      leftGlow: this.dead ? 0 : this.glowSmooth + this.handBoostL,
      rightGlow: this.dead ? 0 : this.glowSmooth + this.handBoostR,
      runeLevel,
      releaseBurst: castInfo?.releaseBurst ?? 0,
      hoverLevel: this.dead ? 0 : this.hoverSmooth,
      hoverY: Math.max(0.05, this.modelHolder.position.y + 0.05),
    });

    if (this.handArcs) {
      this.handArcs.mesh.position.copy(this.tmpHandL);
      const arcTarget = this.dead ? 0 : Math.max(
        this.forcedArcLevel,
        this.anim?.isCasting || this.arcHoldTimer > 0
          ? 1.45
          : Math.max(this.handBoostL * 0.9, flying ? 0.95 : state.dashing ? 0.65 : 0),
      );
      this.handArcs.update(dt, arcTarget);
    }

    // 5) 飛行風痕拖尾（雙手＋雙腳世界座標物件池，速度越快越長）
    const speed3D = Math.hypot(state.velocity.x, state.verticalSpeed, state.velocity.z);
    if (this.leftHandAnchor.parent) this.leftHandAnchor.getWorldPosition(this.tmpTrailHL);
    else this.tmpTrailHL.copy(this.root.position);
    if (this.rightHandAnchor.parent) this.rightHandAnchor.getWorldPosition(this.tmpTrailHR);
    else this.tmpTrailHR.copy(this.root.position);
    if (this.leftFootAnchor.parent) this.leftFootAnchor.getWorldPosition(this.tmpTrailFL);
    else this.tmpTrailFL.copy(this.root.position);
    if (this.rightFootAnchor.parent) this.rightFootAnchor.getWorldPosition(this.tmpTrailFR);
    else this.tmpTrailFR.copy(this.root.position);
    this.trailPool.update(
      dt,
      [this.tmpTrailHL, this.tmpTrailHR, this.tmpTrailFL, this.tmpTrailFR],
      speed3D,
      flying && !this.dead,
      boosting,
    );

    const clothPulse = Math.max(
      castInfo?.clothPulse ?? 0,
      state.dashing ? 0.85 : 0,
      boosting ? 1.0 : flying ? 0.55 : 0,
      this.ultRaising ? 0.95 : 0,
    );
    const flightClothFactor = flying ? Math.min(1.4, 0.35 + speed3D / 16 + (boosting ? 0.38 : 0)) : 0;
    this.cloth?.update(
      dt, state.velocity.x, state.verticalSpeed, state.velocity.z, state.yaw,
      clothPulse, this.footIK.groundWorldY, this.physics, flightClothFactor,
    );
    this.hitFlash.update(dt);

    this.wasGrounded = state.grounded;
    this.wasDashing = state.dashing;
  }

  dispose(): void {
    this.anim?.dispose();
    this.cloth?.dispose();
    this.poseRig.dispose();
    this.trailPool.dispose();
    this.castVfx.dispose();
    this.handArcs?.dispose();
    for (const m of this.accMeshes) m.geometry.dispose();
    this.accMeshes.length = 0;
    this.accMat?.dispose();
    this.accMat = null;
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
