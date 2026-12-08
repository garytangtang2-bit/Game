import { BufferAttribute, BufferGeometry } from 'three';

/**
 * 建立帶不規則缺角與 45° 上緣倒角的古堡石板幾何（每塊 32 三角形）：
 * - 將四角做非對稱斜切（其中兩角明顯崩缺內縮），配合每塊隨機 90°/180°/270° 旋轉與微傾斜，
 *   消除整齊矩形磚塊感，呈現目標圖中古堡殘道的磨損石板輪廓。
 * - 頂點色寫入倒角磨白邊緣與石側底部 AO，配合 applyStandardStoneShader 強化立體縫隙。
 */
export function buildChippedSlabGeo(): BufferGeometry {
  // 八邊形不規則外輪廓（頂視逆時針，其中 (+X,+Z) 與 (-X,-Z) 兩角有明顯缺角削邊）
  const ring: readonly [number, number][] = [
    [-0.48, -0.34], // 0: 西北缺角左
    [-0.31, -0.49], // 1: 西北缺角上
    [0.43, -0.47],  // 2: 東北微削
    [0.50, -0.36],  // 3: 東北側
    [0.47, 0.28],   // 4: 東南大缺角右
    [0.24, 0.48],   // 5: 東南大缺角下
    [-0.41, 0.49],  // 6: 西南微削
    [-0.50, 0.37],  // 7: 西南側
  ];
  const n = ring.length;
  const topScale = 0.85;
  const yBot = -0.50;
  const yMid = 0.26;
  const yTop = 0.50;

  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];

  const pushV = (x: number, y: number, z: number, tone: number): void => {
    pos.push(x, y, z);
    uv.push(x + 0.5, z + 0.5);
    col.push(tone, tone * 0.995, tone * 0.985);
  };

  // 1) 頂面扇形（中心微拱 +0.025 增加手鑿石板凹凸）
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    pushV(0, yTop + 0.025, 0, 1.01);
    pushV(b[0] * topScale, yTop, b[1] * topScale, 0.98);
    pushV(a[0] * topScale, yTop, a[1] * topScale, 0.98);
  }

  // 2) 上緣 45° 倒角條（磨白提亮邊緣，強化夕陽高光輪廓）
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const axT = a[0] * topScale;
    const azT = a[1] * topScale;
    const bxT = b[0] * topScale;
    const bzT = b[1] * topScale;
    // quad: aMid -> aTop -> bTop -> bMid
    pushV(a[0], yMid, a[1], 1.05);
    pushV(axT, yTop, azT, 1.09);
    pushV(bxT, yTop, bzT, 1.09);

    pushV(a[0], yMid, a[1], 1.05);
    pushV(bxT, yTop, bzT, 1.09);
    pushV(b[0], yMid, b[1], 1.05);
  }

  // 3) 垂直石側（底部壓暗形成灰縫陰影）
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    pushV(a[0], yBot, a[1], 0.74);
    pushV(a[0], yMid, a[1], 0.94);
    pushV(b[0], yMid, b[1], 0.94);

    pushV(a[0], yBot, a[1], 0.74);
    pushV(b[0], yMid, b[1], 0.94);
    pushV(b[0], yBot, b[1], 0.74);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.computeVertexNormals();
  return geo;
}
