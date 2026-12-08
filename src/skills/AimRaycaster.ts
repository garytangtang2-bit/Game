import { Vector3, type PerspectiveCamera } from 'three';
import { sampleIslandHeight } from '../arena/islandGeo';
import type { CombatTarget, FighterId } from '../gameplay/combat/types';
import { CollisionGroups } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { AimResult } from './types';

export interface AimAssistOptions {
  readonly casterId: FighterId;
  readonly casterPos: Vector3;
  readonly targets: readonly CombatTarget[];
  readonly enabled: boolean;
  readonly angleDeg: number;
  readonly maxAssistDist?: number;
  readonly leadSec?: number;
  readonly minGroundDist?: number;
}

/**
 * 畫面中心準星瞄準射線＋玩家技能瞄準輔助：
 * - 先由鏡頭中央向前發射 Rapier raycast 取得原始落點；
 * - 若啟用瞄準輔助且準星方向 ±angleDeg 錐形、30 m 內有存活敵方目標，
 *   自動將落點吸附至對手腳下（加上對手速度 × 0.3 秒預判）；
 * - 若無鎖定目標且非刻意低頭瞄準腳邊地面，則維持落點距施法者至少 8 m，避免炸到自己。
 */
export class AimRaycaster {
  private readonly origin = new Vector3();
  private readonly dir = new Vector3();
  private readonly point = new Vector3();
  private readonly flatDir = new Vector3(0, 0, -1);
  private readonly toTarget = new Vector3();
  private readonly segPt = new Vector3();

  constructor(private readonly physics: PhysicsWorld) {}

  /**
   * 由鏡頭中央向前射線求落點（最大距離 maxDist 公尺），可選擇套用玩家瞄準輔助與最小落距保護。
   */
  sample(
    camera: PerspectiveCamera,
    maxDist = 85,
    fallbackDist = 36,
    assist?: AimAssistOptions,
  ): AimResult {
    camera.getWorldPosition(this.origin);
    camera.getWorldDirection(this.dir);

    const ray = new this.physics.R.Ray(
      { x: this.origin.x, y: this.origin.y, z: this.origin.z },
      { x: this.dir.x, y: this.dir.y, z: this.dir.z },
    );
    const hit = this.physics.world.castRay(
      ray,
      maxDist,
      true,
      undefined,
      CollisionGroups.cameraQuery,
    );

    let distance = hit ? hit.timeOfImpact : fallbackDist;
    this.point.copy(this.origin).addScaledVector(this.dir, distance);

    this.flatDir.set(this.dir.x, 0, this.dir.z);
    if (this.flatDir.lengthSq() < 1e-4) this.flatDir.set(0, 0, -1);
    else this.flatDir.normalize();

    let locked = false;
    let lockedTargetId: FighterId | undefined;

    if (assist && assist.enabled && assist.angleDeg > 0 && assist.targets.length > 0) {
      const maxRange = assist.maxAssistDist ?? 30;
      const leadSec = assist.leadSec ?? 0.3;
      const minCos = Math.cos((assist.angleDeg * Math.PI) / 180);
      let bestTarget: CombatTarget | null = null;
      let bestDot = minCos;

      for (const t of assist.targets) {
        if (!t.alive || t.id === assist.casterId) continue;
        const cDx = t.position.x - assist.casterPos.x;
        const cDz = t.position.z - assist.casterPos.z;
        const casterDist = Math.hypot(cDx, cDz);
        if (casterDist > maxRange || casterDist < 0.5) continue;

        // 沿角色腳底到胸口高度取最貼近準星射線的夾角，避免過肩微俯角漏鎖
        let targetMaxDot = -1;
        for (let k = 0; k < 3; k++) {
          const yOff = k === 0 ? 0.12 : k === 1 ? t.height * 0.5 : t.height * 0.85;
          this.segPt.set(t.position.x, t.position.y + yOff, t.position.z);
          this.toTarget.subVectors(this.segPt, this.origin);
          const len = this.toTarget.length();
          if (len < 0.2) continue;
          const dot = this.toTarget.dot(this.dir) / len;
          if (dot > targetMaxDot) targetMaxDot = dot;
        }
        if (targetMaxDot >= bestDot) {
          bestDot = targetMaxDot;
          bestTarget = t;
        }
      }

      if (bestTarget) {
        // 吸附至對手腳下並加上 0.3 秒水平移動預判
        const predX = bestTarget.position.x + bestTarget.velocity.x * leadSec;
        const predZ = bestTarget.position.z + bestTarget.velocity.z * leadSec;
        const groundY = sampleIslandHeight(predX, predZ);
        this.point.set(predX, Math.max(groundY, bestTarget.position.y), predZ);
        this.flatDir.set(predX - assist.casterPos.x, 0, predZ - assist.casterPos.z);
        const flatLen = this.flatDir.length();
        if (flatLen > 1e-3) this.flatDir.divideScalar(flatLen);
        else this.flatDir.set(0, 0, -1);
        distance = this.origin.distanceTo(this.point);
        locked = true;
        lockedTargetId = bestTarget.id;
      }
    }

    // 未鎖定目標時保護最小落距（8 m）：除非鏡頭明確陡俯（俯角 > ~27°）指向近處地面
    if (!locked && assist) {
      const minDist = assist.minGroundDist ?? 8;
      const explicitNearGround = hit !== null && this.dir.y < -0.45;
      if (!explicitNearGround) {
        const dx = this.point.x - assist.casterPos.x;
        const dz = this.point.z - assist.casterPos.z;
        const horizDist = Math.hypot(dx, dz);
        if (horizDist < minDist) {
          const px = assist.casterPos.x + this.flatDir.x * minDist;
          const pz = assist.casterPos.z + this.flatDir.z * minDist;
          this.point.set(px, sampleIslandHeight(px, pz), pz);
          distance = this.origin.distanceTo(this.point);
        }
      }
    }

    return {
      point: this.point.clone(),
      direction: this.dir.clone(),
      flatDirection: this.flatDir.clone(),
      hit: locked || Boolean(hit),
      distance,
      locked,
      lockedTargetId,
    };
  }
}
