import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, IcosahedronGeometry, Matrix4, Quaternion, Vector3,
} from 'three';

/** 固定種子偽隨機數（mulberry32，確保每次載入石魔像輪廓與裂面一致） */
export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 單塊稜角岩石或雕刻石件規格（合併為每骨骼單一 BufferGeometry） */
export interface RockChunkSpec {
  readonly scale: readonly [number, number, number];
  readonly pos: readonly [number, number, number];
  readonly rot?: readonly [number, number, number];
  readonly seed: number;
  /** 細分層級（1 = 粗獷大面稜岩，2 = 高精度劈面巨岩） */
  readonly detail?: 1 | 2;
  /** 基礎明暗色調（0.76..1.14，仿照 00GameDevs assembleObject per-part tone） */
  readonly tone?: number;
  /** 是否為狹窄發光符文縫／雕刻溝槽件（僅限接縫與刻線，≤ 8% 可見面積） */
  readonly isRuneChannel?: boolean;
  /** 拳部／前臂蓄力增亮權重（0..1，重拳砸地蓄力時特別增亮） */
  readonly fistWeight?: number;
  /** 頂部青苔權重（0..1） */
  readonly mossTop?: number;
  /** 上下梯形收窄係數（>0 上寬下窄如胸／前臂，<0 下寬上窄如腳／底座） */
  readonly taperY?: number;
  /** 幾何形態：monolith 巨型劈面石柱（預設主體）、angular 嵌石、carvedBand 雕環、knuckle 指節、runeStrip 窄符文、coreFrame 核心框、jointCore 關節符文石縫 */
  readonly shape?: 'monolith' | 'angular' | 'carvedBand' | 'knuckle' | 'runeStrip' | 'coreFrame' | 'jointCore';
}

// 深暖灰褐古岩色盤（對齊夕陽古堡石雕與 angular-rock 風化層次）
const COL_STONE_BASE = new Color('#584e48');
const COL_STONE_WARM = new Color('#6e5f55');
const COL_STONE_DARK = new Color('#3c3532');
const COL_STONE_CREVICE = new Color('#1e191b');
const COL_JOINT_CRACK = new Color('#140f0e');
const COL_STONE_MOSS = new Color('#4d6b32');

const TMP_COL = new Color();
const TMP_POS = new Vector3();
const TMP_QUAT = new Quaternion();
const TMP_SCALE = new Vector3();
const TMP_V = new Vector3();
const TMP_A = new Vector3();
const TMP_B = new Vector3();
const TMP_C = new Vector3();
const TMP_AB = new Vector3();
const TMP_AC = new Vector3();
const TMP_N = new Vector3();

/** 生成一組不對稱劈裂平面與切角，用於削出硬朗平坦的岩石塊面 */
function makeCutPlanes(rng: () => number, count: number, minD: number, maxD: number): [number, number, number, number][] {
  const planes: [number, number, number, number][] = [];
  for (let p = 0; p < count; p++) {
    const theta = (p / count) * Math.PI * 2 + (rng() - 0.5) * 0.9;
    const phi = (rng() - 0.5) * Math.PI * 0.92;
    planes.push([
      Math.cos(phi) * Math.cos(theta),
      Math.sin(phi),
      Math.cos(phi) * Math.sin(theta),
      minD + rng() * (maxD - minD),
    ]);
  }
  return planes;
}

/**
 * 依據硬劈裂面削出平坦岩面，並於相交稜線保留輕微倒角與崩角。
 * 回傳每頂點的平面命中數（供計算邊緣磨損高光 aStoneMeta.x）。
 */
function sculptAngularVertices(
  posAttr: BufferAttribute,
  spec: RockChunkSpec,
  rng: () => number,
): Float32Array {
  const count = posAttr.count;
  const edgeWear = new Float32Array(count);
  const isMonolith = spec.shape === 'monolith' || spec.shape === undefined;
  const isKnuckle = spec.shape === 'knuckle';
  // 主石體採用大斜切劈面（6 道斜切＋3 道銳利崩角），徹底去除圓球感
  const planes = makeCutPlanes(
    rng,
    isMonolith ? 6 : isKnuckle ? 6 : 7,
    isMonolith ? 0.62 : isKnuckle ? 0.56 : 0.60,
    isMonolith ? 0.86 : isKnuckle ? 0.76 : 0.82,
  );
  const chipPlanes = makeCutPlanes(rng, 3, 0.70, 0.88);
  const taper = spec.taperY ?? 0;
  const sSeed = spec.seed * 0.83;
  const sx = spec.scale[0], sy = spec.scale[1], sz = spec.scale[2];

  for (let i = 0; i < count; i++) {
    let x = posAttr.getX(i);
    let y = posAttr.getY(i);
    let z = posAttr.getZ(i);

    // 梯形輪廓收窄（營造寬肩窄腰、粗前臂、厚底座的巨人剪影）
    if (Math.abs(taper) > 1e-3) {
      const wMul = Math.max(0.55, 1 + y * taper);
      x *= wMul;
      z *= 1 + y * taper * 0.65;
    }

    // 輕微鑿面不對稱（保留大片硬直岩面）
    const macro = 1 + Math.sin(x * 2.4 + sSeed) * Math.cos(z * 2.2 - y * 1.9) * (isMonolith ? 0.055 : 0.075);
    x *= macro;
    z *= macro;

    let nearEdges = 0;
    for (const [px, py, pz, dist] of planes) {
      const d = x * px + y * py + z * pz;
      if (d > dist) {
        const excess = d - dist;
        const push = excess * 0.99;
        x -= px * push;
        y -= py * push;
        z -= pz * push;
        if (excess < 0.16) nearEdges += 1.0;
      } else if (dist - d < 0.09) {
        nearEdges += 0.75;
      }
    }
    for (const [px, py, pz, dist] of chipPlanes) {
      const d = x * px + y * py + z * pz;
      if (d > dist) {
        const push = (d - dist) * 0.97;
        x -= px * push;
        y -= py * push;
        z -= pz * push;
        nearEdges += 0.95;
      }
    }

    // 棱線倒角判定：靠近盒角亦提升磨損高光
    const boxEdge = Math.max(0, Math.abs(x) + Math.abs(y) + Math.abs(z) - 1.55) * 0.9;
    posAttr.setXYZ(i, x * sx, y * sy, z * sz);
    edgeWear[i] = Math.min(1, nearEdges * 0.45 + boxEdge);
  }
  return edgeWear;
}

/** 建立前臂雕刻石環、胸口核心石框或狹窄符文條的基礎非索引幾何 */
function buildSpecialShapeRaw(spec: RockChunkSpec): BufferGeometry {
  const [sx, sy, sz] = spec.scale;
  if (spec.shape === 'carvedBand') {
    // 前臂八角雕刻石環（上下端斜切倒角）
    const g = new CylinderGeometry(sx, sx * 0.94, sy, 8, 2, false);
    g.scale(1, 1, sz / Math.max(0.01, sx));
    const nonIdx = g.toNonIndexed();
    g.dispose();
    return nonIdx;
  }
  if (spec.shape === 'coreFrame') {
    // 胸口弱點核心外圍八角厚重石框（8 段獨立倒角石條，圍出中央發光核心凹槽）
    const pos: number[] = [];
    const segs = 8;
    const innerR = sx * 0.68;
    const outerR = sx;
    const halfD = sz * 0.5;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2 + Math.PI / 8;
      const a1 = ((i + 1) / segs) * Math.PI * 2 + Math.PI / 8;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const yScale = sy / Math.max(0.01, sx);
      const pushQuad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number,
        cx: number, cy: number, cz: number, dx: number, dy: number, dz: number): void => {
        pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
      };
      // 前面、外緣、內壁斜坡
      const ix0 = c0 * innerR, iy0 = s0 * innerR * yScale;
      const ix1 = c1 * innerR, iy1 = s1 * innerR * yScale;
      const ox0 = c0 * outerR, oy0 = s0 * outerR * yScale;
      const ox1 = c1 * outerR, oy1 = s1 * outerR * yScale;
      // 朝 -Z 正面框面
      pushQuad(ix0, iy0, -halfD, ox0, oy0, -halfD * 0.72, ox1, oy1, -halfD * 0.72, ix1, iy1, -halfD);
      // 外側厚壁
      pushQuad(ox0, oy0, -halfD * 0.72, ox0, oy0, halfD, ox1, oy1, halfD, ox1, oy1, -halfD * 0.72);
      // 內圈斜角（框住核心）
      pushQuad(ix0, iy0, halfD * 0.7, ix0, iy0, -halfD, ix1, iy1, -halfD, ix1, iy1, halfD * 0.7);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    return geo;
  }
  if (spec.shape === 'runeStrip' || spec.shape === 'jointCore') {
    // 狹窄雕刻符文溝條或關節內嵌深色石縫核（高度分 6 段，僅中央 1/4 窄縫發光，兩側以暗啡石縫過渡至古石色）
    const isJoint = spec.shape === 'jointCore';
    const segs = isJoint ? 8 : 5;
    const hSegs = isJoint ? 6 : 1;
    const g = new CylinderGeometry(
      sx * (isJoint ? 0.90 : 0.5),
      sx * (isJoint ? 0.86 : 0.5),
      sy,
      segs,
      hSegs,
      false,
    );
    g.scale(1, 1, sz / Math.max(0.01, sx));
    const nonIdx = g.toNonIndexed();
    g.dispose();
    return nonIdx;
  }
  // 主石體使用 2×2×2 細分方柱（天然六大硬直面＋清晰斜切稜線），點綴小岩才用低細分多面體
  const isMonolith = spec.shape === 'monolith' || spec.shape === undefined;
  const raw = isMonolith
    ? new BoxGeometry(1.76, 1.84, 1.76, 2, 2, 2)
    : new IcosahedronGeometry(1.0, 1);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  if (raw !== geo) raw.dispose();
  return geo;
}

/**
 * 產生單塊非規則劈面稜角岩石幾何（參考 00GameDevs `angular-rock.js` 與 `stone-arch.js`）：
 * - 以硬劈裂面＋崩角切出清晰平坦塊面，逐三角形計算硬面法線與逐面頂點色差；
 * - 烘焙 `aStoneMeta(edgeWear, runeChannel, fistWeight, mossTop)`：
 *   一般岩面 `runeChannel = 0`（絕不出現大塊橙斑），僅窄接縫與刻線件設為 1。
 */
export function buildAngularRockGeo(spec: RockChunkSpec): BufferGeometry {
  const rng = createSeededRng(spec.seed);
  const isSpecial = spec.shape === 'carvedBand' || spec.shape === 'coreFrame'
    || spec.shape === 'runeStrip' || spec.shape === 'jointCore';
  const geo = buildSpecialShapeRaw(spec);
  const posAttr = geo.getAttribute('position') as BufferAttribute;
  const count = posAttr.count;
  const edgeWear = isSpecial ? new Float32Array(count).fill(spec.shape === 'runeStrip' ? 0 : 0.65)
    : sculptAngularVertices(posAttr, spec, rng);

  const normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const cols = new Float32Array(count * 3);
  const meta = new Float32Array(count * 4);

  const tone = spec.tone ?? (0.86 + rng() * 0.22);
  const isRune = spec.isRuneChannel === true || spec.shape === 'runeStrip' || spec.shape === 'jointCore';
  const fistBase = spec.fistWeight ?? 0;
  const mossTop = spec.mossTop ?? 0;
  const sx = Math.max(0.05, spec.scale[0]);
  const sy = Math.max(0.05, spec.scale[1]);
  const sz = Math.max(0.05, spec.scale[2]);

  // 逐三角形計算硬面法線與逐面石調變化（per-face tone variation）
  for (let i = 0; i < count; i += 3) {
    TMP_A.fromBufferAttribute(posAttr, i);
    TMP_B.fromBufferAttribute(posAttr, i + 1);
    TMP_C.fromBufferAttribute(posAttr, i + 2);
    TMP_AB.subVectors(TMP_B, TMP_A);
    TMP_AC.subVectors(TMP_C, TMP_A);
    TMP_N.crossVectors(TMP_AB, TMP_AC);
    if (TMP_N.lengthSq() > 1e-10) TMP_N.normalize();
    else TMP_N.set(0, 1, 0);

    // 每塊劈面獨立色階微差（依面法線方向雜湊，令相鄰平面界線分明）
    const faceHash = Math.abs(Math.sin(TMP_N.x * 19.3 + TMP_N.y * 37.1 + TMP_N.z * 53.7 + spec.seed * 0.71));
    const faceTone = (0.84 + faceHash * 0.28) * tone;
    const warmMix = 0.2 + 0.65 * Math.abs(Math.sin(TMP_N.x * 7.1 - TMP_N.z * 11.3 + spec.seed));
    const upFace = Math.max(0, TMP_N.y);
    const downFace = Math.max(0, -TMP_N.y);

    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      const vx = posAttr.getX(idx), vy = posAttr.getY(idx), vz = posAttr.getZ(idx);
      normals[idx * 3] = TMP_N.x;
      normals[idx * 3 + 1] = TMP_N.y;
      normals[idx * 3 + 2] = TMP_N.z;

      // 三軸投影 UV（以世界尺度平滑取樣細石紋）
      const ax = Math.abs(TMP_N.x), ay = Math.abs(TMP_N.y), az = Math.abs(TMP_N.z);
      if (ax >= ay && ax >= az) {
        uvs[idx * 2] = vz * 0.28 + 0.5;
        uvs[idx * 2 + 1] = vy * 0.28 + 0.5;
      } else if (ay >= ax && ay >= az) {
        uvs[idx * 2] = vx * 0.28 + 0.5;
        uvs[idx * 2 + 1] = vz * 0.28 + 0.5;
      } else {
        uvs[idx * 2] = vx * 0.28 + 0.5;
        uvs[idx * 2 + 1] = vy * 0.28 + 0.5;
      }

      const normY = vy / sy;
      const isJointCore = spec.shape === 'jointCore';
      let runeVal = isRune ? 1.0 : 0.0;
      TMP_COL.copy(COL_STONE_BASE).lerp(COL_STONE_WARM, warmMix);
      if (isJointCore) {
        // 關節位：中央 1/4 寬度為幼符文縫，其餘皆為深暗啡石縫，最外緣過渡回石材顏色避免實心光帶
        const absBand = Math.min(1, Math.abs(vy) / Math.max(0.02, sy * 0.5));
        const rimT = Math.max(0, Math.min(1, (absBand - 0.45) / 0.50));
        TMP_COL.copy(COL_JOINT_CRACK).lerp(COL_STONE_DARK, rimT * 0.85);
        const crackCore = 1 - Math.max(0, Math.min(1, (absBand - 0.06) / 0.19));
        runeVal = crackCore * crackCore;
      } else {
        if (spec.shape === 'carvedBand' || spec.shape === 'coreFrame') {
          TMP_COL.lerp(COL_STONE_DARK, 0.28);
        }
        // 下朝面與內縮凹角壓成墨暗石縫
        const radial = Math.hypot(vx / sx, vy / sy, vz / sz);
        const recess = Math.max(0, Math.min(1, (0.82 - radial) * 2.4));
        TMP_COL.lerp(COL_STONE_CREVICE, downFace * 0.45 + recess * 0.35);
      }
      // 朝上面微青苔基礎底色（著色器會再補上顆粒與地衣斑點）
      const mossMask = !isJointCore && mossTop > 0 && upFace > 0.42 && normY > 0.05
        ? Math.min(1, mossTop * ((upFace - 0.42) / 0.58))
        : 0;
      if (mossMask > 0.01) TMP_COL.lerp(COL_STONE_MOSS, mossMask * 0.42);
      TMP_COL.multiplyScalar(isJointCore ? 0.92 : faceTone * (0.9 + upFace * 0.14));

      cols[idx * 3] = TMP_COL.r;
      cols[idx * 3 + 1] = TMP_COL.g;
      cols[idx * 3 + 2] = TMP_COL.b;

      meta[idx * 4] = isJointCore ? 0.12 : (edgeWear[idx] ?? 0);
      meta[idx * 4 + 1] = runeVal;
      meta[idx * 4 + 2] = fistBase;
      meta[idx * 4 + 3] = mossMask;
    }
  }

  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setAttribute('color', new BufferAttribute(cols, 3));
  geo.setAttribute('aStoneMeta', new BufferAttribute(meta, 4));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * 仿照 00GameDevs `assembleObject`：將單一骨骼的多塊稜角巨岩、嵌入式小岩、雕刻環與窄符文條
 * 烘焙變換並合併為單一 `BufferGeometry`，確保整隻 Boss 的 draw calls ≤ 25。
 */
export function mergeRockChunks(specs: readonly RockChunkSpec[]): BufferGeometry {
  const parts: { geo: BufferGeometry; mat: Matrix4 }[] = [];
  let totalVerts = 0;
  const axX = new Vector3(1, 0, 0);
  const axY = new Vector3(0, 1, 0);
  const axZ = new Vector3(0, 0, 1);

  for (const s of specs) {
    const g = buildAngularRockGeo(s);
    TMP_POS.set(s.pos[0], s.pos[1], s.pos[2]);
    TMP_QUAT.identity();
    if (s.rot) {
      TMP_QUAT.setFromAxisAngle(axX, s.rot[0]);
      const qy = new Quaternion().setFromAxisAngle(axY, s.rot[1]);
      const qz = new Quaternion().setFromAxisAngle(axZ, s.rot[2]);
      TMP_QUAT.premultiply(qy).premultiply(qz);
    }
    TMP_SCALE.set(1, 1, 1);
    const m = new Matrix4().compose(TMP_POS, TMP_QUAT, TMP_SCALE);
    parts.push({ geo: g, mat: m });
    totalVerts += g.getAttribute('position').count;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = new Float32Array(totalVerts * 3);
  const meta = new Float32Array(totalVerts * 4);

  let offset = 0;
  for (const { geo, mat } of parts) {
    const pA = geo.getAttribute('position');
    const nA = geo.getAttribute('normal');
    const uA = geo.getAttribute('uv');
    const cA = geo.getAttribute('color');
    const mA = geo.getAttribute('aStoneMeta');
    const count = pA.count;

    for (let i = 0; i < count; i++) {
      const vi = offset + i;
      TMP_V.set(pA.getX(i), pA.getY(i), pA.getZ(i)).applyMatrix4(mat);
      pos[vi * 3] = TMP_V.x;
      pos[vi * 3 + 1] = TMP_V.y;
      pos[vi * 3 + 2] = TMP_V.z;

      TMP_V.set(nA.getX(i), nA.getY(i), nA.getZ(i)).transformDirection(mat).normalize();
      norm[vi * 3] = TMP_V.x;
      norm[vi * 3 + 1] = TMP_V.y;
      norm[vi * 3 + 2] = TMP_V.z;

      uv[vi * 2] = uA.getX(i);
      uv[vi * 2 + 1] = uA.getY(i);
      col[vi * 3] = cA.getX(i);
      col[vi * 3 + 1] = cA.getY(i);
      col[vi * 3 + 2] = cA.getZ(i);
      meta[vi * 4] = mA.getX(i);
      meta[vi * 4 + 1] = mA.getY(i);
      meta[vi * 4 + 2] = mA.getZ(i);
      meta[vi * 4 + 3] = mA.getW(i);
    }
    offset += count;
    geo.dispose();
  }

  const merged = new BufferGeometry();
  merged.setAttribute('position', new BufferAttribute(pos, 3));
  merged.setAttribute('normal', new BufferAttribute(norm, 3));
  merged.setAttribute('uv', new BufferAttribute(uv, 2));
  merged.setAttribute('color', new BufferAttribute(col, 3));
  merged.setAttribute('aStoneMeta', new BufferAttribute(meta, 4));
  merged.computeBoundingSphere();
  return merged;
}
