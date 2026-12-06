import type { PartDef, StructureDef, Vec3 } from './Structure';

/**
 * 各建築的部件定義（尺寸單位：公尺；y = 0 為地面）。
 * supports 描述結構支撐鏈，里程碑 5 用來判定「支撐被毀 → 上方部件受重力倒塌」。
 */

const part = (
  id: string, shape: PartDef['shape'], material: PartDef['material'], size: Vec3, pos: Vec3,
  supports: readonly string[] = [], extra: Partial<PartDef> = {},
): PartDef => ({ id, shape, material, size, pos, supports, ...extra });

const CORNERS: readonly (readonly [number, number])[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

/** 石燈籠（高約 2.3m） */
export function stoneLantern(): StructureDef {
  const parts: PartDef[] = [
    part('base', 'box', 'stone', [0.8, 0.3, 0.8], [0, 0.15, 0]),
    part('column', 'cyl8', 'stone', [0.34, 0.95, 0.34], [0, 0.775, 0], ['base']),
    part('deck', 'box', 'stone', [0.72, 0.14, 0.72], [0, 1.32, 0], ['column']),
    part('light', 'box', 'lanternGlow', [0.36, 0.42, 0.36], [0, 1.6, 0], ['deck']),
  ];
  for (const [i, [x, z]] of CORNERS.entries()) {
    parts.push(part(`post${i}`, 'box', 'stone', [0.09, 0.46, 0.09], [x * 0.25, 1.62, z * 0.25], ['deck'], { collider: false }));
  }
  parts.push(
    part('cap', 'roofHip', 'stone', [0.95, 0.36, 0.95], [0, 2.03, 0], ['post0', 'post1', 'post2', 'post3', 'light']),
    part('jewel', 'cyl8', 'stone', [0.14, 0.2, 0.14], [0, 2.3, 0], ['cap'], { collider: false }),
  );
  return { kind: 'stoneLantern', destructible: true, parts };
}

/** 三間四柱石牌坊（寬約 11m、高約 7m），沿 x 方向展開 */
export function paifang(): StructureDef {
  const parts: PartDef[] = [];
  const xs = [-4.8, -1.7, 1.7, 4.8];
  xs.forEach((x, i) => {
    const center = i === 1 || i === 2;
    const h = center ? 5.4 : 4.3;
    parts.push(part(`drum${i}`, 'box', 'stoneDark', [1.1, 0.9, 1.1], [x, 0.45, 0]));
    parts.push(part(`pillar${i}`, 'box', 'stone', [0.62, h, 0.62], [x, 0.9 + h / 2, 0], [`drum${i}`]));
  });
  // 中間間：額枋、匾額、屋頂
  parts.push(
    part('beamC', 'box', 'stone', [4.4, 0.55, 0.7], [0, 5.6, 0], ['pillar1', 'pillar2']),
    part('plaque', 'box', 'stoneDark', [2.0, 0.9, 0.3], [0, 4.9, 0], ['beamC']),
    part('beamC2', 'box', 'stone', [4.6, 0.4, 0.8], [0, 6.25, 0], ['pillar1', 'pillar2']),
    part('roofC', 'roofRidge', 'tile', [5.6, 1.1, 2.0], [0, 7.0, 0], ['beamC2']),
  );
  // 兩側間
  for (const [s, a, b] of [[-1, 0, 1], [1, 2, 3]] as const) {
    const cx = s * 3.25;
    parts.push(
      part(`beam${s < 0 ? 'L' : 'R'}`, 'box', 'stone', [3.6, 0.45, 0.62], [cx, 4.55, 0], [`pillar${a}`, `pillar${b}`]),
      part(`roof${s < 0 ? 'L' : 'R'}`, 'roofRidge', 'tile', [4.0, 0.9, 1.7], [cx, 5.6, 0], [`beam${s < 0 ? 'L' : 'R'}`]),
    );
  }
  return { kind: 'paifang', destructible: true, parts };
}

/** 兩層木鐘樓（6×6m，高約 12m）：柱 → 樑 → 樓板 → 上層柱 → 上層樑 → 屋頂；銅鐘懸於掛鐘樑 */
export function bellTower(): StructureDef {
  const parts: PartDef[] = [part('plinth', 'box', 'stone', [7.0, 0.7, 7.0], [0, 0.35, 0])];
  const L = 2.5; // 柱位半距
  const h1 = 4.4;
  const y1 = 0.7;
  CORNERS.forEach(([x, z], i) => {
    parts.push(part(`col${i}`, 'cyl', 'lacquer', [0.55, h1, 0.55], [x * L, y1 + h1 / 2, z * L], ['plinth']));
  });
  const yb1 = y1 + h1 + 0.22;
  // 下層四樑：北南沿 x，東西沿 z
  parts.push(
    part('beamN', 'box', 'wood', [5.9, 0.45, 0.45], [0, yb1, -L], ['col0', 'col1']),
    part('beamE', 'box', 'wood', [0.45, 0.45, 5.9], [L, yb1, 0], ['col1', 'col2']),
    part('beamS', 'box', 'wood', [5.9, 0.45, 0.45], [0, yb1, L], ['col2', 'col3']),
    part('beamW', 'box', 'wood', [0.45, 0.45, 5.9], [-L, yb1, 0], ['col3', 'col0']),
  );
  const yf = yb1 + 0.38;
  parts.push(part('floor', 'box', 'wood', [6.4, 0.3, 6.4], [0, yf, 0], ['beamN', 'beamE', 'beamS', 'beamW']));
  // 上層欄杆（四面，各一段）
  for (const [i, [x, z]] of ([[0, -1], [1, 0], [0, 1], [-1, 0]] as const).entries()) {
    const along = x === 0;
    parts.push(
      part(`rail${i}`, 'box', 'wood', along ? [5.2, 0.12, 0.12] : [0.12, 0.12, 5.2], [x * 2.9, yf + 0.95, z * 2.9], ['floor']),
      part(`railLow${i}`, 'box', 'lacquer', along ? [5.2, 0.5, 0.06] : [0.06, 0.5, 5.2], [x * 2.9, yf + 0.45, z * 2.9], ['floor'], { collider: false }),
    );
  }
  const h2 = 3.2;
  const y2 = yf + 0.15;
  CORNERS.forEach(([x, z], i) => {
    parts.push(part(`ucol${i}`, 'cyl', 'lacquer', [0.42, h2, 0.42], [x * 2.3, y2 + h2 / 2, z * 2.3], ['floor']));
  });
  const yb2 = y2 + h2 + 0.2;
  parts.push(
    part('ubeamN', 'box', 'wood', [5.2, 0.4, 0.4], [0, yb2, -2.3], ['ucol0', 'ucol1']),
    part('ubeamE', 'box', 'wood', [0.4, 0.4, 5.2], [2.3, yb2, 0], ['ucol1', 'ucol2']),
    part('ubeamS', 'box', 'wood', [5.2, 0.4, 0.4], [0, yb2, 2.3], ['ucol2', 'ucol3']),
    part('ubeamW', 'box', 'wood', [0.4, 0.4, 5.2], [-2.3, yb2, 0], ['ucol3', 'ucol0']),
    part('bellBeam', 'box', 'wood', [4.8, 0.32, 0.32], [0, yb2 - 0.1, 0], ['ubeamE', 'ubeamW']),
    part('bell', 'bell', 'bronze', [1.3, 1.8, 1.3], [0, yb2 - 1.3, 0], ['bellBeam']),
    part('roof', 'roofHip', 'tile', [8.4, 2.9, 8.4], [0, yb2 + 1.6, 0], ['ubeamN', 'ubeamE', 'ubeamS', 'ubeamW']),
    part('finial', 'cyl8', 'bronze', [0.3, 0.9, 0.3], [0, yb2 + 3.4, 0], ['roof'], { collider: false }),
  );
  return { kind: 'bellTower', destructible: true, parts };
}

/** 四柱涼亭（5×5m）＋石凳 */
export function pavilion(): StructureDef {
  const parts: PartDef[] = [part('plinth', 'box', 'stone', [5.8, 0.45, 5.8], [0, 0.225, 0])];
  const h = 3.1;
  CORNERS.forEach(([x, z], i) => {
    parts.push(part(`col${i}`, 'cyl', 'lacquer', [0.36, h, 0.36], [x * 2.2, 0.45 + h / 2, z * 2.2], ['plinth']));
  });
  const yb = 0.45 + h + 0.18;
  parts.push(
    part('beamN', 'box', 'wood', [4.8, 0.32, 0.32], [0, yb, -2.2], ['col0', 'col1']),
    part('beamE', 'box', 'wood', [0.32, 0.32, 4.8], [2.2, yb, 0], ['col1', 'col2']),
    part('beamS', 'box', 'wood', [4.8, 0.32, 0.32], [0, yb, 2.2], ['col2', 'col3']),
    part('beamW', 'box', 'wood', [0.32, 0.32, 4.8], [-2.2, yb, 0], ['col3', 'col0']),
    part('roof', 'roofHip', 'tile', [7.0, 2.3, 7.0], [0, yb + 1.25, 0], ['beamN', 'beamE', 'beamS', 'beamW']),
    part('finial', 'cyl8', 'bronze', [0.22, 0.6, 0.22], [0, yb + 2.65, 0], ['roof'], { collider: false }),
    part('table', 'cyl8', 'stone', [1.1, 0.75, 1.1], [0, 0.45 + 0.375, 0], ['plinth']),
    part('stool0', 'cyl8', 'stone', [0.45, 0.45, 0.45], [1.0, 0.45 + 0.225, 0.2], ['plinth']),
    part('stool1', 'cyl8', 'stone', [0.45, 0.45, 0.45], [-0.9, 0.45 + 0.225, -0.4], ['plinth']),
  );
  return { kind: 'pavilion', destructible: true, parts };
}

/** 木柵欄一段（長 2.6m） */
export function fence(): StructureDef {
  const parts: PartDef[] = [
    part('postA', 'box', 'wood', [0.16, 1.15, 0.16], [-1.2, 0.575, 0]),
    part('postB', 'box', 'wood', [0.16, 1.15, 0.16], [1.2, 0.575, 0]),
    part('railTop', 'box', 'wood', [2.6, 0.1, 0.08], [0, 0.95, 0], ['postA', 'postB']),
    part('railLow', 'box', 'wood', [2.6, 0.1, 0.08], [0, 0.45, 0], ['postA', 'postB']),
  ];
  for (let i = 0; i < 4; i++) {
    const x = -0.75 + i * 0.5;
    parts.push(part(`picket${i}`, 'box', 'wood', [0.09, 1.0, 0.05], [x, 0.6, 0.06], ['railTop', 'railLow'], { collider: false }));
  }
  return { kind: 'fence', destructible: true, parts };
}

/** 兵器架：兩立柱兩橫桿，斜靠長兵 */
export function weaponRack(): StructureDef {
  const parts: PartDef[] = [
    part('footA', 'box', 'wood', [0.2, 0.12, 0.8], [-1.0, 0.06, 0]),
    part('footB', 'box', 'wood', [0.2, 0.12, 0.8], [1.0, 0.06, 0]),
    part('postA', 'box', 'wood', [0.14, 1.9, 0.14], [-1.0, 1.07, 0], ['footA']),
    part('postB', 'box', 'wood', [0.14, 1.9, 0.14], [1.0, 1.07, 0], ['footB']),
    part('barTop', 'box', 'lacquer', [2.3, 0.1, 0.1], [0, 1.8, 0], ['postA', 'postB']),
    part('barLow', 'box', 'lacquer', [2.3, 0.1, 0.1], [0, 0.55, 0], ['postA', 'postB']),
  ];
  for (let i = 0; i < 4; i++) {
    const x = -0.66 + i * 0.44;
    parts.push(part(`pole${i}`, 'cyl', 'steel', [0.045, 2.2, 0.045], [x, 1.12, 0.12], ['barTop', 'barLow'], { rot: [0.12, 0, 0], collider: false }));
  }
  return { kind: 'weaponRack', destructible: true, parts };
}

/** 酒罈堆：下層四個、上層兩個 */
export function jarPile(): StructureDef {
  const s: Vec3 = [0.62, 0.78, 0.62];
  const parts: PartDef[] = [
    part('j0', 'jar', 'jar', s, [-0.34, 0.39, -0.34]),
    part('j1', 'jar', 'jar', s, [0.34, 0.39, -0.34]),
    part('j2', 'jar', 'jar', s, [0.34, 0.39, 0.34]),
    part('j3', 'jar', 'jar', s, [-0.34, 0.39, 0.34]),
    part('j4', 'jar', 'jar', s, [0, 1.17, -0.2], ['j0', 'j1']),
    part('j5', 'jar', 'jar', s, [0.05, 1.17, 0.36], ['j2', 'j3']),
  ];
  return { kind: 'jarPile', destructible: true, parts };
}

/** 銅香爐（不可破壞） */
export function incenseBurner(): StructureDef {
  const parts: PartDef[] = [
    part('base', 'box', 'stoneDark', [1.8, 0.4, 1.8], [0, 0.2, 0]),
    part('body', 'cyl', 'bronze', [1.2, 0.8, 1.2], [0, 0.95, 0]),
    part('lid', 'roofHip', 'bronze', [1.3, 0.5, 1.3], [0, 1.6, 0], [], { collider: false }),
  ];
  CORNERS.forEach(([x, z], i) => {
    parts.push(part(`leg${i}`, 'cyl8', 'bronze', [0.14, 0.4, 0.14], [x * 0.4, 0.55, z * 0.4], [], { collider: false }));
  });
  return { kind: 'incenseBurner', destructible: false, parts };
}

/** 石欄杆（不可破壞，作為廣場邊界）：沿 x 方向，長度 length */
export function railing(length: number): StructureDef {
  const parts: PartDef[] = [
    part('rail', 'box', 'stone', [length, 0.18, 0.24], [0, 1.0, 0]),
    part('panel', 'box', 'stone', [length, 0.55, 0.14], [0, 0.45, 0]),
    part('sill', 'box', 'stoneDark', [length, 0.18, 0.4], [0, 0.09, 0], [], { collider: false }),
  ];
  const n = Math.max(2, Math.round(length / 2.2) + 1);
  for (let i = 0; i < n; i++) {
    const x = -length / 2 + (length * i) / (n - 1);
    parts.push(part(`post${i}`, 'box', 'stone', [0.3, 1.3, 0.3], [x, 0.65, 0], [], { collider: false }));
  }
  return { kind: 'railing', destructible: false, parts };
}

/** 大殿（不可破壞）：台基、石階、前廊十柱、粉牆、門扇、廡殿頂 */
export function mainHall(): StructureDef {
  const parts: PartDef[] = [];
  const W = 26;
  const D = 12;
  const baseH = 1.6;
  parts.push(part('platform', 'box', 'stone', [W + 8, baseH, D + 6], [0, baseH / 2, 0]));
  // 石階（前方中央，五級）
  for (let i = 0; i < 5; i++) {
    const h = baseH * ((i + 1) / 5);
    parts.push(part(`step${i}`, 'box', 'stone', [10, h, 0.62], [0, h / 2, (D + 6) / 2 + 0.31 + (4 - i) * 0.62]));
  }
  const colH = 6.2;
  for (let i = 0; i < 10; i++) {
    const x = -W / 2 + 1 + (i * (W - 2)) / 9;
    parts.push(part(`col${i}`, 'cyl', 'lacquer', [0.75, colH, 0.75], [x, baseH + colH / 2, D / 2 - 0.5]));
  }
  parts.push(
    part('wallBack', 'box', 'plaster', [W, colH, 0.6], [0, baseH + colH / 2, -D / 2 + 0.6]),
    part('wallL', 'box', 'plaster', [0.6, colH, D - 1.5], [-W / 2 + 0.6, baseH + colH / 2, -0.2]),
    part('wallR', 'box', 'plaster', [0.6, colH, D - 1.5], [W / 2 - 0.6, baseH + colH / 2, -0.2]),
    part('front', 'box', 'wood', [W - 4, colH - 1.2, 0.3], [0, baseH + (colH - 1.2) / 2, D / 2 - 2.2]),
    part('lintel', 'box', 'lacquer', [W + 0.6, 0.9, 1.0], [0, baseH + colH + 0.45, D / 2 - 0.5]),
    part('beamTop', 'box', 'wood', [W + 1, 0.8, D], [0, baseH + colH + 0.9, 0]),
    part('plaque', 'box', 'stoneDark', [3.6, 1.3, 0.25], [0, baseH + colH - 0.5, D / 2 - 0.2], [], { collider: false }),
    part('roofLow', 'roofRidge', 'tile', [W + 7, 1.6, D + 6], [0, baseH + colH + 1.9, 0]),
    part('roof', 'roofRidge', 'tile', [W + 2, 5.2, D + 1], [0, baseH + colH + 4.6, 0]),
  );
  return { kind: 'mainHall', destructible: false, parts };
}
