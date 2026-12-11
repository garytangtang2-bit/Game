import type { RigidBody } from '@dimforge/rapier3d-compat';
import { Color, Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { QualityLevel } from '../../render/Quality';
import { sampleIslandHeight } from '../islandGeo';
import { getArchPartGeometries } from './ArchGeometries';
import type { DebrisParticles } from './DebrisParticles';
import type { DestructionMaterialSet } from './DestructionMaterials';
import type { FractureShardPool } from './FractureShardPool';
import type { ArchPartKind, ArchPartSpec, BuildingData, CollapseEvent } from './types';

export interface ArchPartRuntime {
  spec: ArchPartSpec;
  buildingName: string;
  meshIdx: number;
  /** 0 = 靜止，1 = 獨立動態剛體（含掉落尖頂），2 = 已碎裂回收，3 = 隨倒塌整段傾斜中 */
  state: 0 | 1 | 2 | 3;
  body: RigidBody | null;
  age: number;
  prevVy: number;
  fading: boolean;
  fadeTimer: number;
}

const PART_KINDS: readonly ArchPartKind[] = [
  'roofCone', 'roofOct', 'roofFinial', 'archFrame', 'windowDark', 'windowGlow', 'woodGate',
  'stoneDetail', 'ironBracket', 'ivyStrand',
];
const FALL_KILL_Y = -26;

/**
 * 可破壞建築細節部件管理器（尖頂屋面、鍛鐵尖刺、半圓拱窗框、發光／暗窗、重木門）：
 * - 共 7 個 InstancedMesh，全部皆可受爆破直接擊碎或因支撐層坍塌而傾翻掉落再撞碎。
 */
export class ArchPartManager {
  readonly group = new Group();
  readonly parts: ArchPartRuntime[] = [];
  readonly buildingParts: number[][] = [];
  private readonly meshes: Record<ArchPartKind, InstancedMesh>;
  private readonly activeIndices: number[] = [];
  private readonly dirty = new Set<ArchPartKind>();
  /**
   * Gary 12-11（穿模）：塔簷石雕排水嘴（stoneDetail）伸出牆外約 0.6 m，本身冇碰撞 → 人／技能會穿過。
   * 完好時每個配一個固定長方體碰撞（PROP 組：擋人擋彈、唔擋鏡頭），打碎或彈脫時移除。
   */
  private readonly staticBodies = new Map<number, RigidBody>();

  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpVel = new Vector3();
  private readonly upAxis = new Vector3(0, 1, 0);
  private readonly zeroMat = new Matrix4().makeScale(0, 0, 0);

  constructor(
    private readonly physics: PhysicsWorld,
    buildings: readonly BuildingData[],
    materials: DestructionMaterialSet,
    private readonly shards: FractureShardPool,
    private readonly particles: DebrisParticles,
  ) {
    this.group.name = 'archParts';
    const geos = getArchPartGeometries();
    const counts: Record<ArchPartKind, number> = {
      roofCone: 0, roofOct: 0, roofFinial: 0, archFrame: 0, windowDark: 0, windowGlow: 0, woodGate: 0,
      stoneDetail: 0, ironBracket: 0, ivyStrand: 0,
    };

    for (const b of buildings) {
      this.buildingParts[b.id] = [];
      for (const spec of b.parts) {
        const idx = this.parts.length;
        this.parts.push({
          spec, buildingName: b.name, meshIdx: counts[spec.kind]++,
          state: 0, body: null, age: 0, prevVy: 0, fading: false, fadeTimer: 0,
        });
        this.buildingParts[b.id]!.push(idx);
      }
    }

    const makeMesh = (kind: ArchPartKind): InstancedMesh => {
      const m = new InstancedMesh(geos[kind], materials.archParts[kind], Math.max(1, counts[kind]));
      // 僅大型結構部件（尖頂、拱框、木門）投射陰影；細小裝飾件免入陰影貼圖省效能
      m.castShadow = kind === 'roofCone' || kind === 'roofOct' || kind === 'archFrame' || kind === 'woodGate';
      m.receiveShadow = true;
      m.count = counts[kind];
      m.visible = counts[kind] > 0;
      m.frustumCulled = true;
      m.name = `arch_${kind}`;
      if (counts[kind] === 0) m.setMatrixAt(0, this.zeroMat);
      return m;
    };

    this.meshes = {
      roofCone: makeMesh('roofCone'),
      roofOct: makeMesh('roofOct'),
      roofFinial: makeMesh('roofFinial'),
      archFrame: makeMesh('archFrame'),
      windowDark: makeMesh('windowDark'),
      windowGlow: makeMesh('windowGlow'),
      woodGate: makeMesh('woodGate'),
      stoneDetail: makeMesh('stoneDetail'),
      ironBracket: makeMesh('ironBracket'),
      ivyStrand: makeMesh('ivyStrand'),
    };
    for (const k of PART_KINDS) this.group.add(this.meshes[k]);
    this.rebuildStatic();
  }

  get activeCount(): number {
    return this.activeIndices.length;
  }

  rebuildStatic(): void {
    for (const idx of this.activeIndices) {
      const p = this.parts[idx]!;
      if (p.body) { this.physics.world.removeRigidBody(p.body); p.body = null; }
    }
    this.activeIndices.length = 0;
    this.clearStaticBodies();
    for (let i = 0; i < this.parts.length; i++) {
      if (this.parts[i]!.spec.kind === 'stoneDetail') this.addStaticBody(i);
    }

    const col = new Color();
    for (const p of this.parts) {
      p.state = 0; p.body = null; p.age = 0; p.prevVy = 0; p.fading = false; p.fadeTimer = 0;
      const s = p.spec;
      this.tmpPos.set(s.x, s.y, s.z);
      this.tmpQuat.setFromAxisAngle(this.upAxis, s.yaw);
      this.tmpScale.set(s.sx, s.sy, s.sz);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      const m = this.meshes[s.kind];
      m.setMatrixAt(p.meshIdx, this.tmpMat);
      m.setColorAt(p.meshIdx, col.setHex(s.color));
    }
    for (const k of PART_KINDS) {
      const m = this.meshes[k];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      if (m.count > 0) {
        m.computeBoundingSphere();
        if (m.boundingSphere) m.boundingSphere.radius += 14;
      }
    }
  }

  /** 依畫質控制遠距／細小建築裝飾可見性（低畫質停用細部飾件，中畫質維持主島完整細節） */
  setQuality(level: QualityLevel): void {
    const low = level === 'low';
    const tinyKinds: readonly ArchPartKind[] = ['ironBracket', 'ivyStrand', 'roofFinial'];
    for (const k of tinyKinds) {
      const m = this.meshes[k];
      m.visible = !low && m.count > 0;
    }
    this.meshes.stoneDetail.visible = !low && this.meshes.stoneDetail.count > 0;
  }

  /** 供倒塌整段（CollapseChunk）直接寫入部件傾斜變換 */
  setMatrixDirect(partIdx: number, mat: Matrix4): void {
    const p = this.parts[partIdx]!;
    this.meshes[p.spec.kind].setMatrixAt(p.meshIdx, mat);
    this.dirty.add(p.spec.kind);
  }

  /**
   * 排水嘴固定碰撞：幾何本地範圍 x ±0.21、y −0.40～0.24、z −0.46～0.63（見 ArchGeometries buildStoneDetailGeo），
   * 乘部件縮放後做一個貼身長方體
   */
  private addStaticBody(partIdx: number): void {
    const s = this.parts[partIdx]!.spec;
    const body = this.physics.world.createRigidBody(
      this.physics.R.RigidBodyDesc.fixed()
        .setTranslation(s.x, s.y, s.z)
        .setRotation({ x: 0, y: Math.sin(s.yaw * 0.5), z: 0, w: Math.cos(s.yaw * 0.5) }),
    );
    this.physics.world.createCollider(
      this.physics.R.ColliderDesc.cuboid(0.21 * s.sx, 0.32 * s.sy, 0.545 * s.sz)
        .setTranslation(0, -0.08 * s.sy, 0.085 * s.sz)
        .setCollisionGroups(CollisionGroups.prop),
      body,
    );
    this.staticBodies.set(partIdx, body);
  }

  private removeStaticBody(partIdx: number): void {
    const b = this.staticBodies.get(partIdx);
    if (!b) return;
    this.physics.world.removeRigidBody(b);
    this.staticBodies.delete(partIdx);
  }

  private clearStaticBodies(): void {
    for (const b of this.staticBodies.values()) this.physics.world.removeRigidBody(b);
    this.staticBodies.clear();
  }

  /** 將部件隱藏並標記為已回收 */
  hidePart(partIdx: number): void {
    const p = this.parts[partIdx]!;
    this.removeStaticBody(partIdx);
    if (p.body) { this.physics.world.removeRigidBody(p.body); p.body = null; }
    p.state = 2;
    this.meshes[p.spec.kind].setMatrixAt(p.meshIdx, this.zeroMat);
    this.dirty.add(p.spec.kind);
  }

  /** 將部件於指定世界座標直接炸碎成對應材質碎片（木門→木板、尖頂→石板瓦、窗框→碎石） */
  shatterPartAt(partIdx: number, wx: number, wy: number, wz: number, vel: Vector3, lowQuality: boolean): void {
    const p = this.parts[partIdx]!;
    const s = p.spec;
    this.hidePart(partIdx);
    if (s.kind === 'woodGate') {
      this.shards.spawnWoodShatter(wx, wy, wz, s.yaw, s.sx, s.sy, vel, lowQuality ? 3 : 5);
      this.particles.spawnImpactPuff(wx, wy, wz, 0.9, 0x7c573c);
    } else if (s.kind === 'roofCone' || s.kind === 'roofOct') {
      this.shards.spawnRoofShatter(wx, wy, wz, s.sx, vel, lowQuality ? 4 : 7);
      this.particles.spawnCollapseDust(wx, wy, wz, Math.max(2.6, s.sx * 0.48));
    } else if (s.kind === 'archFrame' || s.kind === 'stoneDetail') {
      this.shards.spawnStoneShatter(wx, wy, wz, s.yaw, Math.min(1.0, s.sx), Math.min(1.0, s.sy * 0.55), s.sz, s.color, vel, 'chunk', lowQuality ? 2 : 3);
      this.particles.spawnImpactPuff(wx, wy, wz, 0.72, s.color);
    } else if (s.kind === 'windowGlow' || s.kind === 'windowDark') {
      this.particles.spawnBurst(wx, wy, wz, 2, s.kind === 'windowGlow' ? 0xffb858 : 0x3b405a);
    } else if (s.kind === 'roofFinial' || s.kind === 'ironBracket') {
      this.particles.spawnImpactPuff(wx, wy, wz, 0.5, 0x3e4656);
    } else if (s.kind === 'ivyStrand') {
      this.particles.spawnBurst(wx, wy, wz, 3, 0x4b6e35);
    }
  }

  /** 將建築細節部件（尤其是整座塔頂尖頂或拱窗框）轉為獨立 Rapier 動態剛體傾斜掉落 */
  detachAsDynamic(
    partIdx: number,
    vel: Vector3,
    angVelX: number, angVelY: number, angVelZ: number,
    onCollapse?: ((ev: CollapseEvent) => void) | null,
  ): void {
    const p = this.parts[partIdx]!;
    if (p.state !== 0 && p.state !== 3) return;
    const s = p.spec;
    // 窗內暗／光面與常春藤在脫離牆體時直接散落消散，免得空中懸浮
    if (s.kind === 'windowDark' || s.kind === 'windowGlow' || s.kind === 'ivyStrand') {
      this.shatterPartAt(partIdx, s.x, s.y, s.z, vel, false);
      return;
    }
    this.removeStaticBody(partIdx);
    p.state = 1;
    p.age = 0;
    p.prevVy = vel.y;
    p.fading = false;
    p.fadeTimer = 0;

    const body = this.physics.world.createRigidBody(
      this.physics.R.RigidBodyDesc.dynamic()
        .setTranslation(s.x, s.y, s.z)
        .setRotation({ x: 0, y: Math.sin(s.yaw * 0.5), z: 0, w: Math.cos(s.yaw * 0.5) })
        .setLinearDamping(0.14)
        .setAngularDamping(0.24)
        .setCanSleep(true),
    );
    const hx = s.isRoof ? s.sx * 0.34 : s.sx * 0.45;
    const hy = s.isRoof ? s.sy * 0.42 : s.sy * 0.45;
    const hz = s.isRoof ? s.sz * 0.34 : s.sz * 0.45;
    this.physics.world.createCollider(
      this.physics.R.ColliderDesc.cuboid(Math.max(0.12, hx), Math.max(0.12, hy), Math.max(0.12, hz))
        .setDensity(s.kind === 'woodGate' ? 0.9 : 1.35)
        .setRestitution(0.14)
        .setFriction(0.68)
        .setCollisionGroups(CollisionGroups.debris),
      body,
    );
    body.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    body.setAngvel({ x: angVelX, y: angVelY, z: angVelZ }, true);
    p.body = body;
    this.activeIndices.push(partIdx);

    if (s.isRoof && (s.kind === 'roofCone' || s.kind === 'roofOct') && onCollapse) {
      onCollapse({
        buildingId: s.buildingId,
        buildingName: p.buildingName,
        position: new Vector3(s.x, s.y, s.z),
        intensity: 0.65,
        phase: 'start',
        kind: 'roof',
      });
    }
  }

  /** 爆炸半徑內的細節部件直接碎裂或整件彈脫，回傳受破壞件數 */
  explodeInRadius(
    center: Vector3, radius: number, effForce: number, upFactor: number,
    lowQuality: boolean, affectedBuildings: Set<number>, minDamagedLayer: Map<number, number>,
  ): number {
    let broken = 0;
    const safeR = Math.max(0.01, radius);
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]!;
      if (p.state !== 0) continue;
      const s = p.spec;
      const dx = s.x - center.x, dy = s.y - center.y, dz = s.z - center.z;
      const pad = s.isRoof ? s.sx * 0.32 : Math.max(s.sx, s.sy) * 0.35;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > radius + pad) continue;

      const invD = dist > 0.05 ? 1 / dist : 0;
      const spd = effForce * Math.max(0.25, 1 - dist / (safeR + pad));
      this.tmpVel.set(dx * invD * spd, (dy * invD * 0.4 + upFactor) * spd + 1.2, dz * invD * spd);
      affectedBuildings.add(s.buildingId);
      const prev = minDamagedLayer.get(s.buildingId) ?? 999;
      if (s.supportLayer < prev) minDamagedLayer.set(s.buildingId, s.supportLayer);

      if (s.kind === 'woodGate' || s.kind === 'windowDark' || s.kind === 'windowGlow' || dist < radius * 0.62) {
        this.shatterPartAt(i, s.x, s.y, s.z, this.tmpVel, lowQuality);
      } else {
        this.detachAsDynamic(i, this.tmpVel, (Math.random() - 0.5) * 3.5, (Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 3.5);
      }
      broken++;
    }
    return broken;
  }

  /** 沿線段切割破壞細節部件（例如冰川突刺劈開城門木門與窗框） */
  sliceAlongSegment(
    start: Vector3, end: Vector3, width: number, effForce: number,
    lowQuality: boolean, affectedBuildings: Set<number>, minDamagedLayer: Map<number, number>,
  ): number {
    const abx = end.x - start.x, aby = end.y - start.y, abz = end.z - start.z;
    const abLen2 = Math.max(0.0001, abx * abx + aby * aby + abz * abz);
    const halfW = width * 0.55;
    let broken = 0;
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i]!;
      if (p.state !== 0) continue;
      const s = p.spec;
      const t = Math.max(0, Math.min(1, ((s.x - start.x) * abx + (s.y - start.y) * aby + (s.z - start.z) * abz) / abLen2));
      const dx = s.x - (start.x + abx * t);
      const dy = s.y - (start.y + aby * t);
      const dz = s.z - (start.z + abz * t);
      const pad = s.isRoof ? s.sx * 0.25 : Math.max(s.sx, s.sz) * 0.35;
      if (Math.hypot(dx, dz) > halfW + pad || Math.abs(dy) > width * 1.1 + s.sy * 0.4) continue;

      const sideLen = Math.hypot(dx, dz) || 1;
      this.tmpVel.set((dx / sideLen) * effForce * 0.65, effForce * 0.35 + 1.4, (dz / sideLen) * effForce * 0.65);
      affectedBuildings.add(s.buildingId);
      const prev = minDamagedLayer.get(s.buildingId) ?? 999;
      if (s.supportLayer < prev) minDamagedLayer.set(s.buildingId, s.supportLayer);
      this.shatterPartAt(i, s.x, s.y, s.z, this.tmpVel, lowQuality);
      broken++;
    }
    return broken;
  }

  /** 每幀同步獨立動態部件（尖頂墜落撞地再碎裂、木門與窗框落地淡出） */
  update(
    dt: number,
    fadeDelay: number,
    lowQuality: boolean,
    onCollapse?: ((ev: CollapseEvent) => void) | null,
  ): void {
    for (let i = this.activeIndices.length - 1; i >= 0; i--) {
      const partIdx = this.activeIndices[i]!;
      const p = this.parts[partIdx]!;
      const body = p.body;
      if (!body || p.state !== 1) {
        this.activeIndices.splice(i, 1);
        continue;
      }
      const t = body.translation();
      const s = p.spec;
      if (t.y < FALL_KILL_Y) {
        this.hidePart(partIdx);
        this.activeIndices.splice(i, 1);
        continue;
      }

      const vel = body.linvel();
      p.age += dt;
      // 尖頂成件掉落後於撞擊地面瞬間碎裂成深石板藍瓦片並激起大片塵雲與倒塌震動事件
      if (s.isRoof && (s.kind === 'roofCone' || s.kind === 'roofOct') && p.age > 0.16) {
        const groundY = sampleIslandHeight(t.x, t.z);
        const hitImpulse = p.prevVy < -3.0 && vel.y - p.prevVy > 3.2;
        const nearGround = t.y <= groundY + s.sy * 0.42 && Math.hypot(t.x, t.z) < 68;
        if (hitImpulse || (nearGround && p.prevVy < -2.4)) {
          this.tmpVel.set(vel.x, Math.max(0.8, -p.prevVy * 0.35), vel.z);
          this.shatterPartAt(partIdx, t.x, t.y, t.z, this.tmpVel, lowQuality);
          this.activeIndices.splice(i, 1);
          if (onCollapse) {
            onCollapse({
              buildingId: s.buildingId,
              buildingName: p.buildingName,
              position: new Vector3(t.x, t.y, t.z),
              intensity: 0.92,
              phase: 'impact',
              kind: 'roof',
            });
          }
          continue;
        }
      } else if ((s.kind === 'archFrame' || s.kind === 'woodGate') && p.age > 0.14 && p.prevVy < -4.0 && vel.y - p.prevVy > 4.0) {
        // 整塊彈飛的窗框石或木門重摔地面時二次碎裂
        this.tmpVel.set(vel.x * 0.6, Math.abs(p.prevVy) * 0.32, vel.z * 0.6);
        this.shatterPartAt(partIdx, t.x, t.y, t.z, this.tmpVel, lowQuality);
        this.activeIndices.splice(i, 1);
        continue;
      }
      p.prevVy = vel.y;

      if (!p.fading && p.age >= fadeDelay) {
        p.fading = true;
        p.fadeTimer = 0;
      }
      let scaleMul = 1;
      if (p.fading) {
        p.fadeTimer += dt;
        const k = Math.min(1, p.fadeTimer / 1.1);
        scaleMul = 1 - k * k;
        if (k >= 1) {
          this.hidePart(partIdx);
          this.activeIndices.splice(i, 1);
          continue;
        }
      }
      const r = body.rotation();
      this.tmpPos.set(t.x, t.y, t.z);
      this.tmpQuat.set(r.x, r.y, r.z, r.w);
      this.tmpScale.set(s.sx * scaleMul, s.sy * scaleMul, s.sz * scaleMul);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.meshes[s.kind].setMatrixAt(p.meshIdx, this.tmpMat);
      this.dirty.add(s.kind);
    }
    this.flushDirty();
  }

  flushDirty(): void {
    if (this.dirty.size === 0) return;
    for (const k of this.dirty) this.meshes[k].instanceMatrix.needsUpdate = true;
    this.dirty.clear();
  }

  dispose(): void {
    this.clearStaticBodies();
    for (const idx of this.activeIndices) {
      const p = this.parts[idx]!;
      if (p.body) { this.physics.world.removeRigidBody(p.body); p.body = null; }
    }
    this.activeIndices.length = 0;
  }
}
