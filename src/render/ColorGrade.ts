import { LinearFilter, LinearSRGBColorSpace, RGBAFormat, UnsignedByteType } from 'three';
import { LookupTexture } from 'postprocessing';

/**
 * 程序化 3D LUT 調色（修正色彩空間後對照目標圖結構）：
 *  - 暗部推向清澈冷藍紫並微提底色，確保陰影面 B >= R、不偏暗紅亦不死黑
 *  - 中間調帶柔和粉紫灰氣韻，貼合石板走道中調目標
 *  - 高光推向暖金橙米並壓抑藍通道，保留夕陽暖意且不令天空過曝
 *
 * 重要：postprocessing 的 LUT3DEffect 已將輸入轉為 sRGB 並在輸出後轉回 Linear，
 * LUT 貼圖本身必須保持 LinearSRGBColorSpace（RGBA8），不可設為 SRGBColorSpace，
 * 否則 WebGL2 會上傳為 SRGB8_ALPHA8 造成 GPU 硬體與 EffectPass 雙重 sRGBToLinear（全畫面失去 gamma 變暗偏紅）。
 */
export function createDuskLUT(size = 32): LookupTexture {
  const data = new Uint8Array(size * size * size * 4);
  // 暗部冷藍紫（僅鎖定真正陰影）、中調乾淨自然（不染紫壓綠）、高光夕陽暖金橙
  const shadowTint = [0.88, 0.90, 1.18];
  const midTint = [1.01, 1.00, 0.99];
  const highTint = [1.07, 0.99, 0.85];
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        let R = r / (size - 1);
        let G = g / (size - 1);
        let B = b / (size - 1);
        const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        const ws = Math.pow(1 - lum, 2.6);
        const wm = 4 * lum * (1 - lum);
        const wh = Math.pow(lum, 1.45);
        const tint = (c: number, idx: 0 | 1 | 2): number => {
          const s = shadowTint[idx] ?? 1;
          const m = midTint[idx] ?? 1;
          const h = highTint[idx] ?? 1;
          return c * (1 + (s - 1) * ws * 0.48 + (m - 1) * wm * 0.24 + (h - 1) * wh * 0.58);
        };
        R = tint(R, 0);
        G = tint(G, 1);
        B = tint(B, 2);
        // 極輕微暗部冷藍紫托底，防死黑且消除灰紫霧膜感
        const lift = Math.pow(1 - lum, 3.6);
        R += 0.003 * lift;
        G += 0.005 * lift;
        B += 0.018 * lift;
        // 中度 S-curve（0.18），拉開受光與陰影對比同時保持中調石板亮度
        const sCurve = (c: number): number => {
          const x = Math.min(1, Math.max(0, c));
          const sm = x * x * (3 - 2 * x);
          return x + (sm - x) * 0.18;
        };
        R = sCurve(R);
        G = sCurve(G);
        B = sCurve(B);
        // 飽和度提升 +18%（高亮天空區柔和收斂至 +10%，防止夕陽雲海過曝爆色）
        const l2 = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        const hiGuard = Math.min(1, Math.max(0, (l2 - 0.76) / 0.22));
        const sat = 1.18 - hiGuard * 0.08;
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
  // 保持 LinearSRGBColorSpace，避免 Three.js 以 SRGB8_ALPHA8 上傳導致雙重 EOTF 壓暗
  lut.colorSpace = LinearSRGBColorSpace;
  lut.needsUpdate = true;
  return lut;
}
