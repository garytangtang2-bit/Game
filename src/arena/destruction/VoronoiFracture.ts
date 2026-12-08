import { BufferAttribute, BufferGeometry, Vector3 } from 'three';

type Vec3Tuple = [number, number, number];

interface ClipFace {
  verts: Vec3Tuple[];
  isOuter: boolean;
}

/** 單款預切割凸碎片變體資料（幾何與 Rapier 凸包皆以碎片質心為原點） */
export interface FractureShardVariant {
  readonly variantId: number;
  readonly geometry: BufferGeometry;
  /** 碎片質心於原始單位方塊 [-0.5, 0.5]^3 內之偏移 */
  readonly centroid: Vector3;
  /** 單位方塊空間內的半包圍盒尺寸 */
  readonly halfExtents: Vector3;
  /** 以質心為原點的去重凸包頂點（供 Rapier convexHull 縮放建立碰撞體） */
  readonly hullVerts: Float32Array;
  /** 佔原石塊的估算體積比例（判斷使用 convexHull 或簡化 cuboid） */
  readonly volumeRatio: number;
}

/** 載入時一次性預切割完成的碎片幾何庫 */
export interface FractureLibrary {
  /** 10 款不規則凸石塊碎片（0..5 為 6 件爆心粉碎組，6..9 為 4 件大塊撞碎組） */
  readonly stoneVariants: readonly FractureShardVariant[];
  /** 6 件式爆心 Voronoi 組合索引（完整拼成單位磚） */
  readonly blastPattern: readonly number[];
  /** 4 件式撞地二次碎裂／低畫質 Voronoi 組合索引 */
  readonly chunkPattern: readonly number[];
  /** 2 款石板藍尖頂碎片變體 */
  readonly roofVariants: readonly FractureShardVariant[];
  /** 2 款木門劈裂木板碎片變體 */
  readonly woodVariants: readonly FractureShardVariant[];
}

let cachedLibrary: FractureLibrary | null = null;

/** 建立初始單位立方體 [-0.5, 0.5]^3 的 6 個外牆面 */
function makeUnitCubeFaces(hx = 0.5, hy = 0.5, hz = 0.5): ClipFace[] {
  return [
    { isOuter: true, verts: [[hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz], [hx, -hy, hz]] },
    { isOuter: true, verts: [[-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz], [-hx, -hy, -hz]] },
    { isOuter: true, verts: [[-hx, hy, -hz], [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz]] },
    { isOuter: true, verts: [[-hx, -hy, hz], [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz]] },
    { isOuter: true, verts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { isOuter: true, verts: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
  ];
}

/** 以半空間平面 (p - mid)·normal <= 0 裁切凸多面體並自動封口（標記為內部斷面） */
function clipPolyhedronByPlane(
  faces: ClipFace[],
  mid: Vec3Tuple,
  normal: Vec3Tuple,
): ClipFace[] {
  const eps = 1e-5;
  const outFaces: ClipFace[] = [];
  const capPts: Vec3Tuple[] = [];

  const pushCapPt = (pt: Vec3Tuple): void => {
    for (const q of capPts) {
      if (Math.abs(q[0] - pt[0]) + Math.abs(q[1] - pt[1]) + Math.abs(q[2] - pt[2]) < 1e-4) return;
    }
    capPts.push(pt);
  };

  for (const face of faces) {
    const v = face.verts;
    if (v.length < 3) continue;
    const clipped: Vec3Tuple[] = [];
    for (let i = 0; i < v.length; i++) {
      const a = v[i]!;
      const b = v[(i + 1) % v.length]!;
      const da = (a[0] - mid[0]) * normal[0] + (a[1] - mid[1]) * normal[1] + (a[2] - mid[2]) * normal[2];
      const db = (b[0] - mid[0]) * normal[0] + (b[1] - mid[1]) * normal[1] + (b[2] - mid[2]) * normal[2];
      const aIn = da <= eps;
      const bIn = db <= eps;
      if (aIn && bIn) {
        clipped.push(b);
        if (Math.abs(db) <= eps) pushCapPt(b);
      } else if (aIn && !bIn) {
        const t = da / (da - db);
        const p: Vec3Tuple = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        clipped.push(p);
        pushCapPt(p);
      } else if (!aIn && bIn) {
        const t = da / (da - db);
        const p: Vec3Tuple = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        clipped.push(p);
        pushCapPt(p);
        clipped.push(b);
      }
    }
    if (clipped.length >= 3) outFaces.push({ verts: clipped, isOuter: face.isOuter });
  }

  // 將切面交點依平面切向基底逆時針排序，封閉為內部斷面多邊形
  if (capPts.length >= 3) {
    let cx = 0, cy = 0, cz = 0;
    for (const p of capPts) { cx += p[0]; cy += p[1]; cz += p[2]; }
    cx /= capPts.length; cy /= capPts.length; cz /= capPts.length;
    const ref: Vec3Tuple = Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    // u = normalize(ref × normal), v = normal × u
    let ux = ref[1] * normal[2] - ref[2] * normal[1];
    let uy = ref[2] * normal[0] - ref[0] * normal[2];
    let uz = ref[0] * normal[1] - ref[1] * normal[0];
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux /= uLen; uy /= uLen; uz /= uLen;
    const vx = normal[1] * uz - normal[2] * uy;
    const vy = normal[2] * ux - normal[0] * uz;
    const vz = normal[0] * uy - normal[1] * ux;

    capPts.sort((p1, p2) => {
      const a1 = Math.atan2(
        (p1[0] - cx) * vx + (p1[1] - cy) * vy + (p1[2] - cz) * vz,
        (p1[0] - cx) * ux + (p1[1] - cy) * uy + (p1[2] - cz) * uz,
      );
      const a2 = Math.atan2(
        (p2[0] - cx) * vx + (p2[1] - cy) * vy + (p2[2] - cz) * vz,
        (p2[0] - cx) * ux + (p2[1] - cy) * uy + (p2[2] - cz) * uz,
      );
      return a1 - a2;
    });
    outFaces.push({ verts: capPts, isOuter: false });
  }
  return outFaces;
}

/** 由裁切完成的多邊形面組裝出以質心為原點的 BufferGeometry 與凸包頂點 */
function finalizeShardVariant(
  variantId: number,
  faces: ClipFace[],
  dualAtlasUv: boolean,
): FractureShardVariant {
  const uniquePts: Vec3Tuple[] = [];
  for (const f of faces) {
    for (const p of f.verts) {
      let dup = false;
      for (const q of uniquePts) {
        if (Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) + Math.abs(q[2] - p[2]) < 1e-4) {
          dup = true; break;
        }
      }
      if (!dup) uniquePts.push(p);
    }
  }
  let cx = 0, cy = 0, cz = 0;
  for (const p of uniquePts) { cx += p[0]; cy += p[1]; cz += p[2]; }
  const nPts = Math.max(1, uniquePts.length);
  cx /= nPts; cy /= nPts; cz /= nPts;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const hullVerts = new Float32Array(uniquePts.length * 3);
  for (let i = 0; i < uniquePts.length; i++) {
    const p = uniquePts[i]!;
    const rx = p[0] - cx, ry = p[1] - cy, rz = p[2] - cz;
    hullVerts[i * 3] = rx; hullVerts[i * 3 + 1] = ry; hullVerts[i * 3 + 2] = rz;
    if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry; if (ry > maxY) maxY = ry;
    if (rz < minZ) minZ = rz; if (rz > maxZ) maxZ = rz;
  }

  const pos: number[] = [];
  const uv: number[] = [];
  const innerAttr: number[] = [];

  for (const f of faces) {
    const v = f.verts;
    if (v.length < 3) continue;
    const p0 = v[0]!;
    for (let i = 1; i < v.length - 1; i++) {
      let a = p0, b = v[i]!, c = v[i + 1]!;
      // 以質心向外的法線方向確保每個三角形皆為正確逆時針朝外繞序
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const mx = (a[0] + b[0] + c[0]) / 3 - cx;
      const my = (a[1] + b[1] + c[1]) / 3 - cy;
      const mz = (a[2] + b[2] + c[2]) / 3 - cz;
      if (nx * mx + ny * my + nz * mz < 0) {
        const tmp = b; b = c; c = tmp;
        nx = -nx; ny = -ny; nz = -nz;
      }
      const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      const tri: readonly Vec3Tuple[] = [a, b, c];
      const innerVal = f.isOuter ? 0 : 1;
      for (const p of tri) {
        pos.push(p[0] - cx, p[1] - cy, p[2] - cz);
        let uRaw: number, vRaw: number;
        if (ax >= ay && ax >= az) { uRaw = p[2] + 0.5; vRaw = p[1] + 0.5; }
        else if (ay >= ax && ay >= az) { uRaw = p[0] + 0.5; vRaw = p[2] + 0.5; }
        else { uRaw = p[0] + 0.5; vRaw = p[1] + 0.5; }
        const uc = Math.max(0.02, Math.min(0.98, uRaw));
        const vc = Math.max(0.02, Math.min(0.98, vRaw));
        // 雙半區石材貼圖：外牆面 u∈[0,0.5]，新鮮內部斷面 u∈[0.5,1.0]
        const uFinal = dualAtlasUv ? (f.isOuter ? uc * 0.48 + 0.01 : uc * 0.48 + 0.51) : uc;
        uv.push(uFinal, vc);
        innerAttr.push(innerVal);
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('aInner', new BufferAttribute(new Float32Array(innerAttr), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const hx = Math.max(0.05, (maxX - minX) * 0.5);
  const hy = Math.max(0.05, (maxY - minY) * 0.5);
  const hz = Math.max(0.05, (maxZ - minZ) * 0.5);
  return {
    variantId,
    geometry,
    centroid: new Vector3(cx, cy, cz),
    halfExtents: new Vector3(hx, hy, hz),
    hullVerts,
    volumeRatio: Math.min(1, hx * hy * hz * 6.4),
  };
}

/** 依指定種子點群在載入時預切割一組完整填滿方塊的 Voronoi 凸多面體碎片 */
function buildVoronoiPattern(
  seeds: readonly Vec3Tuple[],
  startVariantId: number,
  hx = 0.5,
  hy = 0.5,
  hz = 0.5,
  dualAtlasUv = true,
): FractureShardVariant[] {
  const variants: FractureShardVariant[] = [];
  for (let i = 0; i < seeds.length; i++) {
    const pi = seeds[i]!;
    let faces = makeUnitCubeFaces(hx, hy, hz);
    for (let j = 0; j < seeds.length; j++) {
      if (i === j) continue;
      const pj = seeds[j]!;
      const dx = pj[0] - pi[0], dy = pj[1] - pi[1], dz = pj[2] - pi[2];
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-5) continue;
      const mid: Vec3Tuple = [(pi[0] + pj[0]) * 0.5, (pi[1] + pj[1]) * 0.5, (pi[2] + pj[2]) * 0.5];
      faces = clipPolyhedronByPlane(faces, mid, [dx / len, dy / len, dz / len]);
    }
    variants.push(finalizeShardVariant(startVariantId + i, faces, dualAtlasUv));
  }
  return variants;
}

/** 取得載入時一次性預切割完成的 Voronoi 碎片幾何庫（全局單例快取） */
export function getFractureLibrary(): FractureLibrary {
  if (cachedLibrary) return cachedLibrary;
  // 6 件式爆心不規則粉碎種子（涵蓋大中細多面體，拼合精準對應 [-0.5, 0.5]^3）
  const blastSeeds: readonly Vec3Tuple[] = [
    [-0.28, 0.24, 0.22], [0.27, 0.28, -0.16], [-0.22, -0.25, -0.24],
    [0.29, -0.22, 0.24], [0.02, 0.06, 0.31], [-0.04, -0.05, -0.32],
  ];
  // 4 件式撞地二次碎裂／低畫質大塊種子
  const chunkSeeds: readonly Vec3Tuple[] = [
    [-0.27, 0.22, 0.14], [0.28, 0.19, -0.18], [-0.21, -0.26, -0.16], [0.24, -0.24, 0.22],
  ];
  // 2 款石板藍屋頂斜角斷片（扁平楔塊裁切）
  const roofSeeds: readonly Vec3Tuple[] = [[-0.24, 0.08, 0.12], [0.22, -0.10, -0.14]];
  // 2 款木門劈裂長木板碎片
  const woodSeeds: readonly Vec3Tuple[] = [[-0.26, 0.14, 0.02], [0.24, -0.16, -0.03]];

  const blast = buildVoronoiPattern(blastSeeds, 0, 0.5, 0.5, 0.5, true);
  const chunks = buildVoronoiPattern(chunkSeeds, blast.length, 0.5, 0.5, 0.5, true);
  const roofVariants = buildVoronoiPattern(roofSeeds, 0, 0.5, 0.16, 0.46, false);
  const woodVariants = buildVoronoiPattern(woodSeeds, 0, 0.5, 0.48, 0.14, false);

  cachedLibrary = {
    stoneVariants: [...blast, ...chunks],
    blastPattern: [0, 1, 2, 3, 4, 5],
    chunkPattern: [6, 7, 8, 9],
    roofVariants,
    woodVariants,
  };
  return cachedLibrary;
}
