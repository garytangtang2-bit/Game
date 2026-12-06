import { LinearFilter, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three';
import { LookupTexture } from 'postprocessing';

/**
 * 程序化 3D LUT 調色（不需外部 .cube 檔）：
 *  - 暖高光、冷陰影（split toning）：亮部推向琥珀，暗部推向藍青
 *  - 輕微 S 曲線提高對比
 *  - 略降飽和後再補回中間調飽和，避免夕陽過艷
 * 輸入／輸出皆為 sRGB（色調映射之後套用）。
 */
export function createDuskLUT(size = 32): LookupTexture {
  const data = new Uint8Array(size * size * size * 4);
  const shadowTint = [0.86, 0.95, 1.12];
  const highTint = [1.08, 1.0, 0.86];
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        let R = r / (size - 1);
        let G = g / (size - 1);
        let B = b / (size - 1);
        const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        // split toning 權重：陰影權重在暗部最大，高光權重在亮部最大
        const ws = Math.pow(1 - lum, 2.2);
        const wh = Math.pow(lum, 1.6);
        const tint = (c: number, idx: 0 | 1 | 2): number => {
          const s = shadowTint[idx] ?? 1;
          const h = highTint[idx] ?? 1;
          return c * (1 + (s - 1) * ws * 0.55 + (h - 1) * wh * 0.6);
        };
        R = tint(R, 0);
        G = tint(G, 1);
        B = tint(B, 2);
        // S 曲線（以 0.5 為中心的 smoothstep 混合）
        const s = (c: number): number => {
          const x = Math.min(1, Math.max(0, c));
          const sm = x * x * (3 - 2 * x);
          return x + (sm - x) * 0.22;
        };
        R = s(R);
        G = s(G);
        B = s(B);
        // 飽和度：整體 0.94
        const l2 = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        const sat = 0.94;
        R = l2 + (R - l2) * sat;
        G = l2 + (G - l2) * sat;
        B = l2 + (B - l2) * sat;
        data[i++] = Math.round(Math.min(1, Math.max(0, R)) * 255);
        data[i++] = Math.round(Math.min(1, Math.max(0, G)) * 255);
        data[i++] = Math.round(Math.min(1, Math.max(0, B)) * 255);
        data[i++] = 255;
      }
    }
  }
  const lut = new LookupTexture(data, size);
  lut.type = UnsignedByteType;
  lut.format = RGBAFormat;
  lut.minFilter = LinearFilter;
  lut.magFilter = LinearFilter;
  lut.colorSpace = SRGBColorSpace;
  lut.needsUpdate = true;
  return lut;
}
