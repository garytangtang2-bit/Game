import {
  BufferAttribute, BufferGeometry, Color, CylinderGeometry, IcosahedronGeometry, Matrix4, Quaternion, Vector3,
} from 'three';

/**
 * 固定種子偽隨機數（mulberry32，依 VISUAL_STANDARD §2，確保每次載入石魔像輪廓一致）
 */
export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 單塊程序化稜角岩規格（掛入 assemblePart 合併為每骨骼單一 BufferGeometry） */
export interface RockChunkSpec {
  readonly scale: readonly [number, number, number];
  readonly pos: readonly [number, number, number];
  readonly rot?: readonly [number, number, number];
  readonly seed: number;
  /** IcosahedronGeometry 細分層級（1 = 80 面稜角巨岩，2 = 320 面精細主塊） */
  readonly detail?: 1 | 2;
  /** 基礎明暗色調（0.72..1.14，寫入頂點色模仿 00GameDevs assembleObject tone） */
  readonly tone?: number;
  /** 符文縫隙發光權重（0..1，1 = 純發光接縫岩心） */
  readonly runeWeight?: number;
  /** 拳頭／招式蓄力發光權重（0..1，重拳舉起時特別增亮） */
  readonly fistWeight?: number;
  /** 頂部青苔著色權重（0..1） */
  readonly mossTop?: number;
}

const COL_STONE_WARM = new Color('#9b8d8a');
const COL_STONE_COOL = new Color('#6d6478');
const COL_STONE_CREVICE = new Color('#332b3d');
const COL_STONE_MOSS = new Color('#4c752b');
const TMP_COL = new Color();
const TMP_POS = new Vector3();
const TMP_QUAT = new Quaternion();
const TMP_SCALE = new Vector3();
const TMP_V = new Vector3();

/**
 * 產生單塊非規則稜角岩石幾何（參考 00GameDevs `objects/nature/angular-rock.js` 與斜切劈面技術）：
 * - 絕不使用方塊或平滑球體：以多面體經雙層 3D 噪聲置換＋5 組不對稱斜切面削出硬朗石棱；
 * - 烘焙頂點色（冷暖古堡石調＋凹縫墨暗＋朝上面微青苔）與 `aRuneSeam(rune, fist)` 屬性。
 */
export function buildAngularRockGeo(spec: RockChunkSpec): BufferGeometry {
  const rng = createSeededRng(spec.seed);
  const raw = new IcosahedronGeometry(1.0, spec.detail ?? 1);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  const posAttr = geo.getAttribute('position');
  const count = posAttr.count;
  const uvs = new Float32Array(count * 2);
  const cols = new Float32Array(count * 3);
  const runeSeam = new Float32Array(count * 2);

  // 生成 5 組不對稱劈裂平面，削出清晰多面體岩角
  const planes: [number, number, number, number][] = [];
  for (let p = 0; p < 5; p++) {
    const theta = rng() * Math.PI * 2;
    const phi = (rng() - 0.5) * Math.PI * 0.85;
    const nx = Math.cos(phi) * Math.cos(theta);
    const ny = Math.sin(phi);
    const nz = Math.cos(phi) * Math.sin(theta);
    planes.push([nx, ny, nz, 0.62 + rng() * 0.22]);
  }

  const sx = spec.scale[0];
  const sy = spec.scale[1];
  const sz = spec.scale[2];
  const sSeed = spec.seed * 0.73;
  const tone = spec.tone ?? (0.86 + rng() * 0.24);
  const runeBase = spec.runeWeight ?? 0.28;
  const fistBase = spec.fistWeight ?? 0;
  const mossTop = spec.mossTop ?? 0;

  for (let i = 0; i < count; i++) {
    let x = posAttr.getX(i);
    let y = posAttr.getY(i);
    let z = posAttr.getZ(i);

    // 00GameDevs angular-rock 風格雙頻三角置換
    const n1 = Math.sin(x * 7.8 + sSeed) * Math.cos(z * 6.4 - y * 4.7) * 0.16;
    const n2 = Math.sin(y * 12.6 + x * 4.3 + sSeed * 1.7) * 0.075;
    const disp = 1 + n1 + n2;
    x *= disp;
    y *= 1 + n1 * 0.72 + n2;
    z *= disp;

    // 不對稱劈裂面削平，強化岩石塊面稜角
    let cutAmt = 0;
    for (const [px, py, pz, dist] of planes) {
      const d = x * px + y * py + z * pz;
      if (d > dist) {
        const push = (d - dist) * 0.78;
        x -= px * push;
        y -= py * push;
        z -= pz * push;
        cutAmt = Math.max(cutAmt, push);
      }
    }

    const wx = x * sx;
    const wy = y * sy;
    const wz = z * sz;
    posAttr.setXYZ(i, wx, wy, wz);

    // 簡易三軸投影 UV 供 ProceduralStoneTex 正常取樣
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    if (ax >= ay && ax >= az) {
      uvs[i * 2] = wz * 0.35 + 0.5;
      uvs[i * 2 + 1] = wy * 0.35 + 0.5;
    } else if (ay >= ax && ay >= az) {
      uvs[i * 2] = wx * 0.35 + 0.5;
      uvs[i * 2 + 1] = wz * 0.35 + 0.5;
    } else {
      uvs[i * 2] = wx * 0.35 + 0.5;
      uvs[i * 2 + 1] = wy * 0.35 + 0.5;
    }

    // 烘焙古堡冷暖岩色＋底部凹縫暗色＋朝上面青苔
    const upBias = Math.max(0, Math.min(1, y * 0.65 + 0.45));
    const coolMix = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(sSeed + y * 2.1));
    TMP_COL.copy(COL_STONE_WARM).lerp(COL_STONE_COOL, coolMix);
    TMP_COL.lerp(COL_STONE_CREVICE, (1 - upBias) * 0.42 + Math.min(0.25, cutAmt * 0.5));
    if (mossTop > 0 && y > 0.22) {
      TMP_COL.lerp(COL_STONE_MOSS, mossTop * Math.min(1, (y - 0.22) * 1.6));
    }
    TMP_COL.multiplyScalar(tone * (0.86 + upBias * 0.22));
    cols[i * 3] = TMP_COL.r;
    cols[i * 3 + 1] = TMP_COL.g;
    cols[i * 3 + 2] = TMP_COL.b;

    // 內凹區與高 runeBase 區域標記符文裂縫權重
    const recess = Math.max(0, Math.min(1, (1.0 - Math.hypot(x, y, z)) * 3.2));
    const rune = Math.max(runeBase, Math.min(1, runeBase * 0.55 + recess * 0.75));
    runeSeam[i * 2] = rune;
    runeSeam[i * 2 + 1] = fistBase;
  }

  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setAttribute('color', new BufferAttribute(cols, 3));
  geo.setAttribute('aRuneSeam', new BufferAttribute(runeSeam, 2));
  geo.computeVertexNormals();
  if (raw !== geo) raw.dispose();
  return geo;
}

/**
 * 仿照 00GameDevs `assembleObject`：將單一骨骼的多塊岩石（1–3 塊主岩＋接縫發光岩心）
 * 烘焙變換並合併為單一 `BufferGeometry`，確保整隻 Boss 的 draw call 維持極低。
 */
export function mergeRockChunks(specs: readonly RockChunkSpec[]): BufferGeometry {
  const parts: { geo: BufferGeometry; mat: Matrix4 }[] = [];
  let totalVerts = 0;

  for (const s of specs) {
    const g = buildAngularRockGeo(s);
    TMP_POS.set(s.pos[0], s.pos[1], s.pos[2]);
    TMP_QUAT.identity();
    if (s.rot) {
      TMP_QUAT.setFromAxisAngle(new Vector3(1, 0, 0), s.rot[0]);
      const qy = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), s.rot[1]);
      const qz = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), s.rot[2]);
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
  const rune = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (const { geo, mat } of parts) {
    const pA = geo.getAttribute('position');
    const nA = geo.getAttribute('normal');
    const uA = geo.getAttribute('uv');
    const cA = geo.getAttribute('color');
    const rA = geo.getAttribute('aRuneSeam');
    const count = pA.count;

    for (let i = 0; i < count; i++) {
      const vi = offset + i;
      TMP_V.set(pA.getX(i), pA.getY(i), pA.getZ(i)).applyMatrix4(mat);
      pos[vi * 3] = TMP_V.x;
      pos[vi * 3 + 1] = TMP_V.y;
      pos[vi * 3 + 2] = TMP_V.z;

      TMP_V.set(nA.getX(i), nA.getY(i), nA.getZ(i)).transformDirection(mat);
      norm[vi * 3] = TMP_V.x;
      norm[vi * 3 + 1] = TMP_V.y;
      norm[vi * 3 + 2] = TMP_V.z;

      uv[vi * 2] = uA.getX(i);
      uv[vi * 2 + 1] = uA.getY(i);
      col[vi * 3] = cA.getX(i);
      col[vi * 3 + 1] = cA.getY(i);
      col[vi * 3 + 2] = cA.getZ(i);
      rune[vi * 2] = rA.getX(i);
      rune[vi * 2 + 1] = rA.getY(i);
    }
    offset += count;
    geo.dispose();
  }

  const merged = new BufferGeometry();
  merged.setAttribute('position', new BufferAttribute(pos, 3));
  merged.setAttribute('normal', new BufferAttribute(norm, 3));
  merged.setAttribute('uv', new BufferAttribute(uv, 2));
  merged.setAttribute('color', new BufferAttribute(col, 3));
  merged.setAttribute('aRuneSeam', new BufferAttribute(rune, 2));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 建構肩背生態與遺跡裝飾合併幾何（1 draw call）：
 * - 青苔團塊、隨風輕擺的細草簇、纏繞細樹根與半埋於肩背的古堡石柱碎件，表現其由浮空島甦醒。
 */
export function buildShoulderBackDecorGeo(): BufferGeometry {
  const rng = createSeededRng(9041);
  const pos: number[] = [];
  const col: number[] = [];
  const wind: number[] = [];

  const pushGeo = (
    geo: BufferGeometry,
    px: number, py: number, pz: number,
    rx: number, ry: number, rz: number,
    baseColor: Color,
    windTop: number,
  ): void => {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    const pA = nonIdx.getAttribute('position');
    const m = new Matrix4().compose(
      new Vector3(px, py, pz),
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), ry)
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), rx))
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rz)),
      new Vector3(1, 1, 1),
    );
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pA.count; i++) {
      const y = pA.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const spanY = Math.max(0.01, maxY - minY);
    for (let i = 0; i < pA.count; i++) {
      const ly = pA.getY(i);
      const tY = (ly - minY) / spanY;
      TMP_V.set(pA.getX(i), ly, pA.getZ(i)).applyMatrix4(m);
      pos.push(TMP_V.x, TMP_V.y, TMP_V.z);
      const shade = 0.78 + tY * 0.34;
      col.push(baseColor.r * shade, baseColor.g * shade, baseColor.b * shade);
      wind.push(windTop * tY * tY);
    }
    if (nonIdx !== geo) nonIdx.dispose();
    geo.dispose();
  };

  // 1) 左右肩與背部斷裂古堡石柱碎件（斜插於巨岩背脊）
  const pillarCol = new Color('#9c919b');
  const pillarSpecs: readonly [number, number, number, number, number, number, number, number][] = [
    [-2.5, 2.2, -0.7, 0.25, 0.4, 0.35, 0.42, 2.1],
    [2.2, 2.0, -1.1, -0.22, -0.5, -0.4, 0.36, 1.7],
    [-0.9, 2.4, -1.5, -0.35, 0.2, 0.15, 0.32, 1.5],
    [0.8, 1.5, -1.8, -0.42, -0.3, -0.2, 0.28, 1.2],
  ];
  for (const [x, y, z, rx, ry, rz, rad, h] of pillarSpecs) {
    pushGeo(new CylinderGeometry(rad * 0.86, rad, h, 8), x, y, z, rx, ry, rz, pillarCol, 0);
    // 柱頭碎塊凸緣
    pushGeo(new CylinderGeometry(rad * 1.18, rad * 1.05, 0.22, 8), x, y - h * 0.38, z, rx, ry, rz, pillarCol, 0);
  }

  // 2) 青苔軟塊（覆於雙肩與背脊朝上面）
  const mossColA = new Color('#4d7a2b');
  const mossColB = new Color('#6e9632');
  for (let i = 0; i < 14; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (0.9 + rng() * 2.4);
    const y = 1.15 + rng() * 1.15;
    const z = -1.5 + rng() * 2.1;
    const g = new IcosahedronGeometry(0.45 + rng() * 0.35, 1);
    g.scale(1.25, 0.38, 1.1);
    pushGeo(g, x, y, z, (rng() - 0.5) * 0.4, rng() * 6.28, (rng() - 0.5) * 0.4, i % 3 === 0 ? mossColB : mossColA, 0);
  }

  // 3) 細草簇（會隨風擺動，aWindWeight = 1）
  const grassCol = new Color('#6da630');
  for (let i = 0; i < 26; i++) {
    const x = (rng() - 0.5) * 5.8;
    const y = 1.45 + rng() * 0.95;
    const z = -1.5 + rng() * 2.0;
    const blade = new CylinderGeometry(0.015, 0.09, 0.55 + rng() * 0.45, 4);
    blade.translate(0, 0.28, 0);
    pushGeo(blade, x, y, z, (rng() - 0.5) * 0.5, rng() * 6.28, (rng() - 0.5) * 0.5, grassCol, 1.0);
  }

  // 4) 垂掛與攀附肩背的細樹根
  const rootCol = new Color('#583f2e');
  for (let i = 0; i < 10; i++) {
    const side = i < 5 ? -1 : 1;
    const x = side * (1.2 + rng() * 2.0);
    const y = 0.6 + rng() * 1.4;
    const z = -1.4 + rng() * 1.5;
    const root = new CylinderGeometry(0.05, 0.11, 1.3 + rng() * 0.9, 5);
    pushGeo(root, x, y, z, 0.3 + rng() * 0.5, rng() * 6.28, side * (0.2 + rng() * 0.4), rootCol, 0.25);
  }

  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  out.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  out.setAttribute('aWindWeight', new BufferAttribute(new Float32Array(wind), 1));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}

/** 建立胸口弱點發光核心多面體幾何（80 面晶體，搭配 coreGlow 材質） */
export function buildCoreCrystalGeo(): BufferGeometry {
  const raw = new IcosahedronGeometry(1.05, 1);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  const p = geo.getAttribute('position');
  const cols = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const spike = 1 + 0.14 * Math.sin(x * 5.2 + y * 4.1) * Math.cos(z * 5.7);
    p.setXYZ(i, x * 1.15 * spike, y * 1.25 * spike, z * 0.72 * spike);
    cols[i * 3] = 1.0;
    cols[i * 3 + 1] = 0.82;
    cols[i * 3 + 2] = 0.45;
  }
  geo.setAttribute('color', new BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  if (raw !== geo) raw.dispose();
  return geo;
}

/** 建立頭部雙發光眼合併幾何（1 draw call） */
export function buildTwinEyesGeo(): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  for (const side of [-1, 1] as const) {
    const raw = new IcosahedronGeometry(0.24, 1);
    const g = raw.index ? raw.toNonIndexed() : raw;
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      pos.push(
        p.getX(i) * 1.35 + side * 0.56,
        p.getY(i) * 0.72 + 0.18,
        p.getZ(i) * 0.85 - 1.18,
      );
      col.push(1.0, 0.9, 0.55);
    }
    if (g !== raw) g.dispose();
    raw.dispose();
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  out.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}
