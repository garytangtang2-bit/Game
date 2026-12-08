import { CanvasTexture, ClampToEdgeWrapping, DataTexture, RGBAFormat, SRGBColorSpace } from 'three';

export interface CapeTextures {
  map: CanvasTexture;
  normalMap: DataTexture;
}

/**
 * 程序化生成披風貼圖（布料垂直褶皺明暗＋兩側與下擺金／銀鑲邊＋簡易法線貼圖）：
 * 讓角色背影不再是一塊死平紅板，擁有布料垂墜感與精緻滾邊。
 */
export function createCapeTextures(
  baseHex: string,
  darkHex: string,
  trimHex: string,
  trimLightHex: string,
): CapeTextures {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // 1) 主布料由上至下微漸層
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, darkHex);
    grad.addColorStop(0.28, baseHex);
    grad.addColorStop(0.85, baseHex);
    grad.addColorStop(1, darkHex);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // 2) 深酒紅褶皺陰影與鮮紅脊線高光（強化背後立體布料層次）
    for (let i = 0; i < 4; i++) {
      const topX = size * (0.22 + i * 0.19);
      const botX = size * (0.14 + i * 0.24);
      const gFold = ctx.createLinearGradient(botX - 26, 0, botX + 26, 0);
      gFold.addColorStop(0, 'rgba(0,0,0,0)');
      gFold.addColorStop(0.32, 'rgba(14,2,10,0.52)');
      gFold.addColorStop(0.58, 'rgba(255,135,105,0.22)');
      gFold.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gFold;
      ctx.beginPath();
      ctx.moveTo(topX - 10, 0);
      ctx.lineTo(topX + 10, 0);
      ctx.lineTo(botX + 28, size);
      ctx.lineTo(botX - 28, size);
      ctx.closePath();
      ctx.fill();
    }

    // 3) 加闊提亮的雙層金／銀織邊（遠鏡與背影亦清楚見到金邊輪廓）
    const outer = 26;
    const innerOff = 36;
    const innerW = 7;
    ctx.fillStyle = trimHex;
    ctx.fillRect(0, 0, outer, size);
    ctx.fillRect(size - outer, 0, outer, size);
    ctx.fillRect(0, size - outer - 6, size, outer + 6);

    // 亮金高光主條與內雙邊飾紋
    ctx.fillStyle = trimLightHex;
    ctx.fillRect(6, 0, 9, size);
    ctx.fillRect(size - 15, 0, 9, size);
    ctx.fillRect(0, size - outer + 2, size, 9);
    ctx.fillRect(innerOff, 0, innerW, size - innerOff);
    ctx.fillRect(size - innerOff - innerW, 0, innerW, size - innerOff);
    ctx.fillRect(innerOff, size - innerOff - 6, size - innerOff * 2, innerW);

    // 領口加厚亮金裝飾邊
    ctx.fillStyle = trimHex;
    ctx.fillRect(0, 0, size, 18);
    ctx.fillStyle = trimLightHex;
    ctx.fillRect(0, 4, size, 7);
  }

  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.wrapS = ClampToEdgeWrapping;
  map.wrapT = ClampToEdgeWrapping;
  map.needsUpdate = true;

  // 簡易程序化布褶法線貼圖（64×64），讓夕陽照過披風時呈現柔和布面立體起伏
  const nSize = 64;
  const nData = new Uint8Array(nSize * nSize * 4);
  for (let y = 0; y < nSize; y++) {
    const v = y / (nSize - 1);
    for (let x = 0; x < nSize; x++) {
      const u = x / (nSize - 1);
      const foldSlope = Math.cos(u * Math.PI * 8.0) * (0.28 + 0.35 * v);
      const weave = Math.sin(u * 40.0) * 0.04;
      const nx = Math.max(-0.8, Math.min(0.8, foldSlope + weave));
      const ny = Math.sin(v * 28.0) * 0.05;
      const nz = Math.sqrt(Math.max(0.1, 1 - nx * nx - ny * ny));
      const idx = (y * nSize + x) * 4;
      nData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;
    }
  }
  const normalMap = new DataTexture(nData, nSize, nSize, RGBAFormat);
  normalMap.wrapS = ClampToEdgeWrapping;
  normalMap.wrapT = ClampToEdgeWrapping;
  normalMap.needsUpdate = true;

  return { map, normalMap };
}
