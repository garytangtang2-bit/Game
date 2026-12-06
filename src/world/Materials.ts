import { CanvasTexture, Color, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, type Material } from 'three';

export type MatKey =
  | 'stone' | 'stoneDark' | 'wood' | 'lacquer' | 'tile' | 'plaster' | 'bronze' | 'jar'
  | 'lanternGlow' | 'rock' | 'ground' | 'cloth' | 'skin' | 'steel';

/**
 * 灰盒階段的 PBR 材質：顏色與粗糙度已按最終美術方向設定（朱紅柱、青灰瓦、暖灰石）。
 * 里程碑 7 會換上正式貼圖，材質鍵不變，因此建築定義不需改動。
 */
export function createMaterials(anisotropy: number): Record<MatKey, MeshStandardMaterial> {
  const std = (color: number, roughness: number, metalness = 0, extra: Partial<MeshStandardMaterial> = {}): MeshStandardMaterial => {
    const m = new MeshStandardMaterial({ color, roughness, metalness });
    Object.assign(m, extra);
    return m;
  };
  const ground = std(0xffffff, 0.92);
  const tex = createPlazaTexture();
  tex.anisotropy = anisotropy;
  ground.map = tex;
  return {
    stone: std(0x9a958c, 0.88),
    stoneDark: std(0x5f5b56, 0.9),
    wood: std(0x6b4a33, 0.78),
    lacquer: std(0x8e2a20, 0.55), // 朱漆柱
    tile: std(0x3a4148, 0.7), // 青灰瓦
    plaster: std(0xd9cfbd, 0.95), // 粉牆
    bronze: std(0x7a5a2e, 0.45, 0.85),
    jar: std(0x5a3520, 0.35), // 釉面酒罈
    lanternGlow: std(0x2a1a0a, 0.6, 0, { emissive: new Color(1.0, 0.62, 0.28), emissiveIntensity: 3.2 }),
    rock: std(0x6d6760, 0.95),
    ground,
    cloth: std(0xe9ece6, 0.85), // 佔位角色：白衣
    skin: std(0xf0d9c8, 0.6),
    steel: std(0xc7ccd2, 0.28, 0.9),
  };
}

/**
 * 程序化石板地面貼圖：錯縫石板、縫隙、色差與細微噪點。
 * 以 Canvas 生成，省去外部素材下載，並讓每塊石板色調略有不同。
 */
function createPlazaTexture(): CanvasTexture {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  // willReadFrequently：使用 CPU 畫布，避免 getImageData 觸發 GPU 回讀停頓
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('Canvas 2D 不可用');
  // 決定性亂數：每次載入結果相同
  let seed = 1337;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  g.fillStyle = '#4c4843';
  g.fillRect(0, 0, S, S);
  const rows = 8;
  const rh = S / rows;
  for (let r = 0; r < rows; r++) {
    let x = r % 2 === 0 ? 0 : -rh * 0.6;
    while (x < S) {
      const w = rh * (1.1 + rnd() * 0.9);
      const v = 128 + Math.floor((rnd() - 0.5) * 26);
      const warm = Math.floor(rnd() * 8);
      g.fillStyle = `rgb(${v + warm},${v + warm - 4},${v - 8})`;
      const gap = 5;
      g.fillRect(x + gap, r * rh + gap, w - gap * 2, rh - gap * 2);
      // 石板表面斑駁
      for (let k = 0; k < 40; k++) {
        const a = 0.04 + rnd() * 0.05;
        g.fillStyle = rnd() > 0.5 ? `rgba(255,250,240,${a})` : `rgba(20,18,15,${a})`;
        const px = x + gap + rnd() * (w - gap * 2);
        const py = r * rh + gap + rnd() * (rh - gap * 2);
        g.beginPath();
        g.arc(px, py, 4 + rnd() * 22, 0, Math.PI * 2);
        g.fill();
      }
      x += w;
    }
  }
  // 整體細噪點
  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * 14;
    d[i] = (d[i] ?? 0) + n;
    d[i + 1] = (d[i + 1] ?? 0) + n;
    d[i + 2] = (d[i + 2] ?? 0) + n;
  }
  g.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  return t;
}

export function forEachMaterial(mats: Record<MatKey, Material>, fn: (m: Material) => void): void {
  for (const m of Object.values(mats)) fn(m);
}
