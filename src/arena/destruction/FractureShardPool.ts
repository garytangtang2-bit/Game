import type { RigidBody } from '@dimforge/rapier3d-compat';
import {
  Color, Group, InstancedMesh, Matrix4, Quaternion, Vector3,
} from 'three';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { DestructionMaterialSet } from './DestructionMaterials';
import { getFractureLibrary, type FractureLibrary, type FractureShardVariant } from './VoronoiFracture';

type ShardCategory = 'stone' | 'roof' | 'wood';

interface ActiveShard {
  category: ShardCategory;
  variantIdx: number;
  slotIdx: number;
  body: RigidBody;
  sx: number;
  sy: number;
  sz: number;
  age: number;
  fading: boolean;
  fadeTimer: number;
  fadeDuration: number;
  landedPuffDone: boolean;
  prevVy: number;
}

const FALL_KILL_Y = -26;
const MAX_HORIZ_SPEED = 14.0;
const MAX_UP_SPEED = 9.5;
const MIN_UP_SPEED = -6.5;

/**
 * 預切割 Voronoi 凸碎片物件池與 InstancedMesh 渲染管理：
 * - 共 14 個 InstancedMesh（10 款石塊＋2 款石板藍屋頂＋2 款橡木板），遊戲中零 new 幾何／材質
 * - 大塊碎片使用 Rapier convexHull 凸包碰撞體，細小碎片自動退回簡化 cuboid 以確保 M1 幀率穩定
 */
export class FractureShardPool {
  readonly group = new Group();
  private readonly lib: FractureLibrary;
  private readonly stoneMeshes: InstancedMesh[] = [];
  private readonly roofMeshes: InstancedMesh[] = [];
  private readonly woodMeshes: InstancedMesh[] = [];
  private readonly stoneFree: number[][] = [];
  private readonly roofFree: number[][] = [];
  private readonly woodFree: number[][] = [];
  private readonly stoneUsed: Uint8Array[] = [];
  private readonly roofUsed: Uint8Array[] = [];
  private readonly woodUsed: Uint8Array[] = [];
  private readonly active: ActiveShard[] = [];
  private readonly dirtyMeshes = new Set<InstancedMesh>();

  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpVec = new Vector3();
  private readonly tmpOff = new Vector3();
  private readonly upAxis = new Vector3(0, 1, 0);
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);
  private readonly tmpCol = new Color();
  /** 預先配置的凸包頂點暫存陣列，生成 convexHull 時零堆積配置 */
  private readonly hullScratch = new Float32Array(192);

  constructor(
    private readonly physics: PhysicsWorld,
    materials: DestructionMaterialSet,
    stonePerVariant = 96,
    roofPerVariant = 40,
    woodPerVariant = 40,
  ) {
    this.group.name = 'fractureShards';
    this.lib = getFractureLibrary();

    const makeGroupMeshes = (
      variants: readonly FractureShardVariant[],
      mat: DestructionMaterialSet['stoneShard'],
      cap: number,
      prefix: string,
      outMeshes: InstancedMesh[],
      outFree: number[][],
      outUsed: Uint8Array[],
      castShadow: boolean,
    ): void => {
      const defCol = new Color('#ffffff');
      for (let v = 0; v < variants.length; v++) {
        const mesh = new InstancedMesh(variants[v]!.geometry, mat, cap);
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        // 閒置零成本：無碎片時 count = 0 並停繪，免浪費 14 draw calls
        mesh.count = 0;
        mesh.visible = false;
        mesh.name = `${prefix}_${v}`;
        const free: number[] = [];
        for (let s = cap - 1; s >= 0; s--) {
          mesh.setMatrixAt(s, this.zeroMat);
          mesh.setColorAt(s, defCol);
          free.push(s);
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        outMeshes.push(mesh);
        outFree.push(free);
        outUsed.push(new Uint8Array(cap));
        this.group.add(mesh);
      }
    };

    // 預設排除碎片投射陰影（僅高畫質由 setShadowsEnabled 啟用）
    makeGroupMeshes(this.lib.stoneVariants, materials.stoneShard, stonePerVariant, 'stoneShard', this.stoneMeshes, this.stoneFree, this.stoneUsed, false);
    makeGroupMeshes(this.lib.roofVariants, materials.roofShard, roofPerVariant, 'roofShard', this.roofMeshes, this.roofFree, this.roofUsed, false);
    makeGroupMeshes(this.lib.woodVariants, materials.woodShard, woodPerVariant, 'woodShard', this.woodMeshes, this.woodFree, this.woodUsed, false);
  }

  get count(): number {
    return this.active.length;
  }

  /** 依畫質切換碎片陰影投射（低畫質關閉細碎片陰影省 GPU） */
  setShadowsEnabled(enabled: boolean): void {
    for (const m of this.stoneMeshes) m.castShadow = enabled;
    for (const m of this.roofMeshes) m.castShadow = enabled;
  }

  private clampVel(v: Vector3): void {
    const h = Math.hypot(v.x, v.z);
    if (h > MAX_HORIZ_SPEED) {
      const s = MAX_HORIZ_SPEED / h;
      v.x *= s; v.z *= s;
    }
    v.y = Math.max(MIN_UP_SPEED, Math.min(MAX_UP_SPEED, v.y));
  }

  private getPool(cat: ShardCategory): {
    meshes: InstancedMesh[];
    free: number[][];
    used: Uint8Array[];
    variants: readonly FractureShardVariant[];
  } {
    if (cat === 'roof') return { meshes: this.roofMeshes, free: this.roofFree, used: this.roofUsed, variants: this.lib.roofVariants };
    if (cat === 'wood') return { meshes: this.woodMeshes, free: this.woodFree, used: this.woodUsed, variants: this.lib.woodVariants };
    return { meshes: this.stoneMeshes, free: this.stoneFree, used: this.stoneUsed, variants: this.lib.stoneVariants };
  }

  private spawnOne(
    category: ShardCategory,
    variantIdx: number,
    wx: number, wy: number, wz: number,
    rotQuat: Quaternion,
    sx: number, sy: number, sz: number,
    colorHex: number,
    vel: Vector3,
    spinMag: number,
    density: number,
  ): boolean {
    const pool = this.getPool(category);
    const freeStack = pool.free[variantIdx];
    const variant = pool.variants[variantIdx];
    const mesh = pool.meshes[variantIdx];
    if (!freeStack || !variant || !mesh || freeStack.length === 0) return false;

    const slotIdx = freeStack.pop()!;
    const body = this.physics.world.createRigidBody(
      this.physics.R.RigidBodyDesc.dynamic()
        .setTranslation(wx, wy, wz)
        .setRotation({ x: rotQuat.x, y: rotQuat.y, z: rotQuat.z, w: rotQuat.w })
        .setLinearDamping(0.20)
        .setAngularDamping(0.32)
        .setCanSleep(true),
    );

    // 較大塊碎片採用 Rapier convexHull 凸包，細小碎片改用簡化 cuboid 兼顧真實翻滾與 M1 效能
    const maxDim = Math.max(variant.halfExtents.x * sx, variant.halfExtents.y * sy, variant.halfExtents.z * sz);
    let colDesc = null;
    if (maxDim >= 0.24 && variant.hullVerts.length <= this.hullScratch.length) {
      const n = variant.hullVerts.length;
      for (let i = 0; i < n; i += 3) {
        this.hullScratch[i] = variant.hullVerts[i]! * sx * 0.94;
        this.hullScratch[i + 1] = variant.hullVerts[i + 1]! * sy * 0.94;
        this.hullScratch[i + 2] = variant.hullVerts[i + 2]! * sz * 0.94;
      }
      colDesc = this.physics.R.ColliderDesc.convexHull(this.hullScratch.subarray(0, n));
    }
    if (!colDesc) {
      colDesc = this.physics.R.ColliderDesc.cuboid(
        Math.max(0.06, variant.halfExtents.x * sx * 0.9),
        Math.max(0.06, variant.halfExtents.y * sy * 0.9),
        Math.max(0.06, variant.halfExtents.z * sz * 0.9),
      );
    }
    this.physics.world.createCollider(
      colDesc.setDensity(density).setRestitution(0.16).setFriction(0.74).setCollisionGroups(CollisionGroups.debris),
      body,
    );

    this.clampVel(vel);
    body.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    body.setAngvel(
      { x: (Math.random() - 0.5) * spinMag, y: (Math.random() - 0.5) * spinMag, z: (Math.random() - 0.5) * spinMag },
      true,
    );

    mesh.setColorAt(slotIdx, this.tmpCol.setHex(colorHex));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.tmpPos.set(wx, wy, wz);
    this.tmpScale.set(sx, sy, sz);
    this.tmpMat.compose(this.tmpPos, rotQuat, this.tmpScale);
    mesh.setMatrixAt(slotIdx, this.tmpMat);
    mesh.instanceMatrix.needsUpdate = true;
    const usedMask = pool.used[variantIdx]!;
    usedMask[slotIdx] = 1;
    if (slotIdx + 1 > mesh.count) mesh.count = slotIdx + 1;
    mesh.visible = true;

    this.active.push({
      category, variantIdx, slotIdx, body, sx, sy, sz,
      age: 0, fading: false, fadeTimer: 0, fadeDuration: 1.1, landedPuffDone: false, prevVy: vel.y,
    });
    return true;
  }

  /** 將一塊石磚依預切割 Voronoi 組合原地炸成多件凸多面體碎片 */
  spawnStoneShatter(
    x: number, y: number, z: number, yaw: number,
    sx: number, sy: number, sz: number,
    colorHex: number, baseVel: Vector3, pattern: 'blast' | 'chunk', maxCount: number,
  ): number {
    const ids = pattern === 'blast' ? this.lib.blastPattern : this.lib.chunkPattern;
    const count = Math.min(ids.length, Math.max(1, maxCount));
    // 以隨機 90° 倍數旋轉切割樣式，令同組預切割幾何產生豐富不重複碎裂感
    const rotYaw = yaw + Math.floor(Math.random() * 4) * (Math.PI * 0.5);
    this.tmpQuat.setFromAxisAngle(this.upAxis, rotYaw);
    let spawned = 0;
    const step = ids.length / count;
    for (let i = 0; i < count; i++) {
      const vIdx = ids[Math.floor(i * step) % ids.length]!;
      const variant = this.lib.stoneVariants[vIdx]!;
      this.tmpOff.set(variant.centroid.x * sx, variant.centroid.y * sy, variant.centroid.z * sz).applyQuaternion(this.tmpQuat);
      // 每件碎片由磚心沿自身質心偏移額外彈開，避免重疊爆彈
      this.tmpVec.set(
        baseVel.x * (0.82 + Math.random() * 0.36) + this.tmpOff.x * 4.5 + (Math.random() - 0.5) * 1.8,
        baseVel.y * (0.85 + Math.random() * 0.32) + this.tmpOff.y * 3.8 + Math.random() * 1.4,
        baseVel.z * (0.82 + Math.random() * 0.36) + this.tmpOff.z * 4.5 + (Math.random() - 0.5) * 1.8,
      );
      if (this.spawnOne('stone', vIdx, x + this.tmpOff.x, y + this.tmpOff.y, z + this.tmpOff.z, this.tmpQuat, sx, sy, sz, colorHex, this.tmpVec, 7.2, 1.45)) {
        spawned++;
      }
    }
    return spawned;
  }

  /** 深石板藍尖頂落地或受爆時碎成多塊石板瓦片碎片 */
  spawnRoofShatter(x: number, y: number, z: number, span: number, baseVel: Vector3, count = 6): number {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const r = span * (0.14 + Math.random() * 0.28);
      this.tmpQuat.setFromAxisAngle(this.upAxis, ang);
      this.tmpVec.set(
        baseVel.x * 0.55 + Math.cos(ang) * (2.2 + Math.random() * 3.4),
        Math.max(1.2, Math.abs(baseVel.y) * 0.28) + 1.4 + Math.random() * 2.4,
        baseVel.z * 0.55 + Math.sin(ang) * (2.2 + Math.random() * 3.4),
      );
      const sc = Math.max(0.85, span * 0.22) * (0.75 + Math.random() * 0.45);
      if (this.spawnOne('roof', i & 1, x + Math.cos(ang) * r, y + (Math.random() - 0.3) * 0.9, z + Math.sin(ang) * r, this.tmpQuat, sc, sc, sc, 0xdce4f4, this.tmpVec, 6.2, 1.2)) {
        spawned++;
      }
    }
    return spawned;
  }

  /** 古堡木門受爆碎成劈裂橡木板碎片 */
  spawnWoodShatter(x: number, y: number, z: number, yaw: number, w: number, h: number, baseVel: Vector3, count = 5): number {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      this.tmpQuat.setFromAxisAngle(this.upAxis, yaw + (Math.random() - 0.5) * 0.9);
      const ox = (Math.random() - 0.5) * w * 0.7;
      const oy = (Math.random() - 0.5) * h * 0.7;
      this.tmpVec.set(
        baseVel.x * (0.8 + Math.random() * 0.4) + (Math.random() - 0.5) * 3.0,
        baseVel.y * (0.8 + Math.random() * 0.4) + 1.5 + Math.random() * 2.2,
        baseVel.z * (0.8 + Math.random() * 0.4) + (Math.random() - 0.5) * 3.0,
      );
      const sx = Math.max(0.45, w * 0.55 * (0.7 + Math.random() * 0.5));
      const sy = Math.max(0.55, h * 0.38 * (0.7 + Math.random() * 0.5));
      if (this.spawnOne('wood', i & 1, x + ox, y + oy, z + (Math.random() - 0.5) * 0.3, this.tmpQuat, sx, sy, 0.34, 0xe8d8c4, this.tmpVec, 8.2, 0.85)) {
        spawned++;
      }
    }
    return spawned;
  }

  /** 對爆炸半徑內的飛行預切割碎片疊加外推速度 */
  explodePush(center: Vector3, radius: number, effForce: number, upFactor: number): void {
    const r2 = radius * radius;
    const safeR = Math.max(0.01, radius);
    for (const s of this.active) {
      const t = s.body.translation();
      const dx = t.x - center.x, dy = t.y - center.y, dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const dist = Math.sqrt(d2);
      const invD = dist > 0.05 ? 1 / dist : 0;
      const add = effForce * Math.max(0.15, 1 - dist / safeR) * 0.45;
      const cur = s.body.linvel();
      this.tmpVec.set(cur.x + dx * invD * add, cur.y + (dy * invD * 0.4 + upFactor * 0.6) * add, cur.z + dz * invD * add);
      this.clampVel(this.tmpVec);
      s.body.wakeUp();
      s.body.setLinvel({ x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z }, true);
    }
  }

  /** 龍捲旋渦力作用於預切割碎片 */
  swirlInRadius(center: Vector3, radius: number, tangentSpeed: number, upSpeed: number, radialPull: number): void {
    const r2 = radius * radius;
    const safeR = Math.max(0.01, radius);
    for (const s of this.active) {
      const t = s.body.translation();
      const dx = t.x - center.x, dy = t.y - center.y, dz = t.z - center.z;
      const h2 = dx * dx + dz * dz;
      if (h2 > r2 || dy < -2 || dy > 14) continue;
      const hDist = Math.sqrt(h2);
      const falloff = Math.max(0.2, 1 - hDist / safeR);
      const invH = hDist > 0.08 ? 1 / hDist : 0;
      const rx = dx * invH, rz = dz * invH;
      const outBias = dy > 4.5 ? Math.abs(radialPull) * 1.4 : radialPull;
      const cur = s.body.linvel();
      this.tmpVec.set(
        cur.x + (-rz * tangentSpeed + rx * outBias) * falloff,
        cur.y + upSpeed * falloff,
        cur.z + (rx * tangentSpeed + rz * outBias) * falloff,
      );
      this.clampVel(this.tmpVec);
      s.body.wakeUp();
      s.body.setLinvel({ x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z }, true);
    }
  }

  /** 順風向推飛半徑內預切割碎片 */
  pushInRadius(center: Vector3, radius: number, dir: Vector3, forwardSpeed: number, upSpeed: number): void {
    const r2 = radius * radius;
    const safeR = Math.max(0.01, radius);
    for (const s of this.active) {
      const t = s.body.translation();
      const dx = t.x - center.x, dy = t.y - center.y, dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const falloff = Math.max(0.25, 1 - Math.sqrt(d2) / safeR);
      const cur = s.body.linvel();
      this.tmpVec.set(cur.x + dir.x * forwardSpeed * falloff, cur.y + upSpeed * falloff, cur.z + dir.z * forwardSpeed * falloff);
      this.clampVel(this.tmpVec);
      s.body.wakeUp();
      s.body.setLinvel({ x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z }, true);
    }
  }

  /** 供 findNearbyBricks 補樣附近飛散碎片座標 */
  collectNearby(center: Vector3, r2: number, tryPush: (x: number, y: number, z: number) => void, done: () => boolean): void {
    for (let i = 0; i < this.active.length && !done(); i++) {
      const t = this.active[i]!.body.translation();
      const dx = t.x - center.x, dy = t.y - center.y, dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 1.44 && d2 <= r2) tryPush(t.x, t.y, t.z);
    }
  }

  /** 超過預算時由最舊的碎片起轉入快速淡出回收 */
  enforceLimit(maxAllowed: number): void {
    let overflow = this.active.length - Math.max(0, maxAllowed);
    if (overflow <= 0) return;
    for (let i = 0; i < this.active.length && overflow > 0; i++) {
      const s = this.active[i]!;
      if (!s.fading) {
        s.fading = true;
        s.fadeDuration = 0.42;
        s.fadeTimer = 0;
        overflow--;
      }
    }
  }

  update(dt: number, fadeDelay: number, onLandPuff?: (x: number, y: number, z: number, scale: number) => void): void {
    this.dirtyMeshes.clear();
    for (let i = this.active.length - 1; i >= 0; i--) {
      const s = this.active[i]!;
      const t = s.body.translation();
      if (t.y < FALL_KILL_Y) {
        this.recycleAt(i, s);
        continue;
      }
      const vy = s.body.linvel().y;
      // 較大塊碎片首度重落地時揚起細塵
      if (!s.landedPuffDone && s.age > 0.14 && s.prevVy < -4.2 && vy - s.prevVy > 3.6) {
        s.landedPuffDone = true;
        if (onLandPuff && (s.sx >= 0.72 || s.category === 'roof')) onLandPuff(t.x, t.y, t.z, s.category === 'roof' ? 1.15 : 0.7);
      }
      s.prevVy = vy;
      s.age += dt;
      if (!s.fading && s.age >= fadeDelay) {
        s.fading = true; s.fadeTimer = 0; s.fadeDuration = 1.15;
      }
      let scaleMul = 1;
      if (s.fading) {
        s.fadeTimer += dt;
        const p = Math.min(1, s.fadeTimer / s.fadeDuration);
        scaleMul = 1 - p * p;
        if (p >= 1) {
          this.recycleAt(i, s);
          continue;
        }
      }
      const r = s.body.rotation();
      this.tmpPos.set(t.x, t.y, t.z);
      this.tmpQuat.set(r.x, r.y, r.z, r.w);
      this.tmpScale.set(s.sx * scaleMul, s.sy * scaleMul, s.sz * scaleMul);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      const mesh = this.getPool(s.category).meshes[s.variantIdx]!;
      mesh.setMatrixAt(s.slotIdx, this.tmpMat);
      this.dirtyMeshes.add(mesh);
    }
    for (const m of this.dirtyMeshes) m.instanceMatrix.needsUpdate = true;
  }

  private recycleAt(idx: number, s: ActiveShard): void {
    this.physics.world.removeRigidBody(s.body);
    const pool = this.getPool(s.category);
    const mesh = pool.meshes[s.variantIdx]!;
    const mask = pool.used[s.variantIdx]!;
    mask[s.slotIdx] = 0;
    let hi = mesh.count;
    while (hi > 0 && mask[hi - 1] === 0) hi--;
    mesh.count = hi;
    mesh.visible = hi > 0;
    mesh.setMatrixAt(s.slotIdx, this.zeroMat);
    this.dirtyMeshes.add(mesh);
    pool.free[s.variantIdx]!.push(s.slotIdx);
    this.active.splice(idx, 1);
  }

  reset(): void {
    this.dirtyMeshes.clear();
    for (const s of this.active) {
      this.physics.world.removeRigidBody(s.body);
      const pool = this.getPool(s.category);
      const mesh = pool.meshes[s.variantIdx]!;
      mesh.setMatrixAt(s.slotIdx, this.zeroMat);
      this.dirtyMeshes.add(mesh);
      pool.free[s.variantIdx]!.push(s.slotIdx);
    }
    this.active.length = 0;
    for (let i = 0; i < this.stoneMeshes.length; i++) {
      this.stoneUsed[i]!.fill(0); this.stoneMeshes[i]!.count = 0; this.stoneMeshes[i]!.visible = false;
    }
    for (let i = 0; i < this.roofMeshes.length; i++) {
      this.roofUsed[i]!.fill(0); this.roofMeshes[i]!.count = 0; this.roofMeshes[i]!.visible = false;
    }
    for (let i = 0; i < this.woodMeshes.length; i++) {
      this.woodUsed[i]!.fill(0); this.woodMeshes[i]!.count = 0; this.woodMeshes[i]!.visible = false;
    }
    for (const m of this.dirtyMeshes) m.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.reset();
    // 碎片幾何由 getFractureLibrary() 全局快取，材質由 DestructionMaterialSet 統一釋放
  }
}
