import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type Vector3 } from 'three';
import { CollisionGroups } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { QualityLevel } from '../render/Quality';
import { DistantIslands } from './DistantIslands';
import { GrassField } from './GrassField';
import { buildMainIslandGeometries, sampleIslandHeight } from './islandGeo';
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

    // 3) 建築位置佔位（改為低調中性灰石色，避免搶眼）
    this.buildPlaceholderSlots(physics);

    // 4) 島上環境道具（石板路、石頭、樹、灌木、花叢）與風吹草叢
    const exclusions: PropExclusion[] = [
      { x: 0, z: 0, radius: 13.5 },
      ...BUILDING_SLOTS.map((s) => ({
        x: s.x,
        z: s.z,
        radius: Math.max(s.size[0], s.size[2]) * 0.65 + 1.5,
      })),
    ];
    this.group.add(buildIslandProps(exclusions));
    this.grass = new GrassField(exclusions, sunDir);
    this.group.add(this.grass.mesh);

    // 5) 遠景浮空島群與流動瀑布
    this.distant = new DistantIslands(sunDir);
    this.group.add(this.distant.group);
  }

  private buildPlaceholderSlots(physics: PhysicsWorld): void {
    const towerMat = new MeshStandardMaterial({ color: '#8d8994', flatShading: true, roughness: 0.88, metalness: 0.04 });
    const wallMat = new MeshStandardMaterial({ color: '#7f7b87', flatShading: true, roughness: 0.9, metalness: 0.04 });
    const capMat = new MeshStandardMaterial({ color: '#6b6773', flatShading: true, roughness: 0.86, metalness: 0.05 });

    for (const slot of BUILDING_SLOTS) {
      const [w, h, d] = slot.size;
      const groundY = sampleIslandHeight(slot.x, slot.z);
      const mesh = new Mesh(new BoxGeometry(w, h, d), slot.kind === 'tower' ? towerMat : wallMat);
      mesh.position.set(slot.x, groundY + h * 0.5 - 0.5, slot.z);
      mesh.rotation.y = slot.yaw;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `slot_${slot.id}`;

      const cap = new Mesh(new BoxGeometry(w + 0.3, 0.45, d + 0.3), capMat);
      cap.position.y = h * 0.5 + 0.18;
      cap.castShadow = true;
      cap.receiveShadow = true;
      mesh.add(cap);
      this.group.add(mesh);

      const body = physics.world.createRigidBody(
        physics.R.RigidBodyDesc.fixed()
          .setTranslation(slot.x, groundY + h * 0.5 - 0.5, slot.z)
          .setRotation({ x: 0, y: Math.sin(slot.yaw * 0.5), z: 0, w: Math.cos(slot.yaw * 0.5) }),
      );
      physics.world.createCollider(
        physics.R.ColliderDesc.cuboid(w * 0.5, h * 0.5, d * 0.5).setCollisionGroups(CollisionGroups.structure),
        body,
      );
    }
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
