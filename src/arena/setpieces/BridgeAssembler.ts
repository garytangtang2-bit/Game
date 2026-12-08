import {
  BoxGeometry, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color,
  DodecahedronGeometry, Euler, ExtrudeGeometry, Matrix3, Matrix4, Mesh,
  Quaternion, Shape, TubeGeometry, Vector3, type Material,
} from 'three';

export type BridgeBucketRole = 'stone' | 'mossTrim' | 'banner';

interface BridgeBucket {
  readonly pos: number[];
  readonly norm: number[];
  readonly uv: number[];
  readonly col: number[];
}

function hashTone(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * 參考 assets-src/vfx-ref/objects/building/stone-arch.js 的 assembleObject + createGeometryTools：
 * - 以多部件（倒角石塊、擠出楔石拱圈、曲線石肋、稜角碎石）精細拼砌石拱橋與水道
 * - 每件零件寫入獨立確定性色調 tone 到頂點色，並以世界投影生成無接縫石紋 UV
 * - 最後嚴格按材質分桶合併為最少 Draw Calls（stone / mossTrim / banner）
 */
export class BridgeAssembler {
  private readonly buckets: Record<BridgeBucketRole, BridgeBucket> = {
    stone: { pos: [], norm: [], uv: [], col: [] },
    mossTrim: { pos: [], norm: [], uv: [], col: [] },
    banner: { pos: [], norm: [], uv: [], col: [] },
  };
  private serial = 0;
  private readonly bridgeMat = new Matrix4();
  private readonly partMat = new Matrix4();
  private readonly fullMat = new Matrix4();
  private readonly normMat = new Matrix3();
  private readonly tmpP = new Vector3();
  private readonly tmpQ = new Quaternion();
  private readonly tmpE = new Euler();
  private readonly tmpS = new Vector3();
  private readonly tmpV = new Vector3();
  private readonly tmpN = new Vector3();

  /** 設定目前建構中之石橋基準世界變換（起點位於橋頭崖緣，本地 +X 沿橋延伸） */
  setBridgeFrame(x: number, y: number, z: number, rotY: number): void {
    this.tmpP.set(x, y, z);
    this.tmpE.set(0, rotY, 0);
    this.tmpQ.setFromEuler(this.tmpE);
    this.tmpS.set(1, 1, 1);
    this.bridgeMat.compose(this.tmpP, this.tmpQ, this.tmpS);
  }

  private nextTone(spread: number): number {
    return (1 - spread * 0.55) + hashTone(++this.serial) * spread;
  }

  private bake(
    raw: BufferGeometry,
    role: BridgeBucketRole,
    color: Color,
    pos: readonly [number, number, number],
    rot: readonly [number, number, number] = [0, 0, 0],
    scale: readonly [number, number, number] = [1, 1, 1],
    toneSpread = 0.22,
  ): void {
    const geo = raw.index ? raw.toNonIndexed() : raw;
    if (geo !== raw) raw.dispose();
    if (!geo.attributes['normal']) geo.computeVertexNormals();

    this.tmpP.set(pos[0], pos[1], pos[2]);
    this.tmpE.set(rot[0], rot[1], rot[2]);
    this.tmpQ.setFromEuler(this.tmpE);
    this.tmpS.set(scale[0], scale[1], scale[2]);
    this.partMat.compose(this.tmpP, this.tmpQ, this.tmpS);
    this.fullMat.multiplyMatrices(this.bridgeMat, this.partMat);
    this.normMat.getNormalMatrix(this.fullMat);

    const tone = this.nextTone(toneSpread);
    const cr = Math.min(1, color.r * tone);
    const cg = Math.min(1, color.g * tone);
    const cb = Math.min(1, color.b * tone);
    const pAttr = geo.attributes['position']!;
    const nAttr = geo.attributes['normal']!;
    const b = this.buckets[role];

    for (let i = 0; i < pAttr.count; i++) {
      this.tmpV.set(pAttr.getX(i), pAttr.getY(i), pAttr.getZ(i)).applyMatrix4(this.fullMat);
      this.tmpN.set(nAttr.getX(i), nAttr.getY(i), nAttr.getZ(i)).applyMatrix3(this.normMat).normalize();
      b.pos.push(this.tmpV.x, this.tmpV.y, this.tmpV.z);
      b.norm.push(this.tmpN.x, this.tmpN.y, this.tmpN.z);
      // 依世界法線做簡易三平面投影 UV，讓石材貼圖於垂直與水平石面皆均勻不拉伸
      const ax = Math.abs(this.tmpN.x);
      const ay = Math.abs(this.tmpN.y);
      const az = Math.abs(this.tmpN.z);
      if (ay >= ax && ay >= az) b.uv.push(this.tmpV.x * 0.45, this.tmpV.z * 0.45);
      else if (ax >= az) b.uv.push(this.tmpV.z * 0.45, this.tmpV.y * 0.45);
      else b.uv.push(this.tmpV.x * 0.45, this.tmpV.y * 0.45);
      b.col.push(cr, cg, cb);
    }
    geo.dispose();
  }

  /** 砌石方塊（可選倒角，pos 為幾何中心） */
  box(
    size: readonly [number, number, number],
    pos: readonly [number, number, number],
    role: BridgeBucketRole,
    color: Color,
    rot: readonly [number, number, number] = [0, 0, 0],
    bevel = 0,
  ): void {
    const [sx, sy, sz] = size;
    if (bevel > 0.008 && sx > bevel * 2.4 && sy > bevel * 2.4 && sz > bevel * 2.4) {
      const hw = sx * 0.5 - bevel;
      const hh = sy * 0.5 - bevel;
      const s = new Shape();
      s.moveTo(-hw, -hh);
      s.lineTo(hw, -hh);
      s.lineTo(hw, hh);
      s.lineTo(-hw, hh);
      s.closePath();
      const d = Math.max(0.01, sz - bevel * 2);
      const geo = new ExtrudeGeometry(s, {
        depth: d, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1,
      });
      geo.translate(0, 0, -d * 0.5);
      this.bake(geo, role, color, pos, rot);
      return;
    }
    this.bake(new BoxGeometry(sx, sy, sz), role, color, pos, rot);
  }

  /** 擠出 2D 多邊形零件（承襲 stone-arch.js shape：楔石拱圈、三角分水墩、菱形浮雕） */
  shape(
    pts: readonly (readonly [number, number])[],
    depth: number,
    pos: readonly [number, number, number],
    role: BridgeBucketRole,
    color: Color,
    rot: readonly [number, number, number] = [0, 0, 0],
    bevel = 0.04,
  ): void {
    const s = new Shape();
    pts.forEach(([px, py], i) => { if (i === 0) s.moveTo(px, py); else s.lineTo(px, py); });
    s.closePath();
    const b = Math.min(bevel, depth * 0.25);
    const d = Math.max(0.01, depth - b * 2);
    const geo = new ExtrudeGeometry(s, {
      depth: d, bevelEnabled: b > 0.004, bevelThickness: b, bevelSize: b, bevelSegments: 1,
    });
    geo.translate(0, 0, -d * 0.5);
    this.bake(geo, role, color, pos, rot);
  }

  /** 曲線石雕壓線（承襲 stone-arch.js curve：拱券外沿裝飾線條） */
  curve(
    pts: readonly (readonly [number, number, number])[],
    radius: number,
    role: BridgeBucketRole,
    color: Color,
    tubularSegs = 12,
    radialSegs = 5,
  ): void {
    const vecs = pts.map(([x, y, z]) => new Vector3(x, y, z));
    const geo = new TubeGeometry(new CatmullRomCurve3(vecs), tubularSegs, radius, radialSegs, false);
    this.bake(geo, role, color, [0, 0, 0], [0, 0, 0], [1, 1, 1], 0.14);
  }

  /** 跌落與斷口碎石塊（十二面體非均勻縮放） */
  rubble(
    radius: number,
    pos: readonly [number, number, number],
    role: BridgeBucketRole,
    color: Color,
    rot: readonly [number, number, number],
    scale: readonly [number, number, number] = [1.2, 0.72, 0.95],
  ): void {
    this.bake(new DodecahedronGeometry(radius, 0), role, color, pos, rot, scale, 0.26);
  }

  /** 依材質分桶產出合併網格 */
  assemble(materials: Readonly<Record<BridgeBucketRole, Material>>, prefix: string): {
    readonly meshes: readonly Mesh[];
    readonly triangles: number;
  } {
    const meshes: Mesh[] = [];
    let triangles = 0;
    for (const role of ['stone', 'mossTrim', 'banner'] as const) {
      const b = this.buckets[role];
      if (b.pos.length === 0) continue;
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(new Float32Array(b.pos), 3));
      geo.setAttribute('normal', new BufferAttribute(new Float32Array(b.norm), 3));
      geo.setAttribute('uv', new BufferAttribute(new Float32Array(b.uv), 2));
      geo.setAttribute('color', new BufferAttribute(new Float32Array(b.col), 3));
      geo.computeBoundingSphere();
      const mesh = new Mesh(geo, materials[role]);
      mesh.name = `${prefix}_${role}`;
      mesh.castShadow = role !== 'banner';
      mesh.receiveShadow = true;
      meshes.push(mesh);
      triangles += Math.floor(b.pos.length / 9);
    }
    return { meshes, triangles };
  }
}
