import { Vector3, type Scene } from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { QualityLevel } from '../render/Quality';
import { ArenaTerrain, BUILDING_SLOTS, type BuildingSlot } from './ArenaTerrain';
import { CloudSea } from './CloudSea';
import { sampleIslandHeight } from './islandGeo';
import type { ArenaTuning } from './tuning';

/**
 * 浮空島競技場關卡容器：管理主浮空島、遠景小島、建築佔位與夕陽雲海。
 */
export class ArenaLevel {
  readonly terrain: ArenaTerrain;
  readonly cloudSea: CloudSea;
  readonly playerStart: Vector3;
  readonly playerStartYaw = 0;
  /** 對手法師出生點（浮空島另一側，面向主角） */
  readonly opponentStart: Vector3;
  /** 跌落高度門檻（低於此高度自動重生至島中央） */
  readonly fallRespawnY = -26;
  readonly buildingSlots: readonly BuildingSlot[] = BUILDING_SLOTS;

  constructor(
    scene: Scene,
    physics: PhysicsWorld,
    tuning: ArenaTuning,
    sunDir: Vector3,
  ) {
    this.playerStart = new Vector3(0, sampleIslandHeight(0, 6) + 0.05, 6);
    this.opponentStart = new Vector3(0, sampleIslandHeight(0, -14), -14);
    this.terrain = new ArenaTerrain(physics, sunDir);
    this.cloudSea = new CloudSea(tuning.clouds, sunDir);
    scene.add(this.terrain.group);
    scene.add(this.cloudSea.group);
  }

  applyQuality(level: QualityLevel): void {
    this.terrain.applyQuality(level);
  }

  applyTuning(tuning: ArenaTuning, sunDir: Vector3): void {
    this.cloudSea.applyTuning(tuning.clouds);
    this.cloudSea.setSunDirection(sunDir);
    this.terrain.setAtmosphere(sunDir, tuning.fog.color, tuning.fog.density);
  }

  update(dt: number, elapsed: number): void {
    this.cloudSea.update(dt);
    this.terrain.update(dt, elapsed);
  }

  reset(): void {
    // T2 加入可破壞建築後於此重建建築
  }

  dispose(): void {
    this.cloudSea.dispose();
    this.terrain.dispose();
  }
}
