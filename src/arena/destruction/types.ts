import type { Vector3 } from 'three';

/** 磚塊材質種類：灰紫主磚、帶青苔石磚、深色壓頂／雉堞磚（每種一個 InstancedMesh） */
export type BrickMaterialKind = 'stone' | 'moss' | 'trim';

/** 可破壞建築細節部件種類（屋頂尖頂、鐵尖刺、拱窗框、窗面、木門、石雕排水槽、鍛鐵支架旗桿、常春藤） */
export type ArchPartKind =
  | 'roofCone'
  | 'roofOct'
  | 'roofFinial'
  | 'archFrame'
  | 'windowDark'
  | 'windowGlow'
  | 'woodGate'
  | 'stoneDetail'
  | 'ironBracket'
  | 'ivyStrand';

/** 可破壞建築細節部件規格（支撐層流失或受擊時隨建築傾倒並撞碎） */
export interface ArchPartSpec {
  buildingId: number;
  kind: ArchPartKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  sz: number;
  /** 實例色調（hex） */
  color: number;
  /** 依附支撐的牆體層級索引（低於或等於此層支撐流失即跟著傾倒） */
  supportLayer: number;
  /** 是否為整座塔頂屋頂（失支撐時整件傾翻掉落再撞碎，並觸發 roof 倒塌事件） */
  isRoof?: boolean;
}

/** 建築結構倒塌事件（供鏡頭震動或低頻音效系統訂閱，破壞系統本身不操控鏡頭） */
export interface CollapseEvent {
  readonly buildingId: number;
  readonly buildingName: string;
  readonly position: Vector3;
  /** 倒塌強度（0.3–1.0），依倒塌體積與撞擊速度估算 */
  readonly intensity: number;
  /** start = 失去支撐開始傾斜倒落；impact = 撞地碎裂瞬間 */
  readonly phase: 'start' | 'impact';
  readonly kind: 'section' | 'roof';
}

/** 單塊磚規格（由建築生成器產出，交給 DestructionSystem 統一建置） */
export interface BrickSpec {
  /** 所屬建築 ID */
  buildingId: number;
  /** 世界座標位置 */
  x: number;
  y: number;
  z: number;
  /** Y 軸朝向（弧度） */
  yaw: number;
  /** 磚塊尺寸（約 0.5–0.8 m） */
  sx: number;
  sy: number;
  sz: number;
  /** 材質種類 */
  material: BrickMaterialKind;
  /** 頂點實例顏色（hex 數字） */
  color: number;
  /** 建築內層級索引（0 為最底層，用於支撐檢查） */
  layer: number;
}

/** 靜止建築的簡化靜態碰撞盒（每層或每段一個，未受擊時取代逐磚物理） */
export interface StaticBoxSpec {
  buildingId: number;
  /** 世界中心座標 */
  x: number;
  y: number;
  z: number;
  /** 半尺寸 */
  hx: number;
  hy: number;
  hz: number;
  /** Y 軸旋轉 */
  yaw: number;
  /** 對應覆蓋的建築層範圍 [minLayer, maxLayer] */
  minLayer: number;
  maxLayer: number;
  /** 碰撞體形狀：預設長方盒，圓塔使用圓柱以精準貼合石面、避免星形外凸 */
  shape?: 'box' | 'cylinder';
}

/** 紅色旗幡裝飾規格 */
export interface BannerSpec {
  /** 所屬建築 ID（用於查詢附近支撐磚是否已毀） */
  buildingId: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
  height: number;
}

/** 塔身細瀑布裝飾規格 */
export interface TowerWaterfallSpec {
  /** 所屬建築 ID（用於追蹤塔頂殘留高度） */
  buildingId: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
  height: number;
}

/** 單棟建築生成結果 */
export interface BuildingData {
  id: number;
  name: string;
  bricks: BrickSpec[];
  colliders: StaticBoxSpec[];
  banners: BannerSpec[];
  waterfalls: TowerWaterfallSpec[];
  parts: ArchPartSpec[];
}

/** 爆炸參數預設（force 單位為爆心基準初速 m/s，upward 為向上初速比例） */
export interface ExplosionPreset {
  readonly radius: number;
  readonly force: number;
  readonly upward: number;
}

/**
 * 常用爆炸預設常數：確保大部分碎片落於 3–15 m、最高 6–12 m、最遠約 25 m。
 * - small：一般技能小爆（半徑 2.5 m）
 * - medium：重擊／蓄力中爆（半徑 4 m）
 * - ultimate：大招範圍爆破（半徑 7 m）
 */
export const EXPLOSION_PRESETS: Readonly<{
  small: ExplosionPreset;
  medium: ExplosionPreset;
  ultimate: ExplosionPreset;
}> = {
  small: { radius: 2.5, force: 8.5, upward: 0.35 },
  medium: { radius: 4.0, force: 10.5, upward: 0.38 },
  ultimate: { radius: 7.0, force: 12.5, upward: 0.42 },
};

/** 破壞系統調參 */
export interface DestructionTuning {
  /** 同時動態碎片上限（預設 800） */
  maxDebris: number;
  /** 碎片落地存活後開始淡出的延遲（秒，預設 8） */
  fadeDelay: number;
  /** ?debug 測試炸彈／切割的爆心基準初速（m/s） */
  explosionForce: number;
  /** 是否啟用失支撐自動倒塌檢查 */
  supportCheck: boolean;
}
