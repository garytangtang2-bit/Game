import type { Collider, ColliderDesc, RigidBody } from '@dimforge/rapier3d-compat';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { CollisionGroups } from '../physics/Groups';
import type { MatKey } from './Materials';
import type { PartBatcher, PartHandle } from './PartBatcher';
import type { PartShape } from './PartGeometry';

export type Vec3 = readonly [number, number, number];

/** 建築的一個部件（柱、樑、屋頂、燈籠石座……） */
export interface PartDef {
  id: string;
  shape: PartShape;
  material: MatKey;
  /** 外框尺寸（公尺） */
  size: Vec3;
  /** 外框中心，結構座標系 */
  pos: Vec3;
  /** 歐拉角（弧度） */
  rot?: Vec3;
  /**
   * 結構支撐：此部件「壓在」哪些部件上（里程碑 5 的倒塌判定使用）。
   * 支撐鏈例：屋頂 → 上層樑 → 上層柱 → 樓板 → 下層樑 → 下層柱 → 台基。
   * 空陣列或未定義 = 直接落地。
   */
  supports?: readonly string[];
  /** 是否建立碰撞體，預設 true（細小裝飾可關閉以節省物理成本） */
  collider?: boolean;
}

export type StructureKind =
  | 'paifang' | 'bellTower' | 'pavilion' | 'stoneLantern' | 'fence' | 'weaponRack' | 'jarPile'
  | 'mainHall' | 'incenseBurner' | 'railing';

export interface StructureDef {
  kind: StructureKind;
  destructible: boolean;
  parts: readonly PartDef[];
}

/** 場景中的一個部件實例 */
export interface PartInstance {
  def: PartDef;
  handle: PartHandle;
  collider: Collider | null;
  /** 世界座標變換（完整狀態） */
  world: Matrix4;
}

const _e = new Euler();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _m = new Matrix4();

/**
 * 場景中的一座建築：渲染部件登記到 PartBatcher（InstancedMesh），
 * 物理為一個固定剛體掛多個碰撞體（每部件一個），里程碑 5 時被破壞的部件才轉為動態碎片。
 */
export class Structure {
  readonly parts: PartInstance[] = [];
  readonly root: Matrix4;
  body: RigidBody | null = null;

  constructor(
    readonly id: string,
    readonly def: StructureDef,
    readonly position: Vector3,
    readonly rotationY: number,
  ) {
    this.root = new Matrix4().compose(position, _q.setFromAxisAngle(new Vector3(0, 1, 0), rotationY), new Vector3(1, 1, 1));
  }

  /** 部件在結構座標系內的矩陣（含縮放至實際尺寸） */
  static localMatrix(p: PartDef, out: Matrix4): Matrix4 {
    _e.set(p.rot?.[0] ?? 0, p.rot?.[1] ?? 0, p.rot?.[2] ?? 0);
    _q.setFromEuler(_e);
    _p.set(p.pos[0], p.pos[1], p.pos[2]);
    _s.set(p.size[0], p.size[1], p.size[2]);
    return out.compose(_p, _q, _s);
  }

  build(batcher: PartBatcher, physics: PhysicsWorld | null): void {
    for (const p of this.def.parts) {
      const world = new Matrix4().multiplyMatrices(this.root, Structure.localMatrix(p, _m));
      const handle = batcher.add(p.shape, p.material, world);
      this.parts.push({ def: p, handle, collider: null, world });
    }
    if (physics) this.buildPhysics(physics);
  }

  private buildPhysics(physics: PhysicsWorld): void {
    const R = physics.R;
    const rq = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.rotationY);
    this.body = physics.world.createRigidBody(
      R.RigidBodyDesc.fixed()
        .setTranslation(this.position.x, this.position.y, this.position.z)
        .setRotation({ x: rq.x, y: rq.y, z: rq.z, w: rq.w }),
    );
    const groups = this.def.destructible ? CollisionGroups.structure : CollisionGroups.env;
    for (const inst of this.parts) {
      const p = inst.def;
      if (p.collider === false) continue;
      const desc = colliderFor(physics, p);
      if (!desc) continue;
      _e.set(p.rot?.[0] ?? 0, p.rot?.[1] ?? 0, p.rot?.[2] ?? 0);
      _q.setFromEuler(_e);
      desc
        .setTranslation(p.pos[0], p.pos[1], p.pos[2])
        .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
        .setCollisionGroups(groups)
        .setFriction(0.8);
      inst.collider = physics.world.createCollider(desc, this.body);
    }
  }
}

/** 依形狀建立對應碰撞體：盒＝cuboid，柱＝cylinder，屋頂＝凸包（以屋簷外框近似），酒罈／鐘＝圓柱 */
function colliderFor(physics: PhysicsWorld, p: PartDef): ColliderDesc | null {
  const R = physics.R;
  const [sx, sy, sz] = p.size;
  switch (p.shape) {
    case 'box':
      return R.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2);
    case 'cyl':
    case 'cyl8':
    case 'jar':
    case 'bell':
      return R.ColliderDesc.cylinder(sy / 2, Math.max(sx, sz) / 2);
    case 'roofHip':
    case 'roofRidge': {
      // 屋頂凸包：底面四角 + 屋脊端點
      const ridge = p.shape === 'roofRidge' ? 0.3 * sx : 0.02 * sx;
      const pts = new Float32Array([
        -sx / 2, -sy / 2, -sz / 2, sx / 2, -sy / 2, -sz / 2, sx / 2, -sy / 2, sz / 2, -sx / 2, -sy / 2, sz / 2,
        -ridge, sy / 2, 0, ridge, sy / 2, 0,
      ]);
      return R.ColliderDesc.convexHull(pts);
    }
  }
}
