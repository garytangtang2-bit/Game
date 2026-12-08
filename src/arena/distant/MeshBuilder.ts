import { BufferAttribute, BufferGeometry, Color } from 'three';

/**
 * 輕量幾何合併建構器：將浮空島岩層、草帽、古堡塔樓、旗幟與發光拱窗
 * 合併為單一 BufferGeometry（含 position / normal / color / aEmissive），維持低 draw call。
 */
export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly norm: number[] = [];
  private readonly col: number[] = [];
  private readonly emis: number[] = [];
  private offX = 0;
  private offY = 0;
  private offZ = 0;

  /** 設定後續幾何頂點之局部平移偏移（供主島與相連副島合併至同一網格） */
  setOffset(x: number, y: number, z: number): void {
    this.offX = x;
    this.offY = y;
    this.offZ = z;
  }

  /** 加入單一平面三角形並自動計算法線（外向逆時針） */
  addTri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    color: Color,
    emissive = 0,
    shade = 1,
  ): void {
    const ux = bx - ax; const uy = by - ay; const uz = bz - az;
    const vx = cx - ax; const vy = cy - ay; const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-7) return;
    nx /= len; ny /= len; nz /= len;

    const r = Math.min(1, color.r * shade);
    const g = Math.min(1, color.g * shade);
    const b = Math.min(1, color.b * shade);
    this.pos.push(
      ax + this.offX, ay + this.offY, az + this.offZ,
      bx + this.offX, by + this.offY, bz + this.offZ,
      cx + this.offX, cy + this.offY, cz + this.offZ,
    );
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(r, g, b, r, g, b, r, g, b);
    this.emis.push(emissive, emissive, emissive);
  }

  /** 加入四邊形（逆時針 a-b-c-d） */
  addQuad(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    color: Color,
    emissive = 0,
    shade = 1,
  ): void {
    this.addTri(ax, ay, az, bx, by, bz, cx, cy, cz, color, emissive, shade);
    this.addTri(ax, ay, az, cx, cy, cz, dx, dy, dz, color, emissive, shade);
  }

  /** 加入可繞 Y 軸旋轉之六面方體（基準點位於底部中心 (cx, baseY, cz)） */
  addBox(
    cx: number, baseY: number, cz: number,
    sx: number, sy: number, sz: number,
    rotY: number,
    color: Color,
    emissive = 0,
    shade = 1,
  ): void {
    const hx = sx * 0.5;
    const hz = sz * 0.5;
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * c - lz * s,
      baseY + ly,
      cz + lx * s + lz * c,
    ];
    const b0 = pt(-hx, 0, -hz); const b1 = pt(hx, 0, -hz);
    const b2 = pt(hx, 0, hz);   const b3 = pt(-hx, 0, hz);
    const t0 = pt(-hx, sy, -hz); const t1 = pt(hx, sy, -hz);
    const t2 = pt(hx, sy, hz);   const t3 = pt(-hx, sy, hz);

    // 頂面（略亮）與底面（略暗）
    this.addQuad(...t0, ...t3, ...t2, ...t1, color, emissive, shade * 1.06);
    this.addQuad(...b0, ...b1, ...b2, ...b3, color, emissive, shade * 0.72);
    // 四側立面
    this.addQuad(...b3, ...b2, ...t2, ...t3, color, emissive, shade);
    this.addQuad(...b1, ...b0, ...t0, ...t1, color, emissive, shade * 0.94);
    this.addQuad(...b2, ...b1, ...t1, ...t2, color, emissive, shade * 0.97);
    this.addQuad(...b0, ...b3, ...t3, ...t0, color, emissive, shade * 0.92);
  }

  /** 加入多邊柱體／圓錐／塔尖（基準點於底面中心，支援上下不同半徑與傾斜偏移） */
  addPrism(
    cx: number, baseY: number, cz: number,
    rBot: number, rTop: number, height: number,
    segs: number, rotY: number,
    color: Color,
    capTop = true,
    capBot = false,
    topOffX = 0,
    topOffZ = 0,
    emissive = 0,
  ): void {
    const step = (Math.PI * 2) / segs;
    const topY = baseY + height;
    const tx = cx + topOffX;
    const tz = cz + topOffZ;
    for (let i = 0; i < segs; i++) {
      const a0 = rotY + i * step;
      const a1 = rotY + ((i + 1) % segs) * step;
      const c0 = Math.cos(a0); const s0 = Math.sin(a0);
      const c1 = Math.cos(a1); const s1 = Math.sin(a1);
      const bx0 = cx + c0 * rBot; const bz0 = cz + s0 * rBot;
      const bx1 = cx + c1 * rBot; const bz1 = cz + s1 * rBot;
      const tx0 = tx + c0 * rTop; const tz0 = tz + s0 * rTop;
      const tx1 = tx + c1 * rTop; const tz1 = tz + s1 * rTop;
      const sideShade = 0.92 + 0.12 * Math.sin(a0 * 2.0);

      if (rTop < 1e-4) {
        this.addTri(bx0, baseY, bz0, tx, topY, tz, bx1, baseY, bz1, color, emissive, sideShade);
      } else if (rBot < 1e-4) {
        this.addTri(cx, baseY, cz, tx0, topY, tz0, tx1, topY, tz1, color, emissive, sideShade);
      } else {
        this.addQuad(bx0, baseY, bz0, tx0, topY, tz0, tx1, topY, tz1, bx1, baseY, bz1, color, emissive, sideShade);
      }
      if (capTop && rTop > 1e-4) {
        this.addTri(tx, topY, tz, tx1, topY, tz1, tx0, topY, tz0, color, emissive, 1.05);
      }
      if (capBot && rBot > 1e-4) {
        this.addTri(cx, baseY, cz, bx0, baseY, bz0, bx1, baseY, bz1, color, emissive, 0.72);
      }
    }
  }

  /** 加入人字尖斜屋頂（主堡屋脊用） */
  addGableRoof(
    cx: number, baseY: number, cz: number,
    sx: number, sy: number, sz: number,
    rotY: number, color: Color,
  ): void {
    const hx = sx * 0.5;
    const hz = sz * 0.5;
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * c - lz * s, baseY + ly, cz + lx * s + lz * c,
    ];
    const fl = pt(-hx, 0, hz);  const fr = pt(hx, 0, hz);
    const bl = pt(-hx, 0, -hz); const br = pt(hx, 0, -hz);
    const rl = pt(-hx, sy, 0);  const rr = pt(hx, sy, 0);
    // 前後雙斜坡＋左右山牆
    this.addQuad(...fl, ...fr, ...rr, ...rl, color, 0, 1.04);
    this.addQuad(...br, ...bl, ...rl, ...rr, color, 0, 0.90);
    this.addTri(...bl, ...fl, ...rl, color, 0, 0.86);
    this.addTri(...fr, ...br, ...rr, color, 0, 0.94);
  }

  get triangleCount(): number {
    return Math.floor(this.pos.length / 9);
  }

  /** 匯出最終合併的 BufferGeometry */
  toGeometry(): BufferGeometry {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(this.norm), 3));
    geo.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    geo.setAttribute('aEmissive', new BufferAttribute(new Float32Array(this.emis), 1));
    geo.computeBoundingSphere();
    return geo;
  }
}
