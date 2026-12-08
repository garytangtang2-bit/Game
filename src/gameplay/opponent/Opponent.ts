import { Box3, Group, Vector3, type WebGLRenderer } from 'three';
import type { AiTuning, MoveTuning, SkillTuning } from '../../arena/tuning';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { getGltfLoader } from '../../render/Loaders';
import { ELEMENT_META } from '../../skills/types';
import { CROSSFADE, type CastKind, TARGET_CHAR_HEIGHT } from '../character/AnimConfig';
import { CharacterAnimController } from '../character/CharacterAnimController';
import { HitFlashController } from '../character/HitFlash';
import { FlowingCape, HandGlowRig, styleKayKitModel } from '../character/KayKitRig';
import { COMBAT_CONST, type CombatSkillKind, type SkillHazard } from '../combat/types';
import { OpponentAI, type AiState } from './OpponentAI';
import { OpponentMover, type OpponentMoveCmd } from './OpponentMover';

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
  maxHp: number = COMBAT_CONST.maxHp;
  hp: number = COMBAT_CONST.maxHp;
  aiEnabled = false;

  private anim: CharacterAnimController | null = null;
  private cape: FlowingCape | null = null;
  private handGlow: HandGlowRig | null = null;
  private readonly hitFlash = new HitFlashController();
  private readonly tmpPos = new Vector3();
  private readonly tmpHand = new Vector3();
  private readonly modelHolder = new Group();
  private pendingCmd: OpponentMoveCmd | null = null;
  private hitTimer = 0;
  private hitToggle = false;
  private castGen = 0;
  private ultFloatHeight = 0;
  private ultRaising = false;
  ultCharge = 0;

  constructor(
    physics: PhysicsWorld,
    startPos: Vector3,
    facePos: Vector3,
    moveTuning: MoveTuning,
    skillTuning: SkillTuning,
    aiTuning: AiTuning,
  ) {
    this.root.name = 'opponentMage';
    this.root.add(this.modelHolder);
    this.mover = new OpponentMover(physics, startPos, moveTuning);
    this.ai = new OpponentAI(physics, skillTuning, aiTuning);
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

    // 對手保留冷紫藍專屬輕量跟隨補光與銀藍邊緣光，與主角紅袍形成明確冷暖對比
    styleKayKitModel(model, '#b8d2ff', 0.28, {
      fillHex: '#9eb6ff',
      fillStrength: 0.22,
      rimPower: 3.8,
    });
    this.cape = new FlowingCape({
      baseHex: '#3f309e',
      darkHex: '#20165c',
      trimHex: '#9eb2db',
      trimLightHex: '#e6f0ff',
      rimHex: '#b8d2ff',
      fillHex: '#9eb6ff',
      fillStrength: 0.20,
    });
    (model.getObjectByName('chest') ?? model).add(this.cape.mesh);
    this.handGlow = new HandGlowRig('#ff8c3a', '#5ce1ff');
    (model.getObjectByName('hand.l') ?? model).add(this.handGlow.left);
    (model.getObjectByName('hand.r') ?? model).add(this.handGlow.right);

    this.modelHolder.add(model);
    this.hitFlash.bind(model);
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
    this.modelHolder.position.y = 0;
    this.hitTimer = 0;
    this.pendingCmd = null;
    this.mover.reset(startPos, this.yawToward(startPos, facePos));
    this.ai.reset();
    this.hitFlash.reset();
    this.anim?.cancelCast();
    this.anim?.play('Idle', 0);
  }

  update(dt: number): void {
    if (dt <= 0) return;
    this.hitTimer = Math.max(0, this.hitTimer - dt);
    this.hitFlash.update(dt);
    this.modelHolder.position.y += (this.ultFloatHeight - this.modelHolder.position.y) * Math.min(1, dt * 10);
    const speed = Math.hypot(this.mover.velocity.x, this.mover.velocity.z);
    this.cape?.update(dt, speed, this.mover.verticalSpeed, this.mover.dashing);
    this.handGlow?.update(dt, this.alive ? (this.ultRaising ? 2.2 : this.anim?.isCasting ? 1.15 : 0.25) : 0);
    if (this.anim) {
      if (this.alive && !this.anim.isCasting && !this.ultRaising && this.hitTimer <= 0) {
        this.updateLocomotion(speed);
      }
      this.anim.update(dt);
    }
  }

  private updateLocomotion(speed: number): void {
    const m = this.mover;
    if (m.dashing) this.anim!.play('Dodge_Forward', CROSSFADE.fast);
    else if (!m.grounded) this.anim!.play('Jump_Idle', CROSSFADE.normal);
    else if (speed < 0.35) this.anim!.play('Idle', CROSSFADE.smooth);
    else this.anim!.play('Running_A', CROSSFADE.normal);
  }

  private getHandWorldPos(hand: 'left' | 'right', out: Vector3): Vector3 {
    const node = hand === 'left' ? this.handGlow?.left : this.handGlow?.right;
    if (node) {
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
