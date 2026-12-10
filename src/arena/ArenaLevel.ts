import { Vector3, type Camera, type Scene } from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { QualityLevel } from '../render/Quality';
import { ArenaTerrain, BUILDING_SLOTS, type BuildingSlot } from './ArenaTerrain';
import { CloudSea } from './CloudSea';
import { applyDistantIslandsQuality } from './DistantIslands';
import { DestructionSystem } from './destruction/DestructionSystem';
import { ArenaGround } from './ground/ArenaGround';
import { sampleIslandHeight } from './islandGeo';
import { ArenaSetpieces } from './setpieces/ArenaSetpieces';
import type { TerrainDeformer } from './terrain/TerrainDeformer';
import type { TerrainDeformerStats, TerrainStampKind, TerrainStampResult } from './terrain/types';
import type { ArenaTuning } from './tuning';

/** 各類地形印記於 debugCrater 省略半徑／深度時之預設規格 */
const DEBUG_STAMP_DEFAULTS: Record<TerrainStampKind, { readonly radius: number; readonly depth: number }> = {
  crater: { radius: 6.0, depth: 2.5 },
  scorch: { radius: 3.6, depth: 0.3 },
  trench: { radius: 1.9, depth: 0.4 },
  fissure: { radius: 2.4, depth: 1.8 },
};

export type DebugCraterFn = (
  x?: number,
  z?: number,
  kind?: TerrainStampKind,
  radius?: number,
  depth?: number,
  dirX?: number,
  dirZ?: number,
  glassy?: boolean,
) => TerrainStampResult;

export interface ArenaDebugHandle {
  readonly debugCrater: DebugCraterFn;
  readonly resetTerrain: () => void;
  readonly getTerrainStats: () => TerrainDeformerStats;
  readonly deformer: TerrainDeformer;
}

interface GameDebugHost {
  debugCrater?: DebugCraterFn;
}

declare global {
  interface Window {
    __arenaDebug?: ArenaDebugHandle;
  }
}

/**
 * 浮空島競技場關卡容器：管理主浮空島、遠景小島、可破壞建築與夕陽雲海。
 */
export class ArenaLevel {
  readonly terrain: ArenaTerrain;
  readonly ground: ArenaGround;
  readonly setpieces: ArenaSetpieces;
  readonly cloudSea: CloudSea;
  readonly destruction: DestructionSystem;
  readonly playerStart: Vector3;
  readonly playerStartYaw: number;
  /** 對手法師出生點（浮空島石板走道遠端，面向主角） */
  readonly opponentStart: Vector3;
  /** 跌落高度門檻（低於此高度自動重生至島中央） */
  readonly fallRespawnY = -26;
  readonly buildingSlots: readonly BuildingSlot[] = BUILDING_SLOTS;
  private readonly debugEnabled: boolean;
  private attachedToGame = false;
  private readonly debugCraterFn: DebugCraterFn;
  private readonly tmpDebugPos = new Vector3();
  private readonly tmpDebugDir = new Vector3();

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
    this.setpieces = new ArenaSetpieces(sunDir, this.terrain.group);
    this.cloudSea = new CloudSea(tuning.clouds, sunDir);
    this.destruction = new DestructionSystem(physics, tuning.destruction);

    // 接線持久物理地形變形：破壞入口驅動印記，印記同步連動地磚、草地、環境道具與建築淘空倒塌
    this.destruction.setTerrainDeformer(this.terrain.deformer);
    // Gary 12-11：木箱／木桶／木欄／石燈籠加碰撞體（唔再穿模），任何爆破範圍掃到即打碎
    this.terrain.props.attachPhysics(physics);
    this.destruction.onExplode = (center, radius) => {
      this.terrain.props.breakNear(center, radius, (x, y, z, vx, vy, vz) => this.destruction.spawnWoodPropDebris(x, y, z, vx, vy, vz));
    };
    this.terrain.deformer.addListener((ev) => {
      this.ground.applyDeformation(
        ev,
        (x, y, z, sx, sy, sz, yaw, colorHex, vx, vy, vz) =>
          this.destruction.spawnFloorTileDebris(x, y, z, sx, sy, sz, yaw, colorHex, vx, vy, vz),
      );
      this.terrain.props.applyDeformation(
        ev,
        (x, y, z, vx, vy, vz) => this.destruction.spawnWoodPropDebris(x, y, z, vx, vy, vz),
      );
      this.destruction.applyTerrainUndercut(ev.center, ev.radius, ev.depth);
    });

    this.debugEnabled = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug');
    this.debugCraterFn = (
      x = 0,
      z = 2,
      kind: TerrainStampKind = 'crater',
      radius?: number,
      depth?: number,
      dirX = 0,
      dirZ = -1,
      glassy = false,
    ): TerrainStampResult => {
      const defaults = DEBUG_STAMP_DEFAULTS[kind];
      const finalR = radius ?? defaults.radius;
      const finalD = depth ?? defaults.depth;
      this.tmpDebugPos.set(x, sampleIslandHeight(x, z), z);
      this.tmpDebugDir.set(dirX, 0, dirZ);
      return this.terrain.deformer.stamp(kind, this.tmpDebugPos, finalR, finalD, this.tmpDebugDir, { glassy });
    };
    if (this.debugEnabled) {
      this.attachDebugHandles();
    }

    scene.add(this.terrain.group);
    scene.add(this.ground.group);
    scene.add(this.setpieces.group);
    scene.add(this.destruction.group);
    scene.add(this.cloudSea.group);
  }

  /** 在 ?debug 模式下暴露 debugCrater：若 window.__game 已存在則掛載其上，否則經由 window.__arenaDebug 提供 */
  private attachDebugHandles(): void {
    if (typeof window === 'undefined') return;
    const host = window.__game as unknown as GameDebugHost | undefined;
    if (host && typeof host === 'object') {
      host.debugCrater = this.debugCraterFn;
      this.attachedToGame = true;
    } else if (!window.__arenaDebug) {
      window.__arenaDebug = {
        debugCrater: this.debugCraterFn,
        resetTerrain: () => this.reset(),
        getTerrainStats: () => this.terrain.deformer.getStats(),
        deformer: this.terrain.deformer,
      };
    }
  }

  applyQuality(level: QualityLevel): void {
    this.terrain.applyQuality(level);
    this.ground.applyQuality(level);
    this.setpieces.applyQuality(level);
    this.destruction.setQuality(level);
    this.cloudSea.applyQuality(level);
    applyDistantIslandsQuality(level);
  }

  applyTuning(tuning: ArenaTuning, sunDir: Vector3): void {
    this.cloudSea.applyTuning(tuning.clouds);
    this.cloudSea.setSunDirection(sunDir);
    this.cloudSea.setFogColor(tuning.fog.color);
    this.terrain.setAtmosphere(sunDir, tuning.fog.color, tuning.fog.density);
    this.ground.setSunDirection(sunDir);
    this.setpieces.setAtmosphere(sunDir, tuning.fog.color, tuning.fog.density);
  }

  update(dt: number, elapsed: number, camera?: Camera, playerPos?: Vector3, bossPos?: Vector3): void {
    if (this.debugEnabled && !this.attachedToGame && typeof window !== 'undefined' && window.__game) {
      this.attachDebugHandles();
    }
    this.cloudSea.update(dt, camera);
    this.terrain.update(dt, elapsed, camera);
    this.ground.update(dt, camera, playerPos, bossPos);
    this.setpieces.update(dt);
    this.destruction.update(dt, camera);
  }

  reset(): void {
    // 先還原地形偏移與碰撞體，確保後續地磚、道具與建築以原始地形高度重置
    this.terrain.reset();
    this.ground.reset();
    this.destruction.reset();
  }

  dispose(): void {
    this.destruction.setTerrainDeformer(null);
    this.destruction.dispose();
    this.setpieces.dispose();
    this.ground.dispose();
    this.cloudSea.dispose();
    this.terrain.dispose();
  }
}
