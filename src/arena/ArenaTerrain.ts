import {
  BoxGeometry, ConeGeometry, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Vector3,
} from 'three';
import { CollisionGroups } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { buildMainIslandGeometries, sampleIslandHeight } from './islandGeo';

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

interface DistantIslandSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  phase: number;
}

const DISTANT_ISLANDS: readonly DistantIslandSpec[] = [
  { x: -175, y: 18, z: -135, sx: 22, sy: 16, phase: 0.0 },
  { x: 190, y: 26, z: -150, sx: 26, sy: 20, phase: 1.2 },
  { x: -220, y: -4, z: 95, sx: 18, sy: 14, phase: 2.3 },
  { x: 210, y: 8, z: 120, sx: 20, sy: 15, phase: 3.1 },
  { x: 35, y: 34, z: -260, sx: 30, sy: 22, phase: 4.0 },
  { x: -95, y: 12, z: 235, sx: 24, sy: 17, phase: 5.1 },
  { x: 145, y: -6, z: -25, sx: 14, sy: 11, phase: 0.7 },
];

/**
 * 浮空島競技場地形、建築位置佔位與遠景小浮空島。
 */
export class ArenaTerrain {
  readonly group = new Group();
  private readonly distantRocks: InstancedMesh;
  private readonly distantCaps: InstancedMesh;
  private readonly dummy = new Matrix4();
  private readonly posVec = new Vector3();

  constructor(physics: PhysicsWorld) {
    this.group.name = 'arenaTerrain';

    // 1) 主浮空島（頂面 + 岩底，低多邊形 flat shading）
    const { topGeometry, undersideGeometry } = buildMainIslandGeometries();
    const islandMat = new MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.9,
      metalness: 0.04,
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

    // 2) Rapier 靜態三角網格碰撞（使用頂面幾何）
    const posAttr = topGeometry.getAttribute('position');
    const idxAttr = topGeometry.getIndex();
    if (posAttr && idxAttr) {
      const vertices = new Float32Array(posAttr.array as ArrayLike<number>);
      const indices = new Uint32Array(idxAttr.array as ArrayLike<number>);
      const body = physics.world.createRigidBody(physics.R.RigidBodyDesc.fixed());
      physics.world.createCollider(
        physics.R.ColliderDesc.trimesh(vertices, indices).setCollisionGroups(CollisionGroups.env),
        body,
      );
    }

    // 3) 建築位置佔位方塊（含靜態碰撞，供 T2 替換）
    this.buildPlaceholderSlots(physics);

    // 4) 遠景 7 座細浮空島（2 個 InstancedMesh）
    const rockGeo = new ConeGeometry(1, 1.5, 7);
    rockGeo.rotateX(Math.PI);
    rockGeo.translate(0, -0.75, 0);
    const rockMat = new MeshStandardMaterial({ color: '#584b54', flatShading: true, roughness: 0.94, metalness: 0.02 });
    this.distantRocks = new InstancedMesh(rockGeo, rockMat, DISTANT_ISLANDS.length);

    const capGeo = new CylinderGeometry(0.95, 1.02, 0.28, 7);
    capGeo.translate(0, 0.1, 0);
    const capMat = new MeshStandardMaterial({ color: '#6b8e52', flatShading: true, roughness: 0.92, metalness: 0.02 });
    this.distantCaps = new InstancedMesh(capGeo, capMat, DISTANT_ISLANDS.length);

    this.updateDistantIslands(0);
    this.group.add(this.distantRocks, this.distantCaps);
  }

  private buildPlaceholderSlots(physics: PhysicsWorld): void {
    const towerMat = new MeshStandardMaterial({ color: '#9f948b', flatShading: true, roughness: 0.85, metalness: 0.08 });
    const wallMat = new MeshStandardMaterial({ color: '#8a827d', flatShading: true, roughness: 0.88, metalness: 0.06 });
    const trimMat = new MeshStandardMaterial({
      color: '#f2c16b',
      emissive: '#e89b3c',
      emissiveIntensity: 0.55,
      roughness: 0.4,
    });

    for (const slot of BUILDING_SLOTS) {
      const [w, h, d] = slot.size;
      const groundY = sampleIslandHeight(slot.x, slot.z);
      const mesh = new Mesh(new BoxGeometry(w, h, d), slot.kind === 'tower' ? towerMat : wallMat);
      mesh.position.set(slot.x, groundY + h * 0.5 - 0.5, slot.z);
      mesh.rotation.y = slot.yaw;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = `slot_${slot.id}`;

      // 頂部淡淡金邊提示此處為日後可破壞建築位置
      const cap = new Mesh(new BoxGeometry(w + 0.25, 0.35, d + 0.25), trimMat);
      cap.position.y = h * 0.5 + 0.15;
      mesh.add(cap);
      this.group.add(mesh);

      // 靜態碰撞體，方便鏡頭避讓與角色碰撞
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

  /** 遠景小浮空島輕微上下浮動 */
  updateDistantIslands(elapsed: number): void {
    for (let i = 0; i < DISTANT_ISLANDS.length; i++) {
      const d = DISTANT_ISLANDS[i]!;
      const bob = Math.sin(elapsed * 0.35 + d.phase) * 1.1;
      this.posVec.set(d.x, d.y + bob, d.z);
      this.dummy.makeScale(d.sx, d.sy, d.sx);
      this.dummy.setPosition(this.posVec);
      this.distantRocks.setMatrixAt(i, this.dummy);
      this.distantCaps.setMatrixAt(i, this.dummy);
    }
    this.distantRocks.instanceMatrix.needsUpdate = true;
    this.distantCaps.instanceMatrix.needsUpdate = true;
  }
}
