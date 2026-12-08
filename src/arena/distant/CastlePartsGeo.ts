import { Color } from 'three';
import type { ObjectAssembler } from './ObjectAssembler';

/** 遠景城堡風格化色板（呼應概念圖：暖灰紫砌石、深青藍尖頂、鮮紅金徽旗幟、暖金拱窗） */
export const CASTLE_PALETTE = {
  stoneMain: new Color('#9e92ab'),
  stoneLight: new Color('#b5a9bf'),
  stoneDark: new Color('#776b87'),
  stoneTrim: new Color('#c7bacc'),
  roofSlate: new Color('#34456d'),
  roofSlateDark: new Color('#263456'),
  spireMetal: new Color('#5c6c94'),
  bannerRed: new Color('#c92a3a'),
  bannerGold: new Color('#ecbc4e'),
  windowGlow: new Color('#ffd582'),
  windowFrame: new Color('#362c48'),
} as const;

/** 加入發光拱形窗（深色窗框凹槽＋圓拱頂＋暖金自發光窗格，寫入 slate / window 角色） */
export function addArchedWindow(
  asm: ObjectAssembler,
  x: number,
  y: number,
  z: number,
  nx: number,
  nz: number,
  width: number,
  height: number,
  lit: boolean,
): void {
  // Three.js Euler(0, rotY, 0) 將本地 +Z 旋至 (sin(rotY), 0, cos(rotY))
  const rotY = Math.atan2(nx, nz);
  const push = 0.05;
  const cx = x + nx * push;
  const cz = z + nz * push;
  // 深色石窗框與上楣石
  asm.box(cx, y, cz, width * 1.28, height * 1.12, 0.14, rotY, 'slate', CASTLE_PALETTE.windowFrame);
  asm.box(cx, y - height * 0.08, cz, width * 1.44, height * 0.12, 0.22, rotY, 'stone', CASTLE_PALETTE.stoneTrim);

  // 內部發光窗心或暗窗
  const wx = x + nx * (push + 0.07);
  const wz = z + nz * (push + 0.07);
  const role = lit ? 'window' : 'slate';
  const col = lit ? CASTLE_PALETTE.windowGlow : CASTLE_PALETTE.windowFrame;
  asm.box(wx, y + height * 0.06, wz, width * 0.82, height * 0.68, 0.09, rotY, role, col);
  asm.cylinder(wx, y + height * 0.72, wz, width * 0.42, 0.02, height * 0.30, 5, rotY, role, col);
}

/** 加入隨夕陽微風擺動的鮮紅金徽旗幟（承襲 stone-arch.js emblem + pine-tree.js 風動權重） */
export function addRedBanner(
  asm: ObjectAssembler,
  x: number,
  topY: number,
  z: number,
  nx: number,
  nz: number,
  width: number,
  length: number,
): void {
  const rotY = Math.atan2(nx, nz);
  const off = 0.20;
  const bx = x + nx * off;
  const bz = z + nz * off;
  // 橫向石雕旗桿與兩端球飾
  asm.box(bx, topY, bz, width * 1.38, width * 0.16, width * 0.16, rotY, 'stone', CASTLE_PALETTE.stoneTrim);
  // 紅布主幅（底部帶 windStrength = 0.85，隨風緩慢起伏）
  asm.box(bx, topY - length * 0.78, bz, width, length * 0.78, width * 0.11, rotY, 'accent', CASTLE_PALETTE.bannerRed, 0, 0.85);
  // 底部燕尾雙尖（本地 +X 經 rotY 旋轉為 (cos, 0, -sin)）
  const tx = Math.cos(rotY) * width * 0.24;
  const tz = -Math.sin(rotY) * width * 0.24;
  asm.cylinder(bx - tx, topY - length, bz - tz, 0.02, width * 0.26, length * 0.24, 4, rotY, 'accent', CASTLE_PALETTE.bannerRed);
  asm.cylinder(bx + tx, topY - length, bz + tz, 0.02, width * 0.26, length * 0.24, 4, rotY, 'accent', CASTLE_PALETTE.bannerRed);
  // 中央金色四角菱徽與十字紋
  const fx = bx + nx * (width * 0.09);
  const fz = bz + nz * (width * 0.09);
  asm.box(fx, topY - length * 0.62, fz, width * 0.16, length * 0.42, width * 0.06, rotY, 'accent', CASTLE_PALETTE.bannerGold, 0, 0.55);
  asm.box(fx, topY - length * 0.41, fz, width * 0.54, length * 0.11, width * 0.06, rotY, 'accent', CASTLE_PALETTE.bannerGold, 0, 0.45);
  asm.emblem([fx + nx * 0.03, topY - length * 0.36, fz + nz * 0.03], width * 0.22, rotY, 'accent', CASTLE_PALETTE.bannerGold);
}

/**
 * 承襲 stone-arch.js 的石拱楔石圈（多塊獨立楔石 voussoirs＋中央亮色拱心石＋拱頂徽記）：
 * 讓城門與跨島石拱橋擁有真正逐塊拼砌的 3D 石拱輪廓與每塊獨立色階變化。
 */
export function addStoneArchRing(
  asm: ObjectAssembler,
  cx: number,
  springY: number,
  cz: number,
  innerR: number,
  outerR: number,
  depth: number,
  rotY: number,
  voussoirs: number,
  bevel: number,
): void {
  const gap = 0.014;
  for (let i = 0; i < voussoirs; i++) {
    const a = (i / voussoirs) * Math.PI + gap;
    const b = ((i + 1) / voussoirs) * Math.PI - gap;
    const isKeystone = i === Math.floor(voussoirs * 0.5);
    const rOut = isKeystone ? outerR * 1.12 : outerR;
    asm.shape(
      [
        [Math.cos(a) * innerR, Math.sin(a) * innerR],
        [Math.cos(a) * rOut, Math.sin(a) * rOut],
        [Math.cos(b) * rOut, Math.sin(b) * rOut],
        [Math.cos(b) * innerR, Math.sin(b) * innerR],
      ],
      isKeystone ? depth * 1.08 : depth,
      [cx, springY, cz],
      'stone',
      isKeystone ? CASTLE_PALETTE.stoneTrim : CASTLE_PALETTE.stoneMain,
      [0, rotY, 0],
      bevel,
    );
  }
}

/** 加入多零件圓柱尖頂塔（底座＋腰線石帶＋托架挑簷＋深青藍尖頂＋氣窗＋尖針＋拱窗＋紅旗） */
export function addRoundTower(
  asm: ObjectAssembler,
  x: number,
  baseY: number,
  z: number,
  radius: number,
  shaftH: number,
  roofH: number,
  withBannerDir?: readonly [number, number],
  litWindows = true,
  detail: 'high' | 'medium' | 'low' = 'high',
): void {
  const segs = detail === 'low' ? 8 : 10;
  const bevel = detail === 'high' ? 0.05 : 0;

  // 階梯底座、中段腰線環與主塔身
  asm.cylinder(x, baseY - 0.8, z, radius * 1.20, radius * 1.06, 1.4, segs, 0, 'stone', CASTLE_PALETTE.stoneDark);
  asm.cylinder(x, baseY + 0.5, z, radius, radius * 0.96, shaftH, segs, 0, 'stone', CASTLE_PALETTE.stoneMain);
  asm.cylinder(x, baseY + shaftH * 0.46, z, radius * 1.05, radius * 1.05, 0.36, segs, 0, 'stone', CASTLE_PALETTE.stoneTrim);

  // 挑簷石冠＋環繞托架（Machicolation corbels）
  const crownY = baseY + 0.5 + shaftH;
  asm.cylinder(x, crownY - 0.42, z, radius * 0.98, radius * 1.20, 0.78, segs, 0, 'stone', CASTLE_PALETTE.stoneTrim);
  asm.cylinder(x, crownY + 0.34, z, radius * 1.18, radius * 1.18, 0.48, segs, 0, 'stone', CASTLE_PALETTE.stoneLight);
  if (detail !== 'low') {
    const corbels = detail === 'high' ? 8 : 6;
    for (let i = 0; i < corbels; i++) {
      const a = (i / corbels) * Math.PI * 2;
      asm.box(
        x + Math.cos(a) * radius * 1.04, crownY - 0.82, z + Math.sin(a) * radius * 1.04,
        radius * 0.24, 0.72, radius * 0.30, -a, 'stone', CASTLE_PALETTE.stoneDark, bevel,
      );
    }
  }

  // 深青藍尖錐屋頂＋屋頂飾環＋尖針
  const roofBase = crownY + 0.75;
  asm.cylinder(x, roofBase, z, radius * 1.34, 0.05, roofH, segs, 0.15, 'slate', CASTLE_PALETTE.roofSlate);
  asm.cylinder(x, roofBase + roofH - 0.18, z, radius * 0.11, 0.015, roofH * 0.45, 5, 0, 'slate', CASTLE_PALETTE.spireMetal);

  // 環繞發光拱形小窗
  const winY = baseY + shaftH * 0.65;
  const winCount = detail === 'low' ? 3 : 4;
  for (let i = 0; i < winCount; i++) {
    const a = (i / winCount) * Math.PI * 2 + 0.4;
    const nx = Math.cos(a);
    const nz = Math.sin(a);
    addArchedWindow(
      asm, x + nx * radius * 0.97, winY, z + nz * radius * 0.97,
      nx, nz, radius * 0.42, Math.min(shaftH * 0.24, radius * 0.85),
      litWindows && i % 2 === 0,
    );
  }
  if (withBannerDir) {
    const [bx, bz] = withBannerDir;
    const bl = Math.hypot(bx, bz) || 1;
    const nx = bx / bl; const nz = bz / bl;
    addRedBanner(asm, x + nx * radius * 1.04, crownY - 0.25, z + nz * radius * 1.04, nx, nz, radius * 0.78, Math.min(shaftH * 0.62, radius * 2.1));
  }
}

/** 加入多零件方形古堡塔（斜基座＋四角扶壁＋腰線＋挑簷＋雉堞齒或角錐尖頂＋拱窗＋紅旗） */
export function addSquareTower(
  asm: ObjectAssembler,
  x: number,
  baseY: number,
  z: number,
  width: number,
  height: number,
  rotY: number,
  pointedRoof: boolean,
  withBannerFace?: number,
  litWindows = true,
  detail: 'high' | 'medium' | 'low' = 'high',
): void {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const bevel = detail === 'high' ? 0.06 : 0;

  // 雙層石基座＋主塔身＋中腰石帶
  asm.box(x, baseY - 0.85, z, width * 1.16, 1.4, width * 1.16, rotY, 'stone', CASTLE_PALETTE.stoneDark, bevel);
  asm.box(x, baseY + 0.45, z, width, height, width, rotY, 'stone', CASTLE_PALETTE.stoneMain);
  asm.box(x, baseY + height * 0.48, z, width * 1.07, 0.34, width * 1.07, rotY, 'stone', CASTLE_PALETTE.stoneTrim);

  // 四角分層扶壁強化建築剪影與受光轉折
  const hw = width * 0.48;
  const buttW = width * 0.20;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const bx = x + (sx * hw) * c + (sz * hw) * s;
      const bz = z - (sx * hw) * s + (sz * hw) * c;
      asm.box(bx, baseY + 0.2, bz, buttW, height * 0.94, buttW, rotY, 'stone', CASTLE_PALETTE.stoneDark, bevel);
      if (detail !== 'low') {
        asm.box(bx, baseY + 0.2, bz, buttW * 1.28, height * 0.36, buttW * 1.28, rotY, 'stone', CASTLE_PALETTE.stoneDark);
      }
    }
  }

  const topY = baseY + 0.45 + height;
  asm.box(x, topY - 0.16, z, width * 1.18, 0.56, width * 1.18, rotY, 'stone', CASTLE_PALETTE.stoneTrim, bevel);

  if (pointedRoof) {
    const roofH = width * 1.38;
    asm.cylinder(x, topY + 0.36, z, width * 0.88, 0.05, roofH, 4, rotY + Math.PI * 0.25, 'slate', CASTLE_PALETTE.roofSlate);
    asm.cylinder(x, topY + 0.26 + roofH, z, width * 0.08, 0.015, roofH * 0.40, 4, rotY, 'slate', CASTLE_PALETTE.spireMetal);
  } else {
    // 四邊立體雉堞齒（merlons）與倒角壓頂石
    const crownSpan = width * 1.14;
    const mSize = width * 0.22;
    const mH = width * 0.30;
    for (let side = 0; side < 4; side++) {
      const sa = rotY + side * (Math.PI * 0.5);
      const sc = Math.cos(sa);
      const ss = Math.sin(sa);
      for (const t of [-0.36, 0, 0.36]) {
        const lx = t * crownSpan;
        const lz = crownSpan * 0.44;
        const mx = x + lx * sc + lz * ss;
        const mz = z - lx * ss + lz * sc;
        asm.box(mx, topY + 0.38, mz, mSize, mH, mSize * 0.72, sa, 'stone', CASTLE_PALETTE.stoneLight, bevel);
      }
    }
  }

  const winY = baseY + height * 0.62;
  for (let side = 0; side < 4; side++) {
    const sa = rotY + side * (Math.PI * 0.5);
    const nx = Math.sin(sa);
    const nz = Math.cos(sa);
    const fx = x + nx * width * 0.51;
    const fz = z + nz * width * 0.51;
    addArchedWindow(asm, fx, winY, fz, nx, nz, width * 0.22, Math.min(height * 0.22, width * 0.46), litWindows && side % 2 === 0);
    if (withBannerFace === side) {
      addRedBanner(asm, fx, topY - 0.14, fz, nx, nz, width * 0.44, Math.min(height * 0.58, width * 1.15));
    }
  }
}

/** 加入多零件主堡殿堂（基座＋側扶壁＋拱心石大門＋雙層拱窗＋深青藍斜脊屋頂＋屋脊尖塔＋紅旗） */
export function addKeep(
  asm: ObjectAssembler,
  x: number,
  baseY: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  rotY: number,
  detail: 'high' | 'medium' | 'low' = 'high',
): void {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const bevel = detail === 'high' ? 0.06 : 0;
  const toW = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];

  // 基座＋主殿石牆＋檐口壓頂
  asm.box(x, baseY - 0.85, z, sx * 1.08, 1.5, sz * 1.08, rotY, 'stone', CASTLE_PALETTE.stoneDark, bevel);
  asm.box(x, baseY + 0.5, z, sx, sy, sz, rotY, 'stone', CASTLE_PALETTE.stoneMain);
  asm.box(x, baseY + 0.5 + sy - 0.22, z, sx * 1.08, 0.48, sz * 1.08, rotY, 'stone', CASTLE_PALETTE.stoneTrim, bevel);

  // 側立面豎向扶壁（增加明暗立體層次）
  if (detail !== 'low') {
    for (const faceSign of [-1, 1]) {
      for (const bx of [-sx * 0.42, 0, sx * 0.42]) {
        const [px, pz] = toW(bx, faceSign * sz * 0.50);
        asm.box(px, baseY + 0.3, pz, sx * 0.08, sy * 0.90, sz * 0.10, rotY, 'stone', CASTLE_PALETTE.stoneDark);
      }
    }
  }

  // 深青藍人字尖斜屋頂與屋脊兩端細尖塔
  const roofY = baseY + 0.5 + sy + 0.22;
  const roofH = Math.min(sx, sz) * 0.66;
  asm.gableRoof(x, roofY, z, sx * 1.10, roofH, sz * 1.12, rotY, 'slate', CASTLE_PALETTE.roofSlateDark);
  asm.box(x, roofY + roofH - 0.08, z, sx * 1.08, 0.24, 0.26, rotY, 'slate', CASTLE_PALETTE.spireMetal);
  for (const endX of [-sx * 0.44, sx * 0.44]) {
    const [tx, tz] = toW(endX, 0);
    asm.cylinder(tx, roofY + roofH - 0.1, tz, sx * 0.045, 0.012, roofH * 0.74, 4, rotY, 'slate', CASTLE_PALETTE.spireMetal);
  }

  // 前後立面發光拱窗群＋正面石拱大門（帶楔石圈＋星徽）＋紅旗
  for (const faceSign of [1, -1]) {
    const nx = faceSign * s;
    const nz = faceSign * c;
    for (const wx of [-sx * 0.28, 0, sx * 0.28]) {
      const [px, pz] = toW(wx, faceSign * sz * 0.50);
      addArchedWindow(asm, px, baseY + sy * 0.58, pz, nx, nz, sx * 0.12, sy * 0.22, wx !== 0 || faceSign > 0);
    }
    if (faceSign > 0) {
      const [gx, gz] = toW(0, sz * 0.52);
      addArchedWindow(asm, gx, baseY + 0.65, gz, nx, nz, sx * 0.23, sy * 0.34, false);
      if (detail !== 'low') {
        addStoneArchRing(asm, gx, baseY + 0.65 + sy * 0.22, gz, sx * 0.12, sx * 0.20, 0.42, rotY, 7, bevel * 0.5);
      }
      const [bx, bz] = toW(sx * 0.32, sz * 0.52);
      addRedBanner(asm, bx, roofY - 0.35, bz, nx, nz, sx * 0.16, sy * 0.50);
    }
  }
}

/** 加入帶立體雉堞齒與扶壁之城牆段（連接 (x0, z0) 至 (x1, z1)） */
export function addCrenellatedWall(
  asm: ObjectAssembler,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  baseY: number,
  height: number,
  thickness: number,
  detail: 'high' | 'medium' | 'low' = 'high',
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.5) return;
  const cx = (x0 + x1) * 0.5;
  const cz = (z0 + z1) * 0.5;
  // Three.js Euler(0, rotY, 0) 令本地 +X 指向 (cos(rotY), 0, -sin(rotY))，故取 -atan2(dz, dx)
  const rotY = -Math.atan2(dz, dx);
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const bevel = detail === 'high' ? 0.05 : 0;

  // 主牆體＋頂部女牆石檐
  asm.box(cx, baseY - 0.6, cz, len, height + 0.6, thickness, rotY, 'stone', CASTLE_PALETTE.stoneMain);
  asm.box(cx, baseY + height - 0.1, cz, len + 0.24, 0.34, thickness * 1.18, rotY, 'stone', CASTLE_PALETTE.stoneTrim, bevel);

  const merlonCount = Math.max(3, Math.floor(len / (thickness * 1.35)));
  const merlonW = Math.min(thickness * 0.72, (len / merlonCount) * 0.56);
  const merlonH = Math.max(0.55, thickness * 0.52);
  for (let i = 0; i < merlonCount; i++) {
    const lx = ((i + 0.5) / merlonCount - 0.5) * (len - merlonW * 0.8);
    for (const sideZ of [-thickness * 0.36, thickness * 0.36]) {
      const mx = cx + lx * c + sideZ * s;
      const mz = cz - lx * s + sideZ * c;
      asm.box(mx, baseY + height + 0.22, mz, merlonW, merlonH, thickness * 0.34, rotY, 'stone', CASTLE_PALETTE.stoneLight, bevel);
    }
  }
}

/**
 * 加入跨雲海多孔石拱橋（承襲 stone-arch.js 楔石拱圈＋石墩冠帽＋雙側石欄＋懸掛紅旗）：
 * 每孔皆以多塊獨立楔石（addStoneArchRing）拼砌出真實圓拱與亮色拱心石。
 */
export function addArchedBridge(
  asm: ObjectAssembler,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  width: number,
  archCount: number,
  pierDrop: number,
  withBanner = true,
  detail: 'high' | 'medium' | 'low' = 'high',
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 2) return;
  // Three.js Euler(0, rotY, 0) 令本地 +X 沿橋軸 (dx, dz) 方向、本地 +Z 為橋側法向 (sin, 0, cos)
  const rotY = -Math.atan2(dz, dx);
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const segLen = len / archCount;
  const deckThick = Math.max(0.75, width * 0.26);
  const bevel = detail === 'high' ? 0.06 : 0;

  const worldAt = (t: number, localZ = 0): [number, number, number] => {
    const lx = t * len;
    return [x0 + lx * c + localZ * s, y0 + (y1 - y0) * t, z0 - lx * s + localZ * c];
  };

  // 橋面主梁＋雙側護欄與壓頂
  const midY = (y0 + y1) * 0.5;
  const mx = (x0 + x1) * 0.5;
  const mz = (z0 + z1) * 0.5;
  asm.box(mx, midY - deckThick, mz, len + 0.6, deckThick, width, rotY, 'stone', CASTLE_PALETTE.stoneMain);
  for (const rz of [-width * 0.44, width * 0.44]) {
    const rx = mx + rz * s;
    const rzz = mz + rz * c;
    asm.box(rx, midY, rzz, len, width * 0.30, width * 0.15, rotY, 'stone', CASTLE_PALETTE.stoneLight, bevel);
  }

  // 橋墩、墩帽石冠、多塊楔石半圓拱圈（承襲 stone-arch.js）與跨橋紅旗
  const pierW = Math.min(width * 0.78, segLen * 0.24);
  const voussoirs = detail === 'low' ? 7 : 9;
  for (let i = 0; i <= archCount; i++) {
    const t = i / archCount;
    const [px, py, pz] = worldAt(t, 0);
    const drop = i === 0 || i === archCount ? pierDrop * 0.64 : pierDrop;
    asm.box(px, py - drop, pz, pierW, drop - deckThick * 0.35, width * 0.96, rotY, 'stone', CASTLE_PALETTE.stoneDark, bevel);
    asm.box(px, py + width * 0.24, pz, pierW * 0.70, width * 0.38, width * 1.10, rotY, 'stone', CASTLE_PALETTE.stoneTrim, bevel);

    if (withBanner && i === Math.floor(archCount * 0.5) && i > 0 && i < archCount) {
      const nx = s;
      const nz = c;
      addRedBanner(asm, px + nx * width * 0.48, py - deckThick * 0.35, pz + nz * width * 0.48, nx, nz, width * 0.58, Math.min(pierDrop * 0.50, width * 2.0));
    }

    if (i < archCount) {
      const archInnerR = Math.max(0.8, (segLen - pierW) * 0.46);
      const archOuterR = archInnerR + Math.max(0.65, width * 0.26);
      const [acx, acy, acz] = worldAt((i + 0.5) / archCount, 0);
      addStoneArchRing(asm, acx, acy - deckThick - archInnerR * 0.85, acz, archInnerR, archOuterR, width * 0.94, rotY, voussoirs, bevel * 0.7);
    }
  }
}
