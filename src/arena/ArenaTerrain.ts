import { type BufferGeometry, type Camera, Group, Mesh, type Vector3 } from 'three';
import { createIslandRockMaterials, type IslandRockMaterialBundle } from '../objects/IslandRockMaterial';
import { CollisionGroups } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { QualityLevel } from '../render/Quality';
import { DESTRUCTIBLE_FOOTPRINTS, SATELLITE_ISLANDS } from './destruction/arenaBuildings';
import { DistantIslands } from './DistantIslands';
import { buildIslandCliffGeometry, buildIslandTopGeometry, buildMainIslandGeometries, type IslandDetail } from './islandGeo';
import { IslandProps, type PropExclusion } from './IslandProps';
import { TerrainDeformer } from './terrain/TerrainDeformer';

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
  /** 主浮空島持久地形變形系統（公開供 ArenaLevel 接線與 ?debug 測試） */
  readonly deformer: TerrainDeformer;
  private readonly rockMaterials: IslandRockMaterialBundle;
  private readonly topMesh: Mesh;
  private readonly topGeos: Partial<Record<IslandDetail, BufferGeometry>> = {};
  private readonly underMesh: Mesh;
  private readonly cliffGeos: Partial<Record<IslandDetail, BufferGeometry>> = {};
  private cliffDetail: IslandDetail = 'high';
  readonly props: IslandProps;
  private readonly distant: DistantIslands;

  constructor(physics: PhysicsWorld, sunDir: Vector3) {
    this.group.name = 'arenaTerrain';

    // 1) 地形變形系統（含 8×8 分塊 Rapier 碰撞體、GPU 偏移與灼熱貼圖、噴濺岩片）
    this.deformer = new TerrainDeformer(physics, sunDir);

    // 2) 主浮空島（可變形高細分頂面 + 多層懸崖岩底）
    const { topGeometry, collisionGeometry, undersideGeometry } = buildMainIslandGeometries('high');
    collisionGeometry.dispose();
    this.topGeos.high = topGeometry;
    this.cliffGeos.high = undersideGeometry;
    this.rockMaterials = createIslandRockMaterials(sunDir);

    const topMesh = new Mesh(topGeometry, this.deformer.topMaterial);
    topMesh.receiveShadow = true;
    // 主島頂面只接收陰影，毋須向自身投射陰影
    topMesh.castShadow = false;
    topMesh.name = 'islandTop';
    this.topMesh = topMesh;

    const underMesh = new Mesh(undersideGeometry, this.rockMaterials.cliffMaterial);
    // 浮空島底部懸崖位於地表之下，對競技場無可見陰影貢獻（省 ~36k 陰影三角形）
    underMesh.castShadow = false;
    underMesh.receiveShadow = true;
    underMesh.name = 'islandUnderside';
    this.underMesh = underMesh;
    this.group.add(topMesh, underMesh, this.deformer.group);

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

  /** 依畫質切換頂面／懸崖細分等級與實例化道具數量（草地畫質由 ArenaGround 處理） */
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
      let topGeo = this.topGeos[target];
      if (!topGeo) {
        topGeo = buildIslandTopGeometry(target);
        this.topGeos[target] = topGeo;
      }
      this.topMesh.geometry = topGeo;
    }
    this.props.applyQuality(level);
  }

  setAtmosphere(sunDir: Vector3, fogColor: string, fogDensity: number): void {
    this.rockMaterials.setSunDirection(sunDir);
    this.deformer.setSunDirection(sunDir);
    this.props.setAtmosphere(sunDir, fogColor, fogDensity);
    this.distant.setAtmosphere(sunDir, fogColor, fogDensity);
  }

  update(dt: number, elapsed: number, camera?: Camera): void {
    this.rockMaterials.update(elapsed);
    this.deformer.update(dt, elapsed);
    this.props.update(dt, camera);
    this.distant.update(dt, elapsed);
  }

  /** 對局重開時還原地形變形、碰撞體與島上道具 */
  reset(): void {
    this.deformer.reset();
    this.props.reset();
  }

  dispose(): void {
    this.topGeos.high?.dispose();
    this.topGeos.low?.dispose();
    this.cliffGeos.high?.dispose();
    this.cliffGeos.low?.dispose();
    this.deformer.dispose();
    this.rockMaterials.dispose();
    this.props.dispose();
    this.distant.dispose();
  }
}
