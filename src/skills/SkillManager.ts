import { Group, Vector3, type PerspectiveCamera } from 'three';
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
import type { UiState } from '../ui/UiState';
import type { VfxManager } from '../vfx/VfxManager';
import { AIM_MAX_DISTANCE, AimRaycaster } from './AimRaycaster';
import { BasicAttackSystem, type BasicAttackHitInfo } from './BasicAttackSystem';
import { CastJuice } from './CastJuice';
import { FireTornadoSkill } from './FireTornadoSkill';
import { GlacierSpikeSkill } from './GlacierSpikeSkill';
import { LightningDragonSkill } from './LightningDragonSkill';
import { MeteorFallSkill } from './MeteorFallSkill';
import { UltimatePillarSkill } from './UltimatePillarSkill';
import { WindCycloneSkill } from './WindCycloneSkill';
import {
  ELEMENT_META, ELEMENT_ORDER, type AimResult, type ElementId, type HandSide,
  type SkillEffect, type SkillsHudSnapshot,
} from './types';

const UP = new Vector3(0, 1, 0);

/**
 * 各玩家技能之受擊寬容半徑增量（m，無彈道吸附，依招式體積 0.8–1.5 m 補償；
 * 範圍技則擴大目標判定半徑以確保視覺範圍內敵人必中）。
 */
const SKILL_HIT_EXTRA_RADIUS: Readonly<Record<CombatSkillKind, number>> = {
  ice: 0.36,       // 冰矢原 +0.52 → 總額外寬容 0.88 m
  fire: 0.35,      // 火龍捲原 +1.05 → 總額外寬容 1.40 m
  wind: 0.45,      // 風刃旋風擴大以貼合視覺旋風體積
  lightning: 0.55, // 雷龍範圍補償
  earth: 0.60,     // 隕石爆心範圍補償
  ultimate: 0.55,  // 天降光柱範圍補償
};

export type WorldHitCallback = (kind: 'basic' | 'skill', hitPos: Vector3, isBuilding: boolean, bricksBroken: number) => void;

/**
 * 技能與普攻總管：
 * - 1–5 數字鍵、滑鼠滾輪、Q／E 選擇 5 個元素技能（每招獨立冷卻）；
 * - 左鍵按住連發普攻魔法彈（0.22 s 左右手交替、目前元素色）；
 * - 右鍵施放所選元素技能（全部沿螢幕正中準星射線發出，無距離上限與無吸附）；
 * - F 鍵大招落於準星命中點。
 */
export class SkillManager {
  readonly group = new Group();
  readonly juice: CastJuice;
  readonly basicAttack: BasicAttackSystem;
  readonly ultimate: UltimatePillarSkill;
  private readonly aim: AimRaycaster;
  private readonly skills = new Map<ElementId, SkillEffect>();
  private readonly cooldowns: Record<ElementId, number> = { fire: 0, ice: 0, lightning: 0, wind: 0, earth: 0 };
  private readonly cooldownMax: Record<ElementId, number> = { fire: 2.2, ice: 2.0, lightning: 6.0, wind: 4.0, earth: 8.0 };
  private readonly tmpHandPos = new Vector3();

  selectedSkillIndex = 0;
  energy: number;
  lastAim: AimResult = {
    point: new Vector3(0, 0, -400),
    normal: UP.clone(),
    direction: new Vector3(0, 0, -1),
    flatDirection: new Vector3(0, 0, -1),
    hit: false,
    distance: 400,
    targetKind: 'none',
    locked: false,
  };
  private castGen = 0;
  private targets: readonly CombatTarget[] = [];
  private damageHandler: (ev: DamageEvent) => void = () => {};
  private worldHitHandler: WorldHitCallback = () => {};
  private readonly hazards: SkillHazard[] = [];

  constructor(
    private readonly physics: PhysicsWorld,
    time: Time,
    private readonly camera: ThirdPersonCamera,
    private readonly pipeline: RenderPipeline,
    private readonly player: PlayerController,
    private readonly avatar: MageAvatar,
    private readonly destruction: DestructionSystem,
    private readonly tuning: SkillTuning,
    private readonly vfx: VfxManager,
  ) {
    this.group.name = 'skillManager';
    this.energy = tuning.energyMax;
    this.aim = new AimRaycaster(physics);
    this.juice = new CastJuice(time, camera, pipeline, tuning);
    this.basicAttack = new BasicAttackSystem(physics, destruction, vfx);

    const fire = new FireTornadoSkill(vfx);
    const ice = new GlacierSpikeSkill(vfx);
    const lightning = new LightningDragonSkill(vfx);
    const wind = new WindCycloneSkill(vfx);
    const earth = new MeteorFallSkill(vfx);
    this.ultimate = new UltimatePillarSkill(vfx);
    this.skills.set('fire', fire);
    this.skills.set('ice', ice);
    this.skills.set('lightning', lightning);
    this.skills.set('wind', wind);
    this.skills.set('earth', earth);

    for (const el of ELEMENT_ORDER) {
      this.cooldownMax[el] = this.getSkillCostAndCooldown(el).cd;
    }

    this.group.add(
      this.basicAttack.group,
      fire.group, ice.group, lightning.group, wind.group, earth.group, this.ultimate.group,
    );
    this.syncHandColors();
  }

  get selectedElement(): ElementId {
    return ELEMENT_ORDER[this.selectedSkillIndex]!;
  }

  /** 每幀更新能量、各技能獨立冷卻、1–5／滾輪／Q E 選招、左鍵普攻連發、右鍵技能與準星射線 */
  update(gameDt: number, realDt: number, elapsed: number, input: Input, simulating: boolean): void {
    this.juice.update(realDt);
    let holdingBasic = false;

    if (simulating) {
      this.energy = Math.min(this.tuning.energyMax, this.energy + this.tuning.energyRegen * gameDt);
      for (const el of ELEMENT_ORDER) {
        if (this.cooldowns[el] > 0) this.cooldowns[el] = Math.max(0, this.cooldowns[el] - gameDt);
      }

      // 數字鍵 1–5 直接選擇技能
      if (input.consumePress('slot1', 0.16)) this.selectSkill(0);
      else if (input.consumePress('slot2', 0.16)) this.selectSkill(1);
      else if (input.consumePress('slot3', 0.16)) this.selectSkill(2);
      else if (input.consumePress('slot4', 0.16)) this.selectSkill(3);
      else if (input.consumePress('slot5', 0.16)) this.selectSkill(4);

      // Q／滾輪上 與 E／滾輪下 循環切換
      if (input.consumePress('skillPrev', 0.16)) this.selectSkill(this.selectedSkillIndex - 1);
      if (input.consumePress('skillNext', 0.16)) this.selectSkill(this.selectedSkillIndex + 1);

      // 每幀取樣鏡頭螢幕中心 400 m 射線（無吸附）
      this.lastAim = this.samplePlayerAim(this.camera.camera);

      // 左鍵按住連發普攻（每 0.22 秒一發，左右手交替）
      holdingBasic = input.isDown('light') || input.consumePress('light', 0.12);
      if (holdingBasic && this.basicAttack.canFire()) {
        this.fireBasicNow(false);
      }

      // 右鍵施放所選技能
      if (input.consumePress('heavy', 0.16)) {
        this.tryCastElement(this.selectedElement, false);
      }
    }

    this.basicAttack.update(
      gameDt,
      holdingBasic,
      this.targets,
      this.damageHandler,
      (info: BasicAttackHitInfo) => {
        if (info.isBuilding) {
          this.worldHitHandler('basic', info.hitPos, true, info.bricksBroken);
          if (info.bricksBroken > 0) {
            this.vfx.spawn('presets/smoke-puff', { position: info.hitPos, size: 0.45, color: '#c4b8a8' });
          }
        }
      },
    );
    const camPos = this.camera.camera.position;
    for (const s of this.skills.values()) s.update(gameDt, elapsed, camPos);
    this.ultimate.update(realDt);
  }

  /** 選擇技能索引（0..4 循環）並同步角色雙手元素光色 */
  selectSkill(index: number): void {
    const n = ELEMENT_ORDER.length;
    this.selectedSkillIndex = ((index % n) + n) % n;
    this.syncHandColors();
  }

  /** 立即沿目前鏡頭準星方向發射一發普攻（左鍵連發與 debugFire('basic') 共用） */
  fireBasicNow(ignoreInterval = true): AimResult {
    this.lastAim = this.samplePlayerAim(this.camera.camera);
    const hand = this.basicAttack.peekNextHand();
    this.avatar.getHandWorldPosition(hand, this.tmpHandPos);
    const firedHand = this.basicAttack.fire(
      'player',
      this.tmpHandPos,
      this.lastAim.point,
      this.selectedElement,
      ignoreInterval,
    );
    if (firedHand) {
      this.avatar.pulseHandGlow(firedHand, 0.95);
    }
    return this.lastAim;
  }

  /** 依目前所選技能施放（供右鍵與 debugFire('skill') 共用） */
  castSelectedSkill(ignoreCost = false): { fired: boolean; element: ElementId; aim: AimResult } {
    this.lastAim = this.samplePlayerAim(this.camera.camera);
    const element = this.selectedElement;
    const fired = this.tryCastElement(element, ignoreCost);
    return { fired, element, aim: this.lastAim };
  }

  /** 嘗試施放指定元素技能（檢查獨立冷卻與能量），沿螢幕中心準星射線發出 */
  tryCastElement(element: ElementId, ignoreCost = false): boolean {
    const meta = ELEMENT_META[element];
    const effect = this.skills.get(element);
    if (!meta.unlocked || !effect) return false;

    const { cost, cd } = this.getSkillCostAndCooldown(element);
    if (!ignoreCost && (this.cooldowns[element] > 0 || this.energy < cost)) return false;

    if (!ignoreCost) {
      this.energy = Math.max(0, this.energy - cost);
      this.cooldowns[element] = cd;
      this.cooldownMax[element] = cd;
    }

    const hand: HandSide = element === 'fire' || element === 'lightning' || element === 'wind' ? 'left' : 'right';
    const isLightning = element === 'lightning';
    this.avatar.pulseHandGlow(hand, isLightning ? 2.6 : 1.85);
    if (isLightning) {
      this.juice.triggerSkyDarken(0.55);
    }

    const token = this.castGen;
    const maxReleaseSec = isLightning ? 0.30 : 0.16;
    void this.avatar.cast(meta.castKind, maxReleaseSec).then(() => {
      if (token !== this.castGen) return;
      const aimRelease = this.samplePlayerAim(this.camera.camera);
      this.lastAim = aimRelease;
      this.avatar.getHandWorldPosition(hand, this.tmpHandPos);
      if (isLightning) this.avatar.pulseHandGlow(hand, 3.0);
      const castTrauma = element === 'earth' ? 0.36 : isLightning ? 0.42 : 0.24;
      this.juice.triggerCast(castTrauma, isLightning ? 0.72 : 0.78);
      effect.cast({
        casterId: 'player',
        hand,
        casterPos: this.player.position,
        handPos: this.tmpHandPos.clone(),
        aim: aimRelease,
        physics: this.physics,
        destruction: this.destruction,
        tuning: this.tuning,
        targets: this.getForgivingTargets(element, 'player'),
        onImpact: (bricks, trauma, bloom) => this.juice.triggerImpact(bricks, trauma, bloom),
        onDamage: this.damageHandler,
        onWorldHit: (hitPos, isBuilding) => this.worldHitHandler('skill', hitPos, isBuilding, 0),
        onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
        onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt, kind),
        onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
      });
    });
    return true;
  }

  setCombatCallbacks(
    targets: readonly CombatTarget[],
    onDamage: (ev: DamageEvent) => void,
    onWorldHit?: WorldHitCallback,
  ): void {
    this.targets = targets;
    this.damageHandler = onDamage;
    this.worldHitHandler = onWorldHit ?? (() => {});
  }

  getIncomingHazards(forFighter: FighterId): readonly SkillHazard[] {
    this.hazards.length = 0;
    for (const s of this.skills.values()) s.collectHazards?.(this.hazards);
    this.ultimate.collectHazards(this.hazards);
    return this.hazards.filter((h) => h.casterId !== forFighter);
  }

  /** 對手 AI 施放技能 */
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
    const aim: AimResult = {
      point: targetPos.clone(), normal: UP.clone(), direction: dir,
      flatDirection: flat, hit: true, distance: dist, targetKind: 'enemy',
    };
    if (element === 'ultimate') {
      this.ultimate.cast({
        casterId: 'opponent', hand: 'right', casterPos: casterPos.clone(), handPos: handPos.clone(),
        aim, physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: this.targets,
        onImpact: (b, t, bl) => this.juice.triggerImpact(b, t * 0.65, bl * 0.6),
        onDamage: this.damageHandler,
        onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt * 0.55, kind),
        onImpactFrame: (hitPos) => this.pipeline.triggerImpactFrame(hitPos),
        onCasterFloat: onCasterFloat ?? (() => {}),
      });
      return;
    }
    const effect = this.skills.get(element);
    if (!effect) return;
    effect.cast({
      casterId: 'opponent',
      hand: element === 'fire' || element === 'lightning' || element === 'wind' ? 'left' : 'right',
      casterPos: casterPos.clone(), handPos: handPos.clone(), aim,
      physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: this.targets,
      onImpact: (b, t, bl) => this.juice.triggerImpact(b, t * 0.55, bl * 0.5),
      onDamage: this.damageHandler,
      onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
      onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt * 0.55, kind),
      onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
    });
  }

  /** 玩家施放大招「天降光柱」（F 鍵，光柱落於準星命中點） */
  castPlayerUltimate(): AimResult {
    const aim = this.samplePlayerAim(this.camera.camera);
    this.lastAim = aim;
    this.avatar.pulseHandGlow('left', 3.0);
    this.avatar.pulseHandGlow('right', 3.0);
    this.avatar.getHandWorldPosition('right', this.tmpHandPos);
    this.juice.triggerCast(0.32, 0.72);
    this.ultimate.cast({
      casterId: 'player', hand: 'right', casterPos: this.player.position,
      handPos: this.tmpHandPos.clone(), aim, physics: this.physics,
      destruction: this.destruction, tuning: this.tuning, targets: this.getForgivingTargets('ultimate', 'player'),
      onImpact: (b, t, bl) => this.juice.triggerImpact(b, t, bl),
      onDamage: this.damageHandler,
      onWorldHit: (hitPos, isBuilding) => this.worldHitHandler('skill', hitPos, isBuilding, 0),
      onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt, kind),
      onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
      onImpactFrame: (hitPos) => this.pipeline.triggerImpactFrame(hitPos),
      onCasterFloat: (h, raising) => this.avatar.setUltFloat(h, raising),
      onCameraFraming: (w) => this.camera.setUltFraming(w),
      onUltDim: (w) => this.juice.setUltDim(w),
    });
    return aim;
  }

  /** 格擋／彈反特效（presets/prism-parry） */
  triggerParry(position: Vector3, normal?: Vector3): void {
    this.vfx.spawn('presets/prism-parry', { position, normal, size: 1.0, color: '#ffe3a0' });
  }

  /** 截圖預設（?shot=keyart）專用展示 */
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
      aim: { point: dragonTarget, normal: UP.clone(), direction: dragonDir, flatDirection: dragonDir, hit: true, distance: 15, targetKind: 'terrain' },
      physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
    if (onlyDragon) return;

    const fireDir = new Vector3(flatToOpp.x - 0.16, 0, flatToOpp.z).normalize();
    const fireHand = playerPos.clone().add(new Vector3(0.38, 0.94, -0.32));
    this.skills.get('fire')?.cast({
      casterId: 'player', hand: 'right', casterPos: playerPos.clone(), handPos: fireHand,
      aim: { point: dragonTarget, normal: UP.clone(), direction: fireDir, flatDirection: fireDir, hit: true, distance: 15, targetKind: 'terrain' },
      physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
    const iceEnd = new Vector3(playerPos.x + 3.2, sampleIslandHeight(playerPos.x + 3.2, playerPos.z - 3.6), playerPos.z - 3.6);
    const oppHand = oppPos.clone().add(new Vector3(-0.35, 0.95, 0.35));
    const iceDir = iceEnd.clone().sub(oppHand).normalize();
    this.skills.get('ice')?.cast({
      casterId: 'opponent', hand: 'right', casterPos: oppPos.clone(), handPos: oppHand,
      aim: { point: iceEnd, normal: UP.clone(), direction: iceDir, flatDirection: iceDir.clone().setY(0).normalize(), hit: true, distance: 12, targetKind: 'terrain' },
      physics: this.physics, destruction: this.destruction, tuning: this.tuning, targets: [],
      onImpact: () => {}, onDamage: () => {},
    });
  }

  /** 除錯驗證用：無視魔力與冷卻，以當前鏡頭方向（無吸附）直接施放指定技能 */
  castDemoSkill(element: CombatSkillKind): AimResult {
    if (element === 'ultimate') return this.castPlayerUltimate();
    const idx = ELEMENT_ORDER.indexOf(element);
    if (idx >= 0) this.selectSkill(idx);
    const aim = this.samplePlayerAim(this.camera.camera);
    this.lastAim = aim;
    this.tryCastElement(element, true);
    return aim;
  }

  /** 除錯效能測試：無視冷卻與能量，在 2 秒內輪流連放 10 招壓測 FPS */
  triggerBurstTest(camera: PerspectiveCamera): void {
    const token = this.castGen;
    for (let i = 0; i < 10; i++) {
      window.setTimeout(() => {
        if (token !== this.castGen) return;
        const elem = ELEMENT_ORDER[i % ELEMENT_ORDER.length]!;
        const effect = this.skills.get(elem);
        if (!effect) return;
        const hand: HandSide = i % 2 === 0 ? 'left' : 'right';
        const aim = this.samplePlayerAim(camera);
        this.avatar.getHandWorldPosition(hand, this.tmpHandPos);
        effect.cast({
          casterId: 'player', hand, casterPos: this.player.position, handPos: this.tmpHandPos.clone(),
          aim, physics: this.physics, destruction: this.destruction, tuning: this.tuning,
          targets: this.getForgivingTargets(elem, 'player'),
          onImpact: (b, t, bl) => this.juice.triggerImpact(b, t, bl),
          onDamage: this.damageHandler,
          onSkyDarken: (dur) => this.juice.triggerSkyDarken(dur),
          onScreenFlash: (amt, kind) => this.juice.triggerScreenFlash(amt, kind),
          onSlowMo: (dur, scale) => this.juice.triggerSlowMo(dur, scale),
        });
      }, i * 180);
    }
  }

  getSkillCostAndCooldown(elem: ElementId): { cost: number; cd: number } {
    switch (elem) {
      case 'fire': return { cost: this.tuning.fireCost, cd: this.tuning.fireCooldown };
      case 'ice': return { cost: this.tuning.iceCost, cd: this.tuning.iceCooldown };
      case 'lightning': return { cost: this.tuning.lightningCost, cd: this.tuning.lightningCooldown };
      case 'wind': return { cost: this.tuning.windCost, cd: this.tuning.windCooldown };
      case 'earth': return { cost: this.tuning.earthCost, cd: this.tuning.earthCooldown };
      default: return { cost: 30, cd: 3.0 };
    }
  }

  /** 依技能體積為非施法者目標提供寬容受擊半徑（無吸附，僅擴大碰撞掃掠／範圍判定） */
  private getForgivingTargets(kind: CombatSkillKind, casterId: FighterId): readonly CombatTarget[] {
    const extra = SKILL_HIT_EXTRA_RADIUS[kind];
    if (extra <= 0) return this.targets;
    return this.targets.map((t) => {
      if (t.id === casterId) return t;
      return {
        id: t.id,
        get position() { return t.position; },
        get velocity() { return t.velocity; },
        get alive() { return t.alive; },
        radius: t.radius + extra,
        height: t.height + 0.25,
      };
    });
  }

  /** 純螢幕正中 400 m 射線瞄準（已移除 T5a3 瞄準吸附） */
  samplePlayerAim(camera: PerspectiveCamera): AimResult {
    return this.aim.sample(camera, AIM_MAX_DISTANCE, this.targets);
  }

  /** 每幀同步技能、普攻與準星資料到 UiState（供 UI agent 直接讀取） */
  syncUiState(uiState: UiState): void {
    uiState.aimTarget = this.lastAim.targetKind;
    uiState.aimDistance = this.lastAim.distance;
    uiState.setSelectedSkill(this.selectedSkillIndex);
    uiState.basicAttackFiring = this.basicAttack.isFiring;
    uiState.basicAttackSpread = this.basicAttack.crosshairSpread;
    uiState.energy = this.energy;
    uiState.energyMax = this.tuning.energyMax;
    for (let i = 0; i < ELEMENT_ORDER.length; i++) {
      const el = ELEMENT_ORDER[i]!;
      const { cost } = this.getSkillCostAndCooldown(el);
      uiState.updateSkillSlot(i, this.cooldowns[el], this.cooldownMax[el], cost, this.energy);
    }
  }

  /** 相容舊版 Hud.ts 之快照（左鍵普攻元素、右鍵所選技能與其冷卻） */
  getHudSnapshot(): SkillsHudSnapshot {
    const sel = this.selectedElement;
    return {
      energy: this.energy,
      energyMax: this.tuning.energyMax,
      left: { element: sel, cooldown: 0, cooldownMax: 0.22 },
      right: { element: sel, cooldown: this.cooldowns[sel], cooldownMax: this.cooldownMax[sel] },
      selectedIndex: this.selectedSkillIndex,
      selectedElement: sel,
      aimTarget: this.lastAim.targetKind,
      aimHit: this.lastAim.hit,
      aimLocked: this.lastAim.targetKind === 'enemy',
    };
  }

  private syncHandColors(): void {
    const m = ELEMENT_META[this.selectedElement];
    this.avatar.setHandElementColors(m.color, m.glowColor);
  }

  prepareWarmup(_camera: PerspectiveCamera): void {
    // 所有 00GameDevs 魔法特效已統一交由 VfxManager.prewarm() 預熱
  }

  reset(): void {
    this.castGen++;
    this.energy = this.tuning.energyMax;
    for (const el of ELEMENT_ORDER) this.cooldowns[el] = 0;
    this.basicAttack.reset();
    this.juice.reset();
    this.pipeline.resetImpactFrame();
    for (const s of this.skills.values()) s.reset();
    this.ultimate.reset();
    this.syncHandColors();
  }

  dispose(): void {
    this.castGen++;
    this.basicAttack.dispose();
    for (const s of this.skills.values()) s.dispose();
    this.ultimate.dispose();
  }
}
