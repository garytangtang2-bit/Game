import type { Vector3 } from 'three';
import type { QualityLevel } from '../../render/Quality';

/** 單一場景佈置檢視鏡頭點位（供 window.__game.debugSetpieces() 巡覽用） */
export interface SetpieceCameraStop {
  readonly id: string;
  readonly kind: 'waterfall' | 'bridge' | 'player-view';
  readonly label: string;
  readonly target: Vector3;
  readonly camPos: Vector3;
}

/** 瀑布實例規格（依畫質由低至高排序，方便 InstancedMesh.count 零重建切換） */
export interface WaterfallInstanceSpec {
  readonly id: string;
  readonly label: string;
  readonly groupKind: 'main' | 'bridge' | 'satellite' | 'distant';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** 瀑布正面朝向偏航角（rad，本地 +Z 指向崖外） */
  readonly yaw: number;
  readonly width: number;
  readonly height: number;
  /** 水流頂端向外拋出距離（m） */
  readonly archOut: number;
  /** 流動速度倍率 */
  readonly speed: number;
  /** 確定性種子（雜訊相位） */
  readonly seed: number;
  /** 遠島上下浮沉相位（主島／衛星島為 0） */
  readonly bobPhase: number;
  /** 遠島浮沉振幅（m；主島為 0） */
  readonly bobAmp: number;
  /** 最低啟用畫質 */
  readonly minQuality: QualityLevel;
}

/** 橋面水道溢流瀑布掛點（由 StoneBridge 輸出給 Waterfall 接駁） */
export interface BridgeWaterSpillSpec {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly width: number;
  readonly height: number;
  readonly archOut: number;
  readonly minQuality: QualityLevel;
}

/** 單一子系統渲染統計 */
export interface SetpiecePartStats {
  readonly count: number;
  readonly drawCalls: number;
  readonly triangles: number;
}

/** debugSetpieces() 回傳彙整報告 */
export interface SetpieceDebugReport {
  readonly quality: QualityLevel;
  readonly waterfalls: SetpiecePartStats;
  readonly bridges: SetpiecePartStats;
  readonly edgeMist: SetpiecePartStats;
  readonly totalDrawCalls: number;
  readonly totalTriangles: number;
  readonly visited: readonly string[];
}
