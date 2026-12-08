import type { RigidBody } from '@dimforge/rapier3d-compat';
import {
  BoxGeometry, Color, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3,
} from 'three';
import { ObjectPool } from '../../core/ObjectPool';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { buildArenaBuildings } from './arenaBuildings';
import { CastleDecor } from './CastleDecor';
import { DebrisParticles } from './DebrisParticles';
import type { BrickMaterialKind, BrickSpec, BuildingData, DestructionTuning, StaticBoxSpec } from './types';

interface BrickRuntime {
  spec: BrickSpec;
  meshIdx: number;
  /** 0 = 靜止，1 = 動態碎片，2 = 已淡出回收 */
  state: 0 | 1 | 2;
}

interface DebrisRecord {
  brickIndex: number;
  body: RigidBody | null;
  age: number;
  fading: boolean;
  fadeTimer: number;
  fadeDuration: number;
}

interface StaticColliderRuntime {
  spec: StaticBoxSpec;
  body: RigidBody | null;
}

const MAT_KINDS: readonly BrickMaterialKind[] = ['stone', 'moss', 'trim'];
const FALL_KILL_Y = -26;

/**
 * 可破壞建築系統：
 * - 靜止時以簡化 Rapier 靜態盒碰撞體支撐，僅 3 個磚塊 InstancedMesh 渲染。
 * - 受 explode / slice 衝擊時，將受損與失支撐磚塊轉為 Rapier 動態剛體，透過 ObjectPool 管理上限與淡出回收。
 */
export class DestructionSystem {
  readonly group = new Group();
  private readonly buildings: BuildingData[];
  private readonly bricks: BrickRuntime[] = [];
  private readonly buildingBricks: number[][] = [];
  private readonly staticColliders: StaticColliderRuntime[] = [];
  private readonly meshes: Record<BrickMaterialKind, InstancedMesh>;
  private readonly brickGeo: BoxGeometry;
  private readonly materials: Record<BrickMaterialKind, MeshStandardMaterial>;
  private readonly decor: CastleDecor;
  private readonly particles = new DebrisParticles();
  private readonly debrisPool: ObjectPool<DebrisRecord>;
  private readonly activeDebris: DebrisRecord[] = [];
  private readonly dirtyMeshes = new Set<BrickMaterialKind>();

  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpVec = new Vector3();
  private readonly upAxis = new Vector3(0, 1, 0);
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly tuning: DestructionTuning,
  ) {
    this.group.name = 'destructionSystem';
    this.buildings = buildArenaBuildings();
    this.brickGeo = new BoxGeometry(1, 1, 1);
    this.materials = {
      stone: new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.9, metalness: 0.04 }),
      moss: new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.94, metalness: 0.02 }),
      trim: new MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.84, metalness: 0.08 }),
    };

    const counts: Record<BrickMaterialKind, number> = { stone: 0, moss: 0, trim: 0 };
    for (const b of this.buildings) {
      this.buildingBricks[b.id] = [];
      for (const spec of b.bricks) {
        const brickIndex = this.bricks.length;
        this.bricks.push({ spec, meshIdx: counts[spec.material]++, state: 0 });
        this.buildingBricks[b.id]!.push(brickIndex);
      }
    }

    this.meshes = {
      stone: this.createBrickMesh('stone', counts.stone),
      moss: this.createBrickMesh('moss', counts.moss),
      trim: this.createBrickMesh('trim', counts.trim),
    };
    this.group.add(this.meshes.stone, this.meshes.moss, this.meshes.trim);

    const allBanners = this.buildings.flatMap((b) => b.banners);
    const allWaterfalls = this.buildings.flatMap((b) => b.waterfalls);
    this.decor = new CastleDecor(allBanners, allWaterfalls);
    this.group.add(this.decor.group, this.particles.group);

    this.debrisPool = new ObjectPool<DebrisRecord>(
      () => ({ brickIndex: -1, body: null, age: 0, fading: false, fadeTimer: 0, fadeDuration: 1.2 }),
      (item) => {
        item.brickIndex = -1;
        item.body = null;
        item.age = 0;
        item.fading = false;
        item.fadeTimer = 0;
        item.fadeDuration = 1.2;
      },
      256,
    );

    this.rebuildAllStatic();
  }

  private createBrickMesh(kind: BrickMaterialKind, count: number): InstancedMesh {
    const mesh = new InstancedMesh(this.brickGeo, this.materials[kind], Math.max(1, count));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.name = `bricks_${kind}`;
    return mesh;
  }

  /** 將所有磚重置回靜止位置並建立簡化靜態碰撞盒 */
  private rebuildAllStatic(): void {
    const col = new Color();
    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i]!;
      br.state = 0;
      const s = br.spec;
      this.tmpPos.set(s.x, s.y, s.z);
      this.tmpQuat.setFromAxisAngle(this.upAxis, s.yaw);
      this.tmpScale.set(s.sx, s.sy, s.sz);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      const mesh = this.meshes[s.material];
      mesh.setMatrixAt(br.meshIdx, this.tmpMat);
      mesh.setColorAt(br.meshIdx, col.setHex(s.color));
    }
    for (const k of MAT_KINDS) {
      this.meshes[k].instanceMatrix.needsUpdate = true;
      if (this.meshes[k].instanceColor) this.meshes[k].instanceColor.needsUpdate = true;
    }

    for (const sc of this.staticColliders) {
      if (sc.body) this.physics.world.removeRigidBody(sc.body);
    }
    this.staticColliders.length = 0;
    for (const b of this.buildings) {
      for (const spec of b.colliders) {
        const body = this.physics.world.createRigidBody(
          this.physics.R.RigidBodyDesc.fixed()
            .setTranslation(spec.x, spec.y, spec.z)
            .setRotation({ x: 0, y: Math.sin(spec.yaw * 0.5), z: 0, w: Math.cos(spec.yaw * 0.5) }),
        );
        this.physics.world.createCollider(
          this.physics.R.ColliderDesc.cuboid(spec.hx, spec.hy, spec.hz)
            .setCollisionGroups(CollisionGroups.structure),
          body,
        );
        this.staticColliders.push({ spec, body });
      }
    }
  }

  /**
   * 球形爆炸破壞 API：半徑內磚塊立即轉動態剛體並施加向外＋向上衝量，半徑外失支撐磚跟著倒塌。
   */
  explode(center: Vector3, radius: number, force: number, upward = 0.55): number {
    const r2 = radius * radius;
    const affectedBuildings = new Set<number>();
    const minDamagedLayer = new Map<number, number>();
    let broken = 0;

    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i]!;
      if (br.state !== 0) continue;
      const s = br.spec;
      const dx = s.x - center.x;
      const dy = s.y - center.y;
      const dz = s.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;

      const dist = Math.sqrt(d2);
      const falloff = Math.max(0.2, 1 - dist / Math.max(0.01, radius));
      const invD = dist > 0.05 ? 1 / dist : 0;
      const imp = force * falloff;
      this.tmpVec.set(
        (dx * invD + (Math.random() - 0.5) * 0.25) * imp,
        (Math.max(0.15, dy * invD) + upward) * imp,
        (dz * invD + (Math.random() - 0.5) * 0.25) * imp,
      );
      this.activateBrick(i, this.tmpVec, true);
      affectedBuildings.add(s.buildingId);
      const prevMin = minDamagedLayer.get(s.buildingId) ?? 999;
      if (s.layer < prevMin) minDamagedLayer.set(s.buildingId, s.layer);
      broken++;
    }

    // 同步推開半徑內已在飛行的動態碎片
    for (const rec of this.activeDebris) {
      if (!rec.body) continue;
      const t = rec.body.translation();
      const dx = t.x - center.x;
      const dy = t.y - center.y;
      const dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const dist = Math.sqrt(d2);
      const falloff = Math.max(0.15, 1 - dist / Math.max(0.01, radius));
      const invD = dist > 0.05 ? 1 / dist : 0;
      const imp = force * falloff * 0.6;
      rec.body.wakeUp();
      rec.body.applyImpulse({ x: dx * invD * imp, y: (dy * invD + upward) * imp, z: dz * invD * imp }, true);
    }

    this.afterDamage(affectedBuildings, minDamagedLayer);
    return broken;
  }

  /**
   * 沿線段切割破壞 API（供「冰川突刺」、「天降光柱」與 ?debug 右鍵測試使用）。
   */
  slice(start: Vector3, end: Vector3, width: number, force: number): number {
    const abx = end.x - start.x;
    const aby = end.y - start.y;
    const abz = end.z - start.z;
    const abLen2 = Math.max(0.0001, abx * abx + aby * aby + abz * abz);
    const halfW2 = (width * 0.5) * (width * 0.5);
    const affectedBuildings = new Set<number>();
    const minDamagedLayer = new Map<number, number>();
    let broken = 0;

    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i]!;
      if (br.state !== 0) continue;
      const s = br.spec;
      const apx = s.x - start.x;
      const apy = s.y - start.y;
      const apz = s.z - start.z;
      const t = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / abLen2));
      const cx = start.x + abx * t;
      const cy = start.y + aby * t;
      const cz = start.z + abz * t;
      const dx = s.x - cx;
      const dy = s.y - cy;
      const dz = s.z - cz;
      // 水平與垂直範圍皆落在切割帶內（垂直給予 1.6 倍寬容以利橫切整段牆體）
      if (dx * dx + dz * dz > halfW2 || Math.abs(dy) > width * 1.1) continue;

      const sideLen = Math.hypot(dx, dz) || 1;
      this.tmpVec.set(
        (dx / sideLen) * force * 0.75 + (Math.random() - 0.5) * 2.5,
        force * 0.65 + Math.random() * 2.5,
        (dz / sideLen) * force * 0.75 + (Math.random() - 0.5) * 2.5,
      );
      this.activateBrick(i, this.tmpVec, true);
      affectedBuildings.add(s.buildingId);
      const prevMin = minDamagedLayer.get(s.buildingId) ?? 999;
      if (s.layer < prevMin) minDamagedLayer.set(s.buildingId, s.layer);
      broken++;
    }

    this.afterDamage(affectedBuildings, minDamagedLayer);
    return broken;
  }

  /** 移除受損區域的靜態碰撞盒，並對失支撐的上層磚塊觸發重力倒塌 */
  private afterDamage(affectedBuildings: Set<number>, minDamagedLayer: Map<number, number>): void {
    if (affectedBuildings.size === 0) return;

    // 1) 移除與受損層重疊或其上方的靜態碰撞盒（避免浮空隱形牆）
    for (const sc of this.staticColliders) {
      if (!sc.body || !affectedBuildings.has(sc.spec.buildingId)) continue;
      const minL = minDamagedLayer.get(sc.spec.buildingId) ?? 0;
      if (sc.spec.maxLayer >= minL) {
        this.physics.world.removeRigidBody(sc.body);
        sc.body = null;
      }
    }

    // 2) 簡易層級支撐檢查：下方 1.15 m 水平半徑內無靜止磚承托時，轉動態倒塌
    if (!this.tuning.supportCheck) return;
    const supportR2 = 1.15 * 1.15;
    for (const bid of affectedBuildings) {
      const indices = this.buildingBricks[bid];
      if (!indices) continue;
      const byLayer = new Map<number, number[]>();
      let maxLayer = 0;
      for (const idx of indices) {
        const br = this.bricks[idx]!;
        if (br.state !== 0) continue;
        const l = br.spec.layer;
        if (l > maxLayer) maxLayer = l;
        let arr = byLayer.get(l);
        if (!arr) {
          arr = [];
          byLayer.set(l, arr);
        }
        arr.push(idx);
      }

      const startL = Math.max(1, (minDamagedLayer.get(bid) ?? 0) + 1);
      for (let l = startL; l <= maxLayer; l++) {
        const curr = byLayer.get(l);
        if (!curr) continue;
        const below = byLayer.get(l - 1) ?? [];
        for (const idx of curr) {
          const br = this.bricks[idx]!;
          if (br.state !== 0) continue;
          const s = br.spec;
          let supported = false;
          for (const bIdx of below) {
            const bBr = this.bricks[bIdx]!;
            if (bBr.state !== 0) continue;
            const dx = s.x - bBr.spec.x;
            const dz = s.z - bBr.spec.z;
            if (dx * dx + dz * dz <= supportR2) {
              supported = true;
              break;
            }
          }
          if (!supported) {
            this.tmpVec.set((Math.random() - 0.5) * 1.4, 0.3, (Math.random() - 0.5) * 1.4);
            this.activateBrick(idx, this.tmpVec, false);
          }
        }
      }
    }
  }

  /** 將單塊靜止磚轉為 Rapier 動態盒剛體並加入物件池追蹤 */
  private activateBrick(brickIndex: number, impulse: Vector3, spawnFx: boolean): void {
    const br = this.bricks[brickIndex]!;
    if (br.state !== 0) return;
    br.state = 1;
    const s = br.spec;
    const rec = this.debrisPool.acquire();
    if (!rec) return;

    const body = this.physics.world.createRigidBody(
      this.physics.R.RigidBodyDesc.dynamic()
        .setTranslation(s.x, s.y, s.z)
        .setRotation({ x: 0, y: Math.sin(s.yaw * 0.5), z: 0, w: Math.cos(s.yaw * 0.5) })
        .setLinearDamping(0.18)
        .setAngularDamping(0.28)
        .setCanSleep(true),
    );
    this.physics.world.createCollider(
      this.physics.R.ColliderDesc.cuboid(s.sx * 0.48, s.sy * 0.48, s.sz * 0.48)
        .setDensity(1.4)
        .setRestitution(0.22)
        .setFriction(0.65)
        .setCollisionGroups(CollisionGroups.debris),
      body,
    );
    body.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
    body.setAngvel(
      { x: (Math.random() - 0.5) * 9, y: (Math.random() - 0.5) * 9, z: (Math.random() - 0.5) * 9 },
      true,
    );

    rec.brickIndex = brickIndex;
    rec.body = body;
    rec.age = 0;
    rec.fading = false;
    rec.fadeTimer = 0;
    rec.fadeDuration = 1.2;
    this.activeDebris.push(rec);

    if (spawnFx && Math.random() < 0.35) {
      this.particles.spawnBurst(s.x, s.y, s.z, 1);
    }
    this.enforceDebrisLimit();
  }

  /** 超過同時動態碎片上限時，提早將最舊碎片轉為快速淡出 */
  private enforceDebrisLimit(): void {
    const limit = Math.max(20, Math.round(this.tuning.maxDebris));
    let overflow = this.activeDebris.length - limit;
    if (overflow <= 0) return;
    for (let i = 0; i < this.activeDebris.length && overflow > 0; i++) {
      const rec = this.activeDebris[i]!;
      if (!rec.fading) {
        rec.fading = true;
        rec.fadeDuration = 0.45;
        rec.fadeTimer = 0;
        overflow--;
      }
    }
  }

  /** 每幀更新：同步動態磚塊變換、檢查休眠／超時／跌落並淡出回收 */
  update(dt: number): void {
    this.decor.update(dt);
    this.particles.update(dt);
    this.enforceDebrisLimit();

    this.dirtyMeshes.clear();
    const fadeDelay = Math.max(1.5, this.tuning.fadeDelay);

    for (let i = this.activeDebris.length - 1; i >= 0; i--) {
      const rec = this.activeDebris[i]!;
      const body = rec.body;
      const br = this.bricks[rec.brickIndex]!;
      if (!body) {
        this.activeDebris.splice(i, 1);
        this.debrisPool.release(rec);
        continue;
      }

      const t = body.translation();
      // 跌出浮空島外立即回收
      if (t.y < FALL_KILL_Y) {
        this.recycleDebrisAt(i, br, rec);
        continue;
      }

      rec.age += dt;
      if (!rec.fading && (rec.age >= fadeDelay || (rec.age > 1.2 && body.isSleeping()))) {
        rec.fading = true;
        rec.fadeTimer = 0;
        rec.fadeDuration = 1.1;
      }

      let scaleMul = 1;
      if (rec.fading) {
        rec.fadeTimer += dt;
        const p = Math.min(1, rec.fadeTimer / rec.fadeDuration);
        scaleMul = 1 - p * p;
        if (p >= 1) {
          this.recycleDebrisAt(i, br, rec);
          continue;
        }
      }

      const r = body.rotation();
      const s = br.spec;
      this.tmpPos.set(t.x, t.y, t.z);
      this.tmpQuat.set(r.x, r.y, r.z, r.w);
      this.tmpScale.set(s.sx * scaleMul, s.sy * scaleMul, s.sz * scaleMul);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.meshes[s.material].setMatrixAt(br.meshIdx, this.tmpMat);
      this.dirtyMeshes.add(s.material);
    }

    for (const k of this.dirtyMeshes) {
      this.meshes[k].instanceMatrix.needsUpdate = true;
    }
  }

  private recycleDebrisAt(activeIdx: number, br: BrickRuntime, rec: DebrisRecord): void {
    if (rec.body) {
      this.physics.world.removeRigidBody(rec.body);
      rec.body = null;
    }
    br.state = 2;
    this.meshes[br.spec.material].setMatrixAt(br.meshIdx, this.zeroMat);
    this.dirtyMeshes.add(br.spec.material);
    this.activeDebris.splice(activeIdx, 1);
    this.debrisPool.release(rec);
  }

  get activeDebrisCount(): number {
    return this.activeDebris.length;
  }

  get totalBrickCount(): number {
    return this.bricks.length;
  }

  /** 重建全部可破壞建築並清除現有動態碎片 */
  reset(): void {
    for (const rec of this.activeDebris) {
      if (rec.body) this.physics.world.removeRigidBody(rec.body);
      this.debrisPool.release(rec);
    }
    this.activeDebris.length = 0;
    this.particles.reset();
    this.rebuildAllStatic();
  }

  dispose(): void {
    for (const rec of this.activeDebris) {
      if (rec.body) this.physics.world.removeRigidBody(rec.body);
    }
    this.activeDebris.length = 0;
    for (const sc of this.staticColliders) {
      if (sc.body) this.physics.world.removeRigidBody(sc.body);
    }
    this.staticColliders.length = 0;
    this.brickGeo.dispose();
    for (const k of MAT_KINDS) this.materials[k].dispose();
    this.decor.dispose();
    this.particles.dispose();
  }
}
