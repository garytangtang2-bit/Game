import { LinearFilter, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three';
import { LookupTexture } from 'postprocessing';

/**
 * 程序化 3D LUT 調色（對照目標圖粉紫夕陽＋暖金高光）：
 *  - 暗部推向夢幻紫藍並微提底色，防止陰影死黑
 *  - 中間調帶柔和粉紫夕陽氛圍
 *  - 高光推向暖金琥珀，配合輕微 S 曲線與鮮明色彩飽和
 */
export function createDuskLUT(size = 32): LookupTexture {
  const data = new Uint8Array(size * size * size * 4);
  const shadowTint = [1.05, 0.86, 1.24];
  const midTint = [1.04, 0.96, 1.05];
  const highTint = [1.11, 1.01, 0.83];
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        let R = r / (size - 1);
        let G = g / (size - 1);
        let B = b / (size - 1);
        const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        const ws = Math.pow(1 - lum, 2.1);
        const wm = 4 * lum * (1 - lum);
        const wh = Math.pow(lum, 1.55);
        const tint = (c: number, idx: 0 | 1 | 2): number => {
          const s = shadowTint[idx] ?? 1;
          const m = midTint[idx] ?? 1;
          const h = highTint[idx] ?? 1;
          return c * (1 + (s - 1) * ws * 0.58 + (m - 1) * wm * 0.35 + (h - 1) * wh * 0.65);
        };
        R = tint(R, 0);
        G = tint(G, 1);
        B = tint(B, 2);
        // 極暗部微幅注入紫韻，確保暗部呈紫色而非死黑
        const lift = Math.pow(1 - lum, 3.0);
        R += 0.024 * lift;
        G += 0.011 * lift;
        B += 0.044 * lift;
        // 輕柔 S 曲線強化畫面立體層次
        const sCurve = (c: number): number => {
          const x = Math.min(1, Math.max(0, c));
          const sm = x * x * (3 - 2 * x);
          return x + (sm - x) * 0.18;
        };
        R = sCurve(R);
        G = sCurve(G);
        B = sCurve(B);
        // 鮮明夕陽飽和度（1.06）
        const l2 = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        const sat = 1.06;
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
