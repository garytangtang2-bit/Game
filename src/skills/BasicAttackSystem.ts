import { Group, Vector3 } from 'three';
import type { DestructionSystem } from '../arena/destruction/DestructionSystem';
import type { CombatTarget, DamageEvent, FighterId } from '../gameplay/combat/types';
import { CollisionGroups, Group as PhysicsGroup } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { BasicAttackVisuals, MAX_BASIC_BOLTS } from './BasicAttackVisuals';
import type { ElementId, HandSide } from './types';
import type { SparkParticlePool } from './VfxPools';

/** 普攻數值常數 */
export const BASIC_ATTACK_INTERVAL = 0.22;
export const BASIC_BOLT_SPEED = 70;
export const BASIC_ATTACK_DAMAGE = 60;
const BASIC_MAX_DISTANCE = 400;
const BASIC_BUILD_RADIUS = 0.9;
const UP = new Vector3(0, 1, 0);

export interface BasicAttackHitInfo {
  readonly hitPos: Vector3;
  readonly damage: number;
  readonly isEnemy: boolean;
  readonly isBuilding: boolean;
  readonly bricksBroken: number;
  readonly element: ElementId;
}

interface BoltSlot {
  active: boolean;
  casterId: FighterId;
  element: ElementId;
  pos: Vector3;
  dir: Vector3;
  traveled: number;
  age: number;
}

/**
 * 左鍵普通攻擊系統（物件池上限 40 發）：
 * - 按住左鍵每 0.22 秒左右手交替發射元素魔法彈，速度 70 m/s、最遠 400 m；
 * - 由施法手掌直飛準星命中點以修正視差；
 * - 命中敵人造成 60 傷害；命中建築觸發 explode(命中點, 半徑 0.9) 崩落一細角。
 */
export class BasicAttackSystem {
  readonly group = new Group();
  readonly visuals: BasicAttackVisuals;
  private readonly pool: BoltSlot[] = [];
  private cursor = 0;
  private nextHand: HandSide = 'left';
  private fireCooldown = 0;
  private spread = 0;
  private firingNow = false;

  private readonly tmpNext = new Vector3();
  private readonly tmpHitPos = new Vector3();
  private readonly tmpHitNormal = new Vector3();
  private readonly tmpKb = new Vector3();

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly destruction: DestructionSystem,
    sparks: SparkParticlePool,
  ) {
    this.group.name = 'basicAttackSystem';
    this.visuals = new BasicAttackVisuals(sparks);
    this.group.add(this.visuals.group);

    for (let i = 0; i < MAX_BASIC_BOLTS; i++) {
      this.pool.push({
        active: false,
        casterId: 'player',
        element: 'fire',
        pos: new Vector3(),
        dir: new Vector3(0, 0, -1),
        traveled: 0,
        age: 0,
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

  /** 查詢目前是否已冷卻完畢（可供連發與 debugFire 呼叫） */
  canFire(): boolean {
    return this.fireCooldown <= 0;
  }

  /** 發射一發普攻魔法彈，回傳本次施法使用的手側（供手光與動作同步） */
  fire(
    casterId: FighterId,
    handPos: Vector3,
    aimPoint: Vector3,
    element: ElementId,
    ignoreInterval = false,
  ): HandSide | null {
    if (!ignoreInterval && this.fireCooldown > 0) return null;
    const hand = this.nextHand;
    this.nextHand = hand === 'left' ? 'right' : 'left';
    this.fireCooldown = BASIC_ATTACK_INTERVAL;
    this.spread = 1;
    this.firingNow = true;

    const idx = this.acquireSlot();
    const b = this.pool[idx]!;
    b.active = true;
    b.casterId = casterId;
    b.element = element;
    b.pos.copy(handPos);
    b.dir.subVectors(aimPoint, handPos);
    if (b.dir.lengthSq() < 0.04) b.dir.set(0, 0, -1);
    else b.dir.normalize();
    b.traveled = 0;
    b.age = 0;

    this.visuals.onBoltSpawn(idx, b.pos, b.dir, element);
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

  /** 每幀推進全部活躍魔法彈、執行射線與敵方膠囊段碰撞、更新外觀池 */
  update(
    dt: number,
    holdingFire: boolean,
    targets: readonly CombatTarget[],
    onDamage: (ev: DamageEvent) => void,
    onHitFeedback: (info: BasicAttackHitInfo) => void,
  ): void {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (!holdingFire) this.firingNow = false;
    // 停手後 0.2 秒內將準星擴散權重平滑收斂歸零
    this.spread = Math.max(0, this.spread - dt / 0.2);

    const stepDist = BASIC_BOLT_SPEED * dt;
    for (let i = 0; i < MAX_BASIC_BOLTS; i++) {
      const b = this.pool[i]!;
      if (!b.active) continue;
      b.age += dt;
      if (stepDist <= 1e-5) {
        this.visuals.syncBolt(i, true, b.pos, b.dir, b.age);
        continue;
      }

      // 1) 檢查與敵方角色碰撞體之線段交點（避免高速 70 m/s 穿透移動目標）
      let bestDist = stepDist + 0.001;
      let hitTarget: CombatTarget | null = null;
      for (const t of targets) {
        if (!t.alive || t.id === b.casterId) continue;
        const d = intersectSegmentCylinder(b.pos, b.dir, stepDist, t.position, t.radius + 0.16, t.height + 0.12);
        if (d !== null && d < bestDist) {
          bestDist = d;
          hitTarget = t;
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
        const isBuilding = (memberBits & PhysicsGroup.STRUCTURE) !== 0;
        this.tmpHitPos.copy(b.pos).addScaledVector(b.dir, worldHit.timeOfImpact);
        this.tmpHitNormal.set(worldHit.normal.x, worldHit.normal.y, worldHit.normal.z);
        if (this.tmpHitNormal.lengthSq() < 1e-4) this.tmpHitNormal.copy(UP);
        else this.tmpHitNormal.normalize();

        if (isBoss) {
          const bossTarget = targets.find((t) => t.alive && t.id !== b.casterId) ?? null;
          if (bossTarget) this.resolveEnemyHit(i, b, bossTarget, this.tmpHitPos, this.tmpHitNormal, onDamage, onHitFeedback);
          else this.deactivateBolt(i, b);
        } else {
          let broken = 0;
          if (isBuilding) {
            broken = this.destruction.explode(this.tmpHitPos, BASIC_BUILD_RADIUS, 7.5, 0.32);
          }
          this.visuals.onBoltHit(this.tmpHitPos, this.tmpHitNormal, b.element, false, isBuilding);
          if (isBuilding) {
            onHitFeedback({
              hitPos: this.tmpHitPos.clone(), damage: 0, isEnemy: false,
              isBuilding: true, bricksBroken: broken, element: b.element,
            });
          }
          this.deactivateBolt(i, b);
        }
        continue;
      }

      if (hitTarget) {
        this.tmpHitPos.copy(b.pos).addScaledVector(b.dir, bestDist);
        this.tmpHitNormal.copy(b.dir).negate();
        this.resolveEnemyHit(i, b, hitTarget, this.tmpHitPos, this.tmpHitNormal, onDamage, onHitFeedback);
        continue;
      }

      this.tmpNext.copy(b.pos).addScaledVector(b.dir, stepDist);
      b.pos.copy(this.tmpNext);
      b.traveled += stepDist;
      if (b.traveled >= BASIC_MAX_DISTANCE) {
        this.deactivateBolt(i, b);
      } else {
        this.visuals.syncBolt(i, true, b.pos, b.dir, b.age);
      }
    }

    this.visuals.update(dt);
  }

  private resolveEnemyHit(
    slotIndex: number,
    b: BoltSlot,
    target: CombatTarget,
    hitPos: Vector3,
    normal: Vector3,
    onDamage: (ev: DamageEvent) => void,
    onHitFeedback: (info: BasicAttackHitInfo) => void,
  ): void {
    this.visuals.onBoltHit(hitPos, normal, b.element, true, false);
    this.tmpKb.set(b.dir.x * 2.2, 0.8, b.dir.z * 2.2);
    onDamage({
      targetId: target.id,
      attackerId: b.casterId,
      amount: BASIC_ATTACK_DAMAGE,
      kind: b.element,
      isBasic: true,
      hitPos: hitPos.clone(),
      knockback: this.tmpKb.clone(),
      slowSec: 0,
    });
    onHitFeedback({
      hitPos: hitPos.clone(),
      damage: BASIC_ATTACK_DAMAGE,
      isEnemy: true,
      isBuilding: false,
      bricksBroken: 0,
      element: b.element,
    });
    this.deactivateBolt(slotIndex, b);
  }

  private deactivateBolt(slotIndex: number, b: BoltSlot): void {
    b.active = false;
    this.visuals.syncBolt(slotIndex, false, b.pos, b.dir, 0);
  }

  peekNextHand(): HandSide { return this.nextHand; }
  warmup(anchor: Vector3): void { this.visuals.warmup(anchor); }

  reset(): void {
    this.fireCooldown = 0;
    this.spread = 0;
    this.firingNow = false;
    this.nextHand = 'left';
    for (const b of this.pool) b.active = false;
    this.visuals.reset();
  }

  dispose(): void {
    this.visuals.dispose();
  }
}

/** 線段與垂直角色膠囊／圓柱求最近交點距離（0..maxLen） */
function intersectSegmentCylinder(
  origin: Vector3,
  dir: Vector3,
  maxLen: number,
  footPos: Vector3,
  radius: number,
  height: number,
): number | null {
  const ox = origin.x - footPos.x;
  const oz = origin.z - footPos.z;
  const a = dir.x * dir.x + dir.z * dir.z;
  const b = 2 * (ox * dir.x + oz * dir.z);
  const c = ox * ox + oz * oz - radius * radius;

  let tMin = 0;
  let tMax = maxLen;
  if (a < 1e-6) {
    if (c > 0) return null;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    tMin = Math.max(tMin, (-b - sq) / (2 * a));
    tMax = Math.min(tMax, (-b + sq) / (2 * a));
    if (tMin > tMax) return null;
  }

  const y0 = footPos.y;
  const y1 = footPos.y + height;
  if (Math.abs(dir.y) < 1e-6) {
    if (origin.y < y0 || origin.y > y1) return null;
    return tMin;
  }
  const ty0 = (y0 - origin.y) / dir.y;
  const ty1 = (y1 - origin.y) / dir.y;
  const tYMin = Math.min(ty0, ty1);
  const tYMax = Math.max(ty0, ty1);
  const hitT = Math.max(tMin, tYMin);
  if (hitT > Math.min(tMax, tYMax) || hitT < 0 || hitT > maxLen) return null;
  return hitT;
}
