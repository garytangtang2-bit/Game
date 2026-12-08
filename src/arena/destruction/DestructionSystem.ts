import type { RigidBody } from '@dimforge/rapier3d-compat';
import {
  BoxGeometry, Color, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector2, Vector3,
} from 'three';
import { getStoneTextures } from '../ProceduralStoneTex';
import { ObjectPool } from '../../core/ObjectPool';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { buildArenaBuildings } from './arenaBuildings';
import { CastleDecor } from './CastleDecor';
import { DebrisParticles } from './DebrisParticles';
import type { BrickMaterialKind, BrickSpec, BuildingData, DestructionTuning, StaticBoxSpec } from './types';
export { EXPLOSION_PRESETS, type ExplosionPreset } from './types';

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
/** 爆炸基準初速上限（m/s），防止過大參數將碎片炸飛過遠 */
const MAX_EXPLOSION_SPEED = 14.0;
/** 單塊碎片水平速度上限（m/s），確保絕大多數落點在 3–15 m、最遠約 25 m */
const MAX_HORIZ_SPEED = 13.5;
/** 單塊碎片向上初速上限（m/s），確保最高飛高約 6–12 m */
const MAX_UP_SPEED = 9.0;
const MIN_UP_SPEED = -6.0;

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
  /** 各建築每一層的原始磚塊數，用於支撐面積比例檢查 */
  private readonly buildingLayerTotals: Map<number, number>[] = [];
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
    const stoneTex = getStoneTextures();
    // 磚塊全面共用程序化古石紋＋加強法線貼圖，呈現風化灰米石塊立體感
    this.materials = {
      stone: new MeshStandardMaterial({
        color: '#ffffff', map: stoneTex.albedo, normalMap: stoneTex.normal, normalScale: new Vector2(1.25, 1.25),
        roughnessMap: stoneTex.roughness, roughness: 0.93, metalness: 0.03,
      }),
      moss: new MeshStandardMaterial({
        color: '#ffffff', map: stoneTex.albedo, normalMap: stoneTex.normal, normalScale: new Vector2(1.2, 1.2),
        roughness: 0.95, metalness: 0.02,
      }),
      trim: new MeshStandardMaterial({
        color: '#ffffff', map: stoneTex.albedo, normalMap: stoneTex.normal, normalScale: new Vector2(1.15, 1.15),
        roughnessMap: stoneTex.roughness, roughness: 0.88, metalness: 0.05,
      }),
    };

    const counts: Record<BrickMaterialKind, number> = { stone: 0, moss: 0, trim: 0 };
    for (const b of this.buildings) {
      this.buildingBricks[b.id] = [];
      const layerTotals = new Map<number, number>();
      this.buildingLayerTotals[b.id] = layerTotals;
      for (const spec of b.bricks) {
        const brickIndex = this.bricks.length;
        this.bricks.push({ spec, meshIdx: counts[spec.material]++, state: 0 });
        this.buildingBricks[b.id]!.push(brickIndex);
        layerTotals.set(spec.layer, (layerTotals.get(spec.layer) ?? 0) + 1);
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
    this.decor = new CastleDecor(this.physics, allBanners, allWaterfalls);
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

  /** 限制單塊碎片初速上限，避免拋飛過高或過遠 */
  private clampDebrisVelocity(v: Vector3): void {
    const hLen = Math.hypot(v.x, v.z);
    if (hLen > MAX_HORIZ_SPEED) {
      const s = MAX_HORIZ_SPEED / hLen;
      v.x *= s;
      v.z *= s;
    }
    v.y = Math.max(MIN_UP_SPEED, Math.min(MAX_UP_SPEED, v.y));
  }

  /**
   * 球形爆炸破壞 API：半徑內磚塊轉為動態剛體並直接設定線速度（依距離衰減並設上限），
   * 半徑外失支撐磚塊改由重力自然傾側倒塌。
   * @param center 爆炸中心世界座標
   * @param radius 爆炸半徑（m），可參考 EXPLOSION_PRESETS（小爆 2.5 / 中爆 4 / 大招 7）
   * @param force 爆心處基準初速（單位：m/s，內部限制上限 14 m/s）
   * @param upward 向上初速比例（預設 0.38，內部限制 0–0.8，確保最高飛高約 6–12 m）
   */
  explode(center: Vector3, radius: number, force: number, upward = 0.38): number {
    const r2 = radius * radius;
    const safeRadius = Math.max(0.01, radius);
    const effForce = Math.max(1, Math.min(force, MAX_EXPLOSION_SPEED));
    const upFactor = Math.max(0, Math.min(0.8, upward));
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
      const normDist = dist / safeRadius;
      // 爆心附近初速較高、邊緣溫和；極少數近心碎片可飛至約 20–25 m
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
      this.activateBrick(i, this.tmpVec, true, false);
      affectedBuildings.add(s.buildingId);
      const prevMin = minDamagedLayer.get(s.buildingId) ?? 999;
      if (s.layer < prevMin) minDamagedLayer.set(s.buildingId, s.layer);
      broken++;
    }

    // 同步推開半徑內已在飛行的動態碎片（直接疊加受限線速度，避免未縮放衝量爆飛）
    for (const rec of this.activeDebris) {
      if (!rec.body) continue;
      const t = rec.body.translation();
      const dx = t.x - center.x;
      const dy = t.y - center.y;
      const dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const dist = Math.sqrt(d2);
      const falloff = Math.max(0.15, 1 - dist / safeRadius);
      const invD = dist > 0.05 ? 1 / dist : 0;
      const addSpd = effForce * falloff * 0.45;
      const cur = rec.body.linvel();
      this.tmpVec.set(
        cur.x + dx * invD * addSpd,
        cur.y + (dy * invD * 0.4 + upFactor * 0.6) * addSpd,
        cur.z + dz * invD * addSpd,
      );
      this.clampDebrisVelocity(this.tmpVec);
      rec.body.wakeUp();
      rec.body.setLinvel({ x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z }, true);
    }

    this.afterDamage(affectedBuildings, minDamagedLayer, center);
    return broken;
  }

  /**
   * 龍捲旋渦力：對半徑內動態碎片疊加切向、向上與輕微向心／離心速度，令碎磚被捲起再甩出。
   */
  swirlDebris(center: Vector3, radius: number, tangentSpeed: number, upSpeed: number, radialPull = -1.2): void {
    const r2 = radius * radius;
    const safeR = Math.max(0.01, radius);
    for (const rec of this.activeDebris) {
      if (!rec.body) continue;
      const t = rec.body.translation();
      const dx = t.x - center.x;
      const dy = t.y - center.y;
      const dz = t.z - center.z;
      const h2 = dx * dx + dz * dz;
      if (h2 > r2 || dy < -2 || dy > 14) continue;
      const hDist = Math.sqrt(h2);
      const falloff = Math.max(0.2, 1 - hDist / safeR);
      const invH = hDist > 0.08 ? 1 / hDist : 0;
      // 切向方向 (-dz, dx) 配合高度漸增外甩
      const rx = dx * invH;
      const rz = dz * invH;
      const tx = -rz;
      const tz = rx;
      const outBias = dy > 4.5 ? Math.abs(radialPull) * 1.4 : radialPull;
      const cur = rec.body.linvel();
      this.tmpVec.set(
        cur.x + (tx * tangentSpeed + rx * outBias) * falloff,
        cur.y + upSpeed * falloff,
        cur.z + (tz * tangentSpeed + rz * outBias) * falloff,
      );
      this.clampDebrisVelocity(this.tmpVec);
      rec.body.wakeUp();
      rec.body.setLinvel({ x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z }, true);
    }
  }

  /**
   * 檢查指定球體半徑內是否存在未破壞的靜止建築磚塊（供風刃旋風精準觸發撞擊爆破）。
   */
  hasStaticBrickInRadius(center: Vector3, radius: number): boolean {
    const r2 = radius * radius;
    for (let i = 0; i < this.bricks.length; i++) {
      const br = this.bricks[i]!;
      if (br.state !== 0) continue;
      const s = br.spec;
      const dx = s.x - center.x;
      const dy = s.y - center.y;
      const dz = s.z - center.z;
      if (dx * dx + dy * dy + dz * dz <= r2) return true;
    }
    return false;
  }

  /**
   * 向前推進半徑內的動態碎磚（供風刃旋風撞建築時將碎片順風向推出並捲升）。
   */
  pushDebris(center: Vector3, radius: number, dir: Vector3, forwardSpeed: number, upSpeed = 2.6): void {
    const r2 = radius * radius;
    const safeR = Math.max(0.01, radius);
    for (const rec of this.activeDebris) {
      if (!rec.body) continue;
      const t = rec.body.translation();
      const dx = t.x - center.x;
      const dy = t.y - center.y;
      const dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const falloff = Math.max(0.25, 1 - Math.sqrt(d2) / safeR);
      const cur = rec.body.linvel();
      this.tmpVec.set(
        cur.x + dir.x * forwardSpeed * falloff,
        cur.y + upSpeed * falloff,
        cur.z + dir.z * forwardSpeed * falloff,
      );
      this.clampDebrisVelocity(this.tmpVec);
      rec.body.wakeUp();
      rec.body.setLinvel({ x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z }, true);
    }
  }

  /**
   * 沿線段切割破壞 API（供「冰川突刺」、「天降光柱」與 ?debug 右鍵測試使用）。
   * @param force 切割向外初速基準（單位：m/s，內部限制上限 14 m/s）
   */
  slice(start: Vector3, end: Vector3, width: number, force: number): number {
    const abx = end.x - start.x;
    const aby = end.y - start.y;
    const abz = end.z - start.z;
    const abLen2 = Math.max(0.0001, abx * abx + aby * aby + abz * abz);
    const halfW2 = (width * 0.5) * (width * 0.5);
    const effForce = Math.max(1, Math.min(force, MAX_EXPLOSION_SPEED));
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
      // 水平與垂直範圍皆落在切割帶內（垂直給予 1.1 倍寬容以利橫切整段牆體）
      if (dx * dx + dz * dz > halfW2 || Math.abs(dy) > width * 1.1) continue;

      const sideLen = Math.hypot(dx, dz) || 1;
      const randMul = 0.75 + Math.random() * 0.45;
      this.tmpVec.set(
        (dx / sideLen) * effForce * 0.62 * randMul + (Math.random() - 0.5) * 1.6,
        effForce * 0.36 * randMul + Math.random() * 1.4,
        (dz / sideLen) * effForce * 0.62 * randMul + (Math.random() - 0.5) * 1.6,
      );
      this.clampDebrisVelocity(this.tmpVec);
      this.activateBrick(i, this.tmpVec, true, false);
      affectedBuildings.add(s.buildingId);
      const prevMin = minDamagedLayer.get(s.buildingId) ?? 999;
      if (s.layer < prevMin) minDamagedLayer.set(s.buildingId, s.layer);
      broken++;
    }

    const mid = new Vector3((start.x + end.x) * 0.5, (start.y + end.y) * 0.5, (start.z + end.z) * 0.5);
    this.afterDamage(affectedBuildings, minDamagedLayer, mid);
    return broken;
  }

  /** 移除受損區域的靜態碰撞盒、觸發失支撐上層傾倒，並同步更新旗幡與瀑布裝飾 */
  private afterDamage(
    affectedBuildings: Set<number>,
    minDamagedLayer: Map<number, number>,
    impactCenter: Vector3,
  ): void {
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

    // 2) 層級支撐面積＋單磚承托檢查：
    //    - 若某層剩餘支撐面積低於原本 35%，其上方整截直接傾側倒塌，杜絕切穿塔腳後上半截懸空
    //    - 單塊磚下方 0.85 m 內無靜止磚承托時亦同步倒塌
    if (this.tuning.supportCheck) {
      const supportR2 = 0.85 * 0.85;
      const minLayerSupportRatio = 0.35;
      for (const bid of affectedBuildings) {
        const indices = this.buildingBricks[bid];
        const layerTotals = this.buildingLayerTotals[bid];
        if (!indices || !layerTotals) continue;
        const byLayer = new Map<number, number[]>();
        let maxLayer = 0;
        let sumX = 0;
        let sumZ = 0;
        let staticCount = 0;
        for (const idx of indices) {
          const br = this.bricks[idx]!;
          if (br.state !== 0) continue;
          const l = br.spec.layer;
          if (l > maxLayer) maxLayer = l;
          sumX += br.spec.x;
          sumZ += br.spec.z;
          staticCount++;
          let arr = byLayer.get(l);
          if (!arr) {
            arr = [];
            byLayer.set(l, arr);
          }
          arr.push(idx);
        }

        // 計算建築上半截的整體傾側方向（背向爆心，讓倒塌有方向感而非原地炸散）
        let tiltX = 0;
        let tiltZ = 0;
        if (staticCount > 0) {
          const cx = sumX / staticCount;
          const cz = sumZ / staticCount;
          const dx = cx - impactCenter.x;
          const dz = cz - impactCenter.z;
          const len = Math.hypot(dx, dz);
          if (len > 0.25) {
            tiltX = dx / len;
            tiltZ = dz / len;
          } else {
            const ang = Math.random() * Math.PI * 2;
            tiltX = Math.cos(ang);
            tiltZ = Math.sin(ang);
          }
        }

        // 由底層向上掃描，偵測任一層支撐面積不足三成五時觸發上層整截倒塌
        let collapseAbove = false;
        const baseLayer = Math.max(0, minDamagedLayer.get(bid) ?? 0);
        for (let l = 1; l <= maxLayer; l++) {
          const curr = byLayer.get(l);
          if (!curr || curr.length === 0) continue;

          if (!collapseAbove) {
            const below = byLayer.get(l - 1) ?? [];
            let belowAlive = 0;
            for (const bIdx of below) {
              if (this.bricks[bIdx]!.state === 0) belowAlive++;
            }
            const belowOrig = layerTotals.get(l - 1) ?? 0;
            if (belowOrig > 0 && belowAlive / belowOrig < minLayerSupportRatio) {
              collapseAbove = true;
            }
          }

          if (!collapseAbove && l <= baseLayer) continue;

          const below = byLayer.get(l - 1) ?? [];
          // 越高層傾倒的水平分量略大（0.6–2.6 m/s），呈現整截傾側向下塌的效果
          const heightRatio = (l - baseLayer) / Math.max(1, maxLayer - baseLayer);
          const tiltSpeed = 0.6 + Math.max(0, heightRatio) * 2.0;

          for (const idx of curr) {
            const br = this.bricks[idx]!;
            if (br.state !== 0) continue;
            let supported = false;
            if (!collapseAbove) {
              const s = br.spec;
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
            }
            if (!supported) {
              this.tmpVec.set(
                tiltX * tiltSpeed + (Math.random() - 0.5) * 0.6,
                -0.2 + (Math.random() - 0.5) * 0.35,
                tiltZ * tiltSpeed + (Math.random() - 0.5) * 0.6,
              );
              this.activateBrick(idx, this.tmpVec, false, true);
            }
          }
        }
      }
    }

    // 3) 同步檢查旗幡掛點支撐與塔側瀑布高度
    this.decor.syncWithDamage(
      affectedBuildings,
      (bid, x, y, z) => this.hasStaticBrickNear(bid, x, y, z, 1.9, 1.5),
      (bid) => this.getBuildingTopStaticY(bid),
      impactCenter,
    );
  }

  /** 檢查指定建築在掛點附近是否仍有靜止磚承托 */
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
      const dx = s.x - x;
      const dz = s.z - z;
      if (dx * dx + dz * dz <= r2) return true;
    }
    return false;
  }

  /** 查詢指定中心半徑內的建築磚塊或動態碎片座標（供雷龍連鎖閃電取樣，上限 maxCount，彼此保持間距） */
  findNearbyBricks(center: Vector3, radius: number, maxCount: number, minGap = 1.6): Vector3[] {
    const out: Vector3[] = [];
    if (maxCount <= 0) return out;
    const r2 = radius * radius;
    const gap2 = minGap * minGap;
    const tryPush = (x: number, y: number, z: number): void => {
      for (const p of out) {
        const dx = p.x - x;
        const dy = p.y - y;
        const dz = p.z - z;
        if (dx * dx + dy * dy + dz * dz < gap2) return;
      }
      out.push(new Vector3(x, y, z));
    };
    // 優先取靜止建築磚塊（連鎖落雷可額外轟碎建築），步進跳採樣避免遍歷全陣列過慢
    const stride = Math.max(1, Math.floor(this.bricks.length / 600));
    for (let i = 0; i < this.bricks.length && out.length < maxCount; i += stride) {
      const br = this.bricks[i]!;
      if (br.state !== 0) continue;
      const s = br.spec;
      const dx = s.x - center.x;
      const dy = s.y - center.y;
      const dz = s.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 1.2 * 1.2 && d2 <= r2) tryPush(s.x, s.y, s.z);
    }
    // 若靜止磚不足，補上附近已飛散的動態磚塊
    for (let i = 0; i < this.activeDebris.length && out.length < maxCount; i++) {
      const body = this.activeDebris[i]!.body;
      if (!body) continue;
      const t = body.translation();
      const dx = t.x - center.x;
      const dy = t.y - center.y;
      const dz = t.z - center.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 1.2 * 1.2 && d2 <= r2) tryPush(t.x, t.y, t.z);
    }
    return out;
  }

  /** 取得指定建築目前殘留靜止磚的最高頂面高度（全毀則回傳 null） */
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

  /** 將單塊靜止磚轉為 Rapier 動態盒剛體並直接設定初速（m/s） */
  private activateBrick(
    brickIndex: number, velocity: Vector3, spawnFx: boolean, isCollapse: boolean,
  ): void {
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
        .setLinearDamping(0.22)
        .setAngularDamping(0.35)
        .setCanSleep(true),
    );
    this.physics.world.createCollider(
      this.physics.R.ColliderDesc.cuboid(s.sx * 0.48, s.sy * 0.48, s.sz * 0.48)
        .setDensity(1.4)
        .setRestitution(0.18)
        .setFriction(0.72)
        .setCollisionGroups(CollisionGroups.debris),
      body,
    );
    body.setLinvel({ x: velocity.x, y: velocity.y, z: velocity.z }, true);
    const spin = isCollapse ? 1.8 : 5.8;
    body.setAngvel(
      { x: (Math.random() - 0.5) * spin, y: (Math.random() - 0.5) * spin, z: (Math.random() - 0.5) * spin },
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

  /** 每幀更新：同步動態磚塊變換、裝飾掉落與淡出回收 */
  update(dt: number): void {
    const fadeDelay = Math.max(1.5, this.tuning.fadeDelay);
    this.decor.update(dt, fadeDelay);
    this.particles.update(dt);
    this.enforceDebrisLimit();

    this.dirtyMeshes.clear();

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
      // 讓落地靜止的碎片完整停留 fadeDelay（預設 8 秒）形成可見瓦礫堆，僅在超時或超出上限時淡出
      if (!rec.fading && rec.age >= fadeDelay) {
        rec.fading = true;
        rec.fadeTimer = 0;
        rec.fadeDuration = 1.2;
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
    this.decor.reset();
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
