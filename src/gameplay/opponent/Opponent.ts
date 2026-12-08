import {
  Box3, Group, type Mesh, type MeshStandardMaterial, Object3D, Vector3, type WebGLRenderer,
} from 'three';
import type { AiTuning, MoveTuning, SkillTuning } from '../../arena/tuning';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { getGltfLoader } from '../../render/Loaders';
import { ELEMENT_META } from '../../skills/types';
import { CROSSFADE, type CastKind, TARGET_CHAR_HEIGHT } from '../character/AnimConfig';
import { CastVfxRig } from '../character/CastVfxRig';
import { CharacterAnimController } from '../character/CharacterAnimController';
import {
  createAccessoryDetailMaterial, OPPONENT_CHAR_STYLE, styleKayKitCharacter,
} from '../character/CharacterMaterials';
import {
  buildArcaneFocusMesh, buildBodyAccessoriesMesh, buildHoodTrimMesh, OPPONENT_PART_PALETTE,
} from '../character/CharacterParts';
import { FootGroundIK } from '../character/FootGroundIK';
import { HitFlashController } from '../character/HitFlash';
import { type CharacterRenderStats, measureCharacterRenderStats } from '../character/KayKitRig';
import { OPPONENT_CLOTH_PALETTE, ShaderCloth } from '../character/ShaderCloth';
import { COMBAT_CONST, type CombatSkillKind, type SkillHazard } from '../combat/types';
import { OpponentAI, type AiState } from './OpponentAI';
import { OpponentGroundRing } from './OpponentGroundRing';
import { OpponentMover, type OpponentMoveCmd } from './OpponentMover';
import {
  applyOpponentDefaultsToAiTuning, createOpponentPaceTuning, type OpponentPaceTuning,
} from './OpponentTuning';

export type OpponentCastCallback = (
  element: CombatSkillKind,
  casterPos: Vector3,
  handPos: Vector3,
  targetPos: Vector3,
  onCasterFloat?: (height: number, raising: boolean) => void,
) => void;

/**
 * 對手法師實體：整合物理移動（OpponentMover）、狀態機 AI（OpponentAI）、
 * KayKit 紫藍兜帽模型、受擊閃白／擊退／減速與死亡演出。
 */
export class Opponent {
  readonly root = new Group();
  readonly mover: OpponentMover;
  readonly ai: OpponentAI;
  readonly pace: OpponentPaceTuning;
  maxHp: number = COMBAT_CONST.maxHp;
  hp: number = COMBAT_CONST.maxHp;
  aiEnabled = false;

  private readonly physics: PhysicsWorld;
  private readonly groundRing = new OpponentGroundRing(1.18, '#b84dff', '#ff70e8');
  private anim: CharacterAnimController | null = null;
  private cloth: ShaderCloth | null = null;
  private accMat: MeshStandardMaterial | null = null;
  private accTimeUniform: { value: number } | null = null;
  private readonly accMeshes: Mesh[] = [];
  private readonly leftHandAnchor = new Object3D();
  private readonly rightHandAnchor = new Object3D();
  private readonly castVfx = new CastVfxRig('#ff8c3a', '#5ce1ff', '#74a8ff', 4242);
  private readonly footIK = new FootGroundIK();
  private readonly hitFlash = new HitFlashController();
  private readonly tmpPos = new Vector3();
  private readonly tmpHand = new Vector3();
  private readonly tmpHandL = new Vector3();
  private readonly tmpHandR = new Vector3();
  private readonly modelHolder = new Group();
  private pendingCmd: OpponentMoveCmd | null = null;
  private hitTimer = 0;
  private hitToggle = false;
  private castGen = 0;
  private ultFloatHeight = 0;
  private ultRaising = false;
  private glowSmooth = 0;
  private castWindupProgress = 0;
  private dodgeTellProgress = 0;
  ultCharge = 0;

  constructor(
    physics: PhysicsWorld,
    startPos: Vector3,
    facePos: Vector3,
    moveTuning: MoveTuning,
    skillTuning: SkillTuning,
    aiTuning: AiTuning,
    paceTuning?: OpponentPaceTuning,
  ) {
    this.physics = physics;
    this.pace = paceTuning ?? createOpponentPaceTuning();
    applyOpponentDefaultsToAiTuning(aiTuning, this.pace);
    this.root.name = 'opponentMage';
    this.root.add(this.modelHolder);
    this.root.add(this.castVfx.mesh);
    this.root.add(this.groundRing.group);
    this.leftHandAnchor.name = 'oppHandAnchorL';
    this.rightHandAnchor.name = 'oppHandAnchorR';
    this.mover = new OpponentMover(physics, startPos, moveTuning, this.pace);
    this.ai = new OpponentAI(physics, skillTuning, aiTuning, this.pace);
    physics.bind(this.mover.body, this.root);
    this.mover.reset(startPos, this.yawToward(startPos, facePos));
  }

  async load(renderer: WebGLRenderer): Promise<void> {
    const gltf = await getGltfLoader(renderer).loadAsync('./assets/models/mage_opponent.glb');
    const model = gltf.scene;
    model.rotation.y = Math.PI;
    const box = new Box3().setFromObject(model);
    const scale = TARGET_CHAR_HEIGHT / Math.max(0.1, box.max.y - box.min.y);
    model.scale.setScalar(scale);
    model.position.y = -box.min.y * scale;

    // 1) 紫藍冷調細節著色器（布紋、銀邊微閃、皮革壓紋、冷藍輪廓光）並隱藏靜態 Rogue_Cape
    styleKayKitCharacter(model, OPPONENT_CHAR_STYLE);

    // 2) assembleObject 風格多零件合併配件（肩披、腰帶小袋、兜帽銀邊、奧術法杖）
    const acc = createAccessoryDetailMaterial(OPPONENT_CHAR_STYLE);
    this.accMat = acc.material;
    this.accTimeUniform = acc.timeUniform;
    const chest = model.getObjectByName('chest') ?? model;
    const head = model.getObjectByName('head') ?? chest;
    const handL = model.getObjectByName('hand.l') ?? model;
    const handR = model.getObjectByName('hand.r') ?? model;

    const bodyAcc = buildBodyAccessoriesMesh(OPPONENT_PART_PALETTE, acc.material, 211);
    const hoodAcc = buildHoodTrimMesh(OPPONENT_PART_PALETTE, acc.material, 277);
    const focusAcc = buildArcaneFocusMesh(OPPONENT_PART_PALETTE, acc.material, 353);
    chest.add(bodyAcc.mesh);
    head.add(hoodAcc.mesh);
    handR.add(focusAcc.mesh);
    this.accMeshes.push(bodyAcc.mesh, hoodAcc.mesh, focusAcc.mesh);

    // 3) 頂點著色器紫藍銀邊動態披風、雙飄尾與分層袍擺（綁定雙腿骨防穿模）
    this.cloth = new ShaderCloth(OPPONENT_CLOTH_PALETTE);
    chest.add(this.cloth.mesh);
    this.cloth.bind(model);

    handL.add(this.leftHandAnchor);
    handR.add(this.rightHandAnchor);

    this.modelHolder.add(model);
    this.hitFlash.bind(this.modelHolder);
    this.footIK.bind(model);
    this.anim = new CharacterAnimController(model, gltf.animations);
    this.anim.play('Idle', 0);
  }

  /** AI 決策（每幀呼叫一次，輸出移動指令與施法請求） */
  think(dt: number, playerPos: Vector3, hazards: readonly SkillHazard[], onCast: OpponentCastCallback): void {
    if (!this.alive || !this.aiEnabled) {
      this.pendingCmd = null;
      return;
    }
    const selfPos = this.position;
    const dec = this.ai.decide(
      dt, selfPos, playerPos, this.hp / Math.max(1, this.maxHp),
      this.mover.dashCooldownTimer <= 0, this.mover.grounded, hazards,
      this.ultCharge >= 100 && !this.ultRaising,
    );
    this.pendingCmd = dec.cmd;
    this.castWindupProgress = dec.castWindupProgress;
    this.dodgeTellProgress = dec.dodgeTellProgress;
    if (dec.dodgeTellStarted) {
      // 閃避前短暫閃白預告，讓玩家能看清對手即將側閃
      this.hitFlash.triggerFlash(0.09);
    }

    if (dec.castElement && this.anim && this.hitTimer <= 0) {
      const elem = dec.castElement;
      const aimTarget = playerPos.clone();
      if (elem === 'ultimate') {
        // 對手大招儲滿立即施放：落點鎖定當下玩家位置並顯示 1 秒預警圈供玩家閃避
        this.ultCharge = 0;
        this.getHandWorldPos('right', this.tmpHand);
        onCast('ultimate', this.position, this.tmpHand, aimTarget, (h, raising) => this.setUltFloat(h, raising));
        return;
      }
      const meta = ELEMENT_META[elem];
      const hand = elem === 'fire' || elem === 'lightning' || elem === 'wind' ? 'left' : 'right';
      const token = this.castGen;
      const maxRel = elem === 'lightning' ? 0.30 : undefined;
      void this.anim.cast(meta.castKind, maxRel).then(() => {
        if (token !== this.castGen || !this.alive) return;
        this.getHandWorldPos(hand, this.tmpHand);
        onCast(elem, this.position, this.tmpHand, aimTarget);
      });
    }
  }

  /** 對手大招讀條浮空 2 m 與雙手舉高演出 */
  setUltFloat(height: number, raising: boolean): void {
    this.ultFloatHeight = Math.max(0, height);
    if (raising && !this.ultRaising) {
      this.anim?.cancelCast();
      this.anim?.play('Spellcast_Raise', CROSSFADE.fast, true);
    }
    this.ultRaising = raising;
  }

  /** 對手充能（造成傷害或受傷） */
  addUltCharge(amount: number): void {
    if (!this.alive || amount <= 0) return;
    this.ultCharge = Math.min(100, this.ultCharge + amount);
  }

  /** 物理固定步長更新 */
  fixedUpdate(dt: number): void {
    this.mover.fixedUpdate(dt, this.alive && this.aiEnabled ? this.pendingCmd : null);
  }

  /** 受擊處理：扣血、0.1s 閃白、擊退、凍結減速與 Hit_A／Hit_B／Death_A 動畫 */
  takeDamage(amount: number, knockback: Vector3, slowSec = 0): void {
    if (!this.alive || amount <= 0) return;
    this.hp = Math.max(0, this.hp - amount);
    this.mover.applyKnockback(knockback);
    if (slowSec > 0) {
      this.mover.applySlow(slowSec);
      this.hitFlash.setSlowRemaining(slowSec);
    }
    this.hitFlash.triggerFlash(COMBAT_CONST.hitFlashSec);
    this.anim?.cancelCast();
    if (this.hp === 0) {
      this.castGen++;
      this.castWindupProgress = 0;
      this.dodgeTellProgress = 0;
      this.groundRing.stop();
      this.anim?.play('Death_A', CROSSFADE.fast, true);
    } else {
      this.hitTimer = 0.28;
      this.hitToggle = !this.hitToggle;
      this.anim?.play(this.hitToggle ? 'Hit_A' : 'Hit_B', CROSSFADE.fast, true);
    }
  }

  cast(kind: CastKind): Promise<void> {
    return this.anim ? this.anim.cast(kind) : Promise.resolve();
  }

  reset(startPos: Vector3, facePos: Vector3): void {
    this.castGen++;
    this.hp = this.maxHp;
    this.ultCharge = 0;
    this.ultFloatHeight = 0;
    this.ultRaising = false;
    this.glowSmooth = 0;
    this.castWindupProgress = 0;
    this.dodgeTellProgress = 0;
    this.modelHolder.position.y = 0;
    this.modelHolder.scale.set(1, 1, 1);
    this.hitTimer = 0;
    this.pendingCmd = null;
    this.mover.reset(startPos, this.yawToward(startPos, facePos));
    this.ai.reset();
    this.groundRing.reset();
    this.castVfx.reset();
    this.cloth?.reset();
    this.footIK.reset();
    this.hitFlash.reset();
    this.anim?.cancelCast();
    this.anim?.play('Idle', 0);
  }

  update(dt: number): void {
    if (dt <= 0) return;
    this.hitTimer = Math.max(0, this.hitTimer - dt);
    this.hitFlash.update(dt);
    if (this.accTimeUniform) this.accTimeUniform.value += dt;

    const speed = Math.hypot(this.mover.velocity.x, this.mover.velocity.z);
    if (this.anim) {
      if (this.alive && !this.anim.isCasting && !this.ultRaising && this.hitTimer <= 0) {
        this.updateLocomotion(speed);
      }
      this.anim.update(dt);
    }
    this.footIK.sample(
      dt, this.physics, this.root,
      this.mover.grounded, this.alive && !this.mover.hovering && this.ultFloatHeight < 0.02,
    );
    const crouchDrop = this.dodgeTellProgress > 0 ? Math.sin(this.dodgeTellProgress * Math.PI) * 0.16 : 0;
    const targetY = (this.ultFloatHeight > 0.01 ? this.ultFloatHeight : this.footIK.hipOffsetY) - crouchDrop;
    this.modelHolder.position.y += (targetY - this.modelHolder.position.y) * Math.min(1, dt * 14);
    const scaleY = 1 - crouchDrop * 0.75;
    this.modelHolder.scale.set(1 + crouchDrop * 0.35, scaleY, 1 + crouchDrop * 0.35);
    this.footIK.solve(dt, this.root, this.root.position.y + this.modelHolder.position.y);

    const castInfo = this.anim?.getCastStageInfo();
    const windupBoost = this.castWindupProgress > 0 ? 1.0 + this.castWindupProgress * 1.15 : 0;
    const glowTarget = !this.alive ? 0
      : this.ultRaising ? 2.2
      : windupBoost > 0 ? windupBoost
      : castInfo && castInfo.stage !== 'idle' ? 0.9 + castInfo.runeLevel * 0.85 : 0.22;
    this.glowSmooth += (glowTarget - this.glowSmooth) * Math.min(1, dt * 12);

    // 地面軟光環隨地面高度貼地，蓄力／閃避預告時微幅增亮
    const ringPulse = Math.max(this.castWindupProgress, this.dodgeTellProgress);
    this.groundRing.group.position.y = Math.max(-0.4, this.footIK.groundWorldY - this.root.position.y);
    this.groundRing.update(dt, ringPulse);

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

    this.castVfx.update({
      dt,
      leftHandLocal: this.tmpHandL,
      rightHandLocal: this.tmpHandR,
      leftGlow: this.glowSmooth,
      rightGlow: this.glowSmooth,
      runeLevel: this.alive
        ? Math.max(this.ultRaising ? 1 : 0, this.castWindupProgress, castInfo?.runeLevel ?? 0)
        : 0,
      releaseBurst: castInfo?.releaseBurst ?? 0,
      hoverLevel: this.alive && (this.ultFloatHeight > 0.05 || this.mover.hovering) ? 0.85 : 0,
      hoverY: Math.max(0.05, this.modelHolder.position.y + 0.05),
    });

    const clothPulse = Math.max(
      castInfo?.clothPulse ?? 0,
      this.mover.dashing ? 0.85 : 0,
      this.ultRaising ? 0.95 : 0,
    );
    this.cloth?.update(
      dt, this.mover.velocity.x, this.mover.verticalSpeed, this.mover.velocity.z, this.mover.yaw,
      clothPulse, this.footIK.groundWorldY, this.physics,
    );
  }

  getRenderStats(): CharacterRenderStats {
    return measureCharacterRenderStats(this.root);
  }

  dispose(): void {
    this.anim?.dispose();
    this.cloth?.dispose();
    this.castVfx.dispose();
    this.groundRing.dispose();
    for (const m of this.accMeshes) m.geometry.dispose();
    this.accMeshes.length = 0;
    this.accMat?.dispose();
    this.accMat = null;
  }

  private updateLocomotion(speed: number): void {
    const m = this.mover;
    if (m.dashing) this.anim!.play('Dodge_Forward', CROSSFADE.fast);
    else if (!m.grounded) this.anim!.play('Jump_Idle', CROSSFADE.normal);
    else if (speed < 0.35) this.anim!.play('Idle', CROSSFADE.smooth);
    else this.anim!.play('Running_A', CROSSFADE.normal);
  }

  private getHandWorldPos(hand: 'left' | 'right', out: Vector3): Vector3 {
    const node = hand === 'left' ? this.leftHandAnchor : this.rightHandAnchor;
    if (node.parent) {
      this.root.updateMatrixWorld(true);
      return node.getWorldPosition(out);
    }
    return out.copy(this.root.position).setY(this.root.position.y + 0.9);
  }

  private yawToward(from: Vector3, to: Vector3): number {
    return Math.atan2(-(to.x - from.x), -(to.z - from.z));
  }

  get position(): Vector3 {
    const t = this.mover.body.translation();
    return this.tmpPos.set(t.x, t.y, t.z);
  }

  get alive(): boolean {
    return this.hp > 0;
  }

  get aiState(): AiState {
    return this.ai.state;
  }
}
