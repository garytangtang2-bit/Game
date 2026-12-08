import type { Collider, RigidBody } from '@dimforge/rapier3d-compat';
import { CollisionGroups } from '../../physics/Groups';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { islandEdgeRadius, sampleIslandHeight } from '../islandGeo';
import type { TerrainBoundsXZ } from './types';

/** 主島頂面分塊碰撞網格：8×8 塊覆蓋 [-42, +42] m（每塊 10.5 m，14×14 格 = 0.75 m 精度） */
export const COLLIDER_TILE_GRID = 8;
const COLLIDER_HALF_SPAN = 42;
const COLLIDER_SPAN = COLLIDER_HALF_SPAN * 2;
const TILE_SIZE = COLLIDER_SPAN / COLLIDER_TILE_GRID;
const TILE_QUADS = 14;
const TILE_VERTS_SIDE = TILE_QUADS + 1;
const MAX_TILE_VERTS = TILE_VERTS_SIDE * TILE_VERTS_SIDE;
const MAX_TILE_INDICES = TILE_QUADS * TILE_QUADS * 6;

interface ColliderTile {
  readonly tx: number;
  readonly tz: number;
  collider: Collider | null;
  hasGeometry: boolean;
  modified: boolean;
}

export interface TileRebuildMetrics {
  readonly tilesRebuilt: number;
  readonly rebuildMs: number;
}

/**
 * 8×8 分塊 Rapier 三角網格地形碰撞器：
 * - 僅於彈坑／溝槽印記覆蓋的圖塊上同步重建碰撞體（單次隕石坑通常僅觸及 1–4 塊，耗時 < 2 ms）；
 * - 預先配置頂點與索引暫存陣列，運行期零 GC；
 * - 外緣自動貼齊 islandEdgeRadius，懸崖外不產生隱形平面。
 */
export class TiledTerrainCollider {
  private readonly body: RigidBody;
  private readonly tiles: ColliderTile[] = [];
  private readonly scratchVerts = new Float32Array(MAX_TILE_VERTS * 3);
  private readonly scratchIndices = new Uint32Array(MAX_TILE_INDICES);
  private readonly scratchInside = new Uint8Array(MAX_TILE_VERTS);

  lastRebuildMs = 0;
  lastTilesRebuilt = 0;

  constructor(private readonly physics: PhysicsWorld) {
    this.body = physics.world.createRigidBody(physics.R.RigidBodyDesc.fixed());
    for (let tz = 0; tz < COLLIDER_TILE_GRID; tz++) {
      for (let tx = 0; tx < COLLIDER_TILE_GRID; tx++) {
        const tile: ColliderTile = { tx, tz, collider: null, hasGeometry: false, modified: false };
        this.tiles.push(tile);
        this.rebuildTile(tile);
      }
    }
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

  /** 僅重建與世界包圍盒重疊之碰撞圖塊，並喚醒範圍內休眠中的動態剛體（使其落入新彈坑） */
  rebuildRegion(bounds: TerrainBoundsXZ): TileRebuildMetrics {
    const t0 = performance.now();
    const pad = TILE_SIZE / TILE_QUADS;
    const tx0 = Math.max(0, Math.floor((bounds.minX - pad + COLLIDER_HALF_SPAN) / TILE_SIZE));
    const tx1 = Math.min(COLLIDER_TILE_GRID - 1, Math.floor((bounds.maxX + pad + COLLIDER_HALF_SPAN) / TILE_SIZE));
    const tz0 = Math.max(0, Math.floor((bounds.minZ - pad + COLLIDER_HALF_SPAN) / TILE_SIZE));
    const tz1 = Math.min(COLLIDER_TILE_GRID - 1, Math.floor((bounds.maxZ + pad + COLLIDER_HALF_SPAN) / TILE_SIZE));

    let rebuilt = 0;
    for (let tz = tz0; tz <= tz1; tz++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const tile = this.tiles[tz * COLLIDER_TILE_GRID + tx]!;
        if (!tile.hasGeometry) continue;
        this.rebuildTile(tile);
        tile.modified = true;
        rebuilt++;
      }
    }

    if (rebuilt > 0) {
      this.wakeDynamicBodiesInBounds(bounds);
    }

    const rebuildMs = performance.now() - t0;
    this.lastRebuildMs = rebuildMs;
    this.lastTilesRebuilt = rebuilt;
    return { tilesRebuilt: rebuilt, rebuildMs };
  }

  private wakeDynamicBodiesInBounds(bounds: TerrainBoundsXZ): void {
    const minX = bounds.minX - 1.0;
    const maxX = bounds.maxX + 1.0;
    const minZ = bounds.minZ - 1.0;
    const maxZ = bounds.maxZ + 1.0;
    this.physics.world.forEachRigidBody((b) => {
      if (!b.isDynamic()) return;
      const t = b.translation();
      if (t.x >= minX && t.x <= maxX && t.z >= minZ && t.z <= maxZ) {
        b.wakeUp();
      }
    });
  }

  /** 對局重開時只重建曾被修改過的圖塊，迅速還原全島碰撞體 */
  reset(): void {
    for (const tile of this.tiles) {
      if (!tile.modified) continue;
      this.rebuildTile(tile);
      tile.modified = false;
    }
    this.lastRebuildMs = 0;
    this.lastTilesRebuilt = 0;
  }

  dispose(): void {
    for (const tile of this.tiles) {
      if (tile.collider) {
        this.physics.world.removeCollider(tile.collider, false);
        tile.collider = null;
      }
    }
    this.physics.world.removeRigidBody(this.body);
    this.tiles.length = 0;
  }
}
