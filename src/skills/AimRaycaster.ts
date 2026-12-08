import { Vector3, type PerspectiveCamera } from 'three';
import type { CombatTarget } from '../gameplay/combat/types';
import { CollisionGroups, Group } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { AimTargetKind } from '../ui/UiState';
import type { AimResult } from './types';

/** 準星最大瞄準距離（m）；未命中任何物體時取此處為目標點 */
export const AIM_MAX_DISTANCE = 400;
/** 準星偵測敵人變紅回饋之視覺寬容半徑增量（m，僅影響準星提示，絕不改彈道落點） */
const ENEMY_AIM_INDICATOR_EXTRA = 0.34;

/**
 * 螢幕中心準星瞄準射線（純第三人稱射擊瞄準，已移除 T5a3 瞄準吸附）：
 * - 由鏡頭經螢幕正中發射 Rapier 射線，命中第一個物體：地形、建築磚塊、敵人碰撞體；
 * - 最遠 400 m；未命中則取射線前方 400 m 處；
 * - 回傳精準落點、表面法線與目標類型（供準星變紅回饋與投射物視差修正）。
 */
export class AimRaycaster {
  private readonly origin = new Vector3();
  private readonly dir = new Vector3();
  private readonly point = new Vector3();
  private readonly normal = new Vector3(0, 1, 0);
  private readonly flatDir = new Vector3(0, 0, -1);

  constructor(private readonly physics: PhysicsWorld) {}

  sample(
    camera: PerspectiveCamera,
    maxDist = AIM_MAX_DISTANCE,
    targets?: readonly CombatTarget[],
  ): AimResult {
    camera.getWorldPosition(this.origin);
    camera.getWorldDirection(this.dir);
    this.dir.normalize();

    const ray = new this.physics.R.Ray(
      { x: this.origin.x, y: this.origin.y, z: this.origin.z },
      { x: this.dir.x, y: this.dir.y, z: this.dir.z },
    );
    const hit = this.physics.world.castRayAndGetNormal(
      ray,
      maxDist,
      true,
      this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS,
      CollisionGroups.aimQuery,
    );

    let targetKind: AimTargetKind = 'none';
    let distance = maxDist;

    if (hit) {
      distance = hit.timeOfImpact;
      this.point.copy(this.origin).addScaledVector(this.dir, distance);
      this.normal.set(hit.normal.x, hit.normal.y, hit.normal.z);
      if (this.normal.lengthSq() < 1e-4) this.normal.set(0, 1, 0);
      else this.normal.normalize();

      const memberBits = hit.collider.collisionGroups() >>> 16;
      if ((memberBits & Group.BOSS) !== 0) targetKind = 'enemy';
      else if ((memberBits & Group.STRUCTURE) !== 0) targetKind = 'building';
      else if ((memberBits & Group.ENV) !== 0) targetKind = 'terrain';
    } else {
      this.point.copy(this.origin).addScaledVector(this.dir, maxDist);
      this.normal.set(0, 1, 0);
    }

    // 若物理射線未直接擦中細膠囊，但在未受遮擋距離內掠過敵人輪廓，仍讓準星轉紅提示（不改變落點 point）
    if (targetKind !== 'enemy' && targets) {
      for (const t of targets) {
        if (!t.alive || t.id === 'player') continue;
        const hitAlong = rayNearVerticalCapsule(
          this.origin, this.dir, Math.min(distance, maxDist),
          t.position, t.radius + ENEMY_AIM_INDICATOR_EXTRA, t.height + 0.25,
        );
        if (hitAlong !== null) {
          targetKind = 'enemy';
          break;
        }
      }
    }

    this.flatDir.set(this.dir.x, 0, this.dir.z);
    if (this.flatDir.lengthSq() < 1e-4) this.flatDir.set(0, 0, -1);
    else this.flatDir.normalize();

    return {
      point: this.point.clone(),
      normal: this.normal.clone(),
      direction: this.dir.clone(),
      flatDirection: this.flatDir.clone(),
      hit: Boolean(hit),
      distance,
      targetKind,
      locked: targetKind === 'enemy',
    };
  }
}

/** 檢查準星射線在 maxDist 內是否穿過目標膠囊輪廓（僅用於準星變紅，不改變瞄準點） */
function rayNearVerticalCapsule(
  origin: Vector3,
  dir: Vector3,
  maxDist: number,
  footPos: Vector3,
  radius: number,
  height: number,
): number | null {
  const y0 = footPos.y + 0.15;
  const y1 = footPos.y + Math.max(0.55, height);
  const dx = footPos.x - origin.x;
  const dz = footPos.z - origin.z;
  const xzLenSq = dir.x * dir.x + dir.z * dir.z;
  let t = xzLenSq > 1e-6 ? (dx * dir.x + dz * dir.z) / xzLenSq : 0;
  if (t < 0 || t > maxDist) return null;
  const pyAtT = origin.y + dir.y * t;
  const cy = Math.max(y0, Math.min(y1, pyAtT));
  t = Math.max(0, Math.min(maxDist, dx * dir.x + (cy - origin.y) * dir.y + dz * dir.z));
  const px = origin.x + dir.x * t;
  const py = origin.y + dir.y * t;
  const pz = origin.z + dir.z * t;
  const c2 = Math.max(y0, Math.min(y1, py));
  const distSq = (px - footPos.x) ** 2 + (py - c2) ** 2 + (pz - footPos.z) ** 2;
  return distSq <= radius * radius ? t : null;
}
