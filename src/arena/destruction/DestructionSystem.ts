import type { RigidBody } from '@dimforge/rapier3d-compat';
import {
  type Camera, Color, Group, HalfFloatType, InstancedMesh, Matrix4, type Object3D, Quaternion,
  type Scene, Vector3, type BufferGeometry, type WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { gameAudio } from '../../audio';
import { ObjectPool } from '../../core/ObjectPool';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { QualityLevel } from '../../render/Quality';
import { sampleIslandHeight } from '../islandGeo';
import { buildBeveledBrickGeo, buildSimpleBrickGeo } from '../ProceduralStoneTex';
import type { TerrainDeformer } from '../terrain/TerrainDeformer';
import { ArchPartManager } from './ArchPartManager';
import { buildArenaBuildings } from './arenaBuildings';
import { CastleDecor } from './CastleDecor';
import { DebrisParticles } from './DebrisParticles';
import { createDestructionMaterials, type DestructionMaterialSet } from './DestructionMaterials';
import { FractureShardPool } from './FractureShardPool';
import type {
  BrickMaterialKind, BrickSpec, BuildingData, CollapseEvent, DestructionTuning, StaticBoxSpec,
} from './types';
export { EXPLOSION_PRESETS, type CollapseEvent, type ExplosionPreset } from './types';

type BrickZone = 'mainNorth' | 'mainSouth' | 'satellites';
const BRICK_ZONES: readonly BrickZone[] = ['mainNorth', 'mainSouth', 'satellites'];

function zoneForBuilding(buildingId: number): BrickZone {
  if (buildingId <= 3) return 'mainNorth';
  if (buildingId <= 5) return 'mainSouth';
  return 'satellites';
}

interface BrickRuntime {
  spec: BrickSpec;
  zone: BrickZone;
  mesh: InstancedMesh;
  meshIdx: number;
  /** 0 = 靜止，1 = 獨立動態整磚，2 = 已碎裂或淡出回收，3 = 隨倒塌整段傾斜中 */
  state: 0 | 1 | 2 | 3;
}

interface DebrisRecord {
  brickIndex: number;
  body: RigidBody | null;
  age: number;
  prevVy: number;
  canShatterOnImpact: boolean;
  landedPuffDone: boolean;
  fading: boolean;
  fadeTimer: number;
  fadeDuration: number;
}

interface StaticColliderRuntime {
  spec: StaticBoxSpec;
  body: RigidBody | null;
}

interface ChunkMemberBrick {
  brickIndex: number;
  localMat: Matrix4;
  localOffset: Vector3;
}

interface ChunkMemberPart {
  partIndex: number;
  localMat: Matrix4;
  localOffset: Vector3;
}

/** 失支撐整段傾斜倒塌中的上層建築塊（單一剛體帶慣性傾倒，撞地後整體碎裂） */
interface CollapseChunk {
  buildingId: number;
  buildingName: string;
  body: RigidBody;
  hy: number;
  radius: number;
  age: number;
  prevVy: number;
  bricks: ChunkMemberBrick[];
  parts: ChunkMemberPart[];
}

const MAT_KINDS: readonly BrickMaterialKind[] = ['stone', 'moss', 'trim'];
const FALL_KILL_Y = -26;
const MAX_EXPLOSION_SPEED = 14.0;
const MAX_HORIZ_SPEED = 13.5;
const MAX_UP_SPEED = 9.0;
const MIN_UP_SPEED = -6.0;

/**
 * 可破壞古堡建築系統：
 * - 靜止磚塊使用倒角幾何（3 個 InstancedMesh）搭配 7 個可破壞建築細節部件（尖頂、拱窗、木門）
 * - 支援載入時預切割 Voronoi 兩段式碎裂（爆心直接粉碎、外圍整磚脫落撞地再碎）
 * - 支援失支撐上層整段傾斜倒塌、尖頂成件墜落碎裂、暖灰夕陽軟塵雲與 `onCollapse` 事件回呼
 */
export class DestructionSystem {
  readonly group = new Group();
  /** 建築結構倒塌事件回呼（供外部系統訂閱低頻鏡頭震動或倒塌音效，本系統不直接改鏡頭） */
  onCollapse: ((event: CollapseEvent) => void) | null = null;

  private readonly buildings: BuildingData[];
  private readonly buildingNames = new Map<number, string>();
  private readonly bricks: BrickRuntime[] = [];
  private readonly buildingBricks: number[][] = [];
  private readonly buildingLayerTotals: Map<number, number>[] = [];
  private readonly staticColliders: StaticColliderRuntime[] = [];
  private readonly zoneMeshes: Record<BrickZone, Record<BrickMaterialKind, InstancedMesh>>;
  private readonly allBrickMeshes: InstancedMesh[] = [];
  private readonly brickGeo: BufferGeometry;
  private readonly simpleBrickGeo: BufferGeometry;
  private readonly matSet: DestructionMaterialSet;
  private readonly shardPool: FractureShardPool;
  private readonly archParts: ArchPartManager;
  private readonly decor: CastleDecor;
  private readonly particles = new DebrisParticles();
  private readonly debrisPool: ObjectPool<DebrisRecord>;
  private readonly activeDebris: DebrisRecord[] = [];
  private readonly collapseChunks: CollapseChunk[] = [];
  private readonly dirtyMeshes = new Set<InstancedMesh>();
  private quality: QualityLevel = 'medium';
  private terrainDeformer: TerrainDeformer | null = null;
  private terrainClock = 0;
  private lastSmallExplodeTime = -99;
  private readonly lastSmallExplodePos = new Vector3();
  private lastTrenchTime = -99;
  private readonly lastTrenchPos = new Vector3();
  private readonly tmpDir = new Vector3();
  private readonly tmpMid = new Vector3();

  private readonly tmpMat = new Matrix4();
  private readonly tmpChunkMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  /** 碎片撞擊音效位置（獨立暫存，避免同 tmpPos 互相覆寫） */
  private readonly tmpSfxPos = new Vector3();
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
    this.brickGeo = buildBeveledBrickGeo();
    this.simpleBrickGeo = buildSimpleBrickGeo();
    this.matSet = createDestructionMaterials();
    this.shardPool = new FractureShardPool(this.physics, this.matSet);
    this.archParts = new ArchPartManager(this.physics, this.buildings, this.matSet, this.shardPool, this.particles);

    const counts: Record<BrickZone, Record<BrickMaterialKind, number>> = {
      mainNorth: { stone: 0, moss: 0, trim: 0 },
      mainSouth: { stone: 0, moss: 0, trim: 0 },
      satellites: { stone: 0, moss: 0, trim: 0 },
    };
    const pendingBricks: { spec: BrickSpec; zone: BrickZone; meshIdx: number }[] = [];
    for (const b of this.buildings) {
      this.buildingNames.set(b.id, b.name);
      this.buildingBricks[b.id] = [];
      const layerTotals = new Map<number, number>();
      this.buildingLayerTotals[b.id] = layerTotals;
      const zone = zoneForBuilding(b.id);
      for (const spec of b.bricks) {
        const brickIndex = pendingBricks.length;
        pendingBricks.push({ spec, zone, meshIdx: counts[zone][spec.material]++ });
        this.buildingBricks[b.id]!.push(brickIndex);
        layerTotals.set(spec.layer, (layerTotals.get(spec.layer) ?? 0) + 1);
      }
    }

    const makeZone = (zone: BrickZone): Record<BrickMaterialKind, InstancedMesh> => ({
      stone: this.createBrickMesh(zone, 'stone', counts[zone].stone),
      moss: this.createBrickMesh(zone, 'moss', counts[zone].moss),
      trim: this.createBrickMesh(zone, 'trim', counts[zone].trim),
    });
    this.zoneMeshes = {
      mainNorth: makeZone('mainNorth'),
      mainSouth: makeZone('mainSouth'),
      satellites: makeZone('satellites'),
    };
    for (const z of BRICK_ZONES) {
      for (const k of MAT_KINDS) {
        const m = this.zoneMeshes[z][k];
        this.allBrickMeshes.push(m);
        this.group.add(m);
      }
    }
    for (const pb of pendingBricks) {
      this.bricks.push({
        spec: pb.spec,
        zone: pb.zone,
        mesh: this.zoneMeshes[pb.zone][pb.spec.material],
        meshIdx: pb.meshIdx,
        state: 0,
      });
    }
    this.group.add(this.archParts.group, this.shardPool.group);

    const allBanners = this.buildings.flatMap((b) => b.banners);
    const allWaterfalls = this.buildings.flatMap((b) => b.waterfalls);
    this.decor = new CastleDecor(this.physics, allBanners, allWaterfalls);
    this.group.add(this.decor.group, this.particles.group);

    this.debrisPool = new ObjectPool<DebrisRecord>(
      () => ({
        brickIndex: -1, body: null, age: 0, prevVy: 0,
        canShatterOnImpact: false, landedPuffDone: false, fading: false, fadeTimer: 0, fadeDuration: 1.2,
      }),
      (item) => {
        item.brickIndex = -1; item.body = null; item.age = 0; item.prevVy = 0;
        item.canShatterOnImpact = false; item.landedPuffDone = false;
        item.fading = false; item.fadeTimer = 0; item.fadeDuration = 1.2;
      },
      256,
    );

    this.rebuildAllStatic();
  }

  /** 掛載地形變形系統，令大招／隕石／火爆／風旋自動透過既有破壞入口刻劃地形 */
  setTerrainDeformer(deformer: TerrainDeformer | null): void {
    this.terrainDeformer = deformer;
  }

  /** 依爆炸半徑與力道映射至地形變形印記（不修改 src/skills/**，於破壞入口統一觸發） */
  private triggerTerrainFromExplode(center: Vector3, radius: number, force: number): void {
    const def = this.terrainDeformer;
    if (!def) return;
    const groundY = sampleIslandHeight(center.x, center.z);
    // 高空爆炸（例如大招光束中段空中爆點或高塔頂部）不直接炸穿地面
    if (center.y > groundY + 3.0) return;

    if (radius >= 8.5) {
      // F 鍵星劍大招終結爆破：r 8 m、深 3.5 m、玻璃態熔岩坑底
      def.stamp('crater', center, 8.0, 3.5, undefined, { glassy: true });
    } else if (radius >= 6.5) {
      if (force >= 12.8) {
        // 土元素隕石墜落：r 6 m、深 2.5 m
        def.stamp('crater', center, 6.0, 2.5);
      } else {
        // 星劍大招持續段連爆：預先燒蝕淺熔坑，最終由終結段擴成 8 m 巨坑
        def.stamp('crater', center, 5.2, 0.95, undefined, { glassy: true });
      }
    } else if (radius >= 3.5) {
      // 火龍捲爆裂／落雷中爆：淺焦灼坑（0.3 m）
      def.stamp('scorch', center, Math.min(4.2, radius * 0.9), 0.3);
    } else if (radius >= 1.8) {
      // 沿路徑連續小爆：兩點間距 1.2–12 m 且間隔 ≤ 0.45 s → 刻出淺溝槽
      const dt = this.terrainClock - this.lastSmallExplodeTime;
      if (dt > 0 && dt <= 0.45) {
        const dx = center.x - this.lastSmallExplodePos.x;
        const dz = center.z - this.lastSmallExplodePos.z;
        const segLen = Math.hypot(dx, dz);
        if (segLen >= 1.2 && segLen <= 12.0) {
          this.tmpDir.set(dx / segLen, 0, dz / segLen);
          this.tmpMid.set(
            (center.x + this.lastSmallExplodePos.x) * 0.5,
            groundY,
            (center.z + this.lastSmallExplodePos.z) * 0.5,
          );
          def.stamp('trench', this.tmpMid, 1.7, 0.38, this.tmpDir, { length: segLen + 1.2 });
        }
      }
      this.lastSmallExplodeTime = this.terrainClock;
      this.lastSmallExplodePos.copy(center);
    }
  }

  /** 將彈坑內破裂的倒角石板轉為物理碎片（重用既有 FractureShardPool，零額外 draw call） */
  spawnFloorTileDebris(
    x: number, y: number, z: number,
    sx: number, sy: number, sz: number,
    yaw: number, colorHex: number,
    vx: number, vy: number, vz: number,
  ): void {
    this.tmpVec.set(vx, vy, vz);
    this.clampDebrisVelocity(this.tmpVec);
    this.shardPool.spawnStoneShatter(x, y, z, yaw, sx, Math.max(0.18, sy * 1.4), sz, colorHex, this.tmpVec, 'chunk', 1);
    this.enforceDebrisLimit();
  }

  /** 將彈坑內遭波及的木箱／木桶／柵欄炸成物理木片 */
  spawnWoodPropDebris(x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    this.tmpVec.set(vx, vy, vz);
    this.clampDebrisVelocity(this.tmpVec);
    this.shardPool.spawnWoodShatter(x, y, z, Math.random() * Math.PI * 2, 0.9, 0.9, this.tmpVec, 3);
    this.enforceDebrisLimit();
  }

  /**
   * 地形淘空建築地基檢查：
   * 當彈坑使建築底層磚塊腳下地面下降超過 0.35 m 時，將失去承托的基磚轉為落坑動態剛體，
   * 並呼叫既有 afterDamage／supportCheck 令整座失支撐的塔樓或城牆自然傾斜倒塌。
   */
  applyTerrainUndercut(center: Vector3, radius: number, depth: number): number {
    if (depth < 0.45) return 0;
    const checkR2 = (radius * 1.08) * (radius * 1.08);
    const affectedBuildings = new Set<number>();
    const minDamagedLayer = new Map<number, number>();
    let undercut = 0;

    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i]!;
      if (br.state !== 0 || br.spec.layer > 1) continue;
      const s = br.spec;
      const dx = s.x - center.x;
      const dz = s.z - center.z;
      if (dx * dx + dz * dz > checkR2) continue;
      const newGroundY = sampleIslandHeight(s.x, s.z);
      // 磚底懸空超過 0.35 m 即視為地基被淘空
      if (s.y - s.sy * 0.5 > newGroundY + 0.35) {
        const dist = Math.hypot(dx, dz) || 1;
        this.tmpVec.set((dx / dist) * -1.4 + (Math.random() - 0.5) * 0.8, -0.6, (dz / dist) * -1.4 + (Math.random() - 0.5) * 0.8);
        this.activateBrick(i, this.tmpVec, true, true);
        affectedBuildings.add(s.buildingId);
        const prevMin = minDamagedLayer.get(s.buildingId) ?? 999;
        if (s.layer < prevMin) minDamagedLayer.set(s.buildingId, s.layer);
        undercut++;
      }
    }

    if (undercut > 0) {
      this.afterDamage(affectedBuildings, minDamagedLayer, center);
    }
    return undercut;
  }

  /** 依畫質動態調整磚塊倒角 LOD、建築小裝飾、碎片陰影與塵雲粒子密度 */
  setQuality(level: QualityLevel): void {
    this.quality = level;
    this.particles.setQuality(level);
    // 僅高畫質對碎片開陰影；中／低畫質排除細碎片陰影投射
    this.shardPool.setShadowsEnabled(level === 'high');
    this.archParts.setQuality(level);
    // 中畫質：主島近景建築保持完整 44 面倒角磚、遠距拱橋與衛星島改用 12 面精簡磚（省 73%）
    const mainGeo = level === 'low' ? this.simpleBrickGeo : this.brickGeo;
    const satGeo = level === 'high' ? this.brickGeo : this.simpleBrickGeo;
    for (const k of MAT_KINDS) {
      this.zoneMeshes.mainNorth[k].geometry = mainGeo;
      this.zoneMeshes.mainSouth[k].geometry = mainGeo;
      this.zoneMeshes.satellites[k].geometry = satGeo;
    }
  }

  private createBrickMesh(zone: BrickZone, kind: BrickMaterialKind, count: number): InstancedMesh {
    const geo = zone === 'satellites' ? this.simpleBrickGeo : this.brickGeo;
    const mesh = new InstancedMesh(geo, this.matSet.bricks[kind], Math.max(1, count));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.frustumCulled = true;
    mesh.name = `bricks_${zone}_${kind}`;
    return mesh;
  }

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
      br.mesh.setMatrixAt(br.meshIdx, this.tmpMat);
      br.mesh.setColorAt(br.meshIdx, col.setHex(s.color));
    }
    for (const m of this.allBrickMeshes) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      if (m.count > 0) {
        m.computeBoundingSphere();
        // 外擴 14 m 以涵蓋飛散動態碎磚，同時維持空間分區視錐剔除
        if (m.boundingSphere) m.boundingSphere.radius += 14;
      }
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
        const colDesc = spec.shape === 'cylinder'
          ? this.physics.R.ColliderDesc.cylinder(spec.hy, spec.hx)
          : this.physics.R.ColliderDesc.cuboid(spec.hx, spec.hy, spec.hz);
        this.physics.world.createCollider(
          colDesc.setCollisionGroups(CollisionGroups.structure),
          body,
        );
        this.staticColliders.push({ spec, body });
      }
    }
  }

  private clampDebrisVelocity(v: Vector3): void {
    const hLen = Math.hypot(v.x, v.z);
    if (hLen > MAX_HORIZ_SPEED) {
      const s = MAX_HORIZ_SPEED / hLen;
      v.x *= s; v.z *= s;
    }
    v.y = Math.max(MIN_UP_SPEED, Math.min(MAX_UP_SPEED, v.y));
  }

  /**
   * 球形爆炸破壞 API（兩段式真實碎裂）：
   * - 爆心附近石塊直接裂成載入時預切割的 Voronoi 凸碎片（帶淺色內部斷面）
   * - 外圍石塊整件鬆脫拋出，跌落撞地時再二次碎裂並揚起塵土
   * - 同步炸碎或震脫範圍內木門、拱窗與塔頂尖頂，並檢查上層結構整段倒塌
   */
  /** 每次爆破通知（中心、半徑）：ArenaLevel 接去打碎場景道具（木箱、木桶、木欄、石燈籠） */
  onExplode: ((center: Vector3, radius: number) => void) | null = null;

  explode(center: Vector3, radius: number, force: number, upward = 0.38): number {
    this.onExplode?.(center, radius);
    const r2 = radius * radius;
    const safeRadius = Math.max(0.01, radius);
    const effForce = Math.max(1, Math.min(force, MAX_EXPLOSION_SPEED));
    const upFactor = Math.max(0, Math.min(0.8, upward));
    const affectedBuildings = new Set<number>();
    const minDamagedLayer = new Map<number, number>();
    const isLow = this.quality === 'low';
    let shardBudget = isLow ? 64 : 140;
    let broken = 0;

    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i]!;
      if (br.state !== 0) continue;
      const s = br.spec;
      const dx = s.x - center.x, dy = s.y - center.y, dz = s.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;

      const dist = Math.sqrt(d2);
      const normDist = dist / safeRadius;
      const falloff = Math.pow(Math.max(0.18, 1 - normDist), 1.25);
      const nearBoost = normDist < 0.35 && Math.random() < 0.25 ? 1.22 : 1.0;
      const speed = effForce * falloff * (0.72 + Math.random() * 0.5) * nearBoost;
      const invD = dist > 0.05 ? 1 / dist : 0;

      this.tmpVec.set(
        (dx * invD + (Math.random() - 0.5) * 0.35) * speed,
        (dy * invD * 0.45 + upFactor) * speed + (Math.random() - 0.35) * 1.4,
        (dz * invD + (Math.random() - 0.5) * 0.35) * speed,
      );
      this.clampDebrisVelocity(this.tmpVec);

      // 爆心 58% 內直接預切割粉碎；外圍 42% 整塊鬆脫，落地撞擊再二次碎裂
      if (normDist <= 0.58 && shardBudget > 0) {
        const pieces = isLow ? 3 : normDist < 0.32 ? 5 : 4;
        shardBudget -= this.shatterStaticBrick(i, this.tmpVec, 'blast', Math.min(pieces, shardBudget));
      } else {
        this.activateBrick(i, this.tmpVec, false, true);
      }

      affectedBuildings.add(s.buildingId);
      const prevMin = minDamagedLayer.get(s.buildingId) ?? 999;
      if (s.layer < prevMin) minDamagedLayer.set(s.buildingId, s.layer);
      broken++;
    }

    // 同步破壞範圍內的拱窗、木門與尖頂部件
    broken += this.archParts.explodeInRadius(center, radius, effForce, upFactor, isLow, affectedBuildings, minDamagedLayer);

    // 推開半徑內已在飛行的整磚與 Voronoi 碎片
    for (const rec of this.activeDebris) {
      if (!rec.body) continue;
      const t = rec.body.translation();
      const dx = t.x - center.x, dy = t.y - center.y, dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const dist = Math.sqrt(d2);
      const invD = dist > 0.05 ? 1 / dist : 0;
      const addSpd = effForce * Math.max(0.15, 1 - dist / safeRadius) * 0.45;
      const cur = rec.body.linvel();
      this.tmpVec.set(cur.x + dx * invD * addSpd, cur.y + (dy * invD * 0.4 + upFactor * 0.6) * addSpd, cur.z + dz * invD * addSpd);
      this.clampDebrisVelocity(this.tmpVec);
      rec.body.wakeUp();
      rec.body.setLinvel({ x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z }, true);
    }
    this.shardPool.explodePush(center, radius, effForce, upFactor);

    if (broken > 0) {
      this.particles.spawnExplosionDust(center.x, center.y, center.z, radius, Math.min(1.5, 0.7 + broken * 0.015));
      gameAudio.play('buildingBreak', center, Math.min(1, broken / 25));
      this.afterDamage(affectedBuildings, minDamagedLayer, center);
    }
    this.triggerTerrainFromExplode(center, radius, force);
    return broken;
  }

  /** 龍捲旋渦力：同時作用於整塊動態磚與 Voronoi 預切割碎片 */
  swirlDebris(center: Vector3, radius: number, tangentSpeed: number, upSpeed: number, radialPull = -1.2): void {
    const r2 = radius * radius;
    const safeR = Math.max(0.01, radius);
    for (const rec of this.activeDebris) {
      if (!rec.body) continue;
      const t = rec.body.translation();
      const dx = t.x - center.x, dy = t.y - center.y, dz = t.z - center.z;
      const h2 = dx * dx + dz * dz;
      if (h2 > r2 || dy < -2 || dy > 14) continue;
      const hDist = Math.sqrt(h2);
      const falloff = Math.max(0.2, 1 - hDist / safeR);
      const invH = hDist > 0.08 ? 1 / hDist : 0;
      const rx = dx * invH, rz = dz * invH;
      const outBias = dy > 4.5 ? Math.abs(radialPull) * 1.4 : radialPull;
      const cur = rec.body.linvel();
      this.tmpVec.set(cur.x + (-rz * tangentSpeed + rx * outBias) * falloff, cur.y + upSpeed * falloff, cur.z + (rx * tangentSpeed + rz * outBias) * falloff);
      this.clampDebrisVelocity(this.tmpVec);
      rec.body.wakeUp();
      rec.body.setLinvel({ x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z }, true);
    }
    this.shardPool.swirlInRadius(center, radius, tangentSpeed, upSpeed, radialPull);
  }

  /** 檢查指定球體半徑內是否存在未破壞的靜止建築磚塊 */
  hasStaticBrickInRadius(center: Vector3, radius: number): boolean {
    const r2 = radius * radius;
    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i]!;
      if (br.state !== 0) continue;
      const s = br.spec;
      const dx = s.x - center.x, dy = s.y - center.y, dz = s.z - center.z;
      if (dx * dx + dy * dy + dz * dz <= r2) return true;
    }
    return false;
  }

  /** 向前推進半徑內的動態碎磚與預切割碎片 */
  pushDebris(center: Vector3, radius: number, dir: Vector3, forwardSpeed: number, upSpeed = 2.6): void {
    const r2 = radius * radius;
    const safeR = Math.max(0.01, radius);
    for (const rec of this.activeDebris) {
      if (!rec.body) continue;
      const t = rec.body.translation();
      const dx = t.x - center.x, dy = t.y - center.y, dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const falloff = Math.max(0.25, 1 - Math.sqrt(d2) / safeR);
      const cur = rec.body.linvel();
      this.tmpVec.set(cur.x + dir.x * forwardSpeed * falloff, cur.y + upSpeed * falloff, cur.z + dir.z * forwardSpeed * falloff);
      this.clampDebrisVelocity(this.tmpVec);
      rec.body.wakeUp();
      rec.body.setLinvel({ x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z }, true);
    }
    this.shardPool.pushInRadius(center, radius, dir, forwardSpeed, upSpeed);

    // 風刃旋風沿地面前進時（pushDebris r≥4、forwardSpeed≥4.5）於路徑犁出 0.4 m 淺溝槽
    if (this.terrainDeformer && radius >= 4.0 && forwardSpeed >= 4.5) {
      const groundY = sampleIslandHeight(center.x, center.z);
      if (center.y <= groundY + 3.0) {
        const dt = this.terrainClock - this.lastTrenchTime;
        const movedSq = (center.x - this.lastTrenchPos.x) ** 2 + (center.z - this.lastTrenchPos.z) ** 2;
        if (dt > 0.35 || movedSq >= 3.24) {
          this.lastTrenchTime = this.terrainClock;
          this.lastTrenchPos.copy(center);
          this.terrainDeformer.stamp('trench', center, 1.85, 0.4, dir, { length: 3.4 });
        }
      }
    }
  }

  /** 沿線段切割破壞 API（冰川突刺／天降光柱／除錯右鍵切割） */
  slice(start: Vector3, end: Vector3, width: number, force: number): number {
    const abx = end.x - start.x, aby = end.y - start.y, abz = end.z - start.z;
    const abLen2 = Math.max(0.0001, abx * abx + aby * aby + abz * abz);
    const halfW2 = (width * 0.5) * (width * 0.5);
    const effForce = Math.max(1, Math.min(force, MAX_EXPLOSION_SPEED));
    const affectedBuildings = new Set<number>();
    const minDamagedLayer = new Map<number, number>();
    const isLow = this.quality === 'low';
    let shardBudget = isLow ? 48 : 96;
    let broken = 0;

    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i]!;
      if (br.state !== 0) continue;
      const s = br.spec;
      const t = Math.max(0, Math.min(1, ((s.x - start.x) * abx + (s.y - start.y) * aby + (s.z - start.z) * abz) / abLen2));
      const dx = s.x - (start.x + abx * t);
      const dy = s.y - (start.y + aby * t);
      const dz = s.z - (start.z + abz * t);
      if (dx * dx + dz * dz > halfW2 || Math.abs(dy) > width * 1.1) continue;

      const sideLen = Math.hypot(dx, dz) || 1;
      const randMul = 0.75 + Math.random() * 0.45;
      this.tmpVec.set(
        (dx / sideLen) * effForce * 0.62 * randMul + (Math.random() - 0.5) * 1.6,
        effForce * 0.36 * randMul + Math.random() * 1.4,
        (dz / sideLen) * effForce * 0.62 * randMul + (Math.random() - 0.5) * 1.6,
      );
      this.clampDebrisVelocity(this.tmpVec);
      if (shardBudget > 0 && Math.random() < 0.65) {
        shardBudget -= this.shatterStaticBrick(i, this.tmpVec, 'chunk', Math.min(isLow ? 2 : 3, shardBudget));
      } else {
        this.activateBrick(i, this.tmpVec, false, true);
      }
      affectedBuildings.add(s.buildingId);
      const prevMin = minDamagedLayer.get(s.buildingId) ?? 999;
      if (s.layer < prevMin) minDamagedLayer.set(s.buildingId, s.layer);
      broken++;
    }

    broken += this.archParts.sliceAlongSegment(start, end, width, effForce, isLow, affectedBuildings, minDamagedLayer);
    const mid = new Vector3((start.x + end.x) * 0.5, (start.y + end.y) * 0.5, (start.z + end.z) * 0.5);
    if (broken > 0) {
      this.particles.spawnExplosionDust(mid.x, mid.y, mid.z, Math.max(2.2, width), 0.85);
      this.afterDamage(affectedBuildings, minDamagedLayer, mid);
    }
    return broken;
  }

  /** 移除失效靜態碰撞體、偵測整段失支撐傾倒與塔頂尖頂脫落，並更新旗幡與瀑布 */
  private afterDamage(
    affectedBuildings: Set<number>,
    minDamagedLayer: Map<number, number>,
    impactCenter: Vector3,
  ): void {
    if (affectedBuildings.size === 0) return;

    // 僅移除實際已有磚塊受損落入該碰撞盒範圍（含旋轉局部空間）的靜態碰撞體，保留完好牆段碰撞避免穿模
    for (const sc of this.staticColliders) {
      if (!sc.body || !affectedBuildings.has(sc.spec.buildingId)) continue;
      const sp = sc.spec;
      const minL = minDamagedLayer.get(sp.buildingId) ?? 999;
      if (sp.maxLayer < minL) continue;
      const indices = this.buildingBricks[sp.buildingId];
      if (!indices) continue;
      const c = Math.cos(-sp.yaw);
      const s = Math.sin(-sp.yaw);
      let hitBox = false;
      for (const idx of indices) {
        const br = this.bricks[idx]!;
        if (br.state === 0) continue;
        const bs = br.spec;
        if (bs.layer < sp.minLayer || bs.layer > sp.maxLayer) continue;
        const dx = bs.x - sp.x;
        const dy = bs.y - sp.y;
        const dz = bs.z - sp.z;
        if (Math.abs(dy) > sp.hy + bs.sy * 0.5 + 0.15) continue;
        if (sp.shape === 'cylinder') {
          if (Math.hypot(dx, dz) <= sp.hx + Math.max(bs.sx, bs.sz) * 0.5 + 0.2) {
            hitBox = true;
            break;
          }
          continue;
        }
        const lx = dx * c + dz * s;
        const lz = -dx * s + dz * c;
        if (Math.abs(lx) <= sp.hx + bs.sx * 0.5 + 0.2 && Math.abs(lz) <= sp.hz + bs.sz * 0.5 + 0.2) {
          hitBox = true;
          break;
        }
      }
      if (hitBox) {
        this.physics.world.removeRigidBody(sc.body);
        sc.body = null;
      }
    }

    if (this.tuning.supportCheck) {
      const supportR2 = 0.92 * 0.92;
      const minLayerSupportRatio = 0.36;
      for (const bid of affectedBuildings) {
        const indices = this.buildingBricks[bid];
        const layerTotals = this.buildingLayerTotals[bid];
        if (!indices || !layerTotals) continue;

        const byLayer = new Map<number, number[]>();
        let maxLayer = 0;
        let sumX = 0, sumZ = 0, staticCount = 0;
        for (const idx of indices) {
          const br = this.bricks[idx]!;
          if (br.state !== 0) continue;
          const l = br.spec.layer;
          if (l > maxLayer) maxLayer = l;
          sumX += br.spec.x; sumZ += br.spec.z; staticCount++;
          let arr = byLayer.get(l);
          if (!arr) { arr = []; byLayer.set(l, arr); }
          arr.push(idx);
        }

        // 計算整棟建築傾倒方向（背向爆心，讓上層整段順勢傾側）
        let tiltX = 0, tiltZ = 1;
        if (staticCount > 0) {
          const dx = sumX / staticCount - impactCenter.x;
          const dz = sumZ / staticCount - impactCenter.z;
          const len = Math.hypot(dx, dz);
          if (len > 0.25) { tiltX = dx / len; tiltZ = dz / len; }
          else { const a = Math.random() * Math.PI * 2; tiltX = Math.cos(a); tiltZ = Math.sin(a); }
        }

        // 找出首個支撐不足 36% 的樓層：其上方整段改為「成段傾斜倒塌」，不再逐磚瞬間散落
        let collapseStartLayer = -1;
        for (let l = 1; l <= maxLayer; l++) {
          const below = byLayer.get(l - 1) ?? [];
          const belowOrig = layerTotals.get(l - 1) ?? 0;
          if (belowOrig > 0 && below.length / belowOrig < minLayerSupportRatio) {
            collapseStartLayer = l;
            break;
          }
        }

        const bParts = this.archParts.buildingParts[bid] ?? [];
        if (collapseStartLayer >= 0) {
          // 整段倒塌層以上的靜態碰撞盒同步移除，避免上層傾倒後留下空中不可見碰撞盒
          for (const sc of this.staticColliders) {
            if (sc.body && sc.spec.buildingId === bid && sc.spec.maxLayer >= collapseStartLayer) {
              this.physics.world.removeRigidBody(sc.body);
              sc.body = null;
            }
          }
          const upperBricks: number[] = [];
          for (let l = collapseStartLayer; l <= maxLayer; l++) {
            const arr = byLayer.get(l);
            if (arr) for (const idx of arr) upperBricks.push(idx);
          }
          const upperParts: number[] = [];
          for (const pIdx of bParts) {
            const p = this.archParts.parts[pIdx]!;
            if (p.state !== 0) continue;
            if (p.spec.isRoof) {
              // 塔頂尖頂獨立成件帶傾角滑落，落地時再整頂碎裂
              this.tmpVec.set(tiltX * 2.2, 0.35, tiltZ * 2.2);
              this.archParts.detachAsDynamic(pIdx, this.tmpVec, tiltZ * 1.35, (Math.random() - 0.5) * 0.6, -tiltX * 1.35, this.onCollapse);
            } else if (p.spec.supportLayer >= collapseStartLayer - 1) {
              upperParts.push(pIdx);
            }
          }
          if (upperBricks.length >= 8) {
            this.spawnCollapseChunk(bid, upperBricks, upperParts, tiltX, tiltZ);
          } else {
            for (const idx of upperBricks) {
              this.tmpVec.set(tiltX * 1.6, -0.2, tiltZ * 1.6);
              this.activateBrick(idx, this.tmpVec, true, true);
            }
            for (const pIdx of upperParts) {
              this.tmpVec.set(tiltX * 1.6, -0.2, tiltZ * 1.6);
              this.archParts.detachAsDynamic(pIdx, this.tmpVec, tiltZ * 1.2, 0.2, -tiltX * 1.2);
            }
          }
        }

        // 檢查未整段倒塌的局部懸空磚塊與懸空細節部件（窗框／木門／尖頂）
        const checkMax = collapseStartLayer >= 0 ? collapseStartLayer - 1 : maxLayer;
        const baseLayer = Math.max(1, minDamagedLayer.get(bid) ?? 1);
        for (let l = baseLayer; l <= checkMax; l++) {
          const curr = byLayer.get(l);
          const below = byLayer.get(l - 1) ?? [];
          if (!curr) continue;
          for (const idx of curr) {
            const br = this.bricks[idx]!;
            if (br.state !== 0) continue;
            let supported = false;
            for (const bIdx of below) {
              const bBr = this.bricks[bIdx]!;
              if (bBr.state !== 0) continue;
              const dx = br.spec.x - bBr.spec.x, dz = br.spec.z - bBr.spec.z;
              if (dx * dx + dz * dz <= supportR2) { supported = true; break; }
            }
            if (!supported) {
              this.tmpVec.set(tiltX * 1.1 + (Math.random() - 0.5) * 0.5, -0.25, tiltZ * 1.1 + (Math.random() - 0.5) * 0.5);
              this.activateBrick(idx, this.tmpVec, true, true);
            }
          }
        }
        // 局部檢查仍靜止的屋頂與窗門是否已失去附近靜止磚支撐
        for (const pIdx of bParts) {
          const p = this.archParts.parts[pIdx]!;
          if (p.state !== 0) continue;
          const s = p.spec;
          const hR = s.isRoof ? Math.max(2.6, s.sx * 0.52) : Math.max(1.4, s.sx * 0.9);
          const vR = s.isRoof ? Math.max(2.6, s.sy * 0.65) : Math.max(1.5, s.sy * 0.7);
          if (!this.hasStaticBrickNear(bid, s.x, s.y - (s.isRoof ? s.sy * 0.48 : 0), s.z, hR, vR)) {
            this.tmpVec.set(tiltX * 1.8, 0.1, tiltZ * 1.8);
            this.archParts.detachAsDynamic(pIdx, this.tmpVec, tiltZ * 1.25, 0.25, -tiltX * 1.25, this.onCollapse);
          }
        }
      }
    }

    this.decor.syncWithDamage(
      affectedBuildings,
      (bid, x, y, z) => this.hasStaticBrickNear(bid, x, y, z, 1.9, 1.5),
      (bid) => this.getBuildingTopStaticY(bid),
      impactCenter,
    );
  }

  /** 將失支撐的上層牆體／塔身打包為單一剛體傾斜倒落（帶慣性翻倒，落地再整片碎裂） */
  private spawnCollapseChunk(
    buildingId: number, brickIds: number[], partIds: number[], tiltX: number, tiltZ: number,
  ): void {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let sumX = 0, sumY = 0, sumZ = 0;
    for (const idx of brickIds) {
      const s = this.bricks[idx]!.spec;
      sumX += s.x; sumY += s.y; sumZ += s.z;
      if (s.x - s.sx * 0.5 < minX) minX = s.x - s.sx * 0.5;
      if (s.x + s.sx * 0.5 > maxX) maxX = s.x + s.sx * 0.5;
      if (s.y - s.sy * 0.5 < minY) minY = s.y - s.sy * 0.5;
      if (s.y + s.sy * 0.5 > maxY) maxY = s.y + s.sy * 0.5;
      if (s.z - s.sz * 0.5 < minZ) minZ = s.z - s.sz * 0.5;
      if (s.z + s.sz * 0.5 > maxZ) maxZ = s.z + s.sz * 0.5;
    }
    const cx = sumX / brickIds.length;
    const cy = sumY / brickIds.length;
    const cz = sumZ / brickIds.length;
    const hx = Math.max(0.7, (maxX - minX) * 0.44);
    const hy = Math.max(0.7, (maxY - minY) * 0.45);
    const hz = Math.max(0.7, (maxZ - minZ) * 0.44);

    const body = this.physics.world.createRigidBody(
      this.physics.R.RigidBodyDesc.dynamic()
        .setTranslation(cx, cy, cz)
        .setLinearDamping(0.08)
        .setAngularDamping(0.14)
        .setCanSleep(false),
    );
    this.physics.world.createCollider(
      this.physics.R.ColliderDesc.cuboid(hx, hy, hz)
        .setDensity(1.6)
        .setRestitution(0.08)
        .setFriction(0.72)
        .setCollisionGroups(CollisionGroups.debris),
      body,
    );
    // 施加沿背離爆心方向的翻倒角速度，呈現真實高塔／城牆緩慢傾斜加速倒下的慣性感
    body.setLinvel({ x: tiltX * 1.45, y: -0.25, z: tiltZ * 1.45 }, true);
    const tipRate = 1.05 + Math.random() * 0.35;
    body.setAngvel({ x: tiltZ * tipRate, y: (Math.random() - 0.5) * 0.25, z: -tiltX * tipRate }, true);

    const memberBricks: ChunkMemberBrick[] = [];
    for (const idx of brickIds) {
      const br = this.bricks[idx]!;
      br.state = 3;
      const s = br.spec;
      const offset = new Vector3(s.x - cx, s.y - cy, s.z - cz);
      const q = new Quaternion().setFromAxisAngle(this.upAxis, s.yaw);
      const localMat = new Matrix4().compose(offset, q, new Vector3(s.sx, s.sy, s.sz));
      memberBricks.push({ brickIndex: idx, localMat, localOffset: offset });
    }
    const memberParts: ChunkMemberPart[] = [];
    for (const pIdx of partIds) {
      const p = this.archParts.parts[pIdx]!;
      p.state = 3;
      const s = p.spec;
      const offset = new Vector3(s.x - cx, s.y - cy, s.z - cz);
      const q = new Quaternion().setFromAxisAngle(this.upAxis, s.yaw);
      const localMat = new Matrix4().compose(offset, q, new Vector3(s.sx, s.sy, s.sz));
      memberParts.push({ partIndex: pIdx, localMat, localOffset: offset });
    }

    const bName = this.buildingNames.get(buildingId) ?? `building_${buildingId}`;
    const radius = Math.max(2.2, Math.hypot(hx, hz));
    this.collapseChunks.push({
      buildingId, buildingName: bName, body, hy, radius, age: 0, prevVy: -0.25, bricks: memberBricks, parts: memberParts,
    });

    this.particles.spawnCollapseDust(cx, minY + 0.3, cz, radius * 1.15);
    if (this.onCollapse) {
      this.onCollapse({
        buildingId, buildingName: bName, position: new Vector3(cx, cy, cz),
        intensity: Math.min(1, 0.45 + brickIds.length / 260), phase: 'start', kind: 'section',
      });
    }
  }

  /** 傾倒整段撞擊地面瞬間：釋放整段剛體、生成大片塵雲並依效能預算炸散為 Voronoi 碎片與整磚 */
  private shatterCollapseChunk(chunk: CollapseChunk): void {
    const ct = chunk.body.translation();
    const cr = chunk.body.rotation();
    const cv = chunk.body.linvel();
    this.tmpPos.set(ct.x, ct.y, ct.z);
    this.tmpQuat.set(cr.x, cr.y, cr.z, cr.w);
    gameAudio.play('collapseCrash', this.tmpPos);
    this.physics.world.removeRigidBody(chunk.body);

    const isLow = this.quality === 'low';
    const maxDynamicSpawn = isLow ? 28 : 54;
    const stride = Math.max(1, Math.ceil(chunk.bricks.length / maxDynamicSpawn));
    let spawned = 0;

    for (let i = 0; i < chunk.bricks.length; i++) {
      const mb = chunk.bricks[i]!;
      const br = this.bricks[mb.brickIndex]!;
      const s = br.spec;
      const worldOff = mb.localOffset.clone().applyQuaternion(this.tmpQuat);
      const wx = ct.x + worldOff.x, wy = ct.y + worldOff.y, wz = ct.z + worldOff.z;

      if (i % stride === 0 && spawned < maxDynamicSpawn) {
        const outLen = Math.hypot(worldOff.x, worldOff.z) || 1;
        this.tmpVec.set(
          cv.x * 0.55 + (worldOff.x / outLen) * (2.2 + Math.random() * 2.8),
          Math.max(1.0, Math.abs(chunk.prevVy) * 0.25) + 0.8 + Math.random() * 2.4,
          cv.z * 0.55 + (worldOff.z / outLen) * (2.2 + Math.random() * 2.8),
        );
        this.clampDebrisVelocity(this.tmpVec);
        if (spawned % 2 === 0) {
          br.state = 2;
          br.mesh.setMatrixAt(br.meshIdx, this.zeroMat);
          this.dirtyMeshes.add(br.mesh);
          this.shardPool.spawnStoneShatter(wx, wy, wz, s.yaw, s.sx, s.sy, s.sz, s.color, this.tmpVec, 'chunk', isLow ? 2 : 3);
        } else {
          br.state = 0;
          this.activateBrickAt(mb.brickIndex, wx, wy, wz, this.tmpQuat, this.tmpVec, true, false);
        }
        spawned++;
      } else {
        br.state = 2;
        br.mesh.setMatrixAt(br.meshIdx, this.zeroMat);
        this.dirtyMeshes.add(br.mesh);
      }
    }

    for (const mp of chunk.parts) {
      const worldOff = mp.localOffset.clone().applyQuaternion(this.tmpQuat);
      this.tmpVec.set(cv.x * 0.5, Math.max(1.2, Math.abs(chunk.prevVy) * 0.3), cv.z * 0.5);
      this.archParts.shatterPartAt(mp.partIndex, ct.x + worldOff.x, ct.y + worldOff.y, ct.z + worldOff.z, this.tmpVec, isLow);
    }

    this.particles.spawnCollapseDust(ct.x, Math.max(sampleIslandHeight(ct.x, ct.z), ct.y - chunk.hy * 0.5), ct.z, chunk.radius * 1.45);
    if (this.onCollapse) {
      this.onCollapse({
        buildingId: chunk.buildingId, buildingName: chunk.buildingName,
        position: new Vector3(ct.x, ct.y, ct.z),
        intensity: Math.min(1, 0.65 + chunk.bricks.length / 220), phase: 'impact', kind: 'section',
      });
    }
    this.enforceDebrisLimit();
  }

  /** 將靜止磚隱藏並原地爆成多件預切割 Voronoi 凸碎片，回傳實際生成碎片數 */
  private shatterStaticBrick(
    brickIndex: number, velocity: Vector3, pattern: 'blast' | 'chunk', maxCount: number,
  ): number {
    const br = this.bricks[brickIndex]!;
    if (br.state !== 0) return 0;
    br.state = 2;
    const s = br.spec;
    br.mesh.setMatrixAt(br.meshIdx, this.zeroMat);
    this.dirtyMeshes.add(br.mesh);
    const spawned = this.shardPool.spawnStoneShatter(s.x, s.y, s.z, s.yaw, s.sx, s.sy, s.sz, s.color, velocity, pattern, maxCount);
    this.enforceDebrisLimit();
    return spawned;
  }

  /** 將單塊靜止磚於原位轉為動態整磚剛體（外圍鬆脫，跌落撞地時可二次碎裂） */
  private activateBrick(
    brickIndex: number, velocity: Vector3, isCollapse: boolean, canShatterOnImpact: boolean,
  ): void {
    const s = this.bricks[brickIndex]!.spec;
    this.tmpQuat.setFromAxisAngle(this.upAxis, s.yaw);
    this.activateBrickAt(brickIndex, s.x, s.y, s.z, this.tmpQuat, velocity, isCollapse, canShatterOnImpact);
  }

  private activateBrickAt(
    brickIndex: number, wx: number, wy: number, wz: number, rotQuat: Quaternion,
    velocity: Vector3, isCollapse: boolean, canShatterOnImpact: boolean,
  ): void {
    const br = this.bricks[brickIndex]!;
    if (br.state !== 0) return;
    br.state = 1;
    const s = br.spec;
    const rec = this.debrisPool.acquire();
    if (!rec) return;

    const body = this.physics.world.createRigidBody(
      this.physics.R.RigidBodyDesc.dynamic()
        .setTranslation(wx, wy, wz)
        .setRotation({ x: rotQuat.x, y: rotQuat.y, z: rotQuat.z, w: rotQuat.w })
        .setLinearDamping(0.20)
        .setAngularDamping(0.32)
        .setCanSleep(true),
    );
    this.physics.world.createCollider(
      this.physics.R.ColliderDesc.cuboid(s.sx * 0.47, s.sy * 0.47, s.sz * 0.47)
        .setDensity(1.45)
        .setRestitution(0.16)
        .setFriction(0.74)
        .setCollisionGroups(CollisionGroups.debris),
      body,
    );
    body.setLinvel({ x: velocity.x, y: velocity.y, z: velocity.z }, true);
    const spin = isCollapse ? 2.2 : 5.4;
    body.setAngvel(
      { x: (Math.random() - 0.5) * spin, y: (Math.random() - 0.5) * spin, z: (Math.random() - 0.5) * spin },
      true,
    );

    rec.brickIndex = brickIndex;
    rec.body = body;
    rec.age = 0;
    rec.prevVy = velocity.y;
    rec.canShatterOnImpact = canShatterOnImpact;
    rec.landedPuffDone = false;
    rec.fading = false;
    rec.fadeTimer = 0;
    rec.fadeDuration = 1.2;
    this.activeDebris.push(rec);
    this.enforceDebrisLimit();
  }

  private hasStaticBrickNear(
    buildingId: number, x: number, y: number, z: number, horizR: number, vertR: number,
  ): boolean {
    const indices = this.buildingBricks[buildingId];
    if (!indices) return false;
    const r2 = horizR * horizR;
    for (const idx of indices) {
      const br = this.bricks[idx]!;
      if (br.state !== 0) continue;
      const s = br.spec;
      if (Math.abs(s.y - y) > vertR) continue;
      const dx = s.x - x, dz = s.z - z;
      if (dx * dx + dz * dz <= r2) return true;
    }
    return false;
  }

  /** 查詢指定中心半徑內的建築磚塊或動態碎片座標（供雷龍連鎖閃電等技能取樣） */
  findNearbyBricks(center: Vector3, radius: number, maxCount: number, minGap = 1.6): Vector3[] {
    const out: Vector3[] = [];
    if (maxCount <= 0) return out;
    const r2 = radius * radius;
    const gap2 = minGap * minGap;
    const tryPush = (x: number, y: number, z: number): void => {
      for (const p of out) {
        const dx = p.x - x, dy = p.y - y, dz = p.z - z;
        if (dx * dx + dy * dy + dz * dz < gap2) return;
      }
      out.push(new Vector3(x, y, z));
    };
    const stride = Math.max(1, Math.floor(this.bricks.length / 600));
    for (let i = 0; i < this.bricks.length && out.length < maxCount; i += stride) {
      const br = this.bricks[i]!;
      if (br.state !== 0) continue;
      const s = br.spec;
      const dx = s.x - center.x, dy = s.y - center.y, dz = s.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 1.44 && d2 <= r2) tryPush(s.x, s.y, s.z);
    }
    for (let i = 0; i < this.activeDebris.length && out.length < maxCount; i++) {
      const body = this.activeDebris[i]!.body;
      if (!body) continue;
      const t = body.translation();
      const dx = t.x - center.x, dy = t.y - center.y, dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 1.44 && d2 <= r2) tryPush(t.x, t.y, t.z);
    }
    this.shardPool.collectNearby(center, r2, tryPush, () => out.length >= maxCount);
    return out;
  }

  private getBuildingTopStaticY(buildingId: number): number | null {
    const indices = this.buildingBricks[buildingId];
    if (!indices) return null;
    let maxY = -Infinity;
    for (const idx of indices) {
      const br = this.bricks[idx]!;
      if (br.state !== 0) continue;
      const top = br.spec.y + br.spec.sy * 0.5;
      if (top > maxY) maxY = top;
    }
    return maxY > -Infinity ? maxY : null;
  }

  /** 超過同時動態碎片總上限（預設 800）時，優先將最舊碎片轉入快速淡出 */
  private enforceDebrisLimit(): void {
    const limit = Math.max(40, Math.round(this.tuning.maxDebris));
    const total = this.activeDebris.length + this.shardPool.count;
    let overflow = total - limit;
    if (overflow <= 0) return;

    // 先從最舊的預切割細碎片與最舊整磚同步回收
    const shardBudget = Math.max(0, limit - this.activeDebris.length);
    this.shardPool.enforceLimit(shardBudget);
    overflow = this.activeDebris.length - Math.floor(limit * 0.55);
    for (let i = 0; i < this.activeDebris.length && overflow > 0; i++) {
      const rec = this.activeDebris[i]!;
      if (!rec.fading) {
        rec.fading = true; rec.fadeDuration = 0.45; rec.fadeTimer = 0;
        overflow--;
      }
    }
  }

  /** 每幀更新：同步傾斜倒塌整段、兩段式落地碎裂、預切割碎片、尖頂與粒子 */
  update(dt: number, _camera?: Camera): void {
    this.terrainClock += Math.max(0, dt);
    const fadeDelay = Math.max(1.5, this.tuning.fadeDelay);
    const isLow = this.quality === 'low';
    this.matSet.update(dt);
    this.decor.update(dt, fadeDelay);
    this.particles.update(dt);
    this.enforceDebrisLimit();

    // 1) 更新傾斜倒塌中的上層整段，撞地時整體碎裂並觸發倒塌震動事件
    for (let i = this.collapseChunks.length - 1; i >= 0; i--) {
      const ch = this.collapseChunks[i]!;
      const t = ch.body.translation();
      const r = ch.body.rotation();
      const v = ch.body.linvel();
      ch.age += dt;
      const groundY = sampleIslandHeight(t.x, t.z);
      const hitGround = ch.age > 0.22 && (
        (ch.prevVy < -2.6 && v.y - ch.prevVy > 2.6) ||
        (t.y - ch.hy * 0.72 <= groundY && Math.hypot(t.x, t.z) < 68) ||
        ch.age > 1.85 ||
        t.y < FALL_KILL_Y
      );
      if (hitGround) {
        this.collapseChunks.splice(i, 1);
        this.shatterCollapseChunk(ch);
        continue;
      }
      ch.prevVy = v.y;
      this.tmpPos.set(t.x, t.y, t.z);
      this.tmpQuat.set(r.x, r.y, r.z, r.w);
      this.tmpScale.set(1, 1, 1);
      this.tmpChunkMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      for (const mb of ch.bricks) {
        const br = this.bricks[mb.brickIndex]!;
        this.tmpMat.multiplyMatrices(this.tmpChunkMat, mb.localMat);
        br.mesh.setMatrixAt(br.meshIdx, this.tmpMat);
        this.dirtyMeshes.add(br.mesh);
      }
      for (const mp of ch.parts) {
        this.tmpMat.multiplyMatrices(this.tmpChunkMat, mp.localMat);
        this.archParts.setMatrixDirect(mp.partIndex, this.tmpMat);
      }
    }

    // 2) 更新外圍鬆脫整磚：重撞地面時觸發二段碎裂成 Voronoi 碎片，輕落地時揚起細塵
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
      if (t.y < FALL_KILL_Y) {
        this.recycleDebrisAt(i, br, rec);
        continue;
      }
      const vel = body.linvel();
      rec.age += dt;
      const deltaVy = vel.y - rec.prevVy;
      if (rec.canShatterOnImpact && rec.age > 0.14 && rec.prevVy < -3.8 && deltaVy > 4.0 && this.activeDebrisCount < this.tuning.maxDebris * 0.9) {
        const s = br.spec;
        this.tmpVec.set(vel.x * 0.65, Math.max(0.8, Math.abs(rec.prevVy) * 0.28), vel.z * 0.65);
        this.recycleDebrisAt(i, br, rec);
        this.shardPool.spawnStoneShatter(t.x, t.y, t.z, s.yaw, s.sx, s.sy, s.sz, s.color, this.tmpVec, 'chunk', isLow ? 2 : 3);
        this.particles.spawnImpactPuff(t.x, t.y, t.z, 0.85, s.color);
        this.playDebrisSfx(t.x, t.y, t.z, 0.9);
        continue;
      }
      if (!rec.landedPuffDone && rec.age > 0.12 && rec.prevVy < -2.3 && deltaVy > 2.2) {
        rec.landedPuffDone = true;
        this.particles.spawnImpactPuff(t.x, t.y, t.z, 0.65, br.spec.color);
        this.playDebrisSfx(t.x, t.y, t.z, 0.55);
      }
      rec.prevVy = vel.y;

      if (!rec.fading && rec.age >= fadeDelay) {
        rec.fading = true; rec.fadeTimer = 0; rec.fadeDuration = 1.2;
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
      br.mesh.setMatrixAt(br.meshIdx, this.tmpMat);
      this.dirtyMeshes.add(br.mesh);
    }

    // 3) 更新預切割碎片與建築細節部件（尖頂墜地碎裂）
    this.shardPool.update(dt, fadeDelay, (x, y, z, sc) => {
      this.particles.spawnImpactPuff(x, y, z, sc);
      this.playDebrisSfx(x, y, z, 0.35 + sc * 0.3);
    });
    this.archParts.update(dt, fadeDelay, isLow, this.onCollapse);

    for (const m of this.dirtyMeshes) m.instanceMatrix.needsUpdate = true;
    this.dirtyMeshes.clear();
  }

  /** 碎片落地敲擊聲（GameAudio 內限流：每 50 ms 最多一個） */
  private playDebrisSfx(x: number, y: number, z: number, amp: number): void {
    gameAudio.play('debrisImpact', this.tmpSfxPos.set(x, y, z), amp);
  }

  private recycleDebrisAt(activeIdx: number, br: BrickRuntime, rec: DebrisRecord): void {
    if (rec.body) { this.physics.world.removeRigidBody(rec.body); rec.body = null; }
    br.state = 2;
    br.mesh.setMatrixAt(br.meshIdx, this.zeroMat);
    this.dirtyMeshes.add(br.mesh);
    this.activeDebris.splice(activeIdx, 1);
    this.debrisPool.release(rec);
  }

  get activeDebrisCount(): number {
    return this.activeDebris.length + this.shardPool.count + this.archParts.activeCount + this.collapseChunks.length;
  }

  get totalBrickCount(): number {
    return this.bricks.length;
  }

  /**
   * 開局預熱可破壞建築全部部件、預切割碎片（石／瓦／木）與煙塵裂紋材質：
   * 暫時令全部隱藏或空池子網格可見（保留原本 castShadow 設定），於 16×16 暫存目標連同陰影 pass
   * 實際渲染一幀以編譯主著色器與陰影 depth program，結束後完整還原狀態（不改動任何破壞邏輯）。
   */
  prewarm(renderer: WebGLRenderer, camera: Camera, scene: Scene): void {
    const savedVis: [Object3D, boolean][] = [];
    const savedCull: [Object3D, boolean][] = [];
    const savedInst: { mesh: InstancedMesh; count: number; hadMat0: boolean; mat0: Matrix4 }[] = [];

    const camDir = new Vector3();
    camera.getWorldDirection(camDir);
    const frontPos = new Vector3().setFromMatrixPosition(camera.matrixWorld).addScaledVector(camDir, 8);
    const warmupMat = new Matrix4().compose(frontPos, new Quaternion(), new Vector3(0.05, 0.05, 0.05));

    this.group.traverse((obj) => {
      if (!obj.visible) {
        savedVis.push([obj, false]);
        obj.visible = true;
      }
      if (obj.frustumCulled) {
        savedCull.push([obj, true]);
        obj.frustumCulled = false;
      }
      if (obj instanceof InstancedMesh) {
        const prevCount = obj.count;
        const needSlot0 = prevCount === 0 || savedVis.some(([o]) => o === obj);
        const mat0 = new Matrix4();
        if (needSlot0) {
          obj.getMatrixAt(0, mat0);
          obj.setMatrixAt(0, warmupMat);
          obj.instanceMatrix.needsUpdate = true;
          if (prevCount === 0) obj.count = 1;
        }
        savedInst.push({ mesh: obj, count: prevCount, hadMat0: needSlot0, mat0 });
      }
    });

    const scratch = new WebGLRenderTarget(16, 16, { type: HalfFloatType });
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    try {
      this.group.updateMatrixWorld(true);
      renderer.xr.enabled = false;
      renderer.autoClear = true;
      renderer.shadowMap.autoUpdate = true;
      renderer.shadowMap.needsUpdate = true;
      renderer.setRenderTarget(scratch);
      renderer.compile(this.group, camera, scene);
      renderer.render(scene, camera);
    } finally {
      for (const s of savedInst) {
        s.mesh.count = s.count;
        if (s.hadMat0) {
          s.mesh.setMatrixAt(0, s.mat0);
          s.mesh.instanceMatrix.needsUpdate = true;
        }
      }
      for (const [obj, cull] of savedCull) obj.frustumCulled = cull;
      for (const [obj, vis] of savedVis) obj.visible = vis;
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      renderer.xr.enabled = prevXr;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      scratch.dispose();
    }
  }

  /** 重建全部可破壞建築、細節部件並清除所有動態碎片與倒塌整段 */
  reset(): void {
    this.lastSmallExplodeTime = -99;
    this.lastTrenchTime = -99;
    for (const ch of this.collapseChunks) this.physics.world.removeRigidBody(ch.body);
    this.collapseChunks.length = 0;
    for (const rec of this.activeDebris) {
      if (rec.body) this.physics.world.removeRigidBody(rec.body);
      this.debrisPool.release(rec);
    }
    this.activeDebris.length = 0;
    this.dirtyMeshes.clear();
    this.shardPool.reset();
    this.archParts.rebuildStatic();
    this.particles.reset();
    this.decor.reset();
    this.rebuildAllStatic();
  }

  dispose(): void {
    for (const ch of this.collapseChunks) this.physics.world.removeRigidBody(ch.body);
    this.collapseChunks.length = 0;
    for (const rec of this.activeDebris) {
      if (rec.body) this.physics.world.removeRigidBody(rec.body);
    }
    this.activeDebris.length = 0;
    for (const sc of this.staticColliders) {
      if (sc.body) this.physics.world.removeRigidBody(sc.body);
    }
    this.staticColliders.length = 0;
    this.shardPool.dispose();
    this.archParts.dispose();
    this.matSet.dispose();
    this.decor.dispose();
    this.particles.dispose();
  }
}
