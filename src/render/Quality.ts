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
  ssao: boolean;
  particleDensity: number;
  bambooDensity: number;
  anisotropy: number;
}

const PRESETS: Readonly<Record<QualityLevel, QualityPreset>> = data as Record<QualityLevel, QualityPreset>;

export function getPreset(level: QualityLevel): QualityPreset {
  return PRESETS[level];
}
