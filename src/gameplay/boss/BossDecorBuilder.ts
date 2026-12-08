import {
  BoxGeometry, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color,
  CylinderGeometry, IcosahedronGeometry, Matrix4, Quaternion, TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { createSeededRng } from './BossRockBuilder';

const TMP_V = new Vector3();

/**
 * 建構肩背遺跡與植被裝飾合併幾何（1 draw call）：
 * 1) 斷裂古堡石柱碎件（含八角柱身、柱頭凸緣與拱石塊，參考 stone-arch.js）
 * 2) 半埋於肩背的古堡巨型雕石環（stone ring on shoulders）
 * 3) 垂掛樹根與藤蔓（CatmullRom 曲線管體，隨風輕擺）
 * 4) 肩背小灌木叢、青苔塊與細草簇（風場搖曳）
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
    invertWind = false,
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
      const shade = 0.78 + tY * 0.30;
      col.push(baseColor.r * shade, baseColor.g * shade, baseColor.b * shade);
      const wFactor = invertWind ? (1 - tY) : tY;
      wind.push(windTop * wFactor * wFactor);
    }
    if (nonIdx !== geo) nonIdx.dispose();
    geo.dispose();
  };

  // 1) 斷裂古堡石柱碎件與切石拱塊（放大尺度確保 20 m 外清楚可見）
  const pillarStone = new Color('#7f756b');
  const trimStone = new Color('#968b7e');
  const pillarSpecs: readonly [number, number, number, number, number, number, number, number][] = [
    [-3.15, 3.25, 0.35, 0.22, 0.35, 0.42, 0.68, 3.65],
    [3.05, 3.05, 0.15, -0.20, -0.45, -0.44, 0.62, 3.25],
    [-1.45, 3.55, 1.05, -0.28, 0.18, 0.18, 0.56, 2.95],
    [1.35, 2.85, 1.35, -0.38, -0.30, -0.22, 0.52, 2.55],
  ];
  for (const [x, y, z, rx, ry, rz, rad, h] of pillarSpecs) {
    pushGeo(new CylinderGeometry(rad * 0.86, rad, h, 8), x, y, z, rx, ry, rz, pillarStone, 0);
    // 柱頭石盤與斷口凸緣（stone-arch 風格）
    pushGeo(new CylinderGeometry(rad * 1.32, rad * 1.15, 0.34, 8), x, y - h * 0.34, z, rx, ry, rz, trimStone, 0);
    pushGeo(new BoxGeometry(rad * 2.25, 0.38, rad * 2.25), x, y - h * 0.48, z, rx, ry, rz, pillarStone, 0);
  }
  // 2) 半埋於肩背的古堡雕刻石環（粗壯斷裂石拱圈高聳出肩線，遠距剪影明確）
  const ringStone = new Color('#776d64');
  const archRing = new TorusGeometry(2.95, 0.42, 6, 16, Math.PI * 1.26);
  pushGeo(archRing, 0.0, 2.65, 1.05, 0.24, 0.06, -0.38, ringStone, 0);
  for (let i = 0; i < 6; i++) {
    const a = 0.18 + (i / 5) * (Math.PI * 0.88);
    const vx = Math.cos(a) * 2.98;
    const vy = 2.65 + Math.sin(a) * 2.98;
    pushGeo(new BoxGeometry(0.66, 0.86, 0.84), vx, vy, 1.05, 0.24, 0, a - Math.PI * 0.5, trimStone, 0);
  }

  // 3) 肩背與背脊厚青苔毯＋灌木叢（加大體積與翠綠明度，20 m 外一眼可辨）
  const mossA = new Color('#4c762e');
  const mossB = new Color('#6a9838');
  const bushDark = new Color('#365f24');
  const bushBright = new Color('#649634');
  for (let i = 0; i < 14; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (0.95 + rng() * 3.15);
    const y = 2.15 + rng() * 1.15;
    const z = -1.25 + rng() * 2.65;
    const g = new IcosahedronGeometry(0.68 + rng() * 0.42, 1);
    g.scale(1.45, 0.42, 1.25);
    pushGeo(g, x, y, z, (rng() - 0.5) * 0.32, rng() * 6.28, (rng() - 0.5) * 0.32, i % 3 === 0 ? mossB : mossA, 0);
  }
  const bushAnchors: readonly [number, number, number][] = [
    [-3.45, 2.75, 0.25], [3.35, 2.70, 0.15], [-1.75, 3.05, 1.15],
    [1.70, 2.95, 1.20], [-0.30, 3.20, 1.55], [2.65, 2.55, 1.35],
  ];
  for (let b = 0; b < bushAnchors.length; b++) {
    const [bx, by, bz] = bushAnchors[b]!;
    for (let k = 0; k < 3; k++) {
      const r = 0.58 + rng() * 0.32;
      const g = new IcosahedronGeometry(r, 1);
      g.scale(1.22, 0.92, 1.15);
      pushGeo(
        g,
        bx + (rng() - 0.5) * 0.72,
        by + k * 0.24 + rng() * 0.18,
        bz + (rng() - 0.5) * 0.65,
        (rng() - 0.5) * 0.5, rng() * 6.28, (rng() - 0.5) * 0.5,
        k === 2 ? bushBright : bushDark,
        0.38,
      );
    }
  }

  // 4) 細草簇（加高草葉，隨風搖曳 aWindWeight = 1）
  const grassCol = new Color('#6fa138');
  for (let i = 0; i < 32; i++) {
    const x = (rng() - 0.5) * 7.6;
    const y = 2.25 + rng() * 1.15;
    const z = -1.15 + rng() * 2.75;
    const blade = new CylinderGeometry(0.024, 0.135, 0.85 + rng() * 0.68, 4);
    blade.translate(0, 0.42, 0);
    pushGeo(blade, x, y, z, (rng() - 0.5) * 0.55, rng() * 6.28, (rng() - 0.5) * 0.55, grassCol, 1.0);
  }

  // 5) 粗壯垂掛樹根與藤蔓（自肩背垂落 2.5–4.4 m，20 m 外清楚可見剪影）
  const rootCol = new Color('#5c412b');
  const vineCol = new Color('#3f6e28');
  for (let i = 0; i < 14; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x0 = side * (1.35 + rng() * 3.15);
    const y0 = 2.05 + rng() * 1.05;
    const z0 = -0.9 + rng() * 2.5;
    const len = 2.5 + rng() * 2.2;
    const curve = new CatmullRomCurve3([
      new Vector3(x0, y0, z0),
      new Vector3(x0 + side * (0.35 + rng() * 0.35), y0 - len * 0.35, z0 + (rng() - 0.5) * 0.55),
      new Vector3(x0 + side * (0.20 + rng() * 0.45), y0 - len * 0.72, z0 + (rng() - 0.5) * 0.65),
      new Vector3(x0 + side * (0.28 + rng() * 0.38), y0 - len, z0 + (rng() - 0.5) * 0.50),
    ]);
    const isVine = i >= 7;
    const tube = new TubeGeometry(curve, 8, isVine ? 0.11 : 0.16, 5, false);
    pushGeo(tube, 0, 0, 0, 0, 0, 0, isVine ? vineCol : rootCol, isVine ? 0.58 : 0.30, true);
  }

  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  out.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  out.setAttribute('aWindWeight', new BufferAttribute(new Float32Array(wind), 1));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}

/** 建立胸口弱點發光核心多面體幾何（銳利切割晶體，配外圍石框與 coreGlow 材質） */
export function buildCoreCrystalGeo(): BufferGeometry {
  const raw = new IcosahedronGeometry(0.92, 1);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  const p = geo.getAttribute('position');
  const cols = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const facet = 1 + 0.12 * Math.sign(Math.sin(x * 4.5 + y * 3.8)) * 0.6;
    p.setXYZ(i, x * 1.05 * facet, y * 1.18 * facet, z * 0.62 * facet);
    cols[i * 3] = 1.0;
    cols[i * 3 + 1] = 0.85;
    cols[i * 3 + 2] = 0.45;
  }
  geo.setAttribute('color', new BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  if (raw !== geo) raw.dispose();
  return geo;
}

/** 建立頭部兩道銳利狹窄發光眼縫（嵌入厚重眉岩之下，非圓球眼） */
export function buildTwinEyesGeo(): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  for (const side of [-1, 1] as const) {
    // 斜角菱形扁條眼縫：配合收細頭部位置，嵌入眉岩之下
    const slit = new BoxGeometry(0.46, 0.12, 0.16);
    const g = slit.toNonIndexed();
    slit.dispose();
    const m = new Matrix4().compose(
      new Vector3(side * 0.42, 0.14, -0.96),
      new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), side * 0.18),
      new Vector3(1, 1, 1),
    );
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      TMP_V.set(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(m);
      pos.push(TMP_V.x, TMP_V.y, TMP_V.z);
      col.push(1.0, 0.9, 0.55);
    }
    g.dispose();
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  out.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}
