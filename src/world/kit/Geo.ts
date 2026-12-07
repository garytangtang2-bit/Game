import { BufferAttribute, BufferGeometry, Matrix3, Matrix4, Mesh, Vector3, type Material } from 'three';
import { ShapeUtils, Vector2 } from 'three';

/**
 * 程序化幾何的資料容器：只用 push 累加，最後由 GeoBatch 依材質合併成少數大網格。
 * UV 一律以「公尺」為單位，貼圖密度由材質的 tile（每張貼圖覆蓋幾公尺）統一換算，
 * 這樣不同物件拼接時貼圖比例一致，不會一塊大一塊小。
 */
export class GeoData {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  vertex(px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    this.pos.push(px, py, pz);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  /** 附加另一份資料（套用矩陣） */
  append(g: GeoData, m?: Matrix4): this {
    const base = this.vertexCount;
    const nm = m ? new Matrix3().getNormalMatrix(m) : null;
    const p = new Vector3();
    const n = new Vector3();
    for (let i = 0; i < g.pos.length; i += 3) {
      p.set(g.pos[i] ?? 0, g.pos[i + 1] ?? 0, g.pos[i + 2] ?? 0);
      n.set(g.nor[i] ?? 0, g.nor[i + 1] ?? 1, g.nor[i + 2] ?? 0);
      if (m && nm) {
        p.applyMatrix4(m);
        n.applyMatrix3(nm).normalize();
      }
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
    }
    for (const u of g.uv) this.uv.push(u);
    for (const i of g.idx) this.idx.push(i + base);
    return this;
  }

  /** 整體縮放 UV（例如把 0–1 的 UV 換成公尺） */
  scaleUV(su: number, sv: number): this {
    for (let i = 0; i < this.uv.length; i += 2) {
      this.uv[i] = (this.uv[i] ?? 0) * su;
      this.uv[i + 1] = (this.uv[i + 1] ?? 0) * sv;
    }
    return this;
  }
}

// ───────────────────────── 基本形狀 ─────────────────────────

/** 長方體，中心在原點；UV 為各面的公尺座標 */
export function box(sx: number, sy: number, sz: number): GeoData {
  const g = new GeoData();
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;
  // 每面：法線、u 軸、v 軸（右手、朝外）
  const faces: [Vector3, Vector3, Vector3, number, number, number][] = [
    [new Vector3(1, 0, 0), new Vector3(0, 0, -1), new Vector3(0, 1, 0), hx, hz, hy],
    [new Vector3(-1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 1, 0), hx, hz, hy],
    [new Vector3(0, 1, 0), new Vector3(1, 0, 0), new Vector3(0, 0, -1), hy, hx, hz],
    [new Vector3(0, -1, 0), new Vector3(1, 0, 0), new Vector3(0, 0, 1), hy, hx, hz],
    [new Vector3(0, 0, 1), new Vector3(1, 0, 0), new Vector3(0, 1, 0), hz, hx, hy],
    [new Vector3(0, 0, -1), new Vector3(-1, 0, 0), new Vector3(0, 1, 0), hz, hx, hy],
  ];
  for (const [n, u, v, d, hu, hv] of faces) {
    const c = n.clone().multiplyScalar(d);
    const corner = (su: number, sv: number): number => {
      const p = c.clone().addScaledVector(u, su * hu).addScaledVector(v, sv * hv);
      return g.vertex(p.x, p.y, p.z, n.x, n.y, n.z, su * hu + hu, sv * hv + hv);
    };
    g.quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1));
  }
  return g;
}

/**
 * 倒角長方體：12 條邊各削一道斜面，8 個角補三角形。
 * 斜面在逆光／側光下會亮出一條細線，是木樑、石塊「不像積木」的關鍵。
 * 44 個三角形。
 */
export function chamferBox(sx: number, sy: number, sz: number, bevel: number): GeoData {
  const b = Math.min(bevel, sx / 2 - 1e-3, sy / 2 - 1e-3, sz / 2 - 1e-3);
  const g = new GeoData();
  const h = new Vector3(sx / 2, sy / 2, sz / 2);
  const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
  // 頂點位置：主面內縮 b
  const pt = (sxn: number, syn: number, szn: number, ix: boolean, iy: boolean, iz: boolean): Vector3 =>
    new Vector3(sxn * (h.x - (ix ? b : 0)), syn * (h.y - (iy ? b : 0)), szn * (h.z - (iz ? b : 0)));
  const addFace = (pts: Vector3[], n: Vector3): void => {
    // UV：投影到法線的兩個切軸
    const ax = Math.abs(n.x) > 0.5 ? 0 : Math.abs(n.y) > 0.5 ? 1 : 2;
    const ids = pts.map((p) => {
      const u = ax === 0 ? p.z : p.x;
      const v = ax === 1 ? p.z : p.y;
      return g.vertex(p.x, p.y, p.z, n.x, n.y, n.z, u + 10, v + 10);
    });
    for (let i = 1; i + 1 < ids.length; i++) g.tri(ids[0] ?? 0, ids[i] ?? 0, ids[i + 1] ?? 0);
  };
  // 6 個主面
  for (let a = 0; a < 3; a++) {
    for (const s of [-1, 1]) {
      const n = (axes[a] ?? new Vector3()).clone().multiplyScalar(s);
      const pts: Vector3[] = [];
      const order: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (const [p, q] of order) {
        const c = [0, 0, 0];
        c[a] = s;
        c[(a + 1) % 3] = p;
        c[(a + 2) % 3] = q;
        pts.push(pt(c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, a !== 0, a !== 1, a !== 2));
      }
      // 確保逆時針朝外
      const e1 = (pts[1] ?? new Vector3()).clone().sub(pts[0] ?? new Vector3());
      const e2 = (pts[2] ?? new Vector3()).clone().sub(pts[0] ?? new Vector3());
      if (e1.cross(e2).dot(n) < 0) pts.reverse();
      addFace(pts, n);
    }
  }
  // 12 條邊的斜面
  for (let a = 0; a < 3; a++) {
    const b1 = (a + 1) % 3;
    const b2 = (a + 2) % 3;
    for (const s1 of [-1, 1]) {
      for (const s2 of [-1, 1]) {
        const n = new Vector3();
        n.setComponent(b1, s1);
        n.setComponent(b2, s2);
        n.normalize();
        const pts: Vector3[] = [];
        for (const sa of [-1, 1]) {
          // 兩個主面在這條邊上的內縮點
          for (const which of [0, 1]) {
            const c = [0, 0, 0];
            c[a] = sa;
            c[b1] = s1;
            c[b2] = s2;
            const inset = [true, true, true];
            inset[a] = true;
            inset[which === 0 ? b1 : b2] = false;
            pts.push(pt(c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, inset[0] ?? true, inset[1] ?? true, inset[2] ?? true));
          }
        }
        const q = [pts[0], pts[1], pts[3], pts[2]].map((p) => p ?? new Vector3());
        const e1 = (q[1] ?? new Vector3()).clone().sub(q[0] ?? new Vector3());
        const e2 = (q[2] ?? new Vector3()).clone().sub(q[0] ?? new Vector3());
        if (e1.cross(e2).dot(n) < 0) q.reverse();
        addFace(q, n);
      }
    }
  }
  // 8 個角
  for (const sx2 of [-1, 1]) {
    for (const sy2 of [-1, 1]) {
      for (const sz2 of [-1, 1]) {
        const n = new Vector3(sx2, sy2, sz2).normalize();
        const pts = [
          pt(sx2, sy2, sz2, false, true, true),
          pt(sx2, sy2, sz2, true, false, true),
          pt(sx2, sy2, sz2, true, true, false),
        ];
        const e1 = (pts[1] ?? new Vector3()).clone().sub(pts[0] ?? new Vector3());
        const e2 = (pts[2] ?? new Vector3()).clone().sub(pts[0] ?? new Vector3());
        if (e1.cross(e2).dot(n) < 0) pts.reverse();
        addFace(pts, n);
      }
    }
  }
  return g;
}

/** 圓柱（可上下不同半徑），底面在 y=0；UV：u = 圓周公尺，v = 高度公尺 */
export function cylinder(rBottom: number, rTop: number, height: number, seg: number, caps = true): GeoData {
  const g = new GeoData();
  const slope = (rBottom - rTop) / height;
  const ring = (y: number, r: number): number[] => {
    const ids: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const n = new Vector3(s, slope, c).normalize();
      ids.push(g.vertex(s * r, y, c * r, n.x, n.y, n.z, a * Math.max(rBottom, rTop), y));
    }
    return ids;
  };
  const r0 = ring(0, rBottom);
  const r1 = ring(height, rTop);
  for (let i = 0; i < seg; i++) g.quad(r0[i] ?? 0, r0[i + 1] ?? 0, r1[i + 1] ?? 0, r1[i] ?? 0);
  if (caps) {
    for (const [y, r, up] of [[height, rTop, 1], [0, rBottom, -1]] as const) {
      const center = g.vertex(0, y, 0, 0, up, 0, 0, 0);
      const ids: number[] = [];
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        ids.push(g.vertex(Math.sin(a) * r, y, Math.cos(a) * r, 0, up, 0, Math.sin(a) * r, Math.cos(a) * r));
      }
      for (let i = 0; i < seg; i++) {
        if (up > 0) g.tri(center, ids[i] ?? 0, ids[i + 1] ?? 0);
        else g.tri(center, ids[i + 1] ?? 0, ids[i] ?? 0);
      }
    }
  }
  return g;
}

/**
 * 旋轉體：profile 為 [半徑, 高度] 由下到上；radiusMod 可依角度調整半徑（燈籠的竹骨起伏）。
 * UV：u = 圓周公尺（以最大半徑計），v = 輪廓累積長度。
 */
export function lathe(profile: [number, number][], seg: number, radiusMod?: (angle: number) => number): GeoData {
  const g = new GeoData();
  const maxR = Math.max(...profile.map((p) => p[0]));
  // 輪廓切線 → 法線
  const pn: Vector2[] = profile.map((_, i) => {
    const a = profile[Math.max(0, i - 1)] ?? [0, 0];
    const b = profile[Math.min(profile.length - 1, i + 1)] ?? [0, 0];
    const t = new Vector2(b[0] - a[0], b[1] - a[1]).normalize();
    return new Vector2(t.y, -t.x);
  });
  const vs: number[] = [0];
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1] ?? [0, 0];
    const b = profile[i] ?? [0, 0];
    vs.push((vs[i - 1] ?? 0) + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const rows: number[][] = [];
  for (let j = 0; j < profile.length; j++) {
    const [r, y] = profile[j] ?? [0, 0];
    const n2 = pn[j] ?? new Vector2(1, 0);
    const row: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const k = radiusMod ? radiusMod(a) : 1;
      const s = Math.sin(a);
      const c = Math.cos(a);
      const n = new Vector3(s * n2.x, n2.y, c * n2.x).normalize();
      row.push(g.vertex(s * r * k, y, c * r * k, n.x, n.y, n.z, a * maxR, vs[j] ?? 0));
    }
    rows.push(row);
  }
  for (let j = 0; j + 1 < rows.length; j++) {
    const a = rows[j] ?? [];
    const b = rows[j + 1] ?? [];
    for (let i = 0; i < seg; i++) g.quad(a[i] ?? 0, a[i + 1] ?? 0, b[i + 1] ?? 0, b[i] ?? 0);
  }
  return g;
}

/**
 * 沿 Z 軸擠出 2D 輪廓（x,y），長度 length（z 由 0 到 length）。
 * smooth=true 時輪廓頂點共用平均法線（圓滑），否則每段平面法線（硬邊）。
 * UV：u = 輪廓累積長度，v = z。
 */
export function extrudeZ(profile: [number, number][], length: number, closed: boolean, smooth: boolean, caps = false): GeoData {
  const g = new GeoData();
  const n = profile.length;
  const segCount = closed ? n : n - 1;
  const edgeNormal = (i: number): Vector2 => {
    const a = profile[i % n] ?? [0, 0];
    const b = profile[(i + 1) % n] ?? [0, 0];
    const t = new Vector2(b[0] - a[0], b[1] - a[1]).normalize();
    return new Vector2(t.y, -t.x);
  };
  let acc = 0;
  for (let i = 0; i < segCount; i++) {
    const a = profile[i % n] ?? [0, 0];
    const b = profile[(i + 1) % n] ?? [0, 0];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ne = edgeNormal(i);
    const na = smooth && (closed || i > 0) ? edgeNormal((i - 1 + n) % n).add(ne).normalize() : ne;
    const nb = smooth && (closed || i + 1 < segCount) ? edgeNormal((i + 1) % n).add(ne).normalize() : ne;
    const v0 = g.vertex(a[0], a[1], 0, na.x, na.y, 0, acc, 0);
    const v1 = g.vertex(b[0], b[1], 0, nb.x, nb.y, 0, acc + len, 0);
    const v2 = g.vertex(b[0], b[1], length, nb.x, nb.y, 0, acc + len, length);
    const v3 = g.vertex(a[0], a[1], length, na.x, na.y, 0, acc, length);
    // 輪廓以逆時針排列時，(t.y, -t.x) 為外法線，此繞序朝外
    g.quad(v0, v1, v2, v3);
    acc += len;
  }
  if (caps && closed) {
    const contour = profile.map(([x, y]) => new Vector2(x, y));
    const tris = ShapeUtils.triangulateShape(contour, []);
    for (const [z, nz] of [[0, -1], [length, 1]] as const) {
      const ids = profile.map(([x, y]) => g.vertex(x, y, z, 0, 0, nz, x, y));
      for (const t of tris) {
        const [a, b, c] = t;
        if (a === undefined || b === undefined || c === undefined) continue;
        const ia = ids[a] ?? 0;
        const ib = ids[b] ?? 0;
        const ic = ids[c] ?? 0;
        if (nz > 0) g.tri(ia, ib, ic);
        else g.tri(ia, ic, ib);
      }
    }
  }
  return g;
}

/**
 * 平面多邊形加厚（例如馬頭牆的階梯山牆）：輪廓在 XY 平面，往 +Z 加厚 depth。
 * 正反兩面 UV = (x, y) 公尺；側面 UV = (輪廓長度, z)。
 */
export function slab(outline: [number, number][], depth: number): GeoData {
  // ShapeUtils 要求逆時針；確保輪廓方向
  const pts = outline.map(([x, y]) => new Vector2(x, y));
  if (ShapeUtils.isClockWise(pts)) pts.reverse();
  const prof = pts.map((p): [number, number] => [p.x, p.y]);
  // 側面：沿 z 擠出（逆時針輪廓的外法線 = (t.y, -t.x)）
  const g = extrudeZ(prof, depth, true, false, false);
  const tris = ShapeUtils.triangulateShape(pts, []);
  for (const [z, nz] of [[0, -1], [depth, 1]] as const) {
    const ids = prof.map(([x, y]) => g.vertex(x, y, z, 0, 0, nz, nz > 0 ? x : -x, y));
    for (const t of tris) {
      const [a, b, c] = t;
      if (a === undefined || b === undefined || c === undefined) continue;
      const ia = ids[a] ?? 0;
      const ib = ids[b] ?? 0;
      const ic = ids[c] ?? 0;
      if (nz > 0) g.tri(ia, ib, ic);
      else g.tri(ia, ic, ib);
    }
  }
  return g;
}

/**
 * 參數化網格（屋面、拱券等曲面）：fn(i/nu, j/nv) 回傳位置與 UV；法線由相鄰點有限差分求得。
 */
export function gridSurface(
  nu: number,
  nv: number,
  fn: (s: number, t: number, outPos: Vector3) => [number, number],
): GeoData {
  const g = new GeoData();
  const P: Vector3[] = [];
  const UV: [number, number][] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const p = new Vector3();
      UV.push(fn(i / nu, j / nv, p));
      P.push(p);
    }
  }
  const at = (i: number, j: number): Vector3 => P[Math.min(nv, Math.max(0, j)) * (nu + 1) + Math.min(nu, Math.max(0, i))] ?? new Vector3();
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const du = at(i + 1, j).clone().sub(at(i - 1, j));
      const dv = at(i, j + 1).clone().sub(at(i, j - 1));
      const n = du.cross(dv).normalize();
      const p = at(i, j);
      const uv = UV[j * (nu + 1) + i] ?? [0, 0];
      g.vertex(p.x, p.y, p.z, n.x, n.y, n.z, uv[0], uv[1]);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      g.quad(a, a + 1, a + nu + 2, a + nu + 1);
    }
  }
  return g;
}

/** 單一四邊形（四點逆時針朝向觀看者），UV 以公尺計（沿 p0→p1 與 p0→p3） */
export function quadPts(p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3): GeoData {
  const g = new GeoData();
  const n = p1.clone().sub(p0).cross(p3.clone().sub(p0)).normalize();
  const uAxis = p1.clone().sub(p0).normalize();
  const vAxis = n.clone().cross(uAxis);
  const uv = (p: Vector3): [number, number] => {
    const d = p.clone().sub(p0);
    return [d.dot(uAxis), d.dot(vAxis)];
  };
  const ids = [p0, p1, p2, p3].map((p) => {
    const [u, v] = uv(p);
    return g.vertex(p.x, p.y, p.z, n.x, n.y, n.z, u, v);
  });
  g.quad(ids[0] ?? 0, ids[1] ?? 0, ids[2] ?? 0, ids[3] ?? 0);
  return g;
}

/** 為小構件設定固定 UV（例如讓瓦片 shader 把瓦當、脊飾視為一片瓦的中段，不出現層疊線） */
export function withConstUV(g: GeoData, u = 0.12, v = 0.1): GeoData {
  for (let i = 0; i < g.uv.length; i += 2) {
    g.uv[i] = u;
    g.uv[i + 1] = v;
  }
  return g;
}

// ───────────────────────── 合併 ─────────────────────────

/** 依世界座標回傳頂點色（環境遮蔽、髒污、色差） */
export type VertexShade = (wx: number, wy: number, wz: number, nx: number, ny: number, nz: number) => number;

/** 每頂點兩個額外數值（例如粉牆距牆腳、距牆頂的高度），供材質 shader 使用 */
export type VertexAux = (wx: number, wy: number, wz: number) => [number, number];

interface Bucket {
  pos: number[];
  nor: number[];
  uv: number[];
  col: number[];
  aux: number[];
  idx: number[];
  hasAux: boolean;
}

export interface AddOptions {
  /** 整體色調（乘在貼圖上），預設白 */
  tint?: readonly [number, number, number];
  /** 依世界位置的明暗（0–1），用來烘焙牆腳、屋簷下等處的遮蔽 */
  shade?: VertexShade;
  /** 依幾何本身區域座標的明暗（套用任何矩陣之前），例如燈籠中段亮、上下暗 */
  localShade?: (x: number, y: number, z: number) => number;
  aux?: VertexAux;
}

/** 可接收幾何的對象（GeoBatch 本身，或套上額外矩陣的轉接器） */
export interface GeoSink {
  add(key: string, g: GeoData, m: Matrix4 | null, opts?: AddOptions): void;
}

/** 同一份幾何同時送進多個容器（例如反射用低模 + 陰影投影體） */
export class TeeSink implements GeoSink {
  constructor(private readonly sinks: readonly GeoSink[]) {}
  add(key: string, g: GeoData, m: Matrix4 | null, opts?: AddOptions): void {
    for (const s of this.sinks) s.add(key, g, m, opts);
  }
}

/**
 * 陰影投影體：把一個區域內所有「靜態且會投影」的幾何只取頂點位置，合併成單一網格。
 * 陰影深度圖不需要材質、UV、頂點色，合併後每個級聯只要一個 draw call。
 * accept 決定哪些材質鍵要收（發光體、細鐵件、會擺動的柳條等不收）。
 */
export class ShadowProxyBatch implements GeoSink {
  private readonly pos: number[] = [];
  private readonly idx: number[] = [];

  constructor(private readonly accept: (key: string) => boolean) {}

  add(key: string, g: GeoData, m: Matrix4 | null): void {
    if (!this.accept(key)) return;
    const base = this.pos.length / 3;
    const p = new Vector3();
    for (let i = 0; i < g.pos.length; i += 3) {
      p.set(g.pos[i] ?? 0, g.pos[i + 1] ?? 0, g.pos[i + 2] ?? 0);
      if (m) p.applyMatrix4(m);
      this.pos.push(p.x, p.y, p.z);
    }
    for (const i of g.idx) this.idx.push(i + base);
  }

  /** 沒有任何幾何時回傳 null */
  build(material: Material): Mesh | null {
    if (this.idx.length === 0) return null;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    const vc = this.pos.length / 3;
    geo.setIndex(vc > 65535 ? new BufferAttribute(new Uint32Array(this.idx), 1) : new BufferAttribute(new Uint16Array(this.idx), 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    const mesh = new Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  get triangles(): number {
    return this.idx.length / 3;
  }
}

/** 先乘上一個父矩陣再轉交（讓建築模組在自己的區域座標內組裝） */
export class TransformedSink implements GeoSink {
  constructor(private readonly target: GeoSink, private readonly parent: Matrix4) {}
  add(key: string, g: GeoData, m: Matrix4 | null, opts: AddOptions = {}): void {
    this.target.add(key, g, m ? this.parent.clone().multiply(m) : this.parent, opts);
  }
}

/**
 * 依材質鍵把大量小幾何合併成單一網格：每種材質一個 draw call。
 * tile：材質貼圖覆蓋的公尺數（UV ÷ tile）。
 */
export class GeoBatch implements GeoSink {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly tiles: Readonly<Record<string, number>>) {}

  add(key: string, g: GeoData, m: Matrix4 | null, opts: AddOptions = {}): void {
    let b = this.buckets.get(key);
    if (!b) {
      b = { pos: [], nor: [], uv: [], col: [], aux: [], idx: [], hasAux: false };
      this.buckets.set(key, b);
    }
    const tile = this.tiles[key] ?? 1;
    const base = b.pos.length / 3;
    const nm = m ? new Matrix3().getNormalMatrix(m) : null;
    const p = new Vector3();
    const n = new Vector3();
    const tint = opts.tint ?? [1, 1, 1];
    for (let i = 0, k = 0; i < g.pos.length; i += 3, k += 2) {
      p.set(g.pos[i] ?? 0, g.pos[i + 1] ?? 0, g.pos[i + 2] ?? 0);
      n.set(g.nor[i] ?? 0, g.nor[i + 1] ?? 1, g.nor[i + 2] ?? 0);
      const ls = opts.localShade ? opts.localShade(p.x, p.y, p.z) : 1;
      if (m && nm) {
        p.applyMatrix4(m);
        n.applyMatrix3(nm).normalize();
      }
      b.pos.push(p.x, p.y, p.z);
      b.nor.push(n.x, n.y, n.z);
      b.uv.push((g.uv[k] ?? 0) / tile, (g.uv[k + 1] ?? 0) / tile);
      const s = (opts.shade ? opts.shade(p.x, p.y, p.z, n.x, n.y, n.z) : 1) * ls;
      b.col.push(tint[0] * s, tint[1] * s, tint[2] * s);
      if (opts.aux) {
        const [a0, a1] = opts.aux(p.x, p.y, p.z);
        b.aux.push(a0, a1);
        b.hasAux = true;
      } else {
        b.aux.push(99, 99);
      }
    }
    for (const i of g.idx) b.idx.push(i + base);
  }

  /** 是否已有某材質的幾何 */
  has(key: string): boolean {
    return this.buckets.has(key);
  }

  /** 產生網格；materials 缺少的鍵會被略過並回報 */
  build(materials: Readonly<Record<string, Material>>, shadows: (key: string) => { cast: boolean; receive: boolean }): Mesh[] {
    const out: Mesh[] = [];
    for (const [key, b] of this.buckets) {
      const mat = materials[key];
      if (!mat) {
        console.warn(`GeoBatch：找不到材質 ${key}`);
        continue;
      }
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(new Float32Array(b.pos), 3));
      geo.setAttribute('normal', new BufferAttribute(new Float32Array(b.nor), 3));
      geo.setAttribute('uv', new BufferAttribute(new Float32Array(b.uv), 2));
      geo.setAttribute('color', new BufferAttribute(new Float32Array(b.col), 3));
      if (b.hasAux) geo.setAttribute('aux', new BufferAttribute(new Float32Array(b.aux), 2));
      const vc = b.pos.length / 3;
      geo.setIndex(vc > 65535 ? new BufferAttribute(new Uint32Array(b.idx), 1) : new BufferAttribute(new Uint16Array(b.idx), 1));
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      const mesh = new Mesh(geo, mat);
      const s = shadows(key);
      mesh.castShadow = s.cast;
      mesh.receiveShadow = s.receive;
      mesh.name = key;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      out.push(mesh);
    }
    return out;
  }

  /** 統計：各材質三角形數（除錯用） */
  triangleCounts(): Record<string, number> {
    const r: Record<string, number> = {};
    for (const [k, b] of this.buckets) r[k] = b.idx.length / 3;
    return r;
  }
}

/** 由位置、Y 軸旋轉、縮放組成矩陣 */
export function trs(x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1): Matrix4 {
  const m = new Matrix4().makeRotationY(ry);
  m.scale(new Vector3(sx, sy, sz));
  m.setPosition(x, y, z);
  return m;
}
