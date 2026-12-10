import type { Collider, KinematicCharacterController, RigidBody } from '@dimforge/rapier3d-compat';
import { curvedStonePathFactor } from '../../arena/ground/GroundPathField';
import { islandEdgeRadius, sampleIslandHeight } from '../../arena/islandGeo';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';

/** 角色碰撞膠囊尺寸（半徑 0.42 m、半柱高 0.48 m、總高 1.80 m），完整包覆 1.75 m 寫實主角、兜帽、肩披與法杖 */
export const CHAR_CAPSULE_RADIUS = 0.42;
export const CHAR_CAPSULE_HALF_HEIGHT = 0.48;
export const CHAR_CAPSULE_TOTAL_HEIGHT = CHAR_CAPSULE_HALF_HEIGHT * 2 + CHAR_CAPSULE_RADIUS * 2;

/** Rapier 角色控制器防穿模參數（較大 skin offset 與合理台階高度，避免壓入磚角或卡上基石） */
export const CHAR_CONTROLLER_OFFSET = 0.06;
export const CHAR_AUTOSTEP_HEIGHT = 0.32;
export const CHAR_AUTOSTEP_MIN_WIDTH = 0.30;
export const CHAR_SNAP_GROUND_DIST = 0.24;
export const CHAR_MAX_SLOPE_RAD = (46 * Math.PI) / 180;
export const CHAR_MIN_SLOPE_SLIDE_RAD = (54 * Math.PI) / 180;

/** 角色間最小水平中心距（雙半徑 0.84 m + 0.06 m 緩衝 = 0.90 m），防止貼身重疊穿模 */
export const CHAR_MIN_SEPARATION = CHAR_CAPSULE_RADIUS * 2 + 0.06;
export const CHAR_SEPARATION_HEIGHT_BAND = 1.80;

/** 計算石板走道表層相對地形函數的平滑墊高（對應 PlazaSlabs 視覺厚度的平均頂面，避免腳陷入石板） */
export function samplePathSlabLift(x: number, z: number): number {
  // GR2c：石板已改跟新版彎路鋪，腳底墊高跟住用 curvedStonePathFactor
  const pf = curvedStonePathFactor(x, z);
  if (pf <= 0.28) return 0;
  const t = Math.min(1, Math.max(0, (pf - 0.28) / 0.24));
  const smooth = t * t * (3 - 2 * t);
  return smooth * 0.072;
}

/** 估算主浮空島視覺地表高度（含窄身石板走道表面厚度） */
export function sampleVisualGroundY(x: number, z: number): number {
  return sampleIslandHeight(x, z) + samplePathSlabLift(x, z);
}

/** 檢查某點是否位於主浮空島安全內緣範圍內 */
export function isInsideMainIslandSurface(x: number, z: number, margin = 1.6): boolean {
  const r = Math.hypot(x, z);
  return r < islandEdgeRadius(Math.atan2(z, x)) - margin;
}

/** 統一設定角色 Rapier 控制器參數，確保主角、對手與日後 Boss 具備一致防穿模行為 */
export function configureCharacterController(cc: KinematicCharacterController, mass = 55): void {
  cc.enableAutostep(CHAR_AUTOSTEP_HEIGHT, CHAR_AUTOSTEP_MIN_WIDTH, false);
  cc.enableSnapToGround(CHAR_SNAP_GROUND_DIST);
  cc.setMaxSlopeClimbAngle(CHAR_MAX_SLOPE_RAD);
  cc.setMinSlopeSlideAngle(CHAR_MIN_SLOPE_SLIDE_RAD);
  cc.setApplyImpulsesToDynamicBodies(true);
  cc.setCharacterMass(mass);
  cc.setUp({ x: 0, y: 1, z: 0 });
}

export interface SeparableCharacter {
  readonly body: RigidBody;
  readonly collider: Collider;
  readonly controller: KinematicCharacterController;
  readonly alive: boolean;
  readonly velocity: { x: number; z: number };
}

/**
 * 角色對角色安全分離：
 * 以 Rapier 控制器針對建築與環境計算實際可推開位移，絕不會把任一方硬推進牆內；
 * 若一方頂牆，剩餘分離量會自動轉移給另一方，並消除相向速度避免抖動穿模。
 */
export function resolveCharacterPairSeparation(
  physics: PhysicsWorld,
  a: SeparableCharacter,
  b: SeparableCharacter,
  minDist = CHAR_MIN_SEPARATION,
): number {
  if (!a.alive || !b.alive) return 0;
  const pa = a.body.translation();
  const pb = b.body.translation();
  if (Math.abs(pa.y - pb.y) > CHAR_SEPARATION_HEIGHT_BAND) return 0;

  let dx = pa.x - pb.x;
  let dz = pa.z - pb.z;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minDist * minDist) return 0;

  let dist = Math.sqrt(distSq);
  if (dist < 1e-4) {
    dx = 1;
    dz = 0;
    dist = 1;
  }
  const nx = dx / dist;
  const nz = dz / dist;
  const overlap = minDist - dist;
  const halfPush = overlap * 0.52;
  const flags = physics.R.QueryFilterFlags.EXCLUDE_SENSORS;

  // 先嘗試各退一半，受牆面阻擋時記錄實際位移量
  a.controller.disableSnapToGround();
  a.controller.computeColliderMovement(a.collider, { x: nx * halfPush, y: 0, z: nz * halfPush }, flags, CollisionGroups.solidEnvQuery);
  const mvA = a.controller.computedMovement();
  const gotA = mvA.x * nx + mvA.z * nz;

  b.controller.disableSnapToGround();
  b.controller.computeColliderMovement(b.collider, { x: -nx * halfPush, y: 0, z: -nz * halfPush }, flags, CollisionGroups.solidEnvQuery);
  const mvB = b.controller.computedMovement();
  const gotB = -(mvB.x * nx + mvB.z * nz);

  let ax = pa.x + mvA.x;
  let az = pa.z + mvA.z;
  let bx = pb.x + mvB.x;
  let bz = pb.z + mvB.z;

  // 若其中一方緊貼建築無法後退，將剩餘推力補推至可移動的一方
  const remain = overlap - (gotA + gotB);
  if (remain > 0.002) {
    if (gotA > gotB) {
      a.controller.computeColliderMovement(a.collider, { x: nx * remain, y: 0, z: nz * remain }, flags, CollisionGroups.solidEnvQuery);
      const extraA = a.controller.computedMovement();
      ax += extraA.x;
      az += extraA.z;
    } else {
      b.controller.computeColliderMovement(b.collider, { x: -nx * remain, y: 0, z: -nz * remain }, flags, CollisionGroups.solidEnvQuery);
      const extraB = b.controller.computedMovement();
      bx += extraB.x;
      bz += extraB.z;
    }
  }

  a.body.setTranslation({ x: ax, y: pa.y, z: az }, true);
  a.body.setNextKinematicTranslation({ x: ax, y: pa.y, z: az });
  b.body.setTranslation({ x: bx, y: pb.y, z: bz }, true);
  b.body.setNextKinematicTranslation({ x: bx, y: pb.y, z: bz });

  // 消除彼此相向的水平速度分量，防止下一幀繼續互頂
  const vDotA = a.velocity.x * nx + a.velocity.z * nz;
  if (vDotA < 0) {
    a.velocity.x -= nx * vDotA;
    a.velocity.z -= nz * vDotA;
  }
  const vDotB = b.velocity.x * nx + b.velocity.z * nz;
  if (vDotB > 0) {
    b.velocity.x -= nx * vDotB;
    b.velocity.z -= nz * vDotB;
  }
  return overlap;
}
