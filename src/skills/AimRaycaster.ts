import { Vector3, type PerspectiveCamera } from 'three';
import { CollisionGroups } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { AimResult } from './types';

/**
 * 畫面中心準星瞄準射線：從鏡頭發射 Rapier raycast，求取世界落點與水平推進方向。
 */
export class AimRaycaster {
  private readonly origin = new Vector3();
  private readonly dir = new Vector3();
  private readonly point = new Vector3();
  private readonly flatDir = new Vector3(0, 0, -1);

  constructor(private readonly physics: PhysicsWorld) {}

  /**
   * 由鏡頭中央向前射線求落點（最大距離 maxDist 公尺）。
   * 若未命中地形或建築，則取鏡頭前方預設距離作為落點。
   */
  sample(camera: PerspectiveCamera, maxDist = 85, fallbackDist = 36): AimResult {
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

    const distance = hit ? hit.timeOfImpact : fallbackDist;
    this.point.copy(this.origin).addScaledVector(this.dir, distance);

    this.flatDir.set(this.dir.x, 0, this.dir.z);
    if (this.flatDir.lengthSq() < 1e-4) this.flatDir.set(0, 0, -1);
    else this.flatDir.normalize();

    return {
      point: this.point.clone(),
      direction: this.dir.clone(),
      flatDirection: this.flatDir.clone(),
      hit: Boolean(hit),
      distance,
    };
  }
}
