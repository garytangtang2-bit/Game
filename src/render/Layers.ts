/**
 * 渲染圖層（Object3D.layers）。
 * 同一棟屋同時有「近景精細版」與「低模版」：主相機只看精細版，
 * 水面反射相機與陰影相機只看低模版——反射貼圖是半解析度又被波紋扭曲，
 * 陰影只需要輪廓，兩者都看不出瓦楞、倒角這類細節，卻要付出同樣的三角形成本。
 */
/** 共用：所有相機都看得到（地面、遠景、角色、天空…） */
export const LAYER_SHARED = 0;
/** 精細建築：只給主相機 */
export const LAYER_DETAIL = 1;
/** 低模建築：只給水面反射相機 */
export const LAYER_REFLECT = 2;
/** 合併的投影體：只給陰影相機（不寫顏色、只寫深度） */
export const LAYER_SHADOW = 3;
/** 會投影的道具：主相機 + 陰影相機（不進水面反射，省一輪 draw call） */
export const LAYER_PROP = 4;
