import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, LatheGeometry, Vector2 } from 'three';

/** 建築部件的單位幾何形狀：外框皆為 1×1×1，以外框中心為原點，實際大小由實例矩陣縮放 */
export type PartShape = 'box' | 'cyl' | 'cyl8' | 'roofHip' | 'roofRidge' | 'jar' | 'bell';

/**
 * 中式屋頂：四角起翹、屋面內凹。
 * ridgeHalf = 屋脊半長（以單位寬度計）；0 = 攢尖頂（亭、鐘樓），>0 = 廡殿式長屋脊（牌坊、大殿）。
 * 以網格生成上表面，四邊裙板與底面封閉，形成實心體（陰影與碰撞都正確）。
 */
function roofGeometry(ridgeHalf: number, segments = 20): BufferGeometry {
  const N = segments;
  const pos: number[] = [];
  const idx: number[] = [];
  const height = (u: number, v: number): number => {
    // r：0 = 屋脊，1 = 屋簷
    const ru = ridgeHalf > 0 ? Math.max(0, Math.abs(u) - ridgeHalf) / (0.5 - ridgeHalf) : Math.abs(u) / 0.5;
    const rv = Math.abs(v) / 0.5;
    const r = Math.min(1, Math.max(ru, rv));
    // 內凹屋面：(1-r)^1.7
    let h = Math.pow(1 - r, 1.7) * 0.82;
    // 四角起翹：只在靠近角落處抬升
    const corner = Math.pow(Math.min(1, Math.abs(u) * 2) * Math.min(1, Math.abs(v) * 2), 6);
    h += corner * 0.2;
    return h + 0.08; // 屋簷厚度
  };
  // 上表面
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const u = i / N - 0.5;
      const v = j / N - 0.5;
      pos.push(u, height(u, v), v);
    }
  }
  const row = N + 1;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      // 以屋脊方向決定對角線，避免角落出現折痕
      if ((i < N / 2) === (j < N / 2)) idx.push(a, c, b, b, c, d);
      else idx.push(a, c, d, a, d, b);
    }
  }
  // 底面四角（y = 0），加上四邊裙板
  const base = pos.length / 3;
  pos.push(-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5);
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  const edge = (from: number, step: number, cornerA: number, cornerB: number): void => {
    // 沿邊緣的上表面頂點與底面兩角組成扇形
    const start = pos.length / 3;
    for (let k = 0; k <= N; k++) {
      const vi = from + k * step;
      pos.push(pos[vi * 3] ?? 0, pos[vi * 3 + 1] ?? 0, pos[vi * 3 + 2] ?? 0);
    }
    const mid = Math.floor(N / 2);
    for (let k = 0; k < N; k++) {
      const corner = k < mid ? cornerA : cornerB;
      idx.push(start + k, start + k + 1, corner);
    }
    idx.push(start + mid, cornerB, cornerA);
  };
  edge(0, 1, base, base + 1); // v = -0.5
  edge(N * row + N, -1, base + 2, base + 3); // v = +0.5（反向）
  edge(N * row, -row, base + 3, base); // u = -0.5
  edge(N, row, base + 1, base + 2); // u = +0.5
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingBox();
  const bb = g.boundingBox;
  if (bb) {
    // 正規化成 1×1×1、以中心為原點
    const h = bb.max.y - bb.min.y;
    g.translate(0, -bb.min.y, 0);
    g.scale(1, 1 / h, 1);
    g.translate(0, -0.5, 0);
  }
  return g;
}

function jarGeometry(): BufferGeometry {
  // 酒罈輪廓：窄口、圓肩、收腹
  const pts = [
    [0.0, 0], [0.32, 0], [0.38, 0.08], [0.46, 0.3], [0.5, 0.5], [0.46, 0.68], [0.34, 0.82],
    [0.22, 0.88], [0.2, 0.95], [0.24, 1.0], [0.0, 1.0],
  ].map(([x, y]) => new Vector2(x ?? 0, (y ?? 0) - 0.5));
  return new LatheGeometry(pts, 14);
}

function bellGeometry(): BufferGeometry {
  // 銅鐘輪廓：鐘鈕、鐘肩、鐘口外擴
  const pts = [
    [0.0, 1.0], [0.12, 1.0], [0.12, 0.9], [0.34, 0.86], [0.4, 0.7], [0.42, 0.3], [0.47, 0.08], [0.5, 0.0], [0.44, 0.0], [0.38, 0.1], [0.0, 0.12],
  ].map(([x, y]) => new Vector2(x ?? 0, (y ?? 0) - 0.5));
  return new LatheGeometry(pts, 16);
}

/** 建立所有部件幾何（每種一份，供 InstancedMesh 共用） */
export function createPartGeometries(): Record<PartShape, BufferGeometry> {
  return {
    box: new BoxGeometry(1, 1, 1),
    cyl: new CylinderGeometry(0.5, 0.5, 1, 14, 1),
    cyl8: new CylinderGeometry(0.5, 0.5, 1, 8, 1),
    roofHip: roofGeometry(0),
    roofRidge: roofGeometry(0.3),
    jar: jarGeometry(),
    bell: bellGeometry(),
  };
}
