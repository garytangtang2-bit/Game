import data from '../data/quality.json';

export type QualityLevel = 'low' | 'medium' | 'high';
export const QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high'];
export const QUALITY_LABELS: Readonly<Record<QualityLevel, string>> = { low: '低', medium: '中', high: '高' };

export interface QualityPreset {
  /** min(devicePixelRatio, 上限)：低 1.0、中 1.25、高 1.75 */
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
  /** 屏幕空間太陽光暈與體積光束（低畫質關閉） */
  godRays: boolean;
  /** 遠景輕微景深柔化（低畫質關閉，中／高畫質可於 ?debug 開關） */
  dof: boolean;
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
