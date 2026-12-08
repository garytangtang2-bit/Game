import { BufferGeometry, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three';

/**
 * 參考 assets-src/vfx-ref/effects/area/meteor-strike.js 的 weldVertices：
 * 將二十面體細分球共用頂點焊接，確保頂點位移連續無裂縫並產生平滑球面法線。
 */
export function weldCloudVertices(geometry: BufferGeometry, precision = 1e-4): BufferGeometry {
  const posAttr = geometry.attributes['position'];
  if (!posAttr) return geometry;
  const invPrec = 1 / precision;
  const newPositions: number[] = [];
  const newIndices: number[] = [];
  const vertexMap = new Map<string, number>();
  const idxAttr = geometry.index;
  const srcCount = idxAttr ? idxAttr.count : posAttr.count;

  for (let i = 0; i < srcCount; i++) {
    const vi = idxAttr ? idxAttr.getX(i) : i;
    const x = posAttr.getX(vi);
    const y = posAttr.getY(vi);
    const z = posAttr.getZ(vi);
    const key = `${Math.round(x * invPrec)}_${Math.round(y * invPrec)}_${Math.round(z * invPrec)}`;
    let mapped = vertexMap.get(key);
    if (mapped === undefined) {
      mapped = newPositions.length / 3;
      vertexMap.set(key, mapped);
      newPositions.push(x, y, z);
    }
    newIndices.push(mapped);
  }

  const welded = new BufferGeometry();
  welded.setAttribute('position', new Float32BufferAttribute(newPositions, 3));
  welded.setIndex(newIndices);
  geometry.dispose();
  return welded;
}

/**
 * 參考 meteor-strike.js 的 ensureOutwardWinding：
 * 確保所有三角面皆朝球心外向繞序並重新計算平滑頂點法線。
 */
export function ensureOutwardCloudWinding(geometry: BufferGeometry): BufferGeometry {
  const pos = geometry.attributes['position'];
  const idx = geometry.index;
  if (!pos || !idx) {
    geometry.computeVertexNormals();
    return geometry;
  }
  const vA = new Vector3();
  const vB = new Vector3();
  const vC = new Vector3();
  const e1 = new Vector3();
  const e2 = new Vector3();
  const normal = new Vector3();
  const centroid = new Vector3();
  const arr = idx.array;

  for (let i = 0; i < arr.length; i += 3) {
    const ia = arr[i]!;
    const ib = arr[i + 1]!;
    const ic = arr[i + 2]!;
    vA.fromBufferAttribute(pos, ia);
    vB.fromBufferAttribute(pos, ib);
    vC.fromBufferAttribute(pos, ic);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    normal.crossVectors(e1, e2);
    centroid.addVectors(vA, vB).add(vC).multiplyScalar(1 / 3);
    if (normal.dot(centroid) < 0) {
      arr[i + 1] = ic;
      arr[i + 2] = ib;
    }
  }
  idx.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 參考 meteor-strike.js 的 createSmoothCloudGeometry：
 * 建立具清晰低頻波瓣起伏的焊接 3D 雲球（InstancedMesh 基礎瓣體）。
 * - detail = 1：42 頂點／80 三角形（低畫質雲海波枕）
 * - detail = 2：92 頂點／180 三角形（中高畫質雲海波枕；低畫質積雲）
 * - detail = 3：162 頂點／320 三角形（中高畫質立體積雲叢集）
 */
export function createSmoothCloudGeometry(
  radius = 1,
  detail = 2,
  seed = 314,
  puffiness = 0.20,
): BufferGeometry {
  const geo = weldCloudVertices(new IcosahedronGeometry(radius, detail));
  const pos = geo.attributes['position']!;
  const v = new Vector3();
  const s1 = seed * 1.13;
  const s2 = seed * 2.37;

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // 雙頻立體鼓包：低頻塑造大雲瓣輪廓，中頻補出次級花椰菜突起
    const macro = Math.sin(v.x * 2.2 + s1) * Math.cos(v.y * 2.1 + s2) * Math.cos(v.z * 1.9 - s2 * 0.5);
    const sub = Math.sin(v.z * 3.7 - s1) * Math.cos(v.x * 3.3 + v.y * 2.9);
    const billow = macro * 0.72 + sub * 0.42;
    v.multiplyScalar(1 + billow * puffiness * 0.62);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  return ensureOutwardCloudWinding(geo);
}

/**
 * 建立極座標細分圓盤雲海基底（無接縫、近處密遠處疏），
 * 供頂點著色器進行 3D 脊狀翻湧起伏位移，填補雲枕深谷並延展至地平線。
 */
export function createCloudBedGeometry(maxRadius = 560, radialSegs = 28, angularSegs = 48): BufferGeometry {
  const positions: number[] = [0, 0, 0];
  const indices: number[] = [];

  for (let ri = 1; ri <= radialSegs; ri++) {
    const t = ri / radialSegs;
    // 非線性半徑分佈：主島周圍網格較密、遠處漸疏，節省三角形
    const r = maxRadius * Math.pow(t, 1.55);
    for (let ai = 0; ai < angularSegs; ai++) {
      const a = (ai / angularSegs) * Math.PI * 2;
      positions.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    }
  }

  for (let ai = 0; ai < angularSegs; ai++) {
    const nxt = (ai + 1) % angularSegs;
    indices.push(0, 1 + nxt, 1 + ai);
  }
  for (let ri = 1; ri < radialSegs; ri++) {
    const base0 = 1 + (ri - 1) * angularSegs;
    const base1 = 1 + ri * angularSegs;
    for (let ai = 0; ai < angularSegs; ai++) {
      const nxt = (ai + 1) % angularSegs;
      indices.push(base0 + ai, base0 + nxt, base1 + nxt);
      indices.push(base0 + ai, base1 + nxt, base1 + ai);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
