import { BufferAttribute, BufferGeometry, IcosahedronGeometry, Vector3 } from 'three';

/**
 * 建立彎曲帶狀瀑布水簾幾何體（單位寬 1、單位落差 1，頂部在 y = 0、底部在 y = -1）：
 * - 頂端 0..0.14 段貼崖頂微向內延伸再平滑拋物線翻越崖唇（+Z 外拋）
 * - 中段沿崖面略向前拱起形成立體水柱弧度（X 軸中間鼓起、兩側後收）
 * - 底部隨霧化散開輕微擴寬 28%，使視覺上由實聚水簾自然過渡為飛濺水霧
 */
export function createCurvedWaterfallGeometry(widthSegs = 10, heightSegs = 22): BufferGeometry {
  const cols = widthSegs + 1;
  const rows = heightSegs + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  let vp = 0;
  let uvP = 0;
  for (let iy = 0; iy <= heightSegs; iy++) {
    const drop = iy / heightSegs; // 0 = 頂部崖唇，1 = 落入雲海底部
    const v = 1 - drop;

    // 拋物線水平外拋（頂部由島緣 -0.34 平滑貼地流出並越過崖唇至外拋 +1.0，下段受重力垂落）
    const spill = drop < 0.14
      ? -0.34 + (drop / 0.14) * 0.62
      : 0.28 + (1 - Math.exp(-(drop - 0.14) * 4.5)) * 0.72;
    // 垂直落差曲線：頂部 0.08 段緩折翻唇，其後順暢下墜至 -1.0
    const y = drop < 0.09
      ? -Math.pow(drop / 0.09, 1.9) * 0.042
      : -(0.042 + Math.pow((drop - 0.09) / 0.91, 1.06) * 0.958);
    // 頂部微收束、底部略散開（保持優雅水簾剪影而不肥腫）
    const widthFlare = 0.86 + drop * 0.26;
    // 水柱橫截面拱起厚度（強化受光立體弧度）
    const archDepth = 0.14 * (0.45 + 0.55 * Math.sin(drop * Math.PI));

    for (let ix = 0; ix <= widthSegs; ix++) {
      const u = ix / widthSegs;
      const sx = (u - 0.5) * widthFlare;
      const centerArch = Math.cos((u - 0.5) * Math.PI) * archDepth;
      const x = sx;
      const z = spill + centerArch;

      positions[vp++] = x;
      positions[vp++] = y;
      positions[vp++] = z;
      uvs[uvP++] = u;
      uvs[uvP++] = v;
    }
  }

  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < widthSegs; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // 面向 +Z 外側之逆時針三角形索引
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * 建立水霧／浪花用柔順立體球幾何體（參考 meteor-strike.js weldVertices + CloudGeometry）：
 * 透過共用頂點平滑法線消除二十面體摺痕，並略作靜態有機凹凸。
 */
export function createMistPuffGeometry(detail = 2): BufferGeometry {
  const raw = new IcosahedronGeometry(1, detail);
  const srcPos = raw.attributes['position']!;
  const posArr: number[] = [];
  const indices: number[] = [];
  const map = new Map<string, number>();
  const v = new Vector3();

  for (let i = 0; i < srcPos.count; i++) {
    v.fromBufferAttribute(srcPos, i);
    const key = `${Math.round(v.x * 1000)}_${Math.round(v.y * 1000)}_${Math.round(v.z * 1000)}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = posArr.length / 3;
      map.set(key, idx);
      const puff = 1 + (Math.sin(v.x * 2.7 + v.z * 2.1) * Math.cos(v.y * 2.4)) * 0.11;
      posArr.push(v.x * puff, v.y * puff, v.z * puff);
    }
    indices.push(idx);
  }
  raw.dispose();

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(posArr), 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
