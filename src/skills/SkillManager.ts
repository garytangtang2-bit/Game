import { Color, Group, Vector3, type PerspectiveCamera } from 'three';
import type { DestructionSystem } from '../arena/destruction/DestructionSystem';
import { sampleIslandHeight } from '../arena/islandGeo';
import type { SkillTuning } from '../arena/tuning';
import type { Input } from '../core/Input';
import type { Time } from '../core/Time';
import type { ThirdPersonCamera } from '../gameplay/camera/ThirdPersonCamera';
import type {
  CombatSkillKind, CombatTarget, DamageEvent, FighterId, SkillHazard,
} from '../gameplay/combat/types';
import type { MageAvatar } from '../gameplay/player/MageAvatar';
import type { PlayerController } from '../gameplay/player/PlayerController';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { RenderPipeline } from '../render/RenderPipeline';
import { AimRaycaster } from './AimRaycaster';
import { CastJuice } from './CastJuice';
import { FireTornadoSkill } from './FireTornadoSkill';
import { GlacierSpikeSkill } from './GlacierSpikeSkill';
import { LightningDragonSkill } from './LightningDragonSkill';
import { MagicCircle } from './MagicCircle';
import { MeteorFallSkill } from './MeteorFallSkill';
import { UltimatePillarSkill } from './UltimatePillarSkill';
import { WindCycloneSkill } from './WindCycloneSkill';
import {
  ELEMENT_META, ELEMENT_ORDER, type AimResult, type ElementId, type HandSide,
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
  readonly sparks = new SparkParticlePool(1800);
  private readonly aim: AimRaycaster;
  private readonly magicCircle = new MagicCircle();
  private readonly skills = new Map<ElementId, SkillEffect>();
  readonly ultimate: UltimatePillarSkill;
  private readonly leftHand: HandSlot = { element: 'fire', cooldown: 0, cooldownMax: 2.2 };
  private readonly rightHand: HandSlot = { element: 'ice', cooldown: 0, cooldownMax: 2.0 };
  private readonly tmpHandPos = new Vector3();

  energy: number;
  private aimHit = false;
  private aimLocked = false;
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
    const lightning = new LightningDragonSkill(this.sparks);
    const wind = new WindCycloneSkill(this.sparks);
    const earth = new MeteorFallSkill(this.sparks);
    this.ultimate = new UltimatePillarSkill(this.sparks);
    this.skills.set('fire', fire);
    this.skills.set('ice', ice);
    this.skills.set('lightning', lightning);
    this.skills.set('wind', wind);
    this.skills.set('earth', earth);

    this.group.add(
      this.sparks.points, this.magicCircle.mesh,
      fire.group, ice.group, lightning.group, wind.group, earth.group, this.ultimate.group,
    );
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

      const aimNow = this.samplePlayerAim(this.camera.camera);
      this.aimHit = aimNow.hit;
      this.aimLocked = Boolean(aimNow.locked);
    }

    this.magicCircle.update(gameDt);
    this.sparks.update(gameDt);
    const camPos = this.camera.camera.position;
    for (const s of this.skills.values()) s.update(gameDt, elapsed, camPos);
    // 大招三階段演出以 realDt 推進，確保 0–1 秒 0.5× 慢動作只減慢其他物件
    this.ultimate.update(realDt, elapsed);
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
    this.ultimate.collectHazards(this.hazards);
    return this.hazards.filter((h) => h.casterId !== forFighter);
  }

  /** 對手 AI 施放技能（共用同一套火／冰／雷龍／風刃旋風／隕石／天降光柱大招效果） */
  castForOpponent(
    element: CombatSkillKind,
    casterPos: Vector3,
    handPos: Vector3,
    targetPos: Vector3,
    onCasterFloat?: (height: number, raising: boolean) => void,
  ): void {
    const flat = new Vector3(targetPos.x - casterPos.x, 0, targetPos.z - casterPos.z);
    const dist = Math.max(0.01, flat.length());
    flat.divideScalar(dist);
    const dir = targetPos.clone().sub(handPos).normalize();
    if (element === 'ultimate') {
      this.magicCircle.trigger(casterPos, '#ffe48a', 1.6, 4.6);
      this.ultimate.cast({
        casterId: 'opponent',
        hand: 'right',
        casterPos: casterPos.clone(),
        handPos: handPos.clone(),
        aim: { point: targetPos.clone(), direction: dir, flatDirection: flat, hit: true, distance: dist },
        destruction: this.destruction,
        tuning: this.tuning,
        targets: this.targets,
        onImpact: (b, t, bl) => this.juice.triggerImpact(b, t * 0.65, bl * 0.6),
        onDamage: this.damageHandler,
        onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt * 0.55, kind),
        onCasterFloat: onCasterFloat ?? (() => {}),
      });
      return;
    }
    const effect = this.skills.get(element);
    if (!effect) return;
    const oppColor = ELEMENT_META[element].glowColor;
    this.magicCircle.trigger(casterPos, oppColor, 1.15, 3.6);
    const castSpot = casterPos.clone().addScaledVector(flat, 2.4);
    castSpot.y = sampleIslandHeight(castSpot.x, castSpot.z);
    this.magicCircle.trigger(castSpot, oppColor, 0.95, 2.8);
    effect.cast({
      casterId: 'opponent',
      hand: element === 'fire' || element === 'lightning' || element === 'wind' ? 'left' : 'right',
      casterPos: casterPos.clone(),
      handPos: handPos.clone(),
      aim: { point: targetPos.clone(), direction: dir, flatDirection: flat, hit: true, distance: dist },
      destruction: this.destruction,
      tuning: this.tuning,
      targets: this.targets,
      onImpact: (b, t, bl) => this.juice.triggerImpact(b, t * 0.55, bl * 0.5),
      onDamage: this.damageHandler,
      onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
      onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt * 0.55, kind),
      onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
    });
  }

  /** 玩家施放大招「天降光柱」（F 鍵，需外部驗證 ultCharge >= 100 並清零） */
  castPlayerUltimate(): AimResult {
    const aim = this.samplePlayerAim(this.camera.camera);
    this.aimHit = aim.hit;
    this.aimLocked = Boolean(aim.locked);
    const faceYaw = Math.atan2(-aim.flatDirection.x, -aim.flatDirection.z);
    this.player.faceYaw(faceYaw);
    this.avatar.pulseHandGlow('left', 3.0);
    this.avatar.pulseHandGlow('right', 3.0);
    this.magicCircle.trigger(this.avatar.root.position, '#ffe48a', 1.6, 5.2, this.avatar.root.position);
    this.avatar.getHandWorldPosition('right', this.tmpHandPos);
    this.juice.triggerCast(0.32, 0.72);
    this.ultimate.cast({
      casterId: 'player',
      hand: 'right',
      casterPos: this.player.position,
      handPos: this.tmpHandPos.clone(),
      aim,
      destruction: this.destruction,
      tuning: this.tuning,
      targets: this.targets,
      onImpact: (b, t, bl) => this.juice.triggerImpact(b, t, bl),
      onDamage: this.damageHandler,
      onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt, kind),
      onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
      onCasterFloat: (h, raising) => this.avatar.setUltFloat(h, raising),
      onCameraFraming: (w) => this.camera.setUltFraming(w),
      onUltDim: (w) => this.juice.setUltDim(w),
    });
    return aim;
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

    const { cost, cd } = this.getSkillCostAndCooldown(slot.element);
    if (!ignoreCost && (slot.cooldown > 0 || this.energy < cost)) return false;

    if (!ignoreCost) {
      this.energy = Math.max(0, this.energy - cost);
      slot.cooldown = cd;
      slot.cooldownMax = cd;
    }

    // 施法前立即面向準星／鎖定目標方向、點亮雙手魔光並展開腳底法陣（雷龍 0.3 秒蓄力期間手部電光、法陣與天色同步急速升亮／壓暗）
    const aimPre = this.samplePlayerAim(this.camera.camera);
    const faceYaw = Math.atan2(-aimPre.flatDirection.x, -aimPre.flatDirection.z);
    this.player.faceYaw(faceYaw);
    const isLightning = slot.element === 'lightning';
    this.avatar.pulseHandGlow(hand, isLightning ? 2.6 : 1.85);
    this.magicCircle.trigger(
      this.avatar.root.position,
      isLightning ? '#9b5cff' : meta.color,
      isLightning ? 1.15 : 1.0,
      isLightning ? 4.8 : 3.6,
      this.avatar.root.position,
    );
    if (isLightning) {
      // 雷龍起手即時壓暗天空變紫並展開第二重外擴紫電法陣，0.3 秒後由手掌衝出
      this.juice.triggerSkyDarken(0.55);
      this.magicCircle.trigger(this.avatar.root.position, '#e5ccff', 0.55, 6.0, this.avatar.root.position);
    }

    const token = this.castGen;
    const maxReleaseSec = isLightning ? 0.30 : undefined;
    void this.avatar.cast(meta.castKind, maxReleaseSec).then(() => {
      if (token !== this.castGen) return;
      const aimRelease = this.samplePlayerAim(this.camera.camera);
      this.avatar.getHandWorldPosition(hand, this.tmpHandPos);
      if (isLightning) this.avatar.pulseHandGlow(hand, 3.0);
      // 出招位置地面同步展開發光元素法陣
      const spawnSpot = this.tmpHandPos.clone().addScaledVector(aimRelease.flatDirection, 2.3);
      spawnSpot.y = sampleIslandHeight(spawnSpot.x, spawnSpot.z);
      this.magicCircle.trigger(spawnSpot, isLightning ? '#9b5cff' : meta.glowColor, 1.05, isLightning ? 4.6 : 3.4);
      const castTrauma = slot.element === 'earth' ? 0.36 : isLightning ? 0.42 : 0.26;
      this.juice.triggerCast(castTrauma, isLightning ? 0.72 : 0.78);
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
        onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
        onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt, kind),
        onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
      });
    });
    return true;
  }

  /** 截圖預設（?shot=keyart）專用：主角左下放火龍捲＋雷龍於中央，對手右上放冰刺落於主角前 3–4 m 不擋鏡 */
  triggerKeyartShowcase(playerPos: Vector3, oppPos: Vector3, onlyDragon = false): void {
    const flatToOpp = new Vector3(oppPos.x - playerPos.x, 0, oppPos.z - playerPos.z).normalize();
    const dragonTarget = new Vector3(
      playerPos.x * 0.32 + oppPos.x * 0.68 - 1.2,
      sampleIslandHeight(playerPos.x * 0.32 + oppPos.x * 0.68 - 1.2, playerPos.z * 0.32 + oppPos.z * 0.68),
      playerPos.z * 0.32 + oppPos.z * 0.68,
    );
    const dragonDir = dragonTarget.clone().sub(playerPos).setY(0).normalize();
    const leftHand = playerPos.clone().add(new Vector3(-0.42, 1.02, -0.25));
    this.skills.get('lightning')?.cast({
      casterId: 'player', hand: 'left', casterPos: playerPos.clone(), handPos: leftHand,
      aim: { point: dragonTarget, direction: dragonDir, flatDirection: dragonDir, hit: true, distance: 15 },
      destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
    if (onlyDragon) return;

    this.magicCircle.trigger(playerPos, '#ff8828', 6.0, 3.8, playerPos);
    this.magicCircle.trigger(oppPos, '#4de2ff', 6.0, 4.0, oppPos);
    // 主角同時釋放火龍捲，於畫面中央偏前向古堡與對手方向推進
    const fireDir = new Vector3(flatToOpp.x - 0.16, 0, flatToOpp.z).normalize();
    const fireSpot = playerPos.clone().addScaledVector(fireDir, 2.2);
    fireSpot.y = sampleIslandHeight(fireSpot.x, fireSpot.z);
    this.magicCircle.trigger(fireSpot, '#ffaa38', 5.0, 3.0);
    const fireHand = playerPos.clone().add(new Vector3(0.38, 0.94, -0.32));
    this.skills.get('fire')?.cast({
      casterId: 'player', hand: 'right', casterPos: playerPos.clone(), handPos: fireHand,
      aim: { point: dragonTarget, direction: fireDir, flatDirection: fireDir, hit: true, distance: 15 },
      destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });

    // 對手由右上釋放冰川突刺，精準止步於主角前方約 3.5–4 m 偏右位置，絕不穿過主角或遮擋鏡頭
    const iceEnd = new Vector3(playerPos.x + 3.2, sampleIslandHeight(playerPos.x + 3.2, playerPos.z - 3.6), playerPos.z - 3.6);
    const oppHand = oppPos.clone().add(new Vector3(-0.35, 0.95, 0.35));
    const iceVec = new Vector3(iceEnd.x - oppHand.x, 0, iceEnd.z - oppHand.z);
    const iceTotalDist = iceVec.length();
    const iceDir = iceVec.normalize();
    const safeIceRange = Math.max(7.5, iceTotalDist - 2.3);
    this.skills.get('ice')?.cast({
      casterId: 'opponent', hand: 'right', casterPos: oppPos.clone(), handPos: oppHand,
      aim: { point: iceEnd, direction: iceDir, flatDirection: iceDir, hit: true, distance: iceTotalDist },
      destruction: this.destruction,
      tuning: { ...this.tuning, iceRange: safeIceRange, iceCount: 10 },
      targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
  }

  /** 除錯驗證用：無視魔力與冷卻，透過正式玩家瞄準輔助管線施放指定技能（含 wind 與 ultimate） */
  castDemoSkill(element: CombatSkillKind): AimResult {
    if (element === 'ultimate') return this.castPlayerUltimate();
    const hand: HandSide = element === 'fire' || element === 'lightning' || element === 'wind' ? 'left' : 'right';
    const slot = hand === 'left' ? this.leftHand : this.rightHand;
    slot.element = element;
    this.syncHandColors();
    const aim = this.samplePlayerAim(this.camera.camera);
    this.aimHit = aim.hit;
    this.aimLocked = Boolean(aim.locked);
    this.tryCast(hand, true);
    return aim;
  }

  /** 除錯效能測試：無視冷卻與能量，在 2 秒內輪流連放 10 招（含火／冰／雷龍／風／隕石）壓測 FPS */
  triggerBurstTest(camera: PerspectiveCamera): void {
    const token = this.castGen;
    const elems: readonly ElementId[] = ['fire', 'ice', 'lightning', 'wind', 'earth'];
    for (let i = 0; i < 10; i++) {
      window.setTimeout(() => {
        if (token !== this.castGen) return;
        const hand: HandSide = i % 2 === 0 ? 'left' : 'right';
        const elem = elems[i % elems.length]!;
        const effect = this.skills.get(elem);
        if (!effect) return;
        const aim = this.samplePlayerAim(camera);
        this.avatar.getHandWorldPosition(hand, this.tmpHandPos);
        effect.cast({
          casterId: 'player',
          hand, casterPos: this.player.position, handPos: this.tmpHandPos.clone(),
          aim, destruction: this.destruction, tuning: this.tuning,
          targets: this.targets,
          onImpact: (b, t, bl) => this.juice.triggerImpact(b, t, bl),
          onDamage: this.damageHandler,
          onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
          onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt, kind),
          onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
        });
      }, i * 180);
    }
  }

  private getSkillCostAndCooldown(elem: ElementId): { cost: number; cd: number } {
    switch (elem) {
      case 'fire': return { cost: this.tuning.fireCost, cd: this.tuning.fireCooldown };
      case 'ice': return { cost: this.tuning.iceCost, cd: this.tuning.iceCooldown };
      case 'lightning': return { cost: this.tuning.lightningCost, cd: this.tuning.lightningCooldown };
      case 'wind': return { cost: this.tuning.windCost, cd: this.tuning.windCooldown };
      case 'earth': return { cost: this.tuning.earthCost, cd: this.tuning.earthCooldown };
      default: return { cost: 30, cd: 3.0 };
    }
  }

  /** 統一玩家瞄準取樣：套用 ±aimAssistAngleDeg 錐形吸附（30 m 內、0.3 秒速度預判）與 8 m 最小落距保護 */
  samplePlayerAim(camera: PerspectiveCamera) {
    return this.aim.sample(camera, 85, 36, {
      casterId: 'player',
      casterPos: this.player.position,
      targets: this.targets,
      enabled: this.tuning.aimAssistEnabled,
      angleDeg: this.tuning.aimAssistAngleDeg,
      maxAssistDist: 30,
      leadSec: 0.3,
      minGroundDist: 8,
    });
  }

  getHudSnapshot(): SkillsHudSnapshot {
    return {
      energy: this.energy,
      energyMax: this.tuning.energyMax,
      left: { ...this.leftHand },
      right: { ...this.rightHand },
      aimHit: this.aimHit,
      aimLocked: this.aimLocked,
    };
  }

  private syncHandColors(): void {
    this.avatar.setHandElementColors(
      ELEMENT_META[this.leftHand.element].glowColor,
      ELEMENT_META[this.rightHand.element].glowColor,
    );
  }

  /**
   * 預熱全部技能材質與物件池：在鏡頭前方不觸發破壞／傷害地啟用每一招的網格與緩衝，
   * 供 renderer.compile 與首幀管線渲染一次完成 GPU 著色器編譯與 VBO/VAO 上傳。
   */
  prepareWarmup(camera: PerspectiveCamera): void {
    const camPos = camera.position.clone();
    const fwd = new Vector3();
    camera.getWorldDirection(fwd);
    const anchor = camPos.clone().addScaledVector(fwd, 12);
    anchor.y = sampleIslandHeight(anchor.x, anchor.z);

    this.magicCircle.trigger(anchor, '#a855ff', 1.0, 3.6);
    this.magicCircle.update(0.05);
    this.sparks.spawn(anchor.x, anchor.y + 1.2, anchor.z, 0, 2, 0, new Color(2.0, 1.4, 2.5), 0.4, 0.5, 1, 1);
    this.sparks.update(0.02);
    for (const s of this.skills.values()) s.warmup?.(anchor, camPos);
    this.ultimate.warmup(anchor);
  }

  reset(): void {
    this.castGen++;
    this.energy = this.tuning.energyMax;
    this.leftHand.cooldown = 0;
    this.rightHand.cooldown = 0;
    this.aimHit = false;
    this.aimLocked = false;
    this.juice.reset();
    this.magicCircle.reset();
    this.sparks.reset();
    for (const s of this.skills.values()) s.reset();
    this.ultimate.reset();
    this.syncHandColors();
  }

  dispose(): void {
    this.castGen++;
    this.magicCircle.dispose();
    this.sparks.dispose();
    for (const s of this.skills.values()) s.dispose();
    this.ultimate.dispose();
  }
}
