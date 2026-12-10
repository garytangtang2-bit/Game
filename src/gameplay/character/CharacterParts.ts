import {
  BufferAttribute, BufferGeometry, Color, CylinderGeometry, Euler, ExtrudeGeometry,
  LatheGeometry, Matrix4, Mesh, type MeshStandardMaterial, OctahedronGeometry,
  Quaternion, Shape, TorusGeometry, Vector2, Vector3,
} from 'three';

/** 配件材質角色：0=布料、1=金銀飾、2=皮革、3=發光魔晶 */
export type PartRole = 0 | 1 | 2 | 3;

/** 角色配件色盤（保留紅袍金飾主角與紫藍銀飾對手識別） */
export interface CharacterPartPalette {
  readonly clothMain: string;
  readonly clothDark: string;
  readonly clothAccent: string;
  readonly trimMetal: string;
  readonly trimBright: string;
  readonly leatherMain: string;
  readonly leatherDark: string;
  readonly woodShaft: string;
  readonly gemCore: string;
}

export const PLAYER_PART_PALETTE: CharacterPartPalette = {
  clothMain: '#7c1424',
  clothDark: '#420914',
  clothAccent: '#1f2440',
  trimMetal: '#c99a3e',
  trimBright: '#e6c678',
  leatherMain: '#4a3122',
  leatherDark: '#2e1d14',
  woodShaft: '#4c2e1c',
  gemCore: '#ff9632',
};

export const OPPONENT_PART_PALETTE: CharacterPartPalette = {
  clothMain: '#4736a8',
  clothDark: '#241a64',
  clothAccent: '#654fe0',
  trimMetal: '#9fb4dd',
  trimBright: '#e4f0ff',
  leatherMain: '#4b456b',
  leatherDark: '#2c2745',
  woodShaft: '#2d2848',
  gemCore: '#74a8ff',
};

interface PendingPiece {
  readonly geo: BufferGeometry;
  readonly role: PartRole;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * 參照 00GameDevs `stone-arch.js`（`assembleObject` + `createGeometryTools`）：
 * 將多件參數化零件各自賦予固定種子明暗 `tone`（寫入頂點色）與 `aPartRole`，
 * 最後合併成單一 BufferGeometry，確保豐富輪廓細節同時只耗 1 個 draw call。
 */
export class PartAssembler {
  private readonly pieces: PendingPiece[] = [];
  private serial = 0;
  private readonly mat = new Matrix4();
  private readonly pos = new Vector3();
  private readonly quat = new Quaternion();
  private readonly euler = new Euler();
  private readonly scl = new Vector3();
  private readonly col = new Color();

  constructor(private readonly seedOffset = 0) {}

  private nextTone(): number {
    const n = ++this.serial + this.seedOffset;
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return 0.88 + (x - Math.floor(x)) * 0.2;
  }

  addGeometry(
    raw: BufferGeometry,
    role: PartRole,
    hex: string,
    p: readonly [number, number, number] = [0, 0, 0],
    s: readonly [number, number, number] = [1, 1, 1],
    r: readonly [number, number, number] = [0, 0, 0],
  ): void {
    const geo = raw.index ? raw.toNonIndexed() : raw.clone();
    raw.dispose();
    this.pos.set(p[0], p[1], p[2]);
    this.euler.set(r[0], r[1], r[2]);
    this.quat.setFromEuler(this.euler);
    this.scl.set(s[0], s[1], s[2]);
    this.mat.compose(this.pos, this.quat, this.scl);
    geo.applyMatrix4(this.mat);
    if (!geo.attributes['normal']) geo.computeVertexNormals();

    const tone = this.nextTone();
    this.col.set(hex).multiplyScalar(tone);
    this.pieces.push({ geo, role, r: this.col.r, g: this.col.g, b: this.col.b });
  }

  box(
    size: readonly [number, number, number],
    p: readonly [number, number, number],
    role: PartRole,
    hex: string,
    r: readonly [number, number, number] = [0, 0, 0],
    bevel = 0.012,
  ): void {
    const [x, y, z] = size;
    const b = Math.min(bevel, x * 0.18, y * 0.18, z * 0.18);
    const shape = new Shape();
    shape.moveTo(-x * 0.5 + b, -y * 0.5 + b);
    shape.lineTo(x * 0.5 - b, -y * 0.5 + b);
    shape.lineTo(x * 0.5 - b, y * 0.5 - b);
    shape.lineTo(-x * 0.5 + b, y * 0.5 - b);
    shape.closePath();
    const depth = Math.max(0.002, z - b * 2);
    const geo = new ExtrudeGeometry(shape, {
      depth, bevelEnabled: b > 0.001, bevelThickness: b, bevelSize: b, bevelSegments: 1, steps: 1,
    });
    geo.translate(0, 0, -depth * 0.5);
    this.addGeometry(geo, role, hex, p, [1, 1, 1], r);
  }

  cylinder(
    rt: number, rb: number, h: number,
    p: readonly [number, number, number],
    role: PartRole, hex: string, sides = 10,
    r: readonly [number, number, number] = [0, 0, 0],
  ): void {
    this.addGeometry(new CylinderGeometry(rt, rb, h, sides), role, hex, p, [1, 1, 1], r);
  }

  torus(
    radius: number, tube: number,
    p: readonly [number, number, number],
    role: PartRole, hex: string,
    r: readonly [number, number, number] = [Math.PI * 0.5, 0, 0],
    arc = Math.PI * 2,
  ): void {
    this.addGeometry(new TorusGeometry(radius, tube, 6, 18, arc), role, hex, p, [1, 1, 1], r);
  }

  lathe(
    pts: readonly (readonly [number, number])[],
    p: readonly [number, number, number],
    role: PartRole, hex: string, sides = 12,
    r: readonly [number, number, number] = [0, 0, 0],
  ): void {
    const v2 = pts.map(([x, y]) => new Vector2(x, y));
    this.addGeometry(new LatheGeometry(v2, sides), role, hex, p, [1, 1, 1], r);
  }

  octahedron(
    radius: number,
    p: readonly [number, number, number],
    s: readonly [number, number, number],
    role: PartRole, hex: string,
    r: readonly [number, number, number] = [0, 0, 0],
  ): void {
    this.addGeometry(new OctahedronGeometry(radius, 0), role, hex, p, s, r);
  }

  merge(): { geometry: BufferGeometry; partCount: number } {
    let totalVerts = 0;
    for (const pc of this.pieces) totalVerts += pc.geo.attributes['position']!.count;
    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    const roles = new Float32Array(totalVerts);

    let vOff = 0;
    for (const pc of this.pieces) {
      const posAttr = pc.geo.attributes['position']!;
      const nrmAttr = pc.geo.attributes['normal']!;
      const count = posAttr.count;
      positions.set(posAttr.array as ArrayLike<number>, vOff * 3);
      normals.set(nrmAttr.array as ArrayLike<number>, vOff * 3);
      for (let i = 0; i < count; i++) {
        const cIdx = (vOff + i) * 3;
        colors[cIdx] = pc.r;
        colors[cIdx + 1] = pc.g;
        colors[cIdx + 2] = pc.b;
        roles[vOff + i] = pc.role;
      }
      vOff += count;
      pc.geo.dispose();
    }
    const partCount = this.pieces.length;
    this.pieces.length = 0;

    const merged = new BufferGeometry();
    merged.setAttribute('position', new BufferAttribute(positions, 3));
    merged.setAttribute('normal', new BufferAttribute(normals, 3));
    merged.setAttribute('color', new BufferAttribute(colors, 3));
    merged.setAttribute('aPartRole', new BufferAttribute(roles, 1));
    merged.computeBoundingSphere();
    return { geometry: merged, partCount };
  }
}

/**
 * 掛載於 chest 骨的多零件合併裝飾（單一 Mesh = 1 draw call）：
 * - 分層肩披（左右肩甲披片＋後領斗篷肩罩＋前 V 形金銀滾邊＋中央寶石領扣）
 * - 層疊袍擺腰片（前分衩飾帶＋左右雙層斜切金邊袍裙片）
 * - 寬皮革腰帶、浮雕金屬帶扣、金屬鉚釘與 3 個立體皮革腰包（帶翻蓋與扣釘）
 */
export function buildBodyAccessoriesMesh(
  palette: CharacterPartPalette,
  material: MeshStandardMaterial,
  seedOffset = 10,
  refinedHero = false,
): { mesh: Mesh; partCount: number } {
  const g = new PartAssembler(seedOffset);

  if (refinedHero) {
    // A7 主角精簡版：去掉四方肩甲與厚重金邊，只留領口與腰帶扣兩條幼金邊＋皮革腰帶／腰包
    // 1) 領口一條幼金邊（環頸幼線＋前 V 領口幼邊）
    g.torus(0.245, 0.011, [0, 0.255, -0.02], 1, palette.trimMetal, [Math.PI * 0.54, 0, 0]);
    for (const s of [-1, 1]) {
      g.box([0.17, 0.015, 0.022], [s * 0.085, 0.195, 0.235], 1, palette.trimMetal, [0.14, s * 0.22, s * 0.52], 0.004);
    }
    // 2) 皮革啡腰帶（上下改暗皮縫線滾邊，無整圈金條與鉚釘）＋正中一條幼金邊腰帶扣框
    g.cylinder(0.320, 0.330, 0.098, [0, -0.15, 0.0], 2, palette.leatherMain, 16);
    g.torus(0.328, 0.010, [0, -0.104, 0.0], 2, palette.leatherDark, [Math.PI * 0.5, 0, 0]);
    g.torus(0.334, 0.010, [0, -0.196, 0.0], 2, palette.leatherDark, [Math.PI * 0.5, 0, 0]);
    g.box([0.115, 0.014, 0.024], [0, -0.112, 0.332], 1, palette.trimMetal, [0, 0, 0], 0.003);
    g.box([0.115, 0.014, 0.024], [0, -0.188, 0.332], 1, palette.trimMetal, [0, 0, 0], 0.003);
    for (const s of [-1, 1]) {
      g.box([0.015, 0.090, 0.024], [s * 0.052, -0.15, 0.332], 1, palette.trimMetal, [0, 0, 0], 0.003);
    }
    g.box([0.012, 0.068, 0.018], [0, -0.15, 0.340], 1, palette.trimBright, [0, 0, 0], 0.002);
    // 3) 3 個皮革腰包（暗皮扣袢，不再使用搶眼金鈕扣）
    const pouches: readonly { pos: readonly [number, number, number]; rotY: number; scale: number }[] = [
      { pos: [0.33, -0.21, 0.09], rotY: Math.PI * 0.42, scale: 0.94 },
      { pos: [-0.33, -0.20, 0.06], rotY: -Math.PI * 0.45, scale: 0.88 },
      { pos: [0.21, -0.22, -0.27], rotY: Math.PI * 0.82, scale: 0.82 },
    ];
    for (const p of pouches) {
      const c = Math.cos(p.rotY);
      const sn = Math.sin(p.rotY);
      const ox = (lx: number, lz: number): [number, number] => [p.pos[0] + lx * c + lz * sn, p.pos[2] - lx * sn + lz * c];
      const [bx, bz] = ox(0, 0);
      g.box([0.13 * p.scale, 0.15 * p.scale, 0.088 * p.scale], [bx, p.pos[1], bz], 2, palette.leatherMain, [0.06, p.rotY, 0], 0.015);
      const [fx, fz] = ox(0, 0.016 * p.scale);
      g.box([0.14 * p.scale, 0.07 * p.scale, 0.098 * p.scale], [fx, p.pos[1] + 0.052 * p.scale, fz], 2, palette.leatherDark, [0.12, p.rotY, 0], 0.011);
      const [sx, sz] = ox(0, 0.058 * p.scale);
      g.box([0.024 * p.scale, 0.044 * p.scale, 0.018 * p.scale], [sx, p.pos[1] + 0.018 * p.scale, sz], 2, palette.leatherDark, [0, p.rotY, 0], 0.004);
      const [lx0, lz0] = ox(0, -0.02 * p.scale);
      g.box([0.046 * p.scale, 0.085 * p.scale, 0.036 * p.scale], [lx0, p.pos[1] + 0.09 * p.scale, lz0], 2, palette.leatherDark, [0, p.rotY, 0], 0.005);
    }
    const { geometry, partCount } = g.merge();
    const mesh = new Mesh(geometry, material);
    mesh.name = 'charBodyAccessories';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return { mesh, partCount };
  }

  // 1) 雙層肩披與高領金飾（對應對手紫藍銀邊造型）
  for (const s of [-1, 1]) {
    g.box([0.34, 0.07, 0.38], [s * 0.30, 0.25, -0.02], 0, palette.clothMain, [0.08, 0, -s * 0.34], 0.015);
    g.box([0.36, 0.032, 0.40], [s * 0.31, 0.215, -0.02], 1, palette.trimMetal, [0.08, 0, -s * 0.34], 0.008);
    g.box([0.24, 0.055, 0.28], [s * 0.36, 0.16, -0.02], 0, palette.clothDark, [0.06, 0, -s * 0.46], 0.012);
    // 前胸斜 V 領滾邊條與肩扣鉚釘
    g.box([0.24, 0.042, 0.055], [s * 0.12, 0.19, 0.23], 1, palette.trimBright, [0.15, s * 0.18, s * 0.48], 0.008);
    g.cylinder(0.032, 0.038, 0.032, [s * 0.21, 0.24, 0.20], 1, palette.trimBright, 8, [Math.PI * 0.5, 0, 0]);
  }
  // 後領弧形披肩領座與胸前法術領扣（含中央微光魔晶）
  g.torus(0.28, 0.045, [0, 0.27, -0.04], 0, palette.clothMain, [Math.PI * 0.54, 0, 0]);
  g.torus(0.295, 0.020, [0, 0.245, -0.04], 1, palette.trimMetal, [Math.PI * 0.54, 0, 0]);
  g.cylinder(0.065, 0.075, 0.035, [0, 0.16, 0.245], 1, palette.trimMetal, 8, [Math.PI * 0.5, 0, 0]);
  g.octahedron(0.042, [0, 0.16, 0.268], [0.85, 1.15, 0.55], 3, palette.gemCore);

  // 2) 寬皮革腰帶、正前金屬扣環與腰圍鉚釘
  g.cylinder(0.325, 0.335, 0.11, [0, -0.15, 0.0], 2, palette.leatherMain, 14);
  g.torus(0.332, 0.016, [0, -0.10, 0.0], 1, palette.trimMetal, [Math.PI * 0.5, 0, 0]);
  g.torus(0.336, 0.016, [0, -0.20, 0.0], 1, palette.trimMetal, [Math.PI * 0.5, 0, 0]);
  // 正中金屬帶扣框（四條邊框＋扣針）
  g.box([0.14, 0.026, 0.04], [0, -0.105, 0.335], 1, palette.trimBright, [0, 0, 0], 0.006);
  g.box([0.14, 0.026, 0.04], [0, -0.195, 0.335], 1, palette.trimBright, [0, 0, 0], 0.006);
  for (const s of [-1, 1]) {
    g.box([0.028, 0.115, 0.04], [s * 0.06, -0.15, 0.335], 1, palette.trimMetal, [0, 0, 0], 0.006);
  }
  g.box([0.02, 0.085, 0.03], [0, -0.15, 0.348], 1, palette.trimBright, [0, 0, 0], 0.004);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.52;
    g.cylinder(0.018, 0.022, 0.025, [Math.sin(a) * 0.34, -0.15, Math.cos(a) * 0.34], 1, palette.trimBright, 6, [Math.PI * 0.5, 0, -a]);
  }

  // 3) 3 個立體皮革腰包（左右腰側＋右後藥水袋，每包皆含袋身、翻蓋、皮帶環、金屬鈕扣）
  const pouches: readonly { pos: readonly [number, number, number]; rotY: number; scale: number }[] = [
    { pos: [0.34, -0.21, 0.09], rotY: Math.PI * 0.42, scale: 1.0 },
    { pos: [-0.34, -0.20, 0.06], rotY: -Math.PI * 0.45, scale: 0.92 },
    { pos: [0.22, -0.22, -0.28], rotY: Math.PI * 0.82, scale: 0.85 },
  ];
  for (const p of pouches) {
    const c = Math.cos(p.rotY);
    const sn = Math.sin(p.rotY);
    const ox = (lx: number, lz: number): [number, number] => [p.pos[0] + lx * c + lz * sn, p.pos[2] - lx * sn + lz * c];
    const [bx, bz] = ox(0, 0);
    g.box([0.14 * p.scale, 0.16 * p.scale, 0.095 * p.scale], [bx, p.pos[1], bz], 2, palette.leatherMain, [0.06, p.rotY, 0], 0.016);
    const [fx, fz] = ox(0, 0.018 * p.scale);
    g.box([0.15 * p.scale, 0.075 * p.scale, 0.105 * p.scale], [fx, p.pos[1] + 0.055 * p.scale, fz], 2, palette.leatherDark, [0.12, p.rotY, 0], 0.012);
    const [sx, sz] = ox(0, 0.065 * p.scale);
    g.cylinder(0.018 * p.scale, 0.022 * p.scale, 0.024, [sx, p.pos[1] + 0.02 * p.scale, sz], 1, palette.trimBright, 6, [Math.PI * 0.5, 0, -p.rotY]);
    const [lx0, lz0] = ox(0, -0.02 * p.scale);
    g.box([0.05 * p.scale, 0.09 * p.scale, 0.04 * p.scale], [lx0, p.pos[1] + 0.095 * p.scale, lz0], 2, palette.leatherDark, [0, p.rotY, 0], 0.006);
  }

  // 4) 分層袍裙腰片（左右雙層帶金邊護腰片＋前中央分衩錦帶上段，保留腿部活動空間）
  for (const s of [-1, 1]) {
    g.box([0.055, 0.28, 0.30], [s * 0.32, -0.34, -0.02], 0, palette.clothMain, [0, 0, s * 0.18], 0.012);
    g.box([0.062, 0.04, 0.32], [s * 0.345, -0.47, -0.02], 1, palette.trimMetal, [0, 0, s * 0.18], 0.008);
    g.box([0.048, 0.22, 0.22], [s * 0.345, -0.31, -0.02], 0, palette.clothAccent, [0, 0, s * 0.22], 0.01);
  }
  // 前腰中片（微外傾避免大腿抬起穿模）
  g.box([0.17, 0.25, 0.045], [0, -0.33, 0.31], 0, palette.clothMain, [-0.18, 0, 0], 0.01);
  g.box([0.185, 0.036, 0.052], [0, -0.445, 0.332], 1, palette.trimBright, [-0.18, 0, 0], 0.007);

  const { geometry, partCount } = g.merge();
  const mesh = new Mesh(geometry, material);
  mesh.name = 'charBodyAccessories';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, partCount };
}

/**
 * 掛載於 head 骨的兜帽邊飾（單一 Mesh = 1 draw call）：
 * 沿兜帽臉口弧線包覆金／銀立體鑲邊、額前菱形符文徽章與帽背脊飾，提升正面與背面辨識度。
 */
export function buildHoodTrimMesh(
  palette: CharacterPartPalette,
  material: MeshStandardMaterial,
  seedOffset = 80,
  refinedHero = false,
): { mesh: Mesh; partCount: number } {
  const g = new PartAssembler(seedOffset);

  if (refinedHero) {
    // A7 主角兜帽：取消全部金邊與額前飾徽，改為同酒紅色系暗色布料滾邊與幼縫線，自然框住深影面部
    g.torus(0.422, 0.015, [0, 0.44, 0.34], 0, palette.clothDark, [0.14, 0, -0.22], Math.PI * 1.14);
    g.box([0.022, 0.022, 0.36], [0, 0.835, -0.08], 0, palette.clothDark, [-0.32, 0, 0], 0.005);
    g.box([0.024, 0.24, 0.028], [0, 0.56, -0.435], 0, palette.clothDark, [0.35, 0, 0], 0.005);
  } else {
    // 兜帽臉緣半拱金／銀滾邊（沿 +Z 臉口上沿與兩側包邊）
    g.torus(0.425, 0.024, [0, 0.44, 0.34], 1, palette.trimMetal, [0.14, 0, -0.22], Math.PI * 1.14);
    g.torus(0.402, 0.013, [0, 0.44, 0.355], 1, palette.trimBright, [0.14, 0, -0.22], Math.PI * 1.14);

    // 額前頂峰菱形護額飾扣與雙翼斜條
    g.octahedron(0.055, [0, 0.855, 0.345], [0.78, 1.15, 0.42], 1, palette.trimBright);
    g.octahedron(0.028, [0, 0.855, 0.372], [0.72, 1.05, 0.45], 3, palette.gemCore);
    for (const s of [-1, 1]) {
      g.box([0.15, 0.026, 0.032], [s * 0.11, 0.825, 0.345], 1, palette.trimMetal, [0.05, -s * 0.25, -s * 0.36], 0.006);
      g.cylinder(0.018, 0.022, 0.028, [s * 0.36, 0.50, 0.335], 1, palette.trimBright, 6, [Math.PI * 0.5, 0, 0]);
    }
    // 帽頂背脊細金線與尖尾扣（從背後過肩鏡頭極具辨識度）
    g.box([0.042, 0.048, 0.38], [0, 0.84, -0.08], 1, palette.trimMetal, [-0.32, 0, 0], 0.008);
    g.box([0.046, 0.26, 0.055], [0, 0.56, -0.44], 1, palette.trimMetal, [0.35, 0, 0], 0.008);
    g.octahedron(0.046, [0, 0.42, -0.49], [0.85, 1.1, 0.72], 1, palette.trimBright);
  }

  const { geometry, partCount } = g.merge();
  const mesh = new Mesh(geometry, material);
  mesh.name = 'charHoodTrim';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, partCount };
}

/** 法杖本地座標中頂端魔晶的中心點（供 MageAvatar 掛載杖頭發光與施法發射錨點） */
export const STAFF_TIP_LOCAL_POS: readonly [number, number, number] = [0, 0.67, 0];

/**
 * 參照 00GameDevs `objects/weapons/staff.js` 的多零件法器／短法杖（單一 Mesh = 1 draw call）：
 * - 車削木杖身（lathe）＋ 皮革纏柄與金屬箍環 ＋ 底部配重錐
 * - 上端蓮瓣金屬寶石托座 ＋ 四爪護架 ＋ 稜角發光魔晶（Octahedron）＋ 雙層斜傾符文金屬環
 * - 尺寸精巧（本地長約 1.28 單位 ≈ 實長 0.69 m），握於右手時完全不穿出碰撞體半徑
 */
export function buildArcaneFocusMesh(
  palette: CharacterPartPalette,
  material: MeshStandardMaterial,
  seedOffset = 150,
): { mesh: Mesh; partCount: number } {
  const g = new PartAssembler(seedOffset);

  // 1) 車削主杖身（參照 staff.js lathe 輪廓）
  g.lathe(
    [
      [0, -0.56],
      [0.024, -0.54],
      [0.032, -0.46],
      [0.030, -0.14],
      [0.034, 0.14],
      [0.042, 0.46],
      [0, 0.46],
    ],
    [0, 0, 0], 2, palette.woodShaft, 12,
  );
  // 2) 皮革防滑纏柄與金屬箍環
  g.cylinder(0.039, 0.039, 0.26, [0, -0.02, 0], 2, palette.leatherMain, 10);
  for (const y of [-0.15, -0.06, 0.03, 0.12]) {
    g.torus(0.040, 0.008, [0, y, 0], 1, palette.trimMetal, [Math.PI * 0.5, 0, 0]);
  }
  // 底部金屬尾錐
  g.lathe(
    [
      [0, -0.66],
      [0.028, -0.58],
      [0.038, -0.52],
      [0.026, -0.49],
      [0, -0.49],
    ],
    [0, 0, 0], 1, palette.trimMetal, 10,
  );

  // 3) 上端金屬蓮瓣托座（參照 staff.js socket lathe）
  g.lathe(
    [
      [0, 0.42],
      [0.042, 0.42],
      [0.056, 0.47],
      [0.098, 0.54],
      [0.098, 0.58],
      [0.076, 0.58],
      [0.060, 0.52],
      [0, 0.50],
    ],
    [0, 0, 0], 1, palette.trimMetal, 12,
  );
  // 4 根弧形金屬爪抱住魔晶
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const cx = Math.cos(a) * 0.078;
    const cz = Math.sin(a) * 0.078;
    g.box([0.022, 0.17, 0.028], [cx, 0.62, cz], 1, palette.trimBright, [Math.sin(a) * 0.26, -a, -Math.cos(a) * 0.26], 0.005);
  }
  // 4) 中央菱角發光魔晶＋雙層交錯符文環
  g.octahedron(0.088, [0, 0.67, 0], [0.85, 1.55, 0.85], 3, palette.gemCore);
  g.torus(0.148, 0.011, [0, 0.67, 0], 1, palette.trimBright, [Math.PI * 0.36, 0.25, 0.18]);
  g.torus(0.182, 0.009, [0, 0.67, 0], 1, palette.trimMetal, [-Math.PI * 0.32, -0.42, 0.35]);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.octahedron(0.014, [Math.cos(a) * 0.148, 0.67 + Math.sin(a) * 0.06, Math.sin(a) * 0.148], [1, 1, 1], 3, palette.gemCore);
  }

  const { geometry, partCount } = g.merge();
  const mesh = new Mesh(geometry, material);
  mesh.name = 'charArcaneFocus';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // 握於右手略微前傾，法杖魔晶清晰可見且不突刺出角色碰撞圓周
  mesh.position.set(0.04, 0.06, 0.06);
  mesh.rotation.set(Math.PI * 0.36, 0.18, -0.14);
  return { mesh, partCount };
}
