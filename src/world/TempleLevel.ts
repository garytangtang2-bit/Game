import { Mesh, MeshStandardMaterial, PlaneGeometry, Vector3, type BufferGeometry, type Scene } from 'three';
import data from '../data/level.json';
import { CollisionGroups } from '../physics/Groups';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { createBackdrop, createCliff } from './Backdrop';
import { createBamboo } from './Bamboo';
import { createMaterials, type MatKey } from './Materials';
import { PartBatcher } from './PartBatcher';
import { createPartGeometries, type PartShape } from './PartGeometry';
import { Structure, type StructureDef, type StructureKind } from './Structure';
import * as Defs from './StructureDefs';

interface StructurePlacement {
  kind: string;
  position: number[];
  rotationY: number;
  length?: number;
}

function defFor(p: StructurePlacement): StructureDef {
  const kind = p.kind as StructureKind;
  switch (kind) {
    case 'mainHall': return Defs.mainHall();
    case 'paifang': return Defs.paifang();
    case 'bellTower': return Defs.bellTower();
    case 'pavilion': return Defs.pavilion();
    case 'incenseBurner': return Defs.incenseBurner();
    case 'stoneLantern': return Defs.stoneLantern();
    case 'fence': return Defs.fence();
    case 'weaponRack': return Defs.weaponRack();
    case 'jarPile': return Defs.jarPile();
    case 'railing': return Defs.railing(p.length ?? 10);
  }
}

/**
 * 黃昏山間古寺廣場（約 80m × 80m）。
 * 邊界：西為山壁、北為大殿與後山、東為石欄外的竹林、南為石欄外的山谷 —— 全部都是看得見的實體邊界。
 */
export class TempleLevel {
  readonly structures: Structure[] = [];
  readonly materials: Record<MatKey, MeshStandardMaterial>;
  readonly geometries: Record<PartShape, BufferGeometry>;
  readonly batcher: PartBatcher;
  readonly playerStart = new Vector3(...(data.playerStart.position as [number, number, number]));
  readonly playerStartYaw = data.playerStart.yaw;
  readonly bossRest = new Vector3(...(data.bossRest.position as [number, number, number]));
  readonly lanternPositions: Vector3[] = [];

  constructor(private readonly scene: Scene, private readonly physics: PhysicsWorld, anisotropy: number) {
    this.materials = createMaterials(anisotropy);
    this.geometries = createPartGeometries();
    this.batcher = new PartBatcher(this.geometries, this.materials);
  }

  build(): void {
    this.buildGround();
    this.buildBoundaries();
    for (const [i, p] of (data.structures as StructurePlacement[]).entries()) {
      const def = defFor(p);
      const s = new Structure(`${p.kind}#${i}`, def, new Vector3(p.position[0], p.position[1], p.position[2]), p.rotationY);
      s.build(this.batcher, this.physics);
      this.structures.push(s);
      if (def.kind === 'stoneLantern') this.lanternPositions.push(s.position.clone().add(new Vector3(0, 1.6, 0)));
    }
    // 遠景山寺：遠方山脊上的小塔（純裝飾，無物理）
    this.buildDistantPagoda(new Vector3(-150, 38, 95), 0.6);
    this.batcher.finalize(this.scene);
    createBamboo(this.scene, { minX: 42, maxX: 58, minZ: -60, maxZ: 40, count: 240, seed: 7 });
    createBamboo(this.scene, { minX: -40, maxX: 40, minZ: -66, maxZ: -60, count: 70, seed: 11 });
    createBackdrop(this.scene);
  }

  private buildGround(): void {
    const half = data.plaza.halfSize;
    // 石板廣場：貼圖每 8m 重複一次
    const plazaGeo = new PlaneGeometry(half * 2, half * 2, 1, 1);
    plazaGeo.rotateX(-Math.PI / 2);
    const uv = plazaGeo.attributes.uv;
    if (uv) for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * half * 2) / 8, (uv.getY(i) * half * 2) / 8);
    const plaza = new Mesh(plazaGeo, this.materials.ground);
    plaza.receiveShadow = true;
    plaza.name = 'plaza';
    this.scene.add(plaza);

    // 台地外圍地面（竹林地、大殿後方）
    const outerGeo = new PlaneGeometry(127, 120, 1, 1);
    outerGeo.rotateX(-Math.PI / 2);
    const outer = new Mesh(outerGeo, this.materials.rock);
    outer.position.set(6.5, -0.05, -19);
    outer.receiveShadow = true;
    this.scene.add(outer);

    // 台地擋土牆（南、東兩面向山谷）
    const wallMat = this.materials.stoneDark;
    const south = new Mesh(new PlaneGeometry(122, 30), wallMat);
    south.position.set(9, -15, 41);
    this.scene.add(south);
    const east = new Mesh(new PlaneGeometry(122, 30), wallMat);
    east.position.set(70, -15, -14);
    east.rotation.y = Math.PI / 2;
    this.scene.add(east);
    // 山谷地面
    const valleyGeo = new PlaneGeometry(1400, 1400, 1, 1);
    valleyGeo.rotateX(-Math.PI / 2);
    const valley = new Mesh(valleyGeo, new MeshStandardMaterial({ color: 0x2e3a2c, roughness: 1 }));
    valley.position.set(0, -30, 0);
    this.scene.add(valley);

    // 物理地面：一塊大長方體，頂面 y = 0
    const R = this.physics.R;
    const body = this.physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.physics.world.createCollider(
      R.ColliderDesc.cuboid(65, 1, 65).setTranslation(8, -1, -14).setCollisionGroups(CollisionGroups.env).setFriction(0.9),
      body,
    );
  }

  private buildBoundaries(): void {
    const R = this.physics.R;
    const body = this.physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    const wall = (hx: number, hy: number, hz: number, x: number, y: number, z: number): void => {
      this.physics.world.createCollider(
        R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setCollisionGroups(CollisionGroups.env),
        body,
      );
    };
    // 西側山壁
    this.scene.add(createCliff(this.materials.rock, {
      width: 120, height: 34, origin: new Vector3(-43, -1, -12), rotationY: Math.PI / 2, seed: 3, depth: 7,
    }));
    wall(2, 20, 62, -44.5, 18, -12);
    // 北側後山（大殿之後）
    this.scene.add(createCliff(this.materials.rock, {
      width: 140, height: 46, origin: new Vector3(4, -1, -68), rotationY: 0, seed: 9, depth: 9,
    }));
    wall(70, 25, 2, 4, 23, -69);
    // 竹林外側（東）與山谷邊（南）：石欄已有碰撞，這裡再加竹林後方的山壁防止走出地圖
    wall(2, 10, 62, 60, 9, -12);
  }

  private buildDistantPagoda(base: Vector3, scale: number): void {
    // 七層塔，每層一段塔身＋一層屋簷
    const levels = 7;
    let y = 0;
    for (let i = 0; i < levels; i++) {
      const w = (9 - i * 0.9) * scale;
      const h = 4 * scale;
      const def: StructureDef = {
        kind: 'mainHall',
        destructible: false,
        parts: [
          { id: 'body', shape: 'cyl8', material: 'plaster', size: [w * 0.7, h, w * 0.7], pos: [0, y + h / 2, 0] },
          { id: 'eave', shape: 'roofHip', material: 'tile', size: [w * 1.15, h * 0.45, w * 1.15], pos: [0, y + h, 0] },
        ],
      };
      new Structure(`pagoda${i}`, def, base, 0).build(this.batcher, null);
      y += h;
    }
  }

  /** 重試時重置：恢復所有部件（里程碑 5 擴充為碎片回收） */
  reset(): void {
    for (const s of this.structures) for (const p of s.parts) this.batcher.restore(p.handle);
  }
}
