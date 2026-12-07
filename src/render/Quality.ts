import data from '../data/quality.json';

export type QualityLevel = 'low' | 'medium' | 'high';
export const QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high'];
export const QUALITY_LABELS: Readonly<Record<QualityLevel, string>> = { low: '低', medium: '中', high: '高' };

export interface QualityPreset {
  /** min(devicePixelRatio, 上限)：絕不使用 Retina 原生 2.0 */
  pixelRatioCap: number;
  shadowMapSize: number;
  shadowCascades: number;
  /** 陰影覆蓋的最遠距離（公尺） */
  shadowFar: number;
  antialias: 'fxaa' | 'smaa';
  bloom: boolean;
  /** bloom mipmap 模糊層數（越多光暈越大，成本越高） */
  bloomLevels: number;
  vignette: boolean;
  lut: boolean;
  /** 螢幕空間環境光遮蔽（N8AO）：off / half（半解析度計算再依深度升採樣）/ full */
  ssao: 'off' | 'half' | 'full';
  particleDensity: number;
  /** 水面平面反射（多渲染一次場景，低畫質關閉） */
  waterReflection: boolean;
  anisotropy: number;
}

const PRESETS: Readonly<Record<QualityLevel, QualityPreset>> = data as Record<QualityLevel, QualityPreset>;

export function getPreset(level: QualityLevel): QualityPreset {
  return PRESETS[level];
}
