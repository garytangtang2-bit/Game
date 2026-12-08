import { Color } from 'three';
import type { MeshBuilder } from './MeshBuilder';

/** 遠景城堡風格化色板（對照目標圖：暖灰紫石牆、深青藍尖頂、鮮紅旗幟、暖金拱窗） */
export const CASTLE_PALETTE = {
  stoneMain: new Color('#9c90a8'),
  stoneLight: new Color('#b2a6bc'),
  stoneDark: new Color('#776b86'),
  stoneTrim: new Color('#c2b5c8'),
  roofSlate: new Color('#334268'),
  roofSlateDark: new Color('#263252'),
  spireMetal: new Color('#58658c'),
  bannerRed: new Color('#c42838'),
  bannerGold: new Color('#e8b84c'),
  windowGlow: new Color('#ffd27d'),
  windowFrame: new Color('#3a304c'),
} as const;

/** 加入發光拱形小窗（深色窗框＋上半圓拱尖＋暖金發光窗心，遠距亦能清晰辨認城堡尺度） */
export function addArchedWindow(
  mb: MeshBuilder,
  x: number,
  y: number,
  z: number,
  nx: number,
  nz: number,
  width: number,
  height: number,
  lit: boolean,
): void {
  const rotY = Math.atan2(-nx, nz);
  const push = 0.04;
  const cx = x + nx * push;
  const cz = z + nz * push;
  // 深色石質窗框凹槽
  mb.addBox(cx, y, cz, width * 1.24, height * 1.08, 0.12, rotY, CASTLE_PALETTE.windowFrame, 0, 0.85);
  // 內部發光窗格或暗窗
  const wx = x + nx * (push + 0.06);
  const wz = z + nz * (push + 0.06);
  const wCol = lit ? CASTLE_PALETTE.windowGlow : CASTLE_PALETTE.windowFrame;
  const em = lit ? 1.0 : 0.0;
  mb.addBox(wx, y + height * 0.06, wz, width * 0.82, height * 0.68, 0.08, rotY, wCol, em, 1.0);
  // 拱頂尖帽
  mb.addPrism(wx, y + height * 0.72, wz, width * 0.42, 0.02, height * 0.30, 5, rotY, wCol, true, false, 0, 0, em);
}

/** 加入懸掛深紅金紋長旗幟（呼應目標圖塔身與拱橋側鮮明紅旗） */
export function addRedBanner(
  mb: MeshBuilder,
  x: number,
  topY: number,
  z: number,
  nx: number,
  nz: number,
  width: number,
  length: number,
): void {
  const rotY = Math.atan2(-nx, nz);
  const off = 0.16;
  const bx = x + nx * off;
  const bz = z + nz * off;
  // 橫向旗桿
  mb.addBox(bx, topY, bz, width * 1.32, width * 0.16, width * 0.16, rotY, CASTLE_PALETTE.stoneTrim, 0, 1.0);
  // 紅布主幅
  mb.addBox(bx, topY - length * 0.78, bz, width, length * 0.78, width * 0.12, rotY, CASTLE_PALETTE.bannerRed, 0, 1.05);
  // 底部燕尾雙尖
  const tx = Math.cos(rotY) * width * 0.24;
  const tz = -Math.sin(rotY) * width * 0.24;
  mb.addPrism(bx - tx, topY - length, bz - tz, 0, width * 0.26, length * 0.24, 4, rotY, CASTLE_PALETTE.bannerRed, false, false);
  mb.addPrism(bx + tx, topY - length, bz + tz, 0, width * 0.26, length * 0.24, 4, rotY, CASTLE_PALETTE.bannerRed, false, false);
  // 中央金紋十字徽記
  const fx = bx + nx * (width * 0.08);
  const fz = bz + nz * (width * 0.08);
  mb.addBox(fx, topY - length * 0.62, fz, width * 0.18, length * 0.44, width * 0.06, rotY, CASTLE_PALETTE.bannerGold, 0.15, 1.05);
  mb.addBox(fx, topY - length * 0.40, fz, width * 0.56, length * 0.12, width * 0.06, rotY, CASTLE_PALETTE.bannerGold, 0.15, 1.05);
}

/** 加入圓柱尖頂古堡塔（石造塔身＋外擴挑簷環＋深青藍圓錐尖頂＋尖針＋發光拱窗） */
export function addRoundTower(
  mb: MeshBuilder,
  x: number,
  baseY: number,
  z: number,
  radius: number,
  shaftH: number,
  roofH: number,
  withBannerDir?: readonly [number, number],
  litWindows = true,
): void {
  const segs = 10;
  // 基礎底座微擴＋主塔身
  mb.addPrism(x, baseY - 0.6, z, radius * 1.14, radius * 1.04, 1.2, segs, 0, CASTLE_PALETTE.stoneDark, true, false);
  mb.addPrism(x, baseY + 0.5, z, radius, radius * 0.96, shaftH, segs, 0, CASTLE_PALETTE.stoneMain, true, false);
  // 挑簷石冠（Machicolation）
  const crownY = baseY + 0.5 + shaftH;
  mb.addPrism(x, crownY - 0.4, z, radius * 0.98, radius * 1.18, 0.75, segs, 0, CASTLE_PALETTE.stoneTrim, true, false);
  mb.addPrism(x, crownY + 0.35, z, radius * 1.16, radius * 1.16, 0.45, segs, 0, CASTLE_PALETTE.stoneLight, true, false);
  // 深青藍尖錐屋頂＋頂部細尖塔
  const roofBase = crownY + 0.72;
  mb.addPrism(x, roofBase, z, radius * 1.32, 0.04, roofH, segs, 0.15, CASTLE_PALETTE.roofSlate, false, true);
  mb.addPrism(x, roofBase + roofH - 0.15, z, radius * 0.10, 0.01, roofH * 0.42, 5, 0, CASTLE_PALETTE.spireMetal, false, false);

  // 環繞 3–4 個發光拱形小窗
  const winY = baseY + shaftH * 0.64;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    const nx = Math.cos(a);
    const nz = Math.sin(a);
    addArchedWindow(
      mb, x + nx * radius * 0.96, winY, z + nz * radius * 0.96,
      nx, nz, radius * 0.42, Math.min(shaftH * 0.24, radius * 0.85),
      litWindows && i % 2 === 0,
    );
  }
  if (withBannerDir) {
    const [bx, bz] = withBannerDir;
    const bl = Math.hypot(bx, bz) || 1;
    const nx = bx / bl; const nz = bz / bl;
    addRedBanner(mb, x + nx * radius * 1.02, crownY - 0.25, z + nz * radius * 1.02, nx, nz, radius * 0.78, Math.min(shaftH * 0.62, radius * 2.1));
  }
}

/** 加入方形城堡塔（可選平頂雉堞女牆或深青藍角錐尖頂，含轉角扶壁、拱窗與紅旗） */
export function addSquareTower(
  mb: MeshBuilder,
  x: number,
  baseY: number,
  z: number,
  width: number,
  height: number,
  rotY: number,
  pointedRoof: boolean,
  withBannerFace?: number,
  litWindows = true,
): void {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  // 石質基座＋主塔身
  mb.addBox(x, baseY - 0.8, z, width * 1.12, 1.3, width * 1.12, rotY, CASTLE_PALETTE.stoneDark);
  mb.addBox(x, baseY + 0.4, z, width, height, width, rotY, CASTLE_PALETTE.stoneMain);

  // 四角立柱扶壁強化剪影立體感
  const hw = width * 0.48;
  const buttW = width * 0.18;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const bx = x + (sx * hw) * c - (sz * hw) * s;
      const bz = z + (sx * hw) * s + (sz * hw) * c;
      mb.addBox(bx, baseY + 0.2, bz, buttW, height * 0.94, buttW, rotY, CASTLE_PALETTE.stoneDark);
    }
  }

  const topY = baseY + 0.4 + height;
  // 頂部挑出石冠
  mb.addBox(x, topY - 0.15, z, width * 1.16, 0.55, width * 1.16, rotY, CASTLE_PALETTE.stoneTrim);

  if (pointedRoof) {
    // 深青藍四角尖錐頂＋尖針
    const roofH = width * 1.35;
    mb.addPrism(x, topY + 0.35, z, width * 0.88, 0.04, roofH, 4, rotY + Math.PI * 0.25, CASTLE_PALETTE.roofSlate, false, true);
    mb.addPrism(x, topY + 0.25 + roofH, z, width * 0.07, 0.01, roofH * 0.38, 4, rotY, CASTLE_PALETTE.spireMetal, false, false);
  } else {
    // 四邊每側 3 枚立體雉堞齒（merlons）
    const crownSpan = width * 1.12;
    const mSize = width * 0.22;
    const mH = width * 0.28;
    for (let side = 0; side < 4; side++) {
      const sa = rotY + side * (Math.PI * 0.5);
      const sc = Math.cos(sa);
      const ss = Math.sin(sa);
      for (const t of [-0.36, 0, 0.36]) {
        const lx = t * crownSpan;
        const lz = crownSpan * 0.44;
        const mx = x + lx * sc - lz * ss;
        const mz = z + lx * ss + lz * sc;
        mb.addBox(mx, topY + 0.38, mz, mSize, mH, mSize * 0.72, sa, CASTLE_PALETTE.stoneLight);
      }
    }
  }

  // 四面發光拱窗與可選懸旗
  const winY = baseY + height * 0.62;
  for (let side = 0; side < 4; side++) {
    const sa = rotY + side * (Math.PI * 0.5);
    const nx = -Math.sin(sa);
    const nz = Math.cos(sa);
    const fx = x + nx * width * 0.50;
    const fz = z + nz * width * 0.50;
    addArchedWindow(mb, fx, winY, fz, nx, nz, width * 0.22, Math.min(height * 0.22, width * 0.46), litWindows && side % 2 === 0);
    if (withBannerFace === side) {
      addRedBanner(mb, fx, topY - 0.15, fz, nx, nz, width * 0.44, Math.min(height * 0.58, width * 1.15));
    }
  }
}

/** 加入主堡殿堂（Keep：雙層厚實主體＋深青藍斜脊屋頂＋屋脊尖塔＋發光拱窗群＋紅旗） */
export function addKeep(
  mb: MeshBuilder,
  x: number,
  baseY: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  rotY: number,
): void {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const toW = (lx: number, lz: number): [number, number] => [x + lx * c - lz * s, z + lx * s + lz * c];

  // 主殿石牆基座＋上層內收
  mb.addBox(x, baseY - 0.8, z, sx * 1.06, 1.4, sz * 1.06, rotY, CASTLE_PALETTE.stoneDark);
  mb.addBox(x, baseY + 0.5, z, sx, sy, sz, rotY, CASTLE_PALETTE.stoneMain);
  mb.addBox(x, baseY + 0.5 + sy - 0.2, z, sx * 1.06, 0.45, sz * 1.06, rotY, CASTLE_PALETTE.stoneTrim);

  // 深青藍人字尖斜屋頂與兩端小尖塔
  const roofY = baseY + 0.5 + sy + 0.2;
  const roofH = Math.min(sx, sz) * 0.65;
  mb.addGableRoof(x, roofY, z, sx * 1.08, roofH, sz * 1.10, rotY, CASTLE_PALETTE.roofSlateDark);
  for (const endX of [-sx * 0.44, sx * 0.44]) {
    const [tx, tz] = toW(endX, 0);
    mb.addPrism(tx, roofY + roofH - 0.1, tz, sx * 0.04, 0.01, roofH * 0.72, 4, rotY, CASTLE_PALETTE.spireMetal, false, false);
  }

  // 前後立面雙排拱窗（暖金點亮）＋正面拱門暗洞與紅旗
  for (const faceSign of [1, -1]) {
    const nx = -faceSign * s;
    const nz = faceSign * c;
    for (const wx of [-sx * 0.28, 0, sx * 0.28]) {
      const [px, pz] = toW(wx, faceSign * sz * 0.50);
      addArchedWindow(mb, px, baseY + sy * 0.58, pz, nx, nz, sx * 0.12, sy * 0.22, wx !== 0 || faceSign > 0);
    }
    if (faceSign > 0) {
      const [gx, gz] = toW(0, sz * 0.51);
      // 城門深色凹槽
      addArchedWindow(mb, gx, baseY + 0.7, gz, nx, nz, sx * 0.22, sy * 0.34, false);
      const [bx, bz] = toW(sx * 0.32, sz * 0.51);
      addRedBanner(mb, bx, roofY - 0.35, bz, nx, nz, sx * 0.16, sy * 0.48);
    }
  }
}

/** 加入帶雉堞齒與扶壁的城牆段（連接 (x0, z0) 至 (x1, z1)） */
export function addCrenellatedWall(
  mb: MeshBuilder,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  baseY: number,
  height: number,
  thickness: number,
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.5) return;
  const cx = (x0 + x1) * 0.5;
  const cz = (z0 + z1) * 0.5;
  // 本地 +X 沿 (dx, dz) 方向：cos(r)=dx/len, sin(r)=dz/len
  const rotY = Math.atan2(dz, dx);
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);

  // 主牆體＋頂部女牆壓頂
  mb.addBox(cx, baseY - 0.6, cz, len, height + 0.6, thickness, rotY, CASTLE_PALETTE.stoneMain);
  mb.addBox(cx, baseY + height - 0.1, cz, len + 0.2, 0.32, thickness * 1.16, rotY, CASTLE_PALETTE.stoneTrim);

  // 沿牆頂均勻排布立體雉堞齒（merlons）
  const merlonCount = Math.max(3, Math.floor(len / (thickness * 1.35)));
  const merlonW = Math.min(thickness * 0.72, (len / merlonCount) * 0.56);
  const merlonH = Math.max(0.55, thickness * 0.52);
  for (let i = 0; i < merlonCount; i++) {
    const lx = ((i + 0.5) / merlonCount - 0.5) * (len - merlonW * 0.8);
    for (const sideZ of [-thickness * 0.36, thickness * 0.36]) {
      const mx = cx + lx * c - sideZ * s;
      const mz = cz + lx * s + sideZ * c;
      mb.addBox(mx, baseY + height + 0.2, mz, merlonW, merlonH, thickness * 0.34, rotY, CASTLE_PALETTE.stoneLight);
    }
  }
}

/**
 * 加入多孔石造高架拱橋（呼應目標圖左中與右前橫跨雲海之石拱橋）：
 * - 支援島與島之間直接架設，含半圓石拱、深垂石墩、雙側護欄與紅旗掛飾。
 */
export function addArchedBridge(
  mb: MeshBuilder,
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
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 2) return;
  const rotY = Math.atan2(dz, dx);
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const segLen = len / archCount;
  const deckThick = Math.max(0.75, width * 0.26);

  const worldAt = (t: number, localZ = 0): [number, number, number] => {
    const lx = t * len;
    return [x0 + lx * c - localZ * s, y0 + (y1 - y0) * t, z0 + lx * s + localZ * c];
  };

  // 橋面主梁＋兩側矮石護欄與柱頭
  const midY = (y0 + y1) * 0.5;
  const mx = (x0 + x1) * 0.5;
  const mz = (z0 + z1) * 0.5;
  mb.addBox(mx, midY - deckThick, mz, len + 0.6, deckThick, width, rotY, CASTLE_PALETTE.stoneMain);
  for (const rz of [-width * 0.44, width * 0.44]) {
    const rx = mx - rz * s;
    const rzz = mz + rz * c;
    mb.addBox(rx, midY, rzz, len, width * 0.28, width * 0.14, rotY, CASTLE_PALETTE.stoneLight);
  }

  // 橋墩與每跨 5 段階梯圓拱（拱腹鏤空清晰透見後方雲海與夕陽）
  const pierW = Math.min(width * 0.78, segLen * 0.24);
  for (let i = 0; i <= archCount; i++) {
    const t = i / archCount;
    const [px, py, pz] = worldAt(t, 0);
    const drop = i === 0 || i === archCount ? pierDrop * 0.62 : pierDrop;
    mb.addBox(px, py - drop, pz, pierW, drop - deckThick * 0.4, width * 0.96, rotY, CASTLE_PALETTE.stoneDark);
    mb.addBox(px, py + width * 0.24, pz, pierW * 0.62, width * 0.34, width * 1.06, rotY, CASTLE_PALETTE.stoneTrim);

    // 橋墩中段掛上紅旗（對照目標圖跨橋紅旗）
    if (withBanner && i === Math.floor(archCount * 0.5) && i > 0 && i < archCount) {
      const nx = -s;
      const nz = c;
      addRedBanner(mb, px + nx * width * 0.48, py - deckThick * 0.4, pz + nz * width * 0.48, nx, nz, width * 0.55, Math.min(pierDrop * 0.48, width * 1.9));
    }

    if (i < archCount) {
      // 單孔 6 段拱圈腹塊，呈現飽滿半圓拱弧
      const archR = (segLen - pierW) * 0.5;
      const steps = 6;
      for (let k = 0; k < steps; k++) {
        const u = (k + 0.5) / steps;
        const theta = u * Math.PI;
        const archDrop = Math.max(0.25, archR * (1 - Math.sin(theta)) * 0.92);
        const segT = (i + 0.12 + u * 0.76) / archCount;
        const [ax, ay, az] = worldAt(segT, 0);
        const sliceLen = (segLen * 0.78) / steps + 0.15;
        mb.addBox(ax, ay - deckThick - archDrop, az, sliceLen, archDrop + 0.15, width * 0.90, rotY, CASTLE_PALETTE.stoneDark);
      }
    }
  }
}
