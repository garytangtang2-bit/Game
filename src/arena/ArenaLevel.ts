import { Vector3, type Camera, type Scene } from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { QualityLevel } from '../render/Quality';
import { ArenaTerrain, BUILDING_SLOTS, type BuildingSlot } from './ArenaTerrain';
import { CloudSea } from './CloudSea';
import { applyDistantIslandsQuality } from './DistantIslands';
import { DestructionSystem } from './destruction/DestructionSystem';
import { ArenaGround } from './ground/ArenaGround';
import { sampleIslandHeight } from './islandGeo';
import type { ArenaTuning } from './tuning';

/**
 * 浮空島競技場關卡容器：管理主浮空島、遠景小島、可破壞建築與夕陽雲海。
 */
export class ArenaLevel {
  readonly terrain: ArenaTerrain;
  readonly ground: ArenaGround;
  readonly cloudSea: CloudSea;
  readonly destruction: DestructionSystem;
  readonly playerStart: Vector3;
  readonly playerStartYaw: number;
  /** 對手法師出生點（浮空島石板走道遠端，面向主角） */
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
    // 主角站於高架窄身石板走道南側，對手開局相距約 15 m（配合 AI 12–20 m 戰鬥區間與大招構圖比例）
    this.playerStart = new Vector3(-0.6, sampleIslandHeight(-0.6, 9.5) + 0.05, 9.5);
    this.opponentStart = new Vector3(1.2, sampleIslandHeight(1.2, -5.4), -5.4);
    this.playerStartYaw = Math.atan2(
      -(this.opponentStart.x - this.playerStart.x),
      -(this.opponentStart.z - this.playerStart.z),
    );
    this.terrain = new ArenaTerrain(physics, sunDir);
    this.ground = new ArenaGround(this.terrain.group);
    this.cloudSea = new CloudSea(tuning.clouds, sunDir);
    this.destruction = new DestructionSystem(physics, tuning.destruction);
    scene.add(this.terrain.group);
    scene.add(this.ground.group);
    scene.add(this.destruction.group);
    scene.add(this.cloudSea.group);
  }

  applyQuality(level: QualityLevel): void {
    this.terrain.applyQuality(level);
    this.ground.applyQuality(level);
    this.destruction.setQuality(level);
    this.cloudSea.applyQuality(level);
    applyDistantIslandsQuality(level);
  }

  applyTuning(tuning: ArenaTuning, sunDir: Vector3): void {
    this.cloudSea.applyTuning(tuning.clouds);
    this.cloudSea.setSunDirection(sunDir);
    this.cloudSea.setFogColor(tuning.fog.color);
    this.terrain.setAtmosphere(sunDir, tuning.fog.color, tuning.fog.density);
  }

  update(dt: number, elapsed: number, camera?: Camera): void {
    this.cloudSea.update(dt, camera);
    this.terrain.update(dt, elapsed, camera);
    this.ground.update(dt, camera);
    this.destruction.update(dt, camera);
  }

  reset(): void {
    this.destruction.reset();
  }

  dispose(): void {
    this.destruction.dispose();
    this.ground.dispose();
    this.cloudSea.dispose();
    this.terrain.dispose();
  }
}
