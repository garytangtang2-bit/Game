import { Group, Vector3 } from 'three';
import type { DestructionSystem } from '../arena/destruction/DestructionSystem';
import { sampleIslandHeight } from '../arena/islandGeo';
import { elementIndex, gameAudio } from '../audio';
import type { CastKind } from '../gameplay/character/AnimConfig';
import type { CombatTarget, DamageEvent, FighterId } from '../gameplay/combat/types';
import { CollisionGroups, Group as PhysicsGroup } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { VfxHandle, VfxId } from '../vfx/types';
import type { VfxManager } from '../vfx/VfxManager';
import type { ElementId, HandSide } from './types';

/** 普攻數值常數 */
export const BASIC_ATTACK_INTERVAL = 0.22;
export const BASIC_BOLT_SPEED = 70;
export const BASIC_ATTACK_DAMAGE = 60;
const MAX_BASIC_BOLTS = 40;
const BASIC_MAX_DISTANCE = 400;
const BASIC_BUILD_RADIUS = 0.9;
/** 普攻球體掃掠額外寬容半徑（m，完全不改彈道方向，無吸附） */
export const BASIC_HIT_EXTRA_RADIUS = 0.55;
/** 擦身而過火花觸發半徑（m） */
const BASIC_NEAR_MISS_RADIUS = 1.5;
/** 普攻 3 段連招接續窗口（秒，0.8 秒內再按接下一段，否則重頭） */
export const BASIC_COMBO_WINDOW = 0.8;
const BASIC_COMBO_KINDS: readonly CastKind[] = ['basic1', 'basic2', 'basic3'];

const UP = new Vector3(0, 1, 0);

/** 長按蓄力普攻每段數值（第 0 項＝普通普攻；1–3 段放手打出加強法彈） */
interface ChargeLevelSpec {
  /** 命中傷害 */
  readonly damage: number;
  /** 彈體特效尺寸倍率 */
  readonly sizeMul: number;
  /** 命中建築爆破半徑（m）與力度 */
  readonly buildRadius: number;
  readonly buildForce: number;
  /** 命中判定額外半徑（m） */
  readonly hitExtra: number;
  /** 擊退水平速度 */
  readonly knockback: number;
}
export const BASIC_CHARGE_LEVELS: readonly ChargeLevelSpec[] = [
  { damage: BASIC_ATTACK_DAMAGE, sizeMul: 1.0, buildRadius: BASIC_BUILD_RADIUS, buildForce: 7.5, hitExtra: 0, knockback: 2.2 },
  { damage: 130, sizeMul: 1.45, buildRadius: 1.5, buildForce: 9.0, hitExtra: 0.2, knockback: 4.0 },
  { damage: 210, sizeMul: 1.9, buildRadius: 2.2, buildForce: 11.0, hitExtra: 0.4, knockback: 6.0 },
  { damage: 340, sizeMul: 2.5, buildRadius: 3.0, buildForce: 13.0, hitExtra: 0.6, knockback: 9.0 },
];

/** 蓄力法彈命中時額外爆發特效（各元素一款，命中點放出） */
const CHARGED_IMPACT_VFX: Readonly<Record<ElementId, BasicVfxSpec>> = {
  fire: { id: 'presets/fire-explosion', color: '#ff7a2a', size: 1 },
  ice: { id: 'presets/ice-shatter', color: '#9eeaff', size: 1 },
  lightning: { id: 'presets/energy-burst', color: '#c890ff', size: 1 },
  wind: { id: 'presets/billowing-airburst', color: '#a8f7ff', size: 1 },
  earth: { id: 'presets/energy-burst', color: '#f29b38', size: 1 },
};

interface BasicVfxSpec {
  readonly id: VfxId;
  readonly color?: string;
  readonly size: number;
}

/** 各元素左鍵普攻對應的 00GameDevs 彈體特效（命中皆呼叫特效自帶 hit()） */
const BASIC_VFX_MAP: Readonly<Record<ElementId, BasicVfxSpec>> = {
  fire: { id: 'standalone/flame-magic-bolt', size: 0.48 },
  ice: { id: 'presets/ice-shard', color: '#7be3ff', size: 0.62 },
  lightning: { id: 'presets/plasma-bolt', color: '#b870ff', size: 0.62 },
  wind: { id: 'presets/spiral-gale', color: '#8ff5ff', size: 0.62 },
  earth: { id: 'presets/plasma-bolt', color: '#f29b38', size: 0.65 },
};

export interface BasicAttackHitInfo {
  readonly hitPos: Vector3;
  readonly damage: number;
  readonly isEnemy: boolean;
  readonly isBuilding: boolean;
  readonly bricksBroken: number;
  readonly element: ElementId;
  /** 蓄力段數（0＝普通普攻） */
  readonly power: number;
}

interface BoltSlot {
  active: boolean;
  casterId: FighterId;
  element: ElementId;
  pos: Vector3;
  dir: Vector3;
  traveled: number;
  nearMissTriggered: boolean;
  /** 蓄力段數（0＝普通普攻，1–3＝蓄力彈） */
  power: number;
  vfx: VfxHandle | null;
}

/**
 * 左鍵普通攻擊系統（物件池上限 40 發）：
 * - 按住左鍵每 0.22 秒左右手交替發射 00GameDevs 元素魔法彈，速度 70 m/s、最遠 400 m；
 * - 由施法手掌直飛準星命中點以修正視差；
 * - 命中敵人造成 60 傷害；命中建築觸發 explode(命中點, 半徑 0.9) 並呼叫彈體自帶 hit()。
 */
export class BasicAttackSystem {
  readonly group = new Group();
  private readonly pool: BoltSlot[] = [];
  private cursor = 0;
  private nextHand: HandSide = 'right';
  private comboIndex = 0;
  private comboWindowTimer = 0;
  private fireCooldown = 0;
  private spread = 0;
  private firingNow = false;

  private readonly tmpHitPos = new Vector3();
  private readonly tmpHitNormal = new Vector3();
  private readonly tmpKb = new Vector3();
  private readonly tmpNearPos = new Vector3();

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly destruction: DestructionSystem,
    private readonly vfx: VfxManager,
  ) {
    this.group.name = 'basicAttackSystem';
    for (let i = 0; i < MAX_BASIC_BOLTS; i++) {
      this.pool.push({
        active: false,
        casterId: 'player',
        element: 'fire',
        pos: new Vector3(),
        dir: new Vector3(0, 0, -1),
        traveled: 0,
        nearMissTriggered: false,
        power: 0,
        vfx: null,
      });
    }
  }

  get isFiring(): boolean { return this.firingNow; }
  get crosshairSpread(): number { return this.spread; }
  get activeCount(): number {
    let n = 0;
    for (const b of this.pool) if (b.active) n++;
    return n;
  }

  canFire(): boolean {
    return this.fireCooldown <= 0;
  }

  /** 檢視下一次普攻對應的 3 段連招動作 ID（不推進段數） */
  peekComboCastKind(): CastKind {
    const idx = this.comboWindowTimer > 0 ? this.comboIndex : 0;
    return BASIC_COMBO_KINDS[idx]!;
  }

  /** 推進 3 段普攻連招（0.8 秒內再按接下一段，逾時自動重回第 ① 段） */
  advanceComboCastKind(): CastKind {
    const idx = this.comboWindowTimer > 0 ? this.comboIndex : 0;
    const kind = BASIC_COMBO_KINDS[idx]!;
    this.comboIndex = (idx + 1) % BASIC_COMBO_KINDS.length;
    this.comboWindowTimer = BASIC_COMBO_WINDOW;
    this.nextHand = kind === 'basic2' ? 'left' : 'right';
    return kind;
  }

  fire(
    casterId: FighterId,
    handPos: Vector3,
    aimPoint: Vector3,
    element: ElementId,
    ignoreInterval = false,
    power = 0,
    /** 法陣齊射彈：收埋彈體自帶嘅起手漩渦（法陣本身已經係起手） */
    fromBarrage = false,
  ): HandSide | null {
    if (!ignoreInterval && this.fireCooldown > 0) return null;
    const hand = this.nextHand;
    this.nextHand = hand === 'left' ? 'right' : 'left';
    this.fireCooldown = BASIC_ATTACK_INTERVAL;
    this.spread = 1;
    this.firingNow = true;

    const b = this.pool[this.acquireSlot()]!;
    if (b.active && b.vfx) b.vfx.stop();
    b.active = true;
    b.casterId = casterId;
    b.element = element;
    b.pos.copy(handPos);
    b.dir.subVectors(aimPoint, handPos);
    if (b.dir.lengthSq() < 0.04) b.dir.set(0, 0, -1);
    else b.dir.normalize();
    b.traveled = 0;
    b.nearMissTriggered = false;
    b.power = Math.max(0, Math.min(3, Math.round(power)));

    const spec = BASIC_VFX_MAP[element];
    const lv = BASIC_CHARGE_LEVELS[b.power]!;
    b.vfx = this.vfx.spawn(spec.id, {
      position: b.pos,
      direction: b.dir,
      travelSpeed: BASIC_BOLT_SPEED,
      color: spec.color,
      size: spec.size * lv.sizeMul,
      groundY: sampleIslandHeight(aimPoint.x, aimPoint.z),
    });
    if (fromBarrage && b.vfx) {
      const hide = b.vfx.group.userData['hideLaunchPortal'] as ((h: boolean) => void) | undefined;
      hide?.(true);
    }
    gameAudio.play('basicCast', handPos, 1 + b.power * 0.25, elementIndex(element));
    return hand;
  }

  private acquireSlot(): number {
    for (let k = 0; k < MAX_BASIC_BOLTS; k++) {
      const idx = (this.cursor + k) % MAX_BASIC_BOLTS;
      if (!this.pool[idx]!.active) {
        this.cursor = (idx + 1) % MAX_BASIC_BOLTS;
        return idx;
      }
    }
    const idx = this.cursor;
    this.cursor = (idx + 1) % MAX_BASIC_BOLTS;
    return idx;
  }

  /** 每幀推進全部活躍魔法彈、執行射線與敵方膠囊段碰撞、觸發 00GameDevs 命中特效 */
  update(
    dt: number,
    holdingFire: boolean,
    targets: readonly CombatTarget[],
    onDamage: (ev: DamageEvent) => void,
    onHitFeedback: (info: BasicAttackHitInfo) => void,
  ): void {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.comboWindowTimer > 0) {
      this.comboWindowTimer = Math.max(0, this.comboWindowTimer - dt);
      if (this.comboWindowTimer === 0) this.comboIndex = 0;
    }
    if (!holdingFire) this.firingNow = false;
    this.spread = Math.max(0, this.spread - dt / 0.2);

    const stepDist = BASIC_BOLT_SPEED * dt;
    if (stepDist <= 1e-5) return;

    for (let i = 0; i < MAX_BASIC_BOLTS; i++) {
      const b = this.pool[i]!;
      if (!b.active) continue;

      // 1) 以球體掃掠（半徑 = 角色半徑 + 0.55 m）檢查敵方膠囊段命中，並同時量度擦邊火花
      let bestDist = stepDist + 0.001;
      let hitTarget: CombatTarget | null = null;
      let nearMissDistSq = Infinity;
      let nearMissT = 0;
      for (const t of targets) {
        if (!t.alive || t.id === b.casterId) continue;
        const sweep = sweepSegmentCapsule(
          b.pos, b.dir, stepDist, t.position,
          t.radius + BASIC_HIT_EXTRA_RADIUS + BASIC_CHARGE_LEVELS[b.power]!.hitExtra, t.height,
        );
        if (sweep.hit && sweep.along < bestDist) {
          bestDist = sweep.along;
          hitTarget = t;
        } else if (!b.nearMissTriggered && sweep.distSq <= BASIC_NEAR_MISS_RADIUS * BASIC_NEAR_MISS_RADIUS) {
          if (sweep.distSq < nearMissDistSq) {
            nearMissDistSq = sweep.distSq;
            nearMissT = sweep.along;
          }
        }
      }

      // 2) Rapier 射線查詢地形、建築磚塊與敵人碰撞體
      const ray = new this.physics.R.Ray(
        { x: b.pos.x, y: b.pos.y, z: b.pos.z },
        { x: b.dir.x, y: b.dir.y, z: b.dir.z },
      );
      const worldHit = this.physics.world.castRayAndGetNormal(
        ray,
        Math.min(stepDist, bestDist),
        true,
        this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS,
        CollisionGroups.aimQuery,
      );

      if (worldHit && worldHit.timeOfImpact <= bestDist) {
        const memberBits = worldHit.collider.collisionGroups() >>> 16;
        const isBoss = (memberBits & PhysicsGroup.BOSS) !== 0;
        // 場景道具（PROP）當建築處理：命中點 explode → DestructionSystem.onExplode 通知道具打碎
        const isBuilding = (memberBits & (PhysicsGroup.STRUCTURE | PhysicsGroup.PROP)) !== 0;
        this.tmpHitPos.copy(b.pos).addScaledVector(b.dir, worldHit.timeOfImpact);
        this.tmpHitNormal.set(worldHit.normal.x, worldHit.normal.y, worldHit.normal.z);
        if (this.tmpHitNormal.lengthSq() < 1e-4) this.tmpHitNormal.copy(UP);
        else this.tmpHitNormal.normalize();

        if (isBoss) {
          const bossTarget = targets.find((t) => t.alive && t.id !== b.casterId) ?? null;
          if (bossTarget) this.resolveEnemyHit(b, bossTarget, this.tmpHitPos, this.tmpHitNormal, onDamage, onHitFeedback);
          else this.deactivateBolt(b, this.tmpHitPos, this.tmpHitNormal);
        } else {
          let broken = 0;
          const lv = BASIC_CHARGE_LEVELS[b.power]!;
          if (isBuilding) {
            broken = this.destruction.explode(this.tmpHitPos, lv.buildRadius, lv.buildForce, 0.32);
          }
          if (isBuilding) {
            onHitFeedback({
              hitPos: this.tmpHitPos.clone(), damage: 0, isEnemy: false,
              isBuilding: true, bricksBroken: broken, element: b.element, power: b.power,
            });
          }
          this.spawnChargedImpact(b, this.tmpHitPos);
          this.deactivateBolt(b, this.tmpHitPos, this.tmpHitNormal);
        }
        continue;
      }

      if (hitTarget) {
        this.tmpHitPos.copy(b.pos).addScaledVector(b.dir, bestDist);
        this.tmpHitNormal.copy(b.dir).negate();
        this.resolveEnemyHit(b, hitTarget, this.tmpHitPos, this.tmpHitNormal, onDamage, onHitFeedback);
        continue;
      }

      // 擦身而過（≤ 1.5 m 未命中）時在最近點閃出小型火花提示玩家彈道接近
      if (!b.nearMissTriggered && nearMissDistSq <= BASIC_NEAR_MISS_RADIUS * BASIC_NEAR_MISS_RADIUS) {
        b.nearMissTriggered = true;
        this.tmpNearPos.copy(b.pos).addScaledVector(b.dir, nearMissT);
        this.vfx.spawn('presets/prism-parry', {
          position: this.tmpNearPos,
          size: 0.34,
          color: BASIC_VFX_MAP[b.element].color ?? '#ffbe66',
        });
      }

      b.pos.addScaledVector(b.dir, stepDist);
      b.traveled += stepDist;
      if (b.traveled >= BASIC_MAX_DISTANCE) {
        this.deactivateBolt(b);
      }
    }
  }

  private resolveEnemyHit(
    b: BoltSlot,
    target: CombatTarget,
    hitPos: Vector3,
    normal: Vector3,
    onDamage: (ev: DamageEvent) => void,
    onHitFeedback: (info: BasicAttackHitInfo) => void,
  ): void {
    const lv = BASIC_CHARGE_LEVELS[b.power]!;
    this.tmpKb.set(b.dir.x * lv.knockback, 0.8 + b.power * 0.6, b.dir.z * lv.knockback);
    onDamage({
      targetId: target.id,
      attackerId: b.casterId,
      amount: lv.damage,
      kind: b.element,
      isBasic: true,
      hitPos: hitPos.clone(),
      knockback: this.tmpKb.clone(),
      slowSec: 0,
    });
    onHitFeedback({
      hitPos: hitPos.clone(),
      damage: lv.damage,
      isEnemy: true,
      isBuilding: false,
      bricksBroken: 0,
      element: b.element,
      power: b.power,
    });
    this.spawnChargedImpact(b, hitPos);
    this.deactivateBolt(b, hitPos, normal);
  }

  /** 蓄力法彈命中：元素爆發＋（2 段起）地面衝擊波，尺寸隨段數放大 */
  private spawnChargedImpact(b: BoltSlot, hitPos: Vector3): void {
    if (b.power <= 0) return;
    const fx = CHARGED_IMPACT_VFX[b.element];
    this.vfx.spawn(fx.id, { position: hitPos, color: fx.color, size: 0.55 + 0.4 * b.power });
    if (b.power >= 2) {
      this.vfx.spawn('presets/shockwave', { position: hitPos, color: fx.color, size: 0.6 + 0.45 * b.power });
    }
  }

  private deactivateBolt(b: BoltSlot, hitPos?: Vector3, normal?: Vector3): void {
    b.active = false;
    if (hitPos) gameAudio.play('basicImpact', hitPos, 1 + b.power * 0.35, elementIndex(b.element));
    if (b.vfx) {
      if (hitPos && b.vfx.hit) b.vfx.hit(hitPos, normal);
      else b.vfx.stop();
      b.vfx = null;
    }
  }

  peekNextHand(): HandSide { return this.nextHand; }
  warmup(_anchor: Vector3): void {}

  reset(): void {
    this.fireCooldown = 0;
    this.spread = 0;
    this.firingNow = false;
    this.nextHand = 'right';
    this.comboIndex = 0;
    this.comboWindowTimer = 0;
    for (const b of this.pool) {
      b.active = false;
      if (b.vfx) {
        b.vfx.stop();
        b.vfx = null;
      }
    }
  }

  dispose(): void {
    this.reset();
  }
}

interface CapsuleSweepResult {
  readonly hit: boolean;
  readonly along: number;
  readonly distSq: number;
}

/**
 * 球體掃掠對垂直角色膠囊段之最近距離計算（0..maxLen）：
 * 彈體沿原方向直線前進，只放大受擊球體半徑以提升命中寬容度，不做任何彈道吸附。
 */
function sweepSegmentCapsule(
  origin: Vector3,
  dir: Vector3,
  maxLen: number,
  footPos: Vector3,
  hitRadius: number,
  height: number,
): CapsuleSweepResult {
  const y0 = footPos.y + 0.25;
  const y1 = footPos.y + Math.max(0.55, height - 0.15);
  const segX = footPos.x - origin.x;
  const segZ = footPos.z - origin.z;

  // 先求射線水平投影到目標中軸的最近參數 t
  const xzLenSq = dir.x * dir.x + dir.z * dir.z;
  let t = xzLenSq > 1e-6 ? (segX * dir.x + segZ * dir.z) / xzLenSq : 0;
  t = Math.max(0, Math.min(maxLen, t));

  // 再以目標垂直膠囊段 [y0, y1] 進行一次 3D 最近點修正
  const pyAtT = origin.y + dir.y * t;
  const clampedY = Math.max(y0, Math.min(y1, pyAtT));
  const dx = footPos.x - origin.x;
  const dy = clampedY - origin.y;
  const dz = footPos.z - origin.z;
  t = Math.max(0, Math.min(maxLen, dx * dir.x + dy * dir.y + dz * dir.z));

  const px = origin.x + dir.x * t;
  const py = origin.y + dir.y * t;
  const pz = origin.z + dir.z * t;
  const cy = Math.max(y0, Math.min(y1, py));
  const rx = px - footPos.x;
  const ry = py - cy;
  const rz = pz - footPos.z;
  const distSq = rx * rx + ry * ry + rz * rz;
  return { hit: distSq <= hitRadius * hitRadius, along: t, distSq };
}
