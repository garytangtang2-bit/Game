import {
  BoxGeometry, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry,
  Euler, ExtrudeGeometry, IcosahedronGeometry, Matrix3, Matrix4, Mesh, Quaternion, Shape,
  TubeGeometry, Vector3, type Material,
} from 'three';
import { DISTANT_MATERIAL_ROLES, type DistantMaterialRole } from './DistantDetailMaterial';

interface RoleBucket {
  readonly pos: number[];
  readonly norm: number[];
  readonly col: number[];
  readonly bob: number[];
}

export interface AssembledBatch {
  readonly meshes: readonly Mesh[];
  readonly triangleCount: number;
}

const hashTone = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * 承襲 stone-arch.js 與 angular-rock.js 的 assembleObject + createGeometryTools：
 * - 以大量細部零件（倒角石塊、拱券楔石、稜角岩塊、曲線垂根、尖塔、雉堞、星徽）拼砌遠景島與古堡
 * - 每個零件自動賦予獨立明暗 tone 寫入頂點色，消除平面單調感
 * - 最後嚴格依材質角色（rock / grass / stone / slate / accent / window）各合併為 1 個網格（1 draw call）
 */
export class ObjectAssembler {
  private readonly buckets: Record<DistantMaterialRole, RoleBucket>;
  private serial = 0;

  // 目前組裝島嶼之世界變換與浮沉參數
  private islandMat = new Matrix4();
  private islandNormMat = new Matrix3();
  private offX = 0;
  private offY = 0;
  private offZ = 0;
  private bobPhase = 0;
  private bobAmp = 0;

  // 共用暫存物件避免大量 GC
  private readonly partMat = new Matrix4();
  private readonly fullMat = new Matrix4();
  private readonly fullNormMat = new Matrix3();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpEuler = new Euler();
  private readonly tmpScale = new Vector3();
  private readonly tmpV = new Vector3();
  private readonly tmpN = new Vector3();

  constructor() {
    this.buckets = {
      rock: { pos: [], norm: [], col: [], bob: [] },
      grass: { pos: [], norm: [], col: [], bob: [] },
      stone: { pos: [], norm: [], col: [], bob: [] },
      slate: { pos: [], norm: [], col: [], bob: [] },
      accent: { pos: [], norm: [], col: [], bob: [] },
      window: { pos: [], norm: [], col: [], bob: [] },
    };
  }

  /** 設定目前建構中之浮空島世界座標、旋轉角與緩慢浮沉參數 */
  setIslandTransform(
    x: number, y: number, z: number,
    yaw: number, bobPhase = 0, bobAmp = 0,
  ): void {
    this.tmpPos.set(x, y, z);
    this.tmpEuler.set(0, yaw, 0);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(1, 1, 1);
    this.islandMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.islandNormMat.getNormalMatrix(this.islandMat);
    this.bobPhase = bobPhase;
    this.bobAmp = bobAmp;
    this.offX = 0;
    this.offY = 0;
    this.offZ = 0;
  }

  /** 設定副島局部偏移（位於目前島嶼座標系內） */
  setOffset(x: number, y: number, z: number): void {
    this.offX = x;
    this.offY = y;
    this.offZ = z;
  }

  /** 每零件確定性明暗變化（承襲 stone-arch.js 0.88 + hash(++serial) * 0.20） */
  private nextTone(spread = 0.22): number {
    return (1 - spread * 0.55) + hashTone(++this.serial) * spread;
  }

  /** 將單一 Three.js 零件幾何體轉為非索引頂點並合併入對應材質分層（自動釋放暫存幾何） */
  private bakeGeometry(
    rawGeo: BufferGeometry,
    role: DistantMaterialRole,
    color: Color,
    pos: readonly [number, number, number],
    rot: readonly [number, number, number] = [0, 0, 0],
    scale: readonly [number, number, number] = [1, 1, 1],
    toneSpread = 0.22,
    windSpec?: { readonly topY: number; readonly spanY: number; readonly strength: number },
  ): void {
    const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
    if (geo !== rawGeo) rawGeo.dispose();
    if (!geo.attributes['normal']) geo.computeVertexNormals();

    this.tmpPos.set(pos[0] + this.offX, pos[1] + this.offY, pos[2] + this.offZ);
    this.tmpEuler.set(rot[0], rot[1], rot[2]);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(scale[0], scale[1], scale[2]);
    this.partMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    this.fullMat.multiplyMatrices(this.islandMat, this.partMat);
    this.fullNormMat.getNormalMatrix(this.fullMat);

    const tone = this.nextTone(toneSpread);
    const cr = Math.min(1, color.r * tone);
    const cg = Math.min(1, color.g * tone);
    const cb = Math.min(1, color.b * tone);

    const pAttr = geo.attributes['position']!;
    const nAttr = geo.attributes['normal']!;
    const b = this.buckets[role];
    for (let i = 0; i < pAttr.count; i++) {
      const ly = pAttr.getY(i);
      this.tmpV.set(pAttr.getX(i), ly, pAttr.getZ(i)).applyMatrix4(this.fullMat);
      this.tmpN.set(nAttr.getX(i), nAttr.getY(i), nAttr.getZ(i)).applyMatrix3(this.fullNormMat).normalize();
      b.pos.push(this.tmpV.x, this.tmpV.y, this.tmpV.z);
      b.norm.push(this.tmpN.x, this.tmpN.y, this.tmpN.z);
      b.col.push(cr, cg, cb);
      let w = 0;
      if (windSpec && windSpec.spanY > 1e-4) {
        const drop = Math.max(0, Math.min(1, (windSpec.topY - ly) / windSpec.spanY));
        w = drop * drop * windSpec.strength;
      }
      b.bob.push(this.bobPhase, this.bobAmp, w);
    }
    geo.dispose();
  }

  /** 擠出 2D 多邊形零件（承襲 stone-arch.js shape：供拱門楔石、岩層凸塊與徽記使用） */
  shape(
    points: readonly (readonly [number, number])[],
    depth: number,
    pos: readonly [number, number, number],
    role: DistantMaterialRole,
    color: Color,
    rot: readonly [number, number, number] = [0, 0, 0],
    bevel = 0.04,
  ): void {
    const path = new Shape();
    for (let i = 0; i < points.length; i++) {
      const pt = points[i]!;
      if (i === 0) path.moveTo(pt[0], pt[1]);
      else path.lineTo(pt[0], pt[1]);
    }
    path.closePath();
    const b = Math.min(bevel, depth * 0.25);
    const d = Math.max(0.01, depth - 2 * b);
    const geo = new ExtrudeGeometry(path, {
      depth: d,
      bevelEnabled: b > 0.002,
      bevelThickness: b,
      bevelSize: b,
      bevelSegments: 1,
      steps: 1,
      curveSegments: 6,
    });
    geo.translate(0, 0, -d * 0.5);
    this.bakeGeometry(geo, role, color, pos, rot);
  }

  /** 砌石方體零件（可選倒角以捕捉夕陽邊緣高光，基準點位於底部中心 (cx, baseY, cz)） */
  box(
    cx: number, baseY: number, cz: number,
    sx: number, sy: number, sz: number,
    rotY: number,
    role: DistantMaterialRole,
    color: Color,
    bevel = 0,
    windStrength = 0,
  ): void {
    const b = bevel > 0 ? Math.min(bevel, sx * 0.14, sy * 0.14, sz * 0.14) : 0;
    const windSpec = windStrength > 0
      ? { topY: sy * 0.5, spanY: sy, strength: windStrength }
      : undefined;
    if (b > 0.008) {
      const path = new Shape();
      const hx = sx * 0.5 - b;
      const hy = sy * 0.5 - b;
      path.moveTo(-hx, -hy);
      path.lineTo(hx, -hy);
      path.lineTo(hx, hy);
      path.lineTo(-hx, hy);
      path.closePath();
      const d = Math.max(0.01, sz - 2 * b);
      const geo = new ExtrudeGeometry(path, {
        depth: d,
        bevelEnabled: true,
        bevelThickness: b,
        bevelSize: b,
        bevelSegments: 1,
        steps: 1,
      });
      geo.translate(0, 0, -d * 0.5);
      this.bakeGeometry(geo, role, color, [cx, baseY + sy * 0.5, cz], [0, rotY, 0], [1, 1, 1], 0.22, windSpec);
      return;
    }
    const geo = new BoxGeometry(sx, sy, sz);
    this.bakeGeometry(geo, role, color, [cx, baseY + sy * 0.5, cz], [0, rotY, 0], [1, 1, 1], 0.22, windSpec);
  }

  /** 圓柱／圓錐／塔尖零件（基準點位於底面中心） */
  cylinder(
    cx: number, baseY: number, cz: number,
    rBot: number, rTop: number, height: number,
    sides: number, rotY: number,
    role: DistantMaterialRole,
    color: Color,
    tiltX = 0,
    tiltZ = 0,
  ): void {
    const geo = new CylinderGeometry(rTop, rBot, height, sides, 1, false);
    geo.translate(0, height * 0.5, 0);
    this.bakeGeometry(geo, role, color, [cx, baseY, cz], [tiltX, rotY, tiltZ]);
  }

  /** 承襲 angular-rock.js 的 rock()：稜角分明的變形二十面體岩塊（供懸崖外突岩、碎浮石使用） */
  rock(
    size: readonly [number, number, number],
    pos: readonly [number, number, number],
    role: DistantMaterialRole,
    color: Color,
    seed: number,
    detail = 1,
    rot: readonly [number, number, number] = [0, 0, 0],
  ): void {
    const geo = new IcosahedronGeometry(1, detail);
    const a = geo.attributes['position']!;
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i);
      const y = a.getY(i);
      const z = a.getZ(i);
      const n =
        Math.sin(x * 8.7 + seed) * Math.cos(z * 6.8 - y * 4.3) * 0.14 +
        Math.sin(y * 13.2 + x * 3.1 + seed) * 0.065;
      a.setXYZ(i, x * (1 + n), y * (1 + n * 0.7), z * (1 + n));
    }
    geo.computeVertexNormals();
    this.bakeGeometry(geo, role, color, pos, rot, size, 0.26);
  }

  /** 承襲 stone-arch.js 與 angular-rock.js 的 curve()：Catmull-Rom 管狀曲線（垂掛樹根、藤蔓與石拱飾條） */
  curve(
    points: readonly (readonly [number, number, number])[],
    radius: number,
    role: DistantMaterialRole,
    color: Color,
    segments = 10,
    sides = 5,
    windStrength = 0,
  ): void {
    const vecs = points.map((p) => new Vector3(p[0], p[1], p[2]));
    const spline = new CatmullRomCurve3(vecs);
    const geo = new TubeGeometry(spline, segments, radius, sides, false);
    let maxY = -Infinity;
    let minY = Infinity;
    for (const p of points) {
      if (p[1] > maxY) maxY = p[1];
      if (p[1] < minY) minY = p[1];
    }
    const windSpec = windStrength > 0
      ? { topY: maxY, spanY: Math.max(0.1, maxY - minY), strength: windStrength }
      : undefined;
    this.bakeGeometry(geo, role, color, [0, 0, 0], [0, 0, 0], [1, 1, 1], 0.20, windSpec);
  }

  /** 承襲 stone-arch.js 的 emblem()：四角星菱徽飾（用於城門拱心與旗幟紋章） */
  emblem(
    pos: readonly [number, number, number],
    size: number,
    rotY: number,
    role: DistantMaterialRole,
    color: Color,
  ): void {
    this.shape(
      [
        [0, size],
        [-size * 0.24, size * 0.23],
        [-size, 0],
        [-size * 0.24, -size * 0.23],
        [0, -size],
        [size * 0.24, -size * 0.23],
        [size, 0],
        [size * 0.24, size * 0.23],
      ],
      size * 0.14,
      pos,
      role,
      color,
      [0, rotY, 0],
      size * 0.03,
    );
  }

  /** 加入人字斜脊屋頂（主堡殿堂屋頂） */
  gableRoof(
    cx: number, baseY: number, cz: number,
    sx: number, sy: number, sz: number,
    rotY: number,
    role: DistantMaterialRole,
    color: Color,
  ): void {
    const hx = sx * 0.5;
    const hz = sz * 0.5;
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    // 與 Three.js Euler(0, rotY, 0) 右手 Y 軸旋轉完全一致
    const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * c + lz * s, baseY + ly, cz - lx * s + lz * c,
    ];
    const fl = pt(-hx, 0, hz); const fr = pt(hx, 0, hz);
    const bl = pt(-hx, 0, -hz); const br = pt(hx, 0, -hz);
    const rl = pt(-hx, sy, 0); const rr = pt(hx, sy, 0);
    const tone = this.nextTone(0.16);
    this.addQuad(...fl, ...fr, ...rr, ...rl, role, color, tone * 1.04);
    this.addQuad(...br, ...bl, ...rl, ...rr, role, color, tone * 0.90);
    this.addTri(...bl, ...fl, ...rl, role, color, tone * 0.86);
    this.addTri(...fr, ...br, ...rr, role, color, tone * 0.94);
  }

  /** 加入單一世界變換三角形（用於階梯岩壁與自然起伏草帽曲面） */
  addTri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    role: DistantMaterialRole,
    color: Color,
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

    this.tmpN.set(nx, ny, nz).applyMatrix3(this.islandNormMat).normalize();
    const wnx = this.tmpN.x; const wny = this.tmpN.y; const wnz = this.tmpN.z;
    const r = Math.min(1, color.r * shade);
    const g = Math.min(1, color.g * shade);
    const bCol = Math.min(1, color.b * shade);
    const b = this.buckets[role];

    const pts: readonly [number, number, number][] = [
      [ax + this.offX, ay + this.offY, az + this.offZ],
      [bx + this.offX, by + this.offY, bz + this.offZ],
      [cx + this.offX, cy + this.offY, cz + this.offZ],
    ];
    for (const p of pts) {
      this.tmpV.set(p[0], p[1], p[2]).applyMatrix4(this.islandMat);
      b.pos.push(this.tmpV.x, this.tmpV.y, this.tmpV.z);
      b.norm.push(wnx, wny, wnz);
      b.col.push(r, g, bCol);
      b.bob.push(this.bobPhase, this.bobAmp, 0);
    }
  }

  /** 加入四邊形（逆時針 a-b-c-d） */
  addQuad(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    role: DistantMaterialRole,
    color: Color,
    shade = 1,
  ): void {
    this.addTri(ax, ay, az, bx, by, bz, cx, cy, cz, role, color, shade);
    this.addTri(ax, ay, az, cx, cy, cz, dx, dy, dz, role, color, shade);
  }

  /** 依材質角色各合併為 1 個 Mesh（1 draw call per material，承襲 assembleObject） */
  assembleMeshes(
    materials: Readonly<Record<DistantMaterialRole, Material>>,
    namePrefix: string,
  ): AssembledBatch {
    const meshes: Mesh[] = [];
    let triangleCount = 0;

    for (const role of DISTANT_MATERIAL_ROLES) {
      const b = this.buckets[role];
      if (b.pos.length === 0) continue;
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(new Float32Array(b.pos), 3));
      geo.setAttribute('normal', new BufferAttribute(new Float32Array(b.norm), 3));
      geo.setAttribute('color', new BufferAttribute(new Float32Array(b.col), 3));
      geo.setAttribute('aBob', new BufferAttribute(new Float32Array(b.bob), 3));
      geo.computeBoundingSphere();
      // 補齊垂直浮沉振幅（±0.65 m）並啟用視錐剔除，自動跳過鏡頭後方遠景島
      if (geo.boundingSphere) geo.boundingSphere.radius += 1.6;

      const mesh = new Mesh(geo, materials[role]);
      mesh.name = `${namePrefix}_${role}`;
      mesh.castShadow = false;
      mesh.frustumCulled = true;
      meshes.push(mesh);
      triangleCount += Math.floor(b.pos.length / 9);
    }
    return { meshes, triangleCount };
  }

  /** 向下相容輔助：將所有分層合併為單一 BufferGeometry（供舊呼叫端使用） */
  toSingleGeometry(): BufferGeometry {
    const pos: number[] = [];
    const norm: number[] = [];
    const col: number[] = [];
    for (const role of DISTANT_MATERIAL_ROLES) {
      const b = this.buckets[role];
      for (let i = 0; i < b.pos.length; i++) {
        pos.push(b.pos[i]!);
        norm.push(b.norm[i]!);
        col.push(b.col[i]!);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(norm), 3));
    geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    geo.computeBoundingSphere();
    return geo;
  }
}
