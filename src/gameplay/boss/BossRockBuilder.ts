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

// 多層古岩色盤（暖灰花崗岩／冷頁岩灰／風化砂岩／深玄武岩，對齊 T10a 主島石系，避免清一色平啡）
const COL_STONE_BASE = new Color('#605852');
const COL_STONE_WARM = new Color('#7a6858');
const COL_STONE_COOL = new Color('#4c5158');
const COL_STONE_DARK = new Color('#383434');
const COL_STONE_CREVICE = new Color('#1c1719');
const COL_JOINT_CRACK = new Color('#140f0e');
const COL_STONE_MOSS = new Color('#46682a');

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
    // 胸口弱點核心外圍八角厚重石框（深凹斜面，內緣具燒熱橙邊）
    const pos: number[] = [];
    const segs = 8;
    const innerR = sx * 0.62;
    const midR = sx * 0.78;
    const outerR = sx * 1.04;
    const halfD = sz * 0.56;
    const yScale = sy / Math.max(0.01, sx);
    const pushQuad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number, dx: number, dy: number, dz: number): void => {
      pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
    };
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2 + Math.PI / 8;
      const a1 = ((i + 1) / segs) * Math.PI * 2 + Math.PI / 8;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const ix0 = c0 * innerR, iy0 = s0 * innerR * yScale;
      const ix1 = c1 * innerR, iy1 = s1 * innerR * yScale;
      const mx0 = c0 * midR, my0 = s0 * midR * yScale;
      const mx1 = c1 * midR, my1 = s1 * midR * yScale;
      const ox0 = c0 * outerR, oy0 = s0 * outerR * yScale;
      const ox1 = c1 * outerR, oy1 = s1 * outerR * yScale;
      // 前框外倒角面（朝 -Z）
      pushQuad(mx0, my0, -halfD, ox0, oy0, -halfD * 0.66, ox1, oy1, -halfD * 0.66, mx1, my1, -halfD);
      // 內圈燒熱斜唇（向內凹陷包住核心）
      pushQuad(ix0, iy0, -halfD * 0.35, mx0, my0, -halfD, mx1, my1, -halfD, ix1, iy1, -halfD * 0.35);
      // 外側厚石壁
      pushQuad(ox0, oy0, -halfD * 0.66, ox0, oy0, halfD, ox1, oy1, halfD, ox1, oy1, -halfD * 0.66);
      // 內部深槽燒灼壁
      pushQuad(ix0, iy0, halfD * 0.88, ix0, iy0, -halfD * 0.35, ix1, iy1, -halfD * 0.35, ix1, iy1, halfD * 0.88);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    return geo;
  }
  if (spec.shape === 'runeStrip' || spec.shape === 'jointCore') {
    const isJoint = spec.shape === 'jointCore';
    const isWrapRing = !isJoint && sx > 0.6 && sz > 0.6;
    const isHorizBar = !isJoint && !isWrapRing && sx > sy * 2;
    if (isHorizBar) {
      const box = new BoxGeometry(sx, sy * 1.15, sz * 0.65, 10, 2, 1);
      const nonIdx = box.toNonIndexed();
      const p = nonIdx.getAttribute('position') as BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
        const t = px / Math.max(0.05, sx);
        p.setXYZ(i, px, py + Math.sin(t * 9.5 + spec.seed * 1.3) * sy * 0.25, pz);
      }
      box.dispose();
      return nonIdx;
    }
    const segs = isWrapRing ? 16 : isJoint ? 9 : 6;
    const hSegs = isWrapRing ? 2 : isJoint ? 6 : 10;
    const g = new CylinderGeometry(
      sx * (isWrapRing ? 0.99 : isJoint ? 0.90 : 0.62),
      sx * (isWrapRing ? 0.99 : isJoint ? 0.86 : 0.62),
      sy,
      segs,
      hSegs,
      false,
    );
    g.scale(1, 1, (sz * (isJoint || isWrapRing ? 1 : 0.58)) / Math.max(0.01, sx));
    const nonIdx = g.toNonIndexed();
    const p = nonIdx.getAttribute('position') as BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
      const t = py / Math.max(0.05, sy);
      if (isJoint) {
        const w = 1 + 0.08 * Math.sin(Math.atan2(pz, px) * 5 + spec.seed) * Math.cos(t * 7);
        p.setXYZ(i, px * w, py, pz * w);
      } else if (!isWrapRing) {
        const zig = Math.sin(t * 9.5 + spec.seed * 1.3) * sx * 0.24;
        p.setXYZ(i, px + zig, py, pz);
      }
    }
    g.dispose();
    return nonIdx;
  }
  // 主石體使用 3×3×3 細分方柱（硬劈面＋真實崩角輪廓），嵌石使用多面體
  const isMonolith = spec.shape === 'monolith' || spec.shape === undefined;
  const raw = isMonolith
    ? new BoxGeometry(1.76, 1.84, 1.76, 3, 3, 3)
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
  const tones = new Float32Array(count * 4);

  const tone = spec.tone ?? (0.86 + rng() * 0.22);
  const chunkHue = rng();
  const chunkVal = 0.78 + rng() * 0.36;
  const isRune = spec.isRuneChannel === true || spec.shape === 'runeStrip' || spec.shape === 'jointCore';
  const isRuneStrip = spec.shape === 'runeStrip';
  const isCoreFrame = spec.shape === 'coreFrame';
  const fistBase = spec.fistWeight ?? 0;
  const mossTop = spec.mossTop ?? 0;
  const sx = Math.max(0.05, spec.scale[0]);
  const sy = Math.max(0.05, spec.scale[1]);
  const sz = Math.max(0.05, spec.scale[2]);
  const allowSurfaceRune = !isRune && !isCoreFrame && (spec.shape === 'monolith' || spec.shape === 'carvedBand') && sx >= 1.5;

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

      // 三軸投影 UV；runeStrip 依環形／橫條／直條自動對齊寬度與長度 UV
      if (isRuneStrip) {
        if (sx > 0.6 && sz > 0.6) {
          uvs[idx * 2] = Math.max(0, Math.min(1, vy / sy + 0.5));
          uvs[idx * 2 + 1] = ((Math.atan2(vz, vx) + Math.PI) / (Math.PI * 2)) * 2.6;
        } else if (sx > sy * 2) {
          uvs[idx * 2] = Math.max(0, Math.min(1, vy / (sy * 1.2) + 0.5));
          uvs[idx * 2 + 1] = Math.max(0, Math.min(1, vx / sx + 0.5));
        } else {
          uvs[idx * 2] = Math.max(0, Math.min(1, vx / Math.max(0.06, sx * 1.2) + 0.5));
          uvs[idx * 2 + 1] = Math.max(0, Math.min(1, vy / sy + 0.5));
        }
      } else {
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
      }

      const normY = vy / sy;
      const isJointCore = spec.shape === 'jointCore';
      let runeVal = isRune ? 1.0 : 0.0;
      // 逐塊石色差異：冷頁岩灰 ↔ 暖灰花崗岩 ↔ 風化砂岩
      TMP_COL.copy(COL_STONE_COOL).lerp(COL_STONE_BASE, chunkHue * 0.75 + 0.15).lerp(COL_STONE_WARM, warmMix * 0.65);
      if (isJointCore) {
        const absBand = Math.min(1, Math.abs(vy) / Math.max(0.02, sy * 0.5));
        const rimT = Math.max(0, Math.min(1, (absBand - 0.45) / 0.50));
        TMP_COL.copy(COL_JOINT_CRACK).lerp(COL_STONE_DARK, rimT * 0.85);
        const crackCore = 1 - Math.max(0, Math.min(1, (absBand - 0.06) / 0.19));
        runeVal = crackCore * crackCore;
      } else {
        if (spec.shape === 'carvedBand' || isCoreFrame) {
          TMP_COL.lerp(COL_STONE_DARK, 0.28);
        }
        const radial = Math.hypot(vx / sx, vy / sy, vz / sz);
        const recess = Math.max(0, Math.min(1, (0.82 - radial) * 2.4));
        TMP_COL.lerp(COL_STONE_CREVICE, downFace * 0.45 + recess * 0.35);
      }
      const mossMask = !isJointCore && !isRuneStrip && mossTop > 0 && upFace > 0.38 && normY > 0.02
        ? Math.min(1, mossTop * ((upFace - 0.38) / 0.62))
        : 0;
      if (mossMask > 0.01) TMP_COL.lerp(COL_STONE_MOSS, mossMask * 0.38);
      TMP_COL.multiplyScalar(isJointCore ? 0.92 : faceTone * (0.88 + upFace * 0.16));

      cols[idx * 3] = TMP_COL.r;
      cols[idx * 3 + 1] = TMP_COL.g;
      cols[idx * 3 + 2] = TMP_COL.b;

      meta[idx * 4] = isJointCore ? 0.12 : (edgeWear[idx] ?? 0);
      meta[idx * 4 + 1] = runeVal;
      meta[idx * 4 + 2] = fistBase;
      meta[idx * 4 + 3] = mossMask;

      // 胸口石框內緣計算被核心燒熱的橙邊權重（scorchHeat）
      let scorch = 0;
      if (isCoreFrame) {
        const radNorm = Math.hypot(vx / sx, vy / sy);
        scorch = Math.max(0, Math.min(1, (0.82 - radNorm) / 0.22));
      }
      const runeKind = isRuneStrip ? 2.0 : (allowSurfaceRune && Math.abs(TMP_N.y) < 0.55 ? 1.0 : 0.0);
      tones[idx * 4] = chunkHue;
      tones[idx * 4 + 1] = chunkVal;
      tones[idx * 4 + 2] = scorch;
      tones[idx * 4 + 3] = runeKind;
    }
  }

  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setAttribute('color', new BufferAttribute(cols, 3));
  geo.setAttribute('aStoneMeta', new BufferAttribute(meta, 4));
  geo.setAttribute('aRockTone', new BufferAttribute(tones, 4));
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
  const toneArr = new Float32Array(totalVerts * 4);

  let offset = 0;
  for (const { geo, mat } of parts) {
    const pA = geo.getAttribute('position');
    const nA = geo.getAttribute('normal');
    const uA = geo.getAttribute('uv');
    const cA = geo.getAttribute('color');
    const mA = geo.getAttribute('aStoneMeta');
    const tA = geo.getAttribute('aRockTone');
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
      toneArr[vi * 4] = tA.getX(i);
      toneArr[vi * 4 + 1] = tA.getY(i);
      toneArr[vi * 4 + 2] = tA.getZ(i);
      toneArr[vi * 4 + 3] = tA.getW(i);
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
  merged.setAttribute('aRockTone', new BufferAttribute(toneArr, 4));
  merged.computeBoundingSphere();
  return merged;
}
