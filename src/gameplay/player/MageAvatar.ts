import {
  Group, type Mesh, type MeshStandardMaterial, Object3D, Vector3, type WebGLRenderer,
} from 'three';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { getGltfLoader } from '../../render/Loaders';
import { HandLightningArcs } from '../../skills/HandLightningArcs';
import {
  CAST_CLIP_SPECS, CROSSFADE, type CastEmitterKind, type CastKind,
} from '../character/AnimConfig';
import { CastVfxRig } from '../character/CastVfxRig';
import { CharacterAnimController } from '../character/CharacterAnimController';
import {
  createAccessoryDetailMaterial, PLAYER_CHAR_STYLE, type RobeSwayUniforms, styleKayKitCharacter,
} from '../character/CharacterMaterials';
import {
  buildArcaneFocusMesh, buildBodyAccessoriesMesh, buildHoodTrimMesh,
  PLAYER_PART_PALETTE, STAFF_TIP_LOCAL_POS,
} from '../character/CharacterParts';
import { FlightTrailPool } from '../character/FlightTrailPool';
import { FootGroundIK } from '../character/FootGroundIK';
import { HeroEyes } from '../character/HeroEyes';
import { applyHeroProportions, type HeroProportionStats } from '../character/HeroProportions';
import { addHeroRobeSkirt } from '../character/HeroRobeSkirt';
import { HitFlashController } from '../character/HitFlash';
import { type CharacterRenderStats, measureCharacterRenderStats } from '../character/KayKitRig';
import { ProceduralPoseRig } from '../character/ProceduralPoseRig';
import { PLAYER_CLOTH_LENGTHS, PLAYER_CLOTH_PALETTE, ShaderCloth } from '../character/ShaderCloth';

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
  /** G20：施法身體前後傾（rad，負＝前傾）同下沉（m，負＝蹲低） */
  private castLean = 0;
  private castDip = 0;
  private readonly leftHandAnchor = new Object3D();
  private readonly rightHandAnchor = new Object3D();
  private readonly staffTipAnchor = new Object3D();
  private readonly leftFootAnchor = new Object3D();
  private readonly rightFootAnchor = new Object3D();
  private readonly castVfx = new CastVfxRig('#ff7a1c', '#a855ff', '#ffaa55', 9527);
  private readonly footIK = new FootGroundIK();
  private readonly poseRig = new ProceduralPoseRig();
  private readonly hitFlash = new HitFlashController();

  private physics: PhysicsWorld | null = null;
  private anim: CharacterAnimController | null = null;
  private proportions: HeroProportionStats | null = null;
  private cloth: ShaderCloth | null = null;
  private eyes: HeroEyes | null = null;
  private robeSway: RobeSwayUniforms | null = null;
  private eyeLeftHex = '#ff6a1a';
  private eyeRightHex = '#ffaa33';
  private swayVelX = 0;
  private swayFwd = 0;
  private swayFly = 0;
  private swaySpeed = 0;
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
  /** R8-2 出手閃光剩餘秒數（入 release 階段嗰格設 0.15 s）同上一格施法階段 */
  private releaseFlashT = 0;
  private lastCastStage = 'idle';
  private handBoostR = 0;
  private arcHoldTimer = 0;
  private forcedArcLevel = 0;
  private ultFloatHeight = 0;
  private ultRaising = false;
  private flightPitch = 0;
  private flightBank = 0;
  private glowSmooth = 0;
  private hoverSmooth = 0;
  private lastUpperOnlyMotion = false;
  // ── T13b 手感：無敵幀閃爍、起跳／落地擠壓伸展彈簧 ──
  private iframeBlink = false;
  private blinkClock = 0;
  private squash = 0;
  private squashVel = 0;
  private readonly tmpHandL = new Vector3();
  private readonly tmpHandR = new Vector3();
  private readonly tmpStaffTip = new Vector3();
  private readonly tmpMidA = new Vector3();
  private readonly tmpMidB = new Vector3();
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
    this.staffTipAnchor.name = 'staffTipAnchor';
  }

  /** 注入物理世界以啟用逐腳射線貼地對齊 */
  setPhysics(physics: PhysicsWorld): void {
    this.physics = physics;
  }

  /** 非同步載入 KayKit 紅袍法師並套用寫實 6.5 頭身骨骼比例（1.75 m）、配件、加長動態布料與施法特效層 */
  async load(renderer: WebGLRenderer): Promise<void> {
    const gltf = await getGltfLoader(renderer).loadAsync('./assets/models/mage_player.glb');
    const model = gltf.scene;
    model.rotation.y = Math.PI; // KayKit 正面朝 +Z，轉向 -Z 對齊 PlayerController

    // 0) 載入時一次過重塑骨骼至寫實比例（6.5 頭身、1.75 m）並建立反向縮放配件錨點
    this.proportions = applyHeroProportions(model, gltf.animations);
    const { chestAcc, staffMount, headAcc } = this.proportions.anchors;

    // 1) A7 主體分色著色器（深靛藍內袍、深酒紅兜帽、皮革啡、兜帽深影面、0 閃點）並隱藏靜態 Rogue_Cape
    this.robeSway = styleKayKitCharacter(model, PLAYER_CHAR_STYLE);
    // 1b) A7 三層前開衩長袍（遮住靴身）＋垂落軟布披肩（共用長袍材質，0 新 shader）
    addHeroRobeSkirt(model);
    // 1c) A7 兜帽深影內雙眼發光網格（跟隨頭骨與當前元素色，0 換材質）
    this.eyes = new HeroEyes(model, headAcc, this.eyeLeftHex, this.eyeRightHex);

    // 2) assembleObject 風格多零件合併裝飾（精簡主角版：只留領口與腰帶扣幼金邊，去四方肩甲）
    const acc = createAccessoryDetailMaterial(PLAYER_CHAR_STYLE);
    this.accMat = acc.material;
    this.accTimeUniform = acc.timeUniform;
    const handL = model.getObjectByName('handl') ?? model;
    const handR = model.getObjectByName('handr') ?? model;

    const bodyAcc = buildBodyAccessoriesMesh(PLAYER_PART_PALETTE, acc.material, 11, true);
    const hoodAcc = buildHoodTrimMesh(PLAYER_PART_PALETTE, acc.material, 73, true);
    const focusAcc = buildArcaneFocusMesh(PLAYER_PART_PALETTE, acc.material, 149);
    chestAcc.add(bodyAcc.mesh);
    headAcc.add(hoodAcc.mesh);
    staffMount.add(focusAcc.mesh);
    this.accMeshes.push(bodyAcc.mesh, hoodAcc.mesh, focusAcc.mesh);

    // 3) GPU 頂點著色器次要動態布料（加長版長披風＋雙腰帶飄尾＋分層袍擺，適配 1.75 m 身高）
    this.cloth = new ShaderCloth(PLAYER_CLOTH_PALETTE, PLAYER_CLOTH_LENGTHS);
    chestAcc.add(this.cloth.mesh);
    this.cloth.bind(model);

    // 4) 手心、法杖頂魔晶與腳部錨點＋紫色多分支電弧
    handL.add(this.leftHandAnchor);
    handR.add(this.rightHandAnchor);
    this.staffTipAnchor.position.set(STAFF_TIP_LOCAL_POS[0], STAFF_TIP_LOCAL_POS[1], STAFF_TIP_LOCAL_POS[2]);
    focusAcc.mesh.add(this.staffTipAnchor);
    const footL = model.getObjectByName('footl') ?? model;
    const footR = model.getObjectByName('footr') ?? model;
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

  /** 播放專屬施法動畫：跑動／飛行時自動使用上半身分層，企定時使用全身版本 */
  cast(kind: CastKind, targetReleaseSec?: number): Promise<void> {
    if (!this.anim) return Promise.resolve();
    return this.anim.cast(kind, targetReleaseSec, this.lastUpperOnlyMotion);
  }

  /**
   * 普攻長按蓄力：以 windupSec 慢慢播 kind 施法動作嘅起手，播到出手前一刻定住，
   * 直到 releaseChargeHold() 先一口氣推出（出手幀、收招）。
   */
  beginChargeHold(kind: CastKind, windupSec: number): void {
    if (!this.anim) return;
    void this.anim.cast(kind, windupSec, this.lastUpperOnlyMotion);
    this.anim.setCastHold(true);
  }

  /** 結束蓄力定格；resumeSpeedMul＞1 令放手嗰下推掌更爆 */
  releaseChargeHold(resumeSpeedMul = 1.6): void {
    this.anim?.setCastHold(false, resumeSpeedMul);
  }

  /** 更新左右手裝備元素對應的魔光、符文環與兜帽發光眼顏色（純 uniform 更新，零材質切換） */
  setHandElementColors(leftHex: string, rightHex: string): void {
    this.eyeLeftHex = leftHex;
    this.eyeRightHex = rightHex;
    this.castVfx.setColors(leftHex, rightHex);
    this.eyes?.setElementColors(leftHex, rightHex);
  }

  /** 施法瞬間加劇指定手部發光並觸發 2–4 m 紫色電弧放電（自動衰減） */
  pulseHandGlow(hand: 'left' | 'right', strength = 1.6): void {
    if (hand === 'left') this.handBoostL = Math.max(this.handBoostL, strength);
    else this.handBoostR = Math.max(this.handBoostR, strength);
    this.arcHoldTimer = Math.max(this.arcHoldTimer, 1.15);
  }

  /** 大招讀條專用：浮空高度（m）與浮空張臂仰天→合掌向下專屬動作 */
  setUltFloat(height: number, raising: boolean): void {
    this.ultFloatHeight = Math.max(0, height);
    if (raising && !this.ultRaising) {
      if (this.anim && this.anim.activeCastKind !== 'ultimate') {
        void this.anim.cast('ultimate', 1.40, false);
      }
      this.handBoostL = Math.max(this.handBoostL, 2.8);
      this.handBoostR = Math.max(this.handBoostR, 2.8);
    }
    this.ultRaising = raising;
  }

  /** 目前模型相對腳底嘅實際垂直偏移（m，含大招浮空同平滑；供大招運鏡跟住主角升起） */
  getBodyFloatOffset(): number {
    return this.modelHolder.position.y;
  }

  /** 截圖展示用：強制維持左手紫色電弧強度與指定動畫姿勢 */
  setShowcaseArcs(level: number, animName?: string): void {
    this.forcedArcLevel = level;
    if (animName) this.anim?.play(animName, 0, false);
  }

  /** 取得指定手部世界座標（模型未載入時回退至 1.75 m 胸口高度） */
  /** G12：將物件（能量刃）掛喺法杖頂錨點，跟住揮杖動作一齊郁 */
  attachToStaffTip(obj: Object3D): void {
    this.staffTipAnchor.add(obj);
  }

  getHandWorldPosition(hand: 'left' | 'right', out: Vector3): Vector3 {
    const node = hand === 'left' ? this.leftHandAnchor : this.rightHandAnchor;
    if (node.parent) {
      this.root.updateMatrixWorld(true);
      return node.getWorldPosition(out);
    }
    return out.copy(this.root.position).setY(this.root.position.y + 1.28);
  }

  /** 取得指定發射部位世界座標（杖頭／左掌／右掌／雙掌中點） */
  getEmitterWorldPosition(emitter: CastEmitterKind, out: Vector3): Vector3 {
    this.root.updateMatrixWorld(true);
    if (emitter === 'staffTip' && this.staffTipAnchor.parent) {
      return this.staffTipAnchor.getWorldPosition(out);
    }
    if (emitter === 'leftHand') return this.getHandWorldPosition('left', out);
    if (emitter === 'rightHand') return this.getHandWorldPosition('right', out);
    if (emitter === 'bothHands' && this.leftHandAnchor.parent && this.rightHandAnchor.parent) {
      this.leftHandAnchor.getWorldPosition(this.tmpMidA);
      this.rightHandAnchor.getWorldPosition(this.tmpMidB);
      return out.addVectors(this.tmpMidA, this.tmpMidB).multiplyScalar(0.5);
    }
    return this.getHandWorldPosition('right', out);
  }

  /** 依招式 ID 取得對應發射點世界座標（杖頭／掌心／雙掌中點） */
  getCastOriginWorldPosition(kind: CastKind, out: Vector3): Vector3 {
    return this.getEmitterWorldPosition(CAST_CLIP_SPECS[kind].emitter, out);
  }

  /** 回傳載入時實測的寫實身高與頭身比資訊 */
  getProportionStats(): HeroProportionStats | null {
    return this.proportions;
  }

  /** 除錯專用：將主角即時切換至指定招式的出手幀並回傳杖頭／掌心世界座標 */
  sampleCastPoseAtRelease(kind: CastKind, outEmitter: Vector3): {
    emitter: CastEmitterKind;
    releaseSec: number;
    durationSec: number;
  } {
    const spec = CAST_CLIP_SPECS[kind];
    const timing = this.anim
      ? this.anim.sampleCastAtRelease(kind)
      : { releaseSec: spec.durationSec * spec.releaseRatio, durationSec: spec.durationSec };
    this.root.updateMatrixWorld(true);
    this.getEmitterWorldPosition(spec.emitter, outEmitter);
    return { emitter: spec.emitter, releaseSec: timing.releaseSec, durationSec: timing.durationSec };
  }

  /** 回傳角色目前渲染 draw calls 與三角形統計（供驗證 ≤12 DC、≤40k tris） */
  getRenderStats(): CharacterRenderStats {
    return measureCharacterRenderStats(this.root);
  }

  /** 最近一次逐腳貼地取樣的最大誤差（m） */
  get footErrorM(): number {
    return this.footIK.maxFootErrorM;
  }

  /** 受擊回饋：播放 Hit_A／Hit_B 與閃白；重擊（T13b）鎖下肢動作較耐（0.5 秒）同閃白較長 */
  triggerHit(slowSec = 0, heavy = false): void {
    if (this.dead) return;
    this.hitFlash.triggerFlash(heavy ? 0.14 : 0.1);
    if (slowSec > 0) this.hitFlash.setSlowRemaining(slowSec);
    this.hitTimer = heavy ? 0.5 : 0.28;
    this.hitToggle = !this.hitToggle;
    this.anim?.cancelCast();
    this.anim?.play(heavy ? 'Hit_B' : this.hitToggle ? 'Hit_A' : 'Hit_B', CROSSFADE.fast, true);
  }

  /**
   * T13b 受擊方向反應：按世界擊退方向 (dirX, dirZ) 換算成本地前後／左右，
   * 上身順受力方向後仰或側閃（彈簧約 0.3 秒收返）；strength 輕擊約 0.6、重擊約 1.2。
   */
  triggerHurtRecoil(dirX: number, dirZ: number, yaw: number, strength: number): void {
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const back = -(dirX * fx + dirZ * fz);
    const side = dirX * rx + dirZ * rz;
    this.poseRig.triggerHurtRecoil(back, side, strength);
    // 重擊加少少全身擠壓，似俾人一拳打扁
    this.addSquash(-0.05 * strength);
  }

  /** 無敵幀視覺：開啟時主角約 16 Hz 閃爍並帶淡金光暈（只切可見性同 emissive 數值，0 新 program） */
  setIFrameBlink(active: boolean): void {
    this.iframeBlink = active;
  }

  /**
   * 擠壓伸展衝量（T13b）：正值＝向上拉長（起跳）、負值＝壓扁（落地／受擊）。
   * 以模型腳底為原點縮放，腳唔會離地；彈簧過衝自然帶出「壓扁 → 彈返拉長」。
   */
  addSquash(impulse: number): void {
    this.squashVel += impulse * 22;
  }

  /** 直接設定擠壓狀態（起跳：先壓扁再以初速彈成拉長） */
  punchSquash(value: number, velocity: number): void {
    this.squash = value;
    this.squashVel = velocity;
  }

  /** 模型容器（殘影取樣用：骨骼姿勢同配件） */
  get modelRoot(): Object3D {
    return this.modelHolder;
  }

  /** 頂點著色器布料網格（殘影要跳過，因為佢嘅形狀喺 GPU 先算） */
  get clothObject(): Object3D | null {
    return this.cloth?.mesh ?? null;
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
    this.modelHolder.scale.set(1, 1, 1);
    this.modelHolder.visible = true;
    this.iframeBlink = false;
    this.blinkClock = 0;
    this.squash = 0;
    this.squashVel = 0;
    this.swayVelX = 0;
    this.swayFwd = 0;
    this.swayFly = 0;
    this.swaySpeed = 0;
    this.robeSway?.flow.value.set(0, 0, 0, 0);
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

    // 1) 更新角色骨骼動畫與上下身分層（跑動／飛行中播上半身施法、企定時播全身版本）
    this.lastUpperOnlyMotion = flying || !state.grounded || state.dashing || speed > 0.45;
    if (this.anim) {
      this.anim.syncCastLayer(this.lastUpperOnlyMotion);
      if (!this.dead) this.updateLocomotionAnim(dt, state, speed);
      this.anim.update(dt);
    }
    this.footIK.sample(
      dt, this.physics, this.root,
      state.grounded, !this.dead && !flying && this.ultFloatHeight < 0.02 && !this.anim?.isFullBodyCast,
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
      isDedicatedCastActive: Boolean(this.anim?.isCasting || this.ultRaising),
    });
    this.flightPitch = this.poseRig.pitchRad;
    this.flightBank = this.poseRig.bankRad;
    // G20（Gary：人物動作冇力量感）：施法身體重心——儲力時後仰下沉（蓄勢），出手一刻猛然前衝前傾，收招彈返
    // （模型面向 -Z，rotation.x 負＝前傾；實測 +0.3 令頭向後移 0.51 m）
    this.updateCastBody(dt, flying);
    this.modelHolder.rotation.set(this.flightPitch + this.castLean, 0, this.flightBank);
    this.updateSquashAndBlink(dt);

    // 3) 高度對齊與解析式兩骨 IK：套用骨盆高度＋降落緩衝下沉後把高腳抬上坡面／石階
    const baseY = flying
      ? 0.08 + Math.sin(this.phase) * (boosting ? 0.025 : 0.065)
      : this.footIK.hipOffsetY + this.poseRig.hipCushionY;
    const targetY = this.ultFloatHeight > 0.01
      ? this.ultFloatHeight + Math.sin(this.phase * 1.4) * 0.07
      : baseY + this.castDip;
    this.modelHolder.position.y += (targetY - this.modelHolder.position.y) * Math.min(1, dt * 12);
    this.footIK.solve(dt, this.root, this.root.position.y + this.modelHolder.position.y);

    // 4) 依施法分階段（meteor-strike.js getStageInfo 風格）驅動手光、掌心符文環、蓄力粒子與布料氣浪
    const castInfo = this.anim?.getCastStageInfo();
    // R8-2：施法由蓄力轉入出手嗰格，掌心爆一下 0.15 s 大閃光
    const castStage = castInfo?.stage ?? 'idle';
    if (castStage === 'release' && this.lastCastStage !== 'release') this.releaseFlashT = 0.15;
    this.lastCastStage = castStage;
    this.releaseFlashT = Math.max(0, this.releaseFlashT - dt);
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
      this.tmpHandR.set(0.32, 1.15, -0.22);
    }
    if (this.staffTipAnchor.parent) {
      this.staffTipAnchor.getWorldPosition(this.tmpStaffTip);
      this.root.worldToLocal(this.tmpStaffTip);
    } else {
      this.tmpStaffTip.copy(this.tmpHandR).add(new Vector3(0, 0.35, -0.2));
    }

    const runeLevel = this.dead ? 0 : Math.max(
      this.ultRaising ? 1.0 : 0,
      castInfo?.runeLevel ?? 0,
      this.forcedArcLevel > 0.5 ? 0.95 : 0,
    );
    const activeCast = this.anim?.activeCastKind ?? null;
    const staffBoost = activeCast === 'basic1' || activeCast === 'fire' || activeCast === 'lightning' ? 0.95 : 0.35;
    this.castVfx.update({
      dt,
      leftHandLocal: this.tmpHandL,
      rightHandLocal: this.tmpHandR,
      leftGlow: this.dead ? 0 : this.glowSmooth + this.handBoostL,
      rightGlow: this.dead ? 0 : this.glowSmooth + this.handBoostR,
      staffTipLocal: this.tmpStaffTip,
      staffGlow: this.dead ? 0 : this.glowSmooth * 0.85 + this.handBoostR + runeLevel * staffBoost,
      runeLevel,
      runeScaleBoost: this.ultRaising || activeCast === 'ultimate' ? 1 : 0,
      releaseBurst: castInfo?.releaseBurst ?? 0,
      releaseFlash: this.dead ? 0 : this.releaseFlashT / 0.15,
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
    // 驅動三層長袍下擺與披肩 GPU 柔擺（走路／跑／飛行平滑阻尼，零每幀配置）
    if (this.robeSway) {
      const sk = 1 - Math.exp(-9.0 * dt);
      this.swayVelX += (-localRight - this.swayVelX) * sk;
      this.swayFwd += (localFwd - this.swayFwd) * sk;
      this.swayFly += (flightClothFactor - this.swayFly) * sk;
      this.swaySpeed += (speed - this.swaySpeed) * sk;
      this.robeSway.time.value += dt;
      this.robeSway.flow.value.set(this.swayVelX, this.swayFwd, this.swayFly, this.swaySpeed);
    }
    this.hitFlash.update(dt);

    this.wasGrounded = state.grounded;
    this.wasDashing = state.dashing;
  }

  /** 擠壓伸展彈簧（k=260、c=17，約 0.25 秒收返並帶一次過衝）同無敵幀閃爍 */
  private updateSquashAndBlink(dt: number): void {
    const step = Math.min(dt, 0.05);
    this.squashVel += (-this.squash * 260 - this.squashVel * 17) * step;
    this.squash = Math.max(-0.16, Math.min(0.12, this.squash + this.squashVel * step));
    if (Math.abs(this.squash) < 1e-4 && Math.abs(this.squashVel) < 1e-3) {
      this.squash = 0;
      this.squashVel = 0;
    }
    // 體積大致守恆：高度 ×(1+s)、闊度 ×(1−s/2)
    const sy = 1 + this.squash;
    const sxz = 1 - this.squash * 0.5;
    this.modelHolder.scale.set(sxz, sy, sxz);

    if (this.iframeBlink && !this.dead) {
      this.blinkClock += dt;
      // R6-2（第 6 次評審：主角中招後消失咗）：以前三格隱一格，截圖／慢鏡撞正就成個主角唔見。
      // 改做模型一直可見，每 1/16 秒一格、三格入面一格加冷白微光（短脈衝，唔會好似長亮咁洗白紅袍）
      this.hitFlash.setBlink(Math.floor(this.blinkClock * 16) % 3 === 2 ? 1 : 0);
      this.modelHolder.visible = true;
    } else if (this.blinkClock !== 0) {
      this.blinkClock = 0;
      this.hitFlash.setBlink(0);
      this.modelHolder.visible = true;
    }
  }

  /**
   * G20 施法身體重心（純程序化，疊喺施法動畫上面）：
   * - 預備／蓄力：後仰 0.05–0.09 rad、下沉 4–7 cm（儲力）
   * - 出手 0.2 s：前傾 0.17 rad、再沉 9 cm（爆發，彈簧好快，約 30 ms 到位）
   * - 收招：隨 releaseBurst 慢慢彈返直身
   * 飛行時幅度減半（冇地面借力）；大招升空時唔用
   */
  private updateCastBody(dt: number, flying: boolean): void {
    const info = this.anim?.getCastStageInfo();
    let lean = 0;
    let dip = 0;
    if (info && !this.ultRaising && !this.dead) {
      if (info.stage === 'anticipation' || info.stage === 'charge') {
        lean = 0.05 + 0.04 * info.runeLevel;
        dip = -0.04 - 0.03 * info.runeLevel;
      } else if (info.stage === 'release') {
        lean = -0.17;
        dip = -0.09;
      } else if (info.stage === 'followthrough') {
        const k = info.releaseBurst / 0.65;
        lean = -0.12 * k;
        dip = -0.06 * k;
      }
    }
    // GA2：企定全身施法時，施法片段（tools/cast_pose_gen.py）已經自己做馬步／弓步沉身同前傾、盆骨貼地；
    // 再疊程序化前傾＋下沉會令雙腳陷落地 6–17 cm → 只喺跑動／飛行嘅上半身施法先用
    const amp = this.anim?.isFullBodyCast && !flying ? 0 : flying ? 0.5 : 1;
    lean *= amp;
    dip *= amp;
    // 衝向前傾用快彈簧（爆發），其他方向用慢啲嘅彈簧（蓄勢／收招）
    const kLean = lean < this.castLean ? 32 : 9;
    this.castLean += (lean - this.castLean) * Math.min(1, dt * kLean);
    this.castDip += (dip - this.castDip) * Math.min(1, dt * (dip < this.castDip ? 28 : 8));
  }

  dispose(): void {
    this.anim?.dispose();
    this.cloth?.dispose();
    this.eyes?.dispose();
    this.eyes = null;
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
    // 只有全身施法才鎖定下肢；跑動／飛行中的上半身分層施法容許下半身繼續切換跑、跳、飛、閃避
    if (anim.isFullBodyCast || this.hitTimer > 0 || this.forcedArcLevel > 0 || this.ultRaising) return;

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
