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

  // 1) 斷裂古堡石柱碎件與切石拱塊（斜插於雙肩與背脊）
  const pillarStone = new Color('#6d645d');
  const trimStone = new Color('#7c7269');
  const pillarSpecs: readonly [number, number, number, number, number, number, number, number][] = [
    [-2.45, 2.35, -0.55, 0.24, 0.35, 0.38, 0.44, 2.3],
    [2.35, 2.15, -0.95, -0.22, -0.45, -0.42, 0.38, 1.95],
    [-1.05, 2.55, -1.45, -0.32, 0.18, 0.16, 0.34, 1.65],
    [0.95, 1.75, -1.75, -0.45, -0.30, -0.22, 0.30, 1.35],
  ];
  for (const [x, y, z, rx, ry, rz, rad, h] of pillarSpecs) {
    pushGeo(new CylinderGeometry(rad * 0.88, rad, h, 8), x, y, z, rx, ry, rz, pillarStone, 0);
    // 柱頭石盤與斷口凸緣（stone-arch 風格）
    pushGeo(new CylinderGeometry(rad * 1.26, rad * 1.12, 0.24, 8), x, y - h * 0.36, z, rx, ry, rz, trimStone, 0);
    pushGeo(new BoxGeometry(rad * 2.1, 0.26, rad * 2.1), x, y - h * 0.48, z, rx, ry, rz, pillarStone, 0);
  }
  // 2) 半埋於肩背的古堡雕刻石環（斷裂石拱圈橫跨肩後）
  const ringStone = new Color('#655c56');
  const archRing = new TorusGeometry(2.35, 0.28, 6, 16, Math.PI * 1.28);
  pushGeo(archRing, 0.0, 2.25, 0.85, 0.28, 0.08, -0.42, ringStone, 0);
  // 石環外緣 5 塊楔形拱石（voussoirs）
  for (let i = 0; i < 5; i++) {
    const a = 0.22 + (i / 4) * (Math.PI * 0.85);
    const vx = Math.cos(a) * 2.38;
    const vy = 2.25 + Math.sin(a) * 2.38;
    pushGeo(new BoxGeometry(0.46, 0.62, 0.62), vx, vy, 0.85, 0.28, 0, a - Math.PI * 0.5, trimStone, 0);
  }

  // 3) 肩背與背脊青苔塊＋小灌木叢（多層稜角葉簇）
  const mossA = new Color('#47652c');
  const mossB = new Color('#5e7e34');
  const bushDark = new Color('#365425');
  const bushBright = new Color('#5a7e32');
  for (let i = 0; i < 12; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (0.85 + rng() * 2.55);
    const y = 1.55 + rng() * 0.95;
    const z = -1.25 + rng() * 2.3;
    const g = new IcosahedronGeometry(0.42 + rng() * 0.28, 1);
    g.scale(1.3, 0.34, 1.15);
    pushGeo(g, x, y, z, (rng() - 0.5) * 0.35, rng() * 6.28, (rng() - 0.5) * 0.35, i % 3 === 0 ? mossB : mossA, 0);
  }
  // 小灌木叢（6 處肩頂與背脊，由 3 團錯落稜角葉冠組成）
  const bushAnchors: readonly [number, number, number][] = [
    [-2.7, 2.25, 0.25], [2.65, 2.20, 0.10], [-1.45, 2.45, 0.95],
    [1.40, 2.35, 1.05], [-0.35, 2.55, 1.35], [2.15, 2.05, 1.15],
  ];
  for (let b = 0; b < bushAnchors.length; b++) {
    const [bx, by, bz] = bushAnchors[b]!;
    for (let k = 0; k < 3; k++) {
      const r = 0.36 + rng() * 0.22;
      const g = new IcosahedronGeometry(r, 1);
      g.scale(1.15, 0.85, 1.1);
      pushGeo(
        g,
        bx + (rng() - 0.5) * 0.55,
        by + k * 0.16 + rng() * 0.14,
        bz + (rng() - 0.5) * 0.5,
        (rng() - 0.5) * 0.5, rng() * 6.28, (rng() - 0.5) * 0.5,
        k === 2 ? bushBright : bushDark,
        0.35,
      );
    }
  }

  // 4) 細草簇（尖葉草叢，隨風搖曳 aWindWeight = 1）
  const grassCol = new Color('#628a32');
  for (let i = 0; i < 30; i++) {
    const x = (rng() - 0.5) * 6.0;
    const y = 1.65 + rng() * 0.95;
    const z = -1.15 + rng() * 2.45;
    const blade = new CylinderGeometry(0.014, 0.085, 0.52 + rng() * 0.45, 4);
    blade.translate(0, 0.26, 0);
    pushGeo(blade, x, y, z, (rng() - 0.5) * 0.55, rng() * 6.28, (rng() - 0.5) * 0.55, grassCol, 1.0);
  }

  // 5) 垂掛樹根與藤蔓（CatmullRom 曲線管體由肩背垂落，末端隨風微擺）
  const rootCol = new Color('#4d3828');
  const vineCol = new Color('#3b5927');
  for (let i = 0; i < 12; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x0 = side * (1.1 + rng() * 2.55);
    const y0 = 1.45 + rng() * 0.95;
    const z0 = -0.8 + rng() * 2.1;
    const len = 1.6 + rng() * 1.9;
    const curve = new CatmullRomCurve3([
      new Vector3(x0, y0, z0),
      new Vector3(x0 + side * (0.25 + rng() * 0.25), y0 - len * 0.35, z0 + (rng() - 0.5) * 0.45),
      new Vector3(x0 + side * (0.12 + rng() * 0.35), y0 - len * 0.72, z0 + (rng() - 0.5) * 0.55),
      new Vector3(x0 + side * (0.20 + rng() * 0.30), y0 - len, z0 + (rng() - 0.5) * 0.40),
    ]);
    const isVine = i >= 6;
    const tube = new TubeGeometry(curve, 8, isVine ? 0.045 : 0.075, 5, false);
    pushGeo(tube, 0, 0, 0, 0, 0, 0, isVine ? vineCol : rootCol, isVine ? 0.55 : 0.28, true);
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
    // 斜角菱形扁條眼縫：寬 0.58 m、高 0.13 m、微向內眉心下傾
    const slit = new BoxGeometry(0.56, 0.13, 0.18);
    const g = slit.toNonIndexed();
    slit.dispose();
    const m = new Matrix4().compose(
      new Vector3(side * 0.56, 0.14, -1.16),
      new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), side * 0.16),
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
