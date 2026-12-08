import { type BufferGeometry, type Camera, Group, Mesh, type Vector3 } from 'three';
import { createIslandRockMaterials, type IslandRockMaterialBundle } from '../objects/IslandRockMaterial';
import { CollisionGroups } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { QualityLevel } from '../render/Quality';
import { DESTRUCTIBLE_FOOTPRINTS, SATELLITE_ISLANDS } from './destruction/arenaBuildings';
import { DistantIslands } from './DistantIslands';
import { buildIslandCliffGeometry, buildMainIslandGeometries, type IslandDetail } from './islandGeo';
import { IslandProps, type PropExclusion } from './IslandProps';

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
 * 浮空島競技場地形、分層懸崖岩體、00GameDevs 環境道具與遠景浮空島（含瀑布）。
 */
export class ArenaTerrain {
  readonly group = new Group();
  private readonly rockMaterials: IslandRockMaterialBundle;
  private readonly topGeometry: BufferGeometry;
  private readonly underMesh: Mesh;
  private readonly cliffGeos: Partial<Record<IslandDetail, BufferGeometry>> = {};
  private cliffDetail: IslandDetail = 'high';
  private readonly props: IslandProps;
  private readonly distant: DistantIslands;

  constructor(physics: PhysicsWorld, sunDir: Vector3) {
    this.group.name = 'arenaTerrain';

    // 1) 主浮空島（高細節頂面 + 多層懸崖岩底，搭配 onBeforeCompile 岩石與青苔材質）
    const { topGeometry, collisionGeometry, undersideGeometry } = buildMainIslandGeometries('high');
    this.topGeometry = topGeometry;
    this.cliffGeos.high = undersideGeometry;
    this.rockMaterials = createIslandRockMaterials(sunDir);

    const topMesh = new Mesh(topGeometry, this.rockMaterials.topMaterial);
    topMesh.receiveShadow = true;
    // 主島頂面只接收陰影，毋須向自身投射陰影（省 16k 陰影三角形）
    topMesh.castShadow = false;
    topMesh.name = 'islandTop';

    const underMesh = new Mesh(undersideGeometry, this.rockMaterials.cliffMaterial);
    // 浮空島底部懸崖位於地表之下，對競技場無可見陰影貢獻（省 ~36k 陰影三角形）
    underMesh.castShadow = false;
    underMesh.receiveShadow = true;
    underMesh.name = 'islandUnderside';
    this.underMesh = underMesh;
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

    // 3) 島上環境道具（稜角岩、風吹樹與灌木、花草、木箱桶柵欄、石燈與紅金旗柱；避開可破壞建築）
    const exclusions: PropExclusion[] = [
      { x: 0, z: 0, radius: 4.8 },
      ...DESTRUCTIBLE_FOOTPRINTS.map((f) => ({ x: f.x, z: f.z, radius: f.radius })),
    ];
    this.props = new IslandProps(exclusions);
    this.group.add(this.props.group);
    // 草地已移至 ground/PainterlyGrassField（由 ArenaLevel 的 ArenaGround 建立）

    // 4) 遠景浮空島群與流動瀑布
    this.distant = new DistantIslands(sunDir);
    this.group.add(this.distant.group);
  }

  /** 依畫質切換懸崖細分等級與實例化道具數量（草地畫質由 ArenaGround 處理） */
  applyQuality(level: QualityLevel): void {
    const target: IslandDetail = level === 'low' ? 'low' : 'high';
    if (target !== this.cliffDetail) {
      this.cliffDetail = target;
      let geo = this.cliffGeos[target];
      if (!geo) {
        geo = buildIslandCliffGeometry(target);
        this.cliffGeos[target] = geo;
      }
      this.underMesh.geometry = geo;
    }
    this.props.applyQuality(level);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    this.rockMaterials.setSunDirection(sunDir);
    this.props.setAtmosphere(sunDir, fogColor, fogDensity);
    this.distant.setAtmosphere(sunDir, fogColor, fogDensity);
  }

  update(dt: number, elapsed: number, camera?: Camera): void {
    this.rockMaterials.update(elapsed);
    this.props.update(dt, camera);
    this.distant.update(dt, elapsed);
  }

  dispose(): void {
    this.topGeometry.dispose();
    this.cliffGeos.high?.dispose();
    this.cliffGeos.low?.dispose();
    this.rockMaterials.dispose();
    this.props.dispose();
    this.distant.dispose();
  }
}
