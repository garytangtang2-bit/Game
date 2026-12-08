import type { Collider, RigidBody } from '@dimforge/rapier3d-compat';
import { CollisionGroups, Group } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { islandEdgeRadius, sampleIslandHeight } from '../islandGeo';
import type { TerrainBoundsXZ } from './types';

/** 主島頂面分塊碰撞網格：8×8 塊覆蓋 [-42, +42] m（每塊 10.5 m，14×14 格 = 0.75 m 精度） */
export const COLLIDER_TILE_GRID = 8;
/** 每幀最多重建的碰撞圖塊數（將單次 9 塊重建攤平至後續影格，消除衝擊幀卡頓） */
export const MAX_COLLIDER_TILES_PER_FRAME = 2;
const COLLIDER_HALF_SPAN = 42;
const COLLIDER_SPAN = COLLIDER_HALF_SPAN * 2;
const TILE_SIZE = COLLIDER_SPAN / COLLIDER_TILE_GRID;
const TILE_QUADS = 14;
const TILE_VERTS_SIDE = TILE_QUADS + 1;
const MAX_TILE_VERTS = TILE_VERTS_SIDE * TILE_VERTS_SIDE;
const MAX_TILE_INDICES = TILE_QUADS * TILE_QUADS * 6;
const CHARACTER_GROUP_MASK = Group.PLAYER | Group.BOSS;

interface ColliderTile {
  readonly tx: number;
  readonly tz: number;
  readonly centerX: number;
  readonly centerZ: number;
  collider: Collider | null;
  hasGeometry: boolean;
  modified: boolean;
  dirty: boolean;
}

export interface TileRebuildMetrics {
  readonly tilesRebuilt: number;
  readonly tilesPending: number;
  readonly rebuildMs: number;
}

/**
 * 8×8 分塊 Rapier 三角網格地形碰撞器（支援分幀漸進重建）：
 * - 衝擊當幀僅重建距離角色最近之最多 2 塊，其餘排隊於後續每幀重建最多 2 塊；
 * - 未重建完成的圖塊保留舊碰撞體避免穿底，同時依 sampleIslandHeight 夾限坑內剛體高度；
 * - 預先配置頂點與索引暫存陣列，運行期零 GC。
 */
export class TiledTerrainCollider {
  private readonly body: RigidBody;
  private readonly tiles: ColliderTile[] = [];
  private readonly pendingTiles: ColliderTile[] = [];
  private readonly scratchVerts = new Float32Array(MAX_TILE_VERTS * 3);
  private readonly scratchIndices = new Uint32Array(MAX_TILE_INDICES);
  private readonly scratchInside = new Uint8Array(MAX_TILE_VERTS);
  /** 預配置角色優先排序錨點緩衝（x, z 交替儲存，最多 16 個角色／焦點） */
  private readonly anchorXZ = new Float32Array(32);
  private anchorCount = 0;
  private lastFocusX = 0;
  private lastFocusZ = 0;

  lastRebuildMs = 0;
  lastTilesRebuilt = 0;

  constructor(private readonly physics: PhysicsWorld) {
    this.body = physics.world.createRigidBody(physics.R.RigidBodyDesc.fixed());
    for (let tz = 0; tz < COLLIDER_TILE_GRID; tz++) {
      const centerZ = -COLLIDER_HALF_SPAN + (tz + 0.5) * TILE_SIZE;
      for (let tx = 0; tx < COLLIDER_TILE_GRID; tx++) {
        const centerX = -COLLIDER_HALF_SPAN + (tx + 0.5) * TILE_SIZE;
        const tile: ColliderTile = {
          tx, tz, centerX, centerZ,
          collider: null, hasGeometry: false, modified: false, dirty: false,
        };
        this.tiles.push(tile);
        this.rebuildTile(tile);
      }
    }
  }

  get pendingCount(): number {
    return this.pendingTiles.length;
  }

  /** 重建單一圖塊的 Rapier trimesh 碰撞體（零堆積配置） */
  private rebuildTile(tile: ColliderTile): void {
    if (tile.collider) {
      this.physics.world.removeCollider(tile.collider, false);
      tile.collider = null;
    }

    const xStart = -COLLIDER_HALF_SPAN + tile.tx * TILE_SIZE;
    const zStart = -COLLIDER_HALF_SPAN + tile.tz * TILE_SIZE;
    const step = TILE_SIZE / TILE_QUADS;
    const verts = this.scratchVerts;
    const inside = this.scratchInside;

    let anyInside = false;
    for (let gz = 0; gz < TILE_VERTS_SIDE; gz++) {
      const z0 = zStart + gz * step;
      for (let gx = 0; gx < TILE_VERTS_SIDE; gx++) {
        const x0 = xStart + gx * step;
        const vi = gz * TILE_VERTS_SIDE + gx;
        const r = Math.hypot(x0, z0);
        const ang = Math.atan2(z0, x0);
        const edge = islandEdgeRadius(ang);
        const isIn = r <= edge + 0.55;
        inside[vi] = isIn ? 1 : 0;
        if (isIn) anyInside = true;

        // 若略超出崖緣但相鄰格位於島內，將頂點微縮至崖緣內以保持邊界密合
        let vx = x0;
        let vz = z0;
        if (!isIn && r > 0.001) {
          const clampR = edge + 0.15;
          const s = clampR / r;
          vx = x0 * s;
          vz = z0 * s;
        }
        const vy = sampleIslandHeight(vx, vz);
        verts[vi * 3] = vx;
        verts[vi * 3 + 1] = vy;
        verts[vi * 3 + 2] = vz;
      }
    }

    if (!anyInside) {
      tile.hasGeometry = false;
      return;
    }

    const indices = this.scratchIndices;
    let idxCount = 0;
    for (let gz = 0; gz < TILE_QUADS; gz++) {
      const r0 = gz * TILE_VERTS_SIDE;
      const r1 = r0 + TILE_VERTS_SIDE;
      for (let gx = 0; gx < TILE_QUADS; gx++) {
        const v00 = r0 + gx;
        const v10 = v00 + 1;
        const v01 = r1 + gx;
        const v11 = v01 + 1;
        const inCnt = inside[v00]! + inside[v10]! + inside[v01]! + inside[v11]!;
        if (inCnt < 3) continue;
        // 逆時針繞序（由上往下看），確保法線嚴格朝 +Y
        indices[idxCount++] = v00;
        indices[idxCount++] = v01;
        indices[idxCount++] = v10;
        indices[idxCount++] = v10;
        indices[idxCount++] = v01;
        indices[idxCount++] = v11;
      }
    }

    if (idxCount === 0) {
      tile.hasGeometry = false;
      return;
    }

    // Rapier trimesh 會於 WASM 內部複製傳入之陣列，故 subarray 即可安全重用暫存緩衝
    const desc = this.physics.R.ColliderDesc.trimesh(verts, indices.subarray(0, idxCount))
      .setCollisionGroups(CollisionGroups.env)
      .setFriction(0.78)
      .setRestitution(0.05);
    tile.collider = this.physics.world.createCollider(desc, this.body);
    tile.hasGeometry = true;
  }

  /** 收集場上角色（PLAYER / BOSS）座標作為最近優先重建錨點；若無角色則退回衝擊中心 */
  private collectCharacterAnchors(): void {
    let count = 0;
    const out = this.anchorXZ;
    this.physics.world.forEachRigidBody((b) => {
      if (count >= 16 || b.numColliders() <= 0) return;
      const member = b.collider(0).collisionGroups() >>> 16;
      if ((member & CHARACTER_GROUP_MASK) === 0) return;
      const t = b.translation();
      out[count * 2] = t.x;
      out[count * 2 + 1] = t.z;
      count++;
    });
    if (count === 0) {
      out[0] = this.lastFocusX;
      out[1] = this.lastFocusZ;
      count = 1;
    }
    this.anchorCount = count;
  }

  /** 計算圖塊中心到最近角色錨點的平方距離（用於無 GC 優先挑選） */
  private tileMinAnchorDistSq(tile: ColliderTile): number {
    let best = Number.POSITIVE_INFINITY;
    const anchors = this.anchorXZ;
    for (let i = 0; i < this.anchorCount; i++) {
      const dx = tile.centerX - anchors[i * 2]!;
      const dz = tile.centerZ - anchors[i * 2 + 1]!;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return best;
  }

  /**
   * 將受影響碰撞圖塊加入分幀重建佇列，並於衝擊當幀立即重建距離角色最近之最多 2 塊。
   * 其餘圖塊保留舊碰撞體並由 update() 每幀重建最多 2 塊，確保衝擊幀不掉幀。
   */
  rebuildRegion(bounds: TerrainBoundsXZ, focusX?: number, focusZ?: number): TileRebuildMetrics {
    const pad = TILE_SIZE / TILE_QUADS;
    const tx0 = Math.max(0, Math.floor((bounds.minX - pad + COLLIDER_HALF_SPAN) / TILE_SIZE));
    const tx1 = Math.min(COLLIDER_TILE_GRID - 1, Math.floor((bounds.maxX + pad + COLLIDER_HALF_SPAN) / TILE_SIZE));
    const tz0 = Math.max(0, Math.floor((bounds.minZ - pad + COLLIDER_HALF_SPAN) / TILE_SIZE));
    const tz1 = Math.min(COLLIDER_TILE_GRID - 1, Math.floor((bounds.maxZ + pad + COLLIDER_HALF_SPAN) / TILE_SIZE));

    this.lastFocusX = focusX ?? (bounds.minX + bounds.maxX) * 0.5;
    this.lastFocusZ = focusZ ?? (bounds.minZ + bounds.maxZ) * 0.5;

    for (let tz = tz0; tz <= tz1; tz++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const tile = this.tiles[tz * COLLIDER_TILE_GRID + tx]!;
        if (!tile.hasGeometry) continue;
        if (!tile.dirty) {
          tile.dirty = true;
          this.pendingTiles.push(tile);
        }
      }
    }

    return this.processPending(MAX_COLLIDER_TILES_PER_FRAME);
  }

  /** 每幀推進待重建碰撞圖塊佇列（每幀最多 2 塊，閒置時零成本） */
  update(): TileRebuildMetrics | null {
    if (this.pendingTiles.length === 0) return null;
    return this.processPending(MAX_COLLIDER_TILES_PER_FRAME);
  }

  private processPending(budget: number): TileRebuildMetrics {
    const t0 = performance.now();
    const pending = this.pendingTiles;
    if (pending.length === 0) {
      return { tilesRebuilt: 0, tilesPending: 0, rebuildMs: 0 };
    }

    this.collectCharacterAnchors();
    let rebuilt = 0;
    let wakeMinX = Number.POSITIVE_INFINITY;
    let wakeMaxX = Number.NEGATIVE_INFINITY;
    let wakeMinZ = Number.POSITIVE_INFINITY;
    let wakeMaxZ = Number.NEGATIVE_INFINITY;

    while (rebuilt < budget && pending.length > 0) {
      // 挑選距離最近角色最近的 dirty 圖塊（O(k)，k ≤ 9，零陣列配置）
      let bestIdx = 0;
      let bestDistSq = this.tileMinAnchorDistSq(pending[0]!);
      for (let i = 1; i < pending.length; i++) {
        const d2 = this.tileMinAnchorDistSq(pending[i]!);
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
      const tile = pending[bestIdx]!;
      const last = pending.pop()!;
      if (bestIdx < pending.length) pending[bestIdx] = last;

      tile.dirty = false;
      this.rebuildTile(tile);
      tile.modified = true;
      rebuilt++;

      const half = TILE_SIZE * 0.5 + 1.0;
      if (tile.centerX - half < wakeMinX) wakeMinX = tile.centerX - half;
      if (tile.centerX + half > wakeMaxX) wakeMaxX = tile.centerX + half;
      if (tile.centerZ - half < wakeMinZ) wakeMinZ = tile.centerZ - half;
      if (tile.centerZ + half > wakeMaxZ) wakeMaxZ = tile.centerZ + half;
    }

    if (rebuilt > 0) {
      this.wakeDynamicBodiesInRect(wakeMinX, wakeMaxX, wakeMinZ, wakeMaxZ);
    }
    if (pending.length > 0) {
      this.clampBodiesOverPendingTiles();
    }

    const rebuildMs = performance.now() - t0;
    this.lastRebuildMs = rebuildMs;
    this.lastTilesRebuilt = rebuilt;
    return { tilesRebuilt: rebuilt, tilesPending: pending.length, rebuildMs };
  }

  /**
   * 尚未重建完成的圖塊仍保留舊碰撞體防穿底；若角色或動態剛體落於待重建圖塊內且低於即時地形高度，
   * 立即依 sampleIslandHeight 夾限並喚醒，防止穿入新隆起坑緣或懸浮失同步。
   */
  private clampBodiesOverPendingTiles(): void {
    const pending = this.pendingTiles;
    const half = TILE_SIZE * 0.5;
    this.physics.world.forEachRigidBody((b) => {
      if (!b.isDynamic()) return;
      const t = b.translation();
      let inPending = false;
      for (let i = 0; i < pending.length; i++) {
        const tile = pending[i]!;
        if (Math.abs(t.x - tile.centerX) <= half && Math.abs(t.z - tile.centerZ) <= half) {
          inPending = true;
          break;
        }
      }
      if (!inPending) return;
      const groundY = sampleIslandHeight(t.x, t.z);
      if (t.y < groundY + 0.05) {
        b.setTranslation({ x: t.x, y: groundY + 0.08, z: t.z }, true);
      } else {
        b.wakeUp();
      }
    });
  }

  private wakeDynamicBodiesInRect(minX: number, maxX: number, minZ: number, maxZ: number): void {
    this.physics.world.forEachRigidBody((b) => {
      if (!b.isDynamic()) return;
      const t = b.translation();
      if (t.x >= minX && t.x <= maxX && t.z >= minZ && t.z <= maxZ) {
        b.wakeUp();
      }
    });
  }

  /** 對局重開時清空分幀佇列並只重建曾被修改過的圖塊，迅速還原全島碰撞體 */
  reset(): void {
    this.pendingTiles.length = 0;
    for (const tile of this.tiles) {
      tile.dirty = false;
      if (!tile.modified) continue;
      this.rebuildTile(tile);
      tile.modified = false;
    }
    this.lastRebuildMs = 0;
    this.lastTilesRebuilt = 0;
  }

  dispose(): void {
    this.pendingTiles.length = 0;
    for (const tile of this.tiles) {
      tile.dirty = false;
      if (tile.collider) {
        this.physics.world.removeCollider(tile.collider, false);
        tile.collider = null;
      }
    }
    this.physics.world.removeRigidBody(this.body);
    this.tiles.length = 0;
  }
}
