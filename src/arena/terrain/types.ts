import type { Vector3 } from 'three';

/** 地形變形印記種類：隕石坑、焦灼淺坑、旋風溝槽、熔脈地裂 */
export type TerrainStampKind = 'crater' | 'scorch' | 'trench' | 'fissure';

/** 額外印記選項 */
export interface TerrainStampOptions {
  /** 是否為星劍大招（玻璃態熔岩坑底與金白餘熱） */
  readonly glassy?: boolean;
  /** 覆寫溝槽／裂縫總長度（m） */
  readonly length?: number;
}

/** 印記在世界空間中的包圍盒（用於增量重建碰撞圖塊與通知地表物件） */
export interface TerrainBoundsXZ {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** 單次地形變形回傳資訊（含實測 CPU 細項耗時、局部上傳像元數與分幀碰撞圖塊數） */
export interface TerrainStampResult {
  readonly applied: boolean;
  readonly kind: TerrainStampKind;
  readonly centerX: number;
  readonly centerZ: number;
  readonly radius: number;
  readonly depth: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly glassy: boolean;
  readonly tilesRebuilt: number;
  readonly tilesPending: number;
  readonly dirtyTexels: number;
  readonly fieldMs: number;
  readonly colliderMs: number;
  readonly ejectaMs: number;
  readonly listenersMs: number;
  readonly totalMs: number;
}

/** 傳遞給地板磚、草地、道具與建築系統的變形事件 */
export interface TerrainDeformEvent {
  readonly kind: TerrainStampKind;
  readonly center: Vector3;
  readonly radius: number;
  readonly depth: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly length: number;
  readonly glassy: boolean;
  readonly bounds: TerrainBoundsXZ;
}

/** 地形變形效能與狀態統計（供 ?debug 檢查） */
export interface TerrainDeformerStats {
  readonly gridSize: number;
  readonly cellSizeM: number;
  readonly tileGrid: number;
  readonly stampCount: number;
  readonly lastStampMs: number;
  readonly lastFieldMs: number;
  readonly lastColliderMs: number;
  readonly lastEjectaMs: number;
  readonly lastListenersMs: number;
  readonly lastTilesRebuilt: number;
  readonly pendingTiles: number;
  readonly lastDirtyTexels: number;
  readonly activeSlabs: number;
  readonly activeRocks: number;
  readonly extraDrawCalls: number;
}
