/**
 * n8ao（ISC）未附型別定義：只宣告本專案用到的部分。
 * 欄位與預設值對照 node_modules/n8ao/dist/N8AO.js 的 configuration。
 */
declare module 'n8ao' {
  import type { Camera, Color, Scene } from 'three';
  import { Pass } from 'postprocessing';

  export interface N8AOConfiguration {
    /** 遮蔽半徑（世界單位；screenSpaceRadius 時為像素） */
    aoRadius: number;
    /** 衰減距離，佔半徑的比例 */
    distanceFalloff: number;
    /** pow(ao, intensity)：越大越黑 */
    intensity: number;
    /** 遮蔽顏色（sRGB），近似天空反彈光的色調 */
    color: Color;
    aoSamples: number;
    denoiseSamples: number;
    denoiseRadius: number;
    halfRes: boolean;
    gammaCorrection: boolean;
    screenSpaceRadius: boolean;
    transparencyAware: boolean;
    accumulate: boolean;
  }

  export type N8AOQualityMode =
    | 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'
    | 'Neural-Performance' | 'Neural-Low' | 'Neural-Medium' | 'Neural-High';

  /** pmndrs/postprocessing 版：放在 RenderPass 之後 */
  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    readonly configuration: N8AOConfiguration;
    setQualityMode(mode: N8AOQualityMode): void;
    setSize(width: number, height: number): void;
    dispose(): void;
  }
}
