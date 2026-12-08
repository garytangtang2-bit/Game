import { Group, Vector3, type PerspectiveCamera } from 'three';
import type { DestructionSystem } from '../arena/destruction/DestructionSystem';
import { sampleIslandHeight } from '../arena/islandGeo';
import type { SkillTuning } from '../arena/tuning';
import type { Input } from '../core/Input';
import type { Time } from '../core/Time';
import type { ThirdPersonCamera } from '../gameplay/camera/ThirdPersonCamera';
import type { CombatTarget, DamageEvent, FighterId, SkillHazard } from '../gameplay/combat/types';
import type { MageAvatar } from '../gameplay/player/MageAvatar';
import type { PlayerController } from '../gameplay/player/PlayerController';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { RenderPipeline } from '../render/RenderPipeline';
import { AimRaycaster } from './AimRaycaster';
import { CastJuice } from './CastJuice';
import { FireTornadoSkill } from './FireTornadoSkill';
import { GlacierSpikeSkill } from './GlacierSpikeSkill';
import { MagicCircle } from './MagicCircle';
import {
  ELEMENT_META, ELEMENT_ORDER, type ElementId, type HandSide,
  type SkillEffect, type SkillsHudSnapshot,
} from './types';
import { SparkParticlePool } from './VfxPools';

interface HandSlot {
  element: ElementId;
  cooldown: number;
  cooldownMax: number;
}

/**
 * 技能總管：
 * - 管理左右手裝備元素（Q/E 輪換，預設左火右冰）、能量條與冷卻
 * - 左鍵放左手技、右鍵放右手技，經 avatar.cast(...) 於出招幀觸發
 * - 協調瞄準射線、共用粒子池、法陣光圈與打擊感（hit-stop / 震屏 / Bloom 閃光 / 慢動作）
 */
export class SkillManager {
  readonly group = new Group();
  readonly juice: CastJuice;
  readonly sparks = new SparkParticlePool(960);
  private readonly aim: AimRaycaster;
  private readonly magicCircle = new MagicCircle();
  private readonly skills = new Map<ElementId, SkillEffect>();
  private readonly leftHand: HandSlot = { element: 'fire', cooldown: 0, cooldownMax: 2.2 };
  private readonly rightHand: HandSlot = { element: 'ice', cooldown: 0, cooldownMax: 2.0 };
  private readonly tmpHandPos = new Vector3();

  energy: number;
  private aimHit = false;
  private castGen = 0;
  private targets: readonly CombatTarget[] = [];
  private damageHandler: (ev: DamageEvent) => void = () => {};
  private readonly hazards: SkillHazard[] = [];

  constructor(
    physics: PhysicsWorld,
    time: Time,
    private readonly camera: ThirdPersonCamera,
    pipeline: RenderPipeline,
    private readonly player: PlayerController,
    private readonly avatar: MageAvatar,
    private readonly destruction: DestructionSystem,
    private readonly tuning: SkillTuning,
  ) {
    this.group.name = 'skillManager';
    this.energy = tuning.energyMax;
    this.aim = new AimRaycaster(physics);
    this.juice = new CastJuice(time, camera, pipeline, tuning);

    const fire = new FireTornadoSkill(this.sparks);
    const ice = new GlacierSpikeSkill(this.sparks);
    this.skills.set('fire', fire);
    this.skills.set('ice', ice);

    this.group.add(this.sparks.points, this.magicCircle.mesh, fire.group, ice.group);
    this.syncHandColors();
  }

  /** 每幀處理輸入、能量回復、冷卻與全部技能動畫更新 */
  update(gameDt: number, realDt: number, elapsed: number, input: Input, simulating: boolean): void {
    this.juice.update(realDt);
    if (simulating) {
      this.energy = Math.min(this.tuning.energyMax, this.energy + this.tuning.energyRegen * gameDt);
      this.leftHand.cooldown = Math.max(0, this.leftHand.cooldown - gameDt);
      this.rightHand.cooldown = Math.max(0, this.rightHand.cooldown - gameDt);

      // Q 輪換左手元素、E 輪換右手元素（跳過尚未開放的元素）
      if (input.consumePress('skill1', 0.16)) this.cycleHand('left');
      if (input.consumePress('skill2', 0.16)) this.cycleHand('right');
      if (input.consumePress('light', 0.16)) this.tryCast('left');
      if (input.consumePress('heavy', 0.16)) this.tryCast('right');

      const aimNow = this.aim.sample(this.camera.camera);
      this.aimHit = aimNow.hit;
    }

    this.magicCircle.update(gameDt);
    this.sparks.update(gameDt);
    for (const s of this.skills.values()) s.update(gameDt, elapsed);
  }

  /** 登記可受擊角色清單與傷害回呼（由 Game 初始化時注入） */
  setCombatCallbacks(targets: readonly CombatTarget[], onDamage: (ev: DamageEvent) => void): void {
    this.targets = targets;
    this.damageHandler = onDamage;
  }

  /** 供 AI 查詢所有由敵方施放、正在逼近的活躍技能威脅 */
  getIncomingHazards(forFighter: FighterId): readonly SkillHazard[] {
    this.hazards.length = 0;
    for (const s of this.skills.values()) s.collectHazards?.(this.hazards);
    return this.hazards.filter((h) => h.casterId !== forFighter);
  }

  /** 對手 AI 施放技能（共用同一套火龍捲／冰川突刺效果與建築破壞） */
  castForOpponent(element: 'fire' | 'ice', casterPos: Vector3, handPos: Vector3, targetPos: Vector3): void {
    const effect = this.skills.get(element);
    if (!effect) return;
    const flat = new Vector3(targetPos.x - casterPos.x, 0, targetPos.z - casterPos.z);
    const dist = Math.max(0.01, flat.length());
    flat.divideScalar(dist);
    const dir = targetPos.clone().sub(handPos).normalize();
    // 對手施法時於腳下與出招前方地面展開發光法陣（對照目標圖對手腳下青藍法陣）
    const oppColor = element === 'ice' ? '#4de2ff' : '#ff8628';
    this.magicCircle.trigger(casterPos, oppColor, 1.15, 3.6);
    const castSpot = casterPos.clone().addScaledVector(flat, 2.4);
    castSpot.y = sampleIslandHeight(castSpot.x, castSpot.z);
    this.magicCircle.trigger(castSpot, oppColor, 0.95, 2.8);
    effect.cast({
      casterId: 'opponent',
      hand: element === 'fire' ? 'left' : 'right',
      casterPos: casterPos.clone(),
      handPos: handPos.clone(),
      aim: { point: targetPos.clone(), direction: dir, flatDirection: flat, hit: true, distance: dist },
      destruction: this.destruction,
      tuning: this.tuning,
      targets: this.targets,
      onImpact: (b, t, bl) => this.juice.triggerImpact(b, t * 0.45, bl * 0.45),
      onDamage: this.damageHandler,
    });
  }

  /** 切換指定手部裝備至下一個已開放元素 */
  cycleHand(hand: HandSide): void {
    const slot = hand === 'left' ? this.leftHand : this.rightHand;
    const idx = ELEMENT_ORDER.indexOf(slot.element);
    for (let step = 1; step <= ELEMENT_ORDER.length; step++) {
      const next = ELEMENT_ORDER[(idx + step) % ELEMENT_ORDER.length]!;
      if (ELEMENT_META[next].unlocked) {
        slot.element = next;
        break;
      }
    }
    this.syncHandColors();
  }

  /** 嘗試施放指定手部技能（檢查解鎖、冷卻與魔力），於出招幀生效 */
  tryCast(hand: HandSide, ignoreCost = false): boolean {
    const slot = hand === 'left' ? this.leftHand : this.rightHand;
    const meta = ELEMENT_META[slot.element];
    const effect = this.skills.get(slot.element);
    if (!meta.unlocked || !effect) return false;

    const cost = slot.element === 'fire' ? this.tuning.fireCost : this.tuning.iceCost;
    const cd = slot.element === 'fire' ? this.tuning.fireCooldown : this.tuning.iceCooldown;
    if (!ignoreCost && (slot.cooldown > 0 || this.energy < cost)) return false;

    if (!ignoreCost) {
      this.energy = Math.max(0, this.energy - cost);
      slot.cooldown = cd;
      slot.cooldownMax = cd;
    }

    // 施法前立即面向準星方向、點亮雙手魔光並展開腳底法陣（跟隨主角）
    const aimPre = this.aim.sample(this.camera.camera);
    const faceYaw = Math.atan2(-aimPre.flatDirection.x, -aimPre.flatDirection.z);
    this.player.faceYaw(faceYaw);
    this.avatar.pulseHandGlow(hand, 1.85);
    this.magicCircle.trigger(this.avatar.root.position, meta.color, 1.0, 3.6, this.avatar.root.position);

    const token = this.castGen;
    void this.avatar.cast(meta.castKind).then(() => {
      if (token !== this.castGen) return;
      const aimRelease = this.aim.sample(this.camera.camera);
      this.avatar.getHandWorldPosition(hand, this.tmpHandPos);
      // 出招位置地面同步展開發光元素法陣
      const spawnSpot = this.tmpHandPos.clone().addScaledVector(aimRelease.flatDirection, 2.3);
      spawnSpot.y = sampleIslandHeight(spawnSpot.x, spawnSpot.z);
      this.magicCircle.trigger(spawnSpot, meta.glowColor, 1.05, 3.4);
      this.juice.triggerCast(slot.element === 'fire' ? 0.28 : 0.24, 0.9);
      effect.cast({
        casterId: 'player',
        hand,
        casterPos: this.player.position,
        handPos: this.tmpHandPos.clone(),
        aim: aimRelease,
        destruction: this.destruction,
        tuning: this.tuning,
        targets: this.targets,
        onImpact: (bricks, trauma, bloom) => this.juice.triggerImpact(bricks, trauma, bloom),
        onDamage: this.damageHandler,
      });
    });
    return true;
  }

  /** 截圖預設（?shot=keyart）專用：於指定位置展開雙方腳底法陣，並同時施放火龍捲與冰川突刺 */
  triggerKeyartShowcase(playerPos: Vector3, oppPos: Vector3): void {
    const flatToOpp = new Vector3(oppPos.x - playerPos.x, 0, oppPos.z - playerPos.z).normalize();
    const flatToPlayer = flatToOpp.clone().negate();
    this.magicCircle.trigger(playerPos, '#ff8828', 6.0, 3.8, playerPos);
    this.magicCircle.trigger(oppPos, '#4de2ff', 6.0, 4.0, oppPos);
    // 主角發射火龍捲往東北側鐘樓與對手之間推進
    const fireDir = new Vector3(flatToOpp.x - 0.14, 0, flatToOpp.z).normalize();
    const fireSpot = playerPos.clone().addScaledVector(fireDir, 2.2);
    fireSpot.y = sampleIslandHeight(fireSpot.x, fireSpot.z);
    this.magicCircle.trigger(fireSpot, '#ffaa38', 5.0, 3.0);
    const fireHand = playerPos.clone().add(new Vector3(0.35, 0.92, -0.3));
    this.skills.get('fire')?.cast({
      casterId: 'player', hand: 'left', casterPos: playerPos.clone(), handPos: fireHand,
      aim: { point: oppPos.clone(), direction: fireDir, flatDirection: fireDir, hit: true, distance: 16 },
      destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
    // 對手側翼爆出飽和冰藍冰川突刺，對應目標圖右側冰晶陣
    const iceDir = new Vector3(flatToPlayer.x + 0.32, 0, flatToPlayer.z).normalize();
    const oppHand = oppPos.clone().add(new Vector3(-0.3, 0.95, 0.3));
    this.skills.get('ice')?.cast({
      casterId: 'opponent', hand: 'right', casterPos: oppPos.clone(), handPos: oppHand,
      aim: { point: playerPos.clone(), direction: iceDir, flatDirection: iceDir, hit: true, distance: 14 },
      destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
  }

  /** 除錯效能測試：無視冷卻與能量，在 2 秒內連放 10 招交替測試 FPS */
  triggerBurstTest(camera: PerspectiveCamera): void {
    const token = this.castGen;
    for (let i = 0; i < 10; i++) {
      window.setTimeout(() => {
        if (token !== this.castGen) return;
        const hand: HandSide = i % 2 === 0 ? 'left' : 'right';
        const slot = hand === 'left' ? this.leftHand : this.rightHand;
        const effect = this.skills.get(slot.element);
        if (!effect) return;
        const aim = this.aim.sample(camera);
        this.avatar.getHandWorldPosition(hand, this.tmpHandPos);
        effect.cast({
          casterId: 'player',
          hand, casterPos: this.player.position, handPos: this.tmpHandPos.clone(),
          aim, destruction: this.destruction, tuning: this.tuning,
          targets: this.targets,
          onImpact: (b, t, bl) => this.juice.triggerImpact(b, t, bl),
          onDamage: this.damageHandler,
        });
      }, i * 180);
    }
  }

  getHudSnapshot(): SkillsHudSnapshot {
    return {
      energy: this.energy,
      energyMax: this.tuning.energyMax,
      left: { ...this.leftHand },
      right: { ...this.rightHand },
      aimHit: this.aimHit,
    };
  }

  private syncHandColors(): void {
    this.avatar.setHandElementColors(
      ELEMENT_META[this.leftHand.element].glowColor,
      ELEMENT_META[this.rightHand.element].glowColor,
    );
  }

  reset(): void {
    this.castGen++;
    this.energy = this.tuning.energyMax;
    this.leftHand.cooldown = 0;
    this.rightHand.cooldown = 0;
    this.juice.reset();
    this.magicCircle.reset();
    this.sparks.reset();
    for (const s of this.skills.values()) s.reset();
    this.syncHandColors();
  }

  dispose(): void {
    this.castGen++;
    this.magicCircle.dispose();
    this.sparks.dispose();
    for (const s of this.skills.values()) s.dispose();
  }
}
