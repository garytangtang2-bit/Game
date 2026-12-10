import {
  type Camera, Group, HalfFloatType, MathUtils, type Object3D, type Scene, Vector3,
  type WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { gameAudio } from '../../audio';
import type { CombatSkillKind } from '../combat/types';
import { BossElementStatus } from './BossElementStatus';
import { BossHitReaction } from './BossHitReaction';
import type { DestructionSystem } from '../../arena/destruction/DestructionSystem';
import { islandEdgeRadius, sampleIslandHeight } from '../../arena/islandGeo';
import type { TerrainDeformer } from '../../arena/terrain/TerrainDeformer';
import { angleDelta, moveTowards } from '../../core/MathUtil';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { UiState } from '../../ui/UiState';
import type { BossVfx } from '../../vfx/BossVfx';
import type { VfxManager } from '../../vfx/VfxManager';
import { measureCharacterRenderStats, type CharacterRenderStats } from '../character/KayKitRig';
import type { DamageEvent } from '../combat/types';
import { OpponentGroundRing } from '../opponent/OpponentGroundRing';
import { BossAI, type BossAiDecision } from './BossAI';
import { BossAttacks, type BossAttackRuntimeContext } from './BossAttacks';
import { BossColliders } from './BossColliders';
import { BossDebrisPool } from './BossDebrisPool';
import { BossEffects } from './BossEffects';
import {
  createBossMaterials, RUNE_COLOR_ENRAGED, RUNE_COLOR_NORMAL, type BossMaterialSet,
} from './BossMaterials';
import { BasicBossPoseDriver } from './BossPoseDriver';
import { BossRig } from './BossRig';
import {
  BOSS_CONST, bossPhaseSpeedMul, type BossArmSide, type BossDebugAction, type BossEvents,
  type BossHitResult, type BossImpactKind, type BossPhase, type BossPoseDriver, type BossState,
} from './types';

/**
 * 巨型程序化古代石魔像 Boss（「古岩守衛」，企直約 15 m 高）：
 * - 全程序化多面體巨岩骨架＋古堡石紋與自發光熔金符文著色器（無任何外部下載模型）；
 * - 支援胸口核心弱點（傷害 ×2）、左右手臂獨立耐久破壞、30% 血量狂暴與全身崩塌死亡；
 * - 全部魔法／衝擊特效嚴格經由 `BossVfx`（00GameDevs Boss 專用特效組）觸發；
 * - 透過 `poseDriver`、`onStomp`、`onImpact`、`onStateChange` 供 T9c2 動畫 agent 擴充。
 */
/** 擊退減速率（1/s）：約 0.25 s 滑到停（9 → 0.25 s 內走完 90%） */
const KNOCK_DECAY = 9;

export class StoneGolemBoss implements BossEvents {
  readonly root = new Group();
  readonly materials: BossMaterialSet;
  readonly rig: BossRig;
  readonly colliders: BossColliders;
  readonly debris: BossDebrisPool;
  readonly effects = new BossEffects();
  readonly ai = new BossAI();
  readonly attacks: BossAttacks;
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  readonly radius: number = BOSS_CONST.bodyRadius;
  readonly height: number = BOSS_CONST.height;

  /** 姿勢驅動介面（T9c2 動畫 agent 可直接替換或調校） */
  poseDriver: BossPoseDriver = new BasicBossPoseDriver();
  onStomp: ((footPos: Vector3) => void) | null = null;
  onImpact: ((kind: BossImpactKind, pos: Vector3, radius: number) => void) | null = null;
  onStateChange: ((from: BossState, to: BossState) => void) | null = null;

  maxHp: number = BOSS_CONST.maxHp;
  hp: number = BOSS_CONST.maxHp;
  leftArmHp: number = BOSS_CONST.armMaxHp;
  rightArmHp: number = BOSS_CONST.armMaxHp;
  leftArmBroken = false;
  rightArmBroken = false;
  enraged = false;
  /** 目前階段（1：100–66%、2：66–33% 覺醒、3：33% 以下狂怒；enraged＝第三階段） */
  phase: BossPhase = 1;
  aiEnabled = false;
  yaw = 0;

  private readonly groundRing = new OpponentGroundRing(4.6, '#ff6e1a', '#ffd266');
  private readonly deathDropped: boolean[] = [];
  private readonly lastDecisionMove = new Vector3();
  private readonly tmpFootPos = new Vector3();
  private readonly tmpPlayerLocal = new Vector3();
  private readonly tmpCrushProbe = new Vector3();
  private readonly tmpImpactPos = new Vector3();

  private desiredYaw = 0;
  private yawRate = 0;
  private walkPhase = 0;
  private elapsed = 0;
  private hitFlashTimer = 0;
  private hitIntensity = 0;
  private minorHitTimer = 0;
  private weakPointFlashTimer = 0;
  private weakPointRecoilTimer = 0;
  /** GA1（Gary：打擊感好重要）：退半步幅度（弱點 1；技能重擊按傷害 0.55–1） */
  private recoilAmp = 1;
  /** 重擊擊退速度（m/s，水平，指數衰減）：Gemini 戰鬥研究——Boss 食重擊腳底完全唔郁，似打紙板 */
  private readonly knockVel = new Vector3();
  /** 命中方向後仰＋被打岩塊凹入（手感 T13a） */
  private readonly hitReaction = new BossHitReaction();
  /** 元素命中狀態（火焦痕、冰霜、雷紋、風紋、土塵、大招金光） */
  private readonly elementStatus: BossElementStatus;
  /** 今次命中閃光峰值（0..1） */
  private hitFlashPeak = 0.5;
  /** R6-1：今次閃光總長（秒）同距離上一下命中幾耐（連擊判斷） */
  private hitFlashDur = 0.22;
  private sinceLastHit = 9;
  private sparkTimer = 0;
  /** 崩塌石雨：死亡期間由 Boss 上方不斷跌落碎石 */
  private rockRainTimer = 0;
  private rockRainSeed = 0;
  private readonly tmpRainPos = new Vector3();
  private riseDustTimer = 0;
  private slowTimer = 0;
  private crushCheckTimer = 0;
  private enrageBlend = 0;
  private lastDecision: BossAiDecision | null = null;
  private readonly tmpSparkPos = new Vector3();

  constructor(
    physics: PhysicsWorld,
    sunDir: Vector3,
    private readonly bossVfx: BossVfx,
    _vfx: VfxManager,
    private readonly destruction: DestructionSystem,
    terrainDeformer: TerrainDeformer,
    startPos: Vector3,
    facePos: Vector3,
  ) {
    this.root.name = 'stoneGolemBoss';
    this.materials = createBossMaterials(sunDir);
    this.elementStatus = new BossElementStatus(this.materials.uniforms);
    this.rig = new BossRig(this.materials);
    this.colliders = new BossColliders(physics, this.rig);
    this.debris = new BossDebrisPool(physics, this.materials);
    this.debris.group.add(this.effects.group);
    this.attacks = new BossAttacks(this.rig, bossVfx, this.debris, destruction, terrainDeformer);

    this.root.add(this.rig.root, this.groundRing.group);
    for (let i = 0; i < this.rig.pieces.length; i++) this.deathDropped.push(false);
    this.reset(startPos, facePos, false);
  }

  /** 純程序化建模，無須異步載入外部模型 */
  async load(_renderer: WebGLRenderer): Promise<void> {}

  /** 舊版對戰展示相容介面（KeyartShot 呼叫時安全略過） */
  cast(_kind?: string): Promise<void> { return Promise.resolve(); }

  get alive(): boolean { return this.hp > 0; }
  get state(): BossState { return this.ai.state; }
  get worldDebrisGroup(): Group { return this.debris.group; }

  /** 重置 Boss 狀態；playRise=true 時於原地播放 2.6 秒破土組裝登場演出 */
  reset(startPos: Vector3, facePos: Vector3, playRise = true): void {
    this.attacks.cancel();
    // G14：重開時收起仲喺半空嘅熔岩能量球
    this.bossVfx.orbs.clear();
    this.debris.reset();
    this.effects.reset();
    this.hp = this.maxHp;
    this.leftArmHp = BOSS_CONST.armMaxHp;
    this.rightArmHp = BOSS_CONST.armMaxHp;
    this.leftArmBroken = false;
    this.rightArmBroken = false;
    this.enraged = false;
    this.phase = 1;
    this.enrageBlend = 0;
    this.hitFlashTimer = 0;
    this.hitIntensity = 0;
    this.elementStatus.reset();
    this.minorHitTimer = 0;
    this.weakPointFlashTimer = 0;
    this.weakPointRecoilTimer = 0;
    this.knockVel.set(0, 0, 0);
    this.hitReaction.reset();
    this.sparkTimer = 0;
    this.rockRainTimer = 0;
    this.riseDustTimer = 0;
    this.slowTimer = 0;
    this.walkPhase = 0;
    this.yawRate = 0;
    this.velocity.set(0, 0, 0);
    this.lastDecisionMove.set(0, 0, 0);
    this.deathDropped.fill(false);

    this.position.set(startPos.x, sampleIslandHeight(startPos.x, startPos.z), startPos.z);
    this.yaw = Math.atan2(-(facePos.x - startPos.x), -(facePos.z - startPos.z));
    this.desiredYaw = this.yaw;
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0);

    this.rig.restoreAllPieces();
    this.rig.setRiseAssembly(playRise ? 0 : 1);
    this.poseDriver.reset();
    this.ai.reset(playRise);
    this.lastDecision = null;
    this.colliders.setAllEnabled(true);
    this.colliders.snapFromRig();
    this.groundRing.reset();
    this.materials.uniforms.uRunePower.value = 1.0;
    this.materials.uniforms.uRuneColor.value.copy(RUNE_COLOR_NORMAL);
    this.materials.uniforms.uEnrageFactor.value = 0;
    this.materials.uniforms.uHitFlash.value = 0;
    this.materials.uniforms.uWeakPointFlash.value = 0;
    this.materials.uniforms.uDeathSweep.value = -2.0;
    this.materials.uniforms.uBossBaseY.value = this.position.y;

    if (playRise) {
      // 破土登場：黑暗光柱爆發＋塵土圈與碎石彈起
      // I3：唔再播黑暗光柱爆發（開場約 7 s 白色光柱遮住 Boss 同主角），只留塵土圈同碎石
      gameAudio.play('bossRise', this.position);
      this.debris.spawnBurst(this.position, 12, 6.5, 0.5, 1.15);
      this.effects.spawnDustRing(this.position, 14, 2.4, 5.2, 1.35);
      this.effects.spawnPebbles(this.position, 14, 5.8, 1.15);
    }
  }

  /** AI 決策與招式更新（每幀呼叫） */
  think(
    dt: number,
    playerPos: Vector3,
    playerAlive: boolean,
    onDamage: (ev: DamageEvent) => void,
  ): void {
    const playerGroundY = sampleIslandHeight(playerPos.x, playerPos.z);
    const prevState = this.ai.state;
    const dec = this.ai.step(
      dt, this.position, this.yaw, playerPos, playerGroundY,
      this.aiEnabled && this.alive && playerAlive,
      this.phase, this.leftArmBroken, this.rightArmBroken,
    );
    this.lastDecision = dec;
    this.desiredYaw = dec.desiredYaw;
    this.lastDecisionMove.copy(dec.moveDir);

    if (dec.state !== prevState) {
      this.onStateChange?.(prevState, dec.state);
    }

    const attackCtx: BossAttackRuntimeContext = {
      bossPos: this.position,
      bossYaw: this.yaw,
      playerPos,
      playerAlive,
      speedMul: bossPhaseSpeedMul(this.phase),
      activeArm: dec.activeArm,
      onDamage,
      onImpact: (kind, pos, radius) => {
        if (kind === 'smash') {
          this.effects.spawnDustRing(pos, 18, 2.2, 7.8, 1.55);
          this.effects.spawnPebbles(pos, 14, 7.2, 1.15);
        } else if (kind === 'throw') {
          // I3：投石落點通常就喺主角身上，以前 14 團 3 m 大塵飛 5 m 直接包住鏡頭（全畫面白）→ 細少啲、留喺落點
          this.effects.spawnDustRing(pos, 8, 1.2, 3.2, 0.6);
          this.effects.spawnPebbles(pos, 10, 6.4, 1.05);
        } else if (kind === 'sweep') {
          this.effects.spawnDustRing(pos, 12, 2.0, 6.0, 1.15);
        }
        this.onImpact?.(kind, pos, radius);
      },
    };
    if (dec.attackStarted && dec.attackKind) {
      this.attacks.begin(dec.attackKind, attackCtx);
    }
    this.attacks.update(dt, attackCtx);

    // 記錄玩家於 Boss 本地空間的位置供頭部凝視
    this.tmpPlayerLocal.copy(playerPos).sub(this.position);
    const cos = Math.cos(-this.yaw), sin = Math.sin(-this.yaw);
    const lx = this.tmpPlayerLocal.x * cos - this.tmpPlayerLocal.z * sin;
    const lz = this.tmpPlayerLocal.x * sin + this.tmpPlayerLocal.z * cos;
    this.tmpPlayerLocal.set(lx, playerPos.y - this.position.y, lz);
  }

  /** 物理固定步長更新：沉重移動、慣性轉身、遇建築直接撞碎防穿牆、同步多部位碰撞體 */
  fixedUpdate(dt: number): void {
    if (!this.alive) {
      this.velocity.set(0, 0, 0);
      return;
    }
    this.slowTimer = Math.max(0, this.slowTimer - dt);
    const slowMul = this.slowTimer > 0 ? 0.65 : 1.0;
    const enrageMul = bossPhaseSpeedMul(this.phase);

    // 1) 帶慣性轉身（攻擊後段與破土期間減緩轉動）
    const allowTurn = this.ai.state === 'walk' || this.ai.state === 'turn' || this.ai.state === 'idle'
      || (this.ai.state === 'beam' && this.ai.stateElapsed > BOSS_CONST.beamWindup * 0.5);
    const maxRate = BOSS_CONST.turnSpeed * enrageMul * slowMul * (this.ai.state === 'beam' ? 0.45 : 1.0);
    const delta = allowTurn ? angleDelta(this.yaw, this.desiredYaw) : 0;
    const targetRate = MathUtils.clamp(delta * 2.2, -maxRate, maxRate);
    this.yawRate = moveTowards(this.yawRate, targetRate, BOSS_CONST.turnAccel * dt);
    this.yaw += this.yawRate * dt;

    // 2) 沉重步行（2.2 m/s，狂暴 +25%）
    const isWalking = this.ai.state === 'walk' && this.lastDecisionMove.lengthSq() > 0.01;
    const moveSpeed = BOSS_CONST.walkSpeed * enrageMul * slowMul;
    const tvx = isWalking ? this.lastDecisionMove.x * moveSpeed : 0;
    const tvz = isWalking ? this.lastDecisionMove.z * moveSpeed : 0;
    this.velocity.x = moveTowards(this.velocity.x, tvx, 6.5 * dt);
    this.velocity.z = moveTowards(this.velocity.z, tvz, 6.5 * dt);

    // 擊退：疊加喺步行速度之上，按 KNOCK_DECAY 指數減速（總距離＝初速 ÷ KNOCK_DECAY）
    const kd = Math.exp(-KNOCK_DECAY * dt);
    let nx = this.position.x + (this.velocity.x + this.knockVel.x) * dt;
    let nz = this.position.z + (this.velocity.z + this.knockVel.z) * dt;
    this.knockVel.multiplyScalar(kd);
    // 保留於浮空島安全半徑內，不掉出懸崖
    const r = Math.hypot(nx, nz);
    const maxR = Math.max(8, islandEdgeRadius(Math.atan2(nz, nx)) - 4.4);
    if (r > maxR && r > 0.01) {
      nx *= maxR / r;
      nz *= maxR / r;
    }
    this.position.set(nx, sampleIslandHeight(nx, nz), nz);
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0);

    // 3) 防穿牆：身體撞上任何可破壞建築即直接撞爛
    this.crushCheckTimer -= dt;
    if (this.crushCheckTimer <= 0 && (Math.hypot(this.velocity.x, this.velocity.z) > 0.4 || this.ai.activeAttack !== null)) {
      this.crushCheckTimer = 0.22;
      this.tmpCrushProbe.set(
        this.position.x - Math.sin(this.yaw) * 2.6,
        this.position.y + 3.2,
        this.position.z - Math.cos(this.yaw) * 2.6,
      );
      if (this.destruction.hasStaticBrickInRadius(this.tmpCrushProbe, 4.4)) {
        this.destruction.explode(this.tmpCrushProbe, 4.8, 10.5, 0.35);
      }
    }

    this.colliders.syncFromRig();
  }

  /** 每幀視覺更新：骨架姿勢、符文著色器、死亡崩塌、腳下光環與碎片池 */
  update(dt: number): void {
    if (dt <= 0) return;
    this.elapsed += dt;
    this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    this.sinceLastHit += dt;
    this.elementStatus.update(dt, this.root);
    this.hitIntensity = Math.max(0, this.hitIntensity - dt * 2.5);
    this.minorHitTimer = Math.max(0, this.minorHitTimer - dt);
    this.weakPointFlashTimer = Math.max(0, this.weakPointFlashTimer - dt);
    this.weakPointRecoilTimer = Math.max(0, this.weakPointRecoilTimer - dt);
    this.hitReaction.update(dt);

    const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.ai.state === 'walk') {
      this.walkPhase += dt * Math.max(1.8, hSpeed * 1.15);
    }

    // 呼叫可替換之 BossPoseDriver 驅動骨架與重踏事件
    this.poseDriver.applyPose(
      this.rig,
      {
        state: this.ai.state,
        progress: this.lastDecision?.progress ?? 0,
        dt,
        elapsed: this.elapsed,
        walkPhase: this.walkPhase,
        enraged: this.enraged,
        turnDelta: this.lastDecision?.turnDelta ?? 0,
        hitIntensity: this.hitIntensity,
        minorHitWeight: Math.min(1, this.minorHitTimer / 0.16),
        weakPointRecoil: Math.sin(Math.min(1, this.weakPointRecoilTimer / 0.34) * Math.PI) * this.recoilAmp,
        flinchPitch: this.hitReaction.flinchPitch,
        flinchRoll: this.hitReaction.flinchRoll,
        punchPiece: this.hitReaction.punchPiece,
        punchOffset: this.hitReaction.punchOffset,
        leftArmBroken: this.leftArmBroken,
        rightArmBroken: this.rightArmBroken,
        activeArm: this.ai.activeArm,
        playerLocalPos: this.tmpPlayerLocal,
      },
      (footSide) => {
        this.rig.root.updateMatrixWorld(true);
        this.rig.getFootWorldPos(footSide, this.tmpFootPos);
        this.tmpFootPos.y = sampleIslandHeight(this.tmpFootPos.x, this.tmpFootPos.z) + 0.05;
        // 步踏塵土圈＋細碎石彈起（物件池，零額外配置，不共用玩家特效）
        this.effects.spawnDustRing(this.tmpFootPos, 10, 1.25, 4.0, 0.92);
        this.effects.spawnPebbles(this.tmpFootPos, 7, 4.2, 0.85);
        gameAudio.play('bossStomp', this.tmpFootPos, this.enraged ? 1 : 0.75);
        this.onStomp?.(this.tmpFootPos.clone());
      },
    );

    // 升起期間持續噴出地面塵土與碎石
    if (this.ai.state === 'rise') {
      this.riseDustTimer -= dt;
      if (this.riseDustTimer <= 0) {
        this.riseDustTimer = 0.28;
        this.effects.spawnDustRing(this.position, 8, 2.8, 4.2, 1.1);
        this.effects.spawnPebbles(this.position, 6, 4.8, 0.95);
      }
    }

    // 狂暴狀態：岩縫持續噴出火星（取胸口核心與肩部世界座標）
    if (this.enraged && this.alive) {
      this.sparkTimer -= dt;
      if (this.sparkTimer <= 0) {
        this.sparkTimer = 0.09;
        this.rig.getCoreWorldPos(this.tmpSparkPos);
        this.effects.spawnCreviceSparks(this.tmpSparkPos, 3, 4.6);
      }
    }

    // 死亡階段：符文由腳向頭逐段熄滅（uDeathSweep 0 -> 17.5 m），然後岩石逐塊鬆脫跌落成塵雲
    const u = this.materials.uniforms;
    u.uBossTime.value = this.elapsed;
    // 閃光強度按傷害（普攻約 0.36、重擊上限 0.65），避免每下都成隻變白剪影、睇唔到石面
    // R4-6（第 4 次評審：Boss 命中冇閃白）：閃光 0.14 → 0.22 s，命中後幾格都見到
    u.uHitFlash.value = this.hitFlashPeak * Math.min(1, this.hitFlashTimer / this.hitFlashDur);
    u.uWeakPointFlash.value = Math.min(1, this.weakPointFlashTimer / 0.22);
    u.uFistBoost.value = this.attacks.fistChargeBoost;
    u.uCoreCharge.value = this.attacks.coreChargeBoost;
    u.uBossBaseY.value = this.position.y;

    const blendTarget = this.phase === 3 ? 1 : this.phase === 2 ? 0.42 : 0;
    this.enrageBlend += (blendTarget - this.enrageBlend) * Math.min(1, dt * 4.5);
    u.uEnrageFactor.value = this.enrageBlend;
    u.uRuneColor.value.copy(RUNE_COLOR_NORMAL).lerp(RUNE_COLOR_ENRAGED, this.enrageBlend);

    if (!this.alive) {
      const dp = this.lastDecision?.progress ?? 1;
      u.uDeathSweep.value = Math.min(18.0, dp * 26.0);
      u.uRunePower.value = Math.max(0, 1 - Math.max(0, dp - 0.45) * 2.0);
      const dropped = this.rig.collapsePiecesByProgress(dp, this.deathDropped);
      for (const wp of dropped) {
        this.debris.spawnBurst(wp, 3, 6.2, 0.75, 1.45);
        this.effects.spawnDustRing(wp, 6, 0.9, 3.2, 1.25);
        this.effects.spawnPebbles(wp, 5, 4.5, 0.9);
      }
      // 崩塌石雨（進度 8–75%）：喺 Boss 周圍 2–8 m、頭頂 9–15 m 高度落石，跌落地面再彈開
      if (dp > 0.08 && dp < 0.75) {
        this.rockRainTimer -= dt;
        if (this.rockRainTimer <= 0) {
          this.rockRainTimer = 0.16;
          const s = ++this.rockRainSeed;
          const a = s * 2.399;
          const r = 2 + ((s * 37) % 13) / 13 * 6;
          this.tmpRainPos.set(
            this.position.x + Math.cos(a) * r,
            this.position.y + 9 + ((s * 53) % 11) / 11 * 6,
            this.position.z + Math.sin(a) * r,
          );
          this.debris.spawnBurst(this.tmpRainPos, 2, 1.4, 0.6, 1.3);
          this.effects.spawnPebbles(this.tmpRainPos, 4, 2.0, 0.7);
        }
      }
    } else {
      u.uDeathSweep.value = -2.0;
      u.uRunePower.value = 1.0;
    }

    this.groundRing.update(dt, this.attacks.telegraphProgress);
    this.debris.update(dt);
    this.effects.update(dt);
  }

  /**
   * 結算玩家對 Boss 的命中：
   * - 打中胸口發光核心：傷害 ×2（回傳 isWeakPoint=true 顯示「弱點」暴擊數字）；
   * - 打中左右手臂：扣除獨立手臂耐久，歸零時該臂崩落為動態岩石碎片並失去相關招式；
   * - HP ≤ 30% 進入狂暴（符文轉紅、速度 +25%、施放 dark-lightning）；
   * - HP 歸零進入死亡崩塌（施放 colorful-big-explosion）。
   */
  takeHit(rawAmount: number, hitPos: Vector3, slowSec = 0, kind: CombatSkillKind = 'fire'): BossHitResult {
    if (!this.alive || rawAmount <= 0) {
      return { part: 'chest', finalDamage: 0, isWeakPoint: false, armBroken: null, enragedNow: false, phaseNow: 0, killed: false };
    }
    const part = this.colliders.classifyHitPoint(hitPos);
    const isWeakPoint = part === 'core';
    const finalDamage = Math.round(rawAmount * (isWeakPoint ? BOSS_CONST.weakPointMultiplier : 1.0));

    this.hp = Math.max(0, this.hp - finalDamage);
    // R6-1（第 6 次評審：風系命中 Boss 成隻變青色半透明）：風刃 0.12 s 一下連斬，每下都重新閃 0.22 s、
    // 加上命中慢鏡拉長，成段連擊 Boss 都係淡青白 → 普通命中閃 0.14 s，600 以上重擊先保留 0.22 s
    const comboFollowUp = this.sinceLastHit < 0.35;
    this.sinceLastHit = 0;
    // R6-3（雷系 900 命中 Boss 被洗成白色）：重擊閃光 0.22 → 0.16 s
    this.hitFlashDur = finalDamage >= 600 ? 0.16 : 0.14;
    this.hitFlashTimer = this.hitFlashDur;
    this.hitIntensity = Math.min(1, finalDamage / 320);
    // 細傷害觸發局部岩石抖動；弱點命中觸發核心閃白與身體退半步
    this.minorHitTimer = 0.16;
    if (isWeakPoint) {
      this.weakPointFlashTimer = 0.24;
      this.weakPointRecoilTimer = 0.34;
      this.recoilAmp = 1;
    } else if (finalDamage >= 300) {
      // GA1：以前得弱點先會退半步屈膝，技能重擊 Boss 只係彈簧後仰少少、似冇食到力
      // → 300 以上都退，幅度跟傷害（300 ≈ 0.55、900 ≈ 0.85、≥ 1350 = 1）
      this.weakPointRecoilTimer = 0.34;
      this.recoilAmp = Math.min(1, 0.4 + finalDamage / 2200);
    }
    if (finalDamage >= 300) {
      // 擊退距離跟傷害：300 ≈ 0.35 m、900 ≈ 1.4 m、≥ 1400 = 2.4 m（大招 2600 封頂）
      const dist = MathUtils.clamp((finalDamage - 200) / 500, 0.35, 2.4);
      let kx = this.position.x - hitPos.x;
      let kz = this.position.z - hitPos.z;
      const kl = Math.hypot(kx, kz);
      if (kl < 0.5) {
        // 命中點喺正上方（例如大招劍由天插落）：向 Boss 背後退
        kx = Math.sin(this.yaw);
        kz = Math.cos(this.yaw);
      } else {
        kx /= kl;
        kz /= kl;
      }
      this.knockVel.x += kx * dist * KNOCK_DECAY;
      this.knockVel.z += kz * dist * KNOCK_DECAY;
      // 連擊疊加上限：最多等於一下 2.4 m 嘅初速
      const kmax = 2.4 * KNOCK_DECAY;
      const kv = Math.hypot(this.knockVel.x, this.knockVel.z);
      if (kv > kmax) this.knockVel.multiplyScalar(kmax / kv);
    }
    if (slowSec > 0) this.slowTimer = Math.max(this.slowTimer, slowSec * 0.65);
    // 手感：按命中方向推開上身、被打岩塊凹入；命中點噴碎石（重擊加塵環同大碎塊）
    this.hitReaction.onHit(this.rig, this.position, hitPos, finalDamage, isWeakPoint);
    this.elementStatus.onHit(kind, hitPos, this.root, finalDamage);
    // 命中停頓期間 update 唔行，閃光要喺命中嗰格直接寫入 uniform，定格嗰幾幀先睇到閃
    // 持續技能每跳（< 40）只輕輕閃：以前每 0.15 秒一跳都閃 0.3，旋風期間成隻 Boss 一直白晒
    // V2：技能級重擊（≥ 600）全身閃白更亮（0.9），命中嗰下一眼睇到
    this.hitFlashPeak = finalDamage < 40 ? 0.12
      : finalDamage >= 600 ? 0.6 : MathUtils.clamp(0.22 + finalDamage / 420, 0.3, 0.6);
    // R6-1：連擊跟手嗰幾下（距離上一下 < 0.35 s）只閃四成，第一下照樣睇到白閃
    if (comboFollowUp && finalDamage < 600) this.hitFlashPeak *= 0.4;
    // R7-2（第 7 次評審：大招命中 Boss 睇唔到受傷）：大招級（≥ 2000）全身閃純白 0.2 s，唔用元素色
    if (finalDamage >= 2000) {
      this.hitFlashPeak = 1.0;
      this.hitFlashDur = 0.2;
      this.hitFlashTimer = this.hitFlashDur;
      this.materials.uniforms.uHitTint.value.setRGB(1, 1, 1);
    }
    this.materials.uniforms.uHitFlash.value = this.hitFlashPeak;
    if (isWeakPoint) this.materials.uniforms.uWeakPointFlash.value = 1;
    const heavy = finalDamage >= 150 || isWeakPoint;
    const crushing = finalDamage >= 600;
    // R5-8（第 5 次評審：Boss 受擊冇肉眼反應）：石屑數量同大細加倍、大石塊 2 → 5／8，截圖都睇到噴石
    this.effects.spawnPebbles(hitPos, crushing ? 30 : heavy ? 18 : 8, crushing ? 8.5 : heavy ? 6.5 : 4.2, heavy ? 1.6 : 1.1);
    if (heavy) {
      this.effects.spawnDustRing(hitPos, 5, 0.4, 2.4, 0.8);
      this.debris.spawnBurst(hitPos, crushing ? 8 : 5, crushing ? 7.5 : 6.0, 0.7, crushing ? 1.5 : 1.2);
    }
    // 受擊石頭碎裂（弱點核心加符文共鳴鐘聲）
    gameAudio.play('bossHit', hitPos, Math.min(1, finalDamage / 300), isWeakPoint ? 1 : 0);

    // 檢查獨立手臂耐久
    let armBroken: BossArmSide | null = null;
    if (part === 'leftArm' && !this.leftArmBroken) {
      this.leftArmHp = Math.max(0, this.leftArmHp - finalDamage);
      if (this.leftArmHp === 0) armBroken = this.breakArm('left');
    } else if (part === 'rightArm' && !this.rightArmBroken) {
      this.rightArmHp = Math.max(0, this.rightArmHp - finalDamage);
      if (this.rightArmHp === 0) armBroken = this.breakArm('right');
    }

    let enragedNow = false;
    let phaseNow: 0 | 2 | 3 = 0;
    let killed = false;
    if (this.hp === 0) {
      killed = true;
      this.enterDeathState();
    } else if (this.phase < 3 && this.hp <= this.maxHp * BOSS_CONST.enrageRatio) {
      // 一下打穿兩條線（例如大招由 70% 打到 30%）直接入第三階段
      enragedNow = true;
      phaseNow = 3;
      this.enterPhase(3);
    } else if (this.phase < 2 && this.hp <= this.maxHp * BOSS_CONST.phase2Ratio) {
      phaseNow = 2;
      this.enterPhase(2);
    } else if (finalDamage >= 220 || isWeakPoint) {
      this.ai.triggerHitReact();
    }

    return { part, finalDamage, isWeakPoint, armBroken, enragedNow, phaseNow, killed };
  }

  private breakArm(side: BossArmSide): BossArmSide {
    if (side === 'left') this.leftArmBroken = true;
    else this.rightArmBroken = true;
    this.colliders.setArmEnabled(side, false);
    const rockPositions = this.rig.setArmIntact(side, false);
    for (const wp of rockPositions) {
      this.debris.spawnBurst(wp, 3, 7.2, 0.85, 1.5);
      this.effects.spawnDustRing(wp, 6, 0.8, 3.6, 1.15);
    }
    const center = rockPositions[0] ?? this.position;
    this.onImpact?.('armBreak', center, 4.0);
    gameAudio.play('bossArmBreak', center);
    // 若雙臂皆已摧毀且正施放手臂招式，立即中斷
    if (this.leftArmBroken && this.rightArmBroken && this.ai.activeAttack && this.ai.activeAttack !== 'beam') {
      this.attacks.cancel();
    }
    return side;
  }

  /** 轉階段：中斷招式、咆哮（共用狂暴咆哮動作）、衝擊波；第二階段符文轉橙、第三階段轉紅兼噴火星 */
  private enterPhase(phase: 2 | 3): void {
    this.phase = phase;
    this.enraged = phase === 3;
    this.attacks.cancel();
    const prev = this.ai.state;
    this.ai.enterEnrage();
    this.onStateChange?.(prev, 'enraged');
    // I3：狂暴雷暴縮細，唔好蓋過成個畫面
    this.bossVfx.enrage(this.position, phase === 3 ? 0.9 : 0.7);
    gameAudio.play('bossEnrage', this.position);
    this.onImpact?.('enrage', this.position, phase === 3 ? 9.0 : 7.0);
  }

  private enterDeathState(): void {
    this.attacks.cancel();
    this.colliders.setAllEnabled(false);
    this.groundRing.stop();
    const prev = this.ai.state;
    this.ai.enterDeath();
    this.onStateChange?.(prev, 'death');
    this.tmpImpactPos.copy(this.position).setY(this.position.y + 4.5);
    this.bossVfx.death(this.position, 2.0);
    gameAudio.play('bossDeath', this.tmpImpactPos);
    this.onImpact?.('death', this.tmpImpactPos, 12.0);
  }

  /** R5-6：主角技能落地噴實體碎石（共用 Boss 碎石池，唔會多編 shader） */
  spawnRubble(pos: Vector3, count: number, speed: number): void {
    this.debris.spawnBurst(pos, count, speed, 0.6, 1.4);
  }

  /** R5-3：主角開大招時中斷 Boss 招式（飛緊嘅石半空爆碎），Boss 回待機；能量球由 deflectables 一齊打碎 */
  interruptForUlt(): void {
    if (!this.alive) return;
    if (this.attacks.interruptForUlt()) {
      const prev = this.ai.state;
      this.ai.forceAction('idle', this.leftArmBroken, this.rightArmBroken, this.phase);
      if (this.ai.state !== prev) this.onStateChange?.(prev, this.ai.state);
    }
  }

  /** 除錯觸發指定 Boss 招式（供 window.__game.debugBoss 使用） */
  forceDebugAction(
    action: BossDebugAction,
    playerPos: Vector3,
    playerAlive: boolean,
    onDamage: (ev: DamageEvent) => void,
  ): boolean {
    if (!this.alive) return false;
    const prev = this.ai.state;
    this.attacks.cancel();
    const ok = this.ai.forceAction(action, this.leftArmBroken, this.rightArmBroken, this.phase);
    if (!ok) return false;
    if (this.ai.state !== prev) this.onStateChange?.(prev, this.ai.state);
    if (action !== 'idle') {
      // 立即對準玩家方便展示與截圖
      this.yaw = Math.atan2(-(playerPos.x - this.position.x), -(playerPos.z - this.position.z));
      this.desiredYaw = this.yaw;
      this.root.rotation.set(0, this.yaw, 0);
      this.attacks.begin(action, {
        bossPos: this.position,
        bossYaw: this.yaw,
        playerPos,
        playerAlive,
        speedMul: bossPhaseSpeedMul(this.phase),
        activeArm: this.ai.activeArm,
        onDamage,
        onImpact: (kind, pos, radius) => {
        if (kind === 'smash') {
          this.effects.spawnDustRing(pos, 18, 2.2, 7.8, 1.55);
          this.effects.spawnPebbles(pos, 14, 7.2, 1.15);
        } else if (kind === 'throw') {
          // I3：投石落點通常就喺主角身上，以前 14 團 3 m 大塵飛 5 m 直接包住鏡頭（全畫面白）→ 細少啲、留喺落點
          this.effects.spawnDustRing(pos, 8, 1.2, 3.2, 0.6);
          this.effects.spawnPebbles(pos, 10, 6.4, 1.05);
        } else if (kind === 'sweep') {
          this.effects.spawnDustRing(pos, 12, 2.0, 6.0, 1.15);
        }
        this.onImpact?.(kind, pos, radius);
      },
      });
    }
    return true;
  }

  /** 每幀同步 Boss 血量、狂暴、雙臂耐久、當前狀態與預警進度至 UiState */
  syncUiState(uiState: UiState): void {
    uiState.bossName = BOSS_CONST.name;
    uiState.bossHp = this.hp;
    uiState.bossMaxHp = this.maxHp;
    uiState.bossAlive = this.alive;
    uiState.bossEnraged = this.enraged;
    uiState.bossLeftArmHp = this.leftArmHp;
    uiState.bossLeftArmMaxHp = BOSS_CONST.armMaxHp;
    uiState.bossLeftArmBroken = this.leftArmBroken;
    uiState.bossRightArmHp = this.rightArmHp;
    uiState.bossRightArmMaxHp = BOSS_CONST.armMaxHp;
    uiState.bossRightArmBroken = this.rightArmBroken;
    uiState.bossState = this.ai.state;
    uiState.bossAttackKind = this.ai.activeAttack ?? 'none';
    uiState.bossTelegraphProgress = this.attacks.telegraphProgress;
  }

  getCoreWorldPos(out: Vector3): Vector3 {
    this.rig.root.updateMatrixWorld(true);
    return this.rig.getCoreWorldPos(out);
  }

  /**
   * 開局預熱 Boss 全部材質（含平時藏於胸口護岩內的 bossCoreCrystal、bossEffectsPool 三組粒子與碎片池）
   * 及對應陰影 depth program：強制可見並於 16×16 暫存目標渲染一幀後完整還原。
   */
  prewarm(renderer: WebGLRenderer, camera: Camera, scene: Scene): void {
    const savedVis: [Object3D, boolean][] = [];
    const savedCull: [Object3D, boolean][] = [];
    const camDir = new Vector3();
    camera.getWorldDirection(camDir);
    const frontPos = new Vector3().setFromMatrixPosition(camera.matrixWorld).addScaledVector(camDir, 8);

    const markSubtree = (root: Object3D): void => {
      root.traverse((obj) => {
        if (!obj.visible) {
          savedVis.push([obj, false]);
          obj.visible = true;
        }
        if (obj.frustumCulled) {
          savedCull.push([obj, true]);
          obj.frustumCulled = false;
        }
      });
    };

    const scratch = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    try {
      this.debris.setWarmupVisible(true, frontPos);
      this.effects.setWarmupVisible(true, frontPos);
      markSubtree(this.root);
      markSubtree(this.debris.group);
      this.root.updateMatrixWorld(true);
      this.debris.group.updateMatrixWorld(true);

      renderer.xr.enabled = false;
      renderer.autoClear = true;
      renderer.shadowMap.autoUpdate = true;
      renderer.shadowMap.needsUpdate = true;
      renderer.setRenderTarget(scratch);
      renderer.compile(this.root, camera, scene);
      renderer.compile(this.debris.group, camera, scene);
      renderer.render(scene, camera);
    } finally {
      for (const [obj, cull] of savedCull) obj.frustumCulled = cull;
      for (const [obj, vis] of savedVis) obj.visible = vis;
      this.debris.setWarmupVisible(false);
      this.effects.setWarmupVisible(false);
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      renderer.xr.enabled = prevXr;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      scratch.dispose();
    }
  }

  getRenderStats(): CharacterRenderStats {
    return measureCharacterRenderStats(this.root);
  }

  dispose(): void {
    this.attacks.cancel();
    this.colliders.dispose();
    this.debris.dispose();
    this.effects.dispose();
    this.groundRing.dispose();
    this.rig.dispose();
    this.materials.dispose();
    this.root.clear();
  }
}
