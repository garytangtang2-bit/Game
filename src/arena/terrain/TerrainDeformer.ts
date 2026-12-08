import { Group, type MeshStandardMaterial, Vector3 } from 'three';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import { islandEdgeRadius, sampleIslandHeight, setTerrainDeformationSampler } from '../islandGeo';
import { CraterEjecta } from './CraterEjecta';
import { createDeformableTopMaterial, type DeformableTerrainMaterialHandle } from './DeformableTerrainMaterial';
import { MAX_TOTAL_DEPTH, TerrainField } from './TerrainField';
import { COLLIDER_TILE_GRID, TiledTerrainCollider } from './TiledTerrainCollider';
import type {
  TerrainDeformEvent, TerrainDeformerStats, TerrainStampKind, TerrainStampOptions, TerrainStampResult,
} from './types';

export type TerrainDeformListener = (event: TerrainDeformEvent) => void;

/**
 * 浮空島持久物理地形變形總管（T9h）：
 * - 持有 224×224 高度偏移場與 GPU 雙 DataTexture（變形＋6 秒餘熱冷卻）；
 * - 註冊全域 sampleIslandHeight 偏移取樣器，令角色、AI、道具與瞄準自動貼合彈坑；
 * - 同步局部重建 8×8 分塊 Rapier 碰撞體（≤ 4 ms）；
 * - 透過 onDeform 通知地磚、草地、道具與建築底層支撐檢查同步反應。
 */
export class TerrainDeformer {
  readonly group = new Group();
  readonly field: TerrainField;
  readonly collider: TiledTerrainCollider;
  readonly ejecta: CraterEjecta;
  private readonly matHandle: DeformableTerrainMaterialHandle;
  private readonly listeners: TerrainDeformListener[] = [];
  private readonly tmpCenter = new Vector3();
  private readonly debugEnabled: boolean;

  private stampCount = 0;
  private lastStampMs = 0;
  private lastFieldMs = 0;
  private lastColliderMs = 0;
  private lastEjectaMs = 0;
  private lastListenersMs = 0;
  private lastTilesRebuilt = 0;

  constructor(physics: PhysicsWorld, sunDir: Vector3) {
    this.group.name = 'terrainDeformer';
    this.debugEnabled = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug');
    this.field = new TerrainField();
    setTerrainDeformationSampler((x, z) => this.field.sampleOffset(x, z));

    this.matHandle = createDeformableTopMaterial(sunDir, this.field.deformTex, this.field.heatTex);
    this.collider = new TiledTerrainCollider(physics);
    this.ejecta = new CraterEjecta();
    this.group.add(this.ejecta.group);
  }

  /** 供 ArenaTerrain 套用於主浮空島頂面網格的變形材質 */
  get topMaterial(): MeshStandardMaterial {
    return this.matHandle.material;
  }

  /** 訂閱地形變形事件（供地磚破碎、草地壓毀、道具推飛、建築地基淘空使用） */
  addListener(fn: TerrainDeformListener): void {
    this.listeners.push(fn);
  }

  /**
   * 公開地形變形印記 API：
   * - `crater`：碗狀彈坑＋隆起坑緣＋翻起岩片與散岩（土隕石 r=6 d=2.5；大招 r=8 d=3.5 glassy）
   * - `scorch`：淺焦灼坑（火爆 r=3.6 d=0.3）
   * - `trench`：沿路徑犁出的淺溝槽（風旋 r=1.9 d=0.4）
   * - `fissure`：帶熔岩發光的鋸齒地裂（供後續 Boss 重擊使用）
   */
  stamp(
    kind: TerrainStampKind,
    center: Vector3,
    radius: number,
    depth: number,
    dir?: Vector3,
    options?: TerrainStampOptions,
  ): TerrainStampResult {
    const tStart = performance.now();
    const rawR = Math.hypot(center.x, center.z);
    const angle = Math.atan2(center.z, center.x);
    const edge = islandEdgeRadius(angle);

    // 落在主島之外（例如衛星島或空中）時略過，不破壞島外區域
    if (rawR > edge + 0.5) {
      return {
        applied: false, kind, centerX: center.x, centerZ: center.z,
        radius, depth, dirX: 1, dirZ: 0, glassy: Boolean(options?.glassy),
        tilesRebuilt: 0, tilesPending: this.collider.pendingCount, dirtyTexels: 0,
        fieldMs: 0, colliderMs: 0, ejectaMs: 0, listenersMs: 0, totalMs: performance.now() - tStart,
      };
    }

    // 夾限印記中心於安全島內半徑，保留懸崖外緣完好
    let cx = center.x;
    let cz = center.z;
    const maxCenterR = Math.max(2, edge - 2.2);
    if (rawR > maxCenterR && rawR > 0.001) {
      const s = maxCenterR / rawR;
      cx *= s;
      cz *= s;
    }

    const safeRadius = Math.max(0.6, Math.min(12.0, radius));
    const safeDepth = Math.max(0.08, Math.min(MAX_TOTAL_DEPTH, depth));
    let dirX = dir ? dir.x : 1;
    let dirZ = dir ? dir.z : 0;
    const dLen = Math.hypot(dirX, dirZ);
    if (dLen > 1e-4) {
      dirX /= dLen;
      dirZ /= dLen;
    } else {
      dirX = 1;
      dirZ = 0;
    }
    const length = options?.length ?? (kind === 'fissure' ? safeRadius * 3.0 : kind === 'trench' ? safeRadius * 2.4 : 0);
    const glassy = Boolean(options?.glassy);

    const tField0 = performance.now();
    const bounds = this.field.applyStamp(kind, cx, cz, safeRadius, safeDepth, dirX, dirZ, length, glassy);
    const fieldMs = performance.now() - tField0;

    if (!bounds) {
      return {
        applied: false, kind, centerX: cx, centerZ: cz,
        radius: safeRadius, depth: safeDepth, dirX, dirZ, glassy,
        tilesRebuilt: 0, tilesPending: this.collider.pendingCount, dirtyTexels: 0,
        fieldMs, colliderMs: 0, ejectaMs: 0, listenersMs: 0, totalMs: performance.now() - tStart,
      };
    }

    // 衝擊當幀僅重建最近角色之最多 2 塊 Rapier 碰撞圖塊，其餘分幀於後續 update() 完成
    const colMetrics = this.collider.rebuildRegion(bounds, cx, cz);

    // 依據變形後的新高度生成坑緣翻起岩片與散落稜角岩
    const tEjecta0 = performance.now();
    this.ejecta.spawnForStamp(kind, cx, cz, safeRadius, safeDepth, dirX, dirZ, length, glassy);
    const ejectaMs = performance.now() - tEjecta0;

    // 通知地磚、草地、道具與建築系統執行物理與視覺聯動
    const tList0 = performance.now();
    this.tmpCenter.set(cx, sampleIslandHeight(cx, cz), cz);
    const event: TerrainDeformEvent = {
      kind,
      center: this.tmpCenter,
      radius: safeRadius,
      depth: safeDepth,
      dirX,
      dirZ,
      length,
      glassy,
      bounds,
    };
    for (const fn of this.listeners) fn(event);
    const listenersMs = performance.now() - tList0;

    const totalMs = performance.now() - tStart;
    this.stampCount++;
    this.lastStampMs = totalMs;
    this.lastFieldMs = fieldMs;
    this.lastColliderMs = colMetrics.rebuildMs;
    this.lastEjectaMs = ejectaMs;
    this.lastListenersMs = listenersMs;
    this.lastTilesRebuilt = colMetrics.tilesRebuilt;

    if (this.debugEnabled) {
      const fullTexels = this.field.gridSize * this.field.gridSize;
      const pct = ((this.field.lastDirtyTexels / fullTexels) * 100).toFixed(1);
      console.log(
        `[TerrainDeformer] stamp(${kind}, r=${safeRadius.toFixed(1)}, d=${safeDepth.toFixed(2)}) ` +
        `total=${totalMs.toFixed(2)}ms | field=${fieldMs.toFixed(2)}ms (${this.field.lastDirtyTexels}/${fullTexels} texels, ${pct}%) ` +
        `| col=${colMetrics.rebuildMs.toFixed(2)}ms (${colMetrics.tilesRebuilt} rebuilt, ${colMetrics.tilesPending} queued) ` +
        `| ejecta=${ejectaMs.toFixed(2)}ms | listeners=${listenersMs.toFixed(2)}ms`,
      );
    }

    return {
      applied: true,
      kind,
      centerX: cx,
      centerZ: cz,
      radius: safeRadius,
      depth: safeDepth,
      dirX,
      dirZ,
      glassy,
      tilesRebuilt: colMetrics.tilesRebuilt,
      tilesPending: colMetrics.tilesPending,
      dirtyTexels: this.field.lastDirtyTexels,
      fieldMs,
      colliderMs: colMetrics.rebuildMs,
      ejectaMs,
      listenersMs,
      totalMs,
    };
  }

  setSunDirection(dir: Vector3): void {
    this.matHandle.setSunDirection(dir);
  }

  update(dt: number, elapsed: number): void {
    const colStep = this.collider.update();
    if (colStep && this.debugEnabled) {
      console.log(
        `[TerrainDeformer] deferred collider: ${colStep.rebuildMs.toFixed(2)}ms ` +
        `(${colStep.tilesRebuilt} rebuilt, ${colStep.tilesPending} pending)`,
      );
    }
    this.field.update(dt);
    this.ejecta.update(dt);
    this.matHandle.update(elapsed);
  }

  /** 對局重開時還原地形高度場、碰撞體與噴濺岩塊 */
  reset(): void {
    this.field.reset();
    this.collider.reset();
    this.ejecta.reset();
    this.stampCount = 0;
    this.lastStampMs = 0;
    this.lastFieldMs = 0;
    this.lastColliderMs = 0;
    this.lastEjectaMs = 0;
    this.lastListenersMs = 0;
    this.lastTilesRebuilt = 0;
  }

  getStats(): TerrainDeformerStats {
    return {
      gridSize: this.field.gridSize,
      cellSizeM: this.field.cellSize,
      tileGrid: COLLIDER_TILE_GRID,
      stampCount: this.stampCount,
      lastStampMs: this.lastStampMs,
      lastFieldMs: this.lastFieldMs,
      lastColliderMs: this.lastColliderMs,
      lastEjectaMs: this.lastEjectaMs,
      lastListenersMs: this.lastListenersMs,
      lastTilesRebuilt: this.lastTilesRebuilt,
      pendingTiles: this.collider.pendingCount,
      lastDirtyTexels: this.field.lastDirtyTexels,
      activeSlabs: this.ejecta.activeSlabs,
      activeRocks: this.ejecta.activeRocks,
      extraDrawCalls: this.ejecta.drawCalls,
    };
  }

  dispose(): void {
    setTerrainDeformationSampler(null);
    this.listeners.length = 0;
    this.collider.dispose();
    this.ejecta.dispose();
    this.matHandle.dispose();
    this.field.dispose();
    this.group.clear();
  }
}
