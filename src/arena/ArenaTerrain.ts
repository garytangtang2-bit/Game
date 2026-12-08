import { Group, Mesh, MeshStandardMaterial, type Vector3 } from 'three';
import { CollisionGroups } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { QualityLevel } from '../render/Quality';
import { DESTRUCTIBLE_FOOTPRINTS, SATELLITE_ISLANDS } from './destruction/arenaBuildings';
import { DistantIslands } from './DistantIslands';
import { GrassField } from './GrassField';
import { buildMainIslandGeometries } from './islandGeo';
import { buildIslandProps, type PropExclusion } from './IslandProps';

/** T2 建築位置預留規格（塔／城牆） */
export interface BuildingSlot {
  readonly id: string;
  readonly kind: 'tower' | 'wall';
  readonly x: number;
  readonly z: number;
  readonly size: readonly [number, number, number];
  readonly yaw: number;
}

/** 島上 5 個建築佔位（T2 會替換為可破壞磚塔與城牆） */
export const BUILDING_SLOTS: readonly BuildingSlot[] = [
  { id: 'north-tower', kind: 'tower', x: 0, z: -32, size: [7.5, 11, 7.5], yaw: 0 },
  { id: 'east-wall', kind: 'wall', x: 31, z: -4, size: [3.6, 6.5, 14], yaw: 0.12 },
  { id: 'west-wall', kind: 'wall', x: -31, z: -4, size: [3.6, 6.5, 14], yaw: -0.12 },
  { id: 'se-tower', kind: 'tower', x: 24, z: 25, size: [6, 8.5, 6], yaw: 0.4 },
  { id: 'sw-tower', kind: 'tower', x: -24, z: 25, size: [6, 8.5, 6], yaw: -0.4 },
];

/**
 * 浮空島競技場地形、環境道具、風吹草叢、中性灰石建築佔位與遠景浮空島（含瀑布）。
 */
export class ArenaTerrain {
  readonly group = new Group();
  private readonly distant: DistantIslands;
  private readonly grass: GrassField;

  constructor(physics: PhysicsWorld, sunDir: Vector3) {
    this.group.name = 'arenaTerrain';

    // 1) 主浮空島（高細節頂面 + 多層懸崖岩底）
    const { topGeometry, collisionGeometry, undersideGeometry } = buildMainIslandGeometries();
    const islandMat = new MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.9,
      metalness: 0.03,
    });
    const topMesh = new Mesh(topGeometry, islandMat);
    topMesh.receiveShadow = true;
    topMesh.castShadow = true;
    topMesh.name = 'islandTop';

    const underMesh = new Mesh(undersideGeometry, islandMat);
    underMesh.castShadow = true;
    underMesh.receiveShadow = true;
    underMesh.name = 'islandUnderside';
    this.group.add(topMesh, underMesh);

    // 2) Rapier 靜態三角網格碰撞（使用輕量頂面幾何，兼顧精度與效能）
    const posAttr = collisionGeometry.getAttribute('position');
    const idxAttr = collisionGeometry.getIndex();
    if (posAttr && idxAttr) {
      const vertices = new Float32Array(posAttr.array as ArrayLike<number>);
      const indices = new Uint32Array(idxAttr.array as ArrayLike<number>);
      const body = physics.world.createRigidBody(physics.R.RigidBodyDesc.fixed());
      physics.world.createCollider(
        physics.R.ColliderDesc.trimesh(vertices, indices).setCollisionGroups(CollisionGroups.env),
        body,
      );
    }
    collisionGeometry.dispose();

    // 2b) 3 座拱橋連接的衛星浮空島頂面靜態圓柱碰撞體（讓玩家可經拱橋上島對戰）
    for (const sat of SATELLITE_ISLANDS) {
      const sBody = physics.world.createRigidBody(
        physics.R.RigidBodyDesc.fixed().setTranslation(sat.x, sat.topY - 1.2, sat.z),
      );
      physics.world.createCollider(
        physics.R.ColliderDesc.cylinder(1.2, sat.radius * 0.96).setCollisionGroups(CollisionGroups.env),
        sBody,
      );
    }

    // 3) 島上環境道具（窄身石板走道、碎石、樹、灌木、花叢）與風吹草叢（避開可破壞建築）
    const exclusions: PropExclusion[] = [
      { x: 0, z: 0, radius: 4.8 },
      ...DESTRUCTIBLE_FOOTPRINTS.map((f) => ({ x: f.x, z: f.z, radius: f.radius })),
    ];
    this.group.add(buildIslandProps(exclusions));
    this.grass = new GrassField(exclusions, sunDir);
    this.group.add(this.grass.mesh);

    // 4) 遠景浮空島群與流動瀑布
    this.distant = new DistantIslands(sunDir);
    this.group.add(this.distant.group);
  }

  applyQuality(level: QualityLevel): void {
    this.grass.applyQuality(level);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    this.grass.setAtmosphere(sunDir, fogColor, fogDensity);
    this.distant.setAtmosphere(sunDir, fogColor, fogDensity);
  }

  update(dt: number, elapsed: number): void {
    this.grass.update(dt);
    this.distant.update(dt, elapsed);
  }

  dispose(): void {
    this.grass.dispose();
    this.distant.dispose();
  }
}
