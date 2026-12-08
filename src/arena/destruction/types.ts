/** 磚塊材質種類：灰紫主磚、帶青苔石磚、深色壓頂／雉堞磚（每種一個 InstancedMesh） */
export type BrickMaterialKind = 'stone' | 'moss' | 'trim';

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
}

/** 紅色旗幡裝飾規格 */
export interface BannerSpec {
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
  height: number;
}

/** 塔身細瀑布裝飾規格 */
export interface TowerWaterfallSpec {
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
}

/** 破壞系統調參 */
export interface DestructionTuning {
  /** 同時動態碎片上限（預設 800） */
  maxDebris: number;
  /** 落地或存活淡出延遲（秒，預設 8） */
  fadeDelay: number;
  /** ?debug 測試炸彈／切割爆炸力度 */
  explosionForce: number;
  /** 是否啟用失支撐自動倒塌檢查 */
  supportCheck: boolean;
}
