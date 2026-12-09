import {
  BoxGeometry, BufferAttribute, BufferGeometry, IcosahedronGeometry, Matrix4, Quaternion, SphereGeometry, Vector3,
} from 'three';

const TMP_V = new Vector3();

interface CoreBuilderBuf {
  pos: number[];
  norm: number[];
  col: number[];
  meta: number[];
}

function appendSphereLayer(
  buf: CoreBuilderBuf,
  geo: BufferGeometry,
  layerId: number,
  zCenter: number,
  sx: number, sy: number, sz: number,
  phase: number,
): void {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  nonIdx.computeVertexNormals();
  const p = nonIdx.getAttribute('position');
  const n = nonIdx.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const lx = p.getX(i), ly = p.getY(i), lz = p.getZ(i);
    const x = lx * sx, y = ly * sy, z = lz * sz + zCenter;
    buf.pos.push(x, y, z);
    buf.norm.push(n.getX(i), n.getY(i), n.getZ(i));
    buf.col.push(1.0, 0.86, 0.55);
    const ang = (Math.atan2(ly, lx) + Math.PI) / (Math.PI * 2);
    const lat = Math.acos(Math.max(-1, Math.min(1, ly / Math.max(1e-4, Math.hypot(lx, ly, lz))))) / Math.PI;
    buf.meta.push(layerId, ang, lat, phase);
  }
  if (nonIdx !== geo) nonIdx.dispose();
  geo.dispose();
}

function appendCavityBowl(buf: CoreBuilderBuf, maxR: number, zFront: number, zBack: number): void {
  const segs = 16;
  const rings = 4;
  for (let r = 0; r < rings; r++) {
    const t0 = r / rings;
    const t1 = (r + 1) / rings;
    const r0 = t0 * maxR, r1 = t1 * maxR;
    const z0 = zBack + (zFront - zBack) * (t0 * t0);
    const z1 = zBack + (zFront - zBack) * (t1 * t1);
    for (let i = 0; i < segs; i++) {
      const u0 = i / segs, u1 = (i + 1) / segs;
      const a0 = u0 * Math.PI * 2, a1 = u1 * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const pts: [number, number, number, number, number][] = [
        [c0 * r0, s0 * r0, z0, u0, t0],
        [c0 * r1, s0 * r1, z1, u0, t1],
        [c1 * r1, s1 * r1, z1, u1, t1],
        [c0 * r0, s0 * r0, z0, u0, t0],
        [c1 * r1, s1 * r1, z1, u1, t1],
        [c1 * r0, s1 * r0, z0, u1, t0],
      ];
      for (const [x, y, z, u, v] of pts) {
        buf.pos.push(x, y, z);
        buf.norm.push(0, 0, -1);
        buf.col.push(0.28, 0.16, 0.12);
        buf.meta.push(0, u, v, 0);
      }
    }
  }
}

function appendRuneRing(
  buf: CoreBuilderBuf,
  innerR: number, outerR: number,
  zPos: number, dirSign: number, segs: number,
): void {
  for (let i = 0; i < segs; i++) {
    const u0 = i / segs, u1 = (i + 1) / segs;
    const a0 = u0 * Math.PI * 2, a1 = u1 * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const pts: [number, number, number, number, number][] = [
      [c0 * innerR, s0 * innerR, zPos, u0, 0],
      [c0 * outerR, s0 * outerR, zPos, u0, 1],
      [c1 * outerR, s1 * outerR, zPos, u1, 1],
      [c0 * innerR, s0 * innerR, zPos, u0, 0],
      [c1 * outerR, s1 * outerR, zPos, u1, 1],
      [c1 * innerR, s1 * innerR, zPos, u1, 0],
    ];
    for (const [x, y, z, u, v] of pts) {
      buf.pos.push(x, y, z);
      buf.norm.push(0, 0, -1);
      buf.col.push(1.0, 0.80, 0.36);
      buf.meta.push(3, u, v, dirSign);
    }
  }
}

/**
 * 建構嵌入式分層胸口弱點核心（1 draw call）：
 * - Layer 0：胸腔石槽內的焦黑凹陷背碗（提供深度，不似浮貼白紙）
 * - Layer 1：熱白細內核（半徑 ~0.30，深嵌於中心）
 * - Layer 2：橙金中層能量殼（半徑 ~0.55，鏤空能量紋＋Fresnel 邊光）
 * - Layer 3：內外雙層反向旋轉古符文環（純 shader 旋轉＋刻字 discard）
 */
export function buildLayeredCoreGeo(): BufferGeometry {
  const buf: CoreBuilderBuf = { pos: [], norm: [], col: [], meta: [] };
  appendCavityBowl(buf, 0.96, 0.16, 0.54);
  appendSphereLayer(buf, new IcosahedronGeometry(1.0, 1), 1, 0.27, 0.29, 0.31, 0.24, 1.0);
  appendSphereLayer(buf, new SphereGeometry(1.0, 18, 12), 2, 0.22, 0.54, 0.56, 0.38, -1.0);
  appendRuneRing(buf, 0.60, 0.72, 0.12, -1.0, 24);
  appendRuneRing(buf, 0.76, 0.94, 0.06, 1.0, 32);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(buf.pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(buf.norm), 3));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(buf.col), 3));
  geo.setAttribute('aCoreMeta', new BufferAttribute(new Float32Array(buf.meta), 4));
  geo.computeBoundingSphere();
  return geo;
}

/** 建構頭部兩道銳利狹窄發光眼縫（附帶 aCoreMeta，中央熔金亮芯＋外緣焦暗邊） */
export function buildLayeredEyesGeo(): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const meta: number[] = [];
  for (const side of [-1, 1] as const) {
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
      const ly = p.getY(i);
      const vNorm = (ly / 0.12) + 0.5;
      TMP_V.set(p.getX(i), ly, p.getZ(i)).applyMatrix4(m);
      pos.push(TMP_V.x, TMP_V.y, TMP_V.z);
      col.push(1.0, 0.85, 0.42);
      meta.push(-1, (p.getX(i) / 0.46) + 0.5, vNorm, side);
    }
    g.dispose();
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  out.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  out.setAttribute('aCoreMeta', new BufferAttribute(new Float32Array(meta), 4));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}
