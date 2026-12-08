import { Group, Vector3 } from 'three';
import type { DestructionSystem } from '../arena/destruction/DestructionSystem';
import { sampleIslandHeight } from '../arena/islandGeo';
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
const UP = new Vector3(0, 1, 0);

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
}

interface BoltSlot {
  active: boolean;
  casterId: FighterId;
  element: ElementId;
  pos: Vector3;
  dir: Vector3;
  traveled: number;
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
  private nextHand: HandSide = 'left';
  private fireCooldown = 0;
  private spread = 0;
  private firingNow = false;

  private readonly tmpHitPos = new Vector3();
  private readonly tmpHitNormal = new Vector3();
  private readonly tmpKb = new Vector3();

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

    const spec = BASIC_VFX_MAP[element];
    b.vfx = this.vfx.spawn(spec.id, {
      position: b.pos,
      direction: b.dir,
      travelSpeed: BASIC_BOLT_SPEED,
      color: spec.color,
      size: spec.size,
      groundY: sampleIslandHeight(aimPoint.x, aimPoint.z),
    });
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
    if (!holdingFire) this.firingNow = false;
    this.spread = Math.max(0, this.spread - dt / 0.2);

    const stepDist = BASIC_BOLT_SPEED * dt;
    if (stepDist <= 1e-5) return;

    for (let i = 0; i < MAX_BASIC_BOLTS; i++) {
      const b = this.pool[i]!;
      if (!b.active) continue;

      // 1) 檢查與敵方角色碰撞體之線段交點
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
          if (bossTarget) this.resolveEnemyHit(b, bossTarget, this.tmpHitPos, this.tmpHitNormal, onDamage, onHitFeedback);
          else this.deactivateBolt(b, this.tmpHitPos, this.tmpHitNormal);
        } else {
          let broken = 0;
          if (isBuilding) {
            broken = this.destruction.explode(this.tmpHitPos, BASIC_BUILD_RADIUS, 7.5, 0.32);
          }
          if (isBuilding) {
            onHitFeedback({
              hitPos: this.tmpHitPos.clone(), damage: 0, isEnemy: false,
              isBuilding: true, bricksBroken: broken, element: b.element,
            });
          }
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
    this.deactivateBolt(b, hitPos, normal);
  }

  private deactivateBolt(b: BoltSlot, hitPos?: Vector3, normal?: Vector3): void {
    b.active = false;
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
    this.nextHand = 'left';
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
  const hitT = Math.max(tMin, Math.min(ty0, ty1));
  if (hitT > Math.min(tMax, Math.max(ty0, ty1)) || hitT < 0 || hitT > maxLen) return null;
  return hitT;
}
