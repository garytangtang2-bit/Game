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
  const topScale = 0.82;
  const yBot = -0.50;
  const yMid = 0.24;
  const yTop = 0.50;

  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];

  const pushV = (x: number, y: number, z: number, tone: number): void => {
    pos.push(x, y, z);
    uv.push(x + 0.5, z + 0.5);
    col.push(tone, tone * 0.992, tone * 0.980);
  };

  // 1) 頂面扇形（中心微拱 +0.032 並於各邊微幅起伏，呈現手工鑿石微凹凸）
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const liftA = (i % 2 === 0 ? 0.012 : -0.008);
    const liftB = ((i + 1) % 2 === 0 ? 0.012 : -0.008);
    pushV(0, yTop + 0.032, 0, 1.02);
    pushV(b[0] * topScale, yTop + liftB, b[1] * topScale, 0.97);
    pushV(a[0] * topScale, yTop + liftA, a[1] * topScale, 0.97);
  }

  // 2) 上緣磨圓倒角條（磨白高光邊緣，配合 shader 呈圓潤磨損石緣）
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const axT = a[0] * topScale;
    const azT = a[1] * topScale;
    const bxT = b[0] * topScale;
    const bzT = b[1] * topScale;
    const liftA = (i % 2 === 0 ? 0.012 : -0.008);
    const liftB = ((i + 1) % 2 === 0 ? 0.012 : -0.008);
    pushV(a[0], yMid, a[1], 1.02);
    pushV(axT, yTop + liftA, azT, 1.12);
    pushV(bxT, yTop + liftB, bzT, 1.12);

    pushV(a[0], yMid, a[1], 1.02);
    pushV(bxT, yTop + liftB, bzT, 1.12);
    pushV(b[0], yMid, b[1], 1.02);
  }

  // 3) 垂直石側（底部深度壓暗 AO 0.50，配合填泥陰影令石縫立體分明）
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    pushV(a[0], yBot, a[1], 0.50);
    pushV(a[0], yMid, a[1], 0.86);
    pushV(b[0], yMid, b[1], 0.86);

    pushV(a[0], yBot, a[1], 0.50);
    pushV(b[0], yMid, b[1], 0.86);
    pushV(b[0], yBot, b[1], 0.50);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * 建立路邊散落碎石叢幾何（3 顆高低錯落嘅扁平多面小碎石合併為單一實例，共 24 三角形）：
 * 用於石板路同草地交界嘅自然碎石過渡帶（InstancedMesh 單一 draw call）。
 */
export function buildGravelClusterGeo(): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];

  // 3 顆小石規格：[ox, oz, rx, ry, rz, tone]
  const stones: readonly [number, number, number, number, number, number][] = [
    [0.0, 0.0, 0.11, 0.055, 0.09, 1.02],
    [0.14, 0.08, 0.075, 0.042, 0.065, 0.90],
    [-0.11, 0.09, 0.065, 0.036, 0.08, 0.84],
  ];

  // 每顆小石以低面 4 邊錐頂＋底座構成（8 三角形/顆 × 3 = 24 三角形）
  const dirs: readonly [number, number][] = [
    [1.0, 0.15],
    [0.1, 1.0],
    [-0.95, 0.25],
    [-0.2, -0.95],
  ];

  const pushTri = (
    ax: number, ay: number, az: number, ta: number,
    bx: number, by: number, bz: number, tb: number,
    cx: number, cy: number, cz: number, tc: number,
  ): void => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uv.push(ax + 0.5, az + 0.5, bx + 0.5, bz + 0.5, cx + 0.5, cz + 0.5);
    col.push(ta, ta * 0.98, ta * 0.95, tb, tb * 0.98, tb * 0.95, tc, tc * 0.98, tc * 0.95);
  };

  for (const [ox, oz, rx, ry, rz, tone] of stones) {
    const topX = ox + rx * 0.12;
    const topZ = oz - rz * 0.10;
    const topY = ry;
    const midY = ry * 0.35;
    const botY = -ry * 0.35;
    for (let i = 0; i < 4; i++) {
      const d0 = dirs[i]!;
      const d1 = dirs[(i + 1) % 4]!;
      const x0 = ox + d0[0] * rx, z0 = oz + d0[1] * rz;
      const x1 = ox + d1[0] * rx, z1 = oz + d1[1] * rz;
      pushTri(topX, topY, topZ, tone * 1.08, x1, midY, z1, tone * 0.92, x0, midY, z0, tone * 0.92);
      pushTri(x0, midY, z0, tone * 0.88, x1, midY, z1, tone * 0.88, ox, botY, oz, tone * 0.52);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.computeVertexNormals();
  return geo;
}
